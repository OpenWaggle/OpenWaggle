import type { WorkspaceHandoffPeer, WorkspaceHandoffPeers } from './workspace-handoff-module-file'

/**
 * The peers of the emitted Workspace handoff module, held from when the main bundle hands them
 * over (`loadWorkspaceHandoff`) for the handoff's imports of them. The build resolves each of those
 * imports to a stand-in that reads its module here (scripts/vite/main-lazy-modules.ts).
 */
let provided: WorkspaceHandoffPeers | null = null

export function provideWorkspaceHandoffPeers(peers: WorkspaceHandoffPeers) {
  provided = peers
}

/** One peer's module. Throws before `provideWorkspaceHandoffPeers`: nothing may import one then. */
export function workspaceHandoffPeer(name: WorkspaceHandoffPeer) {
  if (provided === null) {
    throw new Error(
      `The Workspace handoff module imported ${name} before the main bundle handed it over.`,
    )
  }
  return provided[name]
}
