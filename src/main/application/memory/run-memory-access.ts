/**
 * The Memory rules and session-project scoping of one Run (#622 decisions 4 and 10, ADR 0097).
 */
import { isChatSession } from '@shared/domain/chat-session'
import { projectMemorySettings } from '@shared/domain/project-memory-settings'
import type { SessionDetail } from '@shared/types/session'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { type MemoryRunLocation, memoryAccessForRun } from '../../domain/memory/memory-run-access'
import type { MemoryProviderShape } from '../../ports/memory-provider'
import { MemorySessionProject } from '../../ports/memory-providers'

export interface RunMemoryAccessInput {
  readonly settings: Pick<
    Settings,
    'memoryInChats' | 'memoryPersonalNotesInProjects' | 'memoryByProject'
  >
  readonly session: Pick<SessionDetail, 'projectPath' | 'chatFolderPath'>
  /** The Run's Session is a Worker. */
  readonly worker: boolean
  /** A Scheduled task started the Run, a Heartbeat included. */
  readonly scheduledTask: boolean
  /** The Run is a Waggle. */
  readonly waggle?: true
  /** The Session's Agent definition says `memory: false`. */
  readonly agentMemoryOff?: true
}

function runLocation(input: Pick<RunMemoryAccessInput, 'settings' | 'session'>) {
  const { session, settings } = input
  if (isChatSession(session)) return { kind: 'chat' } satisfies MemoryRunLocation
  if (session.projectPath === null) return { kind: 'elsewhere' } satisfies MemoryRunLocation
  const project = projectMemorySettings(settings.memoryByProject, session.projectPath)
  return {
    kind: 'project',
    projectPath: session.projectPath,
    personalNotes: settings.memoryPersonalNotesInProjects && project.usePersonalNotes,
    projectNotes: false,
  } satisfies MemoryRunLocation
}

/** The Memory rules of this Run (#622 decisions 4 and 10), or null when it gets none. */
export function runMemoryAccess(input: RunMemoryAccessInput) {
  return memoryAccessForRun({
    location: runLocation(input),
    notesInChats: input.settings.memoryInChats,
    agentDefinitionMemory: input.agentMemoryOff !== true,
    worker: input.worker,
    scheduledTask: input.scheduledTask,
    waggle: input.waggle === true,
  })
}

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
