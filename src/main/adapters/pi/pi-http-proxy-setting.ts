/**
 * Pi's `httpProxy` setting (Pi's settings guide: "Can only be set in agent-directory settings"),
 * which is the address Settings > Connections > Network proxy shows and writes (ADR 0107). It
 * imports no Pi module, so the desktop app reads it without loading Pi; the network proxy module
 * writes it (network-proxy-settings.ts).
 */
import { parseJsonUnknown } from '@shared/schema'
import { isObjectValue } from '@shared/utils/object-shape'
import { readLiveEnv } from '../../env'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { homeDirectory } from '../platform/platform-info'
import { writeFileAtomicallySync } from '../pi-sync-hooks/synchronous-files'
import { fileTextIfPresent } from '../platform-file-access'

const HTTP_PROXY_KEY = 'httpProxy'
/** A settings file this creates may hold a proxy password, so only its owner reads it. */
const OWNER_ONLY_MODE = 0o600

/** Pi's settings file, in its agent directory as `getAgentDir` finds it. */
export function piSettingsFile() {
  const configured = readLiveEnv().PI_CODING_AGENT_DIR?.trim()
  const path = platformPath()
  const home = homeDirectory()
  const directory = !configured
    ? path.join(home, '.pi', 'agent')
    : path.resolve(configured.replace(/^~(?=$|\/)/u, home))
  return path.join(directory, 'settings.json')
}

/** Pi's settings content as an object: `{}` for none, null when it is not a JSON object. */
export function piSettingsObject(content: string | undefined) {
  if (content === undefined || content.trim() === '') return {}
  try {
    const value = parseJsonUnknown(content)
    return isObjectValue(value) ? value : null
  } catch {
    return null
  }
}

/** The `httpProxy` value of Pi's settings content; undefined when it has none or is not JSON. */
export function piHttpProxySetting(content: string | undefined) {
  const value: unknown = Reflect.get(piSettingsObject(content) ?? {}, HTTP_PROXY_KEY)
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Pi's settings file content, or undefined when there is none. */
export function readPiSettingsContent(file = piSettingsFile()) {
  return runPlatformEffect(fileTextIfPresent(file))
}

/** Pi's `httpProxy` setting as the file holds it now. */
export async function readPiHttpProxySetting() {
  return piHttpProxySetting(await readPiSettingsContent().catch(() => undefined))
}

/**
 * Replaces Pi's settings file with `content` whole, so Pi never reads half of it; through a link,
 * the file it points to. A new file is readable by its owner only, and so is an existing one once
 * it holds a password (`ownerOnly`); otherwise an existing one keeps its mode.
 *
 * Pi's own writes take a lock (`proper-lockfile` in `FileSettingsStorage.withLock`), which Pi does
 * not export, and OpenWaggle's other writes of this file take none: a `pi` writing at the same
 * moment can lose its change or this one, but neither leaves the file half written.
 */
export function writePiSettingsContent(file: string, content: string, ownerOnly = false) {
  writeFileAtomicallySync(
    file,
    content,
    ownerOnly ? { mode: OWNER_ONLY_MODE } : { newFileMode: OWNER_ONLY_MODE },
  )
}
