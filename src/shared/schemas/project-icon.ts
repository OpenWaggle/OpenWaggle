import { Schema, SchemaCheck } from '@shared/schema'

/** What the desktop finds for a project's icon: an image, or nothing (the renderer draws a monogram). */
export const projectIconSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('image'),
    /** A `data:image/...;base64,...` URL the main process verified from the image's own bytes. */
    dataUrl: Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^data:image\//u))),
  }),
  Schema.Struct({ kind: Schema.Literal('none') }),
])

export const projectIconRequestSchema = Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))
