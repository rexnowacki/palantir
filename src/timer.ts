export const modes = ['focus', 'short', 'long'] as const
export type Mode = typeof modes[number]
export const labels = { focus: 'Focus', short: 'Short break', long: 'Long break' }

export const defaultTags: readonly string[] = ['Deep work', 'Writing', 'Coding', 'Reading', 'Study']

export interface TimerPreset {
  name: string
  focus: number
  short: number
  long: number
  interval: number
}

export const standardPresets: TimerPreset[] = [
  { name: 'Classic', focus: 25, short: 5, long: 15, interval: 4 },
  { name: 'Deep work', focus: 50, short: 10, long: 25, interval: 3 },
  { name: 'Quick start', focus: 15, short: 3, long: 10, interval: 4 },
]

export interface Preferences {
  dailyGoal: number
  weeklyGoal: number
  presets: TimerPreset[]
  ring: boolean
  focus: number
  short: number
  long: number
  interval: number
  autoBreak: boolean
  autoFocus: boolean
  bell: boolean
  notifications: boolean
  spotify: boolean
  rank: boolean
  theme: 'system' | 'dark' | 'light'
  artwork: 'orb' | 'staff'
  tags: string[]
}

export const defaults: Preferences = {
  presets: [], ring: false, dailyGoal: 0, weeklyGoal: 0,
  focus: 25, short: 5, long: 15, interval: 4,
  autoBreak: false, autoFocus: false, bell: true, notifications: false, spotify: false, rank: true, theme: 'system', artwork: 'orb',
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
  transition?: { from: Mode; at: number; minutes: number; early?: boolean; bankedMinutes?: number }
  completed: number
  task: string
  project: string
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
    project: '',
    tag: '',
    preferences: { ...defaults, tags: [...defaults.tags] },
  }
}

export function remaining(session: Session, now: number) {
  return session.clock.status === 'running' ? Math.max(0, session.clock.end - now) : session.clock.remaining
}

export function elapsed(session: Session, now: number): number {
  if (session.clock.status === 'ready') return 0
  return Math.max(0, completedDuration(session) - remaining(session, now))
}

export function pauseSnapshot(session: Session, now: number): Session {
  return session.clock.status === 'running' ? toggle(session, now) : session
}

export interface EarlyFinishResult {
  next: Session
  entry: {
    mode: 'focus'
    startedAt: number
    endedAt: number
    durationMs: number
    task: string
    project?: string
    tag?: string
    segments: TimeSegment[]
    early: true
  }
}

export function finishEarly(session: Session, now: number): EarlyFinishResult | null {
  if (session.mode !== 'focus' || session.clock.status === 'ready') return null
  const activeMs = Math.round(elapsed(session, now))
  if (activeMs < 1000) return null

  const segments: TimeSegment[] = session.clock.segments ? [...session.clock.segments] : []
  let endedAt = now
  if (session.clock.status === 'running') {
    const left = remaining(session, now)
    const duration = completedDuration(session)
    const segStart = session.clock.segmentStart ?? (session.clock.end - Math.max(0, duration - left))
    const segEnd = Math.min(now, session.clock.end)
    endedAt = segEnd
    if (segEnd > segStart) segments.push([segStart, segEnd])
  } else if (segments.length > 0) {
    endedAt = segments[segments.length - 1][1]
  }

  const startedAt = session.clock.startedAt ?? (segments.length > 0 ? segments[0][0] : endedAt - activeMs)
  // Banking an early finish moves to a short break without advancing the full-watch long-break cycle.
  const next = selectMode(session, 'short')
  const bankedMinutes = Math.max(1, Math.round(activeMs / 60_000))
  next.transition = { from: 'focus', at: now, minutes: session.preferences.short, early: true, bankedMinutes }

  return {
    next,
    entry: {
      mode: 'focus',
      startedAt,
      endedAt,
      durationMs: activeMs,
      task: session.task,
      project: session.project || undefined,
      tag: session.tag || undefined,
      segments,
      early: true,
    },
  }
}

// A reset belongs to one exact local state. Sync decodes a new object for remote changes.
export function undoDiscardIfUnchanged(current: Session, expected: Session, snapshot: Session): Session {
  return current === expected ? snapshot : current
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

export function validPreset(value: unknown): value is TimerPreset {
  if (!value || typeof value !== 'object') return false
  const p = value as Record<string, unknown>
  return typeof p.name === 'string' && !!p.name.trim() && p.name.length <= 32 &&
    modes.every(mode => inRange(p[mode], 1, 180)) && inRange(p.interval, 1, 12)
}

export function decodePreferences(raw: unknown, legacyUnversioned = false): Preferences | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  if (!modes.every(m => inRange(p[m], 1, 180)) || !inRange(p.interval, 1, 12) ||
      !['system', 'dark', 'light'].includes(p.theme as string) ||
      !['orb', 'staff'].includes(p.artwork as string) ||
      typeof p.autoFocus !== 'boolean' || typeof p.autoBreak !== 'boolean') return null

  const autoBreak = legacyUnversioned ? defaults.autoBreak : p.autoBreak
  const bell = p.bell === undefined ? defaults.bell : p.bell
  if (typeof bell !== 'boolean') return null
  const notifications = p.notifications === undefined ? defaults.notifications : p.notifications
  if (typeof notifications !== 'boolean') return null
  const spotify = p.spotify === undefined ? defaults.spotify : p.spotify
  if (typeof spotify !== 'boolean') return null
  const rank = p.rank === undefined ? defaults.rank : p.rank
  if (typeof rank !== 'boolean') return null
  const dailyGoal = p.dailyGoal === undefined ? 0 : p.dailyGoal
  const weeklyGoal = p.weeklyGoal === undefined ? 0 : p.weeklyGoal
  if (!inRange(dailyGoal, 0, 1440) || !inRange(weeklyGoal, 0, 10080)) return null
  const ring = p.ring === undefined ? false : p.ring
  const presets = p.presets === undefined ? [] : p.presets
  if (typeof ring !== 'boolean' || !Array.isArray(presets) || presets.length > 16 || !presets.every(validPreset)) return null
  const names = [...standardPresets, ...presets].map(item => item.name.trim().toLowerCase())
  if (new Set(names).size !== names.length) return null
  let tags: string[]
  if (p.tags === undefined) tags = [...defaultTags]
  else if (!Array.isArray(p.tags)) return null
  else tags = sanitizeTags(p.tags)

  return {
    dailyGoal, weeklyGoal, ring,
    presets: presets.map(({ name, focus, short, long, interval }) => ({ name: name.trim(), focus, short, long, interval })),
    focus: p.focus as number,
    short: p.short as number,
    long: p.long as number,
    interval: p.interval as number,
    autoBreak,
    autoFocus: p.autoFocus,
    bell,
    notifications,
    spotify,
    rank,
    theme: p.theme as Preferences['theme'],
    artwork: p.artwork as Preferences['artwork'],
    tags,
  }
}

export function decode(raw: string | null): Session | null {
  if (!raw) return null
  try {
    const s = JSON.parse(raw)
    const legacy = s.version === undefined
    const prefs = decodePreferences(s.preferences, legacy)
    if (!prefs || !modes.includes(s.mode) || typeof s.task !== 'string' ||
        !inRange(s.completed, 0, prefs.interval)) return null
    s.preferences = prefs
    if (legacy) s.version = 2
    if (s.project === undefined) s.project = ''
    if (typeof s.project !== 'string') return null
    s.project = s.project.slice(0, 48)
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
    if (transition) {
      if (!modes.includes(transition.from) || !Number.isSafeInteger(transition.at) || !inRange(transition.minutes, 1, 180)) {
        delete s.transition
      } else {
        if (transition.early !== undefined && typeof transition.early !== 'boolean') delete transition.early
        if (transition.bankedMinutes !== undefined && !inRange(transition.bankedMinutes, 1, 180)) delete transition.bankedMinutes
      }
    }
    return s
  } catch { return null }
}

export function transitionMessage(s: Session) {
  if (!s.transition) return ''
  const ready = s.clock.status === 'ready'
  if (s.transition.early) {
    const banked = s.transition.bankedMinutes ?? 1
    const minutes = ready ? s.preferences[s.mode] : s.transition.minutes
    return `Finished early (${banked}m banked) · ${minutes}-minute break ready · Cycle ${s.completed}/${s.preferences.interval} unchanged`
  }
  if (s.mode === 'focus') return ready ? 'Ready for focus' : labels[s.transition.from] + ' complete · Focus started'
  const minutes = ready ? s.preferences[s.mode] : s.transition.minutes
  const kind = s.mode === 'long' ? 'long break' : 'break'
  return 'Focus complete · ' + minutes + '-minute ' + kind + (ready ? ' ready' : '')
}

export function formatTime(milliseconds: number) {
  const seconds = Math.ceil(milliseconds / 1000)
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
}
