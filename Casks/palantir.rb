cask "palantir" do
  version "1.3.0"
  sha256 "08553221532129b14958a5f133c5fd2ed443ed167e1d2ecfce0139ffb0ac2298"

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
