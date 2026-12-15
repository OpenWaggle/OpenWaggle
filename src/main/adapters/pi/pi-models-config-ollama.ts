/**
 * Adds a local Ollama server to Pi's `models.json` as Pi documents it ("Configure a compatible
 * endpoint" in Pi's models guide): an OpenAI-compatible provider with a placeholder key, which
 * Ollama ignores and which makes its models available to Pi. The file is only ever extended: an
 * existing `ollama` provider is left as it is, and a file that is not a JSON object is never
 * rewritten. The provider catalog notices the change through the file's stamp.
 */
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { parseJsonUnknown, Schema, type SchemaType, safeDecodeUnknown } from '@shared/schema'
import type { OllamaConnectOutcome } from '@shared/types/first-run'
import { readLiveEnv } from '../../env'
import { OLLAMA_DEFAULT_ORIGIN } from '../first-run/ollama-detection'

export const OLLAMA_PROVIDER_ID = 'ollama'
const MODELS_FILE_NAME = 'models.json'
const JSON_INDENT = 2

/** Pi's agent directory, as Pi resolves it: `PI_CODING_AGENT_DIR` (with `~`), else `~/.pi/agent`. */
export function piAgentDirectory(home = homedir()) {
  const configured = readLiveEnv().PI_CODING_AGENT_DIR
  if (!configured) return path.join(home, '.pi', 'agent')
  if (configured === '~') return home
  const homePrefix = '~/'
  return configured.startsWith(homePrefix)
    ? path.join(home, configured.slice(homePrefix.length))
    : configured
}

/** A JSON object of Pi's: kept whole, with every key this module does not read. */
const jsonObjectSchema = Schema.Record(Schema.String, Schema.Json)
type JsonObject = SchemaType<typeof jsonObjectSchema>

function isMissingFile(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function failed(message: string) {
  return { outcome: 'failed', message } satisfies OllamaConnectOutcome
}

function jsonObject(value: unknown) {
  const decoded = safeDecodeUnknown(jsonObjectSchema, value)
  return decoded.success ? decoded.data : null
}

/** The file's top-level object; `{}` when there is none yet, `null` when it is not an object. */
async function readModelsConfig(file: string) {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return {}
    throw error
  }
  if (text.trim() === '') return {}
  return jsonObject(parseJsonUnknown(text))
}

/** A new `models.json` may later hold literal keys, so only its owner reads it. */
const NEW_FILE_MODE = 0o600
const PERMISSION_BITS = 0o777

/** The existing file's permission bits, or the owner-only mode for a new file. */
async function fileMode(file: string) {
  try {
    return (await stat(file)).mode & PERMISSION_BITS
  } catch (error) {
    if (isMissingFile(error)) return NEW_FILE_MODE
    throw error
  }
}

/** The file a symlinked `models.json` (a dotfiles setup) points at, so the link is kept. */
async function realFile(file: string) {
  try {
    return await realpath(file)
  } catch (error) {
    if (isMissingFile(error)) return file
    throw error
  }
}

/**
 * Writes beside the real file, with its permissions, and renames it over, so Pi never reads half
 * a file and a file holding keys never becomes readable by others.
 */
async function writeModelsConfig(file: string, config: JsonObject) {
  await mkdir(path.dirname(file), { recursive: true })
  const target = await realFile(file)
  const temporary = `${target}.${process.pid}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(config, null, JSON_INDENT)}\n`, {
      encoding: 'utf8',
      mode: await fileMode(target),
    })
    await rename(temporary, target)
  } finally {
    await rm(temporary, { force: true })
  }
}

export async function addOllamaToPiModels(
  models: readonly string[],
  agentDir = piAgentDirectory(),
) {
  if (models.length === 0) return failed('Ollama has no models yet. Pull one with `ollama pull`.')
  const file = path.join(agentDir, MODELS_FILE_NAME)
  let config: JsonObject | null
  try {
    config = await readModelsConfig(file)
  } catch (error) {
    // Unreadable, or not JSON: never overwritten, and the person is told which file.
    return failed(
      `Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (config === null) return failed(`${file} is not a JSON object. Add Ollama to it by hand.`)
  const providers = jsonObject(config.providers ?? {})
  if (providers === null) {
    return failed(`The "providers" entry of ${file} is not an object. Add Ollama to it by hand.`)
  }
  if (OLLAMA_PROVIDER_ID in providers) return { outcome: 'already-configured' } as const
  try {
    await writeModelsConfig(file, {
      ...config,
      providers: {
        ...providers,
        [OLLAMA_PROVIDER_ID]: {
          baseUrl: `${OLLAMA_DEFAULT_ORIGIN}/v1`,
          api: 'openai-completions',
          apiKey: OLLAMA_PROVIDER_ID,
          models: models.map((id) => ({ id })),
        },
      },
    })
  } catch (error) {
    return failed(
      `Could not write ${file}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return { outcome: 'connected' } as const
}
