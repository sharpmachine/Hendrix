#!/bin/sh
# Builds "Hendrix Audio", the helper that reads an interface's DI channel.
# Needs Apple's command line tools (xcode-select --install).
# macOS asks for microphone access again after each rebuild that changes it.
set -e
cd "$(dirname "$0")/.."
APP="$HOME/Library/Application Support/Hendrix/Hendrix Audio.app"
mkdir -p "$APP/Contents/MacOS"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.sharpmachine.hendrix.audio</string>
  <key>CFBundleName</key><string>Hendrix Audio</string>
  <key>CFBundleExecutable</key><string>HendrixAudio</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Hendrix listens to your guitar's dry signal to show the notes you play.</string>
</dict></plist>
PLIST
swiftc -O -swift-version 5 -suppress-warnings -o "$APP/Contents/MacOS/HendrixAudio" native/HendrixAudio.swift
codesign --force --sign - "$APP"
echo "Built $APP"
