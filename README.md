# palantir

A quiet focus timer for macOS (Ventura 13.0+, Apple Silicon & Intel) with optional Spotify playback controls.

## Install on macOS

### Via Homebrew (recommended)

```zsh
brew tap rexnowacki/palantir https://github.com/rexnowacki/palantir
brew install --cask palantir
```

This installs `/Applications/palantir.app` and links the `palantir` CLI command onto your `PATH`.

To update later:

```zsh
brew upgrade --cask palantir
```

### Direct download

Download `palantir.zip` from the [Releases](https://github.com/rexnowacki/palantir/releases) page, unzip it, move `palantir.app` to `/Applications`, and clear macOS quarantine once (the app is ad-hoc signed):

```zsh
xattr -dr com.apple.quarantine /Applications/palantir.app
```

### Spotify permissions

On first launch while Spotify is running, macOS prompts once to allow `palantir` to control Spotify. Because releases are ad-hoc signed, you may need to re-enable it under **System Settings → Privacy & Security → Automation** after upgrading.

## Development & Releasing

```zsh
npm install
npm run dev       # run web UI in browser
npm run build:mac # build universal palantir.app
npm run dist:mac  # build palantir.app and dist-mac/palantir.zip
```

To publish a new version (builds `palantir.zip`, creates a GitHub Release, and updates `Casks/palantir.rb` automatically):

```zsh
git tag v1.0.1
git push origin v1.0.1
```
