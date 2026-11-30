import { ATTACHMENT } from '@shared/constants/resource-limits'
import { Schema, SchemaCheck } from '@shared/schema'
import { sessionInputIdSchema } from './session-input'

export const sessionAttachmentIdsSchema = Schema.Array(sessionInputIdSchema).pipe(
  Schema.check(SchemaCheck.maxItems(ATTACHMENT.MAX_COUNT)),
  Schema.check(
    Schema.makeFilter(
      (attachmentIds) =>
        new Set(attachmentIds).size === attachmentIds.length ||
        'Attachment capability IDs must be unique.',
    ),
  ),
)
