import { useCallback, useEffect, useRef, useState } from 'react'
import { completedDuration, completedSegments, completedStart, decode, finishEarly, initialSession, labels, reconcile, remaining, transitionMessage, type Session } from './timer'
import { listenForBell, requestBell } from './bell'
import { flushPendingEntries, getPendingEntries, recordCompletedSession, subscribeHistory } from './history'
import { stepSessionSync } from './sessionSync'

type StatusPayload = { status: string; mode: string; label: string; end: number; remaining: number; task: string
  completed: number; interval: number; sound: boolean; notify: boolean; body: string }
type StatusBridge = { postMessage(payload: StatusPayload): void }

function getStatusBridge(): StatusBridge | undefined {
  return (window as Window & {
    webkit?: { messageHandlers?: { palantirStatus?: StatusBridge } }
  }).webkit?.messageHandlers?.palantirStatus
}

const key = 'palantir.session.v1'
function read(): string | null | undefined {
  try { return localStorage.getItem(key) } catch { return undefined }
}
function write(text: string): boolean {
  try {
    localStorage.setItem(key, text)
    return true
  } catch {
    return false
  }
}

function historyMessageFor(status: 'error' | 'corrupt', pendingCount: number): string {
  if (status === 'corrupt') {
    return 'Saved Chronicle could not be read and was preserved untouched. Open Chronicle to recover it.'
  }
  return pendingCount > 1
    ? `Could not save ${pendingCount} completed sessions to local storage — retrying automatically.`
    : 'Could not save completed session to local storage — retrying automatically.'
}

export function useSession(pinned: Window | null) {
  const [initialRaw] = useState(() => read() ?? null)
  const [session, setSession] = useState(() => decode(initialRaw) ?? initialSession())
  const [now, setNow] = useState(Date.now)
  const [historyError, setHistoryError] = useState('')
  const [sessionError, setSessionError] = useState('')
  const current = useRef(session)
  const lastRead = useRef(initialRaw)
  const pendingWrite = useRef(false)

  const retryPendingHistory = useCallback(() => {
    if (getPendingEntries().length === 0) return
    const flushed = flushPendingEntries()
    if (flushed.status === 'ok') {
      setHistoryError('')
    } else {
      setHistoryError(historyMessageFor(flushed.status, flushed.remaining))
    }
  }, [])

  const update = useCallback((change?: (s: Session, time: number) => Session) => {
    const time = Date.now()
    const step = stepSessionSync(
      { current: current.current, lastRead: lastRead.current, pendingWrite: pendingWrite.current },
      { time, read, write, change },
    )
    lastRead.current = step.lastRead
    pendingWrite.current = step.pendingWrite
    setSessionError(step.saveFailed ? 'Local storage is unavailable — timer changes may not survive a restart.' : '')

    if (step.settled !== step.latest && step.latest.clock.status === 'running') {
      const saved = recordCompletedSession({
        mode: step.latest.mode,
        startedAt: completedStart(step.latest),
        endedAt: step.latest.clock.end,
        durationMs: completedDuration(step.latest),
        task: step.latest.task,
        project: step.latest.project,
        tag: step.latest.mode === 'focus' ? step.latest.tag : undefined,
        segments: completedSegments(step.latest),
      })
      if (saved === 'error' || saved === 'corrupt') {
        setHistoryError(historyMessageFor(saved, Math.max(1, getPendingEntries().length)))
      } else if (saved === 'saved') {
        setHistoryError('')
      }
      if (step.latest.preferences.bell || step.latest.preferences.notifications) {
        requestBell(step.latest.clock.end, {
          sound: step.latest.preferences.bell,
          notify: step.latest.preferences.notifications,
          title: 'palantir',
          body: transitionMessage(step.settled),
        })
      }
    } else if (getPendingEntries().length > 0) {
      retryPendingHistory()
    }

    current.current = step.next
    setSession(step.next)
    setNow(time)
  }, [retryPendingHistory])

  const completeEarly = useCallback(() => {
    const time = Date.now()
    let bankedEntry: ReturnType<typeof finishEarly> = null
    const step = stepSessionSync(
      { current: current.current, lastRead: lastRead.current, pendingWrite: pendingWrite.current },
      {
        time,
        read,
        write,
        change: (settled, nowTime) => {
          bankedEntry = finishEarly(settled, nowTime)
          return bankedEntry ? bankedEntry.next : settled
        },
      },
    )
    lastRead.current = step.lastRead
    pendingWrite.current = step.pendingWrite
    setSessionError(step.saveFailed ? 'Local storage is unavailable — timer changes may not survive a restart.' : '')

    if (step.settled !== step.latest && step.latest.clock.status === 'running') {
      const saved = recordCompletedSession({
        mode: step.latest.mode,
        startedAt: completedStart(step.latest),
        endedAt: step.latest.clock.end,
        durationMs: completedDuration(step.latest),
        task: step.latest.task,
        project: step.latest.project,
        tag: step.latest.mode === 'focus' ? step.latest.tag : undefined,
        segments: completedSegments(step.latest),
      })
      if (saved === 'error' || saved === 'corrupt') {
        setHistoryError(historyMessageFor(saved, Math.max(1, getPendingEntries().length)))
      } else if (saved === 'saved') {
        setHistoryError('')
      }
      if (step.latest.preferences.bell || step.latest.preferences.notifications) {
        requestBell(step.latest.clock.end, {
          sound: step.latest.preferences.bell,
          notify: step.latest.preferences.notifications,
          title: 'palantir',
          body: transitionMessage(step.settled),
        })
      }
    } else if (bankedEntry) {
      const entry = (bankedEntry as NonNullable<ReturnType<typeof finishEarly>>).entry
      const saved = recordCompletedSession(entry)
      if (saved === 'error' || saved === 'corrupt') {
        setHistoryError(historyMessageFor(saved, Math.max(1, getPendingEntries().length)))
      } else if (saved === 'saved') {
        setHistoryError('')
      }
    }

    current.current = step.next
    setSession(step.next)
    setNow(time)
  }, [])

  useEffect(() => {
    const pinnedDocument = pinned?.document
    const sync = () => {
      if (getStatusBridge() || !document.hidden || (pinnedDocument && !pinnedDocument.hidden)) {
        update()
        retryPendingHistory()
      }
    }
    const storage = (e: StorageEvent) => { if (e.key === key || e.key === null) sync() }
    sync()
    pinnedDocument?.addEventListener('visibilitychange', sync)
    window.addEventListener('storage', storage)
    window.addEventListener('pageshow', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      pinnedDocument?.removeEventListener('visibilitychange', sync)
      window.removeEventListener('storage', storage)
      window.removeEventListener('pageshow', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [update, retryPendingHistory, pinned])

  useEffect(() => {
    if (session.clock.status !== 'running') return
    // Recompute from the deadline even if the browser delays or skips callbacks.
    const ticker = pinned ?? window
    const tick = ticker.setInterval(() => { if (!ticker.document.hidden || !document.hidden) update() }, 200)
    return () => ticker.clearInterval(tick)
  }, [session.clock.status, update, pinned])

  useEffect(() => {
    if (session.preferences.bell) return listenForBell()
  }, [session.preferences.bell])

  const deadline = session.clock.status === 'running' ? session.clock.end : null
  useEffect(() => {
    if ((!session.preferences.bell && !session.preferences.notifications) || deadline === null) return
    // Hidden tabs defer cycle advancement until the user returns, but can
    // still ring at the actual deadline. Recheck for edits in another window.
    const alarm = window.setTimeout(() => {
      if (!document.hidden) return
      const latest = pendingWrite.current ? current.current : decode(read() ?? null) ?? current.current
      if ((latest.preferences.bell || latest.preferences.notifications) && latest.clock.status === 'running' && latest.clock.end === deadline) {
        const settled = reconcile(latest, deadline)
        requestBell(deadline, {
          sound: latest.preferences.bell,
          notify: latest.preferences.notifications,
          title: 'palantir',
          body: transitionMessage(settled),
        })
      }
    }, Math.max(0, deadline - Date.now()))
    return () => window.clearTimeout(alarm)
  }, [deadline, session.preferences.bell, session.preferences.notifications])

  useEffect(() => subscribeHistory(() => {
    if (getPendingEntries().length === 0) setHistoryError('')
    else retryPendingHistory()
  }), [retryPendingHistory])

  useEffect(() => {
    const bridge = getStatusBridge()
    if (!bridge) return
    bridge.postMessage({
      status: session.clock.status,
      mode: session.mode,
      label: labels[session.mode],
      end: session.clock.status === 'running' ? session.clock.end : 0,
      remaining: session.clock.status === 'running' ? Math.max(0, session.clock.end - Date.now()) : session.clock.remaining,
      task: session.task.trim(),
      completed: session.completed,
      interval: session.preferences.interval,
      sound: session.preferences.bell,
      notify: session.preferences.notifications,
      body: deadline === null ? '' : transitionMessage(reconcile(session, deadline)),
    })
  }, [session, deadline])

  return { session, now, left: remaining(session, now), historyError, sessionError, update, completeEarly }
}
