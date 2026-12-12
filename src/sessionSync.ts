import { decode, reconcile, type Session } from './timer'

export interface SessionSyncState {
  current: Session
  lastRead: string | null
  pendingWrite: boolean
}

export interface SessionSyncStep {
  next: Session
  latest: Session
  settled: Session
  lastRead: string | null
  pendingWrite: boolean
  saveFailed: boolean
}

export function stepSessionSync(
  state: SessionSyncState,
  options: {
    time: number
    read: () => string | null | undefined
    write: (raw: string) => boolean
    change?: (session: Session, time: number) => Session
  },
): SessionSyncStep {
  const { time, read, write, change } = options
  // Only a successful read can change the baseline for detecting another window's edits.
  const observed = read()
  const stored = observed === undefined ? state.lastRead : observed
  const local = state.current

  let latest: Session
  if (stored === state.lastRead) {
    latest = local
  } else if (state.pendingWrite && stored === null) {
    // Storage returned empty while a local save is pending; keep live state.
    latest = local
  } else {
    latest = decode(stored) ?? local
  }

  const settled = reconcile(latest, time)
  const next = change ? change(settled, time) : settled

  const needsWrite = next !== latest || state.pendingWrite
  if (needsWrite) {
    const raw = JSON.stringify(next)
    if (write(raw)) {
      return { next, latest, settled, lastRead: raw, pendingWrite: false, saveFailed: false }
    }
    return { next, latest, settled, lastRead: stored, pendingWrite: true, saveFailed: true }
  }

  return { next, latest, settled, lastRead: stored, pendingWrite: false, saveFailed: false }
}
