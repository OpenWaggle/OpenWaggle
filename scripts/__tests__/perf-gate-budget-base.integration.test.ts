/**
 * Runs the Performance Gate's "Check out main's gate" step against a real repository shaped like a
 * pull request's checkout: GitHub's merge of the head into a main that moved after the base (#638).
 */
import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { Schema } from '@shared/schema'
import { objectEntries, objectFields } from '../support/object-fields'
import { git, GIT_IDENTITY, repositoryTemplate, writeAndCommit } from './commit-policy.test-harness'

const execFile = promisify(execFileCallback)
const BUDGETS = 'performance/perf-budgets.json'

const stepSchema = Schema.Struct({
  name: Schema.optional(Schema.String),
  run: Schema.optional(Schema.String),
})
const jobSchema = Schema.Struct({ steps: Schema.Array(Schema.Unknown) })
const workflowSchema = Schema.Struct({ jobs: Schema.Unknown })

async function checkoutStepScript() {
  const text = await fs.readFile(
    path.join(process.cwd(), '.github/workflows/perf-gate.yml'),
    'utf8',
  )
  const gate = objectEntries(objectFields(workflowSchema, parse(text))?.jobs)?.find(
    ([id]) => id === 'gate',
  )
  const steps = objectFields(jobSchema, gate?.[1])?.steps ?? []
  const run = steps
    .map((step) => objectFields(stepSchema, step))
    .find((step) => step?.name === "Check out main's gate")?.run
  if (run === undefined) {
    throw new Error('perf-gate.yml\'s gate job has no "Check out main\'s gate" step.')
  }
  return run
}

/**
 * main at the pull request's last push (`base`) and the head forked from it, then main raising a
 * budget, then GitHub's merge ref: the head merged into that newer main, checked out detached.
 */
const createPullRequestCheckout = repositoryTemplate(async () => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-perf-gate-'))
  await git(cwd, ['init', '-b', 'main'])
  const base = await writeAndCommit(cwd, BUDGETS, '{"limit":1}\n', 'chore: set the budget')
  await git(cwd, ['checkout', '-b', 'feature'])
  const head = await writeAndCommit(cwd, 'src/feature.ts', 'export {}\n', 'feat: add a feature')
  await git(cwd, ['checkout', 'main'])
  const raised = await writeAndCommit(
    cwd,
    BUDGETS,
    '{"limit":2}\n',
    'chore(perf): raise the budget',
  )
  await git(cwd, ['checkout', '--detach', raised])
  await git(cwd, [...GIT_IDENTITY, 'merge', '--no-ff', head, '-m', `Merge ${head} into ${raised}`])
  return { cwd, base, head }
})

async function runStep(input: { readonly event: string; readonly headSha?: string }) {
  const { cwd, base, head } = await createPullRequestCheckout()
  const runnerTemp = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-perf-gate-temp-'))
  try {
    const { stdout } = await execFile('bash', ['-c', await checkoutStepScript()], {
      cwd,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? os.tmpdir(),
        EVENT: input.event,
        MAIN_SHA: base,
        HEAD_SHA: input.headSha ?? head,
        FALLBACK: 'false',
        RUNNER_TEMP: runnerTemp,
      },
    })
    const budgets = await fs.readFile(path.join(runnerTemp, 'main-perf-budgets.json'), 'utf8')
    return { budgets, stdout }
  } finally {
    await fs.rm(cwd, { force: true, recursive: true })
    await fs.rm(runnerTemp, { force: true, recursive: true })
  }
}

describe("Performance Gate's comparison budgets", () => {
  it("judges a pull request against the main GitHub merged it into, not the event's base", async () => {
    // Against the base, main's own raise read as the pull request's.
    expect((await runStep({ event: 'pull_request' })).budgets).toBe('{"limit":2}\n')
  })

  it('falls back to the base, and says so, when the checkout is not the merge of the head', async () => {
    const result = await runStep({ event: 'pull_request', headSha: 'f'.repeat(40) })
    expect(result.budgets).toBe('{"limit":1}\n')
    expect(result.stdout).toContain('::notice::The checkout is not the merge of')
  })

  it('keeps main_sha for a run that is not a pull request', async () => {
    expect((await runStep({ event: 'workflow_dispatch' })).budgets).toBe('{"limit":1}\n')
  })
})
