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
    read: () => string | null
    write: (raw: string) => boolean
    change?: (session: Session, time: number) => Session
  },
): SessionSyncStep {
  const { time, read, write, change } = options
  const stored = read()
  const local = state.current

  let latest: Session
  if (stored === state.lastRead) {
    latest = local
  } else if (state.pendingWrite && stored === null) {
    // Storage read failed or returned empty while a local save is pending; keep live state.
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
