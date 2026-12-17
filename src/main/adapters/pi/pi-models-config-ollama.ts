/**
 * Adds a local Ollama server to Pi's `models.json` as Pi documents it ("Configure a compatible
 * endpoint" in Pi's models guide): an OpenAI-compatible provider with a placeholder key, which
 * Ollama ignores and which makes its models available to Pi. The file is only ever extended: an
 * existing `ollama` provider is left as it is, and a file that is not a JSON object is never
 * rewritten. The provider catalog notices the change through the file's stamp.
 */
import { getAgentDir } from '@earendil-works/pi-coding-agent'
import { parseJsonUnknown, Schema, type SchemaType, safeDecodeUnknown } from '@shared/schema'
import type { OllamaConnectOutcome } from '@shared/types/first-run'
import * as Effect from 'effect/Effect'
import { failureMessage, isNotFound, withFileSystem } from '../../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import { OLLAMA_DEFAULT_ORIGIN } from '../first-run/ollama-detection'
import { readFileText } from '../platform-file-access'

export const OLLAMA_PROVIDER_ID = 'ollama'
const MODELS_FILE_NAME = 'models.json'
const JSON_INDENT = 2

/** A JSON object of Pi's: kept whole, with every key this module does not read. */
const jsonObjectSchema = Schema.Record(Schema.String, Schema.Json)
type JsonObject = SchemaType<typeof jsonObjectSchema>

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
    text = await readFileText(file)
  } catch (error) {
    if (isNotFound(error)) return {}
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
    return (await withFileSystem((fs) => fs.stat(file))).mode & PERMISSION_BITS
  } catch (error) {
    if (isNotFound(error)) return NEW_FILE_MODE
    throw error
  }
}

/**
 * The file a symlinked `models.json` (a dotfiles setup) points at, so the link is kept. A link to
 * a file that is missing (dotfiles not checked out) is refused rather than replaced.
 */
async function realFile(file: string) {
  try {
    return await runPlatformEffect(realPathAsStored(file))
  } catch (error) {
    if (!isNotFound(error)) throw error
  }
  const link = await withFileSystem((fs) => fs.lstat(file)).catch(() => null)
  if (link?.type === 'SymbolicLink') throw new Error('it is a link to a file that does not exist')
  return file
}

/**
 * Writes beside the real file, with its permissions, and renames it over, so Pi never reads half
 * a file and a file holding keys never becomes readable by others.
 */
async function writeModelsConfig(file: string, config: JsonObject) {
  await withFileSystem((fs) => fs.makeDirectory(platformPath().dirname(file), { recursive: true }))
  const target = await realFile(file)
  const temporary = `${target}.${process.pid}.tmp`
  const mode = await fileMode(target)
  await withFileSystem((fs) =>
    fs
      .writeFileString(temporary, `${JSON.stringify(config, null, JSON_INDENT)}\n`, {
        // Never follows a file or link already at the temporary name.
        flag: 'wx',
        mode,
      })
      .pipe(
        Effect.andThen(fs.rename(temporary, target)),
        Effect.ensuring(Effect.ignore(fs.remove(temporary, { force: true }))),
      ),
  )
}

export async function addOllamaToPiModels(models: readonly string[], agentDir = getAgentDir()) {
  if (models.length === 0) return failed('Ollama has no models yet. Pull one with `ollama pull`.')
  const file = platformPath().join(agentDir, MODELS_FILE_NAME)
  let config: JsonObject | null
  try {
    config = await readModelsConfig(file)
  } catch (error) {
    // Unreadable, or not JSON: never overwritten, and the person is told which file.
    return failed(`Could not read ${file}: ${failureMessage(error)}`)
  }
  if (config === null) return failed(`${file} is not a JSON object. Add Ollama to it by hand.`)
  const providers = jsonObject(config.providers === undefined ? {} : config.providers)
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
    return failed(`Could not write ${file}: ${failureMessage(error)}`)
  }
  return { outcome: 'connected' } as const
}
