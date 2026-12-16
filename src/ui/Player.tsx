import { useEffect, useRef, useState, type RefObject } from 'react'
import { Clapperboard, FolderOpen, Maximize, Minimize, Pause, Play, SkipBack, SkipForward, TriangleAlert, Volume2, VolumeX } from 'lucide-react'
import { formatTime, IconButton, PanelHeader } from './primitives'

export type LocalVideo = { name: string; url: string }

type Props = {
  videoRef: RefObject<HTMLVideoElement | null>
  file: LocalVideo | null
  onFile: (file: File) => void
  time: number
  duration: number
  playing: boolean
  locked: boolean
  onTime: (time: number) => void
  onDuration: (duration: number) => void
  onPlayback: (playing: boolean) => void
  notice: string | null
  warning: string | null
  cinemaFullscreen?: boolean
  onNotice: (message: string | null) => void
}

export default function Player({ videoRef, file, onFile, time, duration, playing, locked, onTime, onDuration, onPlayback, notice, warning, onNotice, cinemaFullscreen }: Props) {
  const shell = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const [volume, setVolume] = useState(1)
  const audibleVolume = useRef(1)
  const [muted, setMuted] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [fullscreen, setFullscreen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mediaFailed, setMediaFailed] = useState(false)
  const silent = muted || volume === 0

  useEffect(() => {
    setError(null)
    setMediaFailed(false)
    const media = videoRef.current
    if (media) {
      media.volume = volume
      media.muted = muted
      media.playbackRate = speed
    }
    // Apply current controls to the replaced media element.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, videoRef])

  useEffect(() => {
    const listener = () => setFullscreen(document.fullscreenElement === shell.current)
    document.addEventListener('fullscreenchange', listener)
    return () => document.removeEventListener('fullscreenchange', listener)
  }, [])

  function load(next: File) {
    setError(null)
    if (!next.size || (!next.type.startsWith('video/') && !/\.(mp4|webm|ogg|ogv|mov|m4v|mkv|avi)$/i.test(next.name))) {
      setError('Choose a video file such as MP4 or WebM.')
      return
    }
    onFile(next)
  }

  async function toggle() {
    const media = videoRef.current
    if (!media || locked || mediaFailed) return
    if (!media.paused) media.pause()
    else {
      try {
        await media.play()
        onNotice(null)
      } catch {
        setError('Playback is unavailable. Try an MP4 (H.264) or WebM file.')
      }
    }
  }

  function seek(value: number) {
    const media = videoRef.current
    if (!media || !duration || mediaFailed) return
    media.currentTime = Math.max(0, Math.min(duration, value))
    onTime(media.currentTime)
  }

  function adjustVolume(next: number, mute: boolean) {
    if (next > 0) audibleVolume.current = next
    setVolume(next)
    setMuted(mute)
    const media = videoRef.current
    if (media) {
      media.volume = next
      media.muted = mute
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (shell.current?.requestFullscreen) await shell.current.requestFullscreen()
      else setError('Fullscreen is unavailable in this browser.')
    } catch {
      setError('Fullscreen is unavailable in this browser.')
    }
  }

  return (
    <section className={'panel player-panel' + (dragging ? ' dragging' : '')} ref={shell} aria-label="Video player"
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        dragDepth.current += 1
        setDragging(true)
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (!dragDepth.current) setDragging(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        if (event.dataTransfer.files[0]) load(event.dataTransfer.files[0])
      }}>
      <PanelHeader icon={Clapperboard} title="Video Player" right={
        <div className="player-source">
          {file && <span title={file.name}>{file.name}</span>}
          <button type="button" className="button compact" onClick={() => input.current?.click()}><FolderOpen size={15} /> Open video</button>
        </div>
      } />
      <input ref={input} type="file" accept="video/*,.mkv,.m4v,.ogv" hidden onChange={(event) => {
        if (event.currentTarget.files?.[0]) load(event.currentTarget.files[0])
        event.currentTarget.value = ''
      }} />
      <div className={'screen' + (file ? ' has-video' : '')}>
        {file ? (
          <video key={file.url} ref={videoRef} src={file.url} playsInline preload="metadata" aria-label="Loaded video"
            onClick={() => void toggle()}
            onPlay={(event) => { if (locked) event.currentTarget.pause(); else onPlayback(true) }}
            onPause={() => onPlayback(false)}
            onEnded={() => onPlayback(false)}
            onTimeUpdate={(event) => onTime(event.currentTarget.currentTime)}
            onDurationChange={(event) => onDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
            onError={() => {
              setMediaFailed(true)
              onPlayback(false)
              setError('This video codec could not be opened. Try MP4 (H.264) or WebM.')
            }} />
        ) : (
          <div className="screen-idle">
            <button type="button" className="hero-play" aria-label="Choose a video" onClick={() => input.current?.click()}><Play size={26} fill="currentColor" strokeWidth={1.5} /></button>
            <strong>Drop a video to begin</strong>
            <span>or browse a file from your device</span>
          </div>
        )}
        {dragging && <div className="drop-overlay"><FolderOpen size={28} /> Drop to load your video</div>}
        {warning && <div className="player-warning" role="alert">
          <TriangleAlert size={15} aria-hidden="true" /><span className="sr-only">Sustained eye closure detected.</span><span aria-hidden="true">{warning}</span>
        </div>}
        {(error || notice) && <div className={'player-notice' + (error ? ' error' : '')} role={error ? 'alert' : 'status'}>{error ?? notice}</div>}
      </div>
      <div className="player-controls">
        <input type="range" className="seek-range" aria-label="Seek video" min={0} max={duration || 1} value={Math.min(time, duration)} step={0.01}
          disabled={!duration || mediaFailed} onChange={(event) => seek(Number(event.target.value))}
          style={{ '--fill': (duration ? 100 * time / duration : 0) + '%' } as React.CSSProperties} />
        <div className="transport">
          <div className="transport-group">
            <IconButton icon={playing ? Pause : Play} label={playing ? 'Pause video' : 'Play video'} className="play-control" disabled={!file || locked || mediaFailed} onClick={() => void toggle()} />
            <IconButton icon={SkipBack} label="Back 10 seconds" disabled={!duration || mediaFailed} onClick={() => seek((videoRef.current?.currentTime ?? time) - 10)} />
            <IconButton icon={SkipForward} label="Forward 10 seconds" disabled={!duration || mediaFailed} onClick={() => seek((videoRef.current?.currentTime ?? time) + 10)} />
            <span className="timecode">{formatTime(time)} <span>/ {formatTime(duration)}</span></span>
          </div>
          <div className="transport-group transport-end">
            <span className="volume-control">
              <IconButton icon={silent ? VolumeX : Volume2} label={silent ? 'Unmute video' : 'Mute video'}
                onClick={() => adjustVolume(silent ? audibleVolume.current : volume, !silent)} />
              <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} aria-label="Video volume"
                onChange={(event) => adjustVolume(Number(event.target.value), false)} />
            </span>
            <select aria-label="Playback speed" value={speed} onChange={(event) => {
              const value = Number(event.target.value)
              setSpeed(value)
              if (videoRef.current) videoRef.current.playbackRate = value
            }}>
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
            </select>
            <IconButton icon={fullscreen || cinemaFullscreen ? Minimize : Maximize} label={fullscreen || cinemaFullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => void toggleFullscreen()} />
          </div>
        </div>
      </div>
    </section>
  )
}
