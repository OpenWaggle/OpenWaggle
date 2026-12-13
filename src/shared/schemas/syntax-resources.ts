import { Schema } from '@shared/schema'
import { SYNTAX_APPEARANCE_VARIANTS } from '@shared/types/syntax'
import type {
  SyntaxAppearanceResource,
  SyntaxLanguageConfiguration,
  SyntaxLanguageResource,
  SyntaxResourceCatalog,
  SyntaxThemeResource,
} from '@shared/types/syntax-resources'
import { jsonObjectSchema } from './validation'

const scopeSchema = Schema.Literals(['bundled', 'user', 'project'])
const importFormatSchema = Schema.Literals([
  'vscode-json',
  'textmate-plist',
  'vscode-vsix',
  'vscode-extension',
  'openwaggle',
])
const variantSchema = Schema.Literals(SYNTAX_APPEARANCE_VARIANTS)
const stringRecordSchema = Schema.Record(Schema.String, Schema.String)
const pairSchema = Schema.Tuple([Schema.String, Schema.String])
const autoClosingPairSchema = Schema.Struct({
  open: Schema.String,
  close: Schema.String,
  notIn: Schema.optionalKey(Schema.Array(Schema.Literals(['string', 'comment', 'regex']))),
})

const languageConfigurationSchema: Schema.Codec<SyntaxLanguageConfiguration> = Schema.Struct({
  comments: Schema.optionalKey(
    Schema.Struct({
      lineComment: Schema.optionalKey(Schema.String),
      blockComment: Schema.optionalKey(pairSchema),
    }),
  ),
  brackets: Schema.optionalKey(Schema.Array(pairSchema)),
  autoClosingPairs: Schema.optionalKey(Schema.Array(autoClosingPairSchema)),
  surroundingPairs: Schema.optionalKey(Schema.Array(autoClosingPairSchema)),
  colorizedBracketPairs: Schema.optionalKey(Schema.Array(pairSchema)),
  autoCloseBefore: Schema.optionalKey(Schema.String),
})

const themeResourceSchema: Schema.Codec<SyntaxThemeResource> = Schema.Struct({
  id: Schema.String,
  packageId: Schema.String,
  revision: Schema.String,
  label: Schema.String,
  variant: variantSchema,
  scope: scopeSchema,
  format: importFormatSchema,
  sourcePath: Schema.String,
  theme: Schema.Struct({
    name: Schema.String,
    displayName: Schema.String,
    type: Schema.Literals(['light', 'dark']),
    colors: stringRecordSchema,
    settings: Schema.Array(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        scope: Schema.optionalKey(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
        settings: Schema.Struct({
          foreground: Schema.optionalKey(Schema.String),
          background: Schema.optionalKey(Schema.String),
          fontStyle: Schema.optionalKey(Schema.String),
        }),
      }),
    ),
  }),
  original: jsonObjectSchema,
})

const languageResourceSchema: Schema.Codec<SyntaxLanguageResource> = Schema.Struct({
  id: Schema.String,
  packageId: Schema.String,
  revision: Schema.String,
  label: Schema.String,
  languageId: Schema.String,
  scope: scopeSchema,
  format: importFormatSchema,
  sourcePath: Schema.String,
  engine: Schema.Literals(['javascript', 'oniguruma']),
  registration: Schema.Struct({
    name: Schema.String,
    displayName: Schema.String,
    scopeName: Schema.String,
    aliases: Schema.Array(Schema.String),
    fileExtensions: Schema.Array(Schema.String),
    fileNames: Schema.Array(Schema.String),
    embeddedLanguages: stringRecordSchema,
    injectTo: Schema.Array(Schema.String),
    grammar: jsonObjectSchema,
    configuration: Schema.optionalKey(languageConfigurationSchema),
  }),
  original: jsonObjectSchema,
})

const appearanceResourceSchema: Schema.Codec<SyntaxAppearanceResource> = Schema.Struct({
  id: Schema.String,
  packageId: Schema.String,
  revision: Schema.String,
  label: Schema.String,
  variant: variantSchema,
  scope: scopeSchema,
  format: Schema.Literal('openwaggle'),
  sourcePath: Schema.String,
  tokens: jsonObjectSchema,
  original: jsonObjectSchema,
})

/** The syntax resources a project keeps, as the Session Host returns them to the window. */
export const syntaxResourceCatalogSchema: Schema.Codec<SyntaxResourceCatalog> = Schema.Struct({
  themes: Schema.Array(themeResourceSchema),
  languages: Schema.Array(languageResourceSchema),
  appearances: Schema.Array(appearanceResourceSchema),
})
