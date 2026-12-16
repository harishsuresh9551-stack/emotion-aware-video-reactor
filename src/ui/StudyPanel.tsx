import { useEffect, useState } from 'react'
import { BookOpen, Pause, Play, RotateCcw, Timer } from 'lucide-react'
import { formatTime, IconButton, PanelHeader } from './primitives'

const lengths = { study: 25 * 60, break: 5 * 60 }
const noteKey = 'sentience.study-notes'

function initialNotes() {
  try { return localStorage.getItem(noteKey) ?? '' } catch { return '' }
}

export function StudyPanel({ hidden }: { hidden: boolean }) {
  const [phase, setPhase] = useState<keyof typeof lengths>('study')
  const [remaining, setRemaining] = useState(lengths.study)
  const [deadline, setDeadline] = useState<number | null>(null)
  const [completed, setCompleted] = useState(false)
  const [notes, setNotes] = useState(initialNotes)

  useEffect(() => {
    if (deadline === null) return
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setRemaining(left)
      if (!left) {
        setDeadline(null)
        setCompleted(true)
      }
    }
    const timer = window.setInterval(tick, 250)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [deadline])

  useEffect(() => {
    try { localStorage.setItem(noteKey, notes) } catch { /* Keep notes in memory if storage is unavailable. */ }
  }, [notes])

  function reset(next = phase) {
    setPhase(next)
    setDeadline(null)
    setRemaining(lengths[next])
    setCompleted(false)
  }

  function toggle() {
    if (deadline !== null) {
      setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
      setDeadline(null)
    } else {
      const seconds = remaining || lengths[phase]
      setRemaining(seconds)
      setCompleted(false)
      setDeadline(Date.now() + seconds * 1000)
    }
  }

  return <section className="panel study-panel" aria-label="Study tools" hidden={hidden}>
    <PanelHeader icon={BookOpen} title="Study tools" />
    <div className="study-workbench">
      <div className="study-timer">
        <div className="study-phases" role="group" aria-label="Timer phase">
          <button type="button" aria-pressed={phase === 'study'} onClick={() => reset('study')}>Study</button>
          <button type="button" aria-pressed={phase === 'break'} onClick={() => reset('break')}>Break</button>
        </div>
        <div className="study-time"><Timer size={22} /> <time role="timer" aria-label="Time remaining">{formatTime(remaining)}</time></div>
        <progress max={lengths[phase]} value={lengths[phase] - remaining} aria-label="Timer progress" />
        <div className="study-actions">
          <button type="button" className="button" onClick={toggle}>{deadline !== null ? <Pause size={14} /> : <Play size={14} />}{deadline !== null ? 'Pause timer' : 'Start timer'}</button>
          <IconButton icon={RotateCcw} label="Reset timer" onClick={() => reset()} />
        </div>
        {completed && <p role="status">{phase === 'study' ? 'Study block complete.' : 'Break complete.'}</p>}
      </div>
      <label className="study-notes">Study notes
        <textarea value={notes} maxLength={8000} onChange={(event) => setNotes(event.target.value)} placeholder="Add a note while you watch..." />
      </label>
    </div>
  </section>
}
