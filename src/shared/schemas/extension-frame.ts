import { jsonValueSchema } from '@openwaggle/extension-sdk/internal/json-schemas'
import { EXTENSION_FRAME_FOLDER_DIALOG } from '@shared/constants/extension-frame'
import { Schema, SchemaCheck } from '@shared/schema'
import type { ExtensionFrameMountContext } from '@shared/types/extension-frame'
import { isNetworkOrigin } from './extension-network-origin'
import { extensionThemeSchema } from './extension-theme'

const extensionNetworkOriginSchema = Schema.String.pipe(
  Schema.check(Schema.makeFilter(isNetworkOrigin)),
)

/*
 * The extension frame requests and mount config; each schema is the one source of its type in
 * `@shared/types/extension-frame`. The mount context keeps its annotation: its type is the
 * extension-facing OpenWaggleExtensionSurfaceContext, declared in `@shared/extension-context`.
 */
export const extensionFrameRegisterInputSchema = Schema.Struct({
  frameId: Schema.String,
  bootstrapUrl: Schema.String,
  networkOrigins: Schema.optionalKey(Schema.Array(extensionNetworkOriginSchema)),
})

export const extensionFrameUnregisterInputSchema = Schema.Struct({
  frameId: Schema.String,
  registrationId: Schema.String,
})

export const extensionFrameMountContextSchema: Schema.Codec<ExtensionFrameMountContext> =
  Schema.Struct({
    extension: Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      version: Schema.String,
    }),
    contribution: Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      family: Schema.String,
    }),
    surface: Schema.Struct({
      family: Schema.String,
      execution: Schema.String,
      // Exact, as OpenWaggleExtensionSurfaceContext declares it: a JSON payload or no key at all.
      payload: Schema.optionalKey(jsonValueSchema),
    }),
    packagePath: Schema.String,
    projectPaths: Schema.Array(Schema.String),
    // A Struct drops undeclared keys, so a surface resolved for a Session keeps its id only here.
    sessionId: Schema.optionalKey(Schema.String),
    theme: extensionThemeSchema,
  })

export const extensionFrameConfigSchema = Schema.Struct({
  moduleUrl: Schema.String,
  context: extensionFrameMountContextSchema,
})

const folderDialogDefaultPathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(EXTENSION_FRAME_FOLDER_DIALOG.DEFAULT_PATH_MAX_LENGTH)),
)

/**
 * What a frame's `openWaggle.actions.chooseFolder` asks of the window's folder dialog, as the
 * parent window decodes it from the frame.
 */
export const extensionFolderDialogRequestSchema = Schema.Struct({
  title: Schema.optionalKey(
    Schema.String.pipe(
      Schema.check(SchemaCheck.maxLength(EXTENSION_FRAME_FOLDER_DIALOG.TITLE_MAX_LENGTH)),
    ),
  ),
  defaultPath: Schema.optionalKey(folderDialogDefaultPathSchema),
})

/**
 * What the renderer asks the main process to show for a frame: the title already starts with the
 * extension's name, so the person sees which extension asks.
 */
export const extensionFolderDialogWindowRequestSchema = Schema.Struct({
  title: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(EXTENSION_FRAME_FOLDER_DIALOG.WINDOW_TITLE_MAX_LENGTH)),
  ),
  defaultPath: Schema.optionalKey(folderDialogDefaultPathSchema),
})
