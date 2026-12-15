import { type NoteScope, PERSONAL_NOTES } from './note'

/**
 * Where the Run's Session works (#622 decision 10). A Worker works where its parent does: in its
 * Chat folder or in its project, so its own place stands for its parent's. `elsewhere` is a
 * Session in neither, such as one the `pi` command made outside a project.
 */
export type MemoryRunLocation =
  | { readonly kind: 'chat' }
  | {
      readonly kind: 'project'
      readonly projectPath: string
      /** Both "Use my Personal notes in projects" and this project's "Use my Personal notes here". */
      readonly personalNotes: boolean
      /** This project's "Keep notes for this project". */
      readonly projectNotes: boolean
    }
  | { readonly kind: 'elsewhere' }

/** What decides a Run's Memory: where its Session runs and who started the Run (decision 4). */
export interface MemoryRunFacts {
  readonly location: MemoryRunLocation
  /** Settings > Memory's "Notes in Chats". */
  readonly notesInChats: boolean
  /** The Session's Agent definition leaves notes on; `memory: false` turns them off. */
  readonly agentDefinitionMemory: boolean
  /** The Session is a Worker: it has a parent Session. */
  readonly worker: boolean
  /** A Scheduled task started the Run, a Heartbeat included. */
  readonly scheduledTask: boolean
  /** The Run is a Waggle. */
  readonly waggle: boolean
}

/** Why a Run that reads notes may not save one. */
export type MemoryReadOnlyReason = 'waggle' | 'scheduled-task' | 'worker' | 'project'

export type MemoryRunAccess =
  | {
      /** The note sets the Run reads: their always-loaded notes open the Session. */
      readonly reads: readonly NoteScope[]
      /** Where `save_note` writes. */
      readonly savesTo: NoteScope
    }
  | {
      readonly reads: readonly NoteScope[]
      readonly savesTo: null
      readonly readOnly: MemoryReadOnlyReason
    }

function readsAndHome(location: MemoryRunLocation, notesInChats: boolean) {
  if (location.kind === 'chat') {
    return notesInChats
      ? { reads: [PERSONAL_NOTES], home: PERSONAL_NOTES }
      : { reads: [], home: null }
  }
  if (location.kind === 'elsewhere') return { reads: [], home: null }
  const projectScope: NoteScope = { kind: 'project', projectPath: location.projectPath }
  return {
    reads: [
      ...(location.personalNotes ? [PERSONAL_NOTES] : []),
      ...(location.projectNotes ? [projectScope] : []),
    ],
    // A Session in a project saves only to that project's notes, never to Personal notes.
    home: location.projectNotes ? projectScope : null,
  }
}

function readOnlyReason(facts: MemoryRunFacts) {
  if (facts.waggle) return 'waggle'
  if (facts.scheduledTask) return 'scheduled-task'
  if (facts.worker) return 'worker'
  return null
}

/**
 * The Memory a Run gets, or null for none. The rules apply to each Run, not to the whole Session
 * (#622 decisions 4 and 10):
 *
 * - A Chat reads and saves Personal notes.
 * - A Session in a project reads Personal notes when both Personal-notes switches allow it, and
 *   that project's notes when it keeps them; it saves only to that project's notes.
 * - A Worker reads what its parent reads; a Run a Scheduled task started (a Heartbeat included)
 *   and a Waggle Run read what their Session reads. None of them saves.
 * - An Agent definition with `memory: false` gets nothing.
 */
export function memoryAccessForRun(facts: MemoryRunFacts) {
  if (!facts.agentDefinitionMemory) return null
  const { reads, home } = readsAndHome(facts.location, facts.notesInChats)
  if (reads.length === 0) return null
  const reason = readOnlyReason(facts)
  const access: MemoryRunAccess =
    reason === null && home !== null
      ? { reads, savesTo: home }
      : { reads, savesTo: null, readOnly: reason ?? 'project' }
  return access
}
