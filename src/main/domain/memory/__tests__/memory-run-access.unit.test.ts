import { describe, expect, it } from 'vitest'
import { type MemoryRunFacts, memoryAccessForRun } from '../memory-run-access'

const personal = { kind: 'personal' }
const repoNotes = { kind: 'project', projectPath: '/repo' }

const chatRun: MemoryRunFacts = {
  location: { kind: 'chat' },
  notesInChats: true,
  agentDefinitionMemory: true,
  worker: false,
  scheduledTask: false,
  waggle: false,
}

function projectRun(switches: { personalNotes: boolean; projectNotes: boolean }) {
  const facts: MemoryRunFacts = {
    ...chatRun,
    location: { kind: 'project', projectPath: '/repo', ...switches },
  }
  return facts
}

const personalInProject = projectRun({ personalNotes: true, projectNotes: false })
const projectNotesOn = projectRun({ personalNotes: true, projectNotes: true })

describe('what Memory a Run gets (#622 decisions 4 and 10)', () => {
  it.each([
    ['a Chat Run reads and saves Personal notes', chatRun, [personal], personal],
    // A Hive wake of a Chat Queen is an ordinary Chat Run here: nothing about it is in the facts.
    [
      'a Session in a project with Project notes on reads both and saves to the project',
      projectNotesOn,
      [personal, repoNotes],
      repoNotes,
    ],
    [
      'Project notes on and Personal notes off read only the project',
      projectRun({ personalNotes: false, projectNotes: true }),
      [repoNotes],
      repoNotes,
    ],
  ])('%s', (_label, facts, reads, savesTo) => {
    expect(memoryAccessForRun(facts)).toEqual({ reads, savesTo })
  })

  it.each([
    ['a Worker in a Chat', { ...chatRun, worker: true }, [personal], 'worker'],
    [
      'a Heartbeat Run in a Chat',
      { ...chatRun, scheduledTask: true },
      [personal],
      'scheduled-task',
    ],
    ['a Waggle Run', { ...personalInProject, waggle: true }, [personal], 'waggle'],
    [
      'a Worker in a project that keeps notes',
      { ...projectNotesOn, worker: true },
      [personal, repoNotes],
      'worker',
    ],
    [
      'a Scheduled task Run in a project that keeps notes',
      { ...projectNotesOn, scheduledTask: true },
      [personal, repoNotes],
      'scheduled-task',
    ],
    ['a Session in a project with Project notes off', personalInProject, [personal], 'project'],
  ])('%s reads and saves nothing', (_label, facts, reads, readOnly) => {
    expect(memoryAccessForRun(facts)).toEqual({ reads, savesTo: null, readOnly })
  })

  it.each([
    ['Notes in Chats is off', { ...chatRun, notesInChats: false }],
    ['its Agent definition says memory: false', { ...chatRun, agentDefinitionMemory: false }],
    [
      'a Worker whose Agent definition says memory: false',
      { ...chatRun, worker: true, agentDefinitionMemory: false },
    ],
    [
      'a Session in a project with both kinds of notes off',
      projectRun({ personalNotes: false, projectNotes: false }),
    ],
    ['a Session in neither a Chat nor a project', { ...chatRun, location: { kind: 'elsewhere' } }],
  ] as const)('gives none when %s', (_label, facts) => {
    expect(memoryAccessForRun(facts)).toBeNull()
  })
})
