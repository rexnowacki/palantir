import React, { useEffect, useState } from 'react'

const actions = { toggle: 'Start or pause', reset: 'Reset timer', mini: 'Toggle mini-player', show: 'Show timer' }
type Shortcut = keyof typeof actions
type MacState = Record<Shortcut, number> & { login: boolean; menuOnly: boolean; approval: boolean; error: string }
type Bridge = { postMessage(message: { key: string; value: number | boolean }): Promise<MacState> }
const bridge = (window as Window & {
  webkit?: { messageHandlers?: { palantirMac?: Bridge } }
}).webkit?.messageHandlers?.palantirMac

export function MacSettings() {
  const [state, setState] = useState<MacState>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function apply(key: string, value: number | boolean) {
    if (!bridge) return
    setBusy(true)
    try {
      const next = await bridge.postMessage({ key, value })
      setState(next)
      setError(next.error)
    } catch {
      setError('Could not update macOS settings. Reopen Settings to try again.')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void apply('read', false) }, [])
  if (!bridge) return null

  return <details className="mac-settings">
    <summary>Mac &amp; global shortcuts</summary>
    <p className="setting-tags-hint">Changes here apply immediately on this Mac and stay out of backups.</p>
    {state && <>
      <label className="setting-row">Launch at login
        <input type="checkbox" role="switch" checked={state.login} disabled={busy}
          onChange={e => void apply('login', e.target.checked)} />
      </label>
      {state.approval && <p className="setting-note">Allow palantir in System Settings → General → Login Items.</p>}
      <label className="setting-row">Menu bar only
        <input type="checkbox" role="switch" checked={state.menuOnly} disabled={busy}
          onChange={e => void apply('menuOnly', e.target.checked)} />
      </label>
      <p className="setting-tags-hint">Menu bar only hides the Dock icon and starts with the window closed. Global shortcuts work in other apps.</p>
      {(Object.keys(actions) as Shortcut[]).map(key => <label key={key} className="setting-row">{actions[key]}
        <select value={state[key]} disabled={busy} onChange={e => void apply(key, Number(e.target.value))}>
          <option value={0}>Off</option>
          {Array.from({ length: 9 }, (_, i) => <option key={i} value={i + 1}>⌥⇧⌘{i + 1}</option>)}
        </select>
      </label>)}
      <button type="button" className="restore" disabled={busy} onClick={() => void apply('disable', true)}>Disable all shortcuts</button>
    </>}
    {error && <p role="alert" className="setting-note">{error}</p>}
  </details>
}
