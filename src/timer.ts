export const modes = ['focus', 'short', 'long'] as const
export type Mode = typeof modes[number]
export const labels = { focus: 'Focus', short: 'Short break', long: 'Long break' }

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
}

export const defaults: Preferences = {
  focus: 25, short: 5, long: 15, interval: 4,
  autoBreak: false, autoFocus: false, bell: true, spotify: false, rank: true, theme: 'system', artwork: 'orb',
}

type Clock =
  | { status: 'running'; end: number; duration?: number }
  | { status: 'paused' | 'ready'; remaining: number; duration?: number }

export interface Session {
  version: 2
  mode: Mode
  clock: Clock
  transition?: { from: Mode; at: number; minutes: number }
  completed: number
  task: string
  preferences: Preferences
}

function ready(mode: Mode, preferences: Preferences): Clock {
  const duration = preferences[mode] * 60_000
  return { status: 'ready', remaining: duration, duration }
}

export function completedDuration(session: Session): number {
  return session.clock.duration ?? session.preferences[session.mode] * 60_000
}

export function initialSession(): Session {
  return { version: 2, mode: 'focus', clock: ready('focus', defaults), completed: 0, task: '', preferences: { ...defaults } }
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
  const clock: Clock = session.clock.status === 'running'
    ? { status: 'paused', remaining: left, duration }
    : { status: 'running', end: now + left, duration }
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
    next.clock = { status: 'running', end: session.clock.end + nextDuration, duration: nextDuration }
  }
  return next
}

export function configure(session: Session, preferences: Preferences): Session {
  return {
    ...session, preferences, completed: Math.min(session.completed, preferences.interval),
    clock: session.clock.status === 'ready' ? ready(session.mode, preferences) : session.clock,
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
    const c = s.clock
    if (c.status === 'running' ? !Number.isSafeInteger(c.end) :
        !['paused', 'ready'].includes(c.status) || !inRange(c.remaining, 0, Number.MAX_SAFE_INTEGER)) return null
    if (c.duration !== undefined && !inRange(c.duration, 1, 180 * 60_000)) delete c.duration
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
