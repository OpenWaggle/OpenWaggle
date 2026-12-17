import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { envApiKeyAuth, type FauxModelDefinition, fauxProvider } from '@earendil-works/pi-ai'
import { type ExtensionFactory, SessionManager } from '@earendil-works/pi-coding-agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { SessionId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import { vi } from 'vitest'
import { configurePiUserRuntimeSettingsReader } from '../../../store/settings/pi-runtime-settings'
import { buildSettingsSnapshot } from '../../../store/settings/snapshot'
import type { PiInteractionUiContextInput } from '../agent-kernel/interaction-ui-context'
import {
  followPiUserAppSettingsFile,
  openWagglePiAppSettingsFrom,
  readPiUserAppSettingsFile,
} from '../openwaggle-pi-app-settings'
import type { OpenWagglePiAppSettings } from '../openwaggle-pi-settings-app-overlay'
import { createPiRuntimeServices } from '../pi-provider-catalog'
import { createOpenWaggleAgentSessionFromServices } from '../pi-session-lifecycle'

const cleanups: (() => unknown)[] = []

/** Runs every cleanup registered by the sessions created since the last call, newest first. */
export async function cleanupOpenWagglePiSessions() {
  while (cleanups.length > 0) await cleanups.pop()?.()
}

function temporaryDirectory(label: string) {
  const directory = mkdtempSync(path.join(tmpdir(), `openwaggle-${label}-`))
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

/**
 * Points Pi at an empty agent directory so the user's own Pi settings never leak into a test, and
 * follows its settings file as the Host follows the user's.
 */
async function isolatePiAgentDirectory(globalSettings: object | undefined) {
  const agentDir = temporaryDirectory('pi-agent')
  if (globalSettings) {
    writeFileSync(path.join(agentDir, 'settings.json'), `${JSON.stringify(globalSettings)}\n`)
  }
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir)
  cleanups.push(() => vi.unstubAllEnvs())
  cleanups.push(await followPiUserAppSettingsFile(agentDir))
  return agentDir
}

function resolvedAppSettings(stored: Readonly<Record<string, unknown>> | undefined) {
  if (!stored) return undefined
  const removeFallback = configurePiUserRuntimeSettingsReader(readPiUserAppSettingsFile)
  try {
    return openWagglePiAppSettingsFrom(buildSettingsSnapshot(stored).settings)
  } finally {
    removeFallback()
  }
}

export interface OpenWagglePiSessionOptions {
  readonly extensionFactories?: readonly ExtensionFactory[]
  readonly appSettings?: OpenWagglePiAppSettings
  /**
   * The user's stored OpenWaggle Settings, by key. The app settings are then resolved the way the
   * Host resolves them, falling back to the user's Pi settings for anything not chosen.
   */
  readonly openWaggleSettings?: Readonly<Record<string, unknown>>
  /** Contents of the user's global Pi `settings.json`. */
  readonly piGlobalSettings?: object
  readonly authorizationMode?: AgentAuthorizationMode
  readonly models?: readonly FauxModelDefinition[]
  /**
   * The provider, API and address the faux models claim, such as `openai-codex` on
   * `https://chatgpt.com/backend-api`, for code that reads the Session's model. The faux provider
   * still answers every request, under an API key. `test-provider` by default.
   */
  readonly fauxIdentity?: {
    readonly provider: string
    readonly api: string
    readonly baseUrl: string
  }
  readonly onEvent?: (event: AgentTransportEvent) => void
  /** Write the session to a Pi session file, as a Run does, instead of keeping it in memory. */
  readonly persistSessionFile?: boolean
  /** Prompt cache lifetime, in seconds, of every faux model, so Pi can keep its cache warm. */
  readonly promptCacheSeconds?: number
  /** The model the Session selects, such as a virtual model; the first faux model by default. */
  readonly selectedModel?: { readonly provider: string; readonly id: string }
  /** Load web search, as every Run does; on by default. */
  readonly webAccess?: boolean
}

/** The offline provider a test session's models run on, and the provider to register for it. */
function createTestProvider(options: OpenWagglePiSessionOptions) {
  const identity = options.fauxIdentity
  const faux = fauxProvider({
    provider: identity?.provider ?? 'test-provider',
    ...(identity ? { api: identity.api } : {}),
    models: [
      ...(options.models ?? [{ id: 'test-model', contextWindow: 100_000, maxTokens: 10_000 }]),
    ],
  })
  if (options.promptCacheSeconds !== undefined) {
    for (const model of faux.models) model.promptCache = { short: options.promptCacheSeconds }
  }
  if (!identity) return { faux, provider: faux.provider }
  for (const model of faux.models) model.baseUrl = identity.baseUrl
  // A faux provider resolves no key; standing in for a real one, it resolves the key it is given.
  const auth = { apiKey: envApiKeyAuth(`${identity.provider} key`, []) }
  return { faux, provider: { ...faux.provider, auth } }
}

/**
 * A real Pi session built the way OpenWaggle builds one for a Run: OpenWaggle's runtime services,
 * settings and resource loader, an offline faux provider, and OpenWaggle's UI context.
 */
export async function createOpenWagglePiSession(options: OpenWagglePiSessionOptions = {}) {
  const agentDir = await isolatePiAgentDirectory(options.piGlobalSettings)
  const projectPath = temporaryDirectory('pi-project')
  const { faux, provider } = createTestProvider(options)
  const appSettings = options.appSettings ?? resolvedAppSettings(options.openWaggleSettings)
  // A Run's services, so with web search like `createPiProjectModelRuntime`.
  const services = await createPiRuntimeServices(projectPath, {
    webAccess: options.webAccess ?? true,
    ...(options.extensionFactories ? { extensionFactories: options.extensionFactories } : {}),
    ...(appSettings ? { appSettings } : {}),
  })
  services.modelRuntime.registerNativeProvider(provider)
  await services.modelRuntime.setRuntimeApiKey(provider.id, 'test-key')
  const events: AgentTransportEvent[] = []
  const openWaggleUi: PiInteractionUiContextInput = {
    sessionId: SessionId('openwaggle-test-session'),
    runId: 'openwaggle-test-run',
    resolveAuthorizationMode: async () => options.authorizationMode ?? 'yolo',
    authorizationProjectPath: null,
    signal: new AbortController().signal,
    onEvent: (event) => {
      events.push(event)
      options.onEvent?.(event)
    },
  }
  const selected = options.selectedModel
    ? services.modelRuntime.getModel(options.selectedModel.provider, options.selectedModel.id)
    : faux.getModel()
  if (!selected) throw new Error('The selected test model is not in the catalog')
  const { session } = await createOpenWaggleAgentSessionFromServices({
    services,
    model: selected,
    sessionManager: options.persistSessionFile
      ? SessionManager.create(projectPath, temporaryDirectory('pi-sessions'))
      : SessionManager.inMemory(projectPath),
    openWaggleUi,
  })
  cleanups.push(async () => {
    session.dispose()
    // Registering (and disposing) a provider starts a model refresh that is not awaited, and it
    // writes auth.json and models-store.json to the agent directory. Refreshes run one at a time,
    // so awaiting one more lets them finish before the directory is removed.
    await services.modelRuntime.refresh({ allowNetwork: false })
  })
  return { session, services, faux, model: faux.getModel(), events, projectPath, agentDir }
}
