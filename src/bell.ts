import bellUrl from '../assets/bronze-bell.wav'

// A window can play audio only after a user gesture. The window that advances
// the timer may be different from the window with permission to ring.
const requestKey = 'palantir.bell.request'
const playedKey = 'palantir.bell.played'
let context: AudioContext | undefined
let recording: Promise<AudioBuffer> | undefined
let lastPlayed: number | undefined

type BellPayload =
  | { action: 'preview' }
  | { action: 'requestNotifications' }
  | { action?: 'ring'; end: number; sound: boolean; notify: boolean; title?: string; body?: string }

type BellReply = { played?: boolean; notified?: boolean; duplicate?: boolean; granted?: boolean; status?: string }
type BellBridge = { postMessage(payload: BellPayload): Promise<BellReply> }

function getBellBridge(): BellBridge | undefined {
  return (window as Window & {
    webkit?: { messageHandlers?: { palantirBell?: BellBridge } }
  }).webkit?.messageHandlers?.palantirBell
}

export function prepareBell() {
  if (getBellBridge() || typeof AudioContext === 'undefined') return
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

export async function previewBell(): Promise<boolean> {
  const bridge = getBellBridge()
  if (bridge) {
    try {
      const reply = await bridge.postMessage({ action: 'preview' })
      return Boolean(reply?.played)
    } catch {
      return false
    }
  }
  prepareBell()
  const audio = context
  if (!audio || !recording) return false
  try {
    if (audio.state !== 'running') await audio.resume()
    const buffer = await recording
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.connect(audio.destination)
    source.start()
    return true
  } catch {
    return false
  }
}

export async function requestNotificationPermission(): Promise<'authorized' | 'denied' | 'unavailable'> {
  const bridge = getBellBridge()
  if (bridge) {
    try {
      const reply = await bridge.postMessage({ action: 'requestNotifications' })
      if (reply?.granted || reply?.status === 'authorized') return 'authorized'
      if (reply?.status === 'unavailable') return 'unavailable'
      return 'denied'
    } catch {
      return 'unavailable'
    }
  }
  if (typeof Notification === 'undefined') return 'unavailable'
  if (Notification.permission === 'granted') return 'authorized'
  if (Notification.permission === 'denied') return 'denied'
  try {
    const perm = await Notification.requestPermission()
    return perm === 'granted' ? 'authorized' : 'denied'
  } catch {
    return 'unavailable'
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

export function requestBell(end: number, options?: { sound?: boolean; notify?: boolean; title?: string; body?: string }) {
  if (!recent(end)) return
  const sound = options?.sound ?? false
  const notify = options?.notify ?? false
  if (!sound && !notify) return

  const bridge = getBellBridge()
  if (bridge) {
    if (lastPlayed === end) return
    lastPlayed = end
    void bridge.postMessage({
      action: 'ring',
      end,
      sound,
      notify,
      title: options?.title ?? 'palantir',
      body: options?.body ?? '',
    }).catch(() => {
      if (sound) void playOnce(end).catch(() => {})
    })
    return
  }

  if (notify && typeof Notification !== 'undefined' && Notification.permission === 'granted' && options?.body) {
    try { new Notification(options.title ?? 'palantir', { body: options.body }) } catch { /* ignore */ }
  }
  if (!sound) return
  try { localStorage.setItem(requestKey, String(end)) } catch { /* Play locally. */ }
  void playOnce(end).catch(() => {})
}

export function listenForBell() {
  if (getBellBridge()) return () => {}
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
