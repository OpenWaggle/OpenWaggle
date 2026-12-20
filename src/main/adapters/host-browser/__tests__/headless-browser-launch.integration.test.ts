import { existsSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { Effect, Exit } from 'effect'
import * as Scope from 'effect/Scope'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  BrowserPreviewActionNotPerformedError,
  BrowserPreviewActionRefusedError,
} from '../../../ports/browser-preview-automation-service'
import type { SettingsServiceShape } from '../../../services/settings-service'
import { playwrightCoreCliPath } from '../../platform/playwright-core-cli'
import { makeHeadlessBrowserPreviewAutomationService } from '../headless-browser-preview-automation-service'
import { makeHostBrowserInstall } from '../host-browser-install'
import { hostBrowserInstallerEnvironment } from '../host-browser-environment'
import {
  currentHostBrowserProcess,
  hostBrowserLaunchPrecondition,
  launchHostHeadlessBrowser,
} from '../host-headless-browser-launch'
import { hostBrowserAppArmorProfilePath, USERNS_RESTRICTION_PATH } from '../host-browser-setup-plan'
import { makePlaywrightBrowserInstaller } from '../playwright-browser-installer'

/**
 * The platforms and processors Playwright downloads a headless shell for (ADR 0093). It also needs a
 * recent enough system (macOS 14, Ubuntu 22.04, Debian 12), which this list does not check.
 */
const HEADLESS_SHELL_PLATFORMS = new Set([
  'darwin-arm64',
  'darwin-x64',
  'linux-x64',
  'linux-arm64',
  'win32-x64',
])
const canRunChromium = HEADLESS_SHELL_PLATFORMS.has(`${process.platform}-${process.arch}`)
/**
 * The real browser, downloaded once per checkout into a cache the next run reuses, as the Host
 * reuses its own folder.
 */
const BROWSER_CACHE = path.resolve('node_modules/.cache/openwaggle/host-browser-test')
/**
 * Chrome's sandbox, as the Host runs it, unless this machine cannot run it: a root account (a CI
 * container) or Ubuntu 23.10's user namespace restriction without the profile
 * `openwaggle browser setup` loads. Then the test turns it off, as the documented variable does.
 */
function testHost() {
  const host = currentHostBrowserProcess()
  const restricted =
    existsSync(USERNS_RESTRICTION_PATH) &&
    readFileSync(USERNS_RESTRICTION_PATH, 'utf8').trim() === '1' &&
    host.userId !== undefined &&
    !existsSync(hostBrowserAppArmorProfilePath(host.userId, path.join(BROWSER_CACHE, 'browsers')))
  return host.userId === 0 || restricted ? { ...host, sandboxSetting: '0' } : host
}

const DOWNLOAD_TIMEOUT_MS = 10 * 60_000
const ACTION_TIMEOUT_MS = 120_000

const PAGE = `<!doctype html>
<title>Host browser</title>
<main>
  <h1>Headless check</h1>
  <label>Name <input id="name" aria-label="Name"></label>
  <button id="greet" onclick="document.querySelector('#out').textContent = 'Hello ' + document.querySelector('#name').value; console.log('greeted')">Greet</button>
  <p id="out"></p>
</main>`

function serve() {
  const server = createServer((request, response) => {
    if (request.url === '/cookie') {
      response.writeHead(200, { 'set-cookie': 'session=one; Path=/', 'content-type': 'text/html' })
      response.end('<title>cookie</title>')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)
  })
  return new Promise<{ server: Server; url: string }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({ server, url: `http://127.0.0.1:${String(port)}` })
    })
  })
}

const settings = fromPartial<SettingsServiceShape>({
  get: () => Effect.succeed({ ...DEFAULT_SETTINGS, enableAgentBrowserAccess: true }),
})
const scope = { sessionId: SessionId('host-browser-one'), workingPath: process.cwd() }
const otherScope = { sessionId: SessionId('host-browser-two'), workingPath: process.cwd() }

let site: { server: Server; url: string } | null = null
let close: () => Promise<void> = () => Promise.resolve()
let hostScope: Scope.Closeable | null = null
let service: ReturnType<typeof makeHeadlessBrowserPreviewAutomationService>['service'] | null = null

function run<A>(effect: (browser: NonNullable<typeof service>) => Effect.Effect<A, Error>) {
  if (service === null) throw new Error('the headless browser did not start')
  return Effect.runPromise(effect(service))
}

// A headless shell exists only for these platforms and processors, so elsewhere, such as Windows
// on Arm or FreeBSD, there is no Chromium to launch.
describe.skipIf(!canRunChromium)('the Host headless browser, launched for real', () => {
  beforeAll(async () => {
    site = await serve()
    const stagingPath = path.join(BROWSER_CACHE, 'downloads')
    // The Host's scope: the download it starts outlives the action that started it.
    const opened = await Effect.runPromise(Scope.make())
    hostScope = opened
    const made = await Effect.runPromise(
      Effect.gen(function* () {
        const installer = yield* makePlaywrightBrowserInstaller({
          runtime: {
            executable: () => process.execPath,
            environment: (environment) => environment,
          },
          cliPath: playwrightCoreCliPath(),
          browsersPath: path.join(BROWSER_CACHE, 'browsers'),
          stagingPath,
          environment: hostBrowserInstallerEnvironment(),
        })
        const install = yield* makeHostBrowserInstall({
          installer,
          stagingPath,
          waitMs: DOWNLOAD_TIMEOUT_MS,
        })
        return makeHeadlessBrowserPreviewAutomationService({
          install,
          settings,
          canLaunch: hostBrowserLaunchPrecondition(testHost()),
          launch: (executablePath) =>
            launchHostHeadlessBrowser({ executablePath, host: testHost() }),
        })
      }).pipe(Scope.provide(opened), Effect.provide(NodeServices.layer)),
    )
    service = made.service
    close = () => Effect.runPromise(made.close())
  }, DOWNLOAD_TIMEOUT_MS)

  afterAll(async () => {
    await close()
    if (hostScope) await Effect.runPromise(Scope.close(hostScope, Exit.void))
    const current = site
    if (current) await new Promise((resolve) => current.server.close(resolve))
  })

  it(
    'opens a page nobody sees, types, clicks, waits, evaluates and inspects it',
    async () => {
      const url = site?.url ?? ''
      const opened = await run((browser) => browser.open(scope, { url: `${url}/` }))
      expect(opened).toMatchObject({ available: true, visible: false })

      await run((browser) =>
        browser.type(scope, { locator: 'role=textbox[name="Name"]', text: 'Grace' }),
      )
      // Replaces what the field holds: the action selects it all and deletes it first.
      await run((browser) =>
        browser.type(scope, { locator: 'role=textbox[name="Name"]', text: 'Ada', clear: true }),
      )
      await run((browser) => browser.click(scope, { locator: 'role=button[name="Greet"]' }))
      await run((browser) => browser.waitFor(scope, { text: 'Hello Ada' }))
      const evaluated = await run((browser) =>
        browser.evaluate(scope, { expression: "document.querySelector('#out').textContent" }),
      )
      expect(JSON.stringify(evaluated)).toContain('Hello Ada')
      // #581, through the evaluation the desktop shares: a script that does not parse ran none of it.
      const unparsed = await Effect.runPromise(
        Effect.flip(
          service?.evaluate(scope, {
            expression: "document.querySelector('#out').textContent = 'changed'; (",
          }) ?? Effect.die('no service'),
        ),
      )
      expect(unparsed).toBeInstanceOf(BrowserPreviewActionNotPerformedError)
      expect(unparsed.message).toContain('did not parse, so none of it ran')

      const snapshot = await run((browser) => browser.snapshot(scope, {}))
      expect(snapshot.visibleText).toContain('Hello Ada')
      expect(snapshot.visibleText).not.toContain('changed')
      expect(snapshot.screenshot?.mimeType).toBe('image/png')
      expect(snapshot.consoleEntries.map((entry) => entry.text)).toContain('greeted')
    },
    ACTION_TIMEOUT_MS,
  )

  it(
    'keeps each Session in its own browser context and refuses to record',
    async () => {
      const url = site?.url ?? ''
      await run((browser) => browser.open(scope, { url: `${url}/cookie` }))
      await run((browser) => browser.open(otherScope, { url: `${url}/` }))
      const cookies = await run((browser) =>
        browser.evaluate(otherScope, { expression: 'document.cookie' }),
      )
      expect(JSON.stringify(cookies)).not.toContain('session=one')

      const recording = await Effect.runPromise(
        Effect.flip(service?.startRecording(scope, {}) ?? Effect.die('no service')),
      )
      expect(recording).toBeInstanceOf(BrowserPreviewActionRefusedError)
    },
    ACTION_TIMEOUT_MS,
  )
})
