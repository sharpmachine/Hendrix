#!/bin/sh
# Builds HendrixCut, the helper that takes deleted bars out of a riff's recording.
# Needs Apple's command line tools (xcode-select --install).
set -e
cd "$(dirname "$0")/.."
DIR="$HOME/Library/Application Support/Hendrix"
mkdir -p "$DIR"
swiftc -O -swift-version 5 -suppress-warnings -o "$DIR/HendrixCut" native/HendrixCut.swift
echo "Built $DIR/HendrixCut"
