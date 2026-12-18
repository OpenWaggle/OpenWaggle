import { Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { browserPreviewCdpEvaluationValue } from '../../browser-preview/browser-preview-automation-cdp-result'
import type { CdpCommandParams } from './browser-preview-cdp-input-params'
import {
  browserPreviewPlaywrightInstalledInPage,
  installBrowserPreviewPlaywrightInjectedScript,
} from './browser-preview-playwright-page-functions'
import {
  type BrowserPreviewPageDocument,
  callBrowserPreviewPageFunction,
  callBrowserPreviewPageFunctionOn,
  decodeBrowserPreviewCdpResponse,
  withBrowserPreviewDocument,
} from './browser-preview-page-function-call'
import { decodeJavaScriptStringLiteral } from './javascript-string-literal'
import { resolvePackage } from '../../platform/package-resolution'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'

const PLAYWRIGHT_CORE_PACKAGE = 'playwright-core/package.json'
const PLAYWRIGHT_PACKAGE = 'playwright/package.json'
const CORE_BUNDLE_PATH = 'lib/coreBundle.js'
const INJECTED_SOURCE_SECTION = '// packages/playwright-core/src/generated/injectedScriptSource.ts'
const SOURCE_ASSIGNMENT = /source\d+ = /
const SOURCE_TERMINATOR = ';\n  }\n});'
const MINIMUM_SOURCE_LENGTH = 100_000

/** The InjectedScript options automation uses, passed to the page as data. */
const INJECTED_SCRIPT_OPTIONS = {
  isUnderTest: false,
  sdkLanguage: 'javascript',
  testIdAttributeName: 'data-testid',
  stableRafCount: 1,
  browserName: 'chromium',
  shouldPrependErrorPrefix: false,
  isUtilityWorld: false,
  customEngines: [],
}

const remoteObjectResponseSchema = Schema.Struct({
  result: Schema.Struct({ objectId: Schema.String }),
})

type CdpSend = (method: string, params?: CdpCommandParams) => Promise<unknown>

let injectedSource: Promise<string> | null = null

function resolvePlaywrightCorePackage() {
  try {
    return resolvePackage(PLAYWRIGHT_CORE_PACKAGE, import.meta.url)
  } catch (directError) {
    try {
      const playwrightPackage = resolvePackage(PLAYWRIGHT_PACKAGE, import.meta.url)
      const path = platformPath()
      return path.join(path.dirname(path.dirname(playwrightPackage)), PLAYWRIGHT_CORE_PACKAGE)
    } catch {
      throw new Error('The packaged Playwright core runtime could not be resolved.', {
        cause: directError,
      })
    }
  }
}

/**
 * Playwright ships its in-page InjectedScript only as the text of one JavaScript string literal in
 * `lib/coreBundle.js`. This reads that literal's value without evaluating anything: the literal is
 * decoded as data, and anything but exactly one string literal is refused.
 */
export function extractPlaywrightInjectedSource(
  coreBundle: string,
  minimumLength = MINIMUM_SOURCE_LENGTH,
) {
  const sectionIndex = coreBundle.indexOf(INJECTED_SOURCE_SECTION)
  if (sectionIndex < 0) throw new Error('Playwright injected-runtime section was not found.')
  const sourceSection = coreBundle.slice(sectionIndex)
  const assignment = SOURCE_ASSIGNMENT.exec(sourceSection)
  if (assignment?.index === undefined) {
    throw new Error('Playwright injected-runtime assignment was not found.')
  }
  const literalStart = sectionIndex + assignment.index + assignment[0].length
  const literalEnd = coreBundle.indexOf(SOURCE_TERMINATOR, literalStart)
  if (literalEnd < 0) throw new Error('Playwright injected-runtime terminator was not found.')
  const source = decodeJavaScriptStringLiteral(coreBundle.slice(literalStart, literalEnd))
  if (source === null || source.length < minimumLength) {
    throw new Error('Playwright injected runtime was malformed or unexpectedly small.')
  }
  return source
}

async function readPlaywrightInjectedSource() {
  const packageJsonPath = resolvePlaywrightCorePackage()
  const coreBundle = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      return yield* fs.readFileString(
        path.join(path.dirname(packageJsonPath), CORE_BUNDLE_PATH),
        'utf8',
      )
    }),
  )
  return extractPlaywrightInjectedSource(coreBundle)
}

/** The installed Playwright's InjectedScript page script, read once from its package. */
export function playwrightInjectedSource() {
  injectedSource ??= readPlaywrightInjectedSource().catch((error: unknown) => {
    injectedSource = null
    throw error
  })
  return injectedSource
}

/**
 * Playwright's InjectedScript source, read from the installed package and sent unmodified, wrapped
 * the way Playwright installs it, in a function that gives it a CommonJS `module` and returns its
 * exports. No OpenWaggle value is written into it; the options reach the page as call arguments.
 */
export function playwrightInjectedScriptDeclaration(source: string) {
  return `function () {\nconst module = { exports: {} };\n${source}\nreturn module.exports;\n}`
}

/**
 * The one place a dependency's own page script reaches the page: Playwright's InjectedScript runs
 * on `document` through `Runtime.callFunctionOn`, and the page keeps the exports it returns, the
 * object id this answers.
 */
async function runPlaywrightInjectedScript(
  send: CdpSend,
  document: BrowserPreviewPageDocument,
  source: string,
) {
  const response = await send('Runtime.callFunctionOn', {
    objectId: document.objectId,
    objectGroup: document.objectGroup,
    functionDeclaration: playwrightInjectedScriptDeclaration(source),
    arguments: [],
    awaitPromise: true,
    returnByValue: false,
    userGesture: true,
  })
  browserPreviewCdpEvaluationValue(response)
  const { result } = decodeBrowserPreviewCdpResponse(
    remoteObjectResponseSchema,
    response,
    'Runtime.callFunctionOn',
  )
  return result.objectId
}

/** Installs Playwright's InjectedScript in the page's main world unless it is already there. */
export async function ensureBrowserPreviewPlaywrightRuntime(
  send: CdpSend,
  race: <A>(pending: Promise<A>) => Promise<A>,
) {
  if (
    (await callBrowserPreviewPageFunction(send, browserPreviewPlaywrightInstalledInPage)) === true
  ) {
    return
  }
  const source = await race(playwrightInjectedSource())
  await withBrowserPreviewDocument(send, async (document) =>
    callBrowserPreviewPageFunctionOn(
      send,
      document,
      installBrowserPreviewPlaywrightInjectedScript,
      [
        { objectId: await runPlaywrightInjectedScript(send, document, source) },
        { value: INJECTED_SCRIPT_OPTIONS },
      ],
    ),
  )
}
