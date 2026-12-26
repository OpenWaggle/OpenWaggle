import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { assertMatching, P } from '@openwaggle/ts-match'

const execFile = promisify(execFileCallback)

// Stands in for `gh`, `bun` and `sleep` in a release.yml step run against a local Git remote. The
// TEST_* variables describe the fixture; see app-release-sync.test-harness.ts and
// app-release-train.test-harness.ts.
const GITHUB_MOCK = String.raw`
bun() {
  case "$1" in
    scripts/app-release-state.ts|scripts/app-release-notes.ts) ;;
    *) echo "Unexpected bun command: $*" >&2; return 1 ;;
  esac
  local script="$1"
  shift
  command "$TEST_BUN" "$TEST_PROJECT_ROOT/$script" "$@"
}
fixture_advance_main() {
  if [ -n "$TEST_FUTURE_MAIN" ] && [ ! -f "$TEST_ADVANCED" ]; then
    git -C "$TEST_AUTHOR" push origin "$TEST_FUTURE_MAIN:refs/heads/main" >&2
    touch "$TEST_ADVANCED"
  fi
}
# What GitHub's update-branch does: a merge of main into the release branch.
fixture_update_branch() {
  git -C "$TEST_AUTHOR" fetch origin main "$TEST_BRANCH" >&2
  git -C "$TEST_AUTHOR" switch -C "$TEST_BRANCH" "origin/$TEST_BRANCH" >&2
  git -C "$TEST_AUTHOR" merge --no-ff origin/main -m 'Merge main into release' >&2
}
# release-pr-update.yml, the workflow that updates the release branch on every push to main.
fixture_other_run_updates_branch() {
  fixture_update_branch
  git -C "$TEST_AUTHOR" push origin "$TEST_BRANCH" >&2
  echo 'other-update' >> "$TEST_EVENTS"
}
# A new commit on main, which release-pr-update.yml then merges into the release branch.
fixture_main_moves_and_other_run_updates() {
  git -C "$TEST_AUTHOR" switch main >&2
  git -C "$TEST_AUTHOR" commit --allow-empty -m "fix: change $(wc -l < "$TEST_EVENTS" | tr -d ' ')" >&2
  git -C "$TEST_AUTHOR" push origin main >&2
  fixture_other_run_updates_branch
}
fixture_once() {
  if [ ! -f "$TEST_ADVANCED" ]; then
    touch "$TEST_ADVANCED"
    "$@"
  fi
}
# The other workflow moving the branch under this run's own Git commands (TEST_OTHER_UPDATE).
git() {
  case "$TEST_OTHER_UPDATE:$1 $2" in
    'before-push:push origin') fixture_once fixture_other_run_updates_branch ;;
    'before-fetch:fetch origin')
      if [ -f "$TEST_ADVANCED.read" ]; then fixture_once fixture_other_run_updates_branch; fi
      ;;
    'after-update:fetch origin')
      if [ -f "$TEST_ADVANCED.updated" ]; then fixture_once fixture_main_moves_and_other_run_updates; fi
      ;;
    'every-push:push origin') fixture_main_moves_and_other_run_updates ;;
  esac
  command git "$@"
}
fixture_pr() {
  local sha
  if [ -f "$TEST_ADVANCED.pr-lag" ]; then
    sha=$(cat "$TEST_ADVANCED.pr-lag")
    rm -f "$TEST_ADVANCED.pr-lag"
  else
    sha=$(git --git-dir "$TEST_REMOTE" rev-parse "$TEST_BRANCH")
  fi
  jq -nc --arg sha "$sha" \
    --arg branch "$TEST_BRANCH" --arg status "$TEST_MERGE_STATUS" \
    --arg state "$(if [ -f "$TEST_PR_CLOSED" ]; then echo CLOSED; else echo OPEN; fi)" \
    --arg version "$TEST_VERSION" \
    '{baseRefName:"main", headRefName:$branch, headRefOid:$sha,
      headRepository:{name:"OpenWaggle"}, headRepositoryOwner:{login:"OpenWaggle"},
      isCrossRepository:false, mergeCommit:null, number:221, state:$state,
      title:("chore(release): v" + $version), url:"https://example.test/pull/221",
      mergeStateStatus:$status}'
}
fixture_merged_pr() {
  jq -nc --arg sha "$GITHUB_SHA" --arg branch "$TEST_BRANCH" --arg repository "$GITHUB_REPOSITORY" \
    --arg head "$(git --git-dir "$TEST_REMOTE" rev-parse "$TEST_BRANCH")" --arg version "$TEST_VERSION" \
    '{number:301, state:"closed", merged_at:"2026-11-09T00:00:00Z", merge_commit_sha:$sha,
      base:{ref:"main"}, head:{ref:$branch, sha:$head, repo:{full_name:$repository}},
      title:("chore(release): v" + $version), merged_by:{type:"User", login:"maintainer"}}'
}
gh() {
  case "$1 $2" in
    'pr list')
      if [ -f "$TEST_PR_EXISTS" ]; then fixture_pr | jq -sc '.'; else echo '[]'; fi
      ;;
    'pr create')
      touch "$TEST_PR_EXISTS"
      echo 'create' >> "$TEST_EVENTS"
      echo 'https://example.test/pull/221'
      ;;
    'pr view')
      case "$*" in
        *'--jq .number') echo 221 ;;
        *'--jq .headRefOid') fixture_pr | jq -r '.headRefOid' ;;
        *)
          fixture_pr
          if [ "$TEST_OTHER_UPDATE" = 'before-fetch' ]; then touch "$TEST_ADVANCED.read"; fi
          ;;
      esac
      ;;
    'api --method')
      test "$3" = 'PUT'
      if [ "$TEST_UPDATE_FAILS_ONCE" = 'true' ] && [ ! -f "$TEST_UPDATE_FAILED" ]; then
        touch "$TEST_UPDATE_FAILED"
        echo 'HTTP 502: Bad Gateway' >&2
        return 1
      fi
      test "$6" = "expected_head_sha=$(git --git-dir "$TEST_REMOTE" rev-parse "$TEST_BRANCH")"
      if [ "$TEST_OTHER_UPDATE" = 'wins' ] || [ "$TEST_OTHER_UPDATE" = 'wins-with-pr-lag' ]; then
        if [ "$TEST_OTHER_UPDATE" = 'wins-with-pr-lag' ]; then
          git --git-dir "$TEST_REMOTE" rev-parse "$TEST_BRANCH" > "$TEST_ADVANCED.pr-lag"
        fi
        fixture_other_run_updates_branch
        echo "gh: expected head sha didn't match current head ref. (HTTP 422)" >&2
        return 1
      fi
      fixture_update_branch
      if [ "$TEST_TAMPER_ON_UPDATE" = 'true' ]; then
        echo 'unexpected change' > "$TEST_AUTHOR/unexpected.txt"
        git -C "$TEST_AUTHOR" add unexpected.txt
        git -C "$TEST_AUTHOR" commit -m 'chore: unexpected update change' >&2
      fi
      git -C "$TEST_AUTHOR" push origin "$TEST_BRANCH" >&2
      echo 'update' >> "$TEST_EVENTS"
      if [ "$TEST_OTHER_UPDATE" = 'after-update' ]; then touch "$TEST_ADVANCED.updated"; fi
      if [ "$TEST_ADVANCE_DURING" = 'update' ]; then fixture_advance_main; fi
      ;;
    'api --paginate')
      test "$3" = "repos/$GITHUB_REPOSITORY/releases?per_page=100"
      test "$4 $5" = "--jq .[] | {tag_name, draft}"
      echo 'releases' >> "$TEST_EVENTS"
      if [ "$TEST_RELEASES_UNREADABLE" = 'true' ]; then
        echo 'HTTP 502: Bad Gateway' >&2
        return 1
      fi
      cat "$TEST_RELEASES"
      ;;
    'api repos/'*)
      case "$2" in
        "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls") fixture_merged_pr | jq -sc '.' ;;
        "repos/$GITHUB_REPOSITORY/pulls/301") fixture_merged_pr ;;
        "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?"*)
          jq -nc --arg sha "$(git --git-dir "$TEST_REMOTE" rev-parse "$TEST_BRANCH")" \
            '{workflow_runs:[{head_sha:$sha,event:"pull_request",id:$sha,status:"completed",conclusion:"success"}]}'
          ;;
        *) echo "Unexpected gh api path: $2" >&2; return 1 ;;
      esac
      ;;
    'run view')
      jq -nc --arg sha "$3" \
        '{attempt:1,conclusion:"success",event:"pull_request",headSha:$sha,status:"completed"}'
      ;;
    'run watch')
      echo "ci $3" >> "$TEST_EVENTS"
      if [ "$TEST_OTHER_UPDATE" = 'every-ci' ]; then fixture_main_moves_and_other_run_updates; fi
      if [ "$TEST_ADVANCE_DURING" = 'ci' ] && [ ! -f "$TEST_ADVANCED" ]; then
        fixture_advance_main
        case "$TEST_OTHER_UPDATE" in
          during-ci) fixture_other_run_updates_branch ;;
          # GitHub cancels the run of a head that a newer one replaced.
          cancels-ci) fixture_other_run_updates_branch; return 1 ;;
        esac
      fi
      if [ "$TEST_CLOSE_DURING_CI" = 'true' ]; then touch "$TEST_PR_CLOSED"; fi
      if [ "$TEST_CI_FAILS" = 'true' ]; then return 1; fi
      ;;
    *) echo "Unexpected gh command: $*" >&2; return 1 ;;
  esac
}
sleep() {
  if [ "$TEST_OTHER_UPDATE" = 'wins-with-pr-lag' ]; then
    return 0
  fi
  echo 'Unexpected polling delay' >&2
  return 1
}
`

/** Runs one workflow step's script under the GitHub mock; a failing step resolves, not rejects. */
export function runStep(script: string, cwd: string, env: NodeJS.ProcessEnv) {
  // The step runs with `set -u`: a fixture that does not use these still has to define them.
  const fixture = { TEST_OTHER_UPDATE: '', TEST_CI_FAILS: '', ...env }
  return execFile('bash', ['-c', `${GITHUB_MOCK}\n${script}`], { cwd, env: fixture }).then(
    (output) => ({ succeeded: true, ...output }),
    (error: unknown) => {
      assertMatching({ stdout: P.string, stderr: P.string }, error)
      return { succeeded: false, stdout: error.stdout, stderr: error.stderr }
    },
  )
}
