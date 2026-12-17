import { Schema } from '@shared/schema'
import { sessionInputIdSchema } from './session-input'
import { filePositionSchema } from './workspace-files-requests'

/**
 * What a Session Host asks the desktop app connected to it to do on the person's desktop (ADR
 * 0090): post or withdraw a notification, open a page, reveal an item in Finder or Explorer, open
 * a file in an external editor, or bring the app up on a Session. Each is a typed action whose
 * command line, if any, the app builds itself; the Host never names a program to run. The app
 * checks every field (`desktop-relay-handler.ts`) and does it with its own desktop UI.
 */
export const desktopRelayActionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('notify'),
    notification: Schema.Struct({
      id: Schema.String,
      groupId: Schema.String,
      title: Schema.String,
      body: Schema.String,
      silent: Schema.Boolean,
      requireInteraction: Schema.optionalKey(Schema.Boolean),
    }),
  }),
  Schema.Struct({ kind: Schema.Literal('withdraw-notification'), id: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('open-url'), url: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('reveal'), path: Schema.String }),
  /** `editor` is a `WorkspaceExternalEditorId` the app looks up; an unknown one is refused. */
  Schema.Struct({
    kind: Schema.Literal('open-in-editor'),
    editor: Schema.String,
    path: Schema.String,
    line: Schema.optionalKey(filePositionSchema),
    column: Schema.optionalKey(filePositionSchema),
  }),
  /** Brings the app up, on the Session `link` names when there is one (ADR 0056). */
  Schema.Struct({
    kind: Schema.Literal('open-desktop-app'),
    link: Schema.optionalKey(Schema.String),
  }),
])

export type DesktopRelayAction = typeof desktopRelayActionSchema.Type

/**
 * One request on the relay stream, naming the Host instance that sends it. The stream checks only
 * that the action has a kind: the app decodes the action itself (`desktopRelayActionSchema`), so
 * one it does not know, from a Host of another version, is refused with an answer rather than
 * dropped unanswered.
 */
export const desktopRelayRequestSchema = Schema.Struct({
  requestId: sessionInputIdSchema,
  hostInstanceId: Schema.String,
  action: Schema.Struct({ kind: Schema.String }),
})

export type DesktopRelayRequest = typeof desktopRelayRequestSchema.Type

/**
 * The app's answer to a request: done, or refused with a sentence for the person. A notification
 * it posted answers again when the person clicks it or the system refuses it.
 */
export const desktopRelayOutcomeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('done') }),
  Schema.Struct({ kind: Schema.Literal('refused'), message: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('notification-clicked') }),
  Schema.Struct({ kind: Schema.Literal('notification-failed'), error: Schema.String }),
])

export type DesktopRelayOutcome = typeof desktopRelayOutcomeSchema.Type

export const desktopRelayAnswerSchema = Schema.Struct({
  requestId: sessionInputIdSchema,
  outcome: desktopRelayOutcomeSchema,
})

export type DesktopRelayAnswer = typeof desktopRelayAnswerSchema.Type

/** What `desktop-relay:attach` answers: the relay stream and the Host instance it belongs to. */
export const desktopRelayAttachmentSchema = Schema.Struct({
  streamId: Schema.String,
  hostInstanceId: Schema.String,
})

export type DesktopRelayAttachment = typeof desktopRelayAttachmentSchema.Type
