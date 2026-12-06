/**
 * An extension loaded from a TypeScript file inside a bundle built with OpenWaggle's main
 * configuration. Pi loads such a file through jiti and its Babel transform, which the main build
 * keeps in a file of its own beside the main bundle (scripts/vite/main-lazy-modules.ts): Pi's
 * import of jiti resolves to a loader that requires that file. Only a bundle shows whether that
 * works, so this copies an extension in TypeScript-only syntax into the work directory, loads it
 * the way a Session loads a project's extension, and calls the tool it registers. It also shows
 * that nothing earlier in the smoke, Pi's import and its sessions included, loaded the file.
 */
import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { JITI_MODULE_FILE_NAME } from '../../src/main/adapters/pi/jiti/jiti-module-file'
import { PI_MAIN_BUNDLE_SMOKE_EXTENSION } from './pi-main-bundle-smoke-files'

const EXPECTED_TEXT = 'typescript-tool greets bundle'

const loadPi = () => import('@earendil-works/pi-coding-agent')
export type PiSdk = Awaited<ReturnType<typeof loadPi>>

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

export function resultText(result: { readonly content: readonly { readonly type: string }[] }) {
  return result.content
    .map((block) => ('text' in block && typeof block.text === 'string' ? block.text : ''))
    .join('\n')
}

/** Whether this process required the jiti module from beside the bundle. */
function jitiModuleLoaded(bundleDirectory: string) {
  const file = path.join(bundleDirectory, JITI_MODULE_FILE_NAME)
  return Object.keys(createRequire(file).cache).some(
    (loaded) => path.basename(loaded) === JITI_MODULE_FILE_NAME,
  )
}

/** A Session with the extension in `extensionFile` loaded, as a project's extension is. */
export async function loadExtensionFile(pi: PiSdk, workDirectory: string, extensionFile: string) {
  const agentDir = path.join(workDirectory, `${path.basename(extensionFile)}-agent`)
  const settingsManager = pi.SettingsManager.inMemory()
  const resourceLoader = new pi.DefaultResourceLoader({
    cwd: workDirectory,
    agentDir,
    settingsManager,
    additionalExtensionPaths: [extensionFile],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  })
  await resourceLoader.reload()
  const { errors } = resourceLoader.getExtensions()
  if (errors.length > 0) {
    throw smokeFailure(
      `Pi could not load ${extensionFile}: ${errors.map((failure) => failure.error).join('; ')}`,
    )
  }
  const { session } = await pi.createAgentSession({
    cwd: workDirectory,
    agentDir,
    resourceLoader,
    settingsManager,
    sessionManager: pi.SessionManager.inMemory(workDirectory),
    modelRuntime: await pi.ModelRuntime.create({
      authPath: path.join(agentDir, 'auth.json'),
      modelsPath: path.join(agentDir, 'models.json'),
    }),
  })
  return session
}

export async function checkBundledExtensionFile(
  pi: PiSdk,
  workDirectory: string,
  bundleDirectory: string,
) {
  if (jitiModuleLoaded(bundleDirectory)) {
    throw smokeFailure(`${JITI_MODULE_FILE_NAME} loaded before any extension file did`)
  }
  const extensionFile = path.join(workDirectory, 'extensions', 'typescript-tool.ts')
  await mkdir(path.dirname(extensionFile), { recursive: true })
  await copyFile(path.join(bundleDirectory, PI_MAIN_BUNDLE_SMOKE_EXTENSION.fileName), extensionFile)
  const session = await loadExtensionFile(pi, workDirectory, extensionFile)
  try {
    if (!jitiModuleLoaded(bundleDirectory)) {
      throw smokeFailure(`Pi loaded ${extensionFile} without ${JITI_MODULE_FILE_NAME}`)
    }
    await session.bindExtensions({})
    const { toolName } = PI_MAIN_BUNDLE_SMOKE_EXTENSION
    session.setActiveToolsByName([...session.getActiveToolNames(), toolName])
    const tool = session.agent.state.tools.find((candidate) => candidate.name === toolName)
    if (!tool) {
      const registered = session.getAllTools().map((candidate) => candidate.name)
      throw smokeFailure(
        `${extensionFile} registered no ${toolName}; tools: ${registered.join(', ')}`,
      )
    }
    const text = resultText(await tool.execute('smoke-typescript-tool', { name: 'bundle' }))
    if (text !== EXPECTED_TEXT) throw smokeFailure(`${toolName} returned ${text}`)
    return `${toolName} from a TypeScript file through ${JITI_MODULE_FILE_NAME}: ${text}`
  } finally {
    session.dispose()
  }
}
