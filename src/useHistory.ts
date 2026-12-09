import { useEffect, useMemo, useState } from 'react'
import { readHistory, subscribeHistory, type SessionEntry } from './history'
import { buildWizardProfile, type WizardProfile } from './lore'

export function useHistory(dayKey?: string): { entries: SessionEntry[]; profile: WizardProfile } {
  const [entries, setEntries] = useState<SessionEntry[]>(readHistory)

  useEffect(() => {
    const refresh = () => setEntries(readHistory())
    const unsubscribe = subscribeHistory(refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      unsubscribe()
      window.removeEventListener('pageshow', refresh)
    }
  }, [])

  const profile = useMemo(() => buildWizardProfile(entries, Date.now()), [entries, dayKey])
  return { entries, profile }
}
