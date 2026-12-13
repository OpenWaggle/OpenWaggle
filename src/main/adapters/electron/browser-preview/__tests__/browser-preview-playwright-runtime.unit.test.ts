import { describe, expect, it, vi } from 'vitest'
import { installBrowserPreviewPlaywrightInjectedScript } from '../browser-preview-playwright-page-functions'
import {
  ensureBrowserPreviewPlaywrightRuntime,
  extractPlaywrightInjectedSource,
  playwrightInjectedScriptDeclaration,
  playwrightInjectedSource,
} from '../browser-preview-playwright-runtime'
import type { CdpCommandParams } from '../browser-preview-cdp-input-params'
import {
  answerBrowserPreviewPageFunctionCommand,
  FAKE_PAGE_SCRIPT_RESULT_OBJECT_ID,
} from './browser-preview-page-function-test-harness'

const SECTION = '// packages/playwright-core/src/generated/injectedScriptSource.ts'
const TERMINATOR = ';\n  }\n});'

describe('browser preview Playwright injected runtime', () => {
  it('reads the injected-runtime string literal as data', () => {
    const bundle = `${SECTION}\nsource4 = 'line\\none \\'quoted\\''${TERMINATOR} suffix`

    expect(extractPlaywrightInjectedSource(bundle, 4)).toBe("line\none 'quoted'")
  })

  it.each([
    ['a bundle without the expected section', 'const source = "wrong";'],
    // Evaluating the old literal would have run this call; reading it as data refuses it.
    ['code next to the literal', `${SECTION}\nsource4 = "a" + process.exit(1)${TERMINATOR}`],
    ['an unterminated literal', `${SECTION}\nsource4 = "abc\\"${TERMINATOR}`],
  ])('refuses %s', (_name, bundle) => {
    expect(() => extractPlaywrightInjectedSource(bundle, 1)).toThrow()
  })

  it("reads the installed Playwright's InjectedScript page script", async () => {
    const source = await playwrightInjectedSource()

    expect(source.length).toBeGreaterThan(100_000)
    expect(source).toContain('InjectedScript')
  })

  it('sends the page script unmodified and the options as call arguments', async () => {
    const source = await playwrightInjectedSource()
    const commands: { readonly method: string; readonly params: CdpCommandParams | undefined }[] =
      []
    const send = vi.fn(async (method: string, params?: CdpCommandParams) => {
      commands.push({ method, params })
      return answerBrowserPreviewPageFunctionCommand(method, params, (pageFunction) =>
        pageFunction === installBrowserPreviewPlaywrightInjectedScript ? true : false,
      )
    })

    await ensureBrowserPreviewPlaywrightRuntime(send, (pending) => pending)

    const calls = commands.filter(({ method }) => method === 'Runtime.callFunctionOn')
    expect(calls).toHaveLength(3)
    expect(calls[1]?.params).toMatchObject({
      functionDeclaration: playwrightInjectedScriptDeclaration(source),
      arguments: [],
      returnByValue: false,
    })
    expect(playwrightInjectedScriptDeclaration(source)).toContain(source)
    expect(calls[2]?.params).toMatchObject({
      functionDeclaration: installBrowserPreviewPlaywrightInjectedScript.toString(),
      arguments: [
        { objectId: FAKE_PAGE_SCRIPT_RESULT_OBJECT_ID },
        { value: expect.objectContaining({ browserName: 'chromium', isUtilityWorld: false }) },
      ],
    })
  })

  it('fails the install when the page will not take the runtime on its global', () => {
    class InjectedScript {
      parseSelector() {}
      querySelector() {}
      elementState() {}
    }
    Object.defineProperty(globalThis, '__openWagglePlaywrightInjected', {
      value: undefined,
      writable: false,
      configurable: true,
    })
    try {
      expect(() =>
        installBrowserPreviewPlaywrightInjectedScript({ InjectedScript: () => InjectedScript }, {}),
      ).toThrow('The page refused the Playwright runtime')
    } finally {
      Reflect.deleteProperty(globalThis, '__openWagglePlaywrightInjected')
    }
  })
})
