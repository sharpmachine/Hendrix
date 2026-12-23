#!/bin/sh
# Builds "Hendrix Logic", the helper that puts a riff into a new Logic project.
# Needs Apple's command line tools (xcode-select --install).
# macOS asks for the Accessibility permission again after each rebuild that changes it.
set -e
cd "$(dirname "$0")/.."
APP="$HOME/Library/Application Support/Hendrix/Hendrix Logic.app"
mkdir -p "$APP/Contents/MacOS"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.sharpmachine.hendrix.logic</string>
  <key>CFBundleName</key><string>Hendrix Logic</string>
  <key>CFBundleExecutable</key><string>HendrixLogic</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
</dict></plist>
PLIST
swiftc -O -swift-version 5 -suppress-warnings -o "$APP/Contents/MacOS/HendrixLogic" native/HendrixLogic.swift
codesign --force --sign - "$APP"
echo "Built $APP"
