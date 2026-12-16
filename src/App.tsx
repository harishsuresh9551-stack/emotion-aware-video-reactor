import { useEffect, useRef, useState } from 'react'
import { Aperture, Clapperboard, Focus, History, LayoutGrid, Settings2, ShieldCheck, Video, VideoOff } from 'lucide-react'
import { useReducedMotion } from 'framer-motion'
import { AlarmAudio } from './alarm'
import { AlertnessMonitor, defaultSettings, type Settings } from './ai/alertness'
import { EXPRESSIONS, type FrameResult } from './ai/types'
import { useCamera } from './ai/useCamera'
import { useSession } from './session'
import { ExpressionPanel, SessionStats, Timeline } from './ui/Analytics'
import { AlarmDialog, HistoryDialog, SettingsDialog } from './ui/Dialogs'
import { AlertnessPanel, CameraPanel } from './ui/Monitor'
import Player, { type LocalVideo } from './ui/Player'
import { Brand, IconButton } from './ui/primitives'

type ViewMode = 'studio' | 'focus' | 'cinema'
const MODES = [
  { id: 'studio', label: 'Studio', icon: LayoutGrid },
  { id: 'focus', label: 'Focus', icon: Focus },
  { id: 'cinema', label: 'Cinema', icon: Clapperboard },
] as const

function readSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem('sentience.settings') || '{}') as Partial<Settings>
    const bound = (value: unknown, fallback: number, min: number, max: number) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
    const alarmSeconds = bound(saved.alarmSeconds, 5, 1, 20)
    return {
      sensitivity: bound(saved.sensitivity, 55, 0, 100),
      warningSeconds: bound(saved.warningSeconds, Math.min(2, alarmSeconds - 0.5), 0.5, alarmSeconds - 0.5),
      alarmSeconds,
      volume: bound(saved.volume, 65, 0, 100),
      sound: saved.sound === 'Siren' || saved.sound === 'Chime' ? saved.sound : 'Pulse',
      reducedMotion: saved.reducedMotion === true,
      pauseOnAbsence: saved.pauseOnAbsence === true,
      showLandmarks: saved.showLandmarks !== false,
    }
  } catch {
    return defaultSettings
  }
}

export default function App() {
  const [settings, setSettings] = useState(readSettings)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const [view, setView] = useState<ViewMode>('studio')
  const [sheet, setSheet] = useState<'settings' | 'history' | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [cameraAttempt, setCameraAttempt] = useState(0)
  const [file, setFile] = useState<LocalVideo | null>(null)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [soundError, setSoundError] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(false)
  const monitor = useRef(new AlertnessMonitor())
  const audio = useRef(new AlarmAudio())
  const [alert, setAlert] = useState(() => monitor.current.gap())
  const videoRef = useRef<HTMLVideoElement>(null)
  const cameraRef = useRef<HTMLVideoElement>(null)
  const captured = useRef<{ timestamp: number; url: string | null; time: number; playing: boolean } | null>(null)
  const prefersStill = useReducedMotion()
  const still = settings.reducedMotion || Boolean(prefersStill)
  const { display, storageError, begin, finish, send } = useSession()

  function capture(timestamp: number) {
    const video = videoRef.current
    captured.current = { timestamp, url: file?.url ?? null, time: video?.currentTime ?? 0, playing: Boolean(video && !video.paused && !video.seeking) }
  }

  function onFrame(frame: FrameResult) {
    const media = videoRef.current
    const isPlaying = Boolean(media && !media.paused)
    const next = monitor.current.update(frame.metrics, frame.timestamp, settingsRef.current, isPlaying)
    setAlert(next)
    const snapshot = captured.current?.timestamp === frame.timestamp ? captured.current : null
    const correctVideo = snapshot?.url === (file?.url ?? null)
    const position = snapshot?.time ?? media?.currentTime ?? 0
    const eventTime = file ? position : display?.monitoredSeconds ?? 0

    if (next.alarmStarted) {
      media?.pause()
      setSheet(null)
      setNotice('Paused by the wake-up alarm')
      audio.current.start(() => settingsRef.current)
      send({ time: file ? media?.currentTime ?? 0 : eventTime, kind: 'alarm' }, frame.timestamp, duration)
    }
    if (next.absentPause) {
      media?.pause()
      setNotice('Paused while you were away. Press play to continue.')
      send({ time: media?.currentTime ?? 0, kind: 'absence' }, frame.timestamp, duration)
    }
    if (correctVideo && next.yawnStarted) send({ time: eventTime, kind: 'yawn' }, frame.timestamp, duration)
    if (correctVideo && frame.expressionSample && frame.probabilities && (!file || snapshot?.playing)) {
      const confidence = Math.max(...frame.probabilities)
      send({ time: eventTime, kind: 'expression', expression: EXPRESSIONS[frame.probabilities.indexOf(confidence)], confidence }, frame.timestamp, duration)
    }
  }

  const camera = useCamera(enabled, cameraRef, onFrame, () => setAlert(monitor.current.gap()), cameraAttempt, capture)
  const active = camera.status === 'live'
  const starting = enabled && camera.status !== 'error'
  const alarmActive = alert.level === 'alarm'
  const currentEvents = display?.video === (file?.name ?? null) ? display?.reactions ?? [] : []

  useEffect(() => {
    try { localStorage.setItem('sentience.settings', JSON.stringify(settings)) } catch { /* Settings remain active in memory. */ }
  }, [settings])

  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url) }, [file])
  useEffect(() => () => audio.current.dispose(), [])
  useEffect(() => {
    if (active) begin(file?.name ?? null, videoRef.current?.duration || 0)
    return () => { if (active) finish() }
  }, [active, file, begin, finish])

  function activate() {
    monitor.current = new AlertnessMonitor()
    setAlert(monitor.current.gap())
    setCameraAttempt((value) => value + 1)
    setEnabled(true)
  }

  function stop() {
    setEnabled(false)
    finish()
    audio.current.stop()
    monitor.current = new AlertnessMonitor()
    setAlert(monitor.current.gap())
  }

  function load(next: File) {
    videoRef.current?.pause()
    setFile({ name: next.name, url: URL.createObjectURL(next) })
    setTime(0)
    setDuration(0)
    setPlaying(false)
    setNotice(null)
  }

  function seek(position: number) {
    const video = videoRef.current
    if (!video || !duration) return
    video.currentTime = Math.max(0, Math.min(duration, position))
    setTime(video.currentTime)
  }

  async function enableSound() {
    try {
      const ready = await audio.current.unlock()
      setSoundEnabled(ready)
      setSoundError(!ready)
    } catch {
      setSoundEnabled(false)
      setSoundError(true)
    }
  }

  function dismiss() {
    audio.current.stop()
    monitor.current.dismiss()
    setAlert(monitor.current.gap())
  }

  return (
    <div className={'app mode-' + view + (still ? ' reduce-motion' : '')}>
      <header className="topbar">
        <Brand />
        <span className="brand-divider" />
        <span className="product-label">Emotion-Aware Video Reactor</span>
        <div className="topbar-end">
          <span className="privacy"><ShieldCheck size={15} /> Local processing</span>
          <button type="button" className={'button primary monitor-button' + (starting ? ' engaged' : '')}
            onClick={starting ? stop : activate}>
            {starting ? <VideoOff size={17} /> : <Video size={17} />}
            {starting ? 'Stop monitoring' : 'Start monitoring'}
          </button>
        </div>
      </header>

      <aside className="sidebar" aria-label="Workspace actions">
        <div className="rail-top">
          <IconButton icon={Aperture} label="Reactor Studio" className={view === 'studio' ? 'selected' : ''} onClick={() => setView('studio')} />
          <IconButton icon={History} label="Session history" onClick={() => setSheet('history')} />
          <IconButton icon={Settings2} label="Settings" onClick={() => setSheet('settings')} />
        </div>
        <span className="rail-indicator" title={active ? 'Monitoring active' : 'Monitoring offline'} aria-hidden="true"><i className={active ? 'online' : ''} /></span>
      </aside>

      <main className="workspace">
        <div className="workspace-heading">
          <div>
            <h1>Reactor Studio</h1>
            <p>Watch with real-time facial expression and alertness tracking.</p>
          </div>
          <div className="modes" role="group" aria-label="Viewing mode">
            {MODES.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}><Icon size={15} />{label}</button>)}
          </div>
        </div>

        {view === 'cinema' && camera.error && <p className="cinema-warning" role="alert">{camera.error}</p>}
        <div className="studio-grid">
          <Player videoRef={videoRef} file={file} onFile={load} time={time} duration={duration}
            playing={playing} locked={alarmActive} onTime={setTime} onDuration={setDuration} onPlayback={setPlaying}
            notice={file ? notice : null} onNotice={setNotice}
            warning={alert.level === 'warning' ? 'Eyes closed for ' + alert.closure.toFixed(1) + ' seconds' : null} />
          <div className="monitor-stack">
            <CameraPanel videoRef={cameraRef} {...camera} onStart={activate} showLandmarks={settings.showLandmarks} />
            <AlertnessPanel alert={alert} frame={camera.frame} soundEnabled={soundEnabled && audio.current.enabled}
              onSound={soundEnabled && audio.current.enabled ? () => setSheet('settings') : () => void enableSound()} />
            {soundError && <p className="inline-error" role="status">Audio could not be enabled. Try again in Settings.</p>}
          </div>
          {view === 'studio' && <>
            <Timeline events={currentEvents} time={file ? time : display?.monitoredSeconds ?? 0} duration={file ? duration : display?.monitoredSeconds ?? 0}
              onSeek={duration ? seek : undefined} />
            <ExpressionPanel probabilities={camera.frame?.probabilities ?? null} loading={active && camera.model.expressionLoading} still={still} />
            <SessionStats session={display} />
          </>}
        </div>
        {storageError && <p className="inline-error" role="status">Session history could not be saved on this device.</p>}
        <footer className="workspace-footer"><span><ShieldCheck size={13} /> Camera and video stay on your device</span><span>Designed and developed by HARISH SAI KRISHNAN S.</span></footer>
      </main>

      {sheet === 'settings' && !alarmActive && <SettingsDialog settings={settings} onSettings={setSettings} onClose={() => setSheet(null)}
        onCalibrate={() => { monitor.current.resetCalibration(); setAlert(monitor.current.gap()) }} canCalibrate={active}
        soundReady={soundEnabled && audio.current.enabled} onEnableSound={() => void enableSound()} onPreview={() => audio.current.preview(settings.sound, settings.volume)} />}
      {sheet === 'history' && !alarmActive && <HistoryDialog activeId={active ? display?.id : undefined} onClose={() => setSheet(null)} />}
      {alarmActive && <AlarmDialog onDismiss={dismiss} hasVideo={Boolean(file)} soundEnabled={soundEnabled && audio.current.enabled && settings.volume > 0} still={still} />}
    </div>
  )
}
