import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { fakeGlab, type GlabReply, HOST, http, ok, TARGET } from './gitlab-driver-fixtures'

/*
 * gitlab-driver-check-runs.ts `jobLog` and gitlab-api-client.ts `exchange`. GitLab sends a job's
 * trace whole, up to 100 MB by default, and released versions take no byte range, so the driver
 * bounds what glab may print. Before the bound a cut trace, and a trace glab did not finish in
 * 60 s, read as a complete log whose last lines were its last lines.
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

describe('a GitLab job log past the bound', () => {
  it('jobLog reads the trace with an output bound, and says a cut one stops early', async () => {
    // What the runner keeps of a trace stopped at its bound or at 60 s: the start, cut mid-line.
    const cutTrace = { ...http(200, 'one\ntwo\nthr', { 'Content-Type': 'text/plain' }), cut: true }
    const { driver, calls } = gitlab([
      ok({ id: 91, name: 'test', web_url: `https://${HOST}/acme/platform/app/-/jobs/91` }),
      cutTrace,
    ])
    const read = await driver.checkLogs?.(TARGET, { checkIds: ['job:91'], tailLines: 5 })
    const cutSentence =
      'OpenWaggle read only the start of this log: it is longer than 16 MiB, or GitLab did not send all of it within 60 s. These are not its last lines; the whole log is on GitLab.'
    expect(read).toMatchObject({
      ok: true,
      value: [{ log: `one\ntwo\n${cutSentence}`, truncated: true, detail: cutSentence }],
    })
    expect(calls[1]?.maxBuffer).toBe(16 * 1024 * 1024)
  })

  it('exchange fails a JSON answer that glab did not finish within its time', async () => {
    const stopped = { ...ok({}), stdout: 'HTTP/2.0 200 OK\n\n{"id":9', cut: true }
    const { driver } = gitlab([stopped])
    const read = await driver.checkLogs?.(TARGET, { checkIds: ['job:91'], tailLines: 5 })
    expect(read).toMatchObject({
      ok: true,
      value: [
        {
          log: null,
          detail: `GitLab at ${HOST} did not send its whole answer within the 60 s OpenWaggle waits for glab.`,
        },
      ],
    })
  })
})
