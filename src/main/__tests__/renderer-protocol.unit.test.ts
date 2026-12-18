import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION_FRAME_PROTOCOL } from '@shared/constants/extension-frame'
import { INLINE_VISUALIZATION_PROTOCOL } from '@shared/constants/inline-visualization'
import { MCP_APP_FRAME_PROTOCOL } from '@shared/constants/mcp-app-frame'
import { SESSION_RESOURCE_PROTOCOL } from '@shared/constants/session-resource-protocol'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPlatformServices } from '../platform/platform-services'
import { nodePlatformServices } from '../test-support/platform-file-system'

const HTTP_OK_STATUS = 200
const HTTP_NOT_FOUND_STATUS = 404
// Full-suite workers can contend while Vitest transforms the renderer protocol graph.
const MODULE_LOAD_TEST_TIMEOUT_MS = 60_000

interface ProtocolRequest {
  readonly url: string
}

type ProtocolHandler = (request: ProtocolRequest) => Response | Promise<Response>

interface RendererProtocolEnvMock {
  ELECTRON_RENDERER_URL: string
  OPENWAGGLE_AUTOMATION_LEASE_TOKEN: string | undefined
}

const protocolMocks = vi.hoisted(() => {
  const protocolHandlers = new Map<string, ProtocolHandler>()
  const env: RendererProtocolEnvMock = {
    ELECTRON_RENDERER_URL: '',
    OPENWAGGLE_AUTOMATION_LEASE_TOKEN: undefined,
  }
  return {
    is: { dev: false },
    env,
    appendSwitch: vi.fn(),
    app: {
      commandLine: { appendSwitch: vi.fn() },
      getPath: vi.fn(() => '/tmp/user-data'),
    },
    rendererFileExists: vi.fn(),
    fetch: vi.fn((url: string) => Promise.resolve(new Response(url))),
    registerSchemesAsPrivileged: vi.fn(),
    handle: vi.fn((scheme: string, handler: ProtocolHandler) => {
      protocolHandlers.set(scheme, handler)
    }),
    getProtocolHandler: (scheme: string) => protocolHandlers.get(scheme) ?? null,
    resetHandler: () => {
      protocolHandlers.clear()
    },
  }
})

vi.mock('../desktop-shell/app-lifecycle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../desktop-shell/app-lifecycle')>()
  return { appLifecycle: { ...actual.appLifecycle, isPackaged: () => !protocolMocks.is.dev } }
})

vi.mock('electron', () => ({
  app: protocolMocks.app,
  net: {
    fetch: protocolMocks.fetch,
  },
  protocol: {
    registerSchemesAsPrivileged: protocolMocks.registerSchemesAsPrivileged,
    handle: protocolMocks.handle,
  },
}))

vi.mock('../env', () => ({
  env: protocolMocks.env,
}))

let tmpRoot = ''

/** Node's services with a file system whose renderer files are the ones `rendererFileExists` names. */
function installRendererFiles() {
  const fileSystem = FileSystem.makeNoop({
    exists: (candidatePath) =>
      Effect.sync(() => protocolMocks.rendererFileExists(candidatePath) === true),
  })
  installPlatformServices(Context.add(nodePlatformServices(), FileSystem.FileSystem, fileSystem))
}

async function loadRendererProtocol() {
  return import('../renderer-protocol')
}

async function loadExtensionRuntimeProtocol() {
  return import('../extension-runtime-protocol')
}

async function loadExtensionFrameProtocol() {
  return import('../extension-frame-protocol')
}

function dispatchProtocolRequest(scheme: string, url: string) {
  const handler = protocolMocks.getProtocolHandler(scheme)
  if (!handler) throw new Error('Expected protocol handler')
  return handler({ url })
}

describe('renderer protocol', () => {
  beforeEach(async () => {
    vi.resetModules()
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-renderer-protocol-'))
    protocolMocks.is.dev = false
    protocolMocks.env.ELECTRON_RENDERER_URL = ''
    protocolMocks.env.OPENWAGGLE_AUTOMATION_LEASE_TOKEN = undefined
    protocolMocks.app.getPath.mockReturnValue(path.join(tmpRoot, 'user-data'))
    protocolMocks.rendererFileExists.mockReset()
    installRendererFiles()
    protocolMocks.fetch.mockClear()
    protocolMocks.registerSchemesAsPrivileged.mockClear()
    protocolMocks.app.commandLine.appendSwitch.mockClear()
    protocolMocks.handle.mockClear()
    protocolMocks.resetHandler()
  })

  afterEach(async () => {
    installPlatformServices(nodePlatformServices())
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true })
      tmpRoot = ''
    }
  })

  it('registers the custom renderer scheme as a privileged secure protocol with V8 code caching', async () => {
    const { EXTENSION_RUNTIME_PROTOCOL, RENDERER_PROTOCOL, registerRendererScheme } =
      await loadRendererProtocol()

    registerRendererScheme()

    expect(protocolMocks.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      {
        scheme: RENDERER_PROTOCOL,
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          corsEnabled: true,
          codeCache: true,
        },
      },
      {
        scheme: EXTENSION_RUNTIME_PROTOCOL,
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          corsEnabled: true,
          codeCache: true,
        },
      },
      {
        scheme: OPENWAGGLE_EXTENSION_FRAME_PROTOCOL.SCHEME,
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          corsEnabled: true,
          codeCache: true,
        },
      },
      {
        scheme: INLINE_VISUALIZATION_PROTOCOL.SCHEME,
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          corsEnabled: false,
        },
      },
      {
        scheme: MCP_APP_FRAME_PROTOCOL.SCHEME,
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          corsEnabled: false,
        },
      },
      {
        scheme: SESSION_RESOURCE_PROTOCOL.SCHEME,
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          corsEnabled: false,
        },
      },
    ])
  })

  it('enforces out-of-process isolation for visualization origins before startup', async () => {
    const { configureInlineVisualizationProcessIsolation } = await loadRendererProtocol()

    configureInlineVisualizationProcessIsolation()

    expect(protocolMocks.app.commandLine.appendSwitch).toHaveBeenCalledExactlyOnceWith(
      'site-per-process',
    )
  })

  it('skips file protocol registration while a dev renderer URL is active', async () => {
    protocolMocks.is.dev = true
    protocolMocks.env.ELECTRON_RENDERER_URL = 'http://localhost:5173'
    const { devRendererUrl, registerRendererProtocolOnce } = await loadRendererProtocol()

    registerRendererProtocolOnce()

    expect(devRendererUrl()).toBe('http://localhost:5173')
    expect(protocolMocks.handle).not.toHaveBeenCalled()
  })

  it('adds the managed launcher identity to the renderer URL', async () => {
    protocolMocks.env.OPENWAGGLE_AUTOMATION_LEASE_TOKEN = 'qa-identity'
    const { rendererUrlWithAutomationIdentity } = await loadRendererProtocol()

    expect(rendererUrlWithAutomationIdentity('http://localhost:5173')).toBe(
      'http://localhost:5173/?openwaggle-automation-id=qa-identity',
    )
  })

  it('serves existing renderer assets and returns not-found for missing assets', async () => {
    protocolMocks.rendererFileExists.mockImplementation((candidatePath: string) =>
      candidatePath.endsWith('assets/main.js'),
    )
    const { registerRendererProtocolOnce } = await loadRendererProtocol()

    registerRendererProtocolOnce()

    const assetResponse = await dispatchProtocolRequest(
      'openwaggle',
      'openwaggle://app/assets/main.js',
    )
    const missingAssetResponse = await dispatchProtocolRequest(
      'openwaggle',
      'openwaggle://app/assets/missing.js',
    )

    expect(assetResponse.status).toBe(HTTP_OK_STATUS)
    expect(assetResponse.headers.get('access-control-allow-origin')).toBe('*')
    await expect(assetResponse.text()).resolves.toContain('assets/main.js')
    expect(missingAssetResponse.status).toBe(HTTP_NOT_FOUND_STATUS)
  })

  it('falls back to index.html for deep links, invalid hosts, traversal, and malformed URLs', async () => {
    protocolMocks.rendererFileExists.mockReturnValue(false)
    const { registerRendererProtocolOnce } = await loadRendererProtocol()

    registerRendererProtocolOnce()

    expect(
      await (
        await dispatchProtocolRequest('openwaggle', 'openwaggle://app/sessions/session-1')
      ).text(),
    ).toContain('index.html')
    expect(
      await (await dispatchProtocolRequest('openwaggle', 'openwaggle://other-host/session')).text(),
    ).toContain('index.html')
    expect(
      (await dispatchProtocolRequest('openwaggle', 'openwaggle://other-host/assets/main.js'))
        .status,
    ).toBe(HTTP_NOT_FOUND_STATUS)
    expect(
      (await dispatchProtocolRequest('openwaggle', 'openwaggle://app/%2e%2e/secret.txt')).status,
    ).toBe(HTTP_NOT_FOUND_STATUS)
    expect(await (await dispatchProtocolRequest('openwaggle', 'not a url')).text()).toContain(
      'index.html',
    )
  })

  it(
    'does not register protocol handlers more than once',
    async () => {
      const [rendererProtocol, extensionRuntimeProtocol, extensionFrameProtocol] =
        await Promise.all([
          loadRendererProtocol(),
          loadExtensionRuntimeProtocol(),
          loadExtensionFrameProtocol(),
        ])

      rendererProtocol.registerRendererProtocolOnce()
      rendererProtocol.registerRendererProtocolOnce()
      extensionRuntimeProtocol.registerExtensionRuntimeProtocolOnce()
      extensionRuntimeProtocol.registerExtensionRuntimeProtocolOnce()
      extensionFrameProtocol.registerExtensionFrameProtocolOnce()
      extensionFrameProtocol.registerExtensionFrameProtocolOnce()

      expect(protocolMocks.handle).toHaveBeenCalledTimes(3)
    },
    MODULE_LOAD_TEST_TIMEOUT_MS,
  )
})
