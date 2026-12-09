import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import {
  completedDuration,
  completedSegments,
  completedStart,
  configure,
  decode,
  defaultTags,
  initialSession,
  reconcile,
  remaining,
  sanitizeTags,
  toggle,
} from '../src/timer'
import {
  exportHistoryJson,
  mergeImportedHistory,
  readHistory,
  recordCompletedSession,
} from '../src/history'
import { buildHourlyRhythm, buildTagBreakdown } from '../src/analytics'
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
  clear() { store.clear() },
}

beforeEach(() => {
  store.clear()
  failStorageWrites = false
  dispatchedEvents = 0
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
    assert.deepEqual(mergeImportedHistory(exported), { ok: true, added: 0, total: 1 })

    store.clear()
    assert.deepEqual(mergeImportedHistory(exported), { ok: true, added: 1, total: 1 })
    assert.equal(readHistory().length, 1)
  })

  it('reports storage write failures instead of claiming success', () => {
    const endedAt = 1_700_000_000_000
    recordCompletedSession({ mode: 'focus', endedAt, durationMs: 25 * 60_000, task: 'Backup' })
    const exported = exportHistoryJson(readHistory())

    store.clear()
    dispatchedEvents = 0
    failStorageWrites = true

    assert.deepEqual(mergeImportedHistory(exported), { ok: false, reason: 'storage' })
    assert.equal(readHistory().length, 0)
    assert.equal(dispatchedEvents, 0)

    assert.equal(
      recordCompletedSession({ mode: 'focus', endedAt: endedAt + 60_000, durationMs: 25 * 60_000 }),
      'error',
    )
    assert.equal(readHistory().length, 0)
    assert.equal(dispatchedEvents, 0)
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
    assert.deepEqual(mergeImportedHistory(json), { ok: true, added: 1, total: 1 })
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
    assert.deepEqual(mergeImportedHistory(exported), { ok: true, added: 3, total: 3 })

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
