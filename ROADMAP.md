# Palantir roadmap

The milestones below are proposed groupings. Check off each item once its behavior has been verified.

Keep the timer quiet, preserve the seeing stone and Chronicle aesthetic, and keep personal data local. Existing sessions and backups should survive every upgrade.

## v1.2.1 — Protect the timer and Chronicle

### Reproduced issues

- [x] **Keep the timer running through storage failures.** Distinguish a failed read from an empty store and retain the last successful read while a write is pending. See [sessionSync.ts](src/sessionSync.ts) and [useSession.ts](src/useSession.ts).
  - [x] Add a regression test that starts from a saved ready timer, fails both reads and writes on Start, then restores storage on the next tick. Verify the original running deadline survives in memory and on disk.
- [x] **Restore a backup over unreadable history.** Offer raw export and an explicit recovery action. Validate the replacement before changing stored data, preserve the original, and replay pending sessions exactly once. See [history.ts](src/history.ts) and [Chronicle.tsx](src/Chronicle.tsx).
  - [x] Test a damaged Chronicle with a queued session. Verify cancellation, invalid files, and failed writes leave the original recoverable. Verify a valid restore survives relaunch.
- [x] **Keep imported time consistent across charts.** Validate timestamps, segment order, overlap, session boundaries, and total active duration before accepting an entry. Preserve support for older entries without segments. See [history.ts](src/history.ts) and [analytics.ts](src/analytics.ts).
  - [x] Test an entry reporting one minute with a ten-minute segment. Reject it with a clear message. Verify valid paused and midnight-spanning sessions agree across daily, hourly, tag, and lifetime totals.

### Additional fixes and checks

- [x] Guard [Undo](src/main.tsx) against newer activity. Reset in the main window, start a session in the mini-player, then verify Undo cannot replace it.
- [x] Include pending completions in backups without duplicates. Distinguish unavailable storage from an empty Chronicle and warn when a full backup cannot be made.
- [x] Decide whether streaks count days with active focus time or only completion days. Document the rule and test midnight, pauses, and daylight saving changes in [lore.ts](src/lore.ts) and [analytics.ts](src/analytics.ts).
- [x] Checked the [v1.2.0 release run](https://github.com/rexnowacki/palantir/actions/runs/48369953236). No runner picked up the job, so no archive was published. The [Homebrew cask](Casks/palantir.rb) matches the published v1.1.0 checksum. Leave it in place until the next successful release.
- [x] Run tests and production builds on pull requests. Keep publishing restricted to the release workflow.

## v1.3.0 — Everyday timer controls

- [x] Build a native menu bar popover with the orb, countdown, current task, cycle progress, and playback controls.
- [x] Add configurable global shortcuts with conflict detection and an off switch.
- [x] Add optional launch at login and menu-bar-only operation. Keep Settings and Quit easy to reach.
- [x] Test native deadline scheduling with the main window hidden, the mini-player open, and a simulated eight-hour sleep/wake interval. Prevent duplicate bells and notifications.
- [x] Add named timer presets that preserve the duration of an active session.
- [x] Add subtle orb motion for focus, rest, and completion, an optional progress ring, and support for Reduce Motion.
- [x] Add a Zen mode with just the orb and countdown.

## v1.4.0 — Chronicle and reflection

- [x] Make heatmap days open their sessions with mouse and keyboard.
- [x] Apply tag and project filters consistently across charts, summaries, and the ledger.
- [x] Add a weekly review with focus time, most productive hours, and comparison with the previous week.
- [x] Add optional daily and weekly goals and personal records for days, weeks, and streaks.
- [x] Export filtered sessions to CSV while keeping JSON as the full backup format.
- [x] Add rolling local backups with retention controls, restore previews, and a tested recovery path.
- [x] Keep the wizard tooltip closed when focus returns from the Chronicle so Spotify controls stay visible.

## v2.0.0 — Storage and distribution

- [ ] Measure startup, search, and save times with several years of history. Compare IndexedDB and native SQLite against the current storage approach.
- [ ] Introduce a storage interface and test migration on a copy of existing data. Verify entry counts, durations, preferences, and rollback before retiring the old store.
- [ ] Evaluate Sparkle for automatic updates, including signing, failed updates, and compatibility with Homebrew installations.

## Engineering work alongside features

- [ ] Share completion, history recording, and alert handling between normal and early finishes in [useSession.ts](src/useSession.ts).
- [ ] Split [Chronicle.tsx](src/Chronicle.tsx) into charts, ledger, backup controls, and navigation. Preserve keyboard navigation and focus restoration.
- [ ] Profile the 200 ms timer refresh and reduce unnecessary renders and storage reads without delaying completion.
- [ ] Upgrade React in a separate change with tests for modal focus, shortcuts, and mini-player synchronization.
- [ ] Add integration coverage for multiple windows, storage recovery, and the native app lifecycle.

## Ideas to explore

- [ ] Try optional overtime counting. Decide how it interacts with auto-start and how extra minutes appear in the Chronicle.
- [ ] Try a brief completion summary that leaves automatic breaks uninterrupted.

## Release checklist

Copy this checklist into each release issue or pull request.

- [ ] Run `npm test` and `npm run build`.
- [ ] Run `npm run dist:mac` on macOS. Verify the archive, bundle version, and Intel and Apple Silicon architectures.
- [ ] Check start, pause, resume, reset, Undo, early finish, and long-break progression across the main window, mini-player, and menu bar.
- [ ] Check hidden-window completion, sleep and wake, and relaunch. Verify one history entry per completion and no duplicate alerts.
- [ ] Round-trip a full backup and import a legacy backup using disposable data. Verify settings, session counts, and focus totals.
- [ ] Update the README and release notes. After publishing, verify the download and Homebrew checksum.
