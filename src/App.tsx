import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Activity, Bell, BookOpen, ChevronRight, CircleDot, Clock3, Crosshair, Eye, History, ScanFace, Settings2, ShieldCheck, TriangleAlert, Video, VideoOff } from 'lucide-react'
import { useReducedMotion } from 'framer-motion'
import { AlarmAudio } from './alarm'
import { AlertnessMonitor, defaultSettings, type Settings } from './ai/alertness'
import { AttentionMonitor, REASON } from './ai/attention'
import { EXPRESSIONS, type FrameResult, type Mode, type TrackingIssue } from './ai/types'
import { useCamera } from './ai/useCamera'
import { useStudy } from './study'
import { CameraPanel } from './ui/Monitor'
import { Dialog } from './ui/MonitorDialogs'
import { Brand, formatTime } from './ui/primitives'

const Orb = lazy(() => import('./ui/Orb'))
const MODES = [
  { id: 'expression', label: 'Expression', icon: ScanFace, title: 'Expression monitor', description: 'Live facial landmarks and expression classification.' },
  { id: 'study', label: 'Study', icon: BookOpen, title: 'Study monitor', description: 'Run a focus session with on-device distraction cues.' },
  { id: 'driving', label: 'Driving', icon: TriangleAlert, title: 'Driving simulation', description: 'Observe distraction and eye-closure warnings in a stationary setup.' },
] as const
const COLORS = ['#68efe4', '#bb93ff', '#efb66e', '#8baaff', '#f977a8', '#a2d98d', '#9e8cff', '#e872c2']
const EXPRESSION_LABELS = ['Neutral', 'Happy', 'Surprised', 'Sad', 'Angry', 'Disgust', 'Fearful', 'Contempt']
const DRIVING_ALARM = 3.001
type TimelineEvent = { id: number; at: number; label: string; tone: 'violet' | 'cyan' | 'red' }

function readSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem('sentience.settings') ?? '{}') as Partial<Settings>
    const bound = (value: unknown, fallback: number, min: number, max: number) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
    const alarmSeconds = bound(saved.alarmSeconds, 5, 2, 20)
    return {
      ...defaultSettings,
      sensitivity: bound(saved.sensitivity, 55, 0, 100),
      alarmSeconds,
      distractionSeconds: bound(saved.distractionSeconds, 3, 1.5, 20),
      warningSeconds: Math.min(2, alarmSeconds - 0.5),
      volume: bound(saved.volume, 65, 0, 100),
      sound: saved.sound === 'Siren' || saved.sound === 'Chime' ? saved.sound : 'Pulse',
      reducedMotion: saved.reducedMotion === true,
      showLandmarks: saved.showLandmarks !== false,
    }
  } catch { return defaultSettings }
}

export default function App() {
  const [settings, setSettings] = useState(readSettings)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const [mode, setMode] = useState<Mode>('expression')
  const [sheet, setSheet] = useState<'settings' | 'history' | 'calibration' | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [soundReady, setSoundReady] = useState(false)
  const [soundError, setSoundError] = useState(false)
  const [events, setEvents] = useState<TimelineEvent[]>([])
  const [distractions, setDistractions] = useState(0)
  const [drivingAcknowledged, setDrivingAcknowledged] = useState(false)
  const eyeMonitor = useRef(new AlertnessMonitor())
  const attentionMonitor = useRef(new AttentionMonitor())
  const audio = useRef(new AlarmAudio())
  const [eyes, setEyes] = useState(() => eyeMonitor.current.gap())
  const [attention, setAttention] = useState(() => attentionMonitor.current.gap())
  const [escalated, setEscalated] = useState(false)
  const escalation = useRef(false)
  const mutedEpisode = useRef(false)
  const lastExpression = useRef<number | null>(null)
  const eventId = useRef(0)
  const modeChanged = useRef(-Infinity)
  const startTime = useRef(0)
  const cameraRef = useRef<HTMLVideoElement>(null)
  const prefersStill = useReducedMotion()
  const still = settings.reducedMotion || Boolean(prefersStill)
  const study = useStudy()

  function log(label: string, tone: TimelineEvent['tone'] = 'cyan', timestamp = performance.now()) {
    const entry = { id: ++eventId.current, at: (timestamp - startTime.current) / 1000, label, tone }
    setEvents((current) => [entry, ...current].slice(0, 40))
  }

  function onGap(issue?: TrackingIssue) {
    audio.current.stop()
    eyeMonitor.current.dismiss()
    setEyes(eyeMonitor.current.gap(issue))
    setAttention(attentionMonitor.current.gap())
    escalation.current = mutedEpisode.current = false
    lastExpression.current = null
    setEscalated(false)
  }

  function onFrame(frame: FrameResult) {
    if (frame.timestamp < modeChanged.current) return
    if (mode === 'expression') {
      const scores = frame.probabilities
      const index = scores ? scores.indexOf(Math.max(...scores)) : -1
      if (!scores) lastExpression.current = null
      if (scores && frame.expressionSample && scores[index] >= 0.45 && index !== lastExpression.current) {
        lastExpression.current = index
        log(EXPRESSION_LABELS[index] + ' expression · ' + Math.round(scores[index] * 100) + '%', 'violet', frame.timestamp)
      }
      return
    }
    const current = mode === 'driving' ? { ...settings, warningSeconds: 1.5, alarmSeconds: DRIVING_ALARM } : { ...settings, alarmSeconds: Infinity }
    const nextEyes = eyeMonitor.current.update(frame.metrics, frame.timestamp, current, frame.issue)
    const nextAttention = attentionMonitor.current.update(frame, nextEyes, mode, settings.distractionSeconds)
    setEyes(nextEyes)
    setAttention(nextAttention)
    if (mode === 'study' && nextEyes.yawnStarted) log('Possible yawn', 'violet', frame.timestamp)
    if (nextAttention.started && nextAttention.reason) {
      log(REASON[nextAttention.reason], 'red', frame.timestamp)
      setDistractions((value) => value + 1)
      if (mode === 'study') study.recordDistraction()
      audio.current.preview(settings.sound, settings.volume)
    }
    if (nextEyes.alarmStarted && mode === 'driving') {
      log('Eye closure alarm', 'red', frame.timestamp)
      audio.current.start(() => settingsRef.current)
    }
    if (nextEyes.recovered || (nextEyes.level === 'alarm' && (frame.issue || !frame.metrics))) {
      audio.current.stop()
      eyeMonitor.current.dismiss()
      log(nextEyes.recovered ? 'Eyes reopened' : 'Alarm ended after tracking was lost', 'cyan', frame.timestamp)
    }
    if (!nextAttention.warning) mutedEpisode.current = false
    const escalate = mode === 'driving' && nextAttention.warning && !mutedEpisode.current &&
      nextAttention.duration >= settings.distractionSeconds + 2
    if (escalate !== escalation.current) {
      escalation.current = escalate
      setEscalated(escalate)
      if (escalate) {
        log('Distraction warning escalated', 'red', frame.timestamp)
        if (nextEyes.level !== 'alarm') audio.current.start(() => settingsRef.current)
      } else if (nextEyes.level !== 'alarm') audio.current.stop()
    }
  }

  const camera = useCamera(enabled && (mode !== 'driving' || drivingAcknowledged), cameraRef, onFrame, onGap, attempt, mode)
  const live = camera.status === 'live'
  const starting = enabled && camera.status !== 'error'
  const activeMode = MODES.find((item) => item.id === mode)!
  const scores = live && mode === 'expression' ? camera.frame?.probabilities ?? null : null
  const strongest = scores ? scores.indexOf(Math.max(...scores)) : -1
  const confidence = scores?.[strongest] ?? 0
  const confident = confidence >= 0.45
  const eyeAlarm = mode === 'driving' && eyes.level === 'alarm'
  const drivingStatus = !live ? 'Standby' : eyes.level === 'unreliable' ? 'Tracking limited' :
    eyes.level === 'absent' ? 'Face out of frame' : eyes.baseline && attention.calibrated ? 'Monitoring' : 'Calibrating'
  const warning = mode !== 'expression' && live && (eyeAlarm || attention.warning && attention.reason || eyes.closure >= 1.5)
    ? {
      title: eyeAlarm ? 'Eye closure alarm' : attention.warning && attention.reason ? REASON[attention.reason] : 'Eyes closed',
      detail: eyeAlarm || !attention.warning || attention.reason === 'eyes'
        ? eyes.closure.toFixed(1) + ' s of continuous closure'
        : attention.duration.toFixed(1) + ' s · ' + (escalated ? 'Escalated warning' : 'Sustained signal'),
      critical: eyeAlarm || escalated,
      dismiss: eyeAlarm || escalated ? () => {
        audio.current.stop()
        if (eyeAlarm) {
          eyeMonitor.current.dismiss()
          setEyes(eyeMonitor.current.gap())
        }
        mutedEpisode.current = true
        escalation.current = false
        setEscalated(false)
      } : undefined,
    } : null

  useEffect(() => {
    try { localStorage.setItem('sentience.settings', JSON.stringify(settings)) } catch { /* Settings remain available in this tab. */ }
  }, [settings])
  useEffect(() => () => audio.current.dispose(), [])

  async function unlock(preview = false) {
    try {
      const ready = await audio.current.unlock()
      setSoundReady(ready)
      setSoundError(!ready)
      if (ready && preview) audio.current.preview(settings.sound, settings.volume)
    } catch { setSoundError(true) }
  }

  function resetSignals() {
    modeChanged.current = performance.now()
    eyeMonitor.current = new AlertnessMonitor()
    attentionMonitor.current = new AttentionMonitor()
    onGap()
  }

  function activate() {
    if (mode === 'driving' && !drivingAcknowledged) return
    void unlock()
    resetSignals()
    startTime.current = performance.now()
    setEvents([])
    setDistractions(0)
    setAttempt((value) => value + 1)
    setEnabled(true)
    log('Monitoring started')
  }

  function pause() {
    setEnabled(false)
    for (const track of (cameraRef.current?.srcObject as MediaStream | null)?.getTracks() ?? []) track.stop()
    onGap()
    log('Monitoring paused')
  }

  function switchMode(next: Mode) {
    if (next === mode) return
    if (mode === 'study' && study.running) study.pause()
    if (next === 'driving') {
      if (enabled) pause()
      setDrivingAcknowledged(false)
    }
    resetSignals()
    setMode(next)
    setEvents([])
    setDistractions(0)
    startTime.current = performance.now()
  }

  function openCalibration() {
    resetSignals()
    setSheet('calibration')
  }

  function setting<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((previous) => ({ ...previous, [key]: value }))
  }

  return <div className={still ? 'app reduce-motion' : 'app'}>
    <header className="topbar">
      <div className="top-inner">
        <Brand />
        <span className="privacy"><ShieldCheck size={15} /> On-device inference</span>
        <div className="header-actions">
          <button type="button" className="icon-button" aria-label="Settings" title="Settings" onClick={() => setSheet('settings')}><Settings2 size={19} /></button>
          <button type="button" className="button primary" onClick={starting ? pause : activate} disabled={mode === 'driving' && !drivingAcknowledged}>
            {starting ? <VideoOff size={16} /> : <Video size={16} />}{starting ? 'Pause monitoring' : 'Start monitoring'}
          </button>
        </div>
      </div>
    </header>

    <main>
      <nav className="modes" aria-label="Monitoring mode">
        {MODES.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={mode === id} onClick={() => switchMode(id)}>
          <Icon size={17} />{label}<span className="mode-dot" />
        </button>)}
      </nav>

      <div className="page-heading">
        <div><h1>{activeMode.title}</h1><p>{activeMode.description}</p></div>
        {mode !== 'expression' && <button type="button" className="button outline" disabled={!live} onClick={openCalibration}><Crosshair size={16} /> Calibrate gaze</button>}
      </div>

      {mode === 'driving' && <section className="driving-notice" aria-label="Experimental driving safety limitations">
        <TriangleAlert size={20} /><div><strong>Experimental · stationary or simulated use only</strong>
        <p>Webcam tracking can miss hazards and lose visibility. Do not rely on SENTIENCE as a vehicle safety system.</p>
        <label><input type="checkbox" checked={drivingAcknowledged} onChange={(event) => {
          if (!event.target.checked && enabled) pause()
          setDrivingAcknowledged(event.target.checked)
        }} /> I’m in a stationary or simulated environment.</label></div>
      </section>}

      <div className="monitor-layout">
        <div className="visual-stack">
          <CameraPanel videoRef={cameraRef} {...camera} warning={warning} onStart={activate}
            startDisabled={mode === 'driving' && !drivingAcknowledged} showLandmarks={settings.showLandmarks} still={still} showExpressionError={mode === 'expression'} />
          {mode !== 'expression' && <section className="telemetry" aria-label="Live attention indicators">
            <div><span>Head position</span><strong>{attention.head ?? '—'}</strong></div>
            <div><span>Vertical gaze</span><strong>{attention.gaze ?? '—'}</strong></div>
            <div><span>Eye closure</span><strong>{eyes.openness === null ? '—' : eyes.closure.toFixed(1) + ' s'}</strong></div>
            <div><span>{mode === 'study' ? 'Possible yawn' : 'Eye openness'}</span><strong>{eyes.openness === null ? '—' : mode === 'study' ? eyes.yawning ? 'Detected' : 'Clear' : Math.round(eyes.openness) + '%'}</strong></div>
          </section>}
          {mode !== 'expression' && live && (!attention.calibrated || !eyes.baseline) && <div className="calibration-banner">
            <Crosshair size={17} /><span>Look at the center of your screen with your head straight and eyes open to calibrate.</span>
            <progress aria-label="Calibration progress" max={1} value={Math.min(attention.progress, eyes.progress)} />
          </div>}
        </div>

        {mode === 'expression' ? <section className="panel expression-panel" aria-label="Expression analysis">
          <div className="panel-header"><h2><CircleDot size={17} /> Expression signal</h2><span className="small-label">FER+</span></div>
          <div className="orb-stage">
            <Suspense fallback={<div className="orb-canvas" />}><Orb expression={confident ? strongest : -1} confidence={confidence} still={still} /></Suspense>
          </div>
          <div className="prediction"><h2>{confident ? EXPRESSION_LABELS[strongest] : scores ? 'Low confidence' : 'Awaiting signal'}</h2>
            <p>{scores ? Math.round(confidence * 100) + '% model confidence' : live && camera.model.expressionLoading ? 'Loading expression model' : 'Enable the camera to classify expressions.'}</p></div>
          <div className="distribution"><h3>Expression distribution</h3>
            <ul aria-label="Expression probabilities">
              {EXPRESSIONS.map((expression, index) => <li key={expression}>
                <span>{EXPRESSION_LABELS[index]}</span><span className="bar" aria-hidden="true"><i style={{ width: (scores?.[index] ?? 0) * 100 + '%', background: COLORS[index] }} /></span>
                <span>{scores ? Math.round(scores[index] * 100) + '%' : '—'}</span>
              </li>)}
            </ul>
          </div>
          <p className="expression-note">Estimates visible facial expressions. These predictions cannot determine how someone feels.</p>
        </section> : mode === 'study' ? <section className="panel task-panel" aria-label="Study dashboard">
          <div className="panel-header"><h2><Clock3 size={17} /> Pomodoro</h2><button type="button" className="icon-button" aria-label="Focus history" title="Focus history" onClick={() => setSheet('history')}><History size={18} /></button></div>
          <div className="timer-display"><span>{study.phase} block</span><strong role="timer">{formatTime(study.remaining)}</strong></div>
          <div className="timer-buttons">
            <button type="button" className="button primary" onClick={study.running ? study.pause : study.start}>{study.running ? 'Pause timer' : study.elapsed ? 'Resume timer' : 'Start timer'}</button>
            <button type="button" className="button outline" onClick={study.finish}>{study.phase === 'Break' ? 'End break' : 'Finish focus'}</button>
          </div>
          <div className="readouts">
            <div><span>Focus session duration</span><strong>{study.phase === 'Focus' ? formatTime(study.elapsed) : '00:00'}</strong></div>
            <div><span>Focus distractions</span><strong>{study.count}</strong></div>
            <div><span>Monitoring distractions</span><strong>{distractions}</strong></div>
            <div><span>Phone detector</span><strong>{camera.frame?.phone ? Math.round(camera.frame.phone.confidence * 100) + '% · Visible' : !live ? 'Standby' : camera.model.phone === 'error' ? 'Unavailable' : camera.model.phone === 'ready' ? 'No phone seen' : 'Loading'}</strong></div>
          </div>
          {(soundError || settings.volume === 0) && <p className="task-note" role="status">{settings.volume === 0 ? 'Alarm volume is muted in Settings.' : 'Audio is unavailable. Use Settings to try again.'}</p>}
          <p className="task-note">A downward gaze and a visible phone can indicate possible phone distraction.</p>
        </section> : <section className="panel task-panel" aria-label="Driving dashboard">
          <div className="panel-header"><h2><Activity size={17} /> Warning status</h2><span className="small-label experimental">Experimental</span></div>
          <div className={'driving-status' + (warning ? ' danger' : '')}><Eye size={36} /><strong>{warning?.title ?? drivingStatus}</strong></div>
          <div className="readouts">
            <div><span>Eye closure alarm</span><strong>Over 3 s</strong></div>
            <div><span>Distraction warning</span><strong>{settings.distractionSeconds} s</strong></div>
            <div><span>Repeated warning</span><strong>{settings.distractionSeconds + 2} s</strong></div>
            <div><span>Sustained distractions</span><strong>{distractions}</strong></div>
          </div>
          <button type="button" className="button outline sound-control" onClick={() => void unlock(true)}><Bell size={16} />{soundReady ? 'Test alarm sound' : 'Enable alarm sound'}</button>
          {(soundError || settings.volume === 0) && <p className="task-note" role="status">{settings.volume === 0 ? 'Alarm volume is muted in Settings.' : 'Audio is unavailable. Try enabling it again.'}</p>}
        </section>}
      </div>

      <section className="panel timeline" aria-label="Live AI event timeline">
        <div className="panel-header"><h2><Activity size={17} /> Live AI events</h2><span className="small-label">This session</span></div>
        {events.length ? <ol>{events.map((event) => <li key={event.id}><time>{formatTime(event.at)}</time><i className={event.tone} /><span>{event.label}</span></li>)}</ol>
          : <p className="timeline-empty"><ChevronRight size={14} /> Events appear when monitoring begins.</p>}
      </section>

      <footer><span><ShieldCheck size={14} /> Camera footage stays on this device and is never recorded.</span><span>Designed and developed by HARISH SAI KRISHNAN S.</span></footer>
    </main>

    {sheet === 'settings' && <Dialog title="Monitoring settings" onClose={() => setSheet(null)}>
      <div className="settings-fields">
        <label>Distraction warning <output>{settings.distractionSeconds} s</output><input type="range" min="1.5" max="20" step="0.5" value={settings.distractionSeconds} onChange={(event) => setting('distractionSeconds', Number(event.target.value))} /></label>
        <label>Eye-closure sensitivity <output>{settings.sensitivity}%</output><input type="range" min="0" max="100" value={settings.sensitivity} onChange={(event) => setting('sensitivity', Number(event.target.value))} /></label>
        <label>Alarm volume <output>{settings.volume}%</output><input type="range" min="0" max="100" value={settings.volume} onChange={(event) => setting('volume', Number(event.target.value))} /></label>
        <label>Alarm tone <select value={settings.sound} onChange={(event) => setting('sound', event.target.value as Settings['sound'])}><option>Pulse</option><option>Chime</option><option>Siren</option></select></label>
        <label className="check"><input type="checkbox" checked={settings.showLandmarks} onChange={(event) => setting('showLandmarks', event.target.checked)} /> Show facial landmarks</label>
        <label className="check"><input type="checkbox" checked={settings.reducedMotion} onChange={(event) => setting('reducedMotion', event.target.checked)} /> Reduce motion</label>
        <button type="button" className="button outline" onClick={() => void unlock(true)}><Bell size={16} /> Test alarm sound</button>
        {soundError && <p role="status">Audio could not be enabled.</p>}
      </div>
    </Dialog>}
    {sheet === 'history' && <Dialog title="Focus history" onClose={() => setSheet(null)}>
      {study.history.length ? <ol className="history-list">{study.history.map((entry, index) => <li key={entry.at + '-' + index}><time>{new Date(entry.at).toLocaleString()}</time><strong>{formatTime(entry.seconds)}</strong><span>{entry.distractions} {entry.distractions === 1 ? 'distraction' : 'distractions'}</span></li>)}</ol> : <p>No completed focus sessions yet.</p>}
      {study.storageError && <p role="status">The browser could not save focus history on this device.</p>}
    </Dialog>}
    {sheet === 'calibration' && <Dialog title="Gaze and eye calibration" onClose={() => setSheet(null)}>
      <ol className="calibration-steps"><li>Position your face in even light and look straight at the center of the screen.</li><li>Keep your head still and your eyes open while the app measures your baseline.</li><li>Return to monitoring after both measurements are ready.</li></ol>
      <progress aria-label="Wizard calibration progress" max={1} value={Math.min(eyes.progress, attention.progress)} />
      <p role="status">{!live ? 'Camera inactive' : eyes.baseline && attention.calibrated ? 'Calibration complete' : 'Measuring your center position and open eyes…'}</p>
      <button type="button" className="button primary" onClick={() => setSheet(null)}>{eyes.baseline && attention.calibrated ? 'Done' : 'Close wizard'}</button>
    </Dialog>}
  </div>
}
