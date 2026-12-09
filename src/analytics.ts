import { dayKeyFromDate, localDayKey, type SessionEntry } from './history'

export type ChartRange = '7d' | '30d' | '1y' | 'all'

export interface DayAggregate {
  key: string
  focusMs: number
  breakMs: number
  focusCount: number
  breakCount: number
}

export interface HeatmapCell {
  key: string
  date: Date
  focusMs: number
  breakMs: number
  focusCount: number
  breakCount: number
  level: 0 | 1 | 2 | 3 | 4
  future: boolean
}

export interface HeatmapData {
  weeks: HeatmapCell[][]
  monthLabels: { col: number; label: string }[]
  totalFocusMs: number
  activeDays: number
}

export interface BarBucket {
  key: string
  label: string
  detailLabel: string
  focusMs: number
  breakMs: number
  focusCount: number
  breakCount: number
}

export interface HourBucket {
  hour: number
  focusMs: number
  focusCount: number
}

export interface TagAggregate {
  tag: string
  focusMs: number
  focusCount: number
  share: number
  untagged?: boolean
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function entrySpans(entry: SessionEntry): readonly [number, number][] {
  return entry.segments?.length ? entry.segments : [[entry.startedAt, entry.startedAt + entry.durationMs]]
}

export function splitEntryByLocalDay(entry: SessionEntry): Array<{ key: string; ms: number }> {
  const byDay = new Map<string, number>()
  for (const [start, end] of entrySpans(entry)) {
    let cursor = start
    while (cursor < end) {
      const d = new Date(cursor)
      const key = dayKeyFromDate(d)
      const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime()
      const sliceEnd = nextMidnight > cursor ? Math.min(end, nextMidnight) : end
      if (sliceEnd <= cursor) break
      byDay.set(key, (byDay.get(key) ?? 0) + (sliceEnd - cursor))
      cursor = sliceEnd
    }
  }
  return Array.from(byDay.entries()).map(([key, ms]) => ({ key, ms }))
}

export function aggregateByDay(entries: SessionEntry[]): Map<string, DayAggregate> {
  const map = new Map<string, DayAggregate>()
  const ensure = (key: string) => {
    let agg = map.get(key)
    if (!agg) {
      agg = { key, focusMs: 0, breakMs: 0, focusCount: 0, breakCount: 0 }
      map.set(key, agg)
    }
    return agg
  }
  for (const e of entries) {
    for (const slice of splitEntryByLocalDay(e)) {
      const agg = ensure(slice.key)
      if (e.mode === 'focus') agg.focusMs += slice.ms
      else agg.breakMs += slice.ms
    }
    const finishAgg = ensure(localDayKey(e.endedAt))
    if (e.mode === 'focus') finishAgg.focusCount++
    else finishAgg.breakCount++
  }
  return map
}

export function buildHeatmap(entries: SessionEntry[], now: number): HeatmapData {
  const byDay = aggregateByDay(entries)
  const today = new Date(now)
  today.setHours(12, 0, 0, 0)
  const todayKey = dayKeyFromDate(today)

  // End on Saturday of the current week so columns are complete Sun..Sat weeks.
  const end = new Date(today)
  end.setDate(end.getDate() + (6 - end.getDay()))

  // 53 columns (52 full previous weeks + current week)
  const totalWeeks = 53
  const start = new Date(end)
  start.setDate(start.getDate() - (totalWeeks * 7 - 1))

  const focusValues: number[] = []
  let totalFocusMs = 0
  let activeDays = 0

  const rawWeeks: Omit<HeatmapCell, 'level'>[][] = []
  const monthLabels: { col: number; label: string }[] = []
  let lastMonth = -1
  let lastLabelCol = -4

  for (let w = 0; w < totalWeeks; w++) {
    const col: Omit<HeatmapCell, 'level'>[] = []
    for (let d = 0; d < 7; d++) {
      const date = new Date(start)
      date.setDate(start.getDate() + w * 7 + d)
      const key = dayKeyFromDate(date)
      const future = key > todayKey
      const agg = future ? undefined : byDay.get(key)
      const focusMs = agg?.focusMs ?? 0
      const breakMs = agg?.breakMs ?? 0
      const focusCount = agg?.focusCount ?? 0
      const breakCount = agg?.breakCount ?? 0
      if (!future && focusMs > 0) {
        focusValues.push(focusMs)
        totalFocusMs += focusMs
        activeDays++
      }
      if (d === 0 && !future) {
        const m = date.getMonth()
        if (m !== lastMonth && w - lastLabelCol >= 3) {
          monthLabels.push({ col: w, label: MONTHS_SHORT[m] })
          lastLabelCol = w
        }
        lastMonth = m
      }
      col.push({ key, date, focusMs, breakMs, focusCount, breakCount, future })
    }
    rawWeeks.push(col)
  }

  // Adaptive scale using 90th percentile of active days (with a 2h floor)
  let scale = 2 * 3_600_000
  if (focusValues.length > 0) {
    focusValues.sort((a, b) => a - b)
    const p90 = focusValues[Math.min(focusValues.length - 1, Math.floor(focusValues.length * 0.9))]
    scale = Math.max(90 * 60_000, p90)
  }

  const weeks: HeatmapCell[][] = rawWeeks.map(col =>
    col.map(cell => {
      let level: 0 | 1 | 2 | 3 | 4 = 0
      if (!cell.future && cell.focusMs > 0) {
        const ratio = cell.focusMs / scale
        if (ratio <= 0.25) level = 1
        else if (ratio <= 0.55) level = 2
        else if (ratio <= 0.85) level = 3
        else level = 4
      }
      return { ...cell, level }
    }),
  )

  return { weeks, monthLabels, totalFocusMs, activeDays }
}

export function buildBarBuckets(entries: SessionEntry[], range: ChartRange, now: number): BarBucket[] {
  const byDay = aggregateByDay(entries)
  const today = new Date(now)
  today.setHours(12, 0, 0, 0)

  if (range === '7d' || range === '30d') {
    const count = range === '7d' ? 7 : 30
    const buckets: BarBucket[] = []
    for (let i = count - 1; i >= 0; i--) {
      const date = new Date(today)
      date.setDate(today.getDate() - i)
      const key = dayKeyFromDate(date)
      const agg = byDay.get(key)
      const monthName = MONTHS_SHORT[date.getMonth()]
      const label = range === '7d'
        ? DAYS_SHORT[date.getDay()]
        : (i === 0 || i === count - 1 || i % 6 === 0 ? `${monthName} ${date.getDate()}` : '')
      buckets.push({
        key,
        label,
        detailLabel: `${DAYS_SHORT[date.getDay()]}, ${monthName} ${date.getDate()}`,
        focusMs: agg?.focusMs ?? 0,
        breakMs: agg?.breakMs ?? 0,
        focusCount: agg?.focusCount ?? 0,
        breakCount: agg?.breakCount ?? 0,
      })
    }
    return buckets
  }

  // Monthly aggregation for '1y' and 'all'
  const byMonth = new Map<string, { focusMs: number; breakMs: number; focusCount: number; breakCount: number }>()
  for (const agg of byDay.values()) {
    const key = agg.key.slice(0, 7)
    let m = byMonth.get(key)
    if (!m) {
      m = { focusMs: 0, breakMs: 0, focusCount: 0, breakCount: 0 }
      byMonth.set(key, m)
    }
    m.focusMs += agg.focusMs
    m.breakMs += agg.breakMs
    m.focusCount += agg.focusCount
    m.breakCount += agg.breakCount
  }

  let startYear = today.getFullYear()
  let startMonth = today.getMonth() - 11
  if (range === 'all') {
    if (entries.length > 0) {
      const first = new Date(entries[0].endedAt)
      startYear = first.getFullYear()
      startMonth = first.getMonth()
      // Ensure at least 6 months are displayed for clean visual proportions
      const totalMonths = (today.getFullYear() - startYear) * 12 + (today.getMonth() - startMonth) + 1
      if (totalMonths < 6) {
        startYear = today.getFullYear()
        startMonth = today.getMonth() - 5
      }
    } else {
      startMonth = today.getMonth() - 5
    }
  }

  const startDate = new Date(startYear, startMonth, 1, 12)
  const totalMonths = (today.getFullYear() - startDate.getFullYear()) * 12 + (today.getMonth() - startDate.getMonth()) + 1

  // If 'all' spans > 24 months, aggregate by year so bars stay legible
  if (range === 'all' && totalMonths > 24) {
    const startY = startDate.getFullYear()
    const endY = today.getFullYear()
    const buckets: BarBucket[] = []
    for (let y = startY; y <= endY; y++) {
      let focusMs = 0, breakMs = 0, focusCount = 0, breakCount = 0
      for (let m = 0; m < 12; m++) {
        const key = `${y}-${String(m + 1).padStart(2, '0')}`
        const agg = byMonth.get(key)
        if (agg) {
          focusMs += agg.focusMs
          breakMs += agg.breakMs
          focusCount += agg.focusCount
          breakCount += agg.breakCount
        }
      }
      buckets.push({
        key: String(y),
        label: String(y),
        detailLabel: `Year ${y}`,
        focusMs,
        breakMs,
        focusCount,
        breakCount,
      })
    }
    return buckets
  }

  const buckets: BarBucket[] = []
  for (let i = 0; i < totalMonths; i++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth() + i, 1, 12)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const agg = byMonth.get(key)
    const showLabel = totalMonths <= 14 || i % 2 === 0 || i === totalMonths - 1
    buckets.push({
      key,
      label: showLabel ? MONTHS_SHORT[d.getMonth()] : '',
      detailLabel: `${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`,
      focusMs: agg?.focusMs ?? 0,
      breakMs: agg?.breakMs ?? 0,
      focusCount: agg?.focusCount ?? 0,
      breakCount: agg?.breakCount ?? 0,
    })
  }
  return buckets
}

export function buildHourlyRhythm(entries: SessionEntry[]): HourBucket[] {
  const hours: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({ hour, focusMs: 0, focusCount: 0 }))
  for (const e of entries) {
    if (e.mode !== 'focus') continue
    const spans = entrySpans(e)
    const touchedHours = new Set<number>()
    for (const [start, end] of spans) {
      let cursor = start
      while (cursor < end) {
        const d = new Date(cursor)
        const h = d.getHours()
        const nextHour = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h + 1, 0, 0, 0).getTime()
        const sliceEnd = nextHour > cursor ? Math.min(end, nextHour) : end
        if (sliceEnd <= cursor) break
        hours[h].focusMs += sliceEnd - cursor
        touchedHours.add(h)
        cursor = sliceEnd
      }
    }
    for (const h of touchedHours) {
      hours[h].focusCount++
    }
  }
  return hours
}

export function buildTagBreakdown(entries: SessionEntry[]): TagAggregate[] {
  const map = new Map<string, { tag: string; focusMs: number; focusCount: number; untagged?: boolean }>()
  let totalFocusMs = 0
  let hasTagged = false
  for (const e of entries) {
    if (e.mode !== 'focus') continue
    totalFocusMs += e.durationMs
    const clean = e.tag?.trim()
    if (clean) hasTagged = true
    const key = clean ? clean.toLowerCase() : '__untagged__'
    let agg = map.get(key)
    if (!agg) {
      agg = { tag: clean || 'Untagged', focusMs: 0, focusCount: 0, ...(clean ? {} : { untagged: true }) }
      map.set(key, agg)
    }
    agg.focusMs += e.durationMs
    agg.focusCount++
  }
  if (!hasTagged || totalFocusMs <= 0) return []
  return Array.from(map.values())
    .sort((a, b) => {
      if (Boolean(a.untagged) !== Boolean(b.untagged)) return a.untagged ? 1 : -1
      return b.focusMs - a.focusMs
    })
    .map(item => ({ ...item, share: item.focusMs / totalFocusMs }))
}

export function formatDayDate(date: Date): string {
  return `${DAYS_SHORT[date.getDay()]}, ${MONTHS_SHORT[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
}

export function formatEntryTimestamp(ts: number): string {
  const d = new Date(ts)
  const month = MONTHS_SHORT[d.getMonth()]
  const day = d.getDate()
  const hours = d.getHours()
  const mins = String(d.getMinutes()).padStart(2, '0')
  const suffix = hours >= 12 ? 'pm' : 'am'
  const h12 = hours % 12 || 12
  return `${month} ${day} · ${h12}:${mins}${suffix}`
}
