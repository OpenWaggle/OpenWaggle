/**
 * Pi's terminal UI inside a bundle built with OpenWaggle's main configuration. The main build
 * keeps the modules only Pi's own terminal UI and CLI use in a file of its own beside the main
 * bundle (scripts/vite/pi-interactive-lazy-module.ts), removes their exports from Pi's index, and
 * hands the extensions Pi loads an index that reads them from that file on first use. Only a
 * bundle shows whether that works, so this loads an extension from a file that imports some of
 * them, shows that neither that import nor anything earlier in the smoke loaded the file, calls
 * the extension's tool, which renders a component from the file and one the main bundle keeps with
 * the theme they share, and reads every export the index lost.
 */
import { copyFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { piCodingAgentModule } from '../../src/main/adapters/pi/interactive/pi-coding-agent-module'
import { PI_INTERACTIVE_EXPORTS } from '../../src/main/adapters/pi/interactive/pi-interactive-main-bundle'
import { PI_INTERACTIVE_MODULE_FILE_NAME } from '../../src/main/adapters/pi/interactive/pi-interactive-module-file'
import { loadExtensionFile, type PiSdk, resultText } from './pi-main-bundle-extension-file-smoke'
import { PI_MAIN_BUNDLE_SMOKE_TERMINAL_UI_EXTENSION } from './pi-main-bundle-smoke-files'
import { loadedModuleExports } from './pi-main-bundle-smoke-loaded-modules'

const MESSAGE = 'rendered by the terminal UI'
const BORDER = '\u2500'.repeat(6)

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

function expectNotLoaded(bundleDirectory: string, when: string) {
  if (loadedModuleExports(bundleDirectory, PI_INTERACTIVE_MODULE_FILE_NAME) !== null) {
    throw smokeFailure(`${PI_INTERACTIVE_MODULE_FILE_NAME} loaded ${when}`)
  }
}

/** What the extension's tool answers: what it rendered, and the types of two run modes. */
function rendered(text: string) {
  const value: unknown = JSON.parse(text)
  if (typeof value !== 'object' || value === null) throw smokeFailure(`the tool answered ${text}`)
  const message: unknown = Reflect.get(value, 'message')
  const border: unknown = Reflect.get(value, 'border')
  const runModes: unknown = Reflect.get(value, 'runModes')
  return { message, border, runModes: JSON.stringify(runModes) }
}

export async function checkBundledPiInteractive(
  pi: PiSdk,
  workDirectory: string,
  bundleDirectory: string,
) {
  expectNotLoaded(bundleDirectory, 'before anything read an export of the terminal UI')
  if (PI_INTERACTIVE_EXPORTS.length === 0) {
    throw smokeFailure("the bundle's index of Pi still exports the terminal UI's modules")
  }
  const { fileName, toolName } = PI_MAIN_BUNDLE_SMOKE_TERMINAL_UI_EXTENSION
  const extensionFile = path.join(workDirectory, 'terminal-ui-extensions', 'terminal-ui-tool.ts')
  await mkdir(path.dirname(extensionFile), { recursive: true })
  await copyFile(path.join(bundleDirectory, fileName), extensionFile)
  const session = await loadExtensionFile(pi, workDirectory, extensionFile)
  try {
    await session.bindExtensions({})
    expectNotLoaded(bundleDirectory, 'when an extension only imported exports of the terminal UI')
    session.setActiveToolsByName([...session.getActiveToolNames(), toolName])
    const tool = session.agent.state.tools.find((candidate) => candidate.name === toolName)
    if (!tool) throw smokeFailure(`${extensionFile} registered no ${toolName}`)
    const answer = rendered(resultText(await tool.execute('smoke-terminal-ui', { text: MESSAGE })))
    if (loadedModuleExports(bundleDirectory, PI_INTERACTIVE_MODULE_FILE_NAME) === null) {
      throw smokeFailure(`${toolName} rendered without ${PI_INTERACTIVE_MODULE_FILE_NAME}`)
    }
    if (typeof answer.message !== 'string' || !answer.message.includes(MESSAGE)) {
      throw smokeFailure(`the user message rendered as ${JSON.stringify(answer.message)}`)
    }
    if (answer.border !== BORDER) {
      throw smokeFailure(`the border rendered as ${JSON.stringify(answer.border)}`)
    }
    if (answer.runModes !== JSON.stringify(['function', 'function'])) {
      throw smokeFailure(`InteractiveMode and main are ${answer.runModes}`)
    }
    const missing = PI_INTERACTIVE_EXPORTS.filter(
      (name) => Reflect.get(piCodingAgentModule, name) === undefined,
    )
    if (missing.length > 0) {
      throw smokeFailure(`${PI_INTERACTIVE_MODULE_FILE_NAME} exports no ${missing.join(', ')}`)
    }
    return `${toolName} rendered a user message and a border, and ${String(PI_INTERACTIVE_EXPORTS.length)} exports of Pi's index read, through ${PI_INTERACTIVE_MODULE_FILE_NAME}`
  } finally {
    session.dispose()
  }
}
