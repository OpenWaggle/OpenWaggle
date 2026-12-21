/**
 * The `create-group` and `add-attempt` commands (ADR 0100): validate, write the group and its
 * planned members, launch them, then publish. A refusal comes before any Session exists.
 */
import { MIN_ATTEMPTS_PER_GROUP } from '@shared/constants/parallel-waggle'
import type {
  AddParallelWaggleAttemptCommand,
  CreateParallelWaggleGroupCommand,
  ParallelWaggleCreateVariant,
} from '@shared/types/parallel-waggle'
import type { ParallelWaggleGroupId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
  ParallelWaggleStoredVariant,
} from '../../ports/parallel-waggle-group-repository'
import { applied, refusal, type ParallelWaggleContext } from './parallel-waggle-context'
import { copyPromptAttachments, dropRefusedMembers, launchMembers } from './parallel-waggle-launch'
import {
  memberWorkspace,
  planGroup,
  plannedAttempts,
  refuseAddAttempt,
} from './parallel-waggle-plan'
import { stopMember } from './parallel-waggle-keep'
import { endGroup, publishGroup } from './parallel-waggle-publish'

const logger = createLogger('parallel-waggle')

/** Answers a command by what the group looks like now. */
export function answerWithGroup(
  ctx: ParallelWaggleContext,
  groupId: ParallelWaggleGroupId,
  createdMemberIds: Parameters<typeof applied>[1],
) {
  return publishGroup(ctx, groupId).pipe(
    Effect.map((reading) =>
      applied(reading?.kind === 'active' ? reading.summary : null, createdMemberIds),
    ),
  )
}

/**
 * A replay of a command that made members: the ones its first run left unlaunched are launched,
 * and the answer is the group as it is now. Null when no member carries the command's key.
 */
export function replayEarlierCommand(
  ctx: ParallelWaggleContext,
  group: Parameters<typeof launchMembers>[1],
  commandKey: string,
) {
  return Effect.gen(function* () {
    const earlier = yield* ctx.repository.findMembersByCommandKey(group.id, commandKey)
    if (earlier.length === 0) return null
    yield* launchMembers(
      ctx,
      group,
      earlier.filter((member) => member.membership === 'active' && member.sessionId === null),
    )
    return yield* answerWithGroup(
      ctx,
      group.id,
      earlier.map((member) => member.id),
    )
  })
}

/** A replay of `create-group`: the first command's group, once more launched where it stopped. */
function replayCreate(ctx: ParallelWaggleContext, groupId: ParallelWaggleGroupId) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(groupId)
    if (group === null) return refusal('group-not-found', 'The group no longer exists.')
    const members = yield* ctx.repository.listMembers(groupId)
    yield* launchMembers(
      ctx,
      group,
      members.filter((member) => member.membership === 'active' && member.sessionId === null),
    )
    return yield* answerWithGroup(
      ctx,
      groupId,
      members.filter((member) => member.role === 'attempt').map((member) => member.id),
    )
  })
}

function prepareVariantMembers(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  commandKey: string,
  variants: readonly ParallelWaggleCreateVariant[],
) {
  return Effect.gen(function* () {
    const workspace = memberWorkspace(group.projectPath, group.workspace)
    const members: ParallelWaggleMemberRecord[] = []
    const storedVariants: ParallelWaggleStoredVariant[] = []
    const callerAttachmentIds: string[] = []
    for (const variant of variants) {
      const attachmentIds = variant.prompt.attachments.map((attachment) => attachment.id)
      callerAttachmentIds.push(...attachmentIds)
      const variantAttempts = variant.models.reduce((sum, entry) => sum + entry.attempts, 0)
      const copies = yield* copyPromptAttachments(ctx, {
        attachmentIds,
        from: 'caller',
        attempts: variantAttempts,
        retainFor: 'group',
      }).pipe(Effect.result)
      if (copies._tag === 'Failure') {
        return refusal(
          'workspace-unavailable',
          `The attachments could not be prepared: ${copies.failure.message}`,
        )
      }
      members.push(
        ...plannedAttempts({
          ctx,
          groupId: group.id,
          commandKey,
          selections: variant.models,
          firstIndex: members.length,
          workspace,
          attachmentSets: copies.success.sets,
          variantLabel: variant.label,
          launchPrompt: variant.prompt.text,
        }),
      )
      storedVariants.push({
        label: variant.label,
        promptText: variant.prompt.text,
        attachmentIds: copies.success.kept,
      })
    }
    return {
      record: {
        ...group,
        promptAttachmentIds: storedVariants[0]?.attachmentIds ?? [],
        variants: storedVariants,
      },
      members,
      callerAttachmentIds: [...new Set(callerAttachmentIds)],
    }
  })
}

export function createGroup(ctx: ParallelWaggleContext, command: CreateParallelWaggleGroupCommand) {
  return Effect.gen(function* () {
    const earlier = yield* ctx.repository.findGroupByKey(command.idempotencyKey)
    if (earlier !== null) return yield* replayCreate(ctx, earlier.id)
    const plan = yield* planGroup(ctx, command)
    if ('status' in plan) return plan
    const { group, attempts } = plan
    let record: ParallelWaggleGroupRecord
    let members: ParallelWaggleMemberRecord[]
    let callerAttachmentIds: readonly string[]
    if (command.variants && command.variants.length > 0) {
      const prepared = yield* prepareVariantMembers(
        ctx,
        group,
        command.idempotencyKey,
        command.variants,
      )
      if ('status' in prepared) return prepared
      ;({ record, members, callerAttachmentIds } = prepared)
    } else {
      const attachmentIds = command.prompt.attachments.map((attachment) => attachment.id)
      const copies = yield* copyPromptAttachments(ctx, {
        attachmentIds,
        from: 'caller',
        attempts,
        retainFor: 'group',
      }).pipe(Effect.result)
      if (copies._tag === 'Failure') {
        return refusal(
          'workspace-unavailable',
          `The attachments could not be prepared: ${copies.failure.message}`,
        )
      }
      members = plannedAttempts({
        ctx,
        groupId: group.id,
        commandKey: command.idempotencyKey,
        selections: command.models,
        firstIndex: 0,
        workspace: memberWorkspace(group.projectPath, group.workspace),
        attachmentSets: copies.success.sets,
      })
      record = { ...group, promptAttachmentIds: copies.success.kept }
      callerAttachmentIds = attachmentIds
    }
    yield* ctx.repository.insertGroup(record, members)
    // The originals bind to no Session; the copies are what the Attempts and the group hold.
    yield* ctx.sessions
      .discardAttachments({ attachmentIds: callerAttachmentIds, owner: 'caller' })
      .pipe(Effect.catch(() => Effect.void))
    return yield* finishFanOut(
      ctx,
      record,
      members.map((member) => member.id),
    )
  })
}

/** Launches the planned members; a group left with fewer than two Attempts is not made. */
function finishFanOut(
  ctx: ParallelWaggleContext,
  group: Parameters<typeof launchMembers>[1],
  memberIds: Parameters<typeof applied>[1],
) {
  return Effect.gen(function* () {
    const planned = yield* ctx.repository.listMembers(group.id)
    const launched = yield* launchMembers(ctx, group, planned)
    const refused = yield* dropRefusedMembers(ctx, launched)
    if (
      refused !== null &&
      launched.filter((entry) => entry.launch.status !== 'refused').length < MIN_ATTEMPTS_PER_GROUP
    ) {
      const records = yield* ctx.repository.listMembers(group.id)
      const recordById = new Map(records.map((record) => [record.id, record]))
      for (const { member, launch } of launched) {
        if (launch.status !== 'launched') continue
        const record = recordById.get(member.id)
        if (record?.sessionId == null) continue
        // The Run it started is stopped first: an archived Session is not left running.
        yield* stopMember(ctx, record)
        yield* ctx.sessions
          .archive(record.sessionId)
          .pipe(
            Effect.catch((error) =>
              Effect.sync(() =>
                logger.warn('Could not archive an Attempt', { error: error.message }),
              ),
            ),
          )
      }
      yield* endGroup(ctx, group, 'dissolved')
      return refusal('model-unavailable', refused)
    }
    return yield* answerWithGroup(ctx, group.id, memberIds)
  })
}

export function addAttempt(ctx: ParallelWaggleContext, command: AddParallelWaggleAttemptCommand) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(command.groupId)
    if (group === null) return refusal('group-not-found', 'The group no longer exists.')
    if (group.status !== 'active') {
      return refusal('group-not-active', 'The group is no longer active.')
    }
    const replay = yield* replayEarlierCommand(ctx, group, command.idempotencyKey)
    if (replay !== null) return replay
    const existing = yield* ctx.repository.listMembers(group.id)
    const refused = yield* refuseAddAttempt(ctx, group, command, existing)
    if (refused !== null) return refused
    const targetVariant =
      group.variants && group.variants.length > 0
        ? (group.variants.find((variant) => variant.label === command.variantLabel) ??
          group.variants[0])
        : undefined
    const copies = yield* copyPromptAttachments(ctx, {
      attachmentIds: targetVariant ? targetVariant.attachmentIds : group.promptAttachmentIds,
      from: 'retained',
      attempts: command.selection.attempts,
      retainFor: 'none',
    }).pipe(Effect.result)
    if (copies._tag === 'Failure') {
      return refusal(
        'workspace-unavailable',
        `The attachments could not be prepared: ${copies.failure.message}`,
      )
    }
    const firstIndex =
      1 +
      Math.max(
        -1,
        ...existing.filter((member) => member.role === 'attempt').map((member) => member.index),
      )
    const members = plannedAttempts({
      ctx,
      groupId: group.id,
      commandKey: command.idempotencyKey,
      selections: [command.selection],
      firstIndex,
      workspace: memberWorkspace(group.projectPath, group.workspace),
      attachmentSets: copies.success.sets,
      ...(targetVariant
        ? { variantLabel: targetVariant.label, launchPrompt: targetVariant.promptText }
        : {}),
    })
    yield* ctx.repository.insertMembers(members)
    // A new Attempt gives an automatic Fusion that found too few finished Attempts another chance.
    if (group.autoFusionState === 'skipped') {
      yield* ctx.repository.setAutoFusionState(group.id, 'waiting')
    }
    const launched = yield* launchMembers(ctx, group, members)
    const message = yield* dropRefusedMembers(ctx, launched)
    if (message !== null && launched.every((entry) => entry.launch.status === 'refused')) {
      return refusal('model-unavailable', message)
    }
    return yield* answerWithGroup(
      ctx,
      group.id,
      members.map((member) => member.id),
    )
  })
}
