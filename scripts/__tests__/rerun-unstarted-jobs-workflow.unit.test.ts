import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { Schema } from '@shared/schema'
import { objectFields, unknownField } from '../support/object-fields'

const execFile = promisify(execFileCallback)

const WORKFLOW_PATH = path.join(process.cwd(), '.github/workflows/rerun-unstarted-jobs.yml')
const REPOSITORY = 'OpenWaggle/OpenWaggle'
const RUN_ID = '49531358233'
const CAPACITY = 'The job was not acquired by Runner of type hosted even after multiple attempts'
const RETIRED_IMAGE = "The configuration 'macos-14-arm64-us-default' is not supported"

const stepSchema = Schema.Struct({
  name: Schema.String,
  if: Schema.optional(Schema.String),
  uses: Schema.optional(Schema.String),
  run: Schema.String,
})
const workflowSchema = Schema.Struct({
  on: Schema.Struct({
    workflow_run: Schema.Struct({
      workflows: Schema.Array(Schema.String),
      types: Schema.Array(Schema.String),
    }),
  }),
  permissions: unknownField,
  jobs: Schema.Struct({
    rerun: Schema.Struct({
      if: Schema.String,
      permissions: unknownField,
      steps: Schema.Array(stepSchema),
    }),
  }),
})

async function readWorkflow() {
  const workflow = objectFields(workflowSchema, parse(await fs.readFile(WORKFLOW_PATH, 'utf8')))
  if (workflow === undefined) throw new Error('rerun-unstarted-jobs.yml is malformed.')
  return workflow
}

async function stepScript(name: string) {
  const step = (await readWorkflow()).jobs.rerun.steps.find((candidate) => candidate.name === name)
  if (step === undefined) throw new Error(`rerun-unstarted-jobs.yml has no "${name}" step.`)
  return step.run
}

// Stands in for `gh`: `gh api` answers from the fixture files through real jq, and every other
// call is recorded.
const GITHUB_MOCK = String.raw`
gh() {
  if [ "$1" != api ]; then
    echo "$*" >> "$TEST_CALLS"
    return 0
  fi
  shift
  local route="" filter="."
  while [ $# -gt 0 ]; do
    case "$1" in
      --paginate) ;;
      --jq) filter="$2"; shift ;;
      *) route="$1" ;;
    esac
    shift
  done
  case "$route" in
    "repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID/attempts/$RUN_ATTEMPT/jobs?per_page=100")
      jq -r "$filter" "$TEST_FIXTURES/jobs.json" ;;
    "repos/$GITHUB_REPOSITORY/check-runs/"*/annotations)
      jq -r "$filter" "$TEST_FIXTURES/annotations-$(basename "$(dirname "$route")").json" ;;
    *) echo "Unexpected gh api route: $route" >&2; return 1 ;;
  esac
}
`

interface FixtureJob {
  readonly id: number
  readonly conclusion: string
  readonly steps: number
  readonly annotations?: readonly string[]
}

describe('the workflow that reruns jobs no runner picked up', () => {
  let directory = ''

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-rerun-unstarted-'))
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  async function runStep(name: string, env: Readonly<Record<string, string>>) {
    const outputs = path.join(directory, 'outputs')
    const calls = path.join(directory, 'calls')
    await Promise.all([fs.writeFile(outputs, ''), fs.writeFile(calls, '')])
    await execFile('bash', ['-c', `${GITHUB_MOCK}\n${await stepScript(name)}`], {
      env: {
        PATH: process.env.PATH,
        GITHUB_REPOSITORY: REPOSITORY,
        GITHUB_OUTPUT: outputs,
        RUN_ID,
        RUN_ATTEMPT: '1',
        TEST_FIXTURES: directory,
        TEST_CALLS: calls,
        ...env,
      },
    })
    const [written, called] = await Promise.all([
      fs.readFile(outputs, 'utf8'),
      fs.readFile(calls, 'utf8'),
    ])
    return { outputs: written.trim().split('\n'), calls: called.trim() }
  }

  async function unstartedOf(jobs: readonly FixtureJob[]) {
    await fs.writeFile(
      path.join(directory, 'jobs.json'),
      JSON.stringify({
        jobs: jobs.map((job) => ({
          id: job.id,
          conclusion: job.conclusion,
          steps: Array.from({ length: job.steps }, () => ({ name: 'Set up job' })),
        })),
      }),
    )
    await Promise.all(
      jobs.map((job) =>
        fs.writeFile(
          path.join(directory, `annotations-${String(job.id)}.json`),
          JSON.stringify((job.annotations ?? []).map((message) => ({ message }))),
        ),
      ),
    )
    return (await runStep('Find the jobs no runner picked up', {})).outputs
  }

  it('runs after Nightly and Release, only for a run that did not pass, and gives it two reruns at most', async () => {
    const workflow = await readWorkflow()

    expect(workflow.on.workflow_run).toEqual({
      workflows: ['Nightly', 'Release'],
      types: ['completed'],
    })
    expect(workflow.jobs.rerun.if).toBe(
      "github.event.workflow_run.conclusion != 'success' && github.event.workflow_run.run_attempt < 3",
    )
  })

  it('runs no code from the repository and holds only the rights a rerun needs', async () => {
    const workflow = await readWorkflow()

    expect(workflow.permissions).toEqual({})
    expect(workflow.jobs.rerun.permissions).toEqual({ actions: 'write', checks: 'read' })
    expect(workflow.jobs.rerun.steps.filter((step) => step.uses !== undefined)).toEqual([])
  })

  it('picks the job GitHub cancelled for want of a runner, among jobs that ran', async () => {
    await expect(
      unstartedOf([
        { id: 11, conclusion: 'success', steps: 9 },
        { id: 12, conclusion: 'failure', steps: 9 },
        // Cancelled by a person or a newer run, after it started.
        { id: 13, conclusion: 'cancelled', steps: 4, annotations: ['The operation was canceled.'] },
        { id: 14, conclusion: 'cancelled', steps: 0, annotations: [CAPACITY] },
      ]),
    ).resolves.toEqual(['count=1', 'job=14'])
  })

  it('leaves a job on a retired image alone, since it would be cancelled again', async () => {
    await expect(
      unstartedOf([{ id: 21, conclusion: 'cancelled', steps: 0, annotations: [RETIRED_IMAGE] }]),
    ).resolves.toEqual(['count=0', 'job='])
  })

  it('counts every job that had no runner', async () => {
    await expect(
      unstartedOf([
        { id: 31, conclusion: 'cancelled', steps: 0, annotations: [CAPACITY] },
        { id: 32, conclusion: 'cancelled', steps: 0, annotations: [CAPACITY] },
      ]),
    ).resolves.toEqual(['count=2', 'job=31'])
  })

  it('waits and reruns only when a job had no runner', async () => {
    const steps = (await readWorkflow()).jobs.rerun.steps

    expect(steps.map((step) => [step.name, step.if])).toEqual([
      ['Find the jobs no runner picked up', undefined],
      ['Wait for runners', "steps.unstarted.outputs.count != '0'"],
      ['Rerun', "steps.unstarted.outputs.count != '0'"],
    ])
  })

  it('reruns one unstarted job alone, so a job that failed on its own keeps its result', async () => {
    const { calls } = await runStep('Rerun', { UNSTARTED_COUNT: '1', UNSTARTED_JOB: '14' })

    expect(calls).toBe(`run rerun --repo ${REPOSITORY} --job 14`)
  })

  it('reruns the failed jobs when several had no runner', async () => {
    const { calls } = await runStep('Rerun', { UNSTARTED_COUNT: '2', UNSTARTED_JOB: '31' })

    expect(calls).toBe(`run rerun ${RUN_ID} --repo ${REPOSITORY} --failed`)
  })
})
