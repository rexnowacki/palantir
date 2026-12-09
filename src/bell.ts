import bellUrl from '../assets/bronze-bell.wav'

// A window can play audio only after a user gesture. The window that advances
// the timer may be different from the window with permission to ring.
const requestKey = 'palantir.bell.request'
const playedKey = 'palantir.bell.played'
let context: AudioContext | undefined
let recording: Promise<AudioBuffer> | undefined
let lastPlayed: number | undefined

export function prepareBell() {
  if (typeof AudioContext === 'undefined') return
  context ??= new AudioContext()
  if (context.state !== 'running') void context.resume().catch(() => {})
  if (!recording) {
    const audio = context
    recording = fetch(bellUrl)
      .then(response => response.arrayBuffer())
      .then(data => audio.decodeAudioData(data))
    void recording.catch(() => { recording = undefined })
  }
}

function recent(end: number) {
  const overdue = Date.now() - end
  return overdue >= 0 && overdue < 15_000
}

async function playOnce(end: number) {
  const audio = context
  if (!recent(end) || audio?.state !== 'running' || !recording) return
  const buffer = await recording
  function play() {
    if (!audio || audio.state !== 'running' || !recent(end) || lastPlayed === end) return
    try {
      if (localStorage.getItem(playedKey) === String(end)) return
    } catch { /* In-memory deduplication still works in this window. */ }
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.connect(audio.destination)
    source.start()
    lastPlayed = end
    try { localStorage.setItem(playedKey, String(end)) } catch { /* Storage is optional. */ }
  }
  if (navigator.locks) await navigator.locks.request(playedKey, play)
  else play()
}

export function requestBell(end: number) {
  if (!recent(end)) return
  try { localStorage.setItem(requestKey, String(end)) } catch { /* Play locally. */ }
  void playOnce(end).catch(() => {})
}

export function listenForBell() {
  function receive(event: StorageEvent) {
    if (event.key === requestKey && event.newValue) void playOnce(Number(event.newValue)).catch(() => {})
  }
  window.addEventListener('click', prepareBell, true)
  window.addEventListener('keydown', prepareBell, true)
  window.addEventListener('storage', receive)
  return () => {
    window.removeEventListener('click', prepareBell, true)
    window.removeEventListener('keydown', prepareBell, true)
    window.removeEventListener('storage', receive)
  }
}
