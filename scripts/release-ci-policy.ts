import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { readReleaseCiWorkflowJobs, type ReleaseCiWorkflowJob } from './release-ci-policy-workflow'
import { matchesReleaseCiWorkflowAstContract } from './package-release-validator-workflow-structure'
import {
  SESSION_PERFORMANCE_WORKFLOW_PATH,
  validateSessionPerformanceCiPolicy,
} from './release-ci-performance-policy'
import {
  CHECKOUT_STEP,
  ALLOWED_JOB_CONDITIONS,
  COMMIT_POLICY_CHECKOUT_STEP,
  CONCURRENCY_CANCEL_LINE,
  CONCURRENCY_GROUP,
  DISPATCH_GUARD_STEP,
  EXPECTED_STEPS,
  IMMUTABLE_ACTIONS,
  REQUIRED_COMMANDS,
} from './release-ci-policy-steps'

export const REQUIRED_CI_CHECKS = [
  'Commit Policy',
  'Typecheck & Lint',
  'Unit Tests',
  'Integration & Component Tests',
  'Integration Tests (2/2)',
  'Node Integration Tests (1/2)',
  'Node Integration Tests (2/2)',
  'MCP Conformance',
] as const
const EXPECTED_CI_JOBS = [
  ...REQUIRED_CI_CHECKS,
  'Session Performance',
  'Detect Changed Surfaces',
  'Package Consumer Rehearsal (Node 22.19.0)',
  'Website & Docs Rehearsal (Node 24.23.0)',
  'Classify Package Release Candidate',
  'Build and attest package artifacts (Release Please PR only)',
  'Package Release Candidate',
  'Package Release Gate',
] as const

const CI_WORKFLOW_PATH = '.github/workflows/ci.yml'
const CONCURRENCY_POLICY_FIELD_COUNT = 2
const REQUIRED_JOB_KEYS = ['name', 'runs-on', 'timeout-minutes', 'steps'] as const

function hasMainBranchTrigger(workflow: string, trigger: string) {
  return new RegExp(`^ {2}${trigger}:\\s*\\n {4}branches: \\[main\\]$`, 'm').test(workflow)
}

function readSteps(job: ReleaseCiWorkflowJob) {
  const starts = [...job.block.matchAll(/^ {6}- /gm)].map((match) => match.index)

  return starts.map((start, index) =>
    job.block.slice(start, starts[index + 1] ?? job.block.length).trimEnd(),
  )
}

function readTopLevelSection(workflow: string, sectionName: string) {
  const lines = workflow.split('\n')
  const sectionStart = lines.indexOf(`${sectionName}:`)
  if (sectionStart === -1) return []

  const values: string[] = []
  for (let index = sectionStart + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (line === undefined || (line.length > 0 && !line.startsWith(' '))) break
    if (line.trim().length > 0) values.push(line.trim())
  }

  return values
}

function isRequiredCheck(name: string): name is (typeof REQUIRED_CI_CHECKS)[number] {
  return REQUIRED_CI_CHECKS.some((checkName) => checkName === name)
}

function validateTriggers(workflow: string, violations: string[]) {
  if (!hasMainBranchTrigger(workflow, 'push')) violations.push('CI must run on pushes to main.')
  if (!hasMainBranchTrigger(workflow, 'pull_request')) {
    violations.push('CI must run on pull requests targeting main.')
  }
  if (!hasMainBranchTrigger(workflow, 'merge_group')) {
    violations.push(
      'CI must run on merge_group entries so the Full gate validates the merge result.',
    )
  }
}

function validateDispatchSupport(
  workflow: string,
  jobs: readonly ReleaseCiWorkflowJob[],
  violations: string[],
) {
  const dispatchInput =
    /^ {2}workflow_dispatch:\s*\n {4}inputs:\s*\n {6}head_sha:\s*\n(?: {8}.+\n)*? {8}required: true\s*\n {8}type: string$/m
  if (!dispatchInput.test(workflow)) {
    violations.push('CI must accept a required workflow_dispatch head_sha input.')
  }

  const requiredJobs = jobs.filter((job) => isRequiredCheck(job.name))
  const guardedJobs = requiredJobs.filter((job) => readSteps(job)[0] === DISPATCH_GUARD_STEP)
  const checkoutJobs = requiredJobs.filter((job) =>
    readSteps(job).some((step) => step === CHECKOUT_STEP || step === COMMIT_POLICY_CHECKOUT_STEP),
  )

  if (checkoutJobs.length !== REQUIRED_CI_CHECKS.length) {
    violations.push('CI must check out inputs.head_sha for workflow_dispatch validation.')
  }
  if (guardedJobs.length !== REQUIRED_CI_CHECKS.length) {
    violations.push(
      'CI workflow_dispatch must verify github.sha matches the immutable inputs.head_sha SHA.',
    )
    violations.push(
      'CI workflow_dispatch must validate inputs.head_sha as a canonical commit SHA in every required job.',
    )
  }

  for (const job of requiredJobs) {
    const steps = readSteps(job)
    const hasContract =
      steps[0] === DISPATCH_GUARD_STEP &&
      steps.some((step) => step === CHECKOUT_STEP || step === COMMIT_POLICY_CHECKOUT_STEP)
    if (!hasContract) {
      violations.push(`CI job ${job.name} must independently guard and check out inputs.head_sha.`)
    }
  }
}

function validateCommitPolicy(workflow: string, violations: string[]) {
  if (workflow.includes('chore(release):')) {
    violations.push('CI must not skip release commits; release commits require the same checks.')
  }
}

function validateConcurrency(workflow: string, violations: string[]) {
  const concurrency = readTopLevelSection(workflow, 'concurrency')
  if (
    concurrency.length !== CONCURRENCY_POLICY_FIELD_COUNT ||
    concurrency[0] !== CONCURRENCY_GROUP ||
    concurrency[1] !== CONCURRENCY_CANCEL_LINE
  ) {
    violations.push(
      'CI concurrency must isolate workflow_dispatch runs by inputs.head_sha, cancel stale duplicate work, and never cancel merge-queue validation.',
    )
  }
}

function validateSecurity(
  workflow: string,
  jobs: readonly ReleaseCiWorkflowJob[],
  violations: string[],
) {
  const permissions = readTopLevelSection(workflow, 'permissions')
  if (permissions.length !== 1 || permissions[0] !== 'contents: read') {
    violations.push('CI must grant only read access to repository contents.')
  }

  const requiredJobs = jobs.filter((job) => isRequiredCheck(job.name))
  for (const action of IMMUTABLE_ACTIONS) {
    const actionLine = `      - uses: ${action}`
    const usingJobs = requiredJobs.filter((job) =>
      readSteps(job).some((step) => step.startsWith(actionLine)),
    )
    if (usingJobs.length !== REQUIRED_CI_CHECKS.length) {
      violations.push(`CI must use ${action} in every required job.`)
    }
  }

  const mutableActionReference = /^\s*- uses: [^\s#]+@(?![0-9a-f]{40}(?:\s+#|$))/m
  if (mutableActionReference.test(workflow)) {
    violations.push('CI actions must be pinned to immutable full commit SHAs.')
  }

  for (const job of jobs) {
    if (!isRequiredCheck(job.name)) continue
    const steps = readSteps(job)
    for (const action of IMMUTABLE_ACTIONS) {
      const actionLine = `      - uses: ${action}`
      const uses = (list: readonly string[]) =>
        list.filter((step) => step.startsWith(actionLine)).length
      // Once, but setup-node again in a job whose fail-closed steps run the Host's tests on Node.js 26 too.
      const expected = Math.max(1, uses(EXPECTED_STEPS.get(job.name) ?? []))
      if (uses(steps) !== expected) {
        violations.push(
          `CI job ${job.name} must use ${action} ${expected === 1 ? 'exactly once' : `exactly ${String(expected)} times`}.`,
        )
      }
    }
  }
}

function validateRequiredJobContract(job: ReleaseCiWorkflowJob, violations: string[]) {
  if (!isRequiredCheck(job.name)) return
  const jobKeys = job.keys
  // A job may carry a job-level `if` only if it is registered in
  // ALLOWED_JOB_CONDITIONS with an exact condition (the release-pr-skipped test jobs).
  // Unit Tests runs on ubuntu-22.04 so its standalone Linux x64 Host tarball compiles native
  // addons against the glibc 2.35 floor; every other required job runs on ubuntu-latest.
  const expectedKeys = ALLOWED_JOB_CONDITIONS.has(job.name)
    ? [...REQUIRED_JOB_KEYS, 'if']
    : [...REQUIRED_JOB_KEYS]
  const contractRunner = job.name === 'Unit Tests' ? 'ubuntu-22.04' : 'ubuntu-latest'
  const hasExactJobContract =
    jobKeys.length === expectedKeys.length &&
    expectedKeys.every((key) => jobKeys.includes(key)) &&
    new RegExp(`^ {4}runs-on: ${contractRunner}$`, 'm').test(job.block)
  if (!hasExactJobContract) {
    violations.push(
      `CI job ${job.name} must keep the exact blocking job contract: name, ${contractRunner} runner, and steps only.`,
    )
  }
}

function validateConditionalJobs(jobs: readonly ReleaseCiWorkflowJob[], violations: string[]) {
  for (const requiredName of REQUIRED_CI_CHECKS) {
    if (ALLOWED_JOB_CONDITIONS.has(requiredName)) continue
    const job = jobs.find((candidate) => candidate.name === requiredName)
    if (job?.keys.includes('if')) {
      violations.push('CI required jobs must run unconditionally for every configured trigger.')
      break
    }
  }
  for (const [jobName, conditionLines] of ALLOWED_JOB_CONDITIONS) {
    const job = jobs.find((candidate) => candidate.name === jobName)
    if (job === undefined) continue
    const hasExactCondition = conditionLines.every((line) => job.block.includes(line))
    if (!hasExactCondition) {
      violations.push(`CI conditional job ${jobName} must keep its exact job-level condition.`)
    }
  }
}

function validateRequiredChecks(
  workflow: string,
  jobs: readonly ReleaseCiWorkflowJob[],
  violations: string[],
) {
  const jobNames = jobs.map((job) => job.name)
  if (
    jobNames.length !== EXPECTED_CI_JOBS.length ||
    EXPECTED_CI_JOBS.some((checkName) => !jobNames.includes(checkName))
  ) {
    violations.push(
      `CI must expose exactly these stable job names: ${EXPECTED_CI_JOBS.join(', ')}.`,
    )
  }
  validateConditionalJobs(jobs, violations)
  if (/^ {8}continue-on-error:/m.test(workflow)) {
    violations.push('CI required steps must not use continue-on-error.')
  }
  if (/^(?:defaults:| {4}defaults:)/m.test(workflow)) {
    violations.push('CI must not override the default shell for required steps.')
  }

  for (const job of jobs) {
    validateRequiredJobContract(job, violations)
    const expected = EXPECTED_STEPS.get(job.name)
    if (expected === undefined) continue
    const actual = readSteps(job)
    if (
      actual.length === expected.length &&
      actual.every((step, index) => step === expected[index])
    ) {
      continue
    }

    const requiredCommand = REQUIRED_COMMANDS.get(job.name)
    if (requiredCommand !== undefined) {
      const exactStep = `      - run: ${requiredCommand}`
      if (!actual.includes(exactStep)) {
        violations.push(
          `CI job ${job.name} must run ${requiredCommand} as an exact, fail-closed step.`,
        )
      }
    }
    violations.push(`CI job ${job.name} steps must match the fail-closed required sequence.`)
  }
}

export function validateReleaseCiPolicy(workflow: string) {
  const violations: string[] = []
  const jobs = readReleaseCiWorkflowJobs(workflow)

  if (!matchesReleaseCiWorkflowAstContract(workflow)) {
    violations.push('CI workflow must match its exact fail-closed AST contract.')
  }

  validateTriggers(workflow, violations)
  validateDispatchSupport(workflow, jobs, violations)
  validateCommitPolicy(workflow, violations)
  validateConcurrency(workflow, violations)
  validateSecurity(workflow, jobs, violations)
  validateRequiredChecks(workflow, jobs, violations)

  return violations
}

async function main() {
  const workflowPath = path.join(process.cwd(), CI_WORKFLOW_PATH)
  const performancePath = path.join(process.cwd(), SESSION_PERFORMANCE_WORKFLOW_PATH)
  const [workflow, performanceWorkflow] = await Promise.all([
    readFile(workflowPath, 'utf8'),
    readFile(performancePath, 'utf8'),
  ])
  const violations = [
    ...validateReleaseCiPolicy(workflow),
    ...validateSessionPerformanceCiPolicy(performanceWorkflow),
  ]

  if (violations.length === 0) {
    console.log('Release CI policy passed.')
    return
  }

  console.error(violations.join('\n'))
  process.exitCode = 1
}

if (import.meta.main) {
  void main().catch((error: unknown) => {
    console.error(String(error))
    process.exitCode = 1
  })
}
