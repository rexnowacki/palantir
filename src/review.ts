import { aggregateByDay, buildHourlyRhythm, entrySpans, splitEntryByLocalDay } from './analytics'
import { localDayKey, type SessionEntry } from './history'

// null means all values, an empty string means unassigned.
export function filterSessions(entries: SessionEntry[], tag: string | null, project: string | null) {
  return entries.filter(e =>
    (tag === null || (e.mode === 'focus' && (e.tag || '').toLowerCase() === tag.toLowerCase())) &&
    (project === null || (e.project || '').toLowerCase() === project.toLowerCase()))
}

export function activeOn(entry: SessionEntry, key: string) {
  return splitEntryByLocalDay(entry).some(slice => slice.key === key)
}

function sunday(date: Date) {
  const start = new Date(date)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - start.getDay())
  return start
}

export function weeklyReview(entries: SessionEntry[], now: number) {
  const start = sunday(new Date(now))
  const previous = new Date(start)
  previous.setDate(previous.getDate() - 7)
  const weeks = new Map<string, number>()
  let bestDay = { key: '', ms: 0 }
  for (const day of aggregateByDay(entries).values()) {
    if (!day.focusMs || day.key > localDayKey(now)) continue
    const key = localDayKey(sunday(new Date(day.key + 'T12:00:00')).getTime())
    weeks.set(key, (weeks.get(key) || 0) + day.focusMs)
    if (day.focusMs > bestDay.ms) bestDay = { key: day.key, ms: day.focusMs }
  }
  let bestWeek = { key: '', ms: 0 }
  for (const [key, ms] of weeks) if (ms > bestWeek.ms) bestWeek = { key, ms }
  const thisWeek = weeks.get(localDayKey(start.getTime())) || 0
  const lastWeek = weeks.get(localDayKey(previous.getTime())) || 0
  // Clip individual active spans, including a session paused over the week boundary.
  const clipped: SessionEntry[] = []
  for (const entry of entries) {
    if (entry.mode !== 'focus' || entry.endedAt < start.getTime()) continue
    const segments: [number, number][] = []
    for (const [from, to] of entrySpans(entry)) {
      const a = Math.max(from, start.getTime())
      const b = Math.min(to, now)
      if (a < b) segments.push([a, b])
    }
    if (segments.length) clipped.push({ ...entry, segments })
  }
  const peaks = buildHourlyRhythm(clipped).filter(h => h.focusMs > 0)
    .sort((a, b) => b.focusMs - a.focusMs).slice(0, 3)
  return { thisWeek, lastWeek, bestDay, bestWeek, peaks, start }
}

function csvCell(text: string) {
  const literal = /^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + literal.replace(/"/g, '""') + '"'
}

export function sessionsCsv(entries: SessionEntry[]) {
  const rows = entries.map(e => [
    localDayKey(e.endedAt), new Date(e.startedAt).toISOString(), new Date(e.endedAt).toISOString(),
    e.mode, String(!!e.early), String(e.durationMs), e.project || '', e.tag || '', e.task || '',
  ].map(csvCell).join(','))
  return ['finish_local_date,start_utc,end_utc,mode,early,duration_ms,project,tag,task', ...rows, ''].join('\r\n')
}
