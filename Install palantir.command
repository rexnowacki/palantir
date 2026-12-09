#!/bin/zsh -ef
root=${0:A:h}
app="$root/palantir.app"
[[ -x "$app/Contents/MacOS/PalantirTimer" && -r "$app/Contents/Resources/site/index.html" ]] || {
  print -u2 'The built palantir.app needs to be in the same folder as this installer.'
  exit 1
}
link_launcher() {
  local source_path=$1 destination=$2
  if [[ -L "$destination" && "${destination:A}" == "${source_path:A}" ]]; then return; fi
  if [[ -e "$destination" || -L "$destination" ]]; then
    print -u2 "Already in use: $destination"
    return 1
  fi
  ln -s "$source_path" "$destination"
}
# Both shortcuts open the same app and timer session.
link_launcher "$app" "$HOME/Desktop/palantir.app"
mkdir -p "$HOME/.local/bin"
link_launcher "$app/Contents/MacOS/palantir" "$HOME/.local/bin/palantir"
print 'Ready. Double-click palantir on your Desktop, or type palantir in Terminal.'
