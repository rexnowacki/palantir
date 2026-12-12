import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MacSettings } from './MacSettings'
import { previewBell, requestNotificationPermission } from './bell'
import { spotifyAvailable } from './SpotifyRow'
import { defaults, labels, modes, normalizeTag, standardPresets, validPreset, type Preferences } from './timer'

type Props = {
  saved: Preferences
  hidden?: boolean
  onClose: () => void
  onSave: (value: Preferences) => void
  onOpenChronicle: () => void
}

export function Settings({ saved, hidden = false, onClose, onSave, onOpenChronicle }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const chronicleBtnRef = useRef<HTMLButtonElement>(null)
  const wasHidden = useRef(false)
  const [draft, setDraft] = useState(saved)
  const [durations, setDurations] = useState(() => modes.map(mode => String(saved[mode])))
  const [newTag, setNewTag] = useState('')
  const [notifyNote, setNotifyNote] = useState('')

  const [presetName, setPresetName] = useState('')
  const presets = [...standardPresets, ...draft.presets]
  const preset = { name: presetName.trim(), focus: Number(durations[0]), short: Number(durations[1]),
    long: Number(durations[2]), interval: draft.interval }
  const matching = presets.find(p => p.name.toLowerCase() === preset.name.toLowerCase())
  const editable = matching && draft.presets.includes(matching)
  const canSavePreset = validPreset(preset) && (matching ? editable : draft.presets.length < 16)
  function savePreset() {
    if (!canSavePreset) return
    const next = matching ? draft.presets.map(p => p === matching ? preset : p) : [...draft.presets, preset]
    setDraft({ ...draft, presets: next })
    setPresetName(preset.name)
  }

  function restore() {
    setPresetName('')
    setDraft({ ...defaults, presets: draft.presets, tags: [...defaults.tags] })
    setDurations(modes.map(mode => String(defaults[mode])))
    setNewTag('')
    setNotifyNote('')
  }
  function addTag() {
    const clean = normalizeTag(newTag)
    if (!clean) return
    if (draft.tags.length >= 16 || draft.tags.some(t => t.toLowerCase() === clean.toLowerCase())) {
      setNewTag('')
      return
    }
    setDraft(prev => ({ ...prev, tags: [...prev.tags, clean] }))
    setNewTag('')
  }
  function removeTag(tag: string) {
    setDraft(prev => ({ ...prev, tags: prev.tags.filter(t => t !== tag) }))
  }
  function setDuration(index: number, value: string) {
    setDurations(prev => prev.map((old, i) => index === i ? value : old))
  }

  async function handleNotificationToggle(enabled: boolean) {
    setDraft(prev => ({ ...prev, notifications: enabled }))
    if (!enabled) {
      setNotifyNote('')
      return
    }
    const status = await requestNotificationPermission()
    if (status === 'denied') {
      setNotifyNote('Notifications are blocked in System Settings.')
    } else if (status === 'unavailable') {
      setNotifyNote('System notifications are unavailable in this context.')
    } else {
      setNotifyNote('')
    }
  }

  useLayoutEffect(() => {
    const dialog = ref.current!
    if (hidden) {
      if (dialog.open) dialog.close()
    } else {
      if (!dialog.open) dialog.showModal()
      if (wasHidden.current) {
        chronicleBtnRef.current?.focus()
      }
    }
    wasHidden.current = hidden
  }, [hidden])

  useEffect(() => {
    const dialog = ref.current!
    return () => { if (dialog.open) dialog.close() }
  }, [])

  useEffect(() => {
    const dialog = ref.current!
    const handleCancel = (e: Event) => {
      e.preventDefault()
      onClose()
    }
    dialog.addEventListener('cancel', handleCancel)
    return () => dialog.removeEventListener('cancel', handleCancel)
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
        <label className="setting-row">Timer preset
          <select value="" onChange={e => {
            const selected = presets.find(p => p.name === e.target.value)
            if (!selected) return
            setDraft({ ...draft, interval: selected.interval })
            setDurations(modes.map(m => String(selected[m])))
            setPresetName(draft.presets.includes(selected) ? selected.name : '')
          }}>
            <option value="" disabled>Load preset…</option>
            {presets.map(p => <option key={p.name} value={p.name}>{p.name} · {p.focus}/{p.short}/{p.long} × {p.interval}</option>)}
          </select>
        </label>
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
        <div className="setting-tags">
          <div className="tag-editor-add">
            <input type="text" placeholder="Name this preset" aria-label="Preset name" maxLength={32} value={presetName}
              onChange={e => setPresetName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); savePreset() } }} />
            <button type="button" className="tag-add-btn" disabled={!canSavePreset}
              onClick={savePreset}>{editable ? 'Update' : 'Add'}</button>
            {editable && <button className="restore" type="button" onClick={() => {
              setDraft({ ...draft, presets: draft.presets.filter(p => p !== matching) })
              setPresetName('')
            }}>Delete</button>}
          </div>
          <span className="setting-tags-hint">{matching && !editable ? 'Choose a different name for a custom preset.' :
            'Save changes to keep presets. Active timers keep their current duration.'}</span>
        </div>
        {(['autoBreak', 'autoFocus'] as const).map(key => (
          <label className="setting-row" key={key}>
            {key === 'autoBreak' ? 'Auto-start breaks' : 'Auto-start focus sessions'}
            <input type="checkbox" role="switch" checked={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.checked })} />
          </label>
        ))}
        <div className="setting-row">
          <label htmlFor="setting-bell" className="setting-label">Play bell</label>
          <span className="setting-controls">
            <button type="button" className="preview-btn" onClick={() => { void previewBell() }}>Preview</button>
            <input id="setting-bell" type="checkbox" role="switch" checked={draft.bell} onChange={e => setDraft({ ...draft, bell: e.target.checked })} />
          </span>
        </div>
        <div className="setting-row-group">
          <label className="setting-row">Show notification
            <input type="checkbox" role="switch" checked={draft.notifications} onChange={e => { void handleNotificationToggle(e.target.checked) }} />
          </label>
          {notifyNote && <p className="setting-note" role="status">{notifyNote}</p>}
        </div>
        <label className="setting-row">Show wizard rank
          <input type="checkbox" role="switch" checked={draft.rank} onChange={e => setDraft({ ...draft, rank: e.target.checked })} />
        </label>
        <div className="setting-row">
          <span>Chronicle &amp; backup</span>
          <button ref={chronicleBtnRef} type="button" className="restore" onClick={onOpenChronicle}>Open Chronicle</button>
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
        <label className="setting-row">Orb progress ring
          <input type="checkbox" role="switch" checked={draft.ring} onChange={e => setDraft({ ...draft, ring: e.target.checked })} />
        </label>
        {(['dailyGoal', 'weeklyGoal'] as const).map(key => (
          <label className="setting-row" key={key}>
            {key === 'dailyGoal' ? 'Daily' : 'Weekly'} focus goal
            <span className="setting-controls">
              <input type="number" className="goal-input" min={0} max={key === 'dailyGoal' ? 1440 : 10080}
                step={1} placeholder="Off" value={draft[key] || ''}
                onChange={e => setDraft({ ...draft, [key]: Number(e.target.value) })} /> min
            </span>
          </label>
        ))}
        <p className="setting-note">Clear either goal to turn it off. Track progress in the Chronicle.</p>
        <MacSettings />
        <div className="setting-tags">
          <div className="setting-tags-head">
            <label htmlFor="new-tag-input">Task tags</label>
            <span className="setting-tags-hint">{draft.tags.length}/16</span>
          </div>
          {draft.tags.length > 0 && (
            <div className="tag-editor-list">
              {draft.tags.map(tag => (
                <span key={tag} className="tag-chip">
                  <span>{tag}</span>
                  <button type="button" aria-label={'Remove tag ' + tag} onClick={() => removeTag(tag)}>×</button>
                </span>
              ))}
            </div>
          )}
          <div className="tag-editor-add">
            <input
              id="new-tag-input"
              type="text"
              maxLength={28}
              placeholder="Add custom tag…"
              value={newTag}
              disabled={draft.tags.length >= 16}
              onChange={e => setNewTag(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addTag()
                }
              }}
            />
            <button type="button" className="tag-add-btn" onClick={addTag} disabled={!normalizeTag(newTag) || draft.tags.length >= 16}>
              Add
            </button>
          </div>
        </div>
        <footer className="settings-footer">
          <button type="button" className="restore" onClick={restore}>Restore defaults</button>
          <button className="save" type="submit">Save changes</button>
        </footer>
      </form>
    </dialog>
  )
}
