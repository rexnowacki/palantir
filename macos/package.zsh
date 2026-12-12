#!/bin/zsh -ef
root=${0:A:h:h}
contents="$root/palantir.app/Contents"
[[ -r "$root/dist/index.html" ]] || { print -u2 'Build the timer before packaging.'; exit 1; }
rm -rf "$contents/Resources/site"
mkdir -p "$contents/MacOS" "$contents/Resources/site"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT
xcrun clang -fobjc-arc -arch arm64 -arch x86_64 -mmacosx-version-min=13.0 \
  -framework Carbon -framework ServiceManagement -framework Cocoa -framework WebKit -framework UniformTypeIdentifiers -framework UserNotifications \
  "$root/macos/Palantir.m" "$root/macos/MacSettings.m" "$root/macos/Spotify.m" "$root/macos/Export.m" "$root/macos/Bell.m" -o "$build_dir/PalantirTimer"
install -m 755 "$build_dir/PalantirTimer" "$contents/MacOS/PalantirTimer"
install -m 755 "$root/macos/launcher" "$contents/Resources/launcher"
ln -sfn ../Resources/launcher "$contents/MacOS/palantir"
install -m 644 "$root/macos/Info.plist" "$contents/Info.plist"
app_version="${VERSION:-}"
if [[ -z "$app_version" && -r "$root/package.json" ]]; then
  app_version=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version)' "$root/package.json")
fi
if [[ -n "$app_version" ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${app_version#v}" "$contents/Info.plist"
fi
if [[ -n "${BUILD_NUMBER:-}" ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$contents/Info.plist"
fi
install -m 644 "$root/macos/palantir.icns" "$contents/Resources/palantir.icns"
install -m 644 "$root/assets/bronze-bell.wav" "$contents/Resources/bronze-bell.wav"
/usr/bin/ditto "$root/dist" "$contents/Resources/site"
/usr/bin/codesign --force --sign - "$contents:h"

