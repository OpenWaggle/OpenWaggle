import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { platformPath } from '../../platform/platform-services'

export function getProjectExtensionRoot(projectPath: string) {
  return platformPath().join(projectPath, ...OPENWAGGLE_EXTENSION.PROJECT_ROOT_SEGMENTS)
}

export function getGlobalExtensionRoot(userDataPath: string) {
  return platformPath().join(userDataPath, OPENWAGGLE_EXTENSION.GLOBAL_EXTENSIONS_DIR)
}
