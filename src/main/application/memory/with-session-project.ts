/**
 * Says which project a Run's Session belongs to, for every Memory operation the Run makes (ADR
 * 0097). A provider a project's own extension registered is offered only to Sessions of that
 * project; the coordinator reads the project from `MemorySessionProject`, which this wrapper
 * provides to each call. A Chat has no project, so it is offered none of them.
 *
 * Names every member instead of spreading the provider: the coordinator reports the write
 * destination's kind through a getter (ADR 0097).
 */
import * as Effect from 'effect/Effect'
import type { MemoryProviderShape } from '../../ports/memory-provider'
import { MemorySessionProject } from '../../ports/memory-providers'

export function inSessionProject<A, E>(projectPath: string | null, effect: Effect.Effect<A, E>) {
  return Effect.provideService(effect, MemorySessionProject, { projectPath })
}

export function withSessionProject(provider: MemoryProviderShape, projectPath: string | null) {
  const { setLoad, checkSaveTarget } = provider
  const scoped: MemoryProviderShape = {
    get kind() {
      return provider.kind
    },
    list: (request) => inSessionProject(projectPath, provider.list(request)),
    search: (request) => inSessionProject(projectPath, provider.search(request)),
    save: (request) => inSessionProject(projectPath, provider.save(request)),
    delete: (request) => inSessionProject(projectPath, provider.delete(request)),
    listBySourceSession: (request) =>
      inSessionProject(projectPath, provider.listBySourceSession(request)),
    ...(setLoad === undefined
      ? {}
      : { setLoad: (request) => inSessionProject(projectPath, setLoad(request)) }),
    ...(checkSaveTarget === undefined
      ? {}
      : { checkSaveTarget: (request) => inSessionProject(projectPath, checkSaveTarget(request)) }),
  }
  return scoped
}
