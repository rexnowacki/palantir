import { useEffect, useMemo, useState } from 'react'
import { inspectStoredHistory, subscribeHistory, type SessionEntry } from './history'
import { buildWizardProfile, type WizardProfile } from './lore'

function snapshotHistory() {
  const state = inspectStoredHistory()
  return {
    entries: state.status === 'ok' ? state.entries : [],
    unavailable: state.status === 'unavailable',
    corruptRaw: state.status === 'corrupt' ? state.raw : null,
  }
}

export function useHistory(dayKey?: string): { entries: SessionEntry[]; corruptRaw: string | null; unavailable: boolean; profile: WizardProfile } {
  const [state, setState] = useState(snapshotHistory)

  useEffect(() => {
    const refresh = () => setState(snapshotHistory())
    const unsubscribe = subscribeHistory(refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      unsubscribe()
      window.removeEventListener('pageshow', refresh)
    }
  }, [])

  const profile = useMemo(() => buildWizardProfile(state.entries, Date.now()), [state.entries, dayKey])
  return { ...state, profile }
}
