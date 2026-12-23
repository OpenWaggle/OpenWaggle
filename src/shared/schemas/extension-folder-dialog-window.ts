import { EXTENSION_FRAME_FOLDER_DIALOG } from '@shared/constants/extension-frame'
import { Schema, SchemaCheck } from '@shared/schema'
import { folderDialogDefaultPathSchema } from './extension-frame'

/**
 * What the renderer asks the main process to show for a frame: the title already starts with the
 * extension's name, so the person sees which extension asks. Only the main process decodes it, so
 * it lives apart from the frame schemas the renderer's first screen loads.
 */
export const extensionFolderDialogWindowRequestSchema = Schema.Struct({
  title: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(EXTENSION_FRAME_FOLDER_DIALOG.WINDOW_TITLE_MAX_LENGTH)),
  ),
  defaultPath: Schema.optionalKey(folderDialogDefaultPathSchema),
})
