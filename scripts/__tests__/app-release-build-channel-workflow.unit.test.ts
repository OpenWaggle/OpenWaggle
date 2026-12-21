import fs from 'node:fs'
import path from 'node:path'
import { isMatching, P } from '@diegogbrisa/ts-match'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const WORKFLOW = fs.readFileSync(path.join(process.cwd(), '.github/workflows/release.yml'), 'utf8')
const STAMP_STEP_NAME = 'Stamp release Build channel'
const BUNDLE_BUILD = /\bbun run build\b|\belectron-vite build\b/u

function workflowJobs() {
  const parsed: unknown = parse(WORKFLOW)
  if (!isMatching({ jobs: P.record(P.string, { steps: P.optional(P.array(P._)) }) }, parsed)) {
    throw new Error('release.yml has no jobs with steps.')
  }
  return Object.entries(parsed.jobs).map(([id, job]) => ({ id, steps: job.steps ?? [] }))
}

function stepRun(step: unknown) {
  return isMatching({ run: P.string }, step) ? step.run : ''
}

function stepName(step: unknown) {
  return isMatching({ name: P.string }, step) ? step.name : ''
}

// The bundles bake the channel at build time (scripts/build-identity.ts). A job that builds them
// without the stamp ships a dev build: a dev state root, no usage statistics, errors tagged dev.
describe('desktop app release Build channel', () => {
  it('stamps the release channel before every step that builds the bundles', () => {
    const building = workflowJobs().filter((job) =>
      job.steps.some((step) => BUNDLE_BUILD.test(stepRun(step))),
    )
    expect(building.map((job) => job.id).sort()).toEqual([
      'build-host-linux',
      'build-linux',
      'build-macos',
      'build-windows',
    ])
    const stampRuns = new Set<string>()
    for (const job of building) {
      const stamp = job.steps.findIndex((step) => stepName(step) === STAMP_STEP_NAME)
      const build = job.steps.findIndex((step) => BUNDLE_BUILD.test(stepRun(step)))
      expect({ job: job.id, stamped: stamp >= 0 && stamp < build }).toEqual({
        job: job.id,
        stamped: true,
      })
      stampRuns.add(stepRun(job.steps[stamp]))
    }
    // One rule for every job, so the Host tarball cannot drift from the desktop builds.
    expect(stampRuns.size).toBe(1)
    expect([...stampRuns][0]).toContain(
      'echo "OPENWAGGLE_RELEASE_CHANNEL=$channel" >> "$GITHUB_ENV"',
    )
  })
})
