/**
 * Runs release-pr-update.yml's step against a `gh` that answers from fixture files, for the tests of
 * the app release PR and of the package release PR.
 */
import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { assertMatching, P } from '@diegogbrisa/ts-match'
import { parse } from 'yaml'
import { Schema } from '@shared/schema'
import { objectFields, unknownField } from '../support/object-fields'

const execFile = promisify(execFileCallback)

const WORKFLOW_PATH = path.join(process.cwd(), '.github/workflows/release-pr-update.yml')
export const REPOSITORY = 'OpenWaggle/OpenWaggle'
export const PUSHED = 'e9511a8ef0000000000000000000000000000000'
export const STALE_HEAD = '8ed2cb7f80000000000000000000000000000000'
export const CURRENT_HEAD = '5a3b89db20000000000000000000000000000000'
export const RELEASE_PR = 627
export const PACKAGE_PR = 628
export const PACKAGE_BRANCH = 'release-please--branches--main'

const workflowSchema = Schema.Struct({
  on: unknownField,
  permissions: unknownField,
  concurrency: unknownField,
  jobs: Schema.Struct({
    update: Schema.Struct({
      'timeout-minutes': Schema.Number,
      permissions: unknownField,
      steps: Schema.Array(
        Schema.Struct({ uses: Schema.optional(Schema.String), run: Schema.String }),
      ),
    }),
  }),
})

export async function readWorkflow() {
  const workflow = objectFields(workflowSchema, parse(await fs.readFile(WORKFLOW_PATH, 'utf8')))
  if (workflow === undefined) throw new Error('release-pr-update.yml is malformed.')
  return workflow
}

// Stands in for `gh api`: reads answer from the fixture files through real jq. An update-branch
// request is recorded and answered as the `update` fixture says, and an accepted one gives the
// pull request its `pull-after.json` head, at once or (`accepted-late`) after one more read of the
// old head. A re-run of a CI run is recorded with the run's id. A read whose fixture file is missing fails, as
// GitHub does on a server error. The `package-release-runs` fixture answers the list of
// package-release.yml runs line by line, and its last line again for every later read: a number of
// unfinished runs, `fail` for a server error, or `blank` for an answer with nothing in it.
const GITHUB_MOCK = String.raw`
gh() {
  if [ "$1" != api ]; then echo "Unexpected gh command: $*" >&2; return 1; fi
  shift
  local route="" filter="." method=GET field="" number=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --paginate) ;;
      --jq) filter="$2"; shift ;;
      --method) method="$2"; shift ;;
      -f) field="$2"; shift ;;
      --input) shift ;;
      *) route="$1" ;;
    esac
    shift
  done
  case "$method $route" in
    "GET repos/$GITHUB_REPOSITORY/pulls?state=open&base=main&per_page=100")
      jq -r "$filter" "$TEST_FIXTURES/pulls.json" ;;
    "GET repos/$GITHUB_REPOSITORY/pulls/"*)
      if [ ! -e "$TEST_FIXTURES/pull.json" ]; then
        echo 'gh: Server Error (HTTP 502)' >&2
        return 1
      fi
      jq -r "$filter" "$TEST_FIXTURES/pull.json"
      if [ -e "$TEST_FIXTURES/pull-next.json" ]; then
        mv "$TEST_FIXTURES/pull-next.json" "$TEST_FIXTURES/pull.json"
      fi ;;
    "GET repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?event=pull_request&head_sha="*"&per_page=20")
      echo "$route" >> "$TEST_CI_READS"
      if [ ! -e "$TEST_FIXTURES/ci-runs.json" ]; then
        echo 'gh: Server Error (HTTP 502)' >&2
        return 1
      fi
      # An empty fixture is an answer with nothing in it.
      if [ -s "$TEST_FIXTURES/ci-runs.json" ]; then jq -r "$filter" "$TEST_FIXTURES/ci-runs.json"; fi
      if [ -e "$TEST_FIXTURES/ci-runs-next.json" ]; then
        mv "$TEST_FIXTURES/ci-runs-next.json" "$TEST_FIXTURES/ci-runs.json"
      fi ;;
    "GET repos/$GITHUB_REPOSITORY/actions/workflows/package-release.yml/runs?event=push&per_page=100")
      # Shell builtins where they do: a test of the full wait reads this 120 times.
      local answer rest unfinished="" listed=0
      { read -r answer; rest=$(cat); } < "$TEST_FIXTURES/package-release-runs"
      echo "$answer" >> "$TEST_FIXTURES/package-release-reads"
      echo "package-release.yml runs read" >> "$TEST_FIXTURES/events"
      if [ -n "$rest" ]; then printf '%s\n' "$rest" > "$TEST_FIXTURES/package-release-runs"; fi
      case "$answer" in
        fail) echo 'gh: Server Error (HTTP 502)' >&2; return 1 ;;
        blank) ;;
        *)
          while [ "$listed" -lt "$answer" ]; do
            unfinished="$unfinished{\"status\":\"in_progress\"},"
            listed=$((listed + 1))
          done
          jq -r "$filter" <<<"{\"workflow_runs\":[$unfinished{\"status\":\"completed\"}]}" ;;
      esac ;;
    "GET repos/$GITHUB_REPOSITORY/actions/runs/"*)
      jq -r --argjson id "$(basename "$route")" \
        ".workflow_runs[] | select(.id == \$id) | $filter" "$TEST_FIXTURES/ci-runs.json" ;;
    "POST repos/$GITHUB_REPOSITORY/actions/runs/"*"/rerun")
      if [ "$(cat "$TEST_FIXTURES/rerun")" != accepted ]; then
        echo 'gh: Server Error (HTTP 502)' >&2
        return 1
      fi
      basename "$(dirname "$route")" >> "$TEST_RERUNS"
      echo "CI run started" >> "$TEST_FIXTURES/events"
      echo '{}' ;;
    "GET repos/$GITHUB_REPOSITORY/compare/"*"...$GITHUB_SHA")
      jq -r "$filter" "$TEST_FIXTURES/compare-$(basename "$route" | sed 's/\.\.\..*//').json" ;;
    "PUT repos/$GITHUB_REPOSITORY/pulls/"*"/update-branch")
      echo "$route $field" >> "$TEST_CALLS"
      echo "update of #$(basename "$(dirname "$route")")" >> "$TEST_FIXTURES/events"
      case "$(cat "$TEST_FIXTURES/update")" in
        accepted-late)
          mv "$TEST_FIXTURES/pull-after.json" "$TEST_FIXTURES/pull-next.json"
          echo '{"message":"Updating pull request branch."}' ;;
        accepted)
          # Without a pull-after.json the pull request cannot be read once it is updated.
          cp "$TEST_FIXTURES/pull-after.json" "$TEST_FIXTURES/pull.json" 2>/dev/null ||
            rm -f "$TEST_FIXTURES/pull.json"
          echo '{"message":"Updating pull request branch."}' ;;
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

export function pullRequest(head: string, mergeableState = 'blocked', state = 'open') {
  return JSON.stringify({ head: { sha: head }, mergeable_state: mergeableState, state })
}

interface CiRun {
  readonly id?: number
  readonly event: 'pull_request' | 'workflow_dispatch'
  readonly status: string
  readonly conclusion: string | null
}

/** What GitHub creates for a head its own token pushed: a run that waits for approval. */
export const APPROVAL_WAITING_RUN = {
  id: 50265752220,
  event: 'pull_request',
  status: 'completed',
  conclusion: 'action_required',
} as const satisfies CiRun

const OTHER_RUN = 50265775381

export function ciRuns(...runs: readonly CiRun[]) {
  return JSON.stringify({
    workflow_runs: runs.map((run, index) => ({ id: OTHER_RUN + index, ...run })),
  })
}

export function listed(number: number, branch: string, repository = REPOSITORY) {
  return { number, head: { ref: branch, repo: { full_name: repository } } }
}

/** A fixture directory with one stale app release PR open, an update GitHub accepts, and no CI run. */
export async function createFixtures() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-release-pr-update-'))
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
    fs.writeFile(path.join(directory, 'ci-runs.json'), ciRuns(APPROVAL_WAITING_RUN)),
    // No package-release.yml run is unfinished.
    fs.writeFile(path.join(directory, 'package-release-runs'), '0\n'),
    fs.writeFile(path.join(directory, 'package-release-reads'), ''),
    fs.writeFile(path.join(directory, 'events'), ''),
    fs.writeFile(path.join(directory, 'rerun'), 'accepted'),
    fs.writeFile(path.join(directory, 'reruns'), ''),
    fs.writeFile(path.join(directory, 'ci-reads'), ''),
  ])
  return directory
}

async function recordedLines(directory: string, name: string) {
  const text = (await fs.readFile(path.join(directory, name), 'utf8')).trim()
  return text === '' ? [] : text.split('\n')
}

/** Runs the workflow's step for a push of `PUSHED` and returns what it printed and asked GitHub. */
export async function runUpdate(directory: string) {
  const [step] = (await readWorkflow()).jobs.update.steps
  if (step === undefined) throw new Error('release-pr-update.yml has no step.')
  const result = await execFile('bash', ['-c', `${GITHUB_MOCK}\n${step.run}`], {
    env: {
      PATH: process.env.PATH,
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_SHA: PUSHED,
      TEST_FIXTURES: directory,
      TEST_CALLS: path.join(directory, 'calls'),
      TEST_RERUNS: path.join(directory, 'reruns'),
      TEST_CI_READS: path.join(directory, 'ci-reads'),
    },
  }).then(
    (output) => ({ passed: true, stdout: output.stdout }),
    (error: unknown) => {
      assertMatching({ stdout: P.string }, error)
      return { passed: false, stdout: error.stdout }
    },
  )
  return {
    ...result,
    updates: await recordedLines(directory, 'calls'),
    /** The ids of the CI runs the step started. */
    reruns: await recordedLines(directory, 'reruns'),
    ciReads: await recordedLines(directory, 'ci-reads'),
    packageReleaseReads: await recordedLines(directory, 'package-release-reads'),
    /** Branch updates and reads of the package-release.yml runs, in the order they happened. */
    events: await recordedLines(directory, 'events'),
  }
}
