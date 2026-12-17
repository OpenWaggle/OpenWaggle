import type { SyntaxResourceScope } from '@shared/types/syntax-resources'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import type { SyntaxReadBudget } from './syntax-resource-import-utils'
import {
  applySyntaxThemePreview,
  listInstalledSyntaxResources,
  removeInstalledSyntaxTheme,
} from './syntax-resource-persistence'
import { classifySyntaxSourceValidation, SyntaxSourceValidationError } from './syntax-source-errors'
import { parseJsonSyntaxFile, parseTextMateSyntaxFile } from './syntax-standard-file-import'
import {
  parseUnpackedSyntaxExtension,
  parseVsixSyntaxExtension,
} from './syntax-vscode-extension-import'

export { applySyntaxThemePreview, removeInstalledSyntaxTheme }

export async function parseSyntaxThemeSource(
  filePath: string,
  scope: SyntaxResourceScope,
  readBudget?: SyntaxReadBudget,
) {
  const stats = await runPlatformEffect(
    Effect.flatMap(Effect.service(FileSystem.FileSystem), (fs) => fs.stat(filePath)),
  )
  if (stats.type === 'Directory') {
    return classifySyntaxSourceValidation(() =>
      parseUnpackedSyntaxExtension(filePath, scope, readBudget),
    )
  }
  const extension = platformPath().extname(filePath).toLowerCase()
  if (extension === '.vsix') {
    return classifySyntaxSourceValidation(() =>
      parseVsixSyntaxExtension(filePath, scope, readBudget),
    )
  }
  if (extension === '.tmtheme' || extension === '.tmlanguage') {
    return classifySyntaxSourceValidation(() =>
      parseTextMateSyntaxFile(filePath, scope, readBudget),
    )
  }
  if (extension === '.json' || extension === '.jsonc') {
    return classifySyntaxSourceValidation(() => parseJsonSyntaxFile(filePath, scope, readBudget))
  }
  throw new SyntaxSourceValidationError(
    'Choose a VS Code JSON/JSONC, TextMate plist, VSIX/unpacked extension, or OpenWaggle package.',
  )
}

export function listInstalledSyntaxThemes(resourcesDirectory: string, projectPath?: string | null) {
  return listInstalledSyntaxResources(resourcesDirectory, projectPath, parseSyntaxThemeSource)
}
