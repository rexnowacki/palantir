cask "palantir" do
  version "1.4.0"
  sha256 "72bed970e287b5952127ebe24c5c7179f60bca2632f6e14e67e73ed3b9d2e51e"

  url "https://github.com/rexnowacki/palantir/releases/download/v#{version}/palantir.zip"
  name "palantir"
  desc "Quiet focus timer for macOS with optional Spotify controls"
  homepage "https://github.com/rexnowacki/palantir"

  depends_on macos: ">= :ventura"

  app "palantir.app"
  binary "#{appdir}/palantir.app/Contents/MacOS/palantir"

  postflight do
    system_command "/usr/bin/xattr",
                   args:         ["-dr", "com.apple.quarantine", "#{appdir}/palantir.app"],
                   must_succeed: false
  end

  zap trash: [
    "~/Library/Caches/local.palantir.timer",
    "~/Library/Preferences/local.palantir.timer.plist",
    "~/Library/Saved Application State/local.palantir.timer.savedState",
    "~/Library/WebKit/local.palantir.timer",
  ]
end
