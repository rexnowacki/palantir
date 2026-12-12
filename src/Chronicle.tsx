import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  buildBarBuckets,
  buildHeatmap,
  buildHourlyRhythm,
  buildTagBreakdown,
  formatDayDate,
  formatEntryTimestamp,
  type BarBucket,
  type ChartRange,
  type HeatmapCell,
  type HourBucket,
} from './analytics'
import {
  backupEntries,
  dayKeyFromDate,
  deleteHistoryEntry,
  exportHistoryJson,
  localDayKey,
  mergeImportedHistory,
  previewImport,
  restoreHistoryEntry,
  updateHistoryEntry,
  type SessionEntry,
} from './history'
import {
  buildWizardProfile,
  formatDurationCompact,
  formatHoursShort,
  WIZARD_ORDERS,
} from './lore'
import { labels, type Preferences } from './timer'
import { activeOn, filterSessions, sessionsCsv } from './review'
import { limits, type useBackups } from './backups'
import { WeeklyReview } from './WeeklyReview'
import { OrderSigil } from './WizardStatus'

type ExportResult = { status: 'saved' | 'cancelled' | 'error'; message?: string }
type ExportBridge = { postMessage(payload: { filename: string; content: string }): Promise<ExportResult> }

function getExportBridge(): ExportBridge | undefined {
  return (window as Window & {
    webkit?: { messageHandlers?: { palantirExport?: ExportBridge } }
  }).webkit?.messageHandlers?.palantirExport
}

type Props = {
  backups: ReturnType<typeof useBackups>
  entries: SessionEntry[]
  unavailable: boolean
  corruptRaw?: string | null
  preferences: Preferences
  onRestorePreferences: (prefs: Preferences) => void
  onClose: () => void
}

const RANGES: { id: ChartRange; label: string }[] = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '1y', label: '1Y' },
  { id: 'all', label: 'All' },
]

function formatHourRange(h: number) {
  const fmt = (hr: number) => {
    const mod = hr % 24
    const suffix = mod >= 12 ? 'pm' : 'am'
    return `${mod % 12 || 12}${suffix}`
  }
  return `${fmt(h)}–${fmt(h + 1)}`
}

function niceAxisMax(maxMs: number): number {
  const maxMin = maxMs / 60_000
  if (maxMin <= 30) return 30 * 60_000
  if (maxMin <= 60) return 60 * 60_000
  const maxHours = maxMin / 60
  const steps = [2, 3, 4, 6, 8, 10, 12, 16, 20, 24, 30, 40, 50, 60, 80, 100, 150, 200, 300, 500]
  for (const s of steps) {
    if (maxHours <= s) return s * 3_600_000
  }
  return Math.ceil(maxHours / 100) * 100 * 3_600_000
}

function msUntilNextMidnight(now: number): number {
  const d = new Date(now)
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 50).getTime()
  return Math.max(1000, next - now)
}

export function Chronicle({ backups, entries: allEntries, corruptRaw = null, unavailable, preferences, onRestorePreferences, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const heatmapScrollRef = useRef<HTMLDivElement>(null)
  const heatmapRefs = useRef<Map<string, SVGRectElement>>(new Map())
  const barRefs = useRef<Array<SVGGElement | null>>([])
  const hourRefs = useRef<Array<SVGGElement | null>>([])

  const [now, setNow] = useState(Date.now)
  const [range, setRange] = useState<ChartRange>('30d')
  const [selectedDay, setSelectedDay] = useState<HeatmapCell | null>(null)
  const [selectedBar, setSelectedBar] = useState<BarBucket | null>(null)
  const [selectedHour, setSelectedHour] = useState<HourBucket | null>(null)
  const [focusedDayKey, setFocusedDayKey] = useState<string>('')
  const [focusedBarIdx, setFocusedBarIdx] = useState(0)
  const [focusedHourIdx, setFocusedHourIdx] = useState(9)

  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [project, setProject] = useState<string | null>(null)
  const [ledgerDay, setLedgerDay] = useState('')
  const ledgerRef = useRef<HTMLElement>(null)
  const [editProject, setEditProject] = useState('')
  const entries = useMemo(() => filterSessions(allEntries, selectedTag, project), [allEntries, selectedTag, project])
  const [searchQuery, setSearchQuery] = useState('')
  const [showAllLog, setShowAllLog] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTask, setEditTask] = useState('')
  const [editTag, setEditTag] = useState('')
  const [deletedUndo, setDeletedUndo] = useState<SessionEntry | null>(null)
  const [ledgerMessage, setLedgerMessage] = useState('')

  const [confirmClear, setConfirmClear] = useState(false)
  const previewRef = useRef<HTMLDivElement>(null)
  const [recovery, setRecovery] = useState<{ name: string; text: string; original?: string } | null>(null)
  const preview = useMemo(() => recovery && previewImport(recovery.text, recovery.original), [recovery, allEntries, corruptRaw])
  useLayoutEffect(() => {
    if (recovery) {
      previewRef.current?.focus()
      previewRef.current?.scrollIntoView({ block: 'center' })
    }
  }, [recovery])
  const [exporting, setExporting] = useState(false)
  const [ioMessage, setIoMessage] = useState('')
  const [ioError, setIoError] = useState(false)

  // Refresh "Today" automatically when local midnight passes or the window becomes visible.
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), msUntilNextMidnight(now))
    return () => window.clearTimeout(timer)
  }, [now])

  useEffect(() => {
    setNow(Date.now())
  }, [entries])

  useEffect(() => {
    const refreshNow = () => { if (!document.hidden) setNow(Date.now()) }
    document.addEventListener('visibilitychange', refreshNow)
    window.addEventListener('pageshow', refreshNow)
    return () => {
      document.removeEventListener('visibilitychange', refreshNow)
      window.removeEventListener('pageshow', refreshNow)
    }
  }, [])

  useEffect(() => {
    setSelectedDay(null)
    setSelectedBar(null)
    setSelectedHour(null)
    setShowAllLog(false)
  }, [entries])

  function openDay(cell: HeatmapCell) {
    setFocusedDayKey(cell.key)
    setLedgerDay(cell.key)
    setSearchQuery('')
    setShowAllLog(false)
    requestAnimationFrame(() => {
      ledgerRef.current?.focus()
      ledgerRef.current?.scrollIntoView({ block: 'start' })
    })
  }

  const profile = useMemo(() => buildWizardProfile(entries, now), [entries, now])
  const heatmap = useMemo(() => buildHeatmap(entries, now), [entries, now])
  const bars = useMemo(() => buildBarBuckets(entries, range, now), [entries, range, now])
  const hours = useMemo(() => buildHourlyRhythm(entries), [entries])
  const tagBreakdown = useMemo(() => buildTagBreakdown(entries), [entries])

  const flatHeatmapCells = useMemo(() => {
    const cells: Array<{ cell: HeatmapCell; w: number; d: number }> = []
    heatmap.weeks.forEach((week, w) => {
      week.forEach((cell, d) => {
        if (!cell.future) cells.push({ cell, w, d })
      })
    })
    return cells
  }, [heatmap])

  const activeHeatmapKey = useMemo(() => {
    if (focusedDayKey && flatHeatmapCells.some(item => item.cell.key === focusedDayKey)) return focusedDayKey
    return flatHeatmapCells.length > 0 ? flatHeatmapCells[flatHeatmapCells.length - 1].cell.key : ''
  }, [focusedDayKey, flatHeatmapCells])

  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    dialog.showModal()
    if (heatmapScrollRef.current) {
      heatmapScrollRef.current.scrollLeft = heatmapScrollRef.current.scrollWidth
    }
    return () => { if (dialog.open) dialog.close() }
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current!
    const handleCancel = (e: Event) => {
      e.preventDefault()
      if (editingId) {
        setEditingId(null)
        return
      }
      onClose()
    }
    dialog.addEventListener('cancel', handleCancel)
    return () => dialog.removeEventListener('cancel', handleCancel)
  }, [onClose, editingId])

  useEffect(() => {
    setSelectedBar(null)
    setFocusedBarIdx(Math.max(0, bars.length - 1))
  }, [range, bars.length])

  async function saveTextFile(filename: string, content: string, savedMessage: string, browserMessage: string) {
    if (exporting) return
    const bridge = getExportBridge()
    if (bridge) {
      setExporting(true)
      setIoError(false)
      setIoMessage('')
      try {
        const result = await bridge.postMessage({ filename, content })
        if (result?.status === 'saved') {
          setIoMessage(savedMessage)
        } else if (result?.status === 'cancelled') {
          setIoMessage('Export cancelled.')
        } else {
          setIoError(true)
          setIoMessage(result?.message || 'Could not export backup.')
        }
      } catch {
        setIoError(true)
        setIoMessage('Could not export backup.')
      } finally {
        setExporting(false)
      }
      return
    }
    const blob = new Blob([content], { type: filename.endsWith('.csv') ? 'text/csv;charset=utf-8' : 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setIoError(false)
    setIoMessage(browserMessage)
  }

  async function handleExport() {
    const saved = backupEntries()
    if (!saved) {
      setIoError(true)
      setIoMessage('Cannot make a full backup. Check access to the Chronicle and pending sessions.')
      return
    }
    const json = exportHistoryJson(saved, preferences)
    const filename = `palantir-backup-${dayKeyFromDate(new Date())}.json`
    const count = `${saved.length} ${saved.length === 1 ? 'session' : 'sessions'}`
    await saveTextFile(
      filename,
      json,
      `Exported full backup (${count} + settings).`,
      `Backup download started (${count} + settings).`,
    )
  }

  async function handleRecoverRaw() {
    if (!corruptRaw) return
    const filename = `palantir-chronicle-raw-${dayKeyFromDate(new Date())}.json`
    await saveTextFile(filename, corruptRaw, 'Exported raw unreadable chronicle data.', 'Raw chronicle download started.')
  }

  function handleImportFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : ''
      setRecovery({ name: file.name, text, original: corruptRaw ?? undefined })
      setIoMessage('')
    }
    reader.onerror = () => {
      setIoError(true)
      setIoMessage('Could not read that chronicle file.')
    }
    reader.readAsText(file)
  }

  function applyImport(text: string, original?: string) {
    const result = mergeImportedHistory(text, original)
    if (!result.ok) {
      setIoError(true)
      if (result.reason === 'storage') {
        setIoMessage('Could not save imported sessions to local storage.')
      } else if (result.reason === 'changed') {
        setIoMessage('Chronicle changed while choosing a backup. Choose the file again.')
      } else if (result.reason === 'corrupt') {
        setIoMessage('Saved Chronicle is unreadable and was preserved untouched. Recover it before importing.')
      } else if (result.rejected && result.rejected > 0) {
        setIoMessage(`Could not import file (${result.rejected} invalid ${result.rejected === 1 ? 'entry' : 'entries'} rejected). Check timestamps and active durations.`)
      } else {
        setIoMessage(original !== undefined ? 'Choose a valid Palantir v1 or v2 backup.' : 'Could not read that chronicle file.')
      }
      return
    }
    if (result.preferences) {
      onRestorePreferences(result.preferences)
    }
    const details: string[] = []
    if (result.duplicates > 0) details.push(`${result.duplicates} ${result.duplicates === 1 ? 'duplicate' : 'duplicates'}`)
    if (result.rejected > 0) details.push(`${result.rejected} rejected`)
    if (result.preferencesRejected) details.push('invalid settings skipped')
    const prefsNote = result.preferences ? ' and restored settings' : ''
    if (original !== undefined) {
      setIoError(false)
      setIoMessage(`Recovered ${result.total} sessions${prefsNote}. A local copy of the unreadable data was saved.`)
    } else if (result.added > 0) {
      details.push(`${result.total} total`)
      setIoError(false)
      setIoMessage(`Inscribed ${result.added} new ${result.added === 1 ? 'session' : 'sessions'}${prefsNote} (${details.join(', ')}).`)
    } else if (result.preferences) {
      setIoError(false)
      setIoMessage(details.length > 0
        ? `Restored settings (${details.join(', ')}).`
        : 'Restored settings from backup (all sessions already recorded).')
    } else if (result.rejected > 0) {
      setIoError(true)
      setIoMessage(`No new sessions added (${details.join(', ')}).`)
    } else {
      setIoError(false)
      setIoMessage('All entries in that file are already recorded.')
    }
  }

  function startEdit(entry: SessionEntry) {
    setEditingId(entry.id)
    setEditTask(entry.task ?? '')
    setEditTag(entry.tag ?? '')
    setEditProject(entry.project ?? '')
    setLedgerMessage('')
  }

  function saveEdit(entry: SessionEntry) {
    const status = updateHistoryEntry(entry.id, { task: editTask, project: editProject, tag: entry.mode === 'focus' ? editTag : '' })
    if (status === 'saved') {
      setEditingId(null)
      setLedgerMessage('')
    } else if (status === 'corrupt') {
      setLedgerMessage('Cannot edit while saved Chronicle is unreadable.')
    } else {
      setLedgerMessage('Could not save changes to local storage.')
    }
  }

  function removeEntry(entry: SessionEntry) {
    const res = deleteHistoryEntry(entry.id)
    if (res.status === 'deleted') {
      if (editingId === entry.id) setEditingId(null)
      setDeletedUndo(res.removed)
      setLedgerMessage('')
    } else if (res.status === 'corrupt') {
      setLedgerMessage('Cannot delete while saved Chronicle is unreadable.')
    } else {
      setLedgerMessage('Could not delete entry from local storage.')
    }
  }

  function undoDelete() {
    if (!deletedUndo) return
    const res = restoreHistoryEntry(deletedUndo)
    if (res === 'saved' || res === 'duplicate') {
      setDeletedUndo(null)
      setLedgerMessage('')
    } else {
      setLedgerMessage('Could not restore deleted entry.')
    }
  }

  function moveHeatmapFocus(targetW: number, targetD: number) {
    const clampedW = Math.max(0, Math.min(heatmap.weeks.length - 1, targetW))
    const clampedD = Math.max(0, Math.min(6, targetD))
    let candidate = heatmap.weeks[clampedW]?.[clampedD]
    if (!candidate || candidate.future) {
      candidate = flatHeatmapCells[flatHeatmapCells.length - 1]?.cell
    }
    if (!candidate) return
    setFocusedDayKey(candidate.key)
    setSelectedDay(candidate)
    const el = heatmapRefs.current.get(candidate.key)
    el?.focus()
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  function handleHeatmapKeyDown(e: React.KeyboardEvent, w: number, d: number) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      openDay(heatmap.weeks[w][d])
    } else if (e.key === 'ArrowRight') { e.preventDefault(); moveHeatmapFocus(w + 1, d) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveHeatmapFocus(w - 1, d) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveHeatmapFocus(w, d + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveHeatmapFocus(w, d - 1) }
    else if (e.key === 'Home' && flatHeatmapCells.length > 0) {
      e.preventDefault()
      const first = flatHeatmapCells[0]
      moveHeatmapFocus(first.w, first.d)
    } else if (e.key === 'End' && flatHeatmapCells.length > 0) {
      e.preventDefault()
      const last = flatHeatmapCells[flatHeatmapCells.length - 1]
      moveHeatmapFocus(last.w, last.d)
    }
  }

  function moveBarFocus(idx: number) {
    if (bars.length === 0) return
    const clamped = Math.max(0, Math.min(bars.length - 1, idx))
    setFocusedBarIdx(clamped)
    setSelectedBar(bars[clamped])
    barRefs.current[clamped]?.focus()
  }

  function handleBarKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key === 'ArrowRight') { e.preventDefault(); moveBarFocus(idx + 1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveBarFocus(idx - 1) }
    else if (e.key === 'Home') { e.preventDefault(); moveBarFocus(0) }
    else if (e.key === 'End') { e.preventDefault(); moveBarFocus(bars.length - 1) }
  }

  function moveHourFocus(idx: number) {
    const clamped = Math.max(0, Math.min(hours.length - 1, idx))
    setFocusedHourIdx(clamped)
    setSelectedHour(hours[clamped])
    hourRefs.current[clamped]?.focus()
  }

  function handleHourKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key === 'ArrowRight') { e.preventDefault(); moveHourFocus(idx + 1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveHourFocus(idx - 1) }
    else if (e.key === 'Home') { e.preventDefault(); moveHourFocus(0) }
    else if (e.key === 'End') { e.preventDefault(); moveHourFocus(hours.length - 1) }
  }

  const { order, nextOrder, level, focusHours, nextLevelHours, levelProgress, orderProgress, epithet } = profile
  const toNextLevelMs = Math.max(0, (nextLevelHours - focusHours) * 3_600_000)
  const toNextOrderMs = nextOrder ? Math.max(0, (nextOrder.minHours - focusHours) * 3_600_000) : 0

  // Bar chart geometry
  const barRangeTotals = useMemo(() => {
    let focusMs = 0, breakMs = 0, focusCount = 0
    for (const b of bars) {
      focusMs += b.focusMs
      breakMs += b.breakMs
      focusCount += b.focusCount
    }
    return { focusMs, breakMs, focusCount }
  }, [bars])

  const maxBucketMs = Math.max(...bars.map(b => b.focusMs + b.breakMs), 0)
  const yAxisMax = niceAxisMax(maxBucketMs)
  const chartW = 560
  const chartH = 148
  const padLeft = 42
  const padRight = 8
  const padTop = 10
  const padBottom = 24
  const plotW = chartW - padLeft - padRight
  const plotH = chartH - padTop - padBottom

  // Hourly rhythm geometry
  const maxHourMs = Math.max(...hours.map(h => h.focusMs), 1)
  const peakHour = hours.reduce((best, h) => (h.focusMs > best.focusMs ? h : best), hours[0])
  const activeHours = useMemo(() => hours.filter(h => h.focusMs > 0), [hours])

  // Calendar selection and search narrow the ledger and CSV only.
  const recentAll = useMemo(() => {
    let list = [...entries].reverse()
    if (ledgerDay) list = list.filter(e => activeOn(e, ledgerDay))
    const q = searchQuery.trim().toLowerCase()
    if (q) {
      list = list.filter(e => {
        const dayKey = localDayKey(e.endedAt)
        const formatted = formatEntryTimestamp(e.endedAt).toLowerCase()
        const fullDate = formatDayDate(new Date(e.endedAt)).toLowerCase()
        const modeText = (e.early ? 'early focus' : labels[e.mode]).toLowerCase()
        return (e.task?.toLowerCase().includes(q)) ||
          (e.project?.toLowerCase().includes(q)) ||
          (e.tag?.toLowerCase().includes(q)) ||
          modeText.includes(q) ||
          dayKey.includes(q) ||
          formatted.includes(q) ||
          fullDate.includes(q)
      })
    }
    return list
  }, [entries, ledgerDay, searchQuery])
  const visibleLog = showAllLog ? recentAll : recentAll.slice(0, 12)

  // Heatmap SVG sizing
  const cellSize = 10
  const cellGap = 2.5
  const step = cellSize + cellGap
  const hmLeft = 22
  const hmTop = 16
  const hmWidth = hmLeft + heatmap.weeks.length * step
  const hmHeight = hmTop + 7 * step

  const tagOptions = useMemo(() => {
    const set = new Set(preferences.tags)
    if (editTag && !set.has(editTag)) set.add(editTag)
    return Array.from(set)
  }, [preferences.tags, editTag])

  return (
    <dialog
      ref={dialogRef}
      className="chronicle-dialog"
      aria-labelledby="chronicle-heading"
      onClick={e => { if (e.target === dialogRef.current) onClose() }}
    >
      <div className="chronicle-body">
        <header className="chronicle-header">
          <div>
            <h2 id="chronicle-heading">The Chronicle</h2>
            <p className="chronicle-sub">A record of the time that is given to you.</p>
          </div>
          <button className="close" type="button" onClick={onClose} aria-label="Close chronicle">×</button>
        </header>

        {unavailable && (
          <div className="corrupt-banner" role="alert">
            Chronicle storage is unavailable. Totals may be incomplete. Full backups require storage access.
          </div>
        )}
        {corruptRaw && (
          <div className="corrupt-banner" role="alert">
            <span>Saved Chronicle data could not be read and has been preserved untouched to prevent data loss.</span>
            <button type="button" className="restore" onClick={() => { void handleRecoverRaw() }} disabled={exporting}>
              Export raw data
            </button>
            <button type="button" className="restore" onClick={() => fileRef.current?.click()}>Restore from backup</button>
            {ioError && ioMessage && <span>{ioMessage}</span>}
          </div>
        )}

        <div className="chronicle-filters">
          <SessionFilter field="project" entries={allEntries} value={project} change={setProject} />
          <SessionFilter field="tag" entries={allEntries} value={selectedTag} change={setSelectedTag} />
          <span className="section-readout">{entries.length} of {allEntries.length} sessions</span>
          {(project !== null || selectedTag !== null) && <button type="button" className="restore"
            onClick={() => { setProject(null); setSelectedTag(null) }}>Clear filters</button>}
        </div>
        {/* Order & Craft Banner */}
        <section className={'chronicle-rank order-' + order.id} aria-label="Wizard rank">
          <div className="rank-head">
            <div className="rank-title-group">
              <span className="rank-crest"><OrderSigil order={order.id} size={24} /></span>
              <div>
                <div className="rank-name-line">
                  <h3>{order.name}</h3>
                  <span className="rank-elvish">{order.elvish}</span>
                </div>
                <p className="rank-inscription">{order.inscription}</p>
              </div>
            </div>
            <div className="rank-level-badge">
              <span className="rank-level-num">Lv. {level}</span>
              <span className="rank-level-hours">{formatHoursShort(focusHours)}</span>
            </div>
          </div>

          <div className="rank-epithet-row">
            {epithet ? (
              <>
                <span className="epithet-pill">{epithet.name}</span>
                <span className="epithet-lore">{epithet.lore} <span className="epithet-reason">({epithet.reason})</span></span>
              </>
            ) : (
              <span className="epithet-unwritten">
                Complete {Math.max(0, 3 - profile.focusCount)} more focus {3 - profile.focusCount === 1 ? 'session' : 'sessions'} to reveal your wizard’s craft.
              </span>
            )}
          </div>

          <div className="rank-meters">
            <div className="meter">
              <div className="meter-label">
                <span>Level {level} → {level + 1}</span>
                <span>{formatDurationCompact(toNextLevelMs)} remaining</span>
              </div>
              <div className="meter-track"><div className="meter-fill" style={{ width: Math.round(levelProgress * 1000) / 10 + '%' }} /></div>
            </div>
            <div className="meter">
              <div className="meter-label">
                <span>{nextOrder ? `${order.name} → ${nextOrder.name}` : order.name}</span>
                <span>
                  {nextOrder
                    ? `${formatHoursShort(focusHours)} / ${nextOrder.minHours.toLocaleString()}h (${formatDurationCompact(toNextOrderMs)} left)`
                    : 'Highest Order of the Istari attained'}
                </span>
              </div>
              <div className="meter-track"><div className="meter-fill order-fill" style={{ width: Math.round(orderProgress * 1000) / 10 + '%' }} /></div>
            </div>
          </div>

          <details className="orders-ladder">
            <summary>Orders of the Istari</summary>
            <ol className="ladder-list">
              {WIZARD_ORDERS.map(o => {
                const reached = focusHours >= o.minHours
                const current = o.id === order.id
                return (
                  <li key={o.id} className={'ladder-item order-' + o.id + (current ? ' current' : reached ? ' reached' : ' locked')}>
                    <OrderSigil order={o.id} size={13} />
                    <span className="ladder-name">{o.name}</span>
                    <span className="ladder-elvish">{o.elvish}</span>
                    <span className="ladder-req">{o.minHours === 0 ? '0h' : o.minHours.toLocaleString() + 'h'}</span>
                  </li>
                )
              })}
            </ol>
          </details>
        </section>

        {/* Summary Metrics Strip */}
        <section className="stat-grid" aria-label="Summary statistics">
          <div className="stat-card">
            <span className="stat-label">Today</span>
            <strong className="stat-value">{formatDurationCompact(profile.todayFocusMs)}</strong>
            <span className="stat-meta">{profile.todayFocusCount} focus {profile.todayFocusCount === 1 ? 'session' : 'sessions'}</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Unbroken watch</span>
            <strong className="stat-value">{profile.currentStreak} {profile.currentStreak === 1 ? 'day' : 'days'}</strong>
            <span className="stat-meta">Longest: {profile.longestStreak}d</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Daily measure</span>
            <strong className="stat-value">{formatDurationCompact(profile.dailyAvgMs30d)}</strong>
            <span className="stat-meta">{profile.activeDays30d} active {profile.activeDays30d === 1 ? 'day' : 'days'} (30d)</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Rest &amp; breaks</span>
            <strong className="stat-value">{formatDurationCompact(profile.breakMs)}</strong>
            <span className="stat-meta">{profile.breakCount} {profile.breakCount === 1 ? 'break' : 'breaks'} · {Math.round(profile.restRatio * 100)}% rest</span>
          </div>
        </section>

        {/* 52-Week Activity Heatmap */}
        <WeeklyReview entries={entries} now={now} today={profile.todayFocusMs} streak={profile.longestStreak} preferences={preferences} />
        <section className="chronicle-section" aria-label="Yearly study heatmap">
          <div className="section-head">
            <h3>Year of the Seeing Stone</h3>
            <span className="section-readout" aria-live="polite">
              {selectedDay ? (
                <>
                  <strong>{formatDayDate(selectedDay.date)}</strong>
                  {' · '}
                  {selectedDay.focusMs > 0
                    ? `${formatDurationCompact(selectedDay.focusMs)} focus (${selectedDay.focusCount})`
                    : 'No focus logged'}
                  {selectedDay.breakMs > 0 ? ` · ${formatDurationCompact(selectedDay.breakMs)} rest` : ''}
                </>
              ) : (
                `${heatmap.activeDays} active ${heatmap.activeDays === 1 ? 'day' : 'days'} · ${formatDurationCompact(heatmap.totalFocusMs)} in the past year`
              )}
            </span>
          </div>
          <div className="heatmap-scroll" ref={heatmapScrollRef} onMouseLeave={() => setSelectedDay(null)}>
            <svg className="heatmap-svg" width={hmWidth} height={hmHeight} viewBox={`0 0 ${hmWidth} ${hmHeight}`} role="group" aria-label="52-week focus activity calendar. Use arrow keys to inspect days and Enter to open sessions.">
              {heatmap.monthLabels.map(m => (
                <text key={m.col + m.label} x={hmLeft + m.col * step} y={11} className="chart-axis-text" aria-hidden="true">{m.label}</text>
              ))}
              {[1, 3, 5].map(row => (
                <text key={row} x={0} y={hmTop + row * step + cellSize - 1.5} className="chart-axis-text" aria-hidden="true">
                  {row === 1 ? 'Mon' : row === 3 ? 'Wed' : 'Fri'}
                </text>
              ))}
              {heatmap.weeks.map((week, w) =>
                week.map((cell, d) => {
                  if (cell.future) return null
                  const active = selectedDay?.key === cell.key
                  const focusLabel = `${formatDayDate(cell.date)}: ${cell.focusMs > 0 ? `${formatDurationCompact(cell.focusMs)} focus (${cell.focusCount})` : 'no focus logged'}${cell.breakMs > 0 ? `, ${formatDurationCompact(cell.breakMs)} rest` : ''}`
                  return (
                    <rect
                      key={cell.key}
                      ref={el => {
                        if (el) heatmapRefs.current.set(cell.key, el)
                        else heatmapRefs.current.delete(cell.key)
                      }}
                      x={hmLeft + w * step}
                      y={hmTop + d * step}
                      width={cellSize}
                      height={cellSize}
                      rx={2}
                      role="button"
                      tabIndex={cell.key === activeHeatmapKey ? 0 : -1}
                      aria-label={focusLabel}
                      className={'hm-cell hm-' + cell.level + (active ? ' hm-active' : '')}
                      onMouseEnter={() => setSelectedDay(cell)}
                      onFocus={() => { setFocusedDayKey(cell.key); setSelectedDay(cell) }}
                      onClick={() => openDay(cell)}
                      onKeyDown={e => handleHeatmapKeyDown(e, w, d)}
                    />
                  )
                }),
              )}
            </svg>
          </div>
          <span className="section-readout">Select a day or press Enter to open its sessions.</span>
          <div className="heatmap-legend" aria-hidden="true">
            <span>Quiet</span>
            {[0, 1, 2, 3, 4].map(lvl => <i key={lvl} className={'hm-swatch hm-' + lvl} />)}
            <span>Deep focus</span>
          </div>
        </section>

        {/* Focus & Break Stacked Bar Chart */}
        <section className="chronicle-section" aria-label="Focus and break history">
          <div className="section-head">
            <h3>Hours &amp; Rest</h3>
            <div className="range-tabs" role="group" aria-label="Chart range">
              {RANGES.map(r => (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={range === r.id}
                  onClick={() => setRange(r.id)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
          <div className="chart-readout" aria-live="polite">
            {selectedBar ? (
              <>
                <strong>{selectedBar.detailLabel}</strong>
                {' · '}
                {formatDurationCompact(selectedBar.focusMs)} focus ({selectedBar.focusCount})
                {' · '}
                {formatDurationCompact(selectedBar.breakMs)} rest ({selectedBar.breakCount})
              </>
            ) : (
              <>
                <span>Focus: <strong>{formatDurationCompact(barRangeTotals.focusMs)}</strong> ({barRangeTotals.focusCount})</span>
                {' · '}
                <span>Rest: <strong>{formatDurationCompact(barRangeTotals.breakMs)}</strong></span>
              </>
            )}
          </div>
          <div className="bar-chart-wrap" onMouseLeave={() => setSelectedBar(null)}>
            <svg className="bar-chart-svg" viewBox={`0 0 ${chartW} ${chartH}`} role="group" aria-label="Focus and break duration chart. Use left and right arrow keys to inspect periods.">
              {[0, 0.5, 1].map(frac => {
                const y = padTop + plotH * (1 - frac)
                const valMs = yAxisMax * frac
                return (
                  <g key={frac} aria-hidden="true">
                    <line x1={padLeft} x2={chartW - padRight} y1={y} y2={y} className="chart-grid" />
                    <text x={padLeft - 6} y={y + 3.5} textAnchor="end" className="chart-axis-text">
                      {frac === 0 ? '0' : formatDurationCompact(valMs)}
                    </text>
                  </g>
                )
              })}
              {bars.map((bucket, idx) => {
                const slotW = plotW / bars.length
                const barW = Math.max(4, Math.min(28, slotW * 0.62))
                const x = padLeft + idx * slotW + (slotW - barW) / 2
                const focusH = (bucket.focusMs / yAxisMax) * plotH
                const breakH = (bucket.breakMs / yAxisMax) * plotH
                const focusY = padTop + plotH - focusH
                const breakY = focusY - breakH
                const active = selectedBar?.key === bucket.key
                const ariaLabel = `${bucket.detailLabel}: ${formatDurationCompact(bucket.focusMs)} focus (${bucket.focusCount}), ${formatDurationCompact(bucket.breakMs)} rest (${bucket.breakCount})`
                return (
                  <g
                    key={bucket.key}
                    ref={el => { barRefs.current[idx] = el }}
                    role="button"
                    tabIndex={idx === focusedBarIdx ? 0 : -1}
                    aria-label={ariaLabel}
                    className={'bar-col' + (active ? ' bar-active' : '')}
                    onMouseEnter={() => setSelectedBar(bucket)}
                    onFocus={() => { setFocusedBarIdx(idx); setSelectedBar(bucket) }}
                    onClick={() => { setFocusedBarIdx(idx); setSelectedBar(bucket) }}
                    onKeyDown={e => handleBarKeyDown(e, idx)}
                  >
                    <rect x={padLeft + idx * slotW} y={padTop} width={slotW} height={plotH} className="bar-hit" />
                    {breakH > 0 && (
                      <rect x={x} y={breakY} width={barW} height={Math.max(1.5, breakH)} rx={1.5} className="bar-break" />
                    )}
                    {focusH > 0 && (
                      <rect x={x} y={focusY} width={barW} height={Math.max(1.5, focusH)} rx={1.5} className="bar-focus" />
                    )}
                    {bucket.label && (
                      <text x={padLeft + idx * slotW + slotW / 2} y={chartH - 6} textAnchor="middle" className="chart-axis-text" aria-hidden="true">
                        {bucket.label}
                      </text>
                    )}
                  </g>
                )
              })}
            </svg>
          </div>
          <div className="bar-legend" aria-hidden="true">
            <span><i className="legend-dot focus" /> Focus</span>
            <span><i className="legend-dot rest" /> Breaks</span>
          </div>
          <details className="chart-table-details">
            <summary>View period breakdown table</summary>
            <table className="chart-data-table">
              <thead>
                <tr><th>Period</th><th>Focus</th><th>Breaks</th></tr>
              </thead>
              <tbody>
                {bars.filter(b => b.focusMs > 0 || b.breakMs > 0).map(b => (
                  <tr key={b.key}>
                    <td>{b.detailLabel}</td>
                    <td>{formatDurationCompact(b.focusMs)} ({b.focusCount})</td>
                    <td>{formatDurationCompact(b.breakMs)} ({b.breakCount})</td>
                  </tr>
                ))}
                {bars.every(b => b.focusMs === 0 && b.breakMs === 0) && (
                  <tr><td colSpan={3}>No activity logged in this range.</td></tr>
                )}
              </tbody>
            </table>
          </details>
        </section>

        {/* 24-Hour Rhythm */}
        <section className="chronicle-section" aria-label="Hourly focus rhythm">
          <div className="section-head">
            <h3>Watches of the Day</h3>
            <span className="section-readout" aria-live="polite">
              {selectedHour ? (
                <>
                  <strong>{formatHourRange(selectedHour.hour)}</strong>
                  {' · '}
                  {selectedHour.focusMs > 0
                    ? `${formatDurationCompact(selectedHour.focusMs)} (${selectedHour.focusCount} ${selectedHour.focusCount === 1 ? 'session' : 'sessions'})`
                    : 'Quiet hour'}
                </>
              ) : peakHour.focusMs > 0 ? (
                `Peak watch: ${formatHourRange(peakHour.hour)} (${formatDurationCompact(peakHour.focusMs)})`
              ) : (
                'When your sessions unfold across the day'
              )}
            </span>
          </div>
          <div className="rhythm-wrap" onMouseLeave={() => setSelectedHour(null)}>
            <svg className="rhythm-svg" viewBox="0 0 480 68" role="group" aria-label="24-hour focus distribution. Use left and right arrow keys to inspect hours.">
              <line x1={0} x2={480} y1={50} y2={50} className="chart-grid" aria-hidden="true" />
              {hours.map((h, idx) => {
                const slotW = 480 / 24
                const barW = 12
                const x = h.hour * slotW + (slotW - barW) / 2
                const height = h.focusMs > 0 ? Math.max(3, (h.focusMs / maxHourMs) * 44) : 1.5
                const y = 50 - height
                const active = selectedHour?.hour === h.hour
                const ariaLabel = `${formatHourRange(h.hour)}: ${h.focusMs > 0 ? `${formatDurationCompact(h.focusMs)} focus (${h.focusCount} ${h.focusCount === 1 ? 'session' : 'sessions'})` : 'quiet hour'}`
                return (
                  <g
                    key={h.hour}
                    ref={el => { hourRefs.current[idx] = el }}
                    role="button"
                    tabIndex={idx === focusedHourIdx ? 0 : -1}
                    aria-label={ariaLabel}
                    className={'rhythm-col' + (active ? ' bar-active' : '')}
                    onMouseEnter={() => setSelectedHour(h)}
                    onFocus={() => { setFocusedHourIdx(idx); setSelectedHour(h) }}
                    onClick={() => { setFocusedHourIdx(idx); setSelectedHour(h) }}
                    onKeyDown={e => handleHourKeyDown(e, idx)}
                  >
                    <rect x={h.hour * slotW} y={0} width={slotW} height={52} className="bar-hit" />
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={height}
                      rx={2}
                      className={h.focusMs > 0 ? 'bar-focus' : 'bar-empty'}
                    />
                  </g>
                )
              })}
              {[
                { h: 0, label: 'Midnight' },
                { h: 6, label: 'Dawn' },
                { h: 12, label: 'Noon' },
                { h: 18, label: 'Dusk' },
              ].map(mark => (
                <text key={mark.h} x={mark.h * 20 + 10} y={64} textAnchor={mark.h === 0 ? 'start' : 'middle'} className="chart-axis-text" aria-hidden="true">
                  {mark.label}
                </text>
              ))}
            </svg>
          </div>
          {activeHours.length > 0 && (
            <details className="chart-table-details">
              <summary>View hourly table</summary>
              <table className="chart-data-table">
                <thead>
                  <tr><th>Hour</th><th>Focus</th><th>Sessions</th></tr>
                </thead>
                <tbody>
                  {activeHours.map(h => (
                    <tr key={h.hour}>
                      <td>{formatHourRange(h.hour)}</td>
                      <td>{formatDurationCompact(h.focusMs)}</td>
                      <td>{h.focusCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </section>

        {/* Focus by Tag */}
        {tagBreakdown.length > 0 && (
          <section className="chronicle-section" aria-label="Focus by tag">
            <div className="section-head">
              <h3>Focus by Tag</h3>
              <span className="section-readout">
                {selectedTag !== null
                  ? <>Filtered: <strong>{selectedTag === '' ? 'Untagged' : selectedTag}</strong> · <button type="button" className="tag-clear-filter" onClick={() => setSelectedTag(null)}>Show all</button></>
                  : 'Select a tag to filter the Chronicle'}
              </span>
            </div>
            <ul className="tag-breakdown">
              {tagBreakdown.map(item => {
                const key = item.untagged ? '' : item.tag
                const active = selectedTag?.toLowerCase() === key.toLowerCase()
                return (
                  <li key={key}>
                    <button
                      type="button"
                      className={'tag-bar-row' + (active ? ' active' : '') + (item.untagged ? ' untagged' : '')}
                      aria-pressed={active}
                      onClick={() => setSelectedTag(active ? null : key)}
                    >
                      <span className="tag-bar-meta">
                        <span className="tag-bar-name">{item.tag}</span>
                        <span className="tag-bar-val">{formatDurationCompact(item.focusMs)} · {Math.round(item.share * 100)}%</span>
                      </span>
                      <span className="tag-bar-track" aria-hidden="true">
                        <span className="tag-bar-fill" style={{ width: Math.max(2, Math.round(item.share * 1000) / 10) + '%' }} />
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {/* Recent Ledger */}
        <section className="chronicle-section" ref={ledgerRef} tabIndex={-1} aria-label="Recent sessions">
          <div className="section-head">
            <h3>{ledgerDay ? formatDayDate(new Date(ledgerDay + 'T12:00:00')) : 'Recent Entries'}</h3>
            {ledgerDay && <button type="button" className="restore" onClick={() => {
              setLedgerDay('')
              heatmapRefs.current.get(ledgerDay)?.focus()
            }}>All dates</button>}
            <button type="button" className="restore" disabled={exporting || !recentAll.length}
              onClick={() => void saveTextFile('palantir-' + (ledgerDay || localDayKey(now)) + '.csv',
                sessionsCsv(recentAll), 'Exported ' + recentAll.length + ' sessions.', 'CSV download started.')}>Export CSV</button>
            <span className="section-readout">
              {ledgerDay || searchQuery.trim()
                ? `${recentAll.length} matching of ${entries.length}`
                : `${entries.length} total logged`}
            </span>
          </div>

          {ledgerDay && <span className="section-readout">Full sessions with active time on this date. CSV includes their full durations.</span>}
          {entries.length > 0 && (
            <div className="ledger-search-wrap">
              <input
                type="search"
                className="ledger-search"
                aria-label="Search chronicle entries by task, project, tag, or date"
                placeholder="Search by task, project, tag, or date (e.g. Dec 9 or 2026-12)…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
            </div>
          )}

          {deletedUndo && (
            <div className="ledger-undo" role="status">
              <span>Removed “{deletedUndo.task || (deletedUndo.early ? 'Early focus' : labels[deletedUndo.mode])}”.</span>
              <button type="button" className="undo-btn" onClick={undoDelete}>Undo</button>
            </div>
          )}

          {ledgerMessage && <p className="io-status error" role="alert">{ledgerMessage}</p>}

          {recentAll.length === 0 ? (
            <p className="ledger-empty">
              {allEntries.length === 0
                ? 'The seeing stone is still. Complete a focus session to inscribe your first entry.'
                : 'No entries match that filter.'}
            </p>
          ) : (
            <>
              <ul className="ledger-list">
                {visibleLog.map(entry => {
                  const isEditing = editingId === entry.id
                  const modeLabel = entry.early ? 'Early focus' : labels[entry.mode]
                  return (
                    <li key={entry.id} className={'ledger-row' + (isEditing ? ' editing' : '')}>
                      <span className={'ledger-mode ' + entry.mode + (entry.early ? ' early' : '')}>{modeLabel}</span>
                      {isEditing ? (
                        <form className="ledger-edit-form" onSubmit={e => { e.preventDefault(); saveEdit(entry) }}>
                          <input
                            type="text"
                            className="ledger-edit-input"
                            aria-label="Edit session task"
                            placeholder="Task name…"
                            value={editTask}
                            onChange={e => setEditTask(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Escape') {
                                e.stopPropagation()
                                setEditingId(null)
                              }
                            }}
                            autoFocus
                          />
                          <input className="ledger-edit-input" aria-label="Edit session project" placeholder="Project"
                            maxLength={48} value={editProject} onChange={e => setEditProject(e.target.value)} />
                          {entry.mode === 'focus' && (
                            <select
                              className="ledger-edit-tag"
                              aria-label="Edit session tag"
                              value={editTag}
                              onChange={e => setEditTag(e.target.value)}
                            >
                              <option value="">No tag</option>
                              {tagOptions.map(t => <option key={t} value={t}>{t}</option>)}
                            </select>
                          )}
                          <span className="ledger-edit-actions">
                            <button type="submit" className="ledger-act save-act">Save</button>
                            <button type="button" className="ledger-act" onClick={() => setEditingId(null)}>Cancel</button>
                          </span>
                        </form>
                      ) : (
                        <>
                          <span className="ledger-task" title={entry.task || undefined}>
                            {entry.project && <span className="ledger-project" title={entry.project}>{entry.project}</span>}
                            {entry.tag && <span className="ledger-tag">{entry.tag}</span>}
                            <span className="ledger-task-text">
                              {entry.task || <span className="ledger-unmarked">{entry.mode === 'focus' ? 'Unmarked study' : 'Quiet rest'}</span>}
                            </span>
                          </span>
                          <span className="ledger-dur">{formatDurationCompact(entry.durationMs)}</span>
                          <span className="ledger-time">{formatEntryTimestamp(entry.endedAt)}</span>
                          <span className="ledger-row-actions">
                            <button type="button" className="ledger-act" aria-label={'Edit entry ' + (entry.task || modeLabel)} onClick={() => startEdit(entry)}>Edit</button>
                            <button type="button" className="ledger-act delete-act" aria-label={'Delete entry ' + (entry.task || modeLabel)} onClick={() => removeEntry(entry)}>×</button>
                          </span>
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
              {recentAll.length > 12 && (
                <button type="button" className="ledger-more" onClick={() => setShowAllLog(v => !v)}>
                  {showAllLog ? 'Show fewer' : `Show all ${recentAll.length} entries`}
                </button>
              )}
            </>
          )}
        </section>

        <section className="chronicle-section" aria-label="Local backups">
          <div className="section-head">
            <h3>Local Backups</h3>
            <label className="section-readout">Automatic snapshots{' '}
              <select value={backups.keep} onChange={e => { backups.change(Number(e.target.value)); setConfirmClear(false) }}>
                {limits.map(n => <option key={n} value={n}>{n ? 'Keep last ' + n : 'Off'}</option>)}
              </select>
            </label>
          </div>
          <p className="section-readout">Save a copy after changes to saved sessions or settings. Lowering the limit removes older copies. Turning backups off keeps existing copies. Export JSON for a separate file.</p>
          {backups.error && <p className="setting-note" role="alert">{backups.error}</p>}
          {backups.rows.length > 0 && <details>
            <summary>{backups.rows.length} saved on this device</summary>
            {backups.rows.map(row => <div className="snapshot-row" key={row.id}>
              <span>{new Date(row.time).toLocaleString()} · {row.count} {row.count === 1 ? 'session' : 'sessions'}</span>
              <button type="button" className="restore" onClick={async () => {
                const text = await backups.read(row.id)
                if (text) setRecovery({ name: new Date(row.time).toLocaleString(), text, original: corruptRaw ?? undefined })
              }}>Preview</button>
            </div>)}
            {!backups.keep && (confirmClear ? <div className="snapshot-row">
              Delete all local snapshots?
              <button type="button" className="restore" onClick={() => setConfirmClear(false)}>Cancel</button>
              <button type="button" className="restore" onClick={() => { void backups.clear(); setConfirmClear(false) }}>Confirm delete</button>
            </div> : <button type="button" className="restore" onClick={() => setConfirmClear(true)}>Clear local snapshots</button>)}
          </details>}
          {recovery && preview && <div className="corrupt-banner" ref={previewRef} tabIndex={-1} role="group" aria-label="Restore preview">
            <strong>Restore preview · {recovery.name}</strong>
            {preview.ok ? <>
              <p>{preview.added} new · {preview.duplicates} duplicates · {preview.rejected} rejected · {preview.total} sessions after restore</p>
              <p>{recovery.original !== undefined ? 'A local copy of the unreadable data will be saved before replacement. Pending sessions are included.' :
                'Existing sessions and edits are kept. Only missing sessions are added.'}
                {preview.preferences ? ' Backed-up timer settings and goals will replace current settings.' :
                  preview.preferencesRejected ? ' Invalid settings will be skipped.' : ' Current settings stay unchanged.'}</p>
            </> : <p role="alert">{preview.reason === 'storage' ? 'Storage unavailable.' :
              preview.reason === 'changed' ? 'History changed. Select the backup again.' :
              'Invalid backup. Check the file format, timestamps and active durations.'}</p>}
            <button type="button" className="restore" onClick={() => setRecovery(null)}>Cancel</button>
            <button type="button" className="save" disabled={!preview.ok} onClick={() => {
              setRecovery(null)
              applyImport(recovery.text, recovery.original)
            }}>Confirm restore</button>
          </div>}
        </section>

        <footer className="chronicle-footer">
          <div className="chronicle-io">
            <button type="button" className="restore" onClick={() => { void handleExport() }} disabled={exporting || !!corruptRaw}>
              Export backup
            </button>
            <span className="io-dot" aria-hidden="true">·</span>
            <button type="button" className="restore" disabled={!!corruptRaw} onClick={() => fileRef.current?.click()}>
              Import JSON
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={handleImportFile} />
            {ioMessage && <span className={'io-status' + (ioError ? ' error' : '')} role={ioError ? 'alert' : 'status'}>{ioMessage}</span>}
          </div>
          <button type="button" className="save" onClick={onClose}>Close</button>
        </footer>
      </div>
    </dialog>
  )
}


function SessionFilter({ field, entries, value, change }: {
  field: 'project' | 'tag'
  entries: SessionEntry[]
  value: string | null
  change: (value: string | null) => void
}) {
  const options = useMemo(() => {
    const names = new Map<string, string>()
    for (const entry of entries) {
      const text = entry[field]
      if (text) names.set(text.toLowerCase(), text)
    }
    if (value) names.set(value.toLowerCase(), value)
    return [...names.values()].sort((a, b) => a.localeCompare(b))
  }, [entries, field, value])
  return <label>{field === 'tag' ? 'Tag' : 'Project'}
    <select value={value === null ? '' : ':' + value}
      onChange={e => change(e.target.value ? e.target.value.slice(1) : null)}>
      <option value="">All {field}s</option>
      <option value=":">{field === 'tag' ? 'Untagged focus' : 'No project'}</option>
      {options.map(name => <option key={name} value={':' + name}>{name}</option>)}
    </select>
  </label>
}
