import { splitEntryByLocalDay } from './analytics'
import { dayKeyFromDate, localDayKey, type SessionEntry } from './history'

export type OrderId = 'initiate' | 'lore' | 'blue' | 'brown' | 'grey' | 'white' | 'maia'

export interface WizardOrder {
  id: OrderId
  name: string
  elvish: string
  minHours: number
  inscription: string
}

export const WIZARD_ORDERS: readonly WizardOrder[] = [
  {
    id: 'initiate',
    name: 'Shire-scholar',
    elvish: 'Perian',
    minHours: 0,
    inscription: 'A quiet lamp before the road goes ever on.',
  },
  {
    id: 'lore',
    name: 'Lore-master',
    elvish: 'Imladris',
    minHours: 10,
    inscription: 'Keeper of parchment and patient study in the Last Homely House.',
  },
  {
    id: 'blue',
    name: 'Blue Wizard',
    elvish: 'Ithryn Luin',
    minHours: 50,
    inscription: 'Wanderer of distant horizons, steadfast in unseen craft.',
  },
  {
    id: 'brown',
    name: 'Brown Wizard',
    elvish: 'Aiwendil',
    minHours: 150,
    inscription: 'Patient tender of slow-growing wisdom and living mastery.',
  },
  {
    id: 'grey',
    name: 'Grey Wizard',
    elvish: 'Mithrandir',
    minHours: 500,
    inscription: 'The Grey Pilgrim, tireless across long leagues of toil.',
  },
  {
    id: 'white',
    name: 'White Wizard',
    elvish: 'Head of the Council',
    minHours: 1000,
    inscription: 'Clothed in white, clear of sight and unshaken in purpose.',
  },
  {
    id: 'maia',
    name: 'Maia of Valinor',
    elvish: 'Ainur',
    minHours: 2000,
    inscription: 'Beyond the sundering seas, steward of the Secret Fire.',
  },
]

export interface Epithet {
  id: string
  name: string
  shortName: string
  lore: string
  reason: string
}

export interface WizardProfile {
  level: number
  focusMs: number
  breakMs: number
  focusHours: number
  focusCount: number
  breakCount: number
  levelStartHours: number
  nextLevelHours: number
  levelProgress: number // 0..1
  order: WizardOrder
  nextOrder: WizardOrder | null
  orderProgress: number // 0..1
  epithet: Epithet | null
  todayFocusMs: number
  todayFocusCount: number
  currentStreak: number
  longestStreak: number
  dailyAvgMs30d: number
  activeDays30d: number
  restRatio: number // breakMs / (focusMs + breakMs)
}

export function hoursForLevel(level: number): number {
  return ((level - 1) * level) / 2
}

export function levelFromHours(hours: number): number {
  if (hours <= 0) return 1
  return Math.floor((1 + Math.sqrt(1 + 8 * hours)) / 2)
}

export function computeStreaks(entries: SessionEntry[], now: number): { current: number; longest: number } {
  const days = new Set<string>()
  for (const e of entries) {
    if (e.mode === 'focus') {
      for (const slice of splitEntryByLocalDay(e)) days.add(slice.key)
    }
  }
  if (days.size === 0) return { current: 0, longest: 0 }

  const sorted = Array.from(days).sort()
  let longest = 1
  let run = 1
  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(sorted[i - 1] + 'T12:00:00')
    const curr = new Date(sorted[i] + 'T12:00:00')
    const diff = Math.round((curr.getTime() - prev.getTime()) / 86_400_000)
    if (diff === 1) {
      run++
      if (run > longest) longest = run
    } else if (diff > 1) {
      run = 1
    }
  }

  const today = new Date(now)
  today.setHours(12, 0, 0, 0)
  const todayKey = dayKeyFromDate(today)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const yesterdayKey = dayKeyFromDate(yesterday)

  let cursor: Date | null = null
  if (days.has(todayKey)) cursor = today
  else if (days.has(yesterdayKey)) cursor = yesterday

  let current = 0
  while (cursor && days.has(dayKeyFromDate(cursor))) {
    current++
    cursor.setDate(cursor.getDate() - 1)
  }

  return { current, longest }
}

function determineEpithet(entries: SessionEntry[], currentStreak: number, now: number): Epithet | null {
  const allFocus = entries.filter(e => e.mode === 'focus')
  if (allFocus.length < 3) return null

  const cutoff = now - 30 * 86_400_000
  const recentFocus = allFocus.filter(e => e.endedAt >= cutoff)
  const sample = recentFocus.length >= 3 ? recentFocus : allFocus
  const sampleStart = recentFocus.length >= 3 ? cutoff : 0
  const sampleBreaks = entries.filter(e => e.mode !== 'focus' && e.endedAt >= sampleStart)

  let nightCount = 0
  let dawnCount = 0
  let totalMinutes = 0
  for (const e of sample) {
    const endHour = new Date(e.endedAt).getHours()
    const startHour = new Date(e.startedAt).getHours()
    if (endHour >= 22 || endHour < 5) nightCount++
    if (startHour >= 5 && startHour < 9) dawnCount++
    totalMinutes += e.durationMs / 60_000
  }

  const count = sample.length
  const nightShare = nightCount / count
  const dawnShare = dawnCount / count
  const avgMinutes = totalMinutes / count
  const breakPerFocus = sampleBreaks.length / count

  if (currentStreak >= 14) {
    return {
      id: 'flame',
      name: 'Keeper of the Secret Fire',
      shortName: 'Secret Fire',
      lore: 'Tends the flame day after day without faltering.',
      reason: `${currentStreak}-day unbroken focus streak`,
    }
  }
  if (nightShare >= 0.45) {
    return {
      id: 'necromancer',
      name: 'Necromancer of Dol Guldur',
      shortName: 'Necromancer',
      lore: 'Draws deep lore from the silent hours after dusk.',
      reason: `${Math.round(nightShare * 100)}% of focus sessions kept late at night`,
    }
  }
  if (dawnShare >= 0.45) {
    return {
      id: 'dawn',
      name: 'Herald of Dawn',
      shortName: 'Dawn-watcher',
      lore: 'Keeps watch before the sun clears the Misty Mountains.',
      reason: `${Math.round(dawnShare * 100)}% of focus sessions begun at early light`,
    }
  }
  if (avgMinutes >= 45 && count >= 4) {
    return {
      id: 'delver',
      name: 'Deep-delver of Khazad-dûm',
      shortName: 'Deep-delver',
      lore: 'Delves into long, unbroken spans of concentration.',
      reason: `Averaging ${Math.round(avgMinutes)} min per focus session`,
    }
  }
  if (sampleBreaks.length >= 4 && breakPerFocus >= 0.45) {
    return {
      id: 'chronomancer',
      name: 'Chronomancer of the Glass',
      shortName: 'Chronomancer',
      lore: 'Commands both the hour of toil and the measure of rest.',
      reason: `Steady rhythm of ${sampleBreaks.length} completed breaks across ${count} focus sessions`,
    }
  }
  if (currentStreak >= 7) {
    return {
      id: 'flame',
      name: 'Keeper of the Secret Fire',
      shortName: 'Secret Fire',
      lore: 'Tends the flame day after day without faltering.',
      reason: `${currentStreak}-day unbroken focus streak`,
    }
  }
  if (avgMinutes <= 20 && count >= 5) {
    return {
      id: 'strider',
      name: 'Swift-strider',
      shortName: 'Swift-strider',
      lore: 'Crosses the leagues in keen, brisk bursts of focus.',
      reason: `Averaging ${Math.round(avgMinutes)} min per focus session`,
    }
  }
  return {
    id: 'wayfarer',
    name: 'Wayfarer of the Long Road',
    shortName: 'Wayfarer',
    lore: 'Walks the steady road, hour by quiet hour.',
    reason: 'Balanced focus pace across your chronicle',
  }
}

export function buildWizardProfile(entries: SessionEntry[], now = Date.now()): WizardProfile {
  let focusMs = 0
  let breakMs = 0
  let focusCount = 0
  let breakCount = 0
  let todayFocusMs = 0
  let todayFocusCount = 0
  let focusMs30d = 0
  const activeDays30dSet = new Set<string>()

  const todayKey = localDayKey(now)
  const cutoffDate = new Date(now)
  cutoffDate.setHours(12, 0, 0, 0)
  cutoffDate.setDate(cutoffDate.getDate() - 29)
  const cutoff30dKey = dayKeyFromDate(cutoffDate)

  for (const e of entries) {
    if (e.mode === 'focus') {
      focusMs += e.durationMs
      focusCount++
      const finishKey = localDayKey(e.endedAt)
      if (finishKey === todayKey) {
        todayFocusCount++
      }
      for (const slice of splitEntryByLocalDay(e)) {
        if (slice.key === todayKey) {
          todayFocusMs += slice.ms
        }
        if (slice.key >= cutoff30dKey && slice.key <= todayKey) {
          focusMs30d += slice.ms
          activeDays30dSet.add(slice.key)
        }
      }
    } else {
      breakMs += e.durationMs
      breakCount++
    }
  }

  const focusHours = focusMs / 3_600_000
  const level = levelFromHours(focusHours)
  const levelStartHours = hoursForLevel(level)
  const nextLevelHours = hoursForLevel(level + 1)
  const levelProgress = Math.max(0, Math.min(1, (focusHours - levelStartHours) / (nextLevelHours - levelStartHours)))

  let orderIndex = 0
  for (let i = 0; i < WIZARD_ORDERS.length; i++) {
    if (focusHours >= WIZARD_ORDERS[i].minHours) orderIndex = i
  }
  const order = WIZARD_ORDERS[orderIndex]
  const nextOrder = orderIndex + 1 < WIZARD_ORDERS.length ? WIZARD_ORDERS[orderIndex + 1] : null
  const orderProgress = nextOrder
    ? Math.max(0, Math.min(1, (focusHours - order.minHours) / (nextOrder.minHours - order.minHours)))
    : 1

  const streaks = computeStreaks(entries, now)
  const epithet = determineEpithet(entries, streaks.current, now)
  const activeDays30d = activeDays30dSet.size
  const dailyAvgMs30d = activeDays30d > 0 ? focusMs30d / activeDays30d : 0
  const totalMs = focusMs + breakMs
  const restRatio = totalMs > 0 ? breakMs / totalMs : 0

  return {
    level,
    focusMs,
    breakMs,
    focusHours,
    focusCount,
    breakCount,
    levelStartHours,
    nextLevelHours,
    levelProgress,
    order,
    nextOrder,
    orderProgress,
    epithet,
    todayFocusMs,
    todayFocusCount,
    currentStreak: streaks.current,
    longestStreak: streaks.longest,
    dailyAvgMs30d,
    activeDays30d,
    restRatio,
  }
}

export function formatDurationCompact(ms: number): string {
  const totalMinutes = Math.round(ms / 60_000)
  if (totalMinutes <= 0) return '0m'
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes}m`
  if (minutes === 0) return `${hours}h`
  return `${hours}h ${minutes}m`
}

export function formatHoursShort(hours: number): string {
  if (hours < 1) {
    const mins = Math.round(hours * 60)
    return `${mins}m`
  }
  if (hours >= 100) return `${Math.floor(hours).toLocaleString()}h`
  return `${hours.toFixed(1).replace(/\.0$/, '')}h`
}
