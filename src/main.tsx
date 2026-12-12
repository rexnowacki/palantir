import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom'
import { openPinnedWindow, pictureInPicture } from './pinnedWindow'
import { Chronicle } from './Chronicle'
import { SessionProgress } from './SessionProgress'
import { Settings } from './Settings'
import { SpotifyRow, spotifyAvailable } from './SpotifyRow'
import { WizardStatus } from './WizardStatus'
import { prepareBell } from './bell'
import { localDayKey } from './history'
import { useBackups } from './backups'
import { useHistory } from './useHistory'
import { useSession } from './useSession'
import { completedDuration, configure, elapsed, formatTime, labels, modes, pauseSnapshot, selectMode, toggle, transitionMessage, undoDiscardIfUnchanged, type Mode, type Session } from './timer'
import { formatDurationCompact } from './lore'

import playIcon from '../assets/controls/play.svg?raw'
import pauseIcon from '../assets/controls/pause.svg?raw'
import resetIcon from '../assets/controls/reset.svg?raw'
import miniIcon from '../assets/controls/mini-player.svg?raw'
import settingsIcon from '../assets/controls/settings.svg?raw'

const icons = { play: playIcon, pause: pauseIcon, reset: resetIcon, 'mini-player': miniIcon, settings: settingsIcon }
type Icon = keyof typeof icons
function IconButton({ icon, label, onClick, text }: { icon: Icon; label: string; onClick: () => void; text?: string }) {
  return <button className={'icon-button' + (text ? ' labelled' : '')} type="button" aria-label={label} title={label} onClick={onClick}>
    <span aria-hidden="true" className="icon" dangerouslySetInnerHTML={{ __html: icons[icon] }} />{text && <span>{text}</span>}
  </button>
}

const miniWindowName = 'palantir-mini'
function miniUrl(enabled: boolean) {
  const url = new URL(window.location.href)
  if (enabled) url.searchParams.set('view', 'mini')
  else url.searchParams.delete('view')
  return url
}

function App() {
  const [pinned, setPinned] = useState<Window | null>(null)
  const [pinning, setPinning] = useState(false)
  const [pinError, setPinError] = useState('')
  const { session, now, left, historyError, sessionError, update, completeEarly } = useSession(pinned)
  const { entries, corruptRaw, unavailable, profile } = useHistory(localDayKey(now))
  const projectNames = React.useMemo(() => [...new Set(entries.map(e => e.project).filter(Boolean))].sort(), [entries])
  const [settings, setSettings] = useState(false)
  const [settingsKey, setSettingsKey] = useState(0)
  const [chronicle, setChronicle] = useState(false)
  const [undoDiscard, setUndoDiscard] = useState<{ snapshot: Session; expected: Session; label: string } | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  const [zen, setZen] = useState(false)
  const [mini, setMini] = useState(() => new URLSearchParams(location.search).get('view') === 'mini')
  const popup = useRef<Window | null>(null)
  const { mode, preferences, clock, completed } = session
  const backups = useBackups(entries, preferences, mini, chronicle)
  const showSpotify = spotifyAvailable && preferences.spotify
  const showRank = preferences.rank
  const running = clock.status === 'running'
  const activeElapsed = elapsed(session, now)
  const canFinishEarly = mode === 'focus' && clock.status !== 'ready' && activeElapsed >= 60_000
  const time = formatTime(left)
  const message = transitionMessage(session)
  const notice = session.transition && (clock.status === 'ready' || now < session.transition.at + 8000) ? message : ''
  const focusReturn = useRef(false)
  const wasSettingsOpen = useRef(false)
  const wasChronicleOpen = useRef(false)
  const chronicleOrigin = useRef<'wizard' | 'settings'>('wizard')
  const view = useRef<HTMLElement>(null)
  const promptRef = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = preferences.theme
    if (pinned) pinned.document.documentElement.dataset.theme = preferences.theme
  }, [preferences.theme, pinned])
  useEffect(() => {
    document.title = clock.status === 'ready' ? 'palantir v' + __APP_VERSION__ : time + ' · ' + labels[mode] + ' · palantir'
  }, [time, mode, clock.status])
  useLayoutEffect(() => {
    if (focusReturn.current) view.current?.querySelector<HTMLButtonElement>('.switch-view button')?.focus()
  }, [mini])

  useLayoutEffect(() => {
    if (wasSettingsOpen.current && !settings && !chronicle) {
      view.current?.querySelector<HTMLButtonElement>('.settings-opener button')?.focus()
    }
    wasSettingsOpen.current = settings
  }, [settings, chronicle])

  useLayoutEffect(() => {
    if (wasChronicleOpen.current && !chronicle && !settings) {
      const target = chronicleOrigin.current === 'wizard'
        ? view.current?.querySelector<HTMLButtonElement>('.wizard-bar')
          ?? view.current?.querySelector<HTMLButtonElement>('.settings-opener button')
        : view.current?.querySelector<HTMLButtonElement>('.settings-opener button')
      target?.focus()
    }
    wasChronicleOpen.current = chronicle
  }, [chronicle, settings])

  const clearUndo = () => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
    setUndoDiscard(null)
  }

  useEffect(() => () => {
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
  }, [])

  const discardToMode = (nextMode: Mode) => {
    let captured: { snapshot: Session; expected: Session; label: string } | null = null
    update((s, t) => {
      const expected = selectMode(s, nextMode)
      const spent = elapsed(s, t)
      if (s.clock.status !== 'ready' && spent >= 1000) {
        const snap = pauseSnapshot(s, t)
        const durText = spent >= 60_000 ? formatDurationCompact(spent) : `${Math.round(spent / 1000)}s`
        captured = { snapshot: snap, expected, label: `Discarded ${durText} of ${labels[s.mode].toLowerCase()}` }
      }
      return expected
    })
    if (captured) {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
      setUndoDiscard(captured)
      undoTimerRef.current = window.setTimeout(() => {
        undoTimerRef.current = null
        setUndoDiscard(null)
      }, 10_000)
    } else {
      clearUndo()
    }
  }

  const restoreDiscarded = () => {
    if (!undoDiscard) return
    const snap = undoDiscard.snapshot
    clearUndo()
    update(s => undoDiscardIfUnchanged(s, undoDiscard.expected, snap))
  }

  function openMini() {
    if (popup.current && !popup.current.closed) {
      popup.current.focus()
      return
    }
    popup.current = window.open(miniUrl(true).href, miniWindowName, 'popup=yes,width=320,height=320,resizable=yes')
    if (popup.current) {
      popup.current.focus()
    } else {
      // Browsers that block the new window can still display the same tile here.
      focusReturn.current = true
      setMini(true)
    }
  }

  async function togglePin() {
    if (pinned) {
      window.focus()
      pinned.close()
      return
    }
    setPinning(true)
    setPinError('')
    try {
      const child = await openPinnedWindow()
      if (!view.current?.classList.contains('mini-stage')) {
        child.close()
        return
      }
      child.addEventListener('pagehide', () => {
        setPinned(null)
        view.current?.querySelector<HTMLButtonElement>('.mini-pin')?.focus()
      }, { once: true })
      setPinned(child)
    } catch {
      setPinError('Couldn’t pin this window. Try again.')
    } finally {
      setPinning(false)
    }
  }

  function returnToTimer() {
    pinned?.close()
    setPinError('')
    if (window.name === miniWindowName && window.opener && !window.opener.closed) {
      window.opener.focus()
      window.close()
      return
    }
    history.replaceState(history.state, '', miniUrl(false).href)
    if (window.name === miniWindowName) window.name = ''
    focusReturn.current = true
    setMini(false)
  }
  const openMiniRef = useRef<() => void>(() => {})
  openMiniRef.current = openMini
  const discardToModeRef = useRef<(m: Mode) => void>(() => {})
  discardToModeRef.current = discardToMode

  useEffect(() => {
    const win = window as Window & { __palantirCommand?: (cmd: string) => void }
    win.__palantirCommand = (cmd: string) => {
      if (cmd === 'reconcile') update()
      else if (cmd === 'toggle') { clearUndo(); update((s, t) => toggle(s, t)) }
      else if (cmd === 'reset') discardToModeRef.current(session.mode)
      else if (cmd === 'mode:focus') { if (session.mode !== 'focus') discardToModeRef.current('focus') }
      else if (cmd === 'mode:short') { if (session.mode !== 'short') discardToModeRef.current('short') }
      else if (cmd === 'mode:long') { if (session.mode !== 'long') discardToModeRef.current('long') }
      else if (cmd === 'settings') { setChronicle(false); setSettings(true) }
      else if (cmd === 'chronicle') {
        chronicleOrigin.current = showRank ? 'wizard' : 'settings'
        setSettings(false)
        setChronicle(true)
      } else if (cmd === 'mini') openMiniRef.current()
    }
    return () => { delete win.__palantirCommand }
  }, [update, showRank, session.mode])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable))
      const mod = event.metaKey || event.ctrlKey

      if (mod && !event.altKey) {
        const key = event.key.toLowerCase()
        if (key === ',') {
          event.preventDefault()
          setChronicle(false)
          setSettings(true)
          return
        }
        if (key === 'l' && !typing) {
          event.preventDefault()
          chronicleOrigin.current = showRank ? 'wizard' : 'settings'
          setSettings(false)
          setChronicle(true)
          return
        }
        return
      }

      if (typing || settings || chronicle || event.altKey || event.ctrlKey || event.metaKey) return

      if (!mini && (event.key.toLowerCase() === 'z' || (zen && event.key === 'Escape'))) {
        event.preventDefault()
        if (!event.repeat) setZen(value => !value)
        return
      }
      if (zen && event.code !== 'Space') return
      if (event.code === 'Space' && (!target || (target.tagName !== 'BUTTON' && target.tagName !== 'A'))) {
        event.preventDefault()
        if (event.repeat) return
        clearUndo()
        update((s, t) => toggle(s, t))
      } else if (!event.shiftKey) {
        if (event.repeat) return
        const key = event.key.toLowerCase()
        if (key === 'r') {
          event.preventDefault()
          discardToModeRef.current(session.mode)
        } else if (key === '1') {
          event.preventDefault()
          if (session.mode !== 'focus') discardToModeRef.current('focus')
        } else if (key === '2') {
          event.preventDefault()
          if (session.mode !== 'short') discardToModeRef.current('short')
        } else if (key === '3') {
          event.preventDefault()
          if (session.mode !== 'long') discardToModeRef.current('long')
        } else if (key === 'm' && !mini) {
          event.preventDefault()
          openMiniRef.current()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [update, settings, chronicle, mini, showRank, session.mode, zen])

  const playLabel = (running ? 'Pause ' : clock.status === 'paused' ? 'Resume ' : 'Start ') + labels[mode].toLowerCase()
  const play = <IconButton icon={running ? 'pause' : 'play'} label={playLabel}
    text={clock.status === 'ready' && mode !== 'focus' ? playLabel : undefined}
    onClick={() => {
      clearUndo()
      update((s, now) => s.mode === mode && s.clock.status === clock.status ? toggle(s, now) : s)
    }} />
  const countdown = <div role="timer" aria-label={labels[mode] + ' time remaining'} aria-live="off" className="countdown">{time}</div>

  const announcement = message || labels[mode] + ' ' +
    (clock.status === 'running' ? 'in progress' : clock.status === 'paused' ? 'paused' : 'ready to start') + '.'
  const fraction = Math.max(0, Math.min(1, left / completedDuration(session)))
  const orb = (className: string) => (
    <span className={'stone ' + className + (running ? mode === 'focus' ? ' focusing' : ' resting' : '')} aria-hidden="true">
      <img src="./media/orb.webp" alt="" />
      {session.transition && <span className="stone-flash" key={session.transition.at} />}
      {preferences.ring && clock.status !== 'ready' && (
        <svg viewBox="0 0 100 100" className="stone-ring" fill="none">
          <circle cx="50" cy="50" r="48" stroke="var(--line)" />
          <circle cx="50" cy="50" r="48" pathLength="100" stroke="var(--gold)" strokeLinecap="round"
            strokeDasharray="100" strokeDashoffset={100 * (1 - fraction)} transform="rotate(-90 50 50)" />
        </svg>
      )}
    </span>
  )
  const tile = <section className="mini" aria-label="Mini-player">
    {typeof pictureInPicture?.requestWindow === 'function' && window.top === window &&
      <button className="mini-pin" type="button" aria-pressed={Boolean(pinned)} disabled={pinning}
        onClick={togglePin}>Keep on top</button>}
    <div className="switch-view mini-return">
      <IconButton icon="mini-player" label="Return to full timer" onClick={returnToTimer} />
    </div>
    {orb('mini-orb')}
    <div className={'mini-clock' + (time.length > 5 ? ' long-time' : '')}>{countdown}</div>
    <div className="mini-play">{play}</div>
    <span className="mini-mode">{pinError || notice || labels[mode]}</span>
    {showSpotify && <SpotifyRow mini />}
  </section>

  return (
    <>
      <div className="sr-only" role="status" aria-atomic="true">
        {pinError || announcement}
      </div>
      <main className={mini ? 'mini-stage' : 'stage'} ref={view}>
        {mini ? tile : zen ? (
          <section className="zen-view" aria-label="Zen timer">
            <button type="button" className="zen-exit" onClick={() => setZen(false)}>Exit Zen · Esc</button>
            <button className="zen-stone" type="button" aria-label={playLabel} title={playLabel + ' · Space'}
              onClick={() => { clearUndo(); update((s, t) => toggle(s, t)) }}>
              {orb('zen-orb')}
            </button>
            {countdown}
            {(sessionError || historyError) && <p role="alert">{sessionError || historyError}</p>}
          </section>
        ) : <>
          {preferences.artwork === 'orb' ? orb('artwork orb') : <img className="artwork staff" src="./media/staff.webp" alt="" />}
          <div className={'timer-view' + (settings || chronicle ? ' covered' : '')}>
            <header className="masthead">
              <button type="button" className="zen-open" title="Zen mode · Z" aria-label="Enter Zen mode" onClick={() => setZen(true)}>
                <svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.6" aria-hidden="true">
                  <path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5" /><circle cx="12" cy="12" r="3" />
                </svg>Zen
              </button>
              <h1>palantir</h1>
              <div className="settings-opener">
                <IconButton icon="settings" label="Open settings" text="Settings" onClick={() => setSettings(true)} />
              </div>
              <p className="quote">All we have to decide is what to do with the time that is given us.</p>
            </header>
            <section className="workspace" aria-label="Study timer">
              <div className={'focus-prompt-wrap' + (session.task ? ' filled' : '')}>
                <svg className="focus-prompt-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M11.6 2.1a1.5 1.5 0 0 1 2.1 2.1l-7.7 7.7-3.1.9.9-3.1 7.8-7.6Z" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <input ref={promptRef} className="focus-prompt" aria-label="What do you want to focus on?" placeholder="What do you want to focus on?"
                  value={session.task} onChange={e => { const task = e.target.value; update(s => ({ ...s, task })) }}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur() }} />
                {session.task && (
                  <button type="button" className="focus-prompt-clear" aria-label="Clear focus intention"
                    onClick={() => { update(s => ({ ...s, task: '' })); promptRef.current?.focus() }}>×</button>
                )}
              </div>
              <div className="tag-strip" role="group" aria-label="Project and tag">
                <input className="project-input tag-pill" placeholder="+ Project" aria-label="Project" list="known-projects"
                  maxLength={48} value={session.project} onChange={e => {
                    const project = e.target.value
                    update(s => ({ ...s, project }))
                  }} onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur() }} />
                <datalist id="known-projects">{projectNames.map(name => <option key={name} value={name} />)}</datalist>
                {preferences.tags.map(tag => {
                  const active = session.tag === tag
                  return (
                    <button
                      key={tag}
                      type="button"
                      className={'tag-pill' + (active ? ' active' : '')}
                      aria-pressed={active}
                      onClick={() => update(s => ({ ...s, tag: s.tag === tag ? '' : tag }))}
                    >
                      {tag}
                    </button>
                  )
                })}
                <button type="button" className="tag-pill tag-manage" aria-label="Customize task tags" title="Customize task tags"
                  onClick={() => setSettings(true)}>+</button>
              </div>
              <div className="mode-grid">
                <div className="modes" role="group" aria-label="Timer mode">
                  {modes.map(m => <button type="button" key={m} aria-pressed={mode === m}
                    onClick={() => { if (m !== mode) discardToMode(m) }}>{labels[m]}</button>)}
                </div>
                <SessionProgress completed={completed} total={preferences.interval} focus={mode === 'focus'} />
              </div>
              {countdown}
              <div className="playback">
                {play}
                <IconButton icon="reset" label="Reset timer" onClick={() => discardToMode(mode)} />
                <span className="switch-view"><IconButton icon="mini-player" label="Open mini-player" onClick={openMini} /></span>
              </div>
              {canFinishEarly && (
                <div className="early-action">
                  <button
                    type="button"
                    className="early-finish-btn"
                    aria-label={`Finish early and bank ${formatDurationCompact(activeElapsed)} of focus (moves to short break without advancing long-break cycle)`}
                    onClick={() => { clearUndo(); completeEarly() }}
                  >
                    Finish early ({formatDurationCompact(activeElapsed)})
                  </button>
                </div>
              )}
              {undoDiscard && session === undoDiscard.expected && (
                <p className="transition-note undo-note" role="status">
                  <span>{undoDiscard.label}</span>
                  {' · '}
                  <button type="button" className="undo-btn" onClick={restoreDiscarded}>Undo</button>
                </p>
              )}
              {notice && <p className="transition-note">{notice}</p>}
              {sessionError && <p className="transition-note storage-error" role="alert">{sessionError}</p>}
              {historyError && <p className="transition-note storage-error" role="alert">{historyError}</p>}
            </section>
            <footer className="dock">
              {showSpotify && <SpotifyRow />}
              {showRank && <WizardStatus covered={chronicle || settings} profile={profile} onOpen={() => { chronicleOrigin.current = 'wizard'; setChronicle(true) }} />}
            </footer>
          </div>
        </>}
      </main>
      {pinned && ReactDOM.createPortal(<main className="mini-stage">
        <div className="sr-only" role="status" aria-atomic="true">{announcement}</div>{tile}
      </main>, pinned.document.body)}
      {settings && <Settings key={settingsKey} saved={preferences} hidden={chronicle} onClose={() => setSettings(false)}
        onOpenChronicle={() => {
          chronicleOrigin.current = 'settings'
          setChronicle(true)
        }}
        onSave={value => {
          if (value.bell && !preferences.bell) prepareBell()
          update(s => configure(s, value))
          setSettings(false)
        }} />}
      {chronicle && <Chronicle backups={backups} entries={entries} corruptRaw={corruptRaw} unavailable={unavailable} preferences={preferences}
        onRestorePreferences={restored => {
          update(s => configure(s, restored))
          setSettingsKey(k => k + 1)
        }}
        onClose={() => setChronicle(false)} />}
    </>
  )
}

ReactDOM.render(<App />, document.getElementById('root'))
