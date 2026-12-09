import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { spotifyAvailable } from './SpotifyRow'
import { defaults, labels, modes, type Preferences } from './timer'

type Props = {
  saved: Preferences
  onClose: () => void
  onSave: (value: Preferences) => void
  onOpenChronicle: () => void
}

export function Settings({ saved, onClose, onSave, onOpenChronicle }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(saved)
  const [durations, setDurations] = useState(() => modes.map(mode => String(saved[mode])))
  function restore() {
    setDraft({ ...defaults })
    setDurations(modes.map(mode => String(defaults[mode])))
  }
  function setDuration(index: number, value: string) {
    setDurations(prev => prev.map((old, i) => index === i ? value : old))
  }
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    const dialog = ref.current!
    dialog.addEventListener('cancel', onClose)
    return () => dialog.removeEventListener('cancel', onClose)
  }, [onClose])
  return (
    <dialog ref={ref} aria-labelledby="settings-heading">
      <form onSubmit={event => {
        event.preventDefault()
        onSave({ ...draft, focus: Number(durations[0]), short: Number(durations[1]), long: Number(durations[2]) })
      }}>
        <header className="settings-header">
          <div className="settings-title">
            <h2 id="settings-heading">Timer settings</h2>
            <span className="settings-version" aria-label={'Version ' + __APP_VERSION__}>v{__APP_VERSION__}</span>
          </div>
          <button className="close" type="button" onClick={onClose} aria-label="Close settings">×</button>
        </header>
        <div className="durations">
          {modes.map((mode, i) => (
            <div className="duration" key={mode}>
              <label htmlFor={mode + '-minutes'}>{labels[mode]}</label>
              <div className="stepper">
                <button type="button" aria-label={'Decrease ' + labels[mode].toLowerCase() + ' duration'} disabled={Number(durations[i]) <= 1}
                  onClick={() => setDuration(i, String(Math.max(1, Number(durations[i]) - 1)))}>−</button>
                <span className="quantity">
                  <input id={mode + '-minutes'} aria-label={labels[mode] + ' minutes'} type="number" min="1" max="180" step="1" inputMode="numeric" required
                    style={{ width: Math.max(1, durations[i].length) + 'ch' }}
                    value={durations[i]} onChange={e => setDuration(i, e.target.value)} />
                  <span aria-hidden="true">min</span>
                </span>
                <button type="button" aria-label={'Increase ' + labels[mode].toLowerCase() + ' duration'} disabled={Number(durations[i]) >= 180}
                  onClick={() => setDuration(i, String(Math.min(180, Number(durations[i]) + 1)))}>+</button>
              </div>
            </div>
          ))}
        </div>
        <label className="setting-row">Long break after
          <select value={draft.interval} onChange={e => setDraft({ ...draft, interval: Number(e.target.value) })}>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1} focus {i === 0 ? 'session' : 'sessions'}</option>)}
          </select>
        </label>
        {(['autoBreak', 'autoFocus'] as const).map(key => (
          <label className="setting-row" key={key}>
            {key === 'autoBreak' ? 'Auto-start breaks' : 'Auto-start focus sessions'}
            <input type="checkbox" role="switch" checked={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.checked })} />
          </label>
        ))}
        <label className="setting-row">Session bell
          <input type="checkbox" role="switch" checked={draft.bell} onChange={e => setDraft({ ...draft, bell: e.target.checked })} />
        </label>
        <label className="setting-row">Show wizard rank
          <input type="checkbox" role="switch" checked={draft.rank} onChange={e => setDraft({ ...draft, rank: e.target.checked })} />
        </label>
        <div className="setting-row">
          <span>Chronicle &amp; backup</span>
          <button type="button" className="restore" onClick={onOpenChronicle}>Open Chronicle</button>
        </div>
        {spotifyAvailable && <label className="setting-row">Show Spotify
          <input type="checkbox" role="switch" checked={draft.spotify} onChange={e => setDraft({ ...draft, spotify: e.target.checked })} />
        </label>}
        <label className="setting-row">Theme
          <select value={draft.theme} onChange={e => setDraft({ ...draft, theme: e.target.value as Preferences['theme'] })}>
            <option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option>
          </select>
        </label>
        <label className="setting-row">Artwork
          <select value={draft.artwork} onChange={e => setDraft({ ...draft, artwork: e.target.value as Preferences['artwork'] })}>
            <option value="orb">Seeing stone</option><option value="staff">Wizard staff</option>
          </select>
        </label>
        <footer className="settings-footer">
          <button type="button" className="restore" onClick={restore}>Restore defaults</button>
          <button className="save" type="submit">Save changes</button>
        </footer>
      </form>
    </dialog>
  )
}
