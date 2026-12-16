import { useEffect, useRef, useState } from 'react'
import { Aperture, BookOpen, Clapperboard, Focus, History, LayoutGrid, PanelLeftClose, PanelLeftOpen, Settings2, ShieldCheck, Video, VideoOff } from 'lucide-react'
import { useReducedMotion } from 'framer-motion'
import { AlarmAudio } from './alarm'
import { AlertnessMonitor, defaultSettings, type Settings } from './ai/alertness'
import { EXPRESSIONS, type FrameResult, type TrackingIssue } from './ai/types'
import { useCamera } from './ai/useCamera'
import type { SignalPoint } from './signals'
import { useSession } from './session'
import { ExpressionPanel, SessionStats, Timeline } from './ui/Analytics'
import { AlarmDialog, HistoryDialog, SettingsDialog } from './ui/Dialogs'
import { AlertnessPanel, CameraPanel } from './ui/Monitor'
import Player, { type LocalVideo } from './ui/Player'
import { Brand, IconButton } from './ui/primitives'
import { SessionReport } from './ui/SessionReport'
import { StudyPanel } from './ui/StudyPanel'

type ViewMode = 'studio' | 'focus' | 'study' | 'cinema'
const MODES = [
  { id: 'studio', label: 'Studio', icon: LayoutGrid },
  { id: 'focus', label: 'Focus', icon: Focus },
  { id: 'study', label: 'Study', icon: BookOpen },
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
  const [navExpanded, setNavExpanded] = useState(false)
  const [cinemaFullscreen, setCinemaFullscreen] = useState(false)
  const workspace = useRef<HTMLElement>(null)
  const wasCinemaFullscreen = useRef(false)
  const returnView = useRef<ViewMode>('studio')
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
  const captured = useRef(new Map<number, { url: string | null; time: number; playing: boolean }>())
  const signal = useRef<SignalPoint[]>([])
  const recovered = useRef(false)
  const prefersStill = useReducedMotion()
  const still = settings.reducedMotion || Boolean(prefersStill)
  const { display, storageError, begin, finish, reset, send, expression, observe } = useSession()

  function capture(timestamp: number) {
    const video = videoRef.current
    const frames = captured.current
    if (frames.size >= 30) frames.delete(frames.keys().next().value!)
    frames.set(timestamp, { url: file?.url ?? null, time: video?.currentTime ?? 0, playing: Boolean(video && !video.paused && !video.seeking) })
  }

  function updateSignal(next: ReturnType<AlertnessMonitor['gap']>, timestamp: number) {
    const points = signal.current
    const seconds = timestamp / 1000
    points.push({ seconds, value: next.openness })
    while (points.length > 1 && points[0].seconds < seconds - 12) points.shift()
    observe(next, timestamp)
    setAlert(next)
  }

  function onGap(issue?: TrackingIssue) {
    captured.current.clear()
    updateSignal(monitor.current.gap(issue), performance.now())
  }

  function onFrame(frame: FrameResult) {
    const media = videoRef.current
    const isPlaying = Boolean(media && !media.paused)
    const next = monitor.current.update(frame.metrics, frame.timestamp, settingsRef.current, isPlaying, frame.issue)
    updateSignal(next, frame.timestamp)
    const eventTime = captured.current.get(frame.timestamp)?.time ?? media?.currentTime ?? 0

    if (next.alarmStarted) {
      recovered.current = false
      media?.pause()
      setSheet(null)
      setNotice('Paused by the wake-up alarm')
      audio.current.start(() => settingsRef.current)
      send({ time: eventTime, kind: 'alarm', closureSeconds: next.closure }, frame.timestamp, duration)
    }
    if (next.recovered && !recovered.current) {
      recovered.current = true
      audio.current.stop()
      setNotice('Eyes reopened. Playback is ready to resume.')
    }
    if (next.drowsyStarted) send({ time: eventTime, kind: 'drowsy', closureSeconds: next.closure }, frame.timestamp, duration)
    if (next.absentPause) {
      media?.pause()
      setNotice('Paused while you were away. Press play to continue.')
      send({ time: media?.currentTime ?? 0, kind: 'absence' }, frame.timestamp, duration)
    }
    if (next.yawnStarted) send({ time: eventTime, kind: 'yawn' }, frame.timestamp, duration)
    if (frame.expressionSample && frame.probabilities) {
      const timestamp = frame.expressionTimestamp ?? frame.timestamp
      const source = captured.current.get(timestamp)
      if (!source || source.url !== (file?.url ?? null)) return
      expression(frame.probabilities)
      if (!file || source.playing) {
        const confidence = Math.max(...frame.probabilities)
        send({ time: source.time, kind: 'expression', expression: EXPRESSIONS[frame.probabilities.indexOf(confidence)], confidence }, timestamp, duration)
      }
    }
  }

  const camera = useCamera(enabled, cameraRef, onFrame, onGap, cameraAttempt, capture)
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
    const onFullscreen = () => {
      const fullscreen = document.fullscreenElement === workspace.current
      setCinemaFullscreen(fullscreen)
      if (!fullscreen && wasCinemaFullscreen.current) setView(returnView.current)
      wasCinemaFullscreen.current = fullscreen
    }
    document.addEventListener('fullscreenchange', onFullscreen)
    return () => document.removeEventListener('fullscreenchange', onFullscreen)
  }, [])
  useEffect(() => {
    if (active) begin(file?.name ?? null, videoRef.current?.duration || 0)
    return () => { if (active) finish() }
  }, [active, file, begin, finish])

  function activate() {
    monitor.current = new AlertnessMonitor()
    signal.current = []
    captured.current.clear()
    setAlert(monitor.current.gap())
    setCameraAttempt((value) => value + 1)
    setEnabled(true)
  }

  function stop() {
    setEnabled(false)
    finish()
    audio.current.stop()
    monitor.current = new AlertnessMonitor()
    signal.current = []
    captured.current.clear()
    setAlert(monitor.current.gap())
  }

  function load(next: File) {
    captured.current.clear()
    videoRef.current?.pause()
    reset()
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

  function resume() {
    dismiss()
    void videoRef.current?.play().then(() => setNotice(null)).catch(() => {
      setNotice('Press play to resume the video.')
    })
  }

  function selectView(next: ViewMode) {
    if (next === view) return
    if (next === 'cinema') {
      returnView.current = view
      if (workspace.current?.requestFullscreen && !document.fullscreenElement) {
        void workspace.current.requestFullscreen().catch(() => undefined)
      }
    } else if (document.fullscreenElement === workspace.current) {
      wasCinemaFullscreen.current = false
      void document.exitFullscreen().catch(() => undefined)
    }
    setView(next)
  }

  const navActions = [
    { label: 'Reactor Studio', icon: Aperture, action: () => selectView('studio'), selected: view === 'studio' },
    { label: 'Session history', icon: History, action: () => setSheet('history'), selected: sheet === 'history' },
    { label: 'Settings', icon: Settings2, action: () => setSheet('settings'), selected: sheet === 'settings' },
  ]

  return (
    <div className={'app mode-' + view + (navExpanded ? ' nav-expanded' : '') + (still ? ' reduce-motion' : '')}>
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

      <nav className="sidebar" aria-label="Workspace actions">
        <div className="rail-top" id="workspace-actions">
          {navActions.map(({ label, icon: Icon, action, selected }) => <button type="button" key={label} aria-label={label} title={label}
            className={'rail-link' + (selected ? ' selected' : '')} onClick={action}>
            <Icon size={17} strokeWidth={1.7} /><span>{label}</span>
          </button>)}
        </div>
        <IconButton icon={navExpanded ? PanelLeftClose : PanelLeftOpen} label={navExpanded ? 'Collapse navigation' : 'Expand navigation'}
          aria-controls="workspace-actions" aria-expanded={navExpanded} className="rail-toggle" onClick={() => setNavExpanded((value) => !value)} />
        <span className="rail-indicator" title={active ? 'Monitoring active' : 'Monitoring offline'} aria-hidden="true"><i className={active ? 'online' : ''} /></span>
      </nav>

      <main className="workspace" ref={workspace}>
        <div className="workspace-heading">
          <div>
            <h1>{view === 'focus' ? 'Focus' : view === 'study' ? 'Study' : view === 'cinema' ? 'Cinema' : 'Reactor Studio'}</h1>
            <p>{view === 'study' ? 'Watch, take notes, and time a study block.' : 'Private video playback with live facial and alertness signals.'}</p>
          </div>
          <div className="modes" role="group" aria-label="Viewing mode">
            {MODES.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={view === id} onClick={() => selectView(id)}><Icon size={15} />{label}</button>)}
          </div>
        </div>

        {view === 'cinema' && camera.error && <p className="cinema-warning" role="alert">{camera.error}</p>}
        <div className="studio-grid">
          <Player videoRef={videoRef} file={file} onFile={load} time={time} duration={duration}
            playing={playing} locked={alarmActive} onTime={setTime} onDuration={setDuration} onPlayback={setPlaying}
            notice={file ? notice : null} onNotice={setNotice} cinemaFullscreen={cinemaFullscreen}
            warning={alert.level === 'warning' || alert.level === 'drowsy' ? 'Eyes closed for ' + alert.closure.toFixed(1) + ' seconds' : null} />
          <div className="monitor-stack">
            <CameraPanel videoRef={cameraRef} {...camera} onStart={activate} showLandmarks={settings.showLandmarks} still={still} />
            <AlertnessPanel alert={alert} frame={camera.frame} signal={signal.current} soundEnabled={soundEnabled && audio.current.enabled}
              onSound={soundEnabled && audio.current.enabled ? () => setSheet('settings') : () => void enableSound()} />
            {soundError && <p className="inline-error" role="status">Audio could not be enabled. Try again in Settings.</p>}
          </div>
          {view === 'studio' && <>
            <Timeline events={currentEvents} time={file ? time : display?.monitoredSeconds ?? 0} duration={file ? duration : display?.monitoredSeconds ?? 0}
              onSeek={duration ? seek : undefined} />
            <ExpressionPanel probabilities={camera.frame?.probabilities ?? null} loading={active && camera.model.expressionLoading} still={still} />
            <SessionStats session={display} />
            <SessionReport session={display} />
          </>}
          <StudyPanel hidden={view !== 'study'} />
        </div>
        {storageError && <p className="inline-error" role="status">Session history could not be saved on this device.</p>}
        <footer className="workspace-footer"><span><ShieldCheck size={13} /> Camera and video stay on your device</span><span>Designed and developed by HARISH SAI KRISHNAN S.</span></footer>
      </main>

      {sheet === 'settings' && !alarmActive && <SettingsDialog settings={settings} onSettings={setSettings} onClose={() => setSheet(null)}
        onCalibrate={() => { monitor.current.resetCalibration(); setAlert(monitor.current.gap()) }} canCalibrate={active}
        soundReady={soundEnabled && audio.current.enabled} onEnableSound={() => void enableSound()} onPreview={() => audio.current.preview(settings.sound, settings.volume)} />}
      {sheet === 'history' && !alarmActive && <HistoryDialog activeId={active ? display?.id : undefined} onClose={() => setSheet(null)} />}
      {alarmActive && <AlarmDialog onDismiss={dismiss} onResume={resume} recovered={alert.recovered} hasVideo={Boolean(file)}
        soundEnabled={soundEnabled && audio.current.enabled && settings.volume > 0} still={still} />}
    </div>
  )
}
