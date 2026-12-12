<p align="center">
  <img src="public/media/orb.webp" alt="palantir seeing stone" width="160" />
</p>

<h1 align="center">palantir</h1>

<p align="center">
  <em>"All we have to decide is what to do with the time that is given us."</em>
</p>

<p align="center">
  A quiet focus timer for macOS — a seeing stone, a bronze bell, a chronicle of your hours, and optional Spotify controls.<br/>
  Native Cocoa + WebKit · Universal Apple Silicon &amp; Intel · macOS 13.0+ · Local-only
</p>

<p align="center">
  <img src="docs/screenshot.webp" alt="palantir focus timer and floating 320×320 mini-player on macOS" width="880" />
</p>

---

## What is palantir?

**palantir** is a calm, distraction-free study and deep-work timer built for macOS without Electron bloat, accounts, or cloud sync. Launch it from Spotlight or your terminal, name the work before you, and let the seeing stone keep the watch.

When a session ends, a bronze bell tolls and your completed time is inscribed in **The Chronicle** — a private, local ledger of your focus rhythm, streaks, and gradual rise through the Orders of the Istari.

---

## Features

### Focus Cycles & Bronze Bell
- **Three modes** — *Focus*, *Short break*, and *Long break* (defaults: 25 / 5 / 15 min across a 4-session cycle; customizable from 1–180 minutes and 1–12 sessions per long break).
- **Task prompt & custom tags** — Jot down *"What do you want to focus on?"* and pick from customizable task tags (editable in Settings) so every completed session is labeled and grouped in your Chronicle.
- **Finish early & forgiving Undo** — Done with a watch at minute 22 of 25? Click **Finish early** to bank your active minutes as an *Early focus* entry and move straight to a break (without advancing the long-break cycle). Resetting or switching modes mid-watch also offers a 10-second **Undo**.
- **Independent bell & notification alerts** — Toggle **Play bell** (with an instant **Preview** button) and **Show notification** separately in Settings; macOS notification permission is only requested when you enable notifications.
- **Menu bar timer & keyboard shortcuts** — Follow the live countdown directly in the macOS menu bar (closing the main window hides it cleanly without interrupting a watch), and control the timer with `Space`, `R`, `1`/`2`/`3`, `M`, `⌘,`, and `⌘L`.
- **Sleep-safe clock** — Tracks deadlines rather than blind ticks, so waking your Mac reconciles cleanly without inventing unattended sessions.
- **Optional auto-start** — Choose whether breaks or focus sessions begin automatically or wait for your hand.

### Everyday controls

- **Menu bar** — Click the timer to open the native popover. Check your task, remaining time, and completed sessions, start or pause a watch, reset it, open the mini-player, or reach the Chronicle, Settings, and Quit.
- **Timer presets** — Load Classic, Deep work, or Quick start in Settings. To make your own, set the durations and cycle length, enter a name, choose **Add**, then **Save changes**. Load a custom preset to update or delete it. Presets apply to ready and future timers. Running and paused watches keep their duration.
- **Zen mode** — Press `Z` or click **Zen** for just the stone and countdown. Click the stone or press Space to start or pause. Press Escape or `Z` to return.
- **Orb progress** — Enable **Orb progress ring** in Settings to see the time remaining. The stone glows gold during focus and blue during rest. The glow and completion pulse respect Reduce Motion.

Open **Settings → Mac & global shortcuts** to configure this Mac. These controls take effect immediately and are excluded from portable backups. All are off by default.

- **Launch at login** starts the app when you sign in. If macOS requests approval, allow palantir under **System Settings → General → Login Items**.
- **Menu bar only** hides the Dock icon and opens with the main window closed on subsequent launches. Click the menu bar timer and choose **Show timer** to bring the window back.
- **Global shortcuts** use Option + Shift + Command and a number from 1 to 9 for start/pause, reset, mini-player, or show timer. If registration fails, your previous binding stays active. Choose **Off** for one action or **Disable all shortcuts**.

### Floating Mini-Player
- Pop out a compact **320×320 orb tile** that floats above your workspace and follows you across macOS Spaces and full-screen apps.
- Shows the countdown, play/pause, current mode, and (if enabled) compact Spotify controls.
- When run in the browser via `npm run dev`, supports Document Picture-in-Picture pinning (`Keep on top`).

### The Chronicle & Wizard Orders
Every completed session is saved locally and visualized inside **The Chronicle** — click your rank bar at the bottom of the timer (or open **Settings → Chronicle & backup** if you hide the wizard rank):

- **Year of the Seeing Stone** — Select a day on the heatmap or use the arrow keys and Enter to open its sessions. All dates returns to the calendar.
- **Projects and tags** — Enter a project beside the task tags, or add it to a past entry with Edit. Combine project and tag filters at the top of the Chronicle to update the summaries, charts, records and ledger together. Tags apply to focus sessions. Projects also include breaks.
- **Weekly Review** — See focus time since Sunday, the previous full week, your three busiest local hours, best day, best week and longest streak. Set optional daily and weekly goals in minutes in Settings. Clear a goal to disable it.
- **Export CSV** — Export every matching ledger entry, including results beyond the first page. The day view includes full sessions with active time on that day. CSV includes UTC timestamps, local finish dates and active milliseconds. JSON backups always include the full Chronicle.
- **Hours & Rest** — Stacked focus vs. break bar charts across `7D`, `30D`, `1Y`, and `All`.
- **Watches of the Day** — A 24-hour rhythm chart from Midnight through Dawn, Noon, and Dusk showing your peak hours.
- **Unbroken Watch & Daily Measure** — Today's focus, current and longest day streaks, 30-day active daily average, and rest ratio. Each local day with active focus time counts toward your streak. A session crossing midnight can count toward two days, but its completion counts only on the day it ends. Paused time earns no credit.
- **Search, Correct & Full Local Backup** — Search entries by task, tag, or date, edit typos or undo accidental deletes inline, inspect every chart with keyboard arrows or collapsible data tables, and **Export / Import** versioned backups (preserving Chronicle history, presets, and portable timer settings) natively via macOS Save/Open panels.

As your focus hours accumulate, you gain levels and ascend through the **Orders of the Istari**:

| Order | Title | Hours Required |
| :--- | :--- | ---: |
| **Shire-scholar** | *Perian* | 0h |
| **Lore-master** | *Imladris* | 10h |
| **Blue Wizard** | *Ithryn Luin* | 50h |
| **Brown Wizard** | *Aiwendil* | 150h |
| **Grey Wizard** | *Mithrandir* | 500h |
| **White Wizard** | *Head of the Council* | 1,000h |
| **Maia of Valinor** | *Ainur* | 2,000h |

After three focus sessions, the stone also reads your working pattern and bestows a dynamic **epithet** — from *Necromancer of Dol Guldur* (late-night scholar) and *Herald of Dawn* (early riser) to *Deep-delver of Khazad-dûm* (long 45+ min sessions), *Chronomancer of the Glass* (disciplined breaks), *Keeper of the Secret Fire* (unbroken 7+ day streaks), *Swift-strider*, or *Wayfarer of the Long Road*. Prefer pure minimalism? Toggle **Show wizard rank** off in Settings.

### Optional Spotify Controls
- Turn on **Show Spotify** in Settings to display the active track, artist, and album cover in the dock — plus previous, play/pause, and next controls (also mirrored in the mini-player).
- Talks directly to the Spotify desktop app via native macOS Apple Events — no API keys, no OAuth login, and it quietly disappears whenever Spotify is closed or idle.

### Themes & Artwork
- **Themes** — Follow **System**, or lock to **Dark** or **Light**.
- **Artwork** — Switch between the **Seeing stone** (obsidian orb) and the **Wizard staff**.

---

## Install on macOS

Requires **macOS 13.0 (Ventura)** or later (universal binary for Apple Silicon & Intel).

### Via Homebrew (recommended)

```zsh
brew tap rexnowacki/palantir https://github.com/rexnowacki/palantir
brew install --cask palantir
```

This installs `/Applications/palantir.app`, clears macOS quarantine automatically, and links the `palantir` CLI onto your `PATH` so you can summon it straight from Terminal:

```zsh
palantir
```

To upgrade later:

```zsh
brew upgrade --cask palantir
```

To uninstall (add `--zap` to also remove saved preferences and Chronicle storage):

```zsh
brew uninstall --cask palantir
```

### Direct download

1. Download `palantir.zip` from the [Releases](https://github.com/rexnowacki/palantir/releases) page.
2. Unzip it and move `palantir.app` to `/Applications`.
3. Clear macOS quarantine once (releases are ad-hoc signed):

```zsh
xattr -dr com.apple.quarantine /Applications/palantir.app
```

### Enabling Spotify controls

1. Open **Settings** inside `palantir` and toggle **Show Spotify** on.
2. While Spotify is running, macOS will prompt once for permission to let `palantir` control Spotify.
3. Because releases are ad-hoc signed, you may need to re-enable the checkbox under **System Settings → Privacy & Security → Automation** after upgrading.

---

## Privacy & Local Storage

`palantir` keeps your active timer state, preferences, and full Chronicle history locally on your machine in the app's WebKit data store (`~/Library/WebKit/local.palantir.timer`). There are no accounts, no analytics, and no telemetry. If you turn on **Show Spotify**, the app loads the current track's album cover image over HTTPS from Spotify's image servers. Use **Export backup** inside *The Chronicle* to save history, pending completions, and settings. If storage is unavailable, the app warns you that it cannot create a full backup.

### Rolling local backups

In **Chronicle → Local Backups**, choose the last 3, 7, 14 or 30 snapshots. Automatic snapshots are off by default. Once a session is saved, changes to history or portable settings create a new snapshot. Snapshots live in the app’s local IndexedDB storage and share the device with your Chronicle. Keep a separate JSON export for device loss or migration.

Reducing retention prunes old copies. Turning snapshots off preserves existing copies and reveals **Clear local snapshots**. To recover, expand the list, select **Preview**, review the session counts and settings changes, then confirm or cancel. A merge keeps your current edits and adds missing sessions.

### Restoring the Chronicle

Use **Import JSON** to preview a backup, then confirm to merge it with readable history. Existing sessions are kept, duplicate IDs are skipped, and valid backup settings are applied. The import reports rejected entries, including those whose active segments overlap or disagree with the recorded duration.

If the Chronicle is unreadable, use **Export raw data** to keep a separate copy. Choose **Restore from backup**, select a Palantir v1 or v2 backup, then choose **Confirm restore** or **Cancel**. Recovery saves the damaged data locally before replacing it and includes queued completions once. If validation or saving fails, the original stays in place.

---

## Development & Releasing

Requires Node.js (22+ recommended) and Xcode Command Line Tools (`clang`) to package the macOS app.

```zsh
npm install
npm run dev        # run the web UI locally in your browser
npm test           # run unit tests
npm run test:webkit # run isolated Chronicle UI checks on macOS
npm run build      # type-check and build the static web bundle
npm run build:mac  # compile universal Cocoa/WebKit wrapper and build palantir.app
npm run dist:mac   # build palantir.app and archive dist-mac/palantir.zip
```

If you build locally and want quick shortcuts to your local `palantir.app`, run `./Install palantir.command` to symlink it onto your Desktop and into `~/.local/bin/palantir`.

### Publishing a release

Pushing a version tag triggers `.github/workflows/release.yml`, which builds the universal `palantir.zip`, creates a GitHub Release, and updates `Casks/palantir.rb` on `main` automatically:

```zsh
version="v$(node -p "require('./package.json').version")"
git tag "$version"
git push origin "$version"
```
