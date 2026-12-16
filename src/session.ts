import { useCallback, useEffect, useRef, useState } from 'react'
import type { Expression } from './ai/types'

export type Reaction = {
  id: number
  time: number
  kind: 'expression' | 'alarm' | 'yawn' | 'absence'
  expression?: Expression
  confidence?: number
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
}

const EMPTY = { monitoredSeconds: 0, video: null, videoDuration: 0, samples: 0, alarms: 0, yawns: 0, reactions: [] }
const STORE = 'sessions'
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
  const lastDisplay = useRef(0)

  const publish = useCallback(() => {
    const session = active.current
    if (!session) return
    session.monitoredSeconds = (performance.now() - started.current) / 1000
    const record = { ...session, reactions: [...session.reactions] }
    lastDisplay.current = performance.now()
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

  const begin = useCallback((video: string | null, duration: number) => {
    if (active.current) finish()
    const id = globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + '-' + performance.now()
    active.current = { ...EMPTY, reactions: [], id, startedAt: Date.now(), video, videoDuration: duration }
    started.current = lastFlush.current = performance.now()
    reactionId.current = 0
    lastSample.current = -Infinity
    publish()
  }, [finish, publish])

  const send = useCallback((event: Omit<Reaction, 'id'>, timestamp: number, duration: number) => {
    const session = active.current
    if (!session) return
    if (duration > 0) session.videoDuration = duration
    if (event.kind === 'alarm') session.alarms += 1
    if (event.kind === 'yawn') session.yawns += 1
    if (event.kind === 'expression') {
      session.samples += 1
      if (timestamp - lastSample.current < 1750) {
        if (performance.now() - lastDisplay.current > 900) publish()
        return
      }
      lastSample.current = timestamp
    }
    if (session.reactions.length >= 2400) {
      const firstSample = session.reactions.findIndex((item) => item.kind === 'expression')
      session.reactions.splice(Math.max(0, firstSample), 1)
    }
    session.reactions.push({ ...event, id: reactionId.current++ })
    publish()
  }, [publish])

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

  return { display, storageError, begin, finish, send }
}
