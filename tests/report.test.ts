import { expect, it } from 'vitest'
import { expressionDistribution, sessionReportHtml } from '../src/report'
import type { Session } from '../src/session'
import { signalPath } from '../src/signals'

const oldSession: Session = {
  id: 'legacy', startedAt: Date.UTC(2026, 0, 1), monitoredSeconds: 24, video: '<clip & notes>.mp4',
  videoDuration: 45, samples: 2, alarms: 1, yawns: 0, reactions: [{ id: 0, time: 13, kind: 'alarm' }],
}

it('exports old histories with escaped filenames and keeps unknown distributions missing', () => {
  const report = sessionReportHtml(oldSession)
  expect(report).toContain('&lt;clip &amp; notes&gt;.mp4')
  expect(report).not.toContain(oldSession.video)
  expect(report).toContain('00:00:13')
  expect(report).toContain('No eye-openness trace was recorded')
  expect(expressionDistribution(oldSession).every((item) => item.percentage === null)).toBe(true)
})

it('reports probability means and does not draw through missing observations', () => {
  const alertness = [
    { seconds: 1, value: 92, level: 'awake' },
    { seconds: 2, value: null, level: 'absent' },
    { seconds: 3, value: 67, level: 'warning' },
  ] as const
  expect(signalPath(alertness, 0, 4, 480, 80).match(/M/g)).toHaveLength(2)
  const session: Session = { ...oldSession, analysis: {
    probabilityTotals: [0.5, 1.5, 0, 0, 0, 0, 0, 0], alertness: [...alertness], validSeconds: 13, drowsinessEvents: 1,
  } }
  expect(expressionDistribution(session)[1].percentage).toBe(75)
  expect(sessionReportHtml(session)).toContain('75.0%')
})
