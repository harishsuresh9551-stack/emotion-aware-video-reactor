import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BellRing, ChevronLeft, Eye, FolderClock, Play, ShieldCheck, Trash2, Volume2 } from 'lucide-react'
import { motion } from 'framer-motion'
import type { Settings } from '../ai/alertness'
import { deleteSession, listSessions, type Session } from '../session'
import { formatTime, IconButton, SheetHeading } from './primitives'
import { SessionStats, Timeline } from './Analytics'
import { SessionReport } from './SessionReport'

function Dialog({ label, className = '', onClose, children }: { label: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className={'dialog ' + className} aria-label={label} onCancel={(event) => {
    event.preventDefault()
    onClose()
  }} onClick={(event) => {
    if (event.target === event.currentTarget && !className.includes('alarm-dialog')) onClose()
  }}>{children}</dialog>
}

function Slider({ name, value, format, min, max, step = 1, onChange }: { name: string; value: number; format: (value: number) => string; min: number; max: number; step?: number; onChange: (value: number) => void }) {
  return <label className="setting-row"><span>{name}</span><output>{format(value)}</output>
    <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
  </label>
}

function Toggle({ name, value, onChange }: { name: string; value: boolean; onChange: (value: boolean) => void }) {
  return <label className="setting-toggle"><span>{name}</span><input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} /></label>
}

export function SettingsDialog({ settings, onSettings, onClose, onCalibrate, canCalibrate, soundReady, onEnableSound, onPreview }: {
  settings: Settings
  onSettings: (settings: Settings) => void
  onClose: () => void
  onCalibrate: () => void
  canCalibrate: boolean
  soundReady: boolean
  onEnableSound: () => void
  onPreview: () => void
}) {
  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => onSettings({ ...settings, [key]: value })
  const seconds = (value: number) => value + ' s'
  const percent = (value: number) => value + '%'

  return <Dialog label="Settings" className="sheet" onClose={onClose}>
    <div className="sheet-content">
      <SheetHeading title="Settings" onClose={onClose} />
      <fieldset><legend>Detection</legend>
        <Slider name="Eye closure sensitivity" value={settings.sensitivity} format={percent} min={0} max={100} onChange={(value) => update('sensitivity', value)} />
        <Slider name="Visual warning" value={settings.warningSeconds} format={seconds} min={0.5} max={settings.alarmSeconds - 0.5} step={0.5} onChange={(value) => update('warningSeconds', value)} />
        <Slider name="Wake-up alarm" value={settings.alarmSeconds} format={seconds} min={settings.warningSeconds + 0.5} max={20} step={0.5} onChange={(value) => update('alarmSeconds', value)} />
        <Toggle name="Pause when I leave the frame" value={settings.pauseOnAbsence} onChange={(value) => update('pauseOnAbsence', value)} />
        <button type="button" className="button" disabled={!canCalibrate} onClick={() => { onCalibrate(); onClose() }}>Recalibrate eyes</button>
      </fieldset>
      <fieldset><legend>Alarm sound</legend>
        <label className="setting-select"><span>Tone</span><select value={settings.sound} onChange={(event) => update('sound', event.target.value as Settings['sound'])}>
          <option>Pulse</option><option>Chime</option><option>Siren</option>
        </select></label>
        <Slider name="Alarm volume" value={settings.volume} format={percent} min={0} max={100} onChange={(value) => update('volume', value)} />
        <div className="sheet-buttons">
          <button type="button" className="button" disabled={soundReady} onClick={onEnableSound}><Volume2 size={15} /> {soundReady ? 'Sound enabled' : 'Enable sound'}</button>
          <button type="button" className="button" disabled={!soundReady || !settings.volume} onClick={onPreview}>Preview tone</button>
        </div>
      </fieldset>
      <fieldset><legend>Display</legend>
        <Toggle name="Reduce motion" value={settings.reducedMotion} onChange={(value) => update('reducedMotion', value)} />
        <Toggle name="Show facial landmarks" value={settings.showLandmarks} onChange={(value) => update('showLandmarks', value)} />
      </fieldset>
      <p className="sheet-note"><ShieldCheck size={15} /> Use SENTIENCE as a viewing aid. Keep it out of driving and medical workflows.</p>
    </div>
  </Dialog>
}

export function HistoryDialog({ onClose, activeId }: { onClose: () => void; activeId?: string }) {
  const [sessions, setSessions] = useState<Session[]>([])
  const [selected, setSelected] = useState<Session | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [deleting, setDeleting] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    listSessions().then((records) => {
      if (!live) return
      setSessions(records)
      setState('ready')
    }).catch(() => { if (live) setState('error') })
    return () => { live = false }
  }, [])

  async function remove(id: string) {
    setDeleting(id)
    try {
      await deleteSession(id)
      setSessions((records) => records.filter((record) => record.id !== id))
    } catch {
      setState('error')
    } finally {
      setDeleting(null)
    }
  }

  return <Dialog label="Session history" className="sheet history-sheet" onClose={onClose}>
    <div className="sheet-content">
      <SheetHeading title="Session History" onClose={onClose} />
      {selected ? <div className="history-detail">
        <button type="button" className="button" onClick={() => setSelected(null)}><ChevronLeft size={16} /> All sessions</button>
        <h3>{selected.video ?? 'Camera session'}</h3>
        <SessionStats session={selected} />
        <SessionReport session={selected} />
        <Timeline events={selected.reactions} duration={selected.videoDuration || selected.monitoredSeconds} time={0} usingVideo={Boolean(selected.video)} />
      </div> : <>
        {state === 'loading' && <p role="status" className="sheet-note">Loading sessions…</p>}
        {state === 'error' && <p role="alert" className="sheet-note">Local session storage is unavailable.</p>}
        {state === 'ready' && !sessions.length && <div className="history-empty"><FolderClock size={28} /><strong>No saved sessions</strong><span>Monitoring sessions are saved on this device.</span></div>}
        <ul className="history-list">{sessions.map((item) => <li key={item.id}>
          <button type="button" onClick={() => setSelected(item)}><strong>{item.video ?? 'Camera session'}</strong>
            <span>{new Date(item.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · {formatTime(item.monitoredSeconds)}</span>
          </button>
          <IconButton icon={Trash2} label={'Delete ' + (item.video ?? 'camera session')} disabled={item.id === activeId || deleting !== null} onClick={() => void remove(item.id)} />
        </li>)}</ul>
      </>}
    </div>
  </Dialog>
}

export function AlarmDialog({ onDismiss, onResume, recovered, hasVideo, soundEnabled, still }: {
  onDismiss: () => void; onResume: () => void; recovered: boolean; hasVideo: boolean; soundEnabled: boolean; still: boolean
}) {
  return <Dialog label="Wake-up alarm" className={'alarm-dialog' + (recovered ? ' recovered' : '') + (still ? ' still' : '')} onClose={onDismiss}>
    <motion.div className="alarm-content" initial={still ? false : { scale: 0.93, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
      <div className="alarm-icon">{recovered ? <Eye size={43} strokeWidth={1.5} /> : <BellRing size={43} strokeWidth={1.55} />}</div>
      <p>{recovered ? 'RECOVERY DETECTED' : 'WAKE-UP ALARM'}</p>
      <div aria-live="polite">
        <h2>{recovered ? 'Eyes open again' : 'Are you awake?'}</h2>
        <span>{recovered ? 'Alarm silenced.' : 'Sustained eye closure detected.'}{hasVideo ? ' Your video is paused.' : ''}</span>
      </div>
      {!recovered && !soundEnabled && <span className="alarm-muted">Alarm audio is off.</span>}
      <div className="alarm-actions">
        <button type="button" className="button" autoFocus onClick={onDismiss}>{recovered ? 'Stay paused' : 'Dismiss alarm'}</button>
        {recovered && hasVideo && <button type="button" className="button primary" onClick={onResume}><Play size={16} /> Resume video</button>}
      </div>
    </motion.div>
  </Dialog>
}
