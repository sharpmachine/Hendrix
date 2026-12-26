// Streams one channel of an audio interface to the Hendrix server.
//
// Browsers only pass on an interface's first two channels, but many send
// the dry guitar signal (DI) on a later one, like the Helix on 7 and 8. This is an app rather than a plain
// command so macOS can ask for microphone access under its own name.
//
// Usage: open -n -g "Hendrix Audio.app" --args <socket path> <device name> <channel>
//
// Sends one line of JSON, {"rate":…,"device":…,"start":…} or {"error":…}, then
// raw 32-bit float samples. Quits when the server hangs up, the interface is
// unplugged, or its sample rate changes.
import AVFoundation
import CoreAudio
import Foundation

let args = CommandLine.arguments
guard args.count == 4, let channel = Int(args[3]), channel >= 1 else {
  FileHandle.standardError.write(Data("Usage: HendrixAudio <socket path> <device name> <channel>\n".utf8))
  exit(2)
}
let wanted = args[2]
signal(SIGPIPE, SIG_IGN)

// ---------- connection ----------
let sock = socket(AF_UNIX, SOCK_STREAM, 0)
var addr = sockaddr_un()
addr.sun_family = sa_family_t(AF_UNIX)
let pathBytes = Array(args[1].utf8)
guard pathBytes.count < MemoryLayout.size(ofValue: addr.sun_path) else { exit(2) }
withUnsafeMutableBytes(of: &addr.sun_path) { $0.copyBytes(from: pathBytes) }
let connected = withUnsafePointer(to: &addr) {
  $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(sock, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
}
guard connected == 0 else { exit(1) }

func sendAll(_ data: Data) {
  data.withUnsafeBytes { raw in
    var sent = 0
    while sent < raw.count {
      let n = write(sock, raw.baseAddress! + sent, raw.count - sent)
      if n < 0 && errno == EINTR { continue }
      if n <= 0 { exit(0) }
      sent += n
    }
  }
}
func sendLine(_ object: [String: Any]) {
  sendAll(try! JSONSerialization.data(withJSONObject: object) + Data("\n".utf8))
}
func fail(_ message: String) -> Never { sendLine(["error": message]); exit(1) }

// The server never sends anything, so a read only returns once it hangs up.
Thread.detachNewThread {
  var byte: UInt8 = 0
  while true {
    let n = read(sock, &byte, 1)
    if n > 0 || (n < 0 && errno == EINTR) { continue }
    exit(0)
  }
}

// ---------- device ----------
func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal)
  -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}
func allDevices() -> [AudioObjectID] {
  let system = AudioObjectID(kAudioObjectSystemObject)
  var a = address(kAudioHardwarePropertyDevices), size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &a, 0, nil, &size) == noErr else { return [] }
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(system, &a, 0, nil, &size, &ids) == noErr else { return [] }
  return ids
}
func deviceName(_ id: AudioObjectID) -> String {
  var a = address(kAudioObjectPropertyName), size = UInt32(MemoryLayout<CFString?>.size)
  var name: Unmanaged<CFString>?
  guard AudioObjectGetPropertyData(id, &a, 0, nil, &size, &name) == noErr, let name else { return "" }
  return name.takeRetainedValue() as String
}
func inputChannels(_ id: AudioObjectID) -> Int {
  var a = address(kAudioDevicePropertyStreamConfiguration, kAudioDevicePropertyScopeInput), size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(id, &a, 0, nil, &size) == noErr, size > 0 else { return 0 }
  let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: 16)
  defer { raw.deallocate() }
  guard AudioObjectGetPropertyData(id, &a, 0, nil, &size, raw) == noErr else { return 0 }
  let list = UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
  return list.reduce(0) { $0 + Int($1.mNumberChannels) }
}
func sampleRate(_ id: AudioObjectID) -> Double {
  var a = address(kAudioDevicePropertyNominalSampleRate), rate = 0.0, size = UInt32(MemoryLayout<Double>.size)
  return AudioObjectGetPropertyData(id, &a, 0, nil, &size, &rate) == noErr ? rate : 0
}

// ---------- capture ----------
let writer = DispatchQueue(label: "writer", qos: .userInteractive)
let capture = DispatchQueue(label: "capture", qos: .userInteractive)
let queued = DispatchSemaphore(value: 100)   // about a second; past that, a stalled reader loses audio instead of piling it up
var headerSent = false                       // only touched on `capture`
var procID: AudioDeviceIOProcID?

func start() {
  let matches = allDevices().filter { deviceName($0).localizedCaseInsensitiveContains(wanted) }
  guard !matches.isEmpty else { fail("\(wanted) isn't connected") }
  guard let device = matches.first(where: { inputChannels($0) >= channel }) else {
    fail("\(deviceName(matches[0])) has no input channel \(channel)")
  }
  let rate = sampleRate(device), name = deviceName(device)
  guard rate > 0 else { fail("Can't read the sample rate of \(name)") }

  let status = AudioDeviceCreateIOProcIDWithBlock(&procID, device, capture) { _, input, inputTime, _, _ in
    let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
    var index = channel - 1
    for buffer in buffers {
      let width = Int(buffer.mNumberChannels)
      if index >= width { index -= width; continue }
      guard let data = buffer.mData, width > 0 else { return }
      let samples = data.assumingMemoryBound(to: Float32.self)
      let frames = Int(buffer.mDataByteSize) / (4 * width)
      var mono = [Float32](repeating: 0, count: frames)
      for i in 0..<frames { mono[i] = samples[i * width + index] }
      if !headerSent {
        headerSent = true
        let at = Double(AudioConvertHostTimeToNanos(inputTime.pointee.mHostTime)) / 1e9
        writer.async { sendLine(["rate": rate, "device": name, "start": at]) }
      }
      guard queued.wait(timeout: .now()) == .success else { return }
      let bytes = mono.withUnsafeBytes { Data($0) }
      writer.async { sendAll(bytes); queued.signal() }
      return
    }
  }
  guard status == noErr, let procID else { fail("Can't open \(name) (error \(status))") }

  var alive = address(kAudioDevicePropertyDeviceIsAlive), rateChange = address(kAudioDevicePropertyNominalSampleRate)
  AudioObjectAddPropertyListenerBlock(device, &alive, .main) { _, _ in exit(0) }
  AudioObjectAddPropertyListenerBlock(device, &rateChange, .main) { _, _ in
    if sampleRate(device) != rate { exit(0) }
  }
  let started = AudioDeviceStart(device, procID)
  guard started == noErr else { fail("Can't start \(name) (error \(started))") }
}

AVCaptureDevice.requestAccess(for: .audio) { granted in
  DispatchQueue.main.async {
    if granted { start() }
    else { fail("Hendrix Audio isn't allowed to use the microphone. Turn it on in System Settings → Privacy & Security → Microphone") }
  }
}
RunLoop.main.run()
