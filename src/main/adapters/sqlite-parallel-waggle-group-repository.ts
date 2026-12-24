import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import {
  ParallelWaggleGroupRepository,
  type ParallelWaggleGroupRepositoryShape,
  type ParallelWaggleMemberRecord,
} from '../ports/parallel-waggle-group-repository'
import {
  encodeAuthority,
  GROUP_COLUMNS,
  groupFromRow,
  type GroupRow,
  MEMBER_COLUMNS,
  MEMBER_ORDER,
  memberFromRow,
  type MemberRow,
} from './sqlite-parallel-waggle-group-rows'

function insertMemberRow(sql: SqlClient.SqlClient, member: ParallelWaggleMemberRecord) {
  return sql`INSERT INTO parallel_waggle_members (
        id, group_id, session_id, command_key, role, model, thinking_level, member_index, workspace,
        fusion_mode, fusion_source_member_ids_json, variant_label, launch_prompt,
        launch_attachment_ids_json, state, membership, created_at, updated_at
      ) VALUES (
        ${member.id}, ${member.groupId}, ${member.sessionId}, ${member.commandKey}, ${member.role},
        ${member.model}, ${member.thinkingLevel}, ${member.index}, ${member.workspace},
        ${member.fusion?.mode ?? null},
        ${member.fusion === null ? null : JSON.stringify(member.fusion.sourceMemberIds)},
        ${member.variantLabel ?? null},
        ${member.launchPrompt}, ${JSON.stringify(member.launchAttachmentIds)},
        ${member.state}, ${member.membership}, ${member.createdAt}, ${member.updatedAt}
      )`
}

/** Reads, inserts and the automatic Fusion's claim. */
function readAndInsertMethods(sql: SqlClient.SqlClient) {
  return {
    findGroupByKey: (key) =>
      sql<GroupRow>`SELECT ${sql.unsafe(GROUP_COLUMNS)} FROM parallel_waggle_groups
        WHERE idempotency_key = ${key}`.pipe(
        Effect.map((rows) => (rows[0] ? groupFromRow(rows[0]) : null)),
        Effect.orDie,
      ),
    getGroup: (id) =>
      sql<GroupRow>`SELECT ${sql.unsafe(GROUP_COLUMNS)} FROM parallel_waggle_groups WHERE id = ${id}`.pipe(
        Effect.map((rows) => (rows[0] ? groupFromRow(rows[0]) : null)),
        Effect.orDie,
      ),
    listActiveGroups: () =>
      sql<GroupRow>`SELECT ${sql.unsafe(GROUP_COLUMNS)} FROM parallel_waggle_groups
        WHERE status = 'active' ORDER BY created_at DESC, id`.pipe(
        Effect.map((rows) => rows.map(groupFromRow)),
        Effect.orDie,
      ),
    insertGroup: (group, members) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const sessionIds = members.flatMap((member) =>
              member.sessionId === null ? [] : [member.sessionId],
            )
            if (sessionIds.length > 0) {
              // Checked in the transaction that inserts, so two groups never both take a Session.
              const taken = yield* sql<{
                readonly id: string
              }>`SELECT id FROM parallel_waggle_members
                WHERE session_id IN ${sql.in(sessionIds)} LIMIT 1`
              if (taken.length > 0) return false
            }
            const authorityJson = encodeAuthority(group.authority)
            const variantsJson =
              group.variants && group.variants.length > 0 ? JSON.stringify(group.variants) : null
            yield* sql`INSERT INTO parallel_waggle_groups (
                id, idempotency_key, project_path, title, prompt_text, prompt_attachment_ids_json,
                variants_json, base_ref, base_commit, workspace_mode, auto_fuse, fusion_model,
                fusion_thinking_level, auto_fusion_state, auto_fusion_claimed_at,
                auto_fusion_member_id, authorization_ceiling, authority_json, status, created_at,
                updated_at
              ) VALUES (
                ${group.id}, ${group.idempotencyKey}, ${group.projectPath}, ${group.title},
                ${group.promptText}, ${JSON.stringify(group.promptAttachmentIds)}, ${variantsJson},
                ${group.baseRef}, ${group.baseCommit}, ${group.workspace}, ${group.autoFuse ? 1 : 0},
                ${group.fusionModel}, ${group.fusionThinkingLevel}, ${group.autoFusionState},
                ${group.autoFusionClaimedAt}, ${group.autoFusionMemberId}, ${group.authorizationCeiling},
                ${authorityJson}, ${group.status},
                ${group.createdAt}, ${group.updatedAt}
              )`
            for (const member of members) yield* insertMemberRow(sql, member)
            return true
          }),
        )
        .pipe(Effect.orDie),
    insertMembers: (members) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            for (const member of members) yield* insertMemberRow(sql, member)
            const [first] = members
            if (first) {
              yield* sql`UPDATE parallel_waggle_groups SET updated_at = ${first.updatedAt}
                WHERE id = ${first.groupId}`
            }
          }),
        )
        .pipe(Effect.orDie),
    releaseUnrecordedAutoFusionClaims: (groupId) => {
      const target = groupId ?? null
      return sql<{ readonly id: string }>`UPDATE parallel_waggle_groups
        SET auto_fusion_state = 'waiting', auto_fusion_claimed_at = NULL, updated_at = ${Date.now()}
        WHERE status = 'active' AND auto_fusion_state = 'started'
          AND auto_fusion_member_id IS NULL
          AND (${target} IS NULL OR id = ${target}) RETURNING id`.pipe(
        Effect.map((rows) => rows.length),
        Effect.orDie,
      )
    },
    insertAutoFusionMember: (member) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            yield* insertMemberRow(sql, member)
            yield* sql`UPDATE parallel_waggle_groups
              SET auto_fusion_member_id = ${member.id}, updated_at = ${member.updatedAt}
              WHERE id = ${member.groupId}`
          }),
        )
        .pipe(Effect.orDie),
    listMembers: (groupId) =>
      sql<MemberRow>`SELECT ${sql.unsafe(MEMBER_COLUMNS)} FROM parallel_waggle_members
        WHERE group_id = ${groupId} ${sql.unsafe(MEMBER_ORDER)}`.pipe(
        Effect.map((rows) => rows.map(memberFromRow)),
        Effect.orDie,
      ),
    findMembersByCommandKey: (groupId, commandKey) =>
      sql<MemberRow>`SELECT ${sql.unsafe(MEMBER_COLUMNS)} FROM parallel_waggle_members
        WHERE group_id = ${groupId} AND command_key = ${commandKey} ${sql.unsafe(MEMBER_ORDER)}`.pipe(
        Effect.map((rows) => rows.map(memberFromRow)),
        Effect.orDie,
      ),
    findMemberBySession: (sessionId) =>
      sql<MemberRow>`SELECT ${sql.unsafe(MEMBER_COLUMNS)} FROM parallel_waggle_members
        WHERE session_id = ${sessionId}`.pipe(
        Effect.map((rows) => (rows[0] ? memberFromRow(rows[0]) : null)),
        Effect.orDie,
      ),
    listUnlaunchedMembers: () =>
      sql<MemberRow>`SELECT ${sql.unsafe(MEMBER_COLUMNS)} FROM parallel_waggle_members
        WHERE session_id IS NULL AND membership = 'active'
          AND group_id IN (SELECT id FROM parallel_waggle_groups WHERE status = 'active')
        ORDER BY created_at, id`.pipe(
        Effect.map((rows) => rows.map(memberFromRow)),
        Effect.orDie,
      ),
  } satisfies Partial<ParallelWaggleGroupRepositoryShape>
}

/** The Sessions a member row holds: what makes a Session ineligible for Ask other models. */
function heldSessionMethods(sql: SqlClient.SqlClient) {
  return {
    listHeldSessionIds: () =>
      sql<{ session_id: string }>`SELECT session_id FROM parallel_waggle_members
        WHERE session_id IS NOT NULL ORDER BY created_at, id`.pipe(
        Effect.map((rows) => rows.map((row) => SessionId(row.session_id))),
        Effect.orDie,
      ),
  } satisfies Partial<ParallelWaggleGroupRepositoryShape>
}

/** The updates of a member or a group. */
function updateMethods(sql: SqlClient.SqlClient) {
  return {
    setMemberSession: (memberId, sessionId) =>
      sql`UPDATE parallel_waggle_members SET session_id = ${sessionId}, updated_at = ${Date.now()}
        WHERE id = ${memberId}`.pipe(Effect.asVoid, Effect.orDie),
    setMemberState: (memberId, state) =>
      sql`UPDATE parallel_waggle_members SET state = ${state}, updated_at = ${Date.now()}
        WHERE id = ${memberId} AND state <> ${state}`.pipe(Effect.asVoid, Effect.orDie),
    setMembership: (memberIds, membership) =>
      memberIds.length === 0
        ? Effect.void
        : sql`UPDATE parallel_waggle_members SET membership = ${membership}, updated_at = ${Date.now()}
            WHERE id IN ${sql.in(memberIds)}`.pipe(Effect.asVoid, Effect.orDie),
    setGroupStatus: (groupId, status) =>
      sql`UPDATE parallel_waggle_groups SET status = ${status}, updated_at = ${Date.now()},
          closed_at = ${status === 'active' ? null : Date.now()}
        WHERE id = ${groupId}`.pipe(Effect.asVoid, Effect.orDie),
    setGroupHold: (groupId, hold) => {
      return sql`UPDATE parallel_waggle_groups
        SET authorization_ceiling = ${hold.authorizationCeiling},
          authority_json = ${encodeAuthority(hold.authority)}, updated_at = ${Date.now()}
        WHERE id = ${groupId}`.pipe(Effect.asVoid, Effect.orDie)
    },
    deleteGroup: (groupId) =>
      sql`DELETE FROM parallel_waggle_groups WHERE id = ${groupId}`.pipe(
        Effect.asVoid,
        Effect.orDie,
      ),
    setGroupTitle: (groupId, title) =>
      sql`UPDATE parallel_waggle_groups SET title = ${title}, updated_at = ${Date.now()}
        WHERE id = ${groupId}`.pipe(Effect.asVoid, Effect.orDie),
    setPromptAttachmentIds: (groupId, attachmentIds) =>
      sql`UPDATE parallel_waggle_groups
        SET prompt_attachment_ids_json = ${JSON.stringify(attachmentIds)}, updated_at = ${Date.now()}
        WHERE id = ${groupId}`.pipe(Effect.asVoid, Effect.orDie),
    setAutoFusionState: (groupId, state) =>
      sql`UPDATE parallel_waggle_groups SET auto_fusion_state = ${state}, updated_at = ${Date.now()}
        WHERE id = ${groupId}`.pipe(Effect.asVoid, Effect.orDie),
    claimAutoFusion: (groupId, claimedAt) =>
      sql<{ readonly id: string }>`UPDATE parallel_waggle_groups
        SET auto_fusion_state = 'started', auto_fusion_claimed_at = ${claimedAt},
          auto_fusion_member_id = NULL, updated_at = ${claimedAt}
        WHERE id = ${groupId} AND auto_fusion_state = 'waiting' RETURNING id`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
  } satisfies Partial<ParallelWaggleGroupRepositoryShape>
}

export function makeSqliteParallelWaggleGroupRepository(sql: SqlClient.SqlClient) {
  const shape: ParallelWaggleGroupRepositoryShape = {
    ...readAndInsertMethods(sql),
    ...heldSessionMethods(sql),
    ...updateMethods(sql),
  }
  return shape
}

export const SqliteParallelWaggleGroupRepositoryLive = Layer.effect(
  ParallelWaggleGroupRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return ParallelWaggleGroupRepository.of(makeSqliteParallelWaggleGroupRepository(sql))
  }),
)
