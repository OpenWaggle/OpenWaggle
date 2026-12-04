import { Schema } from '@shared/schema'
import { WEB_SEARCH_PDF_READERS } from '@shared/types/web-search-settings'

/** Settings > Web search, as saved (ADR 0076); its reader drops unknown services. */
export const webSearchSettingsSchema = Schema.Struct({
  enabled: Schema.Boolean,
  service: Schema.String,
  order: Schema.Array(Schema.Struct({ service: Schema.String, on: Schema.Boolean })),
  customServices: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.String, url: Schema.String }),
  ),
  pdf: Schema.Literals(WEB_SEARCH_PDF_READERS),
  hostedReaders: Schema.Boolean,
  githubClone: Schema.Boolean,
  video: Schema.Boolean,
  browserSignIn: Schema.Boolean,
  summaries: Schema.Boolean,
})
