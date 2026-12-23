// Puts a riff's files into a Logic project that has just been copied from the
// template. Logic can't be scripted to import files, so this uses its menus, the
// way a person would, and needs the Accessibility permission to do it.
//
//   HendrixLogic <result.json> <project.logicx> [<file> <track name>]...
//
// The MIDI file goes first: importing it sets the project's tempo. The result is
// { ok:true } or { error, code?, seen? }, where code is "permission" when macOS
// hasn't allowed it yet and seen describes the windows, for finding faults.
import AppKit
import ApplicationServices

let LOGIC = "com.apple.logic10"
struct Problem: Error { let text: String; var code: String? = nil }

let args = CommandLine.arguments
guard args.count >= 3 else { exit(2) }
let resultPath = args[1], project = URL(fileURLWithPath: args[2])
var app: AXUIElement! = nil
var pid: pid_t = 0

// Waits with the run loop going, or macOS stops saying which apps are open and in front.
func nap(_ seconds: Double) {
  let end = Date().addingTimeInterval(seconds)
  while Date() < end { RunLoop.main.run(mode: .default, before: end); usleep(2_000) }
}

// ---------- reading the screen ----------
func get(_ e: AXUIElement, _ name: String) -> AnyObject? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
func str(_ e: AXUIElement, _ name: String) -> String { get(e, name) as? String ?? "" }
func kids(_ e: AXUIElement) -> [AXUIElement] { get(e, "AXChildren") as? [AXUIElement] ?? [] }
func role(_ e: AXUIElement) -> String { str(e, "AXRole") }
func frame(_ e: AXUIElement) -> CGRect {
  var p = CGPoint.zero, s = CGSize.zero
  if let v = get(e, "AXPosition") { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
  if let v = get(e, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &s) }
  return CGRect(origin: p, size: s)
}
func windows() -> [AXUIElement] { get(app, "AXWindows") as? [AXUIElement] ?? [] }
// Everything inside e for which test is true. Doesn't look inside what it finds.
func all(_ e: AXUIElement, depth: Int = 16, _ test: (AXUIElement) -> Bool) -> [AXUIElement] {
  if depth < 0 { return [] }
  return kids(e).flatMap { test($0) ? [$0] : all($0, depth: depth - 1, test) }
}
func waitFor<T>(_ seconds: Double, _ what: String, _ look: () throws -> T?) throws -> T {
  let end = Date().addingTimeInterval(seconds)
  while true {
    if let found = try look() { return found }
    if Date() > end { throw Problem(text: what) }
    nap(0.2)
  }
}
func describe(_ e: AXUIElement, _ depth: Int, _ out: inout [String], _ indent: Int = 0) {
  if out.count > 900 { return }
  let f = frame(e), bits = ["AXTitle", "AXDescription", "AXValue", "AXHelp"].map { n in String((get(e, n) as? String ?? (get(e, n) as? NSNumber)?.stringValue ?? "").prefix(60)) }.joined(separator: "|")
  out.append(String(repeating: " ", count: indent) + "\(role(e)) \(bits) [\(Int(f.minX)),\(Int(f.minY)) \(Int(f.width))x\(Int(f.height))]")
  if depth > 0 { for k in kids(e) { describe(k, depth - 1, &out, indent + 1) } }
}

// ---------- acting ----------
// Never types or clicks unless Logic is the app in front.
func front() throws {
  let end = Date().addingTimeInterval(5)
  while NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
    if Date() > end { throw Problem(text: "Another app came to the front, so Hendrix stopped") }
    NSRunningApplication(processIdentifier: pid)?.activate(options: [])
    AXUIElementSetAttributeValue(app, "AXFrontmost" as CFString, kCFBooleanTrue)
    nap(0.3)
  }
}
func key(_ code: CGKeyCode, _ flags: CGEventFlags = []) throws {
  try front()
  for down in [true, false] {
    let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
    e?.flags = flags; e?.post(tap: .cghidEventTap); nap(0.03)
  }
}
func click(_ e: AXUIElement) throws {
  try front()
  let f = frame(e), at = CGPoint(x: f.midX, y: f.midY)
  // Something else (a plugin window, say) may be on top of it.
  var top: AXUIElement?
  AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(at.x), Float(at.y), &top)
  var owner: pid_t = 0
  if let top = top { AXUIElementGetPid(top, &owner) }
  if f.isEmpty || owner != pid { throw Problem(text: "“\(label(e))” is covered or off the screen in Logic") }
  let was = CGEvent(source: nil)?.location
  for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
    nap(0.06)
  }
  if let was = was { CGWarpMouseCursorPosition(was) }
  nap(0.5)
}
func menu(_ path: [String]) throws {
  try front()
  let item: AXUIElement = try waitFor(8, "Logic has no usable menu item \(path.joined(separator: " > "))") {
    guard let bar = get(app, "AXMenuBar") else { return nil }
    var at = bar as! AXUIElement
    for (i, name) in path.enumerated() {
      let list = i == 0 ? kids(at) : kids(at).flatMap(kids)
      guard let next = list.first(where: { str($0, "AXTitle") == name }) else { return nil }
      at = next
    }
    return (get(at, "AXEnabled") as? Bool ?? true) ? at : nil
  }
  AXUIElementPerformAction(item, "AXPress" as CFString)
  nap(0.5)
}

// ---------- Logic's window ----------
func label(_ e: AXUIElement) -> String {
  for name in ["AXValue", "AXDescription", "AXTitle"] { let s = str(e, name); if !s.isEmpty { return s } }
  return ""
}
func tracksWindow() -> AXUIElement? {
  let name = project.deletingPathExtension().lastPathComponent
  return windows().first { str($0, "AXTitle").hasPrefix(name + " - ") }
}
// Track names, in the list of track headers. Each is a text field in its header.
struct Track { let name: String; let field: AXUIElement; let row: CGRect }
func tracks(_ window: AXUIElement) -> [Track] {
  all(window) { role($0) == "AXScrollArea" }.flatMap { area in
    all(area) { role($0) == "AXLayoutItem" && str($0, "AXHelp").hasPrefix("Track header") }.compactMap { item -> Track? in
      guard let field = all(item, depth: 3, { role($0) == "AXTextField" }).first(where: { !label($0).isEmpty }) else { return nil }
      return Track(name: label(field), field: field, row: frame(item))
    }
  }
}
func track(_ window: AXUIElement, _ name: String) throws -> Track {
  try waitFor(10, "The project has no track called “\(name)”") { tracks(window).first { $0.name == name } }
}
func regions(_ window: AXUIElement) -> [AXUIElement] { all(window) { str($0, "AXHelp").hasPrefix("Region starts at") } }
func regionOn(_ window: AXUIElement, _ row: CGRect) -> AXUIElement? {
  regions(window).first { let y = frame($0).midY; return y > row.minY && y < row.maxY }
}

// ---------- importing ----------
func pick(_ file: String, _ item: String) throws {
  let before = windows()
  try menu(["File", "Import", item])
  func panel() -> AXUIElement? {
    (windows() + windows().flatMap(kids).filter { role($0) == "AXSheet" }).first { w in
      !before.contains { CFEqual($0, w) } && confirm(w) != nil
    }
  }
  func confirm(_ w: AXUIElement) -> AXUIElement? {
    all(w) { role($0) == "AXButton" && ["Import", "Open"].contains(str($0, "AXTitle")) }.first
  }
  let sheet = try waitFor(10, "Logic didn't show its Import panel", panel)
  try key(5, [.maskCommand, .maskShift])        // Go to Folder
  nap(0.9)
  // The box for the path is the focused field. Never type a path anywhere else.
  let field: AXUIElement = try waitFor(5, "The Import panel didn't ask for a folder") {
    guard let f = get(app, "AXFocusedUIElement") else { return nil }
    let e = f as! AXUIElement
    return ["AXTextField", "AXComboBox", "AXTextArea"].contains(role(e)) && str(e, "AXSubrole") != "AXSearchField" ? e : nil
  }
  AXUIElementSetAttributeValue(field, "AXValue" as CFString, file as CFString)
  nap(0.6)
  if str(field, "AXValue") != file {
    for c in file.utf16.map({ $0 }) {
      try front()
      let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true)
      var u = c; e?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &u); e?.post(tap: .cghidEventTap)
      let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false); up?.post(tap: .cghidEventTap)
      nap(0.004)
    }
    nap(0.6)
  }
  try key(36)
  nap(0.9)
  let go: AXUIElement = try waitFor(8, "Logic's Import panel couldn't find \((file as NSString).lastPathComponent)") {
    guard let b = confirm(sheet), get(b, "AXEnabled") as? Bool == true else { return nil }
    return b
  }
  AXUIElementPerformAction(go, "AXPress" as CFString)
  _ = try waitFor(20, "Logic's Import panel didn't close") { panel() == nil ? true : nil }
}

// The tempo in a MIDI file Hendrix wrote, and the one Logic is showing.
func fileTempo(_ file: String) throws -> Double {
  let d = [UInt8](try Data(contentsOf: URL(fileURLWithPath: file)))
  for i in 0..<max(0, d.count - 5) where d[i] == 0xFF && d[i+1] == 0x51 && d[i+2] == 3 {
    return 6e7 / Double(Int(d[i+3]) << 16 | Int(d[i+4]) << 8 | Int(d[i+5]))
  }
  throw Problem(text: "The MIDI file has no tempo")
}
func logicTempo(_ window: AXUIElement) -> Double? {
  guard let s = all(window, { role($0) == "AXSlider" && (str($0, "AXDescription") == "Tempo" || str($0, "AXTitle") == "Tempo") }).first else { return nil }
  for name in ["AXValue", "AXValueDescription"] {
    let v = get(s, name)
    if let n = v as? NSNumber { return n.doubleValue }
    if let t = v as? String, let n = Double(t.prefix { "0123456789.".contains($0) }) { return n }
  }
  return nil
}
// Logic puts imported MIDI on a new track, so the notes are moved and that track is removed.
// It also ignores a file's tempo when the same file changes the time signature. By a second
// go the signature is already right, so the tempo is taken.
func importMIDI(_ file: String, _ name: String, _ window: AXUIElement) throws {
  let tempo = try fileTempo(file)
  for go in 1...2 {
    let had = Set(tracks(window).map(\.name))
    try pick(file, "MIDI File…")
    _ = try waitFor(20, "Logic didn't import the MIDI") { regions(window).isEmpty ? nil : true }
    nap(1)
    let shown = logicTempo(window), right = shown.map { abs($0 - tempo) < 0.1 } ?? false
    if !right && go == 2 { throw Problem(text: "Logic's tempo is \(shown.map { String($0) } ?? "unknown") instead of \((tempo * 10).rounded() / 10)") }
    try menu(["Edit", "Cut"])
    _ = try waitFor(8, "Couldn't pick up the MIDI to move it") { regions(window).isEmpty ? true : nil }
    if right {
      try click(try track(window, name).field)
      try menu(["Edit", "Paste at Original Position"])
      let row = try track(window, name).row
      _ = try waitFor(8, "The MIDI didn't move to \(name)") { regionOn(window, row) }
    }
    let extra = tracks(window).filter { !had.contains($0.name) }
    if extra.count == 1, regionOn(window, extra[0].row) == nil {
      try click(extra[0].field)
      try menu(["Track", "Delete Track"])
      _ = try waitFor(5, "Couldn't remove Logic's extra track") { tracks(window).contains { $0.name == extra[0].name } ? nil : true }
    }
    if right { return }
    try click(try track(window, name).field)
  }
}

func run() throws {
  let ask = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
  guard AXIsProcessTrustedWithOptions(ask) else { throw Problem(text: "Hendrix Logic isn't allowed to use Logic's menus yet", code: "permission") }
  guard let logicURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: LOGIC) else { throw Problem(text: "Logic Pro isn't installed") }
  let config = NSWorkspace.OpenConfiguration()
  NSWorkspace.shared.open([project], withApplicationAt: logicURL, configuration: config) { _, _ in }
  // Logic can take a while to start, or stop to ask about the project already open.
  let window: AXUIElement = try waitFor(180, "Logic didn't open the project") {
    guard let logic = NSRunningApplication.runningApplications(withBundleIdentifier: LOGIC).first else { return nil }
    pid = logic.processIdentifier
    app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 5)
    guard let w = tracksWindow(), !tracks(w).isEmpty else { return nil }
    return w
  }
  nap(2)
  AXUIElementPerformAction(window, "AXRaise" as CFString)
  if !regions(window).isEmpty { throw Problem(text: "The new project isn't empty, so Hendrix left it alone") }

  var jobs = Array(args.dropFirst(3))
  while jobs.count >= 2 {
    let file = jobs.removeFirst(), name = jobs.removeFirst()
    let target = try track(window, name)
    try click(target.field)
    if file.hasSuffix(".mid") {
      try importMIDI(file, name, window)
    } else {
      try pick(file, "Audio File…")
      _ = try waitFor(30, "Logic didn't put \((file as NSString).lastPathComponent) on \(name)") { regionOn(window, target.row) }
    }
    nap(0.5)
  }
  try menu(["File", "Save"])
}

var result: [String: Any] = ["ok": true]
do { try run() } catch let p as Problem {
  result = ["error": p.text]
  if let c = p.code { result["code"] = c }
  else if app != nil {
    var seen: [String] = []
    for w in windows() { describe(w, 12, &seen) }
    result["seen"] = seen
  }
} catch { result = ["error": error.localizedDescription] }
try? JSONSerialization.data(withJSONObject: result).write(to: URL(fileURLWithPath: resultPath), options: .atomic)
