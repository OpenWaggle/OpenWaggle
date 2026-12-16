import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { assertMatching, P } from '@diegogbrisa/ts-match'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { Schema } from '@shared/schema'
import { objectFields, unknownField } from '../support/object-fields'

const execFile = promisify(execFileCallback)

const WORKFLOW_PATH = path.join(process.cwd(), '.github/workflows/release-pr-update.yml')
const REPOSITORY = 'OpenWaggle/OpenWaggle'
const PUSHED = 'e9511a8ef0000000000000000000000000000000'
const STALE_HEAD = '8ed2cb7f80000000000000000000000000000000'
const CURRENT_HEAD = '5a3b89db20000000000000000000000000000000'
const RELEASE_PR = 627

const workflowSchema = Schema.Struct({
  on: unknownField,
  permissions: unknownField,
  concurrency: unknownField,
  jobs: Schema.Struct({
    update: Schema.Struct({
      permissions: unknownField,
      steps: Schema.Array(
        Schema.Struct({ uses: Schema.optional(Schema.String), run: Schema.String }),
      ),
    }),
  }),
})

async function readWorkflow() {
  const workflow = objectFields(workflowSchema, parse(await fs.readFile(WORKFLOW_PATH, 'utf8')))
  if (workflow === undefined) throw new Error('release-pr-update.yml is malformed.')
  return workflow
}

// Stands in for `gh api`: reads answer from the fixture files through real jq, and an
// update-branch request is recorded and answered as the `update` fixture says.
const GITHUB_MOCK = String.raw`
gh() {
  if [ "$1" != api ]; then echo "Unexpected gh command: $*" >&2; return 1; fi
  shift
  local route="" filter="." method=GET field=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --paginate) ;;
      --jq) filter="$2"; shift ;;
      --method) method="$2"; shift ;;
      -f) field="$2"; shift ;;
      *) route="$1" ;;
    esac
    shift
  done
  case "$method $route" in
    "GET repos/$GITHUB_REPOSITORY/pulls?state=open&base=main&per_page=100")
      jq -r "$filter" "$TEST_FIXTURES/pulls.json" ;;
    "GET repos/$GITHUB_REPOSITORY/pulls/"*)
      jq -r "$filter" "$TEST_FIXTURES/pull.json" ;;
    "GET repos/$GITHUB_REPOSITORY/compare/"*"...$GITHUB_SHA")
      jq -r "$filter" "$TEST_FIXTURES/compare-$(basename "$route" | sed 's/\.\.\..*//').json" ;;
    "PUT repos/$GITHUB_REPOSITORY/pulls/"*"/update-branch")
      echo "$route $field" >> "$TEST_CALLS"
      case "$(cat "$TEST_FIXTURES/update")" in
        accepted) echo '{"message":"Updating pull request branch."}' ;;
        conflict) echo 'gh: merge conflict between base and head (HTTP 422)' >&2; return 1 ;;
        other-run-won)
          cp "$TEST_FIXTURES/pull-after.json" "$TEST_FIXTURES/pull.json"
          echo "gh: expected head sha didn't match current head ref. (HTTP 422)" >&2
          return 1 ;;
        *) echo 'gh: Server Error (HTTP 502)' >&2; return 1 ;;
      esac ;;
    *) echo "Unexpected gh api request: $method $route" >&2; return 1 ;;
  esac
}
sleep() { :; }
`

function pullRequest(head: string, mergeableState = 'blocked') {
  return JSON.stringify({ head: { sha: head }, mergeable_state: mergeableState })
}

function listed(number: number, branch: string, repository = REPOSITORY) {
  return { number, head: { ref: branch, repo: { full_name: repository } } }
}

describe('the workflow that updates the release PR when main moves', () => {
  let directory = ''

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-release-pr-update-'))
    await Promise.all([
      fs.writeFile(
        path.join(directory, 'pulls.json'),
        JSON.stringify([
          listed(619, 'ow/onboarding-welcome'),
          listed(RELEASE_PR, 'app-release-v1.0.0-beta.56'),
        ]),
      ),
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(STALE_HEAD)),
      fs.writeFile(path.join(directory, 'pull-after.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(path.join(directory, `compare-${STALE_HEAD}.json`), '{"ahead_by":1}'),
      fs.writeFile(path.join(directory, `compare-${CURRENT_HEAD}.json`), '{"ahead_by":0}'),
      fs.writeFile(path.join(directory, 'update'), 'accepted'),
      fs.writeFile(path.join(directory, 'calls'), ''),
    ])
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  async function runUpdate() {
    const [step] = (await readWorkflow()).jobs.update.steps
    if (step === undefined) throw new Error('release-pr-update.yml has no step.')
    const result = await execFile('bash', ['-c', `${GITHUB_MOCK}\n${step.run}`], {
      env: {
        PATH: process.env.PATH,
        GITHUB_REPOSITORY: REPOSITORY,
        GITHUB_SHA: PUSHED,
        TEST_FIXTURES: directory,
        TEST_CALLS: path.join(directory, 'calls'),
      },
    }).then(
      (output) => ({ passed: true, stdout: output.stdout }),
      (error: unknown) => {
        assertMatching({ stdout: P.string }, error)
        return { passed: false, stdout: error.stdout }
      },
    )
    const calls = (await fs.readFile(path.join(directory, 'calls'), 'utf8')).trim()
    return { ...result, updates: calls === '' ? [] : calls.split('\n') }
  }

  const UPDATE_OF_STALE_HEAD = `repos/${REPOSITORY}/pulls/${String(RELEASE_PR)}/update-branch expected_head_sha=${STALE_HEAD}`

  it('runs on every push to main, without waiting behind an earlier run', async () => {
    const workflow = await readWorkflow()

    expect(workflow.on).toEqual({ push: { branches: ['main'] } })
    expect(workflow.concurrency).toEqual({ group: 'release-pr-update', 'cancel-in-progress': true })
  })

  it('runs no code from the repository and holds only the rights a branch update needs', async () => {
    const workflow = await readWorkflow()

    expect(workflow.permissions).toEqual({})
    expect(workflow.jobs.update.permissions).toEqual({
      contents: 'write',
      'pull-requests': 'write',
    })
    expect(workflow.jobs.update.steps.filter((step) => step.uses !== undefined)).toEqual([])
  })

  it('asks GitHub to merge main into a release PR that lacks the pushed commit', async () => {
    const result = await runUpdate()

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_HEAD])
  })

  it('leaves a release PR that already holds the pushed commit', async () => {
    await fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD))

    const result = await runUpdate()

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([])
  })

  it('does nothing when no release PR is open', async () => {
    await fs.writeFile(
      path.join(directory, 'pulls.json'),
      JSON.stringify([
        listed(619, 'ow/onboarding-welcome'),
        // A fork's branch can carry the name; its pull request is not the release PR.
        listed(630, 'app-release-v9.9.9', 'someone/OpenWaggle'),
      ]),
    )

    const result = await runUpdate()

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([])
    expect(result.stdout).toContain('No release PR is open.')
  })

  it('passes when the release PR conflicts with main, which GitHub does not merge', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'conflict')

    const result = await runUpdate()

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_HEAD])
    expect(result.stdout).toContain('conflicts with main')
  })

  it('reads a conflict from the pull request when the refusal does not name one', async () => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'update'), 'refused'),
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(STALE_HEAD, 'dirty')),
    ])

    const result = await runUpdate()

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_HEAD])
  })

  it('passes when release.yml updated the branch first', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'other-run-won')

    const result = await runUpdate()

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_HEAD])
    expect(result.stdout).toContain(`already holds ${PUSHED}`)
  })

  it('fails and says not to merge when GitHub refuses the update three times', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'refused')

    const result = await runUpdate()

    expect(result.passed).toBe(false)
    expect(result.updates).toEqual(Array.from({ length: 3 }, () => UPDATE_OF_STALE_HEAD))
    expect(result.stdout).toContain(
      `::error title=Release PR #${String(RELEASE_PR)} was not updated::`,
    )
  })
})
