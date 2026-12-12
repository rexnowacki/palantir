import { useEffect, useState } from 'react'
import { backupEntries, exportHistoryJson, type SessionEntry } from './history'
import type { Preferences } from './timer'

const retentionKey = 'palantir.backups.keep'
export const limits = [0, 3, 7, 14, 30]
const store = 'snapshots'
type Snapshot = { id: number; time: number; count: number }

function retention() {
  try {
    const n = Number(localStorage.getItem(retentionKey))
    return limits.includes(n) ? n : 0
  } catch { return 0 }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('palantir.backups', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath: 'id', autoIncrement: true })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// A failed write rolls back pruning as well. Compare content without the export timestamp.
async function snapshots(keep: number, text?: string, clear = false): Promise<Snapshot[]> {
  const db = await openDatabase()
  try {
    return await new Promise<Snapshot[]>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      const table = tx.objectStore(store)
      const rows: Snapshot[] = []
      tx.oncomplete = () => resolve(rows)
      tx.onabort = () => reject(tx.error)
      if (clear) { table.clear(); return }
      const latest = table.openCursor(null, 'prev')
      latest.onsuccess = () => {
        const previous: { text: string } | undefined = latest.result?.value
        if (keep && text) {
          const data = JSON.parse(text)
          let prior
          try { prior = previous && JSON.parse(previous.text) } catch { /* Keep damaged copies for inspection. */ }
          if (!prior || JSON.stringify([data.entries, data.preferences]) !== JSON.stringify([prior.entries, prior.preferences])) {
            table.add({ time: Date.now(), count: data.entries.length, text })
          }
        }
        const request = table.openCursor(null, 'prev')
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return
          if (keep && rows.length >= keep) cursor.delete()
          else {
            const { id, time, count } = cursor.value
            rows.push({ id, time, count })
          }
          cursor.continue()
        }
      }
    })
  } finally { db.close() }
}

export function useBackups(entries: SessionEntry[], preferences: Preferences, mini: boolean, visible: boolean) {
  const [keep, setKeep] = useState(retention)
  const [rows, setRows] = useState<Snapshot[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === retentionKey) setKeep(retention()) }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  useEffect(() => {
    if (mini || (!keep && !visible)) return
    let stale = false
    const saved = keep ? backupEntries() : null
    const text = saved && saved.length ? exportHistoryJson(saved, preferences) : undefined
    snapshots(keep, text).then(result => {
      if (stale) return
      setRows(result)
      setError(keep && !saved ? 'Backups paused while the Chronicle is unreadable.' : '')
    }).catch(() => {
      if (!stale) setError('Local snapshots unavailable. Export a JSON backup to a file.')
    })
    return () => { stale = true }
  }, [keep, entries, preferences, mini, visible])

  async function read(id: number): Promise<string | null> {
    try {
      const db = await openDatabase()
      try {
        return await new Promise<string>((resolve, reject) => {
          const request = db.transaction(store).objectStore(store).get(id)
          request.onsuccess = () => request.result ? resolve(request.result.text) : reject()
          request.onerror = () => reject(request.error)
        })
      } finally { db.close() }
    } catch {
      setError('This snapshot is no longer available. Reopen the Chronicle to refresh the list.')
      return null
    }
  }
  function change(n: number) {
    try {
      localStorage.setItem(retentionKey, String(n))
      setKeep(n)
    } catch { setError('Could not save the backup setting.') }
  }
  async function clear() {
    try { setRows(await snapshots(0, undefined, true)) }
    catch { setError('Could not clear local snapshots.') }
  }
  return { keep, rows, error, change, clear, read }
}
