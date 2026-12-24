/**
 * Pi's `httpProxy` setting (Pi's settings guide: "Can only be set in agent-directory settings"),
 * which is the address Settings > Connections > Network proxy shows and writes (ADR 0107). It
 * imports no Pi module, so the desktop app reads it without loading Pi.
 */
import { parseJsonUnknown, Schema, type SchemaType, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import { homeDirectory } from '../platform/platform-info'
import { readLiveEnv } from '../../env'
import { isNotFound, withFileSystem } from '../../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import { readFileText } from '../platform-file-access'

const SETTINGS_FILE_NAME = 'settings.json'
const HOME_PREFIX = '~/'
const HTTP_PROXY_KEY = 'httpProxy'
const JSON_INDENT = 2
/** The file may now hold a proxy password, so only its owner reads it. */
const OWNER_ONLY_MODE = 0o600

const jsonObjectSchema = Schema.Record(Schema.String, Schema.Json)
type JsonObject = SchemaType<typeof jsonObjectSchema>

/** Pi's agent directory as Pi's `getAgentDir` finds it: `PI_CODING_AGENT_DIR`, else `~/.pi/agent`. */
export function piAgentDirectory() {
  const configured = readLiveEnv().PI_CODING_AGENT_DIR?.trim()
  const path = platformPath()
  if (!configured) return path.join(homeDirectory(), '.pi', 'agent')
  if (configured === '~') return homeDirectory()
  return configured.startsWith(HOME_PREFIX)
    ? path.join(homeDirectory(), configured.slice(HOME_PREFIX.length))
    : path.resolve(configured)
}

function settingsFile(agentDir: string) {
  return platformPath().join(agentDir, SETTINGS_FILE_NAME)
}

function settingsObject(content: string | undefined) {
  if (content === undefined || content.trim() === '') return {}
  const decoded = safeDecodeUnknown(jsonObjectSchema, parseJsonUnknown(content))
  return decoded.success ? decoded.data : null
}

/** The `httpProxy` value of Pi's settings content; undefined when it has none or is not JSON. */
export function piHttpProxySetting(content: string | undefined) {
  try {
    const value = settingsObject(content)?.[HTTP_PROXY_KEY]
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
  } catch {
    return undefined
  }
}

async function readSettingsContent(file: string) {
  try {
    return await readFileText(file)
  } catch (error) {
    if (isNotFound(error)) return undefined
    throw error
  }
}

/** Pi's `httpProxy` setting as the file holds it now. */
export async function readPiHttpProxySetting(agentDir = piAgentDirectory()) {
  return piHttpProxySetting(
    await readSettingsContent(settingsFile(agentDir)).catch(() => undefined),
  )
}

/** The file a symlinked `settings.json` points at, so a dotfiles link is kept. */
function realFile(file: string) {
  return runPlatformEffect(realPathAsStored(file)).catch(() => file)
}

/**
 * Sets Pi's `httpProxy` to `address`, or removes it for null, keeping every other key. The file is
 * written beside itself and renamed over, so Pi never reads half of it. A file that is not a JSON
 * object is never rewritten.
 */
export async function writePiHttpProxySetting(
  address: string | null,
  agentDir = piAgentDirectory(),
) {
  const file = settingsFile(agentDir)
  const settings = settingsObject(await readSettingsContent(file))
  if (settings === null) throw new Error(`${file} is not a JSON object, so it was left as it is.`)
  const rest = Object.fromEntries(
    Object.entries(settings).filter(([key]) => key !== HTTP_PROXY_KEY),
  )
  const next: JsonObject = address === null ? rest : { ...rest, [HTTP_PROXY_KEY]: address }
  await withFileSystem((fs) => fs.makeDirectory(agentDir, { recursive: true }))
  const target = await realFile(file)
  const temporary = `${target}.${process.pid}.tmp`
  await withFileSystem((fs) =>
    fs
      .writeFileString(temporary, `${JSON.stringify(next, null, JSON_INDENT)}\n`, {
        flag: 'wx',
        mode: OWNER_ONLY_MODE,
      })
      .pipe(
        Effect.andThen(fs.rename(temporary, target)),
        Effect.ensuring(Effect.ignore(fs.remove(temporary, { force: true }))),
      ),
  )
}
