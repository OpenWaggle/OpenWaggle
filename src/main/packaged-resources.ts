import { platformPath } from './platform/platform-services'

/**
 * The folder where an installed build keeps the files it ships beside its code: electron-builder's
 * `extraResources`, or the root of the standalone Linux Host tarball (ADR 0095). Electron sets
 * `process.resourcesPath`. A Host that runs as plain Node sets none, and an installed build still
 * counts as packaged (`standalone.json`, node-build-identity.ts), so its files sit in the folder
 * that holds `appRoot` (`app.asar`, or the tarball's `app/`).
 */
export function packagedResourcesDirectory(appRoot: string) {
  const resourcesPath: string | undefined = process.resourcesPath
  return resourcesPath ?? platformPath().dirname(appRoot)
}
