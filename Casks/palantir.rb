cask "palantir" do
  version "1.0.1"
  sha256 "4fd136f0a818da20384cbb38f03d5dd079fa741ee3dbcf5b13da00a346d20764"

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
