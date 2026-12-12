import React, { useLayoutEffect, useState } from 'react'
import { formatDurationCompact, formatHoursShort, type OrderId, type WizardProfile } from './lore'

export function OrderSigil({ order, size = 14 }: { order: OrderId; size?: number }) {
  return (
    <svg
      className={'order-sigil order-' + order}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path d="M8 1.2 9.65 6.35 14.8 8 9.65 9.65 8 14.8 6.35 9.65 1.2 8 6.35 6.35Z" fill="currentColor" />
      <circle cx="8" cy="8" r="1.45" className="sigil-core" />
    </svg>
  )
}

type Props = {
  covered: boolean
  profile: WizardProfile
  onOpen: () => void
}

export function WizardStatus({ profile, onOpen, covered }: Props) {
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const open = !covered && (hover || focused) && !dismissed

  // Modal dismissal restores keyboard focus. Only a fresh interaction should reopen the tip.
  useLayoutEffect(() => {
    if (!covered) return
    setHover(false)
    setFocused(false)
    setDismissed(true)
  }, [covered])

  useLayoutEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setDismissed(true) }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [open])

  const { level, order, nextOrder, focusHours, nextLevelHours, levelProgress, epithet } = profile
  const toNextLevelMs = Math.max(0, (nextLevelHours - focusHours) * 3_600_000)
  const toNextOrderMs = nextOrder ? Math.max(0, (nextOrder.minHours - focusHours) * 3_600_000) : 0
  const label = `Level ${level} ${order.name}${epithet ? ', ' + epithet.name : ''}, ${formatHoursShort(focusHours)} focused. Open Chronicle.`

  return (
    <div
      className="wizard-bar-wrap"
      onMouseMove={() => { if (!hover && !covered) { setHover(true); setDismissed(false) } }}
      onMouseLeave={() => setHover(false)}
    >
      <button
        type="button"
        className={'wizard-bar order-' + order.id}
        aria-label={label}
        onClick={onOpen}
        onFocus={() => { if (!dismissed && !covered) setFocused(true) }}
        onBlur={() => { setFocused(false); if (!covered) setDismissed(false) }}
      >
        <span className="wizard-row">
          <span className="wizard-identity">
            <OrderSigil order={order.id} size={13} />
            <span className="wizard-level">Lv.&nbsp;{level}</span>
            <span className="wizard-sep" aria-hidden="true">·</span>
            <span className="wizard-order">{order.name}</span>
            {epithet && <span className="wizard-epithet">· {epithet.shortName}</span>}
          </span>
          <span className="wizard-hours">{formatHoursShort(focusHours)}</span>
        </span>
        <span className="wizard-track" aria-hidden="true">
          <span className="wizard-fill" style={{ width: Math.round(levelProgress * 1000) / 10 + '%' }} />
        </span>
      </button>
      {open && (
        <div className="wizard-tip" aria-hidden="true">
          <div className="wizard-tip-title">
            {order.name} <span className="wizard-tip-elvish">· {order.elvish}</span>
          </div>
          {epithet && <div className="wizard-tip-epithet">{epithet.name}</div>}
          <div className="wizard-tip-meta">
            {formatDurationCompact(toNextLevelMs)} to Lv. {level + 1}
            {nextOrder ? ` · ${formatDurationCompact(toNextOrderMs)} to ${nextOrder.name}` : ' · Highest order attained'}
          </div>
          <div className="wizard-tip-hint">Open Chronicle</div>
        </div>
      )}
    </div>
  )
}
