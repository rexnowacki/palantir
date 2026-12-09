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
} from '../src/timer'
import {
  clearPendingEntries,
  deleteHistoryEntry,
  exportHistoryJson,
  flushPendingEntries,
  getPendingEntries,
  inspectStoredHistory,
  mergeImportedHistory,
  readHistory,
  recordCompletedSession,
  restoreHistoryEntry,
  updateHistoryEntry,
} from '../src/history'
import { stepSessionSync } from '../src/sessionSync'
import { aggregateByDay, buildHourlyRhythm, buildTagBreakdown, splitEntryByLocalDay } from '../src/analytics'
import { buildWizardProfile } from '../src/lore'

const store = new Map<string, string>()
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
  getItem(key: string) { return store.has(key) ? store.get(key)! : null },
  setItem(key: string, value: string) {
    if (failStorageWrites) throw new Error('QuotaExceededError')
    store.set(key, value)
  },
  removeItem(key: string) { store.delete(key) },
  clear() { store.clear() },
}

beforeEach(() => {
  store.clear()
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
