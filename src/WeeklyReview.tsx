import React, { useMemo } from 'react'
import { formatDurationCompact as duration } from './lore'
import type { SessionEntry } from './history'
import type { Preferences } from './timer'
import { weeklyReview } from './review'

function Goal({ label, value, minutes }: { label: string; value: number; minutes: number }) {
  if (!minutes) return null
  const target = minutes * 60000
  return <label className="goal">
    <span>{label} · {duration(value)} / {duration(target)} {value >= target && '✓'}</span>
    <progress max={target} value={Math.min(value, target)} />
  </label>
}

type Props = { entries: SessionEntry[]; now: number; today: number; streak: number; preferences: Preferences }

export function WeeklyReview({ entries, now, today, streak, preferences }: Props) {
  const { thisWeek, lastWeek, bestDay, bestWeek, peaks, start } = useMemo(() => weeklyReview(entries, now), [entries, now])
  const delta = thisWeek - lastWeek
  const date = (key: string) => key && new Date(key + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return <section className="chronicle-section" aria-label="Weekly review">
    <div className="section-head">
      <h3>Weekly Review</h3>
      <span className="section-readout">Since Sunday, {start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
    </div>
    <div className="review-grid">
      <div>
        <span className="stat-label">Focus this week</span>
        <strong>{duration(thisWeek)}</strong>
        <span className="stat-meta">Last week {duration(lastWeek)} · {delta === 0 ? 'Even' : (delta > 0 ? '+' : '−') + duration(Math.abs(delta))}</span>
      </div>
      <div>
        <span className="stat-label">Top focus hours this week</span>
        {peaks.length ? peaks.map(h => <div key={h.hour} className="peak-hour">
          <span>{String(h.hour).padStart(2, '0')}:00</span>
          <meter min={0} max={peaks[0].focusMs} value={h.focusMs} aria-label={'Focus at hour ' + h.hour} />
          <span>{duration(h.focusMs)}</span>
        </div>) : <span className="stat-meta">Complete a focus session to see your peak hours.</span>}
      </div>
    </div>
    {(preferences.dailyGoal > 0 || preferences.weeklyGoal > 0) && <div className="review-grid">
      <Goal label="Daily goal" value={today} minutes={preferences.dailyGoal} />
      <Goal label="Weekly goal" value={thisWeek} minutes={preferences.weeklyGoal} />
    </div>}
    {bestDay.ms > 0 && <div className="records">
      <span>Best day <b>{duration(bestDay.ms)}</b> · {date(bestDay.key)}</span>
      <span>Best week <b>{duration(bestWeek.ms)}</b> · from {date(bestWeek.key)}</span>
      <span>Longest streak <b>{streak}d</b></span>
    </div>}
  </section>
}
