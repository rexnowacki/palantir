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
import { dayKeyFromDate, exportHistoryJson, mergeImportedHistory, type SessionEntry } from './history'
import {
  buildWizardProfile,
  formatDurationCompact,
  formatHoursShort,
  WIZARD_ORDERS,
} from './lore'
import { labels } from './timer'
import { OrderSigil } from './WizardStatus'

type ExportResult = { status: 'saved' | 'cancelled' | 'error'; message?: string }
type ExportBridge = { postMessage(payload: { filename: string; content: string }): Promise<ExportResult> }

function getExportBridge(): ExportBridge | undefined {
  return (window as Window & {
    webkit?: { messageHandlers?: { palantirExport?: ExportBridge } }
  }).webkit?.messageHandlers?.palantirExport
}

type Props = {
  entries: SessionEntry[]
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

export function Chronicle({ entries, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const heatmapScrollRef = useRef<HTMLDivElement>(null)
  const [now] = useState(Date.now)
  const [range, setRange] = useState<ChartRange>('30d')
  const [selectedDay, setSelectedDay] = useState<HeatmapCell | null>(null)
  const [selectedBar, setSelectedBar] = useState<BarBucket | null>(null)
  const [selectedHour, setSelectedHour] = useState<HourBucket | null>(null)
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [showAllLog, setShowAllLog] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [ioMessage, setIoMessage] = useState('')
  const [ioError, setIoError] = useState(false)

  const profile = useMemo(() => buildWizardProfile(entries, now), [entries, now])
  const heatmap = useMemo(() => buildHeatmap(entries, now), [entries, now])
  const bars = useMemo(() => buildBarBuckets(entries, range, now), [entries, range, now])
  const hours = useMemo(() => buildHourlyRhythm(entries), [entries])
  const tagBreakdown = useMemo(() => buildTagBreakdown(entries), [entries])

  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    dialog.showModal()
    if (heatmapScrollRef.current) {
      heatmapScrollRef.current.scrollLeft = heatmapScrollRef.current.scrollWidth
    }
    return () => dialog.close()
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current!
    dialog.addEventListener('cancel', onClose)
    return () => dialog.removeEventListener('cancel', onClose)
  }, [onClose])

  useEffect(() => {
    setSelectedBar(null)
  }, [range])

  async function handleExport() {
    if (exporting || entries.length === 0) return
    const json = exportHistoryJson(entries)
    const filename = `palantir-chronicle-${dayKeyFromDate(new Date())}.json`
    const bridge = getExportBridge()
    if (bridge) {
      setExporting(true)
      setIoError(false)
      setIoMessage('')
      try {
        const result = await bridge.postMessage({ filename, content: json })
        if (result?.status === 'saved') {
          setIoMessage(`Exported ${entries.length} ${entries.length === 1 ? 'session' : 'sessions'}.`)
        } else if (result?.status === 'cancelled') {
          setIoMessage('Export cancelled.')
        } else {
          setIoError(true)
          setIoMessage(result?.message || 'Could not export chronicle.')
        }
      } catch {
        setIoError(true)
        setIoMessage('Could not export chronicle.')
      } finally {
        setExporting(false)
      }
      return
    }
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setIoError(false)
    setIoMessage(`Download started (${entries.length} ${entries.length === 1 ? 'session' : 'sessions'}).`)
  }

  function handleImportFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : ''
      const result = mergeImportedHistory(text)
      if (!result.ok) {
        setIoError(true)
        setIoMessage(result.reason === 'storage'
          ? 'Could not save imported sessions to local storage.'
          : 'Could not read that chronicle file.')
      } else if (result.added === 0) {
        setIoError(false)
        setIoMessage('All entries in that file are already recorded.')
      } else {
        setIoError(false)
        setIoMessage(`Inscribed ${result.added} new ${result.added === 1 ? 'session' : 'sessions'} (${result.total} total).`)
      }
    }
    reader.onerror = () => {
      setIoError(true)
      setIoMessage('Could not read that chronicle file.')
    }
    reader.readAsText(file)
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

  // Recent entries (newest first, optionally filtered by tag)
  const recentAll = useMemo(() => {
    const rev = [...entries].reverse()
    if (!selectedTag) return rev
    if (selectedTag === '__untagged__') return rev.filter(e => e.mode === 'focus' && !e.tag)
    return rev.filter(e => e.tag?.toLowerCase() === selectedTag.toLowerCase())
  }, [entries, selectedTag])
  const visibleLog = showAllLog ? recentAll : recentAll.slice(0, 12)

  // Heatmap SVG sizing
  const cellSize = 10
  const cellGap = 2.5
  const step = cellSize + cellGap
  const hmLeft = 22
  const hmTop = 16
  const hmWidth = hmLeft + heatmap.weeks.length * step
  const hmHeight = hmTop + 7 * step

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
        <section className="chronicle-section" aria-label="Yearly study heatmap">
          <div className="section-head">
            <h3>Year of the Seeing Stone</h3>
            <span className="section-readout">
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
            <svg className="heatmap-svg" width={hmWidth} height={hmHeight} viewBox={`0 0 ${hmWidth} ${hmHeight}`} role="img" aria-label="52-week focus activity calendar">
              {heatmap.monthLabels.map(m => (
                <text key={m.col + m.label} x={hmLeft + m.col * step} y={11} className="chart-axis-text">{m.label}</text>
              ))}
              {[1, 3, 5].map(row => (
                <text key={row} x={0} y={hmTop + row * step + cellSize - 1.5} className="chart-axis-text">
                  {row === 1 ? 'Mon' : row === 3 ? 'Wed' : 'Fri'}
                </text>
              ))}
              {heatmap.weeks.map((week, w) =>
                week.map((cell, d) => {
                  if (cell.future) return null
                  const active = selectedDay?.key === cell.key
                  return (
                    <rect
                      key={cell.key}
                      x={hmLeft + w * step}
                      y={hmTop + d * step}
                      width={cellSize}
                      height={cellSize}
                      rx={2}
                      className={'hm-cell hm-' + cell.level + (active ? ' hm-active' : '')}
                      onMouseEnter={() => setSelectedDay(cell)}
                      onClick={() => setSelectedDay(cell)}
                    />
                  )
                }),
              )}
            </svg>
          </div>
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
          <div className="chart-readout">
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
            <svg className="bar-chart-svg" viewBox={`0 0 ${chartW} ${chartH}`} role="img" aria-label="Focus and break duration chart">
              {[0, 0.5, 1].map(frac => {
                const y = padTop + plotH * (1 - frac)
                const valMs = yAxisMax * frac
                return (
                  <g key={frac}>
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
                return (
                  <g
                    key={bucket.key}
                    className={'bar-col' + (active ? ' bar-active' : '')}
                    onMouseEnter={() => setSelectedBar(bucket)}
                    onClick={() => setSelectedBar(bucket)}
                  >
                    <rect x={padLeft + idx * slotW} y={padTop} width={slotW} height={plotH} className="bar-hit" />
                    {breakH > 0 && (
                      <rect x={x} y={breakY} width={barW} height={Math.max(1.5, breakH)} rx={1.5} className="bar-break" />
                    )}
                    {focusH > 0 && (
                      <rect x={x} y={focusY} width={barW} height={Math.max(1.5, focusH)} rx={1.5} className="bar-focus" />
                    )}
                    {bucket.label && (
                      <text x={padLeft + idx * slotW + slotW / 2} y={chartH - 6} textAnchor="middle" className="chart-axis-text">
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
        </section>

        {/* 24-Hour Rhythm */}
        <section className="chronicle-section" aria-label="Hourly focus rhythm">
          <div className="section-head">
            <h3>Watches of the Day</h3>
            <span className="section-readout">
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
            <svg className="rhythm-svg" viewBox="0 0 480 68" role="img" aria-label="24-hour focus distribution">
              <line x1={0} x2={480} y1={50} y2={50} className="chart-grid" />
              {hours.map(h => {
                const slotW = 480 / 24
                const barW = 12
                const x = h.hour * slotW + (slotW - barW) / 2
                const height = h.focusMs > 0 ? Math.max(3, (h.focusMs / maxHourMs) * 44) : 1.5
                const y = 50 - height
                const active = selectedHour?.hour === h.hour
                return (
                  <g
                    key={h.hour}
                    className={'rhythm-col' + (active ? ' bar-active' : '')}
                    onMouseEnter={() => setSelectedHour(h)}
                    onClick={() => setSelectedHour(h)}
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
                <text key={mark.h} x={mark.h * 20 + 10} y={64} textAnchor={mark.h === 0 ? 'start' : 'middle'} className="chart-axis-text">
                  {mark.label}
                </text>
              ))}
            </svg>
          </div>
        </section>

        {/* Focus by Tag */}
        {tagBreakdown.length > 0 && (
          <section className="chronicle-section" aria-label="Focus by tag">
            <div className="section-head">
              <h3>Focus by Tag</h3>
              <span className="section-readout">
                {selectedTag
                  ? <>Filtered: <strong>{selectedTag === '__untagged__' ? 'Untagged' : selectedTag}</strong> · <button type="button" className="tag-clear-filter" onClick={() => setSelectedTag(null)}>Show all</button></>
                  : 'Click a tag to filter entries'}
              </span>
            </div>
            <ul className="tag-breakdown">
              {tagBreakdown.map(item => {
                const key = item.untagged ? '__untagged__' : item.tag
                const active = selectedTag === key
                return (
                  <li key={key}>
                    <button
                      type="button"
                      className={'tag-bar-row' + (active ? ' active' : '') + (item.untagged ? ' untagged' : '')}
                      aria-pressed={active}
                      onClick={() => setSelectedTag(prev => prev === key ? null : key)}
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
        <section className="chronicle-section" aria-label="Recent sessions">
          <div className="section-head">
            <h3>Recent Entries</h3>
            <span className="section-readout">
              {selectedTag ? `${recentAll.length} matching` : `${entries.length} total logged`}
            </span>
          </div>
          {recentAll.length === 0 ? (
            <p className="ledger-empty">The seeing stone is still. Complete a focus session to inscribe your first entry.</p>
          ) : (
            <>
              <ul className="ledger-list">
                {visibleLog.map(entry => (
                  <li key={entry.id} className="ledger-row">
                    <span className={'ledger-mode ' + entry.mode}>{labels[entry.mode]}</span>
                    <span className="ledger-task" title={entry.task || undefined}>
                      {entry.tag && <span className="ledger-tag">{entry.tag}</span>}
                      {entry.task || <span className="ledger-unmarked">{entry.mode === 'focus' ? 'Unmarked study' : 'Quiet rest'}</span>}
                    </span>
                    <span className="ledger-dur">{formatDurationCompact(entry.durationMs)}</span>
                    <span className="ledger-time">{formatEntryTimestamp(entry.endedAt)}</span>
                  </li>
                ))}
              </ul>
              {recentAll.length > 12 && (
                <button type="button" className="ledger-more" onClick={() => setShowAllLog(v => !v)}>
                  {showAllLog ? 'Show fewer' : `Show all ${recentAll.length} entries`}
                </button>
              )}
            </>
          )}
        </section>

        <footer className="chronicle-footer">
          <div className="chronicle-io">
            <button type="button" className="restore" onClick={() => { void handleExport() }} disabled={exporting || entries.length === 0}>
              Export JSON
            </button>
            <span className="io-dot" aria-hidden="true">·</span>
            <button type="button" className="restore" onClick={() => fileRef.current?.click()}>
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
