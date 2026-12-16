import { useCallback, useEffect, useRef, useState } from 'react'
import type { AlertLevel, AlertSnapshot } from './ai/alertness'
import { EXPRESSIONS, type Expression, type Probabilities } from './ai/types'

export type Reaction = {
  id: number
  time: number
  kind: 'expression' | 'alarm' | 'drowsy' | 'yawn' | 'absence'
  sessionTime?: number
  closureSeconds?: number
  expression?: Expression
  confidence?: number
}

export type AlertnessSample = { seconds: number; value: number | null; level: AlertLevel }
export type SessionAnalysis = {
  probabilityTotals: number[]
  alertness: AlertnessSample[]
  validSeconds: number
  drowsinessEvents: number
}

export type Session = {
  id: string
  startedAt: number
  monitoredSeconds: number
  video: string | null
  videoDuration: number
  samples: number
  alarms: number
  yawns: number
  reactions: Reaction[]
  analysis?: SessionAnalysis
}

const EMPTY = { monitoredSeconds: 0, video: null, videoDuration: 0, samples: 0, alarms: 0, yawns: 0, reactions: [] }
const STORE = 'sessions'
const TRACE_LIMIT = 1800
let connection: Promise<IDBDatabase> | undefined

function database() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('sentience', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' })
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        connection = undefined
      }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Local session storage is blocked by another tab.'))
  }).catch((error) => {
    connection = undefined
    throw error
  })
  return connection
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const request = action(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error ?? request.error ?? new Error('Local transaction aborted'))
  })
}

export async function listSessions() {
  const sessions = await transaction<Session[]>('readonly', (store) => store.getAll())
  return sessions.sort((a, b) => b.startedAt - a.startedAt)
}

export async function deleteSession(id: string) {
  await transaction('readwrite', (store) => store.delete(id))
}

export function useSession() {
  const [display, setDisplay] = useState<Session | null>(null)
  const [storageError, setStorageError] = useState(false)
  const active = useRef<Session | null>(null)
  const started = useRef(0)
  const lastFlush = useRef(0)
  const reactionId = useRef(0)
  const lastSample = useRef(-Infinity)
  const lastObservation = useRef<{ timestamp: number; valid: boolean } | null>(null)
  const nextTrace = useRef(0)
  const spacing = useRef(1000)

  const publish = useCallback(() => {
    const session = active.current
    if (!session) return
    session.monitoredSeconds = (performance.now() - started.current) / 1000
    const analysis = session.analysis
    const record = { ...session, reactions: [...session.reactions], analysis: analysis && {
      ...analysis, alertness: [...analysis.alertness], probabilityTotals: [...analysis.probabilityTotals],
    } }
    setDisplay(record)
    return record
  }, [])

  const save = useCallback(() => {
    const record = publish()
    if (!record) return
    lastFlush.current = performance.now()
    void transaction('readwrite', (store) => store.put(record))
      .then(() => setStorageError(false))
      .catch(() => setStorageError(true))
  }, [publish])

  const finish = useCallback(() => {
    save()
    active.current = null
  }, [save])

  const reset = useCallback(() => {
    finish()
    setDisplay(null)
  }, [finish])

  const begin = useCallback((video: string | null, duration: number) => {
    if (active.current) finish()
    const id = globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + '-' + performance.now()
    active.current = { ...EMPTY, reactions: [], id, startedAt: Date.now(), video, videoDuration: duration,
      analysis: { probabilityTotals: EXPRESSIONS.map(() => 0), alertness: [], validSeconds: 0, drowsinessEvents: 0 },
    }
    started.current = lastFlush.current = performance.now()
    reactionId.current = 0
    lastSample.current = -Infinity
    lastObservation.current = null
    nextTrace.current = started.current
    spacing.current = 1000
    publish()
  }, [finish, publish])

  const send = useCallback((event: Omit<Reaction, 'id' | 'sessionTime'>, timestamp: number, duration: number) => {
    const session = active.current
    if (!session) return
    if (duration > 0) session.videoDuration = duration
    if (event.kind === 'alarm') session.alarms += 1
    if (event.kind === 'yawn') session.yawns += 1
    if (event.kind === 'drowsy' && session.analysis) session.analysis.drowsinessEvents++
    if (event.kind === 'expression') {
      if (timestamp - lastSample.current < 1750) return
      lastSample.current = timestamp
    }
    if (session.reactions.length >= 2400) {
      const firstSample = session.reactions.findIndex((item) => item.kind === 'expression')
      session.reactions.splice(Math.max(0, firstSample), 1)
    }
    const sessionTime = Math.max(0, (timestamp - started.current) / 1000)
    session.reactions.push({ ...event, time: session.video ? event.time : sessionTime, sessionTime, id: reactionId.current++ })
    if (event.kind === 'alarm' || event.kind === 'drowsy') save()
    else if (event.kind !== 'expression') publish()
  }, [publish, save])

  const expression = useCallback((scores: Probabilities) => {
    const session = active.current
    if (!session?.analysis) return
    session.samples++
    scores.forEach((score, index) => { session.analysis!.probabilityTotals[index] += score })
  }, [])

  const observe = useCallback((snapshot: AlertSnapshot, timestamp: number) => {
    const analysis = active.current?.analysis
    if (!analysis || timestamp < started.current) return
    const valid = snapshot.openness !== null
    const previous = lastObservation.current
    const elapsed = previous ? timestamp - previous.timestamp : 0
    if (valid && previous?.valid && elapsed > 0 && elapsed <= 750) analysis.validSeconds += elapsed / 1000
    lastObservation.current = { timestamp, valid }
    if (timestamp < nextTrace.current && previous?.valid === valid) return
    if (analysis.alertness.length >= TRACE_LIMIT) {
      analysis.alertness = analysis.alertness.filter((_, index) => index % 2 === 0)
      spacing.current *= 2
    }
    analysis.alertness.push({ seconds: (timestamp - started.current) / 1000, value: snapshot.openness, level: snapshot.level })
    nextTrace.current = timestamp + spacing.current
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!active.current) return
      if (performance.now() - lastFlush.current > 9500) save()
      else publish()
    }, 1000)
    window.addEventListener('pagehide', save)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [publish, save])

  return { display, storageError, begin, finish, reset, send, expression, observe }
}
