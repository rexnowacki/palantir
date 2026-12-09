import React, { useLayoutEffect, useState } from 'react'

export function SessionProgress({ completed, total, focus }: { completed: number; total: number; focus: boolean }) {
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const open = (hover || focused) && !dismissed
  const text = completed + ' of ' + total + ' focus ' + (total === 1 ? 'session' : 'sessions') + ' complete'

  useLayoutEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setDismissed(true) }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [open])

  return <div className="progress" role="img" tabIndex={0} aria-label={text}
    onMouseEnter={() => { setHover(true); setDismissed(false) }} onMouseLeave={() => setHover(false)}
    onFocus={() => { setFocused(true); setDismissed(false) }} onBlur={() => setFocused(false)}>
    {Array.from({ length: total }, (_, i) =>
      <i key={i} className={i < completed ? 'done' : i === completed && focus ? 'current' : ''} />)}
    {open && <span className="progress-tip" aria-hidden="true">{text}</span>}
  </div>
}
