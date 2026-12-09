import React, { useEffect, useRef, useState } from 'react'

type Action = 'status' | 'play' | 'pause' | 'previous' | 'next'
type Playback = { state: 'track'; title: string; artist: string; playing: boolean; artworkURL?: string }
  | { state: 'idle' | 'closed' | 'unavailable' | 'denied' }
type Bridge = { postMessage(action: Action): Promise<Playback> }
const bridge = (window as Window & {
  webkit?: { messageHandlers?: { palantirSpotify?: Bridge } }
}).webkit?.messageHandlers?.palantirSpotify
export const spotifyAvailable = Boolean(bridge)

function AlbumCover({ url }: { url: string }) {
  const [failed, setFailed] = useState(false)
  return failed ? null : <img className="album-cover" src={url} alt="" onError={() => setFailed(true)} />
}

export function SpotifyRow({ mini = false }: { mini?: boolean }) {
  const [playback, setPlayback] = useState<Playback>({ state: 'closed' })
  const [busy, setBusy] = useState(false)
  const command = useRef<(action: Action) => void>(() => {})

  useEffect(() => {
    if (!bridge) return
    const spotify = bridge
    let active = true
    let reading = false
    let controlling = false
    let revision = 0
    async function request(action: Action) {
      const poll = action === 'status'
      if (controlling || (poll && (reading || document.hidden))) return
      if (poll) reading = true
      else {
        controlling = true
        setBusy(true)
      }
      const current = ++revision
      try {
        const result = await spotify.postMessage(action)
        if (active && revision === current) setPlayback(result)
      } catch {
        if (active && revision === current) setPlayback({ state: 'unavailable' })
      } finally {
        if (poll) reading = false
        else {
          controlling = false
          if (active) setBusy(false)
        }
      }
    }
    command.current = request
    const refresh = () => { void request('status') }
    refresh()
    const timer = window.setInterval(refresh, 4000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  if (playback.state === 'closed' || playback.state === 'idle') return null
  if (playback.state !== 'track') {
    if (mini) return null
    return <p className="spotify-status" role="status">{playback.state === 'denied'
      ? 'Allow palantir to control Spotify in System Settings → Privacy & Security → Automation.'
      : 'Spotify is unavailable. Reconnecting…'}</p>
  }
  const description = [playback.title, playback.artist].filter(Boolean).join(' · ')
  const toggleLabel = playback.playing ? 'Pause Spotify' : 'Play Spotify'
  return <div className="spotify-row" role="group" aria-label="Spotify playback">
    {!mini && playback.artworkURL && <AlbumCover key={playback.artworkURL} url={playback.artworkURL} />}
    <div className="spotify-track" title={description}>
      <span className="spotify-title">{playback.title}</span>
      {!mini && playback.artist && <span className="spotify-artist">{playback.artist}</span>}
    </div>
    <span className="spotify-controls">
      <button type="button" aria-label="Previous Spotify track" title="Previous Spotify track" disabled={busy}
        onClick={() => command.current('previous')}><span aria-hidden="true">⏮︎</span></button>
      <button type="button" aria-label={toggleLabel} title={toggleLabel} disabled={busy}
        onClick={() => command.current(playback.playing ? 'pause' : 'play')}>
        <span aria-hidden="true">{playback.playing ? 'Ⅱ' : '▶︎'}</span>
      </button>
      <button type="button" aria-label="Skip Spotify track" title="Skip Spotify track" disabled={busy}
        onClick={() => command.current('next')}><span aria-hidden="true">⏭︎</span></button>
    </span>
  </div>
}
