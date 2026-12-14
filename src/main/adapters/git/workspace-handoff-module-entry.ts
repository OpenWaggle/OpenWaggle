/**
 * The emitted Workspace handoff module (workspace-handoff-module-file.ts): the handoff and what
 * only it reaches, in a file of its own beside the main bundle. Nothing of the handoff runs when
 * the file loads. Its modules start when `loadWorkspaceHandoff` imports them, after the peers are
 * in place.
 */
import type { WorkspaceHandoffPeers } from './workspace-handoff-module-file'
import { provideWorkspaceHandoffPeers } from './workspace-handoff-module-peers'

export async function loadWorkspaceHandoff(peers: WorkspaceHandoffPeers) {
  provideWorkspaceHandoffPeers(peers)
  return import('./workspace-handoff-api')
}
