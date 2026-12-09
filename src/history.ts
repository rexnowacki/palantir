import type { Mode, TimeSegment } from './timer'

export interface SessionEntry {
  id: string
  mode: Mode
  startedAt: number
  endedAt: number
  durationMs: number
  task?: string
  tag?: string
  segments?: TimeSegment[]
}

export type RecordResult = 'saved' | 'duplicate' | 'error'

export type ImportResult =
  | { ok: true; added: number; total: number }
  | { ok: false; reason: 'invalid' | 'storage' }

const HISTORY_KEY = 'palantir.history.v1'
const HISTORY_EVENT = 'palantir:history'
const VALID_MODES: readonly Mode[] = ['focus', 'short', 'long']
const MAX_DURATION_MS = 180 * 60_000

function isValidSegments(raw: unknown): raw is TimeSegment[] {
  if (!Array.isArray(raw) || raw.length === 0) return false
  return raw.every(seg =>
    Array.isArray(seg) && seg.length === 2 &&
    typeof seg[0] === 'number' && Number.isSafeInteger(seg[0]) &&
    typeof seg[1] === 'number' && Number.isSafeInteger(seg[1]) &&
    seg[1] > seg[0],
  )
}

function isValidEntry(raw: unknown): raw is SessionEntry {
  if (!raw || typeof raw !== 'object') return false
  const e = raw as Record<string, unknown>
  if (typeof e.id !== 'string' || !e.id) return false
  if (typeof e.mode !== 'string' || !VALID_MODES.includes(e.mode as Mode)) return false
  if (typeof e.startedAt !== 'number' || !Number.isSafeInteger(e.startedAt)) return false
  if (typeof e.endedAt !== 'number' || !Number.isSafeInteger(e.endedAt)) return false
  if (typeof e.durationMs !== 'number' || !Number.isSafeInteger(e.durationMs) ||
      e.durationMs <= 0 || e.durationMs > MAX_DURATION_MS) return false
  if (e.task !== undefined && typeof e.task !== 'string') return false
  if (e.tag !== undefined && typeof e.tag !== 'string') return false
  if (e.segments !== undefined && !isValidSegments(e.segments)) return false
  return true
}

export function decodeHistory(raw: string | null): SessionEntry[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.entries) ? parsed.entries : null)
    if (!list) return []
    const seen = new Set<string>()
    const valid: SessionEntry[] = []
    for (const item of list) {
      if (!isValidEntry(item) || seen.has(item.id)) continue
      seen.add(item.id)
      const task = item.task?.trim()
      const tag = item.tag?.trim()
      valid.push({
        id: item.id,
        mode: item.mode,
        startedAt: item.startedAt,
        endedAt: item.endedAt,
        durationMs: item.durationMs,
        ...(task ? { task } : {}),
        ...(tag ? { tag } : {}),
        ...(item.segments ? { segments: item.segments.map(([s, e]) => [s, e] as TimeSegment) } : {}),
      })
    }
    valid.sort((a, b) => a.endedAt - b.endedAt)
    return valid
  } catch {
    return []
  }
}

export function readHistory(): SessionEntry[] {
  try {
    return decodeHistory(localStorage.getItem(HISTORY_KEY))
  } catch {
    return []
  }
}

function writeHistory(entries: SessionEntry[]): boolean {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries))
  } catch {
    return false
  }
  window.dispatchEvent(new Event(HISTORY_EVENT))
  return true
}

export function makeEntryId(mode: Mode, endedAt: number, durationMs: number) {
  return `${endedAt}:${mode}:${durationMs}`
}

export function recordCompletedSession(params: {
  mode: Mode
  startedAt?: number
  endedAt: number
  durationMs: number
  task?: string
  tag?: string
  segments?: TimeSegment[]
}): RecordResult {
  const durationMs = Math.max(1000, Math.min(MAX_DURATION_MS, Math.round(params.durationMs)))
  const id = makeEntryId(params.mode, params.endedAt, durationMs)
  const existing = readHistory()
  if (existing.some(e => e.id === id)) return 'duplicate'
  const task = params.task?.trim()
  const tag = params.tag?.trim()
  const startedAt = typeof params.startedAt === 'number' && Number.isSafeInteger(params.startedAt) &&
    params.startedAt <= params.endedAt
    ? params.startedAt
    : params.endedAt - durationMs
  const validSegments = params.segments?.filter(([s, e]) =>
    Number.isSafeInteger(s) && Number.isSafeInteger(e) && e > s,
  )
  const hasMultipleSegments = validSegments && validSegments.length > 1
  const entry: SessionEntry = {
    id,
    mode: params.mode,
    startedAt,
    endedAt: params.endedAt,
    durationMs,
    ...(task ? { task } : {}),
    ...(tag ? { tag } : {}),
    ...(hasMultipleSegments ? { segments: validSegments.map(([s, e]) => [s, e] as TimeSegment) } : {}),
  }
  const next = [...existing, entry]
  next.sort((a, b) => a.endedAt - b.endedAt)
  return writeHistory(next) ? 'saved' : 'error'
}

export function mergeImportedHistory(raw: string): ImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  const list = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown }).entries) ? (parsed as { entries: unknown[] }).entries : null)
  if (!list) return { ok: false, reason: 'invalid' }
  const incoming = decodeHistory(JSON.stringify(list))
  if (list.length > 0 && incoming.length === 0) return { ok: false, reason: 'invalid' }

  const existing = readHistory()
  const seen = new Set(existing.map(e => e.id))
  let added = 0
  const merged = [...existing]
  for (const entry of incoming) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id)
      merged.push(entry)
      added++
    }
  }
  if (added > 0) {
    merged.sort((a, b) => a.endedAt - b.endedAt)
    if (!writeHistory(merged)) return { ok: false, reason: 'storage' }
  }
  return { ok: true, added, total: merged.length }
}

export function exportHistoryJson(entries: SessionEntry[]): string {
  return JSON.stringify({
    app: 'palantir',
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
  }, null, 2)
}

export function subscribeHistory(listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === HISTORY_KEY || e.key === null) listener()
  }
  window.addEventListener(HISTORY_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(HISTORY_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function localDayKey(timestamp: number): string {
  const d = new Date(timestamp)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function dayKeyFromDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
