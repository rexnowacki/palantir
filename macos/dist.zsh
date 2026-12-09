#!/bin/zsh -ef
root=${0:A:h:h}
app="$root/palantir.app"
out_dir="$root/dist-mac"
archive="$out_dir/palantir.zip"

[[ -x "$app/Contents/MacOS/PalantirTimer" && -r "$app/Contents/Resources/site/index.html" ]] || {
  print -u2 'Build palantir.app before creating the archive.'
  exit 1
}

mkdir -p "$out_dir"
rm -f "$archive"
/usr/bin/ditto -c -k --sequesterRsrc --keepParent "$app" "$archive"
shasum -a 256 "$archive"
