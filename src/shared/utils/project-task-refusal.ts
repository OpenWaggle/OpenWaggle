import type { ProjectTaskRefusal } from '../types/action-definitions'

/** The list of workspace folders in the file that declares them. */
function workspaceList(declaredIn: ProjectTaskRefusal['declaredIn']) {
  return declaredIn === 'pnpm-workspace.yaml'
    ? '"packages" in pnpm-workspace.yaml'
    : '"workspaces" in package.json'
}

/** The sentence the Project Actions panel, a refused start and the agent show for a refusal. */
export function describeProjectTaskRefusal(refusal: ProjectTaskRefusal) {
  const folder = refusal.directory
  if (refusal.excludedBy !== undefined) {
    return `${folder} is not a workspace of this project, because "${refusal.excludedBy}" in ${refusal.declaredIn} leaves it out. Remove that pattern to run its scripts.`
  }
  return `${folder} is not a workspace of this project. Add it to ${workspaceList(refusal.declaredIn)} to run its scripts.`
}
