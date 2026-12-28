/**
 * Usage statistics hooks inside the Pi adapter. Pi details are reduced here to published values:
 * provider and model only when they are Pi built-in catalog identifiers, built-in skill names,
 * curated MCP catalog server names, feature flags and token counts. Everything else becomes `custom` or is not recorded.
 *
 * Skill names come from src/shared/usage-statistics/catalog.generated.ts, the file the statistics
 * endpoint enforces. Providers and models are read from Pi's built-in catalog, which that file is
 * generated from: the app holds Pi's catalog anyway, and the copy cost each main bundle 41 KB. The
 * app and the endpoint cannot disagree on what is `custom`: `bun run
 * check:usage-statistics-catalog` fails while the file is out of date, and a test compares the two.
 */
import { getBuiltinModels, getBuiltinProviders } from '@earendil-works/pi-ai/providers/all'
import { Schema } from '@shared/schema'
import { lenientOptional } from '@shared/schemas/lenient'
import { Option } from 'effect'
import { match } from '@openwaggle/ts-match'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { DEFAULT_THINKING_LEVEL, THINKING_LEVELS, type ThinkingLevel } from '@shared/types/settings'
import { USAGE_STATISTICS_CATALOG_SKILLS } from '@shared/usage-statistics/catalog.generated'
import { USAGE_STATISTICS_CUSTOM_IDENTIFIER } from '@shared/usage-statistics/contract'
import { usageStatisticsFieldError } from '@shared/usage-statistics/validation'
import { containsInlineVisualizationReference } from '@shared/utils/inline-visualization'
import { isObjectValue } from '@shared/utils/object-shape'
import { SKILL_COMMAND_PREFIX } from '@shared/utils/skill-id'
import { includes } from '@shared/utils/validation'
import { getProjectPreferencesStrict } from '../../config/project-config'
import { usageStatisticsMcpServerIdentifier } from '../../domain/usage-statistics/usage-statistics-mcp'
import { isUsageStatisticsEnabled } from '../../usage-statistics/usage-statistics-enablement'
import { recordUsageStatistics } from '../../usage-statistics/usage-statistics-recorder'
import {
  addUsageStatisticsRunTokens,
  noteUsageStatisticsRunAccessMode,
  noteUsageStatisticsRunModel,
  noteUsageStatisticsRunProjectDefault,
  usageStatisticsRunNeedsProjectDefault,
} from '../../usage-statistics/usage-statistics-runs'
import { OPENWAGGLE_BUILT_IN_SKILLS_DIRECTORY } from './pi-built-in-skills'
import { piSessionUsageSchema } from './pi-session-jsonl-entry'

const SKILL_FILE_NAME = 'SKILL.md'
/** `<root>/<skill name>/SKILL.md`, counted from the end of the path. */
const FILE_NAME_SEGMENT = -1
const SKILL_DIRECTORY_SEGMENT = -2
const SKILLS_ROOT_SEGMENT = -3
const BROWSER_PREVIEW_TOOL_PREFIX = 'preview_'
const READ_TOOL_NAME = 'read'

let catalog: ReadonlyMap<string, ReadonlySet<string>> | null = null
const catalogSkills: ReadonlySet<string> = new Set(USAGE_STATISTICS_CATALOG_SKILLS)

/** An identifier the wire contract cannot carry is `custom`, as in the generated file. */
function isPublishable(identifier: string) {
  return usageStatisticsFieldError({ kind: 'identifier' }, identifier) === undefined
}

function catalogProviderModels() {
  catalog ??= new Map(
    getBuiltinProviders()
      .filter(isPublishable)
      .map((provider) => [
        provider,
        new Set(
          getBuiltinModels(provider)
            .map((model) => model.id)
            .filter(isPublishable),
        ),
      ]),
  )
  return catalog
}

/** The provider and model as Pi built-in catalog identifiers, each one `custom` otherwise. */
export function piBuiltinCatalogIdentity(providerId: string, modelId: string) {
  const models = catalogProviderModels().get(providerId)
  if (!models) {
    return {
      provider: USAGE_STATISTICS_CUSTOM_IDENTIFIER,
      model: USAGE_STATISTICS_CUSTOM_IDENTIFIER,
    }
  }
  return {
    provider: providerId,
    model: models.has(modelId) ? modelId : USAGE_STATISTICS_CUSTOM_IDENTIFIER,
  }
}

function builtInSkillName(name: string) {
  return catalogSkills.has(name) ? name : USAGE_STATISTICS_CUSTOM_IDENTIFIER
}

/** The skill a `read` of `filePath` loads: a built-in name, `custom`, or nothing. */
export function piSkillReadIdentifier(filePath: string) {
  const normalized = filePath.replaceAll('\\', '/')
  const segments = normalized.split('/')
  if (segments.at(FILE_NAME_SEGMENT) !== SKILL_FILE_NAME) return undefined
  const skillName = segments.at(SKILL_DIRECTORY_SEGMENT)
  const root = segments.at(SKILLS_ROOT_SEGMENT)
  if (!skillName) return undefined
  return root === OPENWAGGLE_BUILT_IN_SKILLS_DIRECTORY
    ? builtInSkillName(skillName)
    : USAGE_STATISTICS_CUSTOM_IDENTIFIER
}

/** The skill a `/skill:name` prompt asks Pi to expand. */
export function piSkillCommandIdentifier(promptText: string) {
  if (!promptText.startsWith(SKILL_COMMAND_PREFIX)) return undefined
  const name = promptText.slice(SKILL_COMMAND_PREFIX.length).split(/\s/u, 1)[0] ?? ''
  return name ? builtInSkillName(name) : undefined
}

function toThinkingLevel(value: unknown) {
  const level: ThinkingLevel | undefined =
    typeof value === 'string' && includes(THINKING_LEVELS, value) ? value : undefined
  return level
}

/** A Pi session is about to run `run.runId` with `model`. */
export function notePiRunForUsageStatistics(
  run: {
    readonly runId: string
    readonly payload: { readonly text: string }
    readonly session: { readonly executionThinkingLevel?: ThinkingLevel }
    readonly enabledOpenWaggleExtensionPackages?: readonly unknown[]
  },
  model: { readonly provider: string; readonly id: string },
  session: { readonly thinkingLevel: unknown },
) {
  if (!isUsageStatisticsEnabled()) return
  noteUsageStatisticsRunModel(
    run.runId,
    piBuiltinCatalogIdentity(model.provider, model.id),
    toThinkingLevel(session.thinkingLevel) ??
      run.session.executionThinkingLevel ??
      DEFAULT_THINKING_LEVEL,
  )
  recordUsageStatistics({
    kind: 'extensions-enabled',
    count: run.enabledOpenWaggleExtensionPackages?.length ?? 0,
  })
  const skill = piSkillCommandIdentifier(run.payload.text)
  if (skill) recordUsageStatistics({ kind: 'skill', identifier: skill })
}

/**
 * A Pi run is starting. Its project default joins the Run's start mode unless the Run executor
 * already noted it from the project config it loads (every classic Run); an explicit Waggle,
 * which the executor never starts, reads it here, once. An unreadable project config counts as
 * Ask for Approval, as the authorization module treats it. Never rejects.
 */
export async function notePiRunProjectDefaultForUsageStatistics(
  runId: string,
  projectPath: string | null,
) {
  if (!usageStatisticsRunNeedsProjectDefault(runId)) return
  if (!projectPath) {
    noteUsageStatisticsRunProjectDefault(runId, null)
    return
  }
  const mode = await getProjectPreferencesStrict(projectPath).then(
    (preferences) => preferences?.authorizationMode ?? null,
    () => 'ask-for-approval' as const,
  )
  noteUsageStatisticsRunProjectDefault(runId, mode)
}

/**
 * The Run resolved its authorization mode for an approval, reading every level including the
 * project default. Wraps the resolver so the mode reported is the one the Run actually used.
 */
export function withUsageStatisticsAccessMode(
  runId: string,
  resolve: () => Promise<AgentAuthorizationMode>,
) {
  const result: () => Promise<AgentAuthorizationMode> = async () => {
    const mode = await resolve()
    noteUsageStatisticsRunAccessMode(runId, mode)
    return mode
  }
  return result
}

/** A Run's tool call reached an MCP server (counted where the server's configuration is known). */
export function observePiMcpServerUseForUsageStatistics(
  server: Parameters<typeof usageStatisticsMcpServerIdentifier>[0],
) {
  if (!isUsageStatisticsEnabled()) return
  recordUsageStatistics({
    kind: 'mcp-server',
    identifier: usageStatisticsMcpServerIdentifier(server),
  })
}

const decodeReadArgs = Schema.decodeUnknownOption(
  Schema.Struct({ path: lenientOptional(Schema.String) }),
)
const decodeTextPart = Schema.decodeUnknownOption(
  Schema.Struct({ text: lenientOptional(Schema.String) }),
)
const decodeUsage = Schema.decodeUnknownOption(piSessionUsageSchema)
// explicit undefined: Pi's in-process compaction details may set mechanism to undefined
const decodeCompactionDetails = Schema.decodeUnknownOption(
  Schema.Struct({ mechanism: Schema.optional(Schema.Unknown) }),
)

/** Pi started a tool for the Run. */
export function observePiToolUseForUsageStatistics(toolName: string, args: unknown) {
  if (!isUsageStatisticsEnabled()) return
  if (toolName.startsWith(BROWSER_PREVIEW_TOOL_PREFIX)) {
    recordUsageStatistics({ kind: 'feature', flag: 'browser_agent_driven' })
    return
  }
  if (toolName !== READ_TOOL_NAME) return
  const readPath = Option.getOrUndefined(decodeReadArgs(args))?.path
  if (readPath === undefined) return
  const skill = piSkillReadIdentifier(readPath)
  if (skill) recordUsageStatistics({ kind: 'skill', identifier: skill })
}

function assistantText(content: unknown) {
  if (!Array.isArray(content)) return ''
  return content
    .map((part: unknown) => Option.getOrUndefined(decodeTextPart(part))?.text ?? '')
    .join('\n')
}

function addRunTokens(runId: string, value: unknown) {
  if (!isObjectValue(value)) return
  const usage = Option.getOrUndefined(decodeUsage(value))
  if (!usage) return
  addUsageStatisticsRunTokens(
    runId,
    (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0),
    usage.output ?? 0,
  )
}

/** One assistant response completed. Input counts every prompt token, cached or not. */
export function observePiAssistantMessageForUsageStatistics(
  runId: string,
  message: { readonly usage?: unknown; readonly content?: unknown },
) {
  if (!isUsageStatisticsEnabled()) return
  addRunTokens(runId, message.usage)
  if (containsInlineVisualizationReference(assistantText(message.content))) {
    recordUsageStatistics({ kind: 'feature', flag: 'inline_visualization' })
  }
}

/**
 * A tool result completed. Pi puts the usage of models a tool ran itself on it, such as codemode's
 * `models.classify()` and `models.generateImages()`, so those tokens count like a response's.
 */
export function observePiToolResultForUsageStatistics(
  runId: string,
  message: { readonly usage?: unknown; readonly content?: unknown },
) {
  if (!isUsageStatisticsEnabled()) return
  addRunTokens(runId, message.usage)
}

/** A compaction finished. Pi's portable mechanism is the published `fallback`. */
export function observePiCompactionForUsageStatistics(event: {
  readonly aborted: boolean
  readonly result: { readonly details?: unknown } | undefined
}) {
  if (event.aborted || !isUsageStatisticsEnabled()) return
  const details = event.result?.details
  const compaction = Option.getOrUndefined(decodeCompactionDetails(details))
  if (!compaction) return
  const mechanism = match(compaction.mechanism)
    .with('native', () => 'native' as const)
    .with('portable', () => 'fallback' as const)
    .otherwise(() => undefined)
  if (mechanism) recordUsageStatistics({ kind: 'run-compacted', mechanism })
}
