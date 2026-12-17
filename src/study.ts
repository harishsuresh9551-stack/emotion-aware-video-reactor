import { useEffect, useRef, useState } from 'react'

type Phase = 'Focus' | 'Break'
type Entry = { at: number; seconds: number; distractions: number }
const LENGTH = { Focus: 1500, Break: 300 }

function loadHistory(): Entry[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem('sentience.focusHistory.v1') ?? '[]')
    return Array.isArray(value) ? value.filter((entry): entry is Entry =>
      entry && Number.isFinite(entry.at) && Number.isFinite(entry.seconds) && Number.isFinite(entry.distractions)).slice(0, 30) : []
  } catch { return [] }
}

export function useStudy() {
  const [phase, setPhase] = useState<Phase>('Focus')
  const [remaining, setRemaining] = useState(LENGTH.Focus)
  const [running, setRunning] = useState(false)
  const [history, setHistory] = useState(loadHistory)
  const [storageError, setStorageError] = useState(false)
  const [count, setCount] = useState(0)
  const distractions = useRef(0)
  const deadline = useRef<number | null>(null)

  function recordDistraction() {
    if (phase === 'Focus' && deadline.current !== null) {
      distractions.current += 1
      setCount(distractions.current)
    }
  }

  function timeLeft() {
    return deadline.current === null ? remaining : Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))
  }

  function pause() {
    setRemaining(timeLeft())
    deadline.current = null
    setRunning(false)
  }

  function finish() {
    const elapsed = LENGTH[phase] - timeLeft()
    if (phase === 'Focus' && elapsed > 0) {
      const next = [{ at: Date.now(), seconds: elapsed, distractions: distractions.current }, ...history].slice(0, 30)
      setHistory(next)
      try { localStorage.setItem('sentience.focusHistory.v1', JSON.stringify(next)) }
      catch { setStorageError(true) }
    }
    const nextPhase = phase === 'Focus' ? 'Break' : 'Focus'
    deadline.current = null
    distractions.current = 0
    setPhase(nextPhase)
    setRemaining(LENGTH[nextPhase])
    setCount(0)
    setRunning(false)
  }

  const complete = useRef(finish)
  complete.current = finish
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => {
      if (deadline.current === null) return
      const left = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))
      if (left === 0) complete.current()
      else setRemaining(left)
    }, 250)
    return () => clearInterval(timer)
  }, [running])

  return {
    phase, remaining, elapsed: LENGTH[phase] - remaining, running, history, storageError, count, recordDistraction, pause, finish,
    start() {
      deadline.current = Date.now() + remaining * 1000
      setRunning(true)
    },
  }
}
