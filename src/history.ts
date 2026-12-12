import { decodePreferences, type Mode, type Preferences, type TimeSegment } from './timer'

export interface SessionEntry {
  id: string
  mode: Mode
  startedAt: number
  endedAt: number
  durationMs: number
  task?: string
  project?: string
  tag?: string
  segments?: TimeSegment[]
  early?: boolean
}

export type RecordResult = 'saved' | 'duplicate' | 'error' | 'corrupt'
export type MutateResult = 'saved' | 'not_found' | 'error' | 'corrupt'
export type DeleteResult =
  | { status: 'deleted'; removed: SessionEntry }
  | { status: 'not_found' | 'error' | 'corrupt' }

export type ImportResult =
  | {
      ok: true
      added: number
      duplicates: number
      rejected: number
      total: number
      preferences?: Preferences
      preferencesRejected?: boolean
    }
  | { ok: false; reason: 'invalid' | 'storage' | 'corrupt' | 'changed'; rejected?: number }

export type HistoryReadResult =
  | { status: 'ok'; entries: SessionEntry[]; raw: string | null }
  | { status: 'corrupt'; raw: string }
  | { status: 'unavailable' }

export type FlushResult = {
  status: 'ok' | 'error' | 'corrupt'
  saved: number
  remaining: number
}

const HISTORY_KEY = 'palantir.history.v1'
const PENDING_KEY = 'palantir.history.pending.v1'
const CORRUPT_BACKUP_KEY = 'palantir.history.corrupt.v1'
const HISTORY_EVENT = 'palantir:history'
const VALID_MODES: readonly Mode[] = ['focus', 'short', 'long']
const MAX_DURATION_MS = 180 * 60_000

let pendingQueue: SessionEntry[] = []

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
  if (e.project !== undefined && (typeof e.project !== 'string' || e.project.length > 48)) return false
  if (e.tag !== undefined && typeof e.tag !== 'string') return false
  if (e.segments !== undefined && !isValidSegments(e.segments)) return false
  if (e.early !== undefined && typeof e.early !== 'boolean') return false
  return validTimeline({ startedAt: e.startedAt, endedAt: e.endedAt, durationMs: e.durationMs, segments: e.segments })
}

function validTimeline(e: Pick<SessionEntry, 'startedAt' | 'endedAt' | 'durationMs' | 'segments'>): boolean {
  if (!Number.isFinite(new Date(e.startedAt).getTime()) || !Number.isFinite(new Date(e.endedAt).getTime()) ||
      e.endedAt - e.startedAt < e.durationMs) return false
  // Older watches may span pauses without recording their individual segments.
  if (e.segments !== undefined) {
    let previousEnd = e.startedAt
    let active = 0
    for (const [start, end] of e.segments) {
      if (start < previousEnd || end > e.endedAt) return false
      active += end - start
      previousEnd = end
    }
    if (active !== e.durationMs) return false
  }
  return true
}

function normalizeEntry(item: SessionEntry): SessionEntry {
  const task = item.task?.trim()
  const project = item.project?.trim()
  const tag = item.tag?.trim()
  return {
    id: item.id,
    mode: item.mode,
    startedAt: item.startedAt,
    endedAt: item.endedAt,
    durationMs: item.durationMs,
    ...(task ? { task } : {}),
    ...(tag ? { tag } : {}),
    ...(project ? { project } : {}),
    ...(item.segments ? { segments: item.segments.map(([s, e]) => [s, e] as TimeSegment) } : {}),
    ...(item.early ? { early: true } : {}),
  }
}

function extractEntryList(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown }).entries)) {
    return (parsed as { entries: unknown[] }).entries
  }
  return null
}

function notifyHistoryChange() {
  if (typeof window !== 'undefined' && typeof Event !== 'undefined') {
    window.dispatchEvent(new Event(HISTORY_EVENT))
  }
}

export function decodeHistory(raw: string | null): SessionEntry[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    const list = extractEntryList(parsed)
    if (!list) return []
    const seen = new Set<string>()
    const valid: SessionEntry[] = []
    for (const item of list) {
      if (!isValidEntry(item) || seen.has(item.id)) continue
      seen.add(item.id)
      valid.push(normalizeEntry(item))
    }
    valid.sort((a, b) => a.endedAt - b.endedAt)
    return valid
  } catch {
    return []
  }
}

export function inspectStoredHistory(): HistoryReadResult {
  return inspectList(HISTORY_KEY)
}

function inspectList(key: string): HistoryReadResult {
  let raw: string | null
  try {
    raw = localStorage.getItem(key)
  } catch {
    return { status: 'unavailable' }
  }
  if (raw === null || raw.trim() === '') {
    return { status: 'ok', entries: [], raw }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { status: 'corrupt', raw }
  }
  const list = extractEntryList(parsed)
  if (!list) return { status: 'corrupt', raw }

  const seen = new Set<string>()
  const valid: SessionEntry[] = []
  for (const item of list) {
    if (!isValidEntry(item)) return { status: 'corrupt', raw }
    if (seen.has(item.id)) continue
    seen.add(item.id)
    valid.push(normalizeEntry(item))
  }
  valid.sort((a, b) => a.endedAt - b.endedAt)
  return { status: 'ok', entries: valid, raw }
}

function preserveCorruptHistory(raw: string): boolean {
  try {
    // Never replace an earlier recovery copy, even after a second corruption.
    for (let i = 0; ; i++) {
      const key = i ? CORRUPT_BACKUP_KEY + '.' + i : CORRUPT_BACKUP_KEY
      const previous = localStorage.getItem(key)
      if (previous === raw) return true
      if (previous === null) {
        localStorage.setItem(key, raw)
        return true
      }
    }
  } catch {
    return false
  }
}

export function readHistory(): SessionEntry[] {
  const state = inspectStoredHistory()
  return state.status === 'ok' ? state.entries : []
}

function writeHistory(entries: SessionEntry[]): boolean {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries))
  } catch {
    return false
  }
  notifyHistoryChange()
  return true
}

function readStoredPending(): SessionEntry[] {
  try {
    return decodeHistory(localStorage.getItem(PENDING_KEY))
  } catch {
    return []
  }
}

function persistPending(entries: SessionEntry[]) {
  try {
    if (entries.length === 0) {
      if (typeof localStorage.removeItem === 'function') localStorage.removeItem(PENDING_KEY)
      else localStorage.setItem(PENDING_KEY, '[]')
    } else {
      localStorage.setItem(PENDING_KEY, JSON.stringify(entries))
    }
  } catch {
    /* In-memory pendingQueue still holds the entries until storage recovers. */
  }
}

export function getPendingEntries(): SessionEntry[] {
  const stored = readStoredPending()
  const seen = new Set<string>()
  const combined: SessionEntry[] = []
  for (const entry of [...stored, ...pendingQueue]) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    combined.push(entry)
  }
  combined.sort((a, b) => a.endedAt - b.endedAt)
  return combined
}

function queuePendingEntry(entry: SessionEntry) {
  const combined = getPendingEntries()
  if (!combined.some(e => e.id === entry.id)) {
    combined.push(entry)
    combined.sort((a, b) => a.endedAt - b.endedAt)
  }
  pendingQueue = combined
  persistPending(combined)
}

export function clearPendingEntries() {
  pendingQueue = []
  persistPending([])
}

export function flushPendingEntries(): FlushResult {
  const pending = getPendingEntries()
  if (pending.length === 0) return { status: 'ok', saved: 0, remaining: 0 }

  const state = inspectStoredHistory()
  if (state.status === 'unavailable') {
    return { status: 'error', saved: 0, remaining: pending.length }
  }
  if (state.status === 'corrupt') {
    preserveCorruptHistory(state.raw)
    return { status: 'corrupt', saved: 0, remaining: pending.length }
  }

  const seen = new Set(state.entries.map(e => e.id))
  const merged = [...state.entries]
  let saved = 0
  for (const entry of pending) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id)
      merged.push(entry)
      saved++
    }
  }

  if (saved > 0) {
    merged.sort((a, b) => a.endedAt - b.endedAt)
    if (!writeHistory(merged)) {
      return { status: 'error', saved: 0, remaining: pending.length }
    }
  }

  pendingQueue = []
  persistPending([])
  return { status: 'ok', saved, remaining: 0 }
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
  project?: string
  tag?: string
  segments?: TimeSegment[]
  early?: boolean
}): RecordResult {
  const durationMs = Math.max(1000, Math.min(MAX_DURATION_MS, Math.round(params.durationMs)))
  const id = makeEntryId(params.mode, params.endedAt, durationMs)
  const task = params.task?.trim()
  const project = params.project?.trim()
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
    ...(project ? { project } : {}),
    ...(hasMultipleSegments ? { segments: validSegments.map(([s, e]) => [s, e] as TimeSegment) } : {}),
    ...(params.early ? { early: true } : {}),
  }

  // A clock correction during a pause can put a resumed segment before the prior one.
  // Keep the measured duration without saving an unreadable timeline.
  if (!validTimeline(entry)) {
    delete entry.segments
    entry.startedAt = entry.endedAt - durationMs
    if (!isValidEntry(entry)) return 'error'
  }

  const state = inspectStoredHistory()
  if (state.status === 'unavailable') {
    queuePendingEntry(entry)
    return 'error'
  }
  if (state.status === 'corrupt') {
    preserveCorruptHistory(state.raw)
    queuePendingEntry(entry)
    return 'corrupt'
  }

  const pending = getPendingEntries()
  const seen = new Set(state.entries.map(e => e.id))
  const alreadySaved = seen.has(entry.id)
  const next = [...state.entries]
  let newlyAdded = 0
  for (const item of [...pending, entry]) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      next.push(item)
      newlyAdded++
    }
  }

  if (newlyAdded === 0) {
    if (pending.length > 0) {
      pendingQueue = []
      persistPending([])
    }
    return 'duplicate'
  }

  next.sort((a, b) => a.endedAt - b.endedAt)
  if (!writeHistory(next)) {
    queuePendingEntry(entry)
    return 'error'
  }

  if (pending.length > 0) {
    pendingQueue = []
    persistPending([])
  }
  return alreadySaved ? 'duplicate' : 'saved'
}

export function updateHistoryEntry(id: string, patch: { task?: string; tag?: string; project?: string }): MutateResult {
  const state = inspectStoredHistory()
  if (state.status === 'unavailable') return 'error'
  if (state.status === 'corrupt') {
    preserveCorruptHistory(state.raw)
    return 'corrupt'
  }
  const index = state.entries.findIndex(e => e.id === id)
  if (index === -1) return 'not_found'
  const prev = state.entries[index]
  const nextTask = patch.task !== undefined ? patch.task.trim() : prev.task
  const project = patch.project !== undefined ? patch.project.trim().slice(0, 48) : prev.project
  const nextTag = patch.tag !== undefined ? patch.tag.trim() : prev.tag
  const updated: SessionEntry = {
    id: prev.id,
    mode: prev.mode,
    startedAt: prev.startedAt,
    endedAt: prev.endedAt,
    durationMs: prev.durationMs,
    ...(project ? { project } : {}),
    ...(nextTask ? { task: nextTask } : {}),
    ...(nextTag ? { tag: nextTag } : {}),
    ...(prev.segments ? { segments: prev.segments } : {}),
    ...(prev.early ? { early: true } : {}),
  }
  const next = state.entries.slice()
  next[index] = updated
  return writeHistory(next) ? 'saved' : 'error'
}

export function deleteHistoryEntry(id: string): DeleteResult {
  const state = inspectStoredHistory()
  if (state.status === 'unavailable') return { status: 'error' }
  if (state.status === 'corrupt') {
    preserveCorruptHistory(state.raw)
    return { status: 'corrupt' }
  }
  const index = state.entries.findIndex(e => e.id === id)
  if (index === -1) return { status: 'not_found' }
  const removed = state.entries[index]
  const next = state.entries.filter(e => e.id !== id)
  return writeHistory(next) ? { status: 'deleted', removed } : { status: 'error' }
}

export function restoreHistoryEntry(entry: SessionEntry): RecordResult {
  const state = inspectStoredHistory()
  if (state.status === 'unavailable') return 'error'
  if (state.status === 'corrupt') {
    preserveCorruptHistory(state.raw)
    return 'corrupt'
  }
  if (state.entries.some(e => e.id === entry.id)) return 'duplicate'
  const next = [...state.entries, normalizeEntry(entry)]
  next.sort((a, b) => a.endedAt - b.endedAt)
  return writeHistory(next) ? 'saved' : 'error'
}

function withPending(entries: SessionEntry[]): SessionEntry[] | null {
  const pending = inspectList(PENDING_KEY)
  if (pending.status !== 'ok') return null
  const combined = new Map<string, SessionEntry>()
  for (const entry of [...entries, ...pending.entries, ...pendingQueue]) {
    if (!combined.has(entry.id)) combined.set(entry.id, entry)
  }
  return [...combined.values()].sort((a, b) => a.endedAt - b.endedAt)
}

export function backupEntries(): SessionEntry[] | null {
  const state = inspectStoredHistory()
  return state.status === 'ok' ? withPending(state.entries) : null
}

export function previewImport(raw: string, recoverRaw?: string): ImportResult {
  return processImport(raw, recoverRaw, false)
}

export function mergeImportedHistory(raw: string, recoverRaw?: string): ImportResult {
  return processImport(raw, recoverRaw, true)
}

function processImport(raw: string, recoverRaw: string | undefined, commit: boolean): ImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'invalid', rejected: 0 }
  }
  const list = extractEntryList(parsed)
  if (!list) return { ok: false, reason: 'invalid', rejected: 0 }

  let preferences: Preferences | undefined
  let preferencesRejected = false
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'preferences' in parsed && (parsed as { preferences?: unknown }).preferences !== undefined) {
    const decodedPrefs = decodePreferences((parsed as { preferences?: unknown }).preferences)
    if (decodedPrefs) preferences = decodedPrefs
    else preferencesRejected = true
  }

  const state = inspectStoredHistory()
  if (state.status === 'unavailable') return { ok: false, reason: 'storage' }
  let merged: SessionEntry[]
  if (recoverRaw !== undefined) {
    if (state.status !== 'corrupt' || state.raw !== recoverRaw) return { ok: false, reason: 'changed' }
    const backup = parsed as { app?: unknown; version?: unknown }
    if (backup.app !== 'palantir' || (backup.version !== 1 && backup.version !== 2) ||
        preferencesRejected || (backup.version === 2 && !preferences)) {
      return { ok: false, reason: 'invalid' }
    }
    const queued = withPending([])
    if (!queued) return { ok: false, reason: 'storage' }
    merged = queued
  } else {
    if (state.status === 'corrupt') return { ok: false, reason: 'corrupt' }
    merged = [...state.entries]
  }
  const seen = new Set(merged.map(e => e.id))
  let added = 0
  let duplicates = 0
  let rejected = 0

  for (const item of list) {
    if (!isValidEntry(item)) {
      rejected++
      continue
    }
    if (seen.has(item.id)) {
      duplicates++
      continue
    }
    seen.add(item.id)
    merged.push(normalizeEntry(item))
    added++
  }

  if ((recoverRaw !== undefined && rejected > 0) ||
      (list.length > 0 && added === 0 && duplicates === 0 && !preferences)) {
    return { ok: false, reason: 'invalid', rejected }
  }

  if (commit && (recoverRaw !== undefined || added > 0)) {
    // Commit backup and queued entries together only after preserving the unreadable data.
    if (recoverRaw !== undefined && !preserveCorruptHistory(recoverRaw)) return { ok: false, reason: 'storage' }
    merged.sort((a, b) => a.endedAt - b.endedAt)
    if (!writeHistory(merged)) return { ok: false, reason: 'storage' }
    if (recoverRaw !== undefined) clearPendingEntries()
  }

  return {
    ok: true,
    added,
    duplicates,
    rejected,
    total: merged.length,
    ...(preferences ? { preferences } : {}),
    ...(preferencesRejected ? { preferencesRejected: true } : {}),
  }
}

export function exportHistoryJson(entries: SessionEntry[], preferences?: Preferences): string {
  if (preferences) {
    return JSON.stringify({
      app: 'palantir',
      version: 2,
      exportedAt: new Date().toISOString(),
      preferences,
      entries,
    }, null, 2)
  }
  return JSON.stringify({
    app: 'palantir',
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
  }, null, 2)
}

export function subscribeHistory(listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === HISTORY_KEY || e.key === PENDING_KEY || e.key === null) listener()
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
