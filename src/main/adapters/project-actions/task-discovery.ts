import { decodeUnknownOrThrow } from '@shared/schema'
import { actionInvocationSchema } from '@shared/schemas/action-definitions'
import {
  ACTION_DEFINITION_LIMITS,
  type ActionInvocation,
  type DiscoveredProjectTask,
  type ProjectTaskReference,
  type ResolvedActionInvocation,
} from '@shared/types/action-definitions'
import { projectTaskArguments } from '@shared/utils/project-task-command'
import { describeProjectTaskRefusal } from '@shared/utils/project-task-refusal'
import { cargoAliasReader } from './cargo-alias-reader'
import { hatchScriptReader } from './hatch-script-reader'
import { packageScriptReader } from './package-script-reader'
import { type ProjectTaskReader, sameTaskReference } from './task-discovery-types'
import { resolveActionDirectory } from './task-source-files'

const READERS: readonly ProjectTaskReader[] = [
  packageScriptReader,
  hatchScriptReader,
  cargoAliasReader,
]

/**
 * Why each saved reference that discovery did not list was left out, when it was left out on
 * purpose. Each one is resolved on its own, as a launch would resolve it.
 */
async function refusedTasks(
  workspace: string,
  saved: readonly ProjectTaskReference[],
  listed: readonly DiscoveredProjectTask[],
) {
  const missing = saved.filter(
    (reference, index) =>
      !listed.some((task) => sameTaskReference(task.reference, reference)) &&
      saved.findIndex((other) => sameTaskReference(other, reference)) === index,
  )
  const resolved = await Promise.all(
    missing.flatMap((reference) =>
      READERS.filter((reader) => reader.provider === reference.provider).map((reader) =>
        reader.list(workspace, reference),
      ),
    ),
  )
  return resolved.flatMap((discovery) => discovery.refused ?? [])
}

/**
 * Fresh reads are intentional: a branch switch must never leave cached executable task bodies.
 * `saved` names the saved task references to explain when discovery leaves them out.
 */
export async function discoverProjectTasks(
  workspace: string,
  saved: readonly ProjectTaskReference[] = [],
) {
  const discoveries = await Promise.all(READERS.map((reader) => reader.list(workspace)))
  const tasks = discoveries.flatMap((discovery) => discovery.tasks)
  const diagnostics = discoveries.flatMap((discovery) => discovery.diagnostics)
  if (tasks.length > ACTION_DEFINITION_LIMITS.DISCOVERED_TASKS) {
    diagnostics.push({
      source: '.',
      message: 'Task discovery reached its size limit. Narrow the workspace package patterns.',
    })
  }
  const listed = tasks.slice(0, ACTION_DEFINITION_LIMITS.DISCOVERED_TASKS)
  const refused = await refusedTasks(workspace, saved, listed)
  return { tasks: listed, diagnostics, ...(refused.length ? { refused } : {}) }
}

export async function resolveActionInvocation(workspace: string, input: ActionInvocation) {
  const invocation = decodeUnknownOrThrow(actionInvocationSchema, input)
  if (invocation.type === 'command') {
    const result: ResolvedActionInvocation = {
      type: 'command',
      command: invocation.command,
      cwd: await resolveActionDirectory(workspace, invocation.directory),
    }
    return result
  }
  const reference = invocation.task
  const reader = READERS.find((candidate) => candidate.provider === reference.provider)
  if (!reader) throw new Error(`Unsupported task provider: ${reference.provider}`)
  const discovery = await reader.list(workspace, reference)
  const task = discovery.tasks.find((candidate) =>
    sameTaskReference(candidate.reference, reference),
  )
  if (!task) {
    const refusal = discovery.refused?.find((refused) =>
      sameTaskReference(refused.reference, reference),
    )?.refusal
    const reasons = [
      ...(refusal ? [describeProjectTaskRefusal(refusal)] : []),
      ...discovery.diagnostics.map((diagnostic) => diagnostic.message),
    ]
    throw new Error(
      `Task unavailable: ${reference.source} · ${reference.task}. ${reasons.join(' ')}`.trim(),
    )
  }
  if (task.runner === null) {
    throw new Error(task.unavailableReason ?? 'The project task runner could not be determined.')
  }
  const result: ResolvedActionInvocation = {
    type: 'executable',
    executable: task.runner,
    args: projectTaskArguments(reference),
    cwd: await resolveActionDirectory(workspace, reference.directory),
  }
  return result
}
