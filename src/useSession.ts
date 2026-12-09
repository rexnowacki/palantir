import { useCallback, useEffect, useRef, useState } from 'react'
import { completedDuration, completedSegments, completedStart, decode, initialSession, labels, reconcile, remaining, transitionMessage, type Session } from './timer'
import { listenForBell, requestBell } from './bell'
import { recordCompletedSession, subscribeHistory } from './history'

type StatusPayload = { status: string; mode: string; label: string; end: number; remaining: number; task: string }
type StatusBridge = { postMessage(payload: StatusPayload): void }

function getStatusBridge(): StatusBridge | undefined {
  return (window as Window & {
    webkit?: { messageHandlers?: { palantirStatus?: StatusBridge } }
  }).webkit?.messageHandlers?.palantirStatus
}

const key = 'palantir.session.v1'
function read() {
  try { return localStorage.getItem(key) } catch { return null }
}
function write(text: string) {
  try { localStorage.setItem(key, text) } catch { /* The current page can still time a session. */ }
}

export function useSession(pinned: Window | null) {
  const [session, setSession] = useState(() => decode(read()) ?? initialSession())
  const [now, setNow] = useState(Date.now)
  const [historyError, setHistoryError] = useState('')
  const current = useRef(session)
  const lastRead = useRef(read())

  const update = useCallback((change?: (s: Session, time: number) => Session) => {
    const time = Date.now()
    const stored = read()
    const local = current.current
    const latest = stored === lastRead.current ? local : decode(stored) ?? local
    const settled = reconcile(latest, time)
    const next = change ? change(settled, time) : settled
    if (next !== latest) {
      const raw = JSON.stringify(next)
      write(raw)
      lastRead.current = raw
    } else {
      lastRead.current = stored
    }
    if (settled !== latest && latest.clock.status === 'running') {
      const saved = recordCompletedSession({
        mode: latest.mode,
        startedAt: completedStart(latest),
        endedAt: latest.clock.end,
        durationMs: completedDuration(latest),
        task: latest.task,
        tag: latest.mode === 'focus' ? latest.tag : undefined,
        segments: completedSegments(latest),
      })
      if (saved === 'error') {
        setHistoryError('Could not save completed session to local storage.')
      } else if (saved === 'saved') {
        setHistoryError('')
      }
      requestBell(latest.clock.end, {
        sound: latest.preferences.bell,
        title: 'palantir',
        body: transitionMessage(settled),
      })
    }
    current.current = next
    setSession(next)
    setNow(time)
  }, [])

  useEffect(() => {
    const pinnedDocument = pinned?.document
    const sync = () => { if (!document.hidden || (pinnedDocument && !pinnedDocument.hidden)) update() }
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
  }, [update, pinned])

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
    if (!session.preferences.bell || deadline === null) return
    // Hidden tabs defer cycle advancement until the user returns, but can
    // still ring at the actual deadline. Recheck for edits in another window.
    const alarm = window.setTimeout(() => {
      if (!document.hidden) return
      const latest = decode(read()) ?? current.current
      if (latest.preferences.bell && latest.clock.status === 'running' && latest.clock.end === deadline) {
        const settled = reconcile(latest, deadline)
        requestBell(deadline, { sound: true, title: 'palantir', body: transitionMessage(settled) })
      }
    }, Math.max(0, deadline - Date.now()))
    return () => window.clearTimeout(alarm)
  }, [deadline, session.preferences.bell])

  useEffect(() => subscribeHistory(() => setHistoryError('')), [])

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
    })
  }, [session.clock, session.mode, session.task])

  return { session, now, left: remaining(session, now), historyError, update }
}
