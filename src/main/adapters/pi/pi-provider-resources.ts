import type {
  CreateAgentSessionServicesOptions,
  ExtensionFactory,
  InlineExtension,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import { normalizeSkillId } from '@shared/utils/skill-id'
import * as Effect from 'effect/Effect'
import { env } from '../../env'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { isPathInside } from '../../utils/paths'
import { preparedSessionEvidenceDirectory } from '../../utils/session-evidence-directory'
import { pathListDelimiter } from '../platform/platform-info'
import { createChatSystemPromptExtension, type PiChatPromptOptions } from './chat-system-prompt'
import type { OpenWagglePiAppSettings } from './openwaggle-pi-settings-app-overlay'
import type { OpenWaggleExtensionPiResourceRoot } from './openwaggle-pi-settings-resources'
import { pathExists } from './pi-file-info'
import {
  openWagglePiBuiltInExtensionPaths,
  openWagglePiBuiltInExtensions,
} from './pi-built-in-extensions'
import { skillPromptListingExtension } from './pi-skill-prompt-listing'
import { withoutInstalledOpenWagglePackages } from './pi-waggle-package-dedupe'
import { openWaggleWebAccessExtension } from './web-access/web-access-extension'

export interface PiRuntimeServicesOptions {
  readonly skillToggles?: Readonly<Record<string, boolean>>
  readonly skillAllowlist?: readonly string[]
  readonly compactionThresholdPercent?: number
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
  readonly enabledOpenWaggleExtensionResourceRoots?: readonly OpenWaggleExtensionPiResourceRoot[]
  readonly extensionFactories?: readonly InlineExtension[]
  readonly trustedExtensionFactories?: readonly ExtensionFactory[]
  readonly systemPromptAppendices?: readonly string[]
  readonly visualizationDirectory?: string
  /**
   * Loads web search and page reading (`openWaggleWebAccessExtension`). Only a Run's model runtime
   * sets it: the provider catalog, title generation and probes load every extension to find
   * providers, and loading the web search fork there cost each process its memory for no tool.
   */
  readonly webAccess?: boolean
  /** Present when the runtime runs a Chat, whose agent gets OpenWaggle's opening (ADR 0076). */
  readonly chat?: PiChatPromptOptions
  /** OpenWaggle settings with a Pi equivalent; the current Settings when absent. */
  readonly appSettings?: OpenWagglePiAppSettings
}

type PiResourceLoaderOptions = NonNullable<
  CreateAgentSessionServicesOptions['resourceLoaderOptions']
>
type PiSkillsOverride = NonNullable<PiResourceLoaderOptions['skillsOverride']>
type PiSkillsOverrideInput = Parameters<PiSkillsOverride>[0]

const OPENWAGGLE_SKILLS_ROOT_SEGMENTS = ['.openwaggle', 'skills'] as const
const OPENWAGGLE_PROMPTS_ROOT_SEGMENTS = ['.openwaggle', 'prompts'] as const
const OPENWAGGLE_THEMES_ROOT_SEGMENTS = ['.openwaggle', 'themes'] as const
const OPENWAGGLE_CATALOG_SKILL_ROOT_SEGMENTS = [
  OPENWAGGLE_SKILLS_ROOT_SEGMENTS,
  ['.agents', 'skills'] as const,
] as const

/** Which of `paths` are there, asked in one platform run, so the options can be built at once. */
function existingPaths(paths: readonly string[]) {
  return runPlatformEffect(
    Effect.forEach(paths, (candidate) => pathExists(candidate), { concurrency: 'unbounded' }),
  ).then((there) => new Set(paths.filter((_, index) => there[index])))
}

function getOpenWaggleCatalogSkillRoots(projectPath: string) {
  const path = platformPath()
  return OPENWAGGLE_CATALOG_SKILL_ROOT_SEGMENTS.map((segments) =>
    path.join(projectPath, ...segments),
  )
}

function getCatalogSkillIdForPiSkill(projectPath: string, skillFilePath: string) {
  const path = platformPath()
  const resolvedSkillFilePath = path.resolve(skillFilePath)
  for (const skillRoot of getOpenWaggleCatalogSkillRoots(projectPath)) {
    const resolvedSkillRoot = path.resolve(skillRoot)
    if (!isPathInside(resolvedSkillRoot, resolvedSkillFilePath)) {
      continue
    }

    const relativePath = path.relative(resolvedSkillRoot, resolvedSkillFilePath)
    const [skillRootSegment] = relativePath.split(path.sep)
    if (!skillRootSegment) {
      return null
    }

    return normalizeSkillId(path.basename(skillRootSegment, path.extname(skillRootSegment)))
  }

  return null
}

function filterDisabledCatalogSkills(
  projectPath: string,
  skillToggles: Readonly<Partial<Record<string, boolean>>>,
  base: PiSkillsOverrideInput,
  skillAllowlist?: readonly string[],
) {
  const allowedSkills = skillAllowlist
    ? new Set(skillAllowlist.map((skillId) => normalizeSkillId(skillId)))
    : null
  return {
    skills: base.skills.filter((skill) => {
      const skillId = getCatalogSkillIdForPiSkill(projectPath, skill.filePath)
      const normalizedName = normalizeSkillId(skill.name)
      const toggleId = skillId ?? normalizedName
      return (
        skillToggles[toggleId] !== false &&
        (allowedSkills === null || allowedSkills.has(skillId ?? normalizedName))
      )
    }),
    diagnostics: base.diagnostics,
  }
}

function disableExecutableExtensionsForAutomation() {
  return env.OPENWAGGLE_AUTOMATION === '1'
}

function allowFirstPartyExtensionFactoriesForAutomation() {
  return env.OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS === '1'
}

/** Pi extension files a QA run names, the only executable extensions automation loads. */
function automationQaExtensionPaths() {
  return (env.OPENWAGGLE_AUTOMATION_PI_EXTENSIONS ?? '')
    .split(pathListDelimiter())
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

/**
 * Host-authored scratch guidance. TMPDIR alone does not help when the model types a literal
 * `/tmp/push.log`, which is how two concurrent Sessions read each other's push output.
 */
export function scratchDirectorySystemPrompt(
  scratchDirectory: string,
  evidenceDirectory = preparedSessionEvidenceDirectory(scratchDirectory),
) {
  return [
    '## Session scratch directory',
    `The private scratch directory for this session is ${JSON.stringify(scratchDirectory)}; TMPDIR, TMP, and TEMP point to it for your shell tools.`,
    'Write temporary files, logs, and command output there, for example "$TMPDIR/push.log". Other sessions share /tmp, so never write fixed file names directly under /tmp. OpenWaggle removes this directory when the session is archived or deleted.',
    ...(evidenceDirectory
      ? [
          `Save screenshots and other files you will show the user or another session in ${JSON.stringify(evidenceDirectory)} ($OPENWAGGLE_EVIDENCE_DIR) instead; it is kept after this session is archived, and images there can be embedded by any session.`,
        ]
      : []),
  ].join('\n')
}

function systemPromptAppendices(options: PiRuntimeServicesOptions) {
  const appendices = [...(options.systemPromptAppendices ?? [])]
  if (options.visualizationDirectory) {
    appendices.unshift(
      [
        '## Inline visualization authoring',
        `The durable visualization directory for this session is ${JSON.stringify(options.visualizationDirectory)}.`,
        'When using the visualize skill, write its HTML fragment there and emit the absolute path in the documented visualize reference.',
      ].join('\n'),
    )
  }
  return appendices
}

/** The Pi system prompt section that carries the Session's directories and other appendices. */
export const SESSION_DIRECTORIES_PROMPT_SECTION = 'openwaggle_session_directories'

/**
 * Puts OpenWaggle's per-Session appendices (visualization, scratch, and evidence directories) in
 * their own section after Pi's stable ones, instead of Pi's `addendum`, which comes before the
 * project context and skills. Those stay a prefix that Sessions of one project share, so a new
 * Session or Worker reads it from the provider cache instead of writing it again (C11 of the v1
 * performance research).
 */
function sessionDirectoriesSectionExtension(appendices: readonly string[]) {
  const text = appendices.join('\n\n')
  return ((pi) => {
    pi.on('before_agent_start', (event) => {
      event.systemPromptOptions.sections[SESSION_DIRECTORIES_PROMPT_SECTION] = text
      return undefined
    })
  }) satisfies ExtensionFactory
}

function configuredExtensionFactories(
  options: PiRuntimeServicesOptions,
  disableExtensions: boolean,
  appendices: readonly string[],
) {
  const extension: InlineExtension[] = [
    ...openWagglePiBuiltInExtensions(),
    ...(options.webAccess === true ? [openWaggleWebAccessExtension()] : []),
    skillPromptListingExtension(),
    ...(appendices.length > 0 ? [sessionDirectoriesSectionExtension(appendices)] : []),
    ...(!disableExtensions || allowFirstPartyExtensionFactoriesForAutomation()
      ? (options.extensionFactories ?? [])
      : []),
    ...(options.trustedExtensionFactories ?? []),
    // Last, so it reads the prompt options every other extension has finished with.
    ...(options.chat ? [createChatSystemPromptExtension(options.chat)] : []),
  ]
  return extension
}

/**
 * `builtin:<name>` paths of the configured built-in extensions beyond codemode and tool search,
 * such as the Run's MCP extension when automation allows first-party extensions.
 */
function extraBuiltInExtensionPaths(extensions: readonly InlineExtension[]) {
  const known = new Set(openWagglePiBuiltInExtensionPaths())
  return extensions
    .flatMap((extension) =>
      typeof extension !== 'function' && extension.builtin ? [`builtin:${extension.name}`] : [],
    )
    .filter((extensionPath) => !known.has(extensionPath))
}

async function configuredResourcePaths(
  projectPath: string,
  options: PiRuntimeServicesOptions,
  settingsManager: SettingsManager | undefined,
  builtInSkillPaths: readonly string[],
  disableExtensions: boolean,
  extensions: readonly InlineExtension[],
) {
  const builtInExtensionPaths = disableExtensions
    ? [
        ...openWagglePiBuiltInExtensionPaths(),
        ...extraBuiltInExtensionPaths(extensions),
        ...automationQaExtensionPaths(),
      ]
    : []
  if (settingsManager) {
    return {
      additionalExtensionPaths: builtInExtensionPaths,
      additionalSkillPaths: [...builtInSkillPaths],
      additionalPromptTemplatePaths: [],
      additionalThemePaths: [],
    }
  }
  const path = platformPath()
  const packagePaths = disableExtensions
    ? []
    : (options.enabledOpenWaggleExtensionPackagePaths ?? [])
  const skillsRoot = path.join(projectPath, ...OPENWAGGLE_SKILLS_ROOT_SEGMENTS)
  const promptsRoot = path.join(projectPath, ...OPENWAGGLE_PROMPTS_ROOT_SEGMENTS)
  const themesRoot = path.join(projectPath, ...OPENWAGGLE_THEMES_ROOT_SEGMENTS)
  const there = await existingPaths([...packagePaths, skillsRoot, promptsRoot, themesRoot])
  const existing = (paths: readonly string[]) => paths.filter((candidate) => there.has(candidate))
  return {
    additionalExtensionPaths: disableExtensions ? builtInExtensionPaths : existing(packagePaths),
    additionalSkillPaths: [...builtInSkillPaths, ...existing([skillsRoot])],
    additionalPromptTemplatePaths: existing([promptsRoot]),
    additionalThemePaths: existing([themesRoot]),
  }
}

/**
 * The app-wide resource loader, which a Chat reads as it has no project (ADR 0076). Automation
 * loads only the QA extension files a run names, as for a project.
 */
export function createOpenWaggleGlobalPiResourceLoaderOptions() {
  const automation = disableExecutableExtensionsForAutomation()
  const qaExtensionPaths = automation ? automationQaExtensionPaths() : []
  return {
    ...(automation ? { noExtensions: true } : {}),
    ...(qaExtensionPaths.length > 0 ? { additionalExtensionPaths: qaExtensionPaths } : {}),
    extensionsOverride: withoutInstalledOpenWagglePackages,
  } satisfies PiResourceLoaderOptions
}

export async function createOpenWagglePiResourceLoaderOptions(
  projectPath: string,
  options: PiRuntimeServicesOptions = {},
  settingsManager?: SettingsManager,
  builtInSkillPaths: readonly string[] = [],
) {
  const skillToggles = options.skillToggles ?? {}
  const disableExtensions = disableExecutableExtensionsForAutomation()
  const appendices = systemPromptAppendices(options)
  const extensionFactories = configuredExtensionFactories(options, disableExtensions, appendices)
  return {
    ...(await configuredResourcePaths(
      projectPath,
      options,
      settingsManager,
      builtInSkillPaths,
      disableExtensions,
      extensionFactories,
    )),
    skillsOverride: (base) =>
      filterDisabledCatalogSkills(projectPath, skillToggles, base, options.skillAllowlist),
    // An explicit empty list keeps Pi from adding an APPEND_SYSTEM.md, as passing the
    // appendices here used to; they now travel in their own section. A Chat keeps the user's
    // APPEND_SYSTEM.md, which ADR 0076 says applies in every Chat.
    ...(appendices.length > 0 && !options.chat ? { appendSystemPrompt: [] } : {}),
    ...(disableExtensions ? { noExtensions: true } : {}),
    extensionFactories,
    extensionsOverride: withoutInstalledOpenWagglePackages,
  } satisfies PiResourceLoaderOptions
}
