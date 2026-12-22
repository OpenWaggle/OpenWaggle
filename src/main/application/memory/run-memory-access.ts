/**
 * The Memory rules of one Run (#622 decisions 4 and 10): where its Session works, with the switches
 * that apply there, and who started it.
 */
import { isChatSession } from '@shared/domain/chat-session'
import { projectMemorySettings } from '@shared/domain/project-memory-settings'
import type { SessionDetail } from '@shared/types/session'
import type { Settings } from '@shared/types/settings'
import { type MemoryRunLocation, memoryAccessForRun } from '../../domain/memory/memory-run-access'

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

/**
 * Where the Session works, with the switches that apply there. Project notes are stage 7 of #622:
 * until then no Run reads or saves them, whatever "Keep notes for this project" says.
 */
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
