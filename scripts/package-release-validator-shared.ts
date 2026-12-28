import {
  parsePackageReleaseWorkflow,
  workflowActionUses,
} from './package-release-validator-workflow-structure'
import { RELEASE_PLEASE_CONTRACT } from './release-please-contract'

export const DIRECT_NODE = 'node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON'

const APPROVED_ACTIONS = [
  {
    name: 'actions/attest-build-provenance',
    sha: '96278af6caaf10aea03fd8d33a09a777ca52d62f',
    version: 'v3',
  },
  { name: 'actions/cache', sha: '55cc8345863c7cc4c66a329aec7e433d2d1c52a9', version: 'v6' },
  { name: 'actions/checkout', sha: 'd23441a48e516b6c34aea4fa41551a30e30af803', version: 'v6' },
  {
    name: 'actions/download-artifact',
    sha: '9000827ccba6bdab643e8b6fd33ac0654aef8333',
    version: 'v8',
  },
  { name: 'actions/setup-node', sha: '8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce', version: 'v7' },
  {
    name: 'actions/upload-artifact',
    sha: 'cf430e030ddbb5b0abf93d22962f4752f3646cd9',
    version: 'v7',
  },
  {
    name: 'googleapis/release-please-action',
    sha: RELEASE_PLEASE_CONTRACT.actionSha,
    version: RELEASE_PLEASE_CONTRACT.actionVersion,
  },
  { name: 'oven-sh/setup-bun', sha: '0c5077e51419868618aeaa5fe8019c62421857d6', version: 'v2' },
  { name: 'pnpm/action-setup', sha: '73e46992e05b19abd31f2f3c20e0e7370d762115', version: 'v6' },
] as const

/*
 * These exact local references execute source from the caller's commit. CI pins its
 * required step sequence, and the delegated performance workflow has its own checked
 * AST contract. This is not a blanket exemption for arbitrary local workflows.
 */
const REPO_OWNED_ACTION_REFS: readonly string[] = [
  './.github/actions/bun-install',
  './.github/workflows/session-performance.yml',
]

export function addViolation(condition: boolean, message: string, violations: string[]) {
  if (condition) violations.push(message)
}

export function requireText(
  source: string,
  requirements: readonly (readonly [string, string])[],
  violations: string[],
) {
  for (const [snippet, message] of requirements) {
    addViolation(!source.includes(snippet), message, violations)
  }
}

export function workflowJobBlock(workflowText: string, jobName: string) {
  const marker = `  ${jobName}:\n`
  const start = workflowText.indexOf(marker)
  if (start < 0) return ''
  const remainder = workflowText.slice(start + marker.length)
  const nextJob = remainder.search(/^ {2}[a-zA-Z0-9_-]+:\s*$/m)
  return nextJob < 0 ? remainder : remainder.slice(0, nextJob)
}

function validateWorkflowActions(
  workflowPath: string,
  workflowRoot: unknown,
  violations: string[],
) {
  const approvedByName = new Map<string, (typeof APPROVED_ACTIONS)[number]>(
    APPROVED_ACTIONS.map((action) => [action.name, action]),
  )
  for (const use of workflowActionUses(workflowRoot)) {
    if (use.ref === undefined) {
      violations.push(`${workflowPath} uses values must be strings.`)
      continue
    }
    if (REPO_OWNED_ACTION_REFS.includes(use.ref)) {
      continue
    }
    const separator = use.ref.lastIndexOf('@')
    const name = separator < 0 ? use.ref : use.ref.slice(0, separator)
    const approved = approvedByName.get(name)
    addViolation(
      approved === undefined,
      `${workflowPath} executes unapproved action ${name}.`,
      violations,
    )
    if (approved === undefined) continue
    const expectedRef = `${approved.name}@${approved.sha}`
    addViolation(
      use.ref !== expectedRef,
      `${workflowPath} must execute ${approved.name} at its approved immutable ${approved.version} SHA.`,
      violations,
    )
    addViolation(
      use.versionComment !== approved.version,
      `${workflowPath} ${approved.name} uses must retain the approved # ${approved.version} comment.`,
      violations,
    )
  }
}

export function validateYaml(workflowPath: string, workflowText: string, violations: string[]) {
  const parsed = parsePackageReleaseWorkflow(workflowText)
  for (const error of parsed.errors) {
    violations.push(`${workflowPath} must contain valid YAML: ${error}`)
  }
  validateWorkflowActions(workflowPath, parsed.root, violations)
}
