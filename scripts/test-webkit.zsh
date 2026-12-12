#!/bin/zsh -ef
set -e
cd "${0:A:h:h}"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT
xcrun clang -fobjc-arc -framework WebKit -framework Cocoa tests/ChronicleWebKit.m -o "$build_dir/ChronicleWebKit"
"$build_dir/ChronicleWebKit" "$PWD/dist/index.html" "$PWD/tests/chronicle-webkit.js"
