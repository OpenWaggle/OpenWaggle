import * as Effect from 'effect/Effect'
import { platformPath } from '../../../platform/platform-services'

/** The MCP roots a server is offered for the folder it works in: that folder alone. */
export function workingFolderRoots(cwd: string) {
  const path = platformPath()
  return [{ uri: Effect.runSync(path.toFileUrl(cwd)).href, name: path.basename(cwd) }]
}
