// Joins parts of a recording into a new one:
//   HendrixCut in.mp4 out.mp4 from to [from to …]      (seconds)
// The sound dips for a few milliseconds at each join so there's no click.
import AVFoundation

func stop(_ why: String) -> Never { FileHandle.standardError.write((why + "\n").data(using: .utf8)!); exit(1) }

let args = CommandLine.arguments, times = args.dropFirst(3).compactMap(Double.init)
guard args.count >= 5, times.count == args.count - 3, times.count % 2 == 0 else { stop("usage: HendrixCut in out from to [from to …]") }
let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
let out = URL(fileURLWithPath: args[2])
let at = { (s: Double) in CMTime(seconds: s, preferredTimescale: 48000) }

// Browsers record AAC without saying how much padding it starts with, and play all of
// it. Apple's decoder drops the usual 2112 samples, which would put the sound 44 ms
// ahead of the picture, so it's taken from that much earlier.
let padding = CMTime(value: 2112, timescale: 48000)

Task {
  do {
    let whole = AVMutableComposition(), length = try await asset.load(.duration), mix = AVMutableAudioMix()
    let video = try await asset.loadTracks(withMediaType: .video).first, sound = try await asset.loadTracks(withMediaType: .audio).first
    for (source, kind) in [(video, AVMediaType.video), (sound, AVMediaType.audio)] {
      guard let source = source, let track = whole.addMutableTrack(withMediaType: kind, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
      if kind == .video { track.preferredTransform = try await source.load(.preferredTransform) }
      let volume = AVMutableAudioMixInputParameters(track: track), dip = at(0.004)
      var cursor = CMTime.zero
      for i in stride(from: 0, to: times.count, by: 2) {
        let from = at(times[i]), to = CMTimeMinimum(at(times[i + 1]), length)
        let early = kind == .audio ? padding : .zero, start = CMTimeMaximum(.zero, from - early), silence = start - (from - early)
        if silence > .zero { track.insertEmptyTimeRange(CMTimeRange(start: cursor, duration: silence)) }
        try track.insertTimeRange(CMTimeRange(start: start, end: to - early), of: source, at: cursor + silence)
        if i > 0 { volume.setVolumeRamp(fromStartVolume: 0, toEndVolume: 1, timeRange: CMTimeRange(start: cursor, duration: dip)) }
        cursor = cursor + (to - from)
        if i + 2 < times.count { volume.setVolumeRamp(fromStartVolume: 1, toEndVolume: 0, timeRange: CMTimeRange(start: cursor - dip, duration: dip)) }
      }
      if kind == .audio { mix.inputParameters = [volume] }
    }
    guard let export = AVAssetExportSession(asset: whole, presetName: video == nil ? AVAssetExportPresetAppleM4A : AVAssetExportPresetHighestQuality) else { stop("can't export this recording") }
    export.audioMix = mix
    export.outputURL = out
    export.outputFileType = video == nil ? .m4a : .mp4
    export.shouldOptimizeForNetworkUse = true
    try? FileManager.default.removeItem(at: out)
    await export.export()
    if export.status != .completed { stop(export.error?.localizedDescription ?? "the export failed") }
    exit(0)
  } catch { stop(error.localizedDescription) }
}
RunLoop.main.run()
