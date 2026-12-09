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
import { useHistory } from './useHistory'
import { useSession } from './useSession'
import { configure, formatTime, labels, modes, selectMode, toggle, transitionMessage } from './timer'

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
  const { session, now, left, historyError, update } = useSession(pinned)
  const { entries, profile } = useHistory(localDayKey(now))
  const [settings, setSettings] = useState(false)
  const [chronicle, setChronicle] = useState(false)
  const [mini, setMini] = useState(() => new URLSearchParams(location.search).get('view') === 'mini')
  const popup = useRef<Window | null>(null)
  const { mode, preferences, clock, completed } = session
  const showSpotify = spotifyAvailable && preferences.spotify
  const showRank = preferences.rank
  const running = clock.status === 'running'
  const time = formatTime(left)
  const message = transitionMessage(session)
  const notice = session.transition && (clock.status === 'ready' || now < session.transition.at + 8000) ? message : ''
  const focusReturn = useRef(false)
  const wasSettingsOpen = useRef(false)
  const wasChronicleOpen = useRef(false)
  const chronicleOrigin = useRef<'wizard' | 'settings'>('wizard')
  const view = useRef<HTMLElement>(null)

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
    if (wasChronicleOpen.current && !chronicle) {
      const target = chronicleOrigin.current === 'wizard'
        ? view.current?.querySelector<HTMLButtonElement>('.wizard-bar')
          ?? view.current?.querySelector<HTMLButtonElement>('.settings-opener button')
        : view.current?.querySelector<HTMLButtonElement>('.settings-opener button')
      target?.focus()
    }
    wasChronicleOpen.current = chronicle
  }, [chronicle])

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
  const playLabel = (running ? 'Pause ' : clock.status === 'paused' ? 'Resume ' : 'Start ') + labels[mode].toLowerCase()
  const play = <IconButton icon={running ? 'pause' : 'play'} label={playLabel}
    text={clock.status === 'ready' && mode !== 'focus' ? playLabel : undefined}
    onClick={() => update((s, now) => s.mode === mode && s.clock.status === clock.status ? toggle(s, now) : s)} />
  const countdown = <div role="timer" aria-label={labels[mode] + ' time remaining'} aria-live="off" className="countdown">{time}</div>

  const announcement = message || labels[mode] + ' ' +
    (clock.status === 'running' ? 'in progress' : clock.status === 'paused' ? 'paused' : 'ready to start') + '.'
  const tile = <section className="mini" aria-label="Mini-player">
    {typeof pictureInPicture?.requestWindow === 'function' && window.top === window &&
      <button className="mini-pin" type="button" aria-pressed={Boolean(pinned)} disabled={pinning}
        onClick={togglePin}>Keep on top</button>}
    <div className="switch-view mini-return">
      <IconButton icon="mini-player" label="Return to full timer" onClick={returnToTimer} />
    </div>
    <img className="mini-orb" src="./media/orb.webp" alt="" />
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
        {mini ? tile : <>
          <img className={'artwork ' + preferences.artwork} src={'./media/' + preferences.artwork + '.webp'} alt="" />
          <div className={'timer-view' + (settings || chronicle ? ' covered' : '')}>
            <header className="masthead">
              <h1>palantir</h1>
              <div className="settings-opener">
                <IconButton icon="settings" label="Open settings" text="Settings" onClick={() => setSettings(true)} />
              </div>
              <p className="quote">All we have to decide is what to do with the time that is given us.</p>
            </header>
            <section className="workspace" aria-label="Study timer">
              <input className="focus-prompt" aria-label="What do you want to focus on?" placeholder="What do you want to focus on?"
                value={session.task} onChange={e => { const task = e.target.value; update(s => ({ ...s, task })) }}
                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
              <div className="mode-grid">
                <div className="modes" role="group" aria-label="Timer mode">
                  {modes.map(m => <button type="button" key={m} aria-pressed={mode === m}
                    onClick={() => { if (m !== mode) update(s => selectMode(s, m)) }}>{labels[m]}</button>)}
                </div>
                <SessionProgress completed={completed} total={preferences.interval} focus={mode === 'focus'} />
              </div>
              {countdown}
              <div className="playback">
                {play}
                <IconButton icon="reset" label="Reset timer" onClick={() => update(s => selectMode(s, s.mode))} />
                <span className="switch-view"><IconButton icon="mini-player" label="Open mini-player" onClick={openMini} /></span>
              </div>
              {notice && <p className="transition-note">{notice}</p>}
              {historyError && <p className="transition-note storage-error" role="alert">{historyError}</p>}
            </section>
            <footer className="dock">
              {showSpotify && <SpotifyRow />}
              {showRank && <WizardStatus profile={profile} onOpen={() => { chronicleOrigin.current = 'wizard'; setChronicle(true) }} />}
            </footer>
          </div>
        </>}
      </main>
      {pinned && ReactDOM.createPortal(<main className="mini-stage">
        <div className="sr-only" role="status" aria-atomic="true">{announcement}</div>{tile}
      </main>, pinned.document.body)}
      {settings && <Settings saved={preferences} onClose={() => setSettings(false)}
        onOpenChronicle={() => {
          chronicleOrigin.current = 'settings'
          setSettings(false)
          setChronicle(true)
        }}
        onSave={value => {
          if (value.bell && !preferences.bell) prepareBell()
          update(s => configure(s, value))
          setSettings(false)
        }} />}
      {chronicle && <Chronicle entries={entries} onClose={() => setChronicle(false)} />}
    </>
  )
}

ReactDOM.render(<App />, document.getElementById('root'))
