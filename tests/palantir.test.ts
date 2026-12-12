import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import {
  completedDuration,
  completedSegments,
  completedStart,
  configure,
  decode,
  decodePreferences,
  defaultTags,
  finishEarly,
  initialSession,
  pauseSnapshot,
  reconcile,
  remaining,
  sanitizeTags,
  selectMode,
  toggle,
  transitionMessage,
  undoDiscardIfUnchanged,
} from '../src/timer'
import {
  backupEntries,
  clearPendingEntries,
  deleteHistoryEntry,
  exportHistoryJson,
  flushPendingEntries,
  getPendingEntries,
  inspectStoredHistory,
  mergeImportedHistory,
  previewImport,
  readHistory,
  recordCompletedSession,
  restoreHistoryEntry,
  updateHistoryEntry,
} from '../src/history'
import { stepSessionSync } from '../src/sessionSync'
import { aggregateByDay, buildHourlyRhythm, buildTagBreakdown, splitEntryByLocalDay } from '../src/analytics'
import { activeOn, filterSessions, sessionsCsv, weeklyReview } from '../src/review'
import { buildWizardProfile } from '../src/lore'

const store = new Map<string, string>()
let failStorageReads = false
let failStorageWrites = false
let dispatchedEvents = 0

;(globalThis as unknown as { window: unknown }).window = {
  dispatchEvent() { dispatchedEvents++ },
  addEventListener() {},
  removeEventListener() {},
}
;(globalThis as unknown as { Event: unknown }).Event = class MockEvent {
  type: string
  constructor(type: string) { this.type = type }
}
;(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem(key: string) {
    if (failStorageReads) throw new Error('Unavailable')
    return store.get(key) ?? null
  },
  setItem(key: string, value: string) {
    if (failStorageWrites) throw new Error('QuotaExceededError')
    store.set(key, value)
  },
  removeItem(key: string) { store.delete(key) },
  clear() { store.clear() },
}

beforeEach(() => {
  store.clear()
  failStorageReads = false
  failStorageWrites = false
  dispatchedEvents = 0
  clearPendingEntries()
})

describe('timer state machine', () => {
  it('runs a 4-session Pomodoro cycle and resets after the long break', () => {
    let s = initialSession()
    let t = 1_700_000_000_000
    const offeredBreaks: string[] = []

    for (let i = 0; i < 4; i++) {
      assert.equal(s.mode, 'focus')
      s = toggle(s, t)
      t += 25 * 60_000
      s = reconcile(s, t)
      offeredBreaks.push(s.mode)
      assert.equal(s.clock.status, 'ready')

      const breakMs = s.preferences[s.mode] * 60_000
      s = toggle(s, t)
      t += breakMs
      s = reconcile(s, t)
    }

    assert.deepEqual(offeredBreaks, ['short', 'short', 'short', 'long'])
    assert.equal(s.mode, 'focus')
    assert.equal(s.completed, 0)
  })

  it('settles a single expired session after an 8-hour jump even with auto-start enabled', () => {
    let s = initialSession()
    s = configure(s, { ...s.preferences, autoBreak: true, autoFocus: true })
    const start = 1_700_000_000_000
    s = toggle(s, start)
    const next = reconcile(s, start + 8 * 3_600_000)

    assert.equal(next.completed, 1)
    assert.equal(next.mode, 'short')
    assert.equal(next.clock.status, 'ready')
  })

  it('preserves active session duration when preferences change mid-session', () => {
    let s = initialSession()
    const start = 1_700_000_000_000
    s = toggle(s, start)
    s = configure(s, { ...s.preferences, focus: 50 })

    assert.equal(completedDuration(s), 25 * 60_000)
    assert.equal(remaining(s, start), 25 * 60_000)
  })

  it('preserves startedAt and active segments across pauses and serialization', () => {
    const at = (h: number, m: number) => new Date(2026, 11, 9, h, m, 0, 0).getTime()
    let s = initialSession()
    s = toggle(s, at(9, 0))
    s = toggle(s, at(9, 10)) // pause after 10 min
    s = toggle(s, at(10, 40)) // resume after 90 min

    const decoded = decode(JSON.stringify(s))
    assert.ok(decoded)
    assert.equal(completedStart(decoded), at(9, 0))
    assert.deepEqual(completedSegments(decoded), [
      [at(9, 0), at(9, 10)],
      [at(10, 40), at(10, 55)],
    ])
  })
})

describe('history persistence', () => {
  it('supports export/import round-trips and deduplicates repeat imports', () => {
    const endedAt = 1_700_000_000_000
    assert.equal(
      recordCompletedSession({
        mode: 'focus',
        startedAt: endedAt - 25 * 60_000,
        endedAt,
        durationMs: 25 * 60_000,
        task: 'Write tests',
      }),
      'saved',
    )
    assert.equal(
      recordCompletedSession({
        mode: 'focus',
        endedAt,
        durationMs: 25 * 60_000,
      }),
      'duplicate',
    )

    const exported = exportHistoryJson(readHistory())
    assert.deepEqual(mergeImportedHistory(exported), { ok: true, added: 0, duplicates: 1, rejected: 0, total: 1 })

    store.clear()
    assert.deepEqual(mergeImportedHistory(exported), { ok: true, added: 1, duplicates: 0, rejected: 0, total: 1 })
    assert.equal(readHistory().length, 1)
  })

  it('reports storage write failures, queues pending completions, and flushes on recovery without double credit', () => {
    const endedAt = 1_700_000_000_000
    recordCompletedSession({ mode: 'focus', endedAt, durationMs: 25 * 60_000, task: 'Backup' })
    const exported = exportHistoryJson(readHistory())

    store.clear()
    dispatchedEvents = 0
    failStorageWrites = true

    assert.deepEqual(mergeImportedHistory(exported), { ok: false, reason: 'storage' })
    assert.equal(readHistory().length, 0)
    assert.equal(dispatchedEvents, 0)

    const failedEnd = endedAt + 60_000
    assert.equal(
      recordCompletedSession({ mode: 'focus', endedAt: failedEnd, durationMs: 25 * 60_000, task: 'Recovered watch' }),
      'error',
    )
    assert.equal(readHistory().length, 0)
    assert.equal(getPendingEntries().length, 1)
    assert.equal(dispatchedEvents, 0)

    // Storage recovers: pending completion flushes cleanly once and never double-credits.
    failStorageWrites = false
    assert.deepEqual(flushPendingEntries(), { status: 'ok', saved: 1, remaining: 0 })
    assert.equal(getPendingEntries().length, 0)
    assert.equal(readHistory().length, 1)
    assert.equal(readHistory()[0].task, 'Recovered watch')

    assert.equal(
      recordCompletedSession({ mode: 'focus', endedAt: failedEnd, durationMs: 25 * 60_000, task: 'Recovered watch' }),
      'duplicate',
    )
    assert.equal(readHistory().length, 1)
  })

  it('preserves an unreadable stored Chronicle instead of overwriting it', () => {
    const rawCorrupt = '{"corrupted": true, "entries": "not-an-array"}'
    store.set('palantir.history.v1', rawCorrupt)

    assert.deepEqual(inspectStoredHistory(), { status: 'corrupt', raw: rawCorrupt })
    assert.equal(
      recordCompletedSession({ mode: 'focus', endedAt: 1_700_000_000_000, durationMs: 25 * 60_000, task: 'Safe' }),
      'corrupt',
    )
    assert.equal(store.get('palantir.history.v1'), rawCorrupt)
    assert.equal(store.get('palantir.history.corrupt.v1'), rawCorrupt)
    assert.equal(getPendingEntries().length, 1)

    const validBackup = exportHistoryJson([{
      id: '1700000000000:focus:1500000',
      mode: 'focus',
      startedAt: 1_699_998_500_000,
      endedAt: 1_700_000_000_000,
      durationMs: 1_500_000,
    }])
    assert.deepEqual(mergeImportedHistory(validBackup), { ok: false, reason: 'corrupt' })
    assert.equal(store.get('palantir.history.v1'), rawCorrupt)
  })

  it('reports added, duplicate, and rejected counts for mixed backup files', () => {
    const existingEnd = 1_700_000_000_000
    const newEnd = 1_700_003_600_000
    recordCompletedSession({ mode: 'focus', endedAt: existingEnd, durationMs: 25 * 60_000, task: 'Existing' })
    const existingEntry = readHistory()[0]

    const mixed = JSON.stringify({
      app: 'palantir',
      version: 1,
      entries: [
        existingEntry,
        {
          id: `${newEnd}:focus:1500000`,
          mode: 'focus',
          startedAt: newEnd - 1_500_000,
          endedAt: newEnd,
          durationMs: 1_500_000,
          task: 'Imported',
        },
        { id: '', mode: 'focus', startedAt: 0, endedAt: 1, durationMs: -5 },
      ],
    })

    assert.deepEqual(mergeImportedHistory(mixed), {
      ok: true,
      added: 1,
      duplicates: 1,
      rejected: 1,
      total: 2,
    })

    const allInvalid = JSON.stringify({ entries: [{ bad: true }, { nope: 2 }] })
    assert.deepEqual(mergeImportedHistory(allInvalid), {
      ok: false,
      reason: 'invalid',
      rejected: 2,
    })
  })
})

describe('session persistence recovery', () => {
  it('keeps the live timer running when a session write fails and retries until storage recovers', () => {
    const start = 1_700_000_000_000
    const initial = selectMode(initialSession(), 'short')
    let persisted: string | null = JSON.stringify(initial)
    let allowWrite = false

    const read = () => persisted
    const write = (raw: string) => {
      if (!allowWrite) return false
      persisted = raw
      return true
    }

    // User starts short break while storage writes fail.
    const step1 = stepSessionSync(
      { current: initial, lastRead: persisted, pendingWrite: false },
      { time: start, read, write, change: (s, t) => toggle(s, t) },
    )
    assert.equal(step1.next.clock.status, 'running')
    assert.equal(step1.pendingWrite, true)
    assert.equal(step1.saveFailed, true)
    assert.equal(step1.lastRead, persisted)

    // Subsequent tick while storage is still failing must NOT revert to the old ready state.
    const step2 = stepSessionSync(
      { current: step1.next, lastRead: step1.lastRead, pendingWrite: step1.pendingWrite },
      { time: start + 200, read, write },
    )
    assert.equal(step2.next.clock.status, 'running')
    assert.equal(step2.pendingWrite, true)
    assert.equal(step2.saveFailed, true)

    // Storage recovers: pending session state flushes cleanly.
    allowWrite = true
    const step3 = stepSessionSync(
      { current: step2.next, lastRead: step2.lastRead, pendingWrite: step2.pendingWrite },
      { time: start + 400, read, write },
    )
    assert.equal(step3.next.clock.status, 'running')
    assert.equal(step3.pendingWrite, false)
    assert.equal(step3.saveFailed, false)
    assert.equal(decode(persisted)?.clock.status, 'running')
  })
})

describe('paused session analytics and dawn epithet', () => {
  it('keeps original start time and splits paused focus time across active hours', () => {
    const at = (h: number, m: number) => new Date(2026, 11, 9, h, m, 0, 0).getTime()
    let s = initialSession()
    s = toggle(s, at(9, 0))
    s = toggle(s, at(9, 10))
    s = toggle(s, at(10, 40))

    const settled = reconcile(s, at(10, 55))
    assert.notEqual(settled, s)
    assert.equal(s.clock.status, 'running')

    const status = recordCompletedSession({
      mode: s.mode,
      startedAt: completedStart(s),
      endedAt: s.clock.end,
      durationMs: completedDuration(s),
      task: 'Paused work',
      segments: completedSegments(s),
    })
    assert.equal(status, 'saved')

    const entries = readHistory()
    assert.equal(entries.length, 1)
    assert.equal(entries[0].startedAt, at(9, 0))
    assert.equal(entries[0].endedAt, at(10, 55))
    assert.equal(entries[0].durationMs, 25 * 60_000)

    const rhythm = buildHourlyRhythm(entries)
    assert.equal(rhythm[9].focusMs, 10 * 60_000)
    assert.equal(rhythm[9].focusCount, 1)
    assert.equal(rhythm[10].focusMs, 15 * 60_000)
    assert.equal(rhythm[10].focusCount, 1)

    // Segments survive export/import round-trip
    const json = exportHistoryJson(entries)
    store.clear()
    assert.deepEqual(mergeImportedHistory(json), { ok: true, added: 1, duplicates: 0, rejected: 0, total: 1 })
    const reimported = readHistory()
    assert.deepEqual(reimported[0].segments, [
      [at(9, 0), at(9, 10)],
      [at(10, 40), at(10, 55)],
    ])
  })

  it('preserves early-morning Herald of Dawn credit when a dawn session is paused past 9am', () => {
    const day = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m, 0, 0).getTime()
    for (const d of [7, 8, 9]) {
      let s = initialSession()
      s = toggle(s, day(d, 8, 45))
      s = toggle(s, day(d, 8, 55))
      s = toggle(s, day(d, 10, 0))
      assert.equal(s.clock.status, 'running')
      recordCompletedSession({
        mode: s.mode,
        startedAt: completedStart(s),
        endedAt: s.clock.end,
        durationMs: completedDuration(s),
        segments: completedSegments(s),
      })
    }

    const profile = buildWizardProfile(readHistory(), day(9, 12, 0))
    assert.equal(profile.epithet?.id, 'dawn')
  })
})

describe('customizable task tags', () => {
  it('sanitizes tags, defaults legacy saves, and clears removed active tags', () => {
    assert.deepEqual(sanitizeTags(['  Writing ', 'writing', '', 'Deep   work']), ['Writing', 'Deep work'])

    const legacy = JSON.parse(JSON.stringify(initialSession()))
    delete legacy.tag
    delete legacy.preferences.tags
    const decoded = decode(JSON.stringify(legacy))
    assert.ok(decoded)
    assert.equal(decoded.tag, '')
    assert.deepEqual(decoded.preferences.tags, [...defaultTags])

    let s = { ...initialSession(), tag: 'Writing' }
    s = configure(s, { ...s.preferences, tags: ['Coding', 'Design'] })
    assert.equal(s.tag, '')
    assert.deepEqual(s.preferences.tags, ['Coding', 'Design'])
  })

  it('persists tags across export/import and builds focus breakdown', () => {
    const base = 1_700_000_000_000
    recordCompletedSession({ mode: 'focus', endedAt: base, durationMs: 30 * 60_000, task: 'Spec', tag: 'Writing' })
    recordCompletedSession({ mode: 'focus', endedAt: base + 3_600_000, durationMs: 60 * 60_000, task: 'API', tag: 'Coding' })
    recordCompletedSession({ mode: 'focus', endedAt: base + 7_200_000, durationMs: 10 * 60_000, task: 'Inbox' })

    const exported = exportHistoryJson(readHistory())
    store.clear()
    assert.deepEqual(mergeImportedHistory(exported), { ok: true, added: 3, duplicates: 0, rejected: 0, total: 3 })

    const breakdown = buildTagBreakdown(readHistory())
    assert.equal(breakdown.length, 3)
    assert.equal(breakdown[0].tag, 'Coding')
    assert.equal(breakdown[0].focusMs, 60 * 60_000)
    assert.equal(breakdown[1].tag, 'Writing')
    assert.equal(breakdown[1].focusMs, 30 * 60_000)
    assert.equal(breakdown[2].tag, 'Untagged')
    assert.equal(breakdown[2].untagged, true)
    assert.equal(Math.round(breakdown[0].share * 100), 60)
  })
})

describe('midnight splitting, early finish, ledger edits, and full v2 backups', () => {
  it('splits a midnight-spanning watch across local days and counts completion once on its finish date', () => {
    const start = new Date(2026, 11, 8, 23, 50, 0, 0).getTime()
    const end = new Date(2026, 11, 9, 0, 15, 0, 0).getTime()
    recordCompletedSession({
      mode: 'focus',
      startedAt: start,
      endedAt: end,
      durationMs: 25 * 60_000,
      task: 'Late study',
    })
    const entries = readHistory()
    assert.deepEqual(splitEntryByLocalDay(entries[0]), [
      { key: '2026-12-08', ms: 10 * 60_000 },
      { key: '2026-12-09', ms: 15 * 60_000 },
    ])

    const byDay = aggregateByDay(entries)
    assert.equal(byDay.get('2026-12-08')?.focusMs, 10 * 60_000)
    assert.equal(byDay.get('2026-12-08')?.focusCount, 0)
    assert.equal(byDay.get('2026-12-09')?.focusMs, 15 * 60_000)
    assert.equal(byDay.get('2026-12-09')?.focusCount, 1)

    const rhythm = buildHourlyRhythm(entries)
    assert.equal(rhythm[23].focusMs, 10 * 60_000)
    assert.equal(rhythm[0].focusMs, 15 * 60_000)

    const profileDay2 = buildWizardProfile(entries, new Date(2026, 11, 9, 9, 0, 0, 0).getTime())
    assert.equal(profileDay2.todayFocusMs, 15 * 60_000)
    assert.equal(profileDay2.todayFocusCount, 1)
  })

  it('banks active elapsed time on early finish without advancing the long-break cycle', () => {
    const t0 = new Date(2026, 11, 9, 10, 0, 0, 0).getTime()
    let s = { ...initialSession(), completed: 2, task: 'Finish draft', tag: 'Writing' }
    s = toggle(s, t0)
    const snap = pauseSnapshot(s, t0 + 5 * 60_000)
    assert.equal(snap.clock.status, 'paused')

    const finished = finishEarly(s, t0 + 22 * 60_000)
    assert.ok(finished)
    assert.equal(finished.entry.durationMs, 22 * 60_000)
    assert.equal(finished.entry.early, true)
    assert.equal(finished.next.mode, 'short')
    assert.equal(finished.next.completed, 2)
    assert.match(transitionMessage(finished.next), /22m banked.*Cycle 2\/4 unchanged/)

    assert.equal(recordCompletedSession(finished.entry), 'saved')
    const saved = readHistory()[0]
    assert.equal(saved.early, true)
    assert.equal(saved.durationMs, 22 * 60_000)
  })

  it('edits, deletes, and restores Chronicle entries without touching corrupt storage', () => {
    const end = 1_700_000_000_000
    recordCompletedSession({ mode: 'focus', endedAt: end, durationMs: 25 * 60_000, task: 'Typo tsk', tag: 'Study' })
    const id = readHistory()[0].id

    assert.equal(updateHistoryEntry(id, { task: 'Fixed task', tag: 'Coding' }), 'saved')
    assert.equal(readHistory()[0].task, 'Fixed task')
    assert.equal(readHistory()[0].tag, 'Coding')

    const del = deleteHistoryEntry(id)
    assert.equal(del.status, 'deleted')
    assert.equal(readHistory().length, 0)

    if (del.status === 'deleted') {
      assert.equal(restoreHistoryEntry(del.removed), 'saved')
      assert.equal(readHistory().length, 1)
      assert.equal(readHistory()[0].task, 'Fixed task')
    }
  })

  it('exports and restores full v2 backups with preferences while keeping v1 imports working', () => {
    const end = 1_700_000_000_000
    recordCompletedSession({ mode: 'focus', endedAt: end, durationMs: 25 * 60_000, task: 'Deep work' })
    const customPrefs = {
      ...initialSession().preferences,
      focus: 40,
      short: 8,
      long: 20,
      bell: false,
      notifications: true,
      theme: 'light' as const,
      artwork: 'staff' as const,
      tags: ['Research', 'Design'],
    }
    const v2Backup = exportHistoryJson(readHistory(), customPrefs)
    assert.equal(JSON.parse(v2Backup).version, 2)

    store.clear()
    const imported = mergeImportedHistory(v2Backup)
    assert.equal(imported.ok, true)
    if (imported.ok) {
      assert.equal(imported.added, 1)
      assert.deepEqual(imported.preferences, customPrefs)
    }

    // Legacy preferences without notifications field default notifications to false.
    const legacyPrefs = { ...customPrefs } as Record<string, unknown>
    delete legacyPrefs.notifications
    const decoded = decodePreferences(legacyPrefs)
    assert.ok(decoded)
    assert.equal(decoded.notifications, false)
  })
})

describe('v1.2.1 storage and timer regressions', () => {
  const historyKey = 'palantir.history.v1'
  const pendingKey = 'palantir.history.pending.v1'
  const original = '{broken'
  const entry = {
    id: 'first', mode: 'focus' as const, startedAt: 0, endedAt: 600_000, durationMs: 60_000,
  }

  it('retains the deadline when both read and write fail on Start', () => {
    const current = initialSession()
    let disk = JSON.stringify(current)
    const first = stepSessionSync({ current, lastRead: disk, pendingWrite: false }, {
      time: 1000, read: () => undefined, write: () => false, change: toggle,
    })
    assert.equal(first.lastRead, disk)
    assert.ok(first.pendingWrite)
    const retry = stepSessionSync({ ...first, current: first.next }, {
      time: 1200, read: () => disk, write: raw => { disk = raw; return true },
    })
    assert.equal(retry.pendingWrite, false)
    assert.deepEqual(retry.next.clock, first.next.clock)
    assert.equal(retry.next.clock.status, 'running')
    assert.deepEqual(decode(disk)?.clock, first.next.clock)
  })

  it('guards Undo even before the mini-player storage event arrives', () => {
    const snapshot = pauseSnapshot(toggle(initialSession(), 0), 5000)
    const expected = selectMode(snapshot, 'focus')
    const remote = toggle(expected, 6000)
    assert.equal(undoDiscardIfUnchanged(expected, expected, snapshot), snapshot)
    const step = stepSessionSync({ current: expected, lastRead: JSON.stringify(expected), pendingWrite: false }, {
      time: 6500, read: () => JSON.stringify(remote), write: () => assert.fail('overwrote the mini-player'),
      change: current => undoDiscardIfUnchanged(current, expected, snapshot),
    })
    assert.deepEqual(step.next, decode(JSON.stringify(remote)))
  })

  it('only replaces the exact damaged history after a complete valid restore', () => {
    store.set(historyKey, original)
    store.set('palantir.history.corrupt.v1', 'older damage')
    assert.equal(recordCompletedSession({ ...entry, endedAt: 900_000 }), 'corrupt')
    const queued = getPendingEntries()[0]
    const backup = exportHistoryJson([entry, queued], initialSession().preferences)
    assert.equal(backupEntries(), null)
    assert.equal(mergeImportedHistory(backup).ok, false)
    assert.equal(mergeImportedHistory(backup, 'other damage').ok, false)
    for (const invalid of ['{}', '[]', '{', exportHistoryJson([entry, { ...entry, durationMs: -1 }])]) {
      assert.equal(mergeImportedHistory(invalid, original).ok, false)
    }
    failStorageWrites = true
    assert.equal(mergeImportedHistory(backup, original).ok, false)
    assert.equal(store.get(historyKey), original)
    assert.deepEqual(getPendingEntries(), [queued])
    failStorageWrites = false
    assert.equal(mergeImportedHistory(backup, original).ok, true)
    assert.equal(store.get('palantir.history.corrupt.v1'), 'older damage')
    assert.equal(store.get('palantir.history.corrupt.v1.1'), original)
    assert.equal(store.has(pendingKey), false)
    assert.equal(flushPendingEntries().saved, 0)
    assert.deepEqual(readHistory(), [entry, queued])
    assert.equal(mergeImportedHistory(backup, original).ok, false)
  })

  it('requires a recovery copy and replays pending sessions absent from a legacy backup', () => {
    store.set(historyKey, original)
    store.set(pendingKey, JSON.stringify([entry]))
    const backup = exportHistoryJson([])
    failStorageWrites = true
    assert.equal(mergeImportedHistory(backup, original).ok, false)
    assert.equal(store.get(historyKey), original)
    failStorageWrites = false
    assert.equal(mergeImportedHistory(backup, original).ok, true)
    assert.deepEqual(readHistory(), [entry])
    assert.deepEqual(getPendingEntries(), [])
  })

  it('backs up saved, persisted pending and memory-only watches once each or reports failure', () => {
    assert.deepEqual(backupEntries(), [])
    store.set(historyKey, JSON.stringify([entry]))
    store.set(pendingKey, JSON.stringify([entry, { ...entry, id: 'second' }]))
    failStorageWrites = true
    recordCompletedSession({ ...entry, endedAt: 900_000 })
    assert.equal(backupEntries()?.length, 3)
    store.set(pendingKey, '{')
    assert.equal(backupEntries(), null)
    failStorageReads = true
    assert.deepEqual(inspectStoredHistory(), { status: 'unavailable' })
    assert.equal(backupEntries(), null)
  })

  it('keeps a clock correction during a local pause from invalidating history', () => {
    assert.equal(recordCompletedSession({ ...entry, segments: [[0, 30_000], [10_000, 40_000]] }), 'saved')
    assert.equal(readHistory()[0].durationMs, 60_000)
    assert.equal(readHistory()[0].segments, undefined)
  })

  it('rejects inconsistent timestamps, overlap, unsorted segments and inflated minutes', () => {
    for (const patch of [
      { segments: [[0, 600_000]] },
      { segments: [[0, 30_000], [20_000, 50_000]] },
      { segments: [[60_000, 90_000], [0, 30_000]] },
      { segments: [[-1, 59_999]] },
      { segments: [[550_000, 610_000]] },
      { endedAt: 10 }, { endedAt: Number.MAX_SAFE_INTEGER },
    ]) {
      assert.deepEqual(mergeImportedHistory(JSON.stringify([{ ...entry, ...patch }])),
        { ok: false, reason: 'invalid', rejected: 1 })
    }
    assert.deepEqual(readHistory(), [])
  })

  it('counts local days with focus, skips paused days and reconciles all chart totals across DST', () => {
    const zone = process.env.TZ
    process.env.TZ = 'America/New_York'
    try {
      for (const [month, day] of [[2, 8], [10, 1]]) {
        const at = (d: number, h: number, m: number) => new Date(2026, month, day + d, h, m).getTime()
        const start = at(-1, 23, 55)
        const end = at(0, 0, 5)
        const resumed = at(0, 3, 30)
        const finish = resumed + 300_000
        const watch = { ...entry, startedAt: start, endedAt: finish, durationMs: 900_000,
          tag: 'Writing', segments: [[start, end], [resumed, finish]] }
        store.clear()
        assert.equal(mergeImportedHistory(JSON.stringify([watch])).ok, true)
        const entries = readHistory()
        const profile = buildWizardProfile(entries, finish)
        assert.equal(profile.currentStreak, 2)
        assert.equal(profile.focusMs, 900_000)
        assert.equal(profile.todayFocusMs, 600_000)
        assert.equal(buildTagBreakdown(entries)[0].focusMs, profile.focusMs)
        assert.equal(buildHourlyRhythm(entries).reduce((n, h) => n + h.focusMs, 0), profile.focusMs)
        assert.equal([...aggregateByDay(entries).values()].reduce((n, d) => n + d.focusMs, 0), profile.focusMs)
        const later = at(2, 10, 0)
        const paused = { ...entries[0], endedAt: later, segments: [[start, end], [later - 300_000, later]] as [number, number][] }
        assert.equal(buildWizardProfile([paused], later).currentStreak, 1)
        assert.equal(buildWizardProfile([paused], later).longestStreak, 2)
      }
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })
})

describe('v1.3.0 timer presets', () => {
  const custom = { name: 'Edit', focus: 45, short: 7, long: 20, interval: 3 }

  it('applies new durations only to ready and future watches', () => {
    const start = 1_700_000_000_000
    const initial = initialSession()
    const prefs = { ...initial.preferences, ...custom, presets: [custom], ring: true }
    assert.equal(remaining(configure(initial, prefs), start), 45 * 60_000)
    const running = toggle(initial, start)
    const paused = toggle(running, start + 5000)
    assert.deepEqual(configure(paused, prefs).clock, paused.clock)
    const changed = configure(running, prefs)
    assert.deepEqual(changed.clock, running.clock)
    const end = start + 25 * 60_000
    const next = reconcile(changed, end)
    assert.equal(next.mode, 'short')
    assert.equal(remaining(next, end), custom.short * 60_000)
  })

  it('round-trips the progress ring and custom presets, including legacy defaults', () => {
    const prefs = { ...initialSession().preferences, ring: true, presets: [custom] }
    const result = mergeImportedHistory(exportHistoryJson([], prefs))
    assert.ok(result.ok)
    assert.deepEqual(result.preferences, prefs)
    const legacy = { ...prefs, presets: undefined, ring: undefined }
    assert.deepEqual(decodePreferences(legacy), initialSession().preferences)
    for (const invalid of [{ name: ' Classic ' }, { name: '' }, { focus: 181 }, { short: 0 }, { interval: 1.5 }]) {
      assert.equal(decodePreferences({ ...prefs, presets: [{ ...custom, ...invalid }] }), null)
    }
    assert.equal(decodePreferences({ ...prefs, presets: [custom, { ...custom, name: 'EDIT' }] }), null)
  })
})

describe('v1.4.0 Chronicle', () => {
  const minute = 60_000
  const at = (day: number, hour: number, min = 0) => new Date(2026, 11, day, hour, min).getTime()
  const watch = {
    id: 'a', mode: 'focus' as const, startedAt: at(5, 23, 50), endedAt: at(6, 2, 10),
    durationMs: 25 * minute, project: 'Book', tag: 'Writing', task: 'Chapter one',
    segments: [[at(5, 23, 50), at(6, 0, 5)], [at(6, 2), at(6, 2, 10)]] as [number, number][],
  }

  it('includes only days with active time and splits Sunday review hours at midnight', () => {
    assert.equal(activeOn(watch, '2026-12-05'), true)
    assert.equal(activeOn(watch, '2026-12-06'), true)
    assert.equal(activeOn(watch, '2026-12-07'), false)
    const paused = { ...watch, endedAt: at(7, 0, 15),
      segments: [[at(5, 23, 50), at(6, 0)], [at(7, 0), at(7, 0, 15)]] as [number, number][] }
    assert.equal(activeOn(paused, '2026-12-06'), false)
    const report = weeklyReview([watch], at(7, 12))
    assert.equal(report.lastWeek, 10 * minute)
    assert.equal(report.thisWeek, 15 * minute)
    assert.deepEqual(report.peaks.map(h => [h.hour, h.focusMs]), [[2, 10 * minute], [0, 5 * minute]])
    assert.deepEqual(report.bestDay, { key: '2026-12-06', ms: 15 * minute })
    assert.deepEqual(report.bestWeek, report.bestDay)
    assert.deepEqual(weeklyReview([], at(7, 12)).peaks, [])
  })

  it('combines case-insensitive project and focus tag filters and keeps unassigned values distinct', () => {
    const rest = { ...watch, id: 'b', mode: 'short' as const, tag: undefined }
    const blank = { ...watch, id: 'c', project: undefined, tag: undefined }
    const entries = [watch, rest, blank]
    assert.deepEqual(filterSessions(entries, 'writing', 'BOOK'), [watch])
    assert.deepEqual(filterSessions(entries, null, 'Book'), [watch, rest])
    assert.deepEqual(filterSessions(entries, '', null), [blank])
    assert.deepEqual(filterSessions(entries, null, ''), [blank])
    assert.deepEqual(filterSessions(entries, 'Writing', ''), [])
  })

  it('preserves projects through early completion, edit, backup, and goal restoration', () => {
    const started = toggle({ ...initialSession(), project: 'Book' }, at(6, 9))
    const loaded = decode(JSON.stringify(started))
    assert.ok(loaded)
    const early = finishEarly(loaded, at(6, 9, 5))
    assert.ok(early)
    assert.equal(recordCompletedSession(early.entry), 'saved')
    const entry = readHistory()[0]
    assert.equal(entry.project, 'Book')
    assert.equal(updateHistoryEntry(entry.id, { project: 'Essay' }), 'saved')
    const preferences = { ...started.preferences, dailyGoal: 30, weeklyGoal: 150 }
    const text = exportHistoryJson(readHistory(), preferences)
    store.clear()
    const preview = previewImport(text)
    assert.ok(preview.ok)
    assert.equal(preview.added, 1)
    assert.deepEqual(readHistory(), [])
    assert.deepEqual(mergeImportedHistory(text), preview)
    assert.equal(readHistory()[0].project, 'Essay')
    assert.deepEqual(preview.preferences, preferences)
    assert.equal(decodePreferences({ ...preferences, dailyGoal: 1441 }), null)
    assert.equal(decodePreferences({ ...preferences, weeklyGoal: -1 }), null)
  })

  it('previews recovery without writing to damaged or pending storage', () => {
    store.set('palantir.history.v1', '{bad')
    store.set('palantir.history.pending.v1', JSON.stringify([watch]))
    const previous = [...store]
    const snapshot = exportHistoryJson([watch], initialSession().preferences)
    const preview = previewImport(snapshot, '{bad')
    assert.ok(preview.ok)
    assert.equal(preview.duplicates, 1)
    assert.deepEqual([...store], previous)
    assert.equal(dispatchedEvents, 0)
    assert.deepEqual(mergeImportedHistory(snapshot, '{bad'), preview)
    assert.deepEqual(readHistory(), [watch])
  })

  it('exports filtered full sessions with exact duration, escaped fields and literal spreadsheet text', () => {
    const entries = [{ ...watch, project: 'A, "B"', task: '=1+2\nnext' }, { ...watch, id: 'other', tag: 'Planning' }]
    const csv = sessionsCsv(filterSessions(entries, 'writing', null))
    assert.ok(csv.includes('"1500000","A, ""B""","Writing","\'=1+2\nnext"'))
    assert.ok(!csv.includes('Planning'))
    assert.ok(csv.endsWith('\r\n'))
  })
})
