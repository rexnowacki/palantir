export const modes = ['focus', 'short', 'long'] as const
export type Mode = typeof modes[number]
export const labels = { focus: 'Focus', short: 'Short break', long: 'Long break' }

export const defaultTags: readonly string[] = ['Deep work', 'Writing', 'Coding', 'Reading', 'Study']

export interface Preferences {
  focus: number
  short: number
  long: number
  interval: number
  autoBreak: boolean
  autoFocus: boolean
  bell: boolean
  spotify: boolean
  rank: boolean
  theme: 'system' | 'dark' | 'light'
  artwork: 'orb' | 'staff'
  tags: string[]
}

export const defaults: Preferences = {
  focus: 25, short: 5, long: 15, interval: 4,
  autoBreak: false, autoFocus: false, bell: true, spotify: false, rank: true, theme: 'system', artwork: 'orb',
  tags: [...defaultTags],
}

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, 28)
}

export function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...defaultTags]
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = normalizeTag(item)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(clean)
    if (result.length >= 16) break
  }
  return result
}

export type TimeSegment = [start: number, end: number]

type Clock =
  | { status: 'running'; end: number; duration?: number; startedAt?: number; segmentStart?: number; segments?: TimeSegment[] }
  | { status: 'paused' | 'ready'; remaining: number; duration?: number; startedAt?: number; segments?: TimeSegment[] }

export interface Session {
  version: 2
  mode: Mode
  clock: Clock
  transition?: { from: Mode; at: number; minutes: number }
  completed: number
  task: string
  tag: string
  preferences: Preferences
}

function ready(mode: Mode, preferences: Preferences): Clock {
  const duration = preferences[mode] * 60_000
  return { status: 'ready', remaining: duration, duration }
}

export function completedDuration(session: Session): number {
  return session.clock.duration ?? session.preferences[session.mode] * 60_000
}

export function completedStart(session: Session): number {
  if (session.clock.startedAt !== undefined) return session.clock.startedAt
  if (session.clock.status === 'running') return session.clock.end - completedDuration(session)
  return 0
}

export function completedSegments(session: Session): TimeSegment[] {
  if (session.clock.status !== 'running') return session.clock.segments ? [...session.clock.segments] : []
  const segments: TimeSegment[] = session.clock.segments ? [...session.clock.segments] : []
  const segStart = session.clock.segmentStart ?? (session.clock.end - completedDuration(session))
  if (session.clock.end > segStart) segments.push([segStart, session.clock.end])
  return segments
}

export function initialSession(): Session {
  return {
    version: 2,
    mode: 'focus',
    clock: ready('focus', defaults),
    completed: 0,
    task: '',
    tag: '',
    preferences: { ...defaults, tags: [...defaults.tags] },
  }
}

export function remaining(session: Session, now: number) {
  return session.clock.status === 'running' ? Math.max(0, session.clock.end - now) : session.clock.remaining
}

export function selectMode(session: Session, mode: Mode): Session {
  const beginCycle = mode === 'focus' && session.completed >= session.preferences.interval
  return { ...session, mode, transition: undefined, completed: beginCycle ? 0 : session.completed, clock: ready(mode, session.preferences) }
}

export function toggle(session: Session, now: number): Session {
  const left = remaining(session, now)
  const duration = completedDuration(session)
  let clock: Clock
  if (session.clock.status === 'running') {
    const segStart = session.clock.segmentStart ?? (session.clock.end - Math.max(0, duration - left))
    const segEnd = Math.min(now, session.clock.end)
    const prevSegments = session.clock.segments ?? []
    const segments: TimeSegment[] = segEnd > segStart ? [...prevSegments, [segStart, segEnd]] : [...prevSegments]
    const startedAt = session.clock.startedAt ?? segStart
    clock = { status: 'paused', remaining: left, duration, startedAt, ...(segments.length ? { segments } : {}) }
  } else if (session.clock.status === 'paused') {
    const startedAt = session.clock.startedAt ?? now
    const segments = session.clock.segments
    clock = { status: 'running', end: now + left, duration, startedAt, segmentStart: now, ...(segments?.length ? { segments } : {}) }
  } else {
    clock = { status: 'running', end: now + left, duration, startedAt: now, segmentStart: now }
  }
  return { ...session, transition: undefined, clock }
}

export function reconcile(session: Session, now: number): Session {
  if (session.clock.status !== 'running' || now < session.clock.end) return session

  const prefs = session.preferences
  const completed = Math.min(prefs.interval, session.completed + (session.mode === 'focus' ? 1 : 0))
  const mode = session.mode !== 'focus' ? 'focus' : completed >= prefs.interval ? 'long' : 'short'
  const next = selectMode({ ...session, completed }, mode)
  next.transition = { from: session.mode, at: now, minutes: prefs[mode] }
  const auto = mode === 'focus' ? prefs.autoFocus : prefs.autoBreak
  const nextDuration = prefs[mode] * 60_000
  // A late wake-up settles one deadline. It never synthesizes unattended sessions.
  if (auto && now - session.clock.end < nextDuration) {
    next.clock = {
      status: 'running',
      end: session.clock.end + nextDuration,
      duration: nextDuration,
      startedAt: session.clock.end,
      segmentStart: session.clock.end,
    }
  }
  return next
}

export function configure(session: Session, preferences: Preferences): Session {
  const tags = sanitizeTags(preferences.tags)
  const nextPrefs = { ...preferences, tags }
  const tag = session.tag && tags.includes(session.tag) ? session.tag : ''
  return {
    ...session, tag, preferences: nextPrefs, completed: Math.min(session.completed, nextPrefs.interval),
    clock: session.clock.status === 'ready' ? ready(session.mode, nextPrefs) : session.clock,
  }
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function decode(raw: string | null): Session | null {
  if (!raw) return null
  try {
    const s = JSON.parse(raw)
    const p = s.preferences
    if (!modes.includes(s.mode) || typeof s.task !== 'string' || !p ||
        !modes.every(m => inRange(p[m], 1, 180)) || !inRange(p.interval, 1, 12) ||
        !inRange(s.completed, 0, p.interval) || !['system', 'dark', 'light'].includes(p.theme) ||
        !['orb', 'staff'].includes(p.artwork) || typeof p.autoFocus !== 'boolean' || typeof p.autoBreak !== 'boolean') return null
    // Earlier saves included autoBreak=true even when settings were never opened.
    if (s.version === undefined) {
      p.autoBreak = defaults.autoBreak
      s.version = 2
    }
    if (p.bell === undefined) p.bell = defaults.bell
    if (typeof p.bell !== 'boolean') return null
    if (p.spotify === undefined) p.spotify = defaults.spotify
    if (typeof p.spotify !== 'boolean') return null
    if (p.rank === undefined) p.rank = defaults.rank
    if (typeof p.rank !== 'boolean') return null
    if (p.tags === undefined) p.tags = [...defaultTags]
    else if (!Array.isArray(p.tags)) return null
    else p.tags = sanitizeTags(p.tags)
    if (s.tag === undefined) s.tag = ''
    if (typeof s.tag !== 'string') return null
    s.tag = normalizeTag(s.tag)
    const c = s.clock
    if (c.status === 'running' ? !Number.isSafeInteger(c.end) :
        !['paused', 'ready'].includes(c.status) || !inRange(c.remaining, 0, Number.MAX_SAFE_INTEGER)) return null
    if (c.duration !== undefined && !inRange(c.duration, 1, 180 * 60_000)) delete c.duration
    if (c.startedAt !== undefined && !Number.isSafeInteger(c.startedAt)) delete c.startedAt
    if (c.segmentStart !== undefined && (c.status !== 'running' || !Number.isSafeInteger(c.segmentStart))) delete c.segmentStart
    if (c.segments !== undefined) {
      if (Array.isArray(c.segments)) {
        const validSegments = c.segments.filter((seg: unknown): seg is TimeSegment =>
          Array.isArray(seg) && seg.length === 2 &&
          typeof seg[0] === 'number' && Number.isSafeInteger(seg[0]) &&
          typeof seg[1] === 'number' && Number.isSafeInteger(seg[1]) &&
          seg[1] > seg[0],
        )
        if (validSegments.length > 0) c.segments = validSegments
        else delete c.segments
      } else {
        delete c.segments
      }
    }
    const transition = s.transition
    if (transition && (!modes.includes(transition.from) || !Number.isSafeInteger(transition.at) ||
        !inRange(transition.minutes, 1, 180))) delete s.transition
    return s
  } catch { return null }
}

export function transitionMessage(s: Session) {
  if (!s.transition) return ''
  const ready = s.clock.status === 'ready'
  if (s.mode === 'focus') return ready ? 'Ready for focus' : labels[s.transition.from] + ' complete · Focus started'
  const minutes = ready ? s.preferences[s.mode] : s.transition.minutes
  const kind = s.mode === 'long' ? 'long break' : 'break'
  return 'Focus complete · ' + minutes + '-minute ' + kind + (ready ? ' ready' : '')
}

export function formatTime(milliseconds: number) {
  const seconds = Math.ceil(milliseconds / 1000)
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
}
