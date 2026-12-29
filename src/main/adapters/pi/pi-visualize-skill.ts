import { getAgentDir } from '@earendil-works/pi-coding-agent'
import type { SkillDiscoveryItem } from '@shared/types/standards'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import lucideLicense from 'lucide/LICENSE?raw'
// The kit bundles Floating UI (core and dom, one MIT license), so it ships with its notice.
import floatingUiLicense from '../../../../node_modules/@floating-ui/core/LICENSE?raw'
import baseStyles from '../../inline-visualization-assets/base.css.raw?raw'
import { readLucideRuntime } from '../../inline-visualization-assets/lucide-runtime'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { OPENWAGGLE_BUILT_IN_SKILLS_DIRECTORY, VISUALIZE_SKILL_NAME } from './pi-built-in-skills'
import renderScriptSource from './visualize-skill/render.py.raw?raw'
import chartsReferenceSource from './visualize-skill/references/charts.md.raw?raw'
import interactionReferenceSource from './visualize-skill/references/interaction.md.raw?raw'
import mapsReferenceSource from './visualize-skill/references/maps.md.raw?raw'
import mockupsReferenceSource from './visualize-skill/references/mockups.md.raw?raw'
import visualizeSkillSource from './visualize-skill/SKILL.md.raw?raw'
import visualizeHtmlSource from './visualize-skill/visualize.html.raw?raw'
// The standalone kit, built from its typed module (scripts/vite/frame-runtime-import.ts).
import visualizeKitRuntime from './visualize-skill/kit/visualize-kit-entry?frame-runtime'

const BUILT_IN_SKILLS_DIRECTORY = OPENWAGGLE_BUILT_IN_SKILLS_DIRECTORY
const PRIVATE_FILE_MODE = 0o600
const pendingSkillPreparation = new Map<string, Promise<string>>()

function withLicenseNotice(license: string, runtime: string) {
  return `/*\n${license.replaceAll('*/', '*\\/')}\n*/\n${runtime}`
}

const licensedVisualizeKitRuntime = withLicenseNotice(floatingUiLicense, visualizeKitRuntime)
/**
 * The references `SKILL.md` names, read by the model on demand through paths relative to the skill.
 * From version 2 they are hashed into the skill version's digest (pi-visualize-skill-version.unit.test.ts).
 */
const VISUALIZE_SKILL_REFERENCES = {
  'charts.md': chartsReferenceSource,
  'maps.md': mapsReferenceSource,
  'mockups.md': mockupsReferenceSource,
  'interaction.md': interactionReferenceSource,
} as const
/** Assets earlier versions wrote, which the kit replaced. */
const RETIRED_ASSETS = ['floating-ui-core.js', 'floating-ui-dom.js']

function ensureOwnedDirectory(directory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(directory).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === 'AlreadyExists',
        () => Effect.void,
      ),
    )
    const stats = yield* fs.lstat(directory)
    if (stats.type !== 'Directory') {
      return yield* Effect.fail(new Error(`Invalid built-in skill directory: ${directory}`))
    }
  })
}

function writeResourceIfChanged(filePath: string, source: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const currentStats = yield* Effect.option(fs.lstat(filePath))
    const isFile = Option.isSome(currentStats) && currentStats.value.type === 'File'
    const currentSource = isFile ? yield* Effect.option(fs.readFileString(filePath)) : Option.none()
    if (Option.contains(currentSource, source)) {
      yield* fs.chmod(filePath, PRIVATE_FILE_MODE)
      return
    }
    const path = yield* Path.Path
    const temporaryPath = path.join(
      path.dirname(filePath),
      `.${path.basename(filePath)}.${globalThis.crypto.randomUUID()}`,
    )
    yield* fs
      .writeFileString(temporaryPath, source, { flag: 'wx', mode: PRIVATE_FILE_MODE })
      .pipe(
        Effect.andThen(fs.rename(temporaryPath, filePath)),
        Effect.ensuring(Effect.ignore(fs.remove(temporaryPath, { force: true }))),
      )
  })
}

function preparePiVisualizeSkill(agentDir: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.makeDirectory(agentDir, { recursive: true })
    const agentDirectoryStats = yield* fs.lstat(agentDir)
    if (agentDirectoryStats.type !== 'Directory') {
      return yield* Effect.fail(new Error(`Invalid Pi agent directory: ${agentDir}`))
    }
    const realAgentDir = yield* fs.realPath(agentDir)
    const builtInSkillsDirectory = path.join(realAgentDir, BUILT_IN_SKILLS_DIRECTORY)
    const skillDirectory = path.join(builtInSkillsDirectory, VISUALIZE_SKILL_NAME)
    const scriptsDirectory = path.join(skillDirectory, 'scripts')
    const assetsDirectory = path.join(skillDirectory, 'assets')
    const referencesDirectory = path.join(skillDirectory, 'references')
    yield* ensureOwnedDirectory(builtInSkillsDirectory)
    yield* ensureOwnedDirectory(skillDirectory)
    yield* ensureOwnedDirectory(scriptsDirectory)
    yield* ensureOwnedDirectory(assetsDirectory)
    yield* ensureOwnedDirectory(referencesDirectory)
    const skillPath = path.join(skillDirectory, 'SKILL.md')
    const lucideRuntime = yield* Effect.promise(() => readLucideRuntime())
    yield* Effect.all(
      [
        writeResourceIfChanged(skillPath, visualizeSkillSource),
        writeResourceIfChanged(path.join(scriptsDirectory, 'render.py'), renderScriptSource),
        ...Object.entries(VISUALIZE_SKILL_REFERENCES).map(([name, source]) =>
          writeResourceIfChanged(path.join(referencesDirectory, name), source),
        ),
        writeResourceIfChanged(path.join(assetsDirectory, 'visualize.css'), baseStyles),
        writeResourceIfChanged(path.join(assetsDirectory, 'visualize.html'), visualizeHtmlSource),
        writeResourceIfChanged(
          path.join(assetsDirectory, 'lucide.js'),
          withLicenseNotice(lucideLicense, lucideRuntime),
        ),
        writeResourceIfChanged(
          path.join(assetsDirectory, 'visualize-kit.js'),
          licensedVisualizeKitRuntime,
        ),
        ...RETIRED_ASSETS.map((asset) =>
          fs.remove(path.join(assetsDirectory, asset), { force: true }),
        ),
      ],
      { concurrency: 'unbounded', discard: true },
    )
    return skillPath
  })
}

export function ensurePiVisualizeSkill(agentDir: string) {
  const normalizedAgentDir = platformPath().resolve(agentDir)
  const pending = pendingSkillPreparation.get(normalizedAgentDir)
  if (pending) return pending
  const preparation = runPlatformEffect(preparePiVisualizeSkill(normalizedAgentDir)).finally(() => {
    if (pendingSkillPreparation.get(normalizedAgentDir) === preparation) {
      pendingSkillPreparation.delete(normalizedAgentDir)
    }
  })
  pendingSkillPreparation.set(normalizedAgentDir, preparation)
  return preparation
}

/**
 * The command palette keeps the built-in authoring command discoverable even though its
 * skill lives in Pi's agent directory rather than the project skill catalog. Surface a
 * concrete load error when that runtime resource cannot be prepared so the command never
 * looks usable while silently doing nothing.
 */
export async function getPiVisualizeSkillDiagnostic(agentDir = getAgentDir()) {
  try {
    await ensurePiVisualizeSkill(agentDir)
    return null
  } catch (error) {
    const path = platformPath()
    const folderPath = path.join(
      path.resolve(agentDir),
      BUILT_IN_SKILLS_DIRECTORY,
      VISUALIZE_SKILL_NAME,
    )
    return {
      id: VISUALIZE_SKILL_NAME,
      name: 'Visualize',
      description: 'Built-in visualization authoring is unavailable',
      folderPath,
      skillPath: path.join(folderPath, 'SKILL.md'),
      hasScripts: true,
      enabled: false,
      loadStatus: 'error',
      loadError: error instanceof Error ? error.message : String(error),
    } satisfies SkillDiscoveryItem
  }
}
