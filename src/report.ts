import { EXPRESSIONS } from './ai/types'
import type { Reaction, Session } from './session'
import { signalPath } from './signals'

const labels = {
  alarm: 'Wake-up alarm',
  drowsy: 'Drowsiness threshold',
  yawn: 'Possible yawn',
  absence: 'Viewer absent',
  expression: 'Expression',
}

export function reactionLabel(event: Reaction) {
  if (event.kind !== 'expression') return labels[event.kind]
  return (event.expression ?? 'Expression') + (event.confidence === undefined ? '' : ' · ' + Math.round(event.confidence * 100) + '%')
}

export function expressionDistribution(session: Session | null) {
  return EXPRESSIONS.map((name, index) => ({
    name,
    percentage: session?.analysis && session.samples ? 100 * session.analysis.probabilityTotals[index] / session.samples : null,
  }))
}

function safe(text: string) {
  return text.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
}

function elapsed(seconds: number | undefined) {
  if (seconds === undefined || !Number.isFinite(seconds)) return '—'
  const whole = Math.floor(seconds)
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60].map((unit) => String(unit).padStart(2, '0')).join(':')
}

export function sessionReportHtml(session: Session) {
  const analysis = session.analysis
  const plot = signalPath(analysis?.alertness ?? [], 0, session.monitoredSeconds, 720, 126)
  const distribution = expressionDistribution(session).map(({ name, percentage }) =>
    '<tr><th scope="row">' + safe(name) + '</th><td>' + (percentage === null ? '—' : percentage.toFixed(1) + '%') + '</td></tr>').join('')
  const rows = session.reactions.map((event) => '<tr><td>' + elapsed(event.sessionTime ?? (session.video ? undefined : event.time)) +
    '</td><td>' + elapsed(session.video ? event.time : undefined) + '</td><td>' + safe(reactionLabel(event)) + '</td><td>' +
    (Number.isFinite(event.closureSeconds) ? event.closureSeconds!.toFixed(1) + ' s' : '—') + '</td></tr>').join('')
  const points = analysis?.alertness.map((point) => '<tr><td>' + elapsed(point.seconds) + '</td><td>' +
    (point.value === null ? '—' : point.value.toFixed(1) + '%') + '</td><td>' + safe(point.level) + '</td></tr>').join('')
  const filename = safe(session.video ?? 'Camera session')
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>SENTIENCE session report</title><style>' +
    'body{margin:2rem auto;padding:0 1rem;max-width:780px;color:#20162e;font:16px/1.5 system-ui,sans-serif}' +
    'h1,h2{line-height:1.15}dt{font-weight:650}dd{margin:0 0 .6em}table{width:100%;border-collapse:collapse;text-align:left}' +
    'th,td{padding:.45rem;border-bottom:1px solid #ddd6e8;overflow-wrap:anywhere}svg{width:100%;background:#f2ecf9}summary{cursor:pointer}' +
    '@media print{details{display:none}body{margin:0}}</style>' +
    '<main><h1>SENTIENCE session report</h1><p>' + filename + ' · ' + safe(new Date(session.startedAt).toLocaleString()) + '</p>' +
    '<dl><dt>Monitoring duration</dt><dd>' + elapsed(session.monitoredSeconds) + '</dd><dt>Usable eye observations</dt><dd>' +
    elapsed(analysis?.validSeconds) + '</dd><dt>Expression samples</dt><dd>' + session.samples + '</dd><dt>Drowsiness events</dt><dd>' +
    (analysis?.drowsinessEvents ?? '—') + '</dd><dt>Wake-up alarms</dt><dd>' + session.alarms + '</dd><dt>Possible yawns</dt><dd>' + session.yawns + '</dd></dl>' +
    '<h2>Alertness over time</h2><p>Eye openness relative to calibration. Gaps indicate unusable measurements.</p>' +
    (plot ? '<svg viewBox="0 0 720 126" role="img" aria-label="Eye openness over the session"><path d="' + plot +
      '" fill="none" stroke="#7143a9" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>' : '<p>No eye-openness trace was recorded.</p>') +
    (points ? '<details><summary>View alertness samples</summary><table><thead><tr><th>Session time</th><th>Eye openness</th><th>State</th></tr></thead><tbody>' +
      points + '</tbody></table></details>' : '') +
    '<h2>Expression distribution</h2><p>Mean model probabilities across captured expression samples.</p><table><thead><tr><th>Expression</th><th>Mean score</th></tr></thead><tbody>' +
    distribution + '</tbody></table><h2>Timestamped reactions</h2>' +
    (rows ? '<table><thead><tr><th>Session time</th><th>Video time</th><th>Reaction</th><th>Eye closure</th></tr></thead><tbody>' + rows + '</tbody></table>' :
      '<p>No reactions were recorded.</p>') +
    '<p>Visible-expression and eye-openness estimates are viewing aids. They do not establish feelings or a medical condition.</p></main></html>'
}

export function downloadSession(session: Session) {
  const url = URL.createObjectURL(new Blob([sessionReportHtml(session)], { type: 'text/html;charset=utf-8' }))
  const download = document.createElement('a')
  download.href = url
  download.download = 'sentience-session-' + new Date(session.startedAt).toISOString().slice(0, 10) + '.html'
  download.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
