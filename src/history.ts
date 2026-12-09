import type { Mode } from './timer'

export interface SessionEntry {
  id: string
  mode: Mode
  startedAt: number
  endedAt: number
  durationMs: number
  task?: string
}

const HISTORY_KEY = 'palantir.history.v1'
const HISTORY_EVENT = 'palantir:history'
const VALID_MODES: readonly Mode[] = ['focus', 'short', 'long']
const MAX_DURATION_MS = 180 * 60_000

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
      valid.push({
        id: item.id,
        mode: item.mode,
        startedAt: item.startedAt,
        endedAt: item.endedAt,
        durationMs: item.durationMs,
        ...(task ? { task } : {}),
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

function writeHistory(entries: SessionEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries))
  } catch {
    /* Storage may be unavailable in restricted contexts. */
  }
  window.dispatchEvent(new Event(HISTORY_EVENT))
}

export function makeEntryId(mode: Mode, endedAt: number, durationMs: number) {
  return `${endedAt}:${mode}:${durationMs}`
}

export function recordCompletedSession(params: {
  mode: Mode
  endedAt: number
  durationMs: number
  task?: string
}): boolean {
  const durationMs = Math.max(1000, Math.min(MAX_DURATION_MS, Math.round(params.durationMs)))
  const id = makeEntryId(params.mode, params.endedAt, durationMs)
  const existing = readHistory()
  if (existing.some(e => e.id === id)) return false
  const task = params.task?.trim()
  const entry: SessionEntry = {
    id,
    mode: params.mode,
    startedAt: params.endedAt - durationMs,
    endedAt: params.endedAt,
    durationMs,
    ...(task ? { task } : {}),
  }
  const next = [...existing, entry]
  next.sort((a, b) => a.endedAt - b.endedAt)
  writeHistory(next)
  return true
}

export function mergeImportedHistory(raw: string): { added: number; total: number } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const list = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown }).entries) ? (parsed as { entries: unknown[] }).entries : null)
  if (!list) return null
  const incoming = decodeHistory(JSON.stringify(list))
  if (list.length > 0 && incoming.length === 0) return null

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
    writeHistory(merged)
  }
  return { added, total: merged.length }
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
