import { matchBy } from '@openwaggle/ts-match'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type {
  ParallelWaggleMemberReply,
  ParallelWaggleOperationOutcome,
  ParallelWaggleOperationResponse,
} from '@shared/types/parallel-waggle-operations'
import { writeCliStdout } from './cli-stdout'
import { sessionsCliResponseText } from './sessions-cli-output'

type Member = ParallelWaggleGroupSummary['members'][number]

function diffText(member: Member) {
  return member.diff === null
    ? 'no diff'
    : `+${String(member.diff.additions)} -${String(member.diff.deletions)} in ${String(member.diff.files)} file${member.diff.files === 1 ? '' : 's'}`
}

function indented(text: string) {
  return text
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')
}

function memberBlock(member: Member, replies: ReadonlyMap<string, ParallelWaggleMemberReply>) {
  const label = member.role === 'fusion' ? 'Fusion' : `Attempt ${String(member.index + 1)}`
  const header = `${label}  ${member.model} (${member.thinkingLevel})  ${member.state}  ${diffText(member)}  session ${member.sessionId}`
  const reply = replies.get(member.sessionId)
  const text = reply?.reply ?? member.replyExcerpt
  if (text === null || text === undefined) return header
  const cut = reply?.truncated === true ? '\n    … (cut; read the Session for the rest)' : ''
  return `${header}\n  Reply:\n${indented(text)}${cut}`
}

/** One group as `read`, `wait` and `run` print it: each Attempt's status, reply, diff and Session. */
export function describeGroup(
  group: ParallelWaggleGroupSummary,
  replies: readonly ParallelWaggleMemberReply[],
  state: string,
) {
  const bySession = new Map(replies.map((reply) => [reply.sessionId, reply]))
  return [
    `Group ${group.id}  ${group.title}  [${state}]`,
    ...group.members.map((member) => memberBlock(member, bySession)),
  ].join('\n')
}

function groupLine(group: ParallelWaggleGroupSummary) {
  const attempts = group.members.filter((member) => member.role === 'attempt').length
  return `${group.id}  ${group.title}  [${group.status}]  ${String(attempts)} attempts`
}

export function describeWaggleOutcome(outcome: ParallelWaggleOperationOutcome) {
  return matchBy(outcome, 'effect')
    .with('group', (read) =>
      describeGroup(
        read.group,
        read.replies,
        read.settled ? 'settled' : read.timedOut ? 'still running (timed out)' : 'running',
      ),
    )
    .with('started', (run) =>
      run.group === null ? `Started group ${run.groupId}` : describeGroup(run.group, [], 'started'),
    )
    .with('changed', (change) =>
      change.group === null
        ? 'The group is no longer a group.'
        : describeGroup(change.group, [], change.group.status),
    )
    .with('listed', (list) =>
      list.groups.length === 0
        ? 'No Parallel Waggle groups.'
        : list.groups.map(groupLine).join('\n'),
    )
    .with('kept', (kept) => `Kept session ${kept.keptSessionId}; the other Attempts are archived.`)
    .with('rejected', (rejected) => `${rejected.message} (${rejected.code})`)
    .exhaustive()
}

/** Prints a response in `--json`'s envelope or as text. */
export function writeWaggleCliResponse(
  command: `waggle ${string}`,
  response: ParallelWaggleOperationResponse,
  json: boolean,
) {
  return writeCliStdout(
    json
      ? sessionsCliResponseText(command, { contract: 'parallel-waggle-v1', response }, true)
      : `${describeWaggleOutcome(response.outcome)}\n`,
  )
}
