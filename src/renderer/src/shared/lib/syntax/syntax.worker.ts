/// <reference lib="webworker" />

import { WORKSPACE_EDITOR_PERFORMANCE } from '@shared/constants/workspace-editor-performance'
import type {
  SyntaxGrammarEngine,
  SyntaxLanguageResource,
  SyntaxThemeRegistration,
} from '@shared/types/syntax-resources'
// Shiki's primitive and its `codeToTokens`, not a full highlighter: that also carries `codeToHtml`
// and its HAST serializer, which this worker never calls (about 30 KB of the worker).
import { codeToTokens, createShikiPrimitiveAsync, type ShikiPrimitive } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { createOnigurumaEngine } from 'shiki/engine/oniguruma'
import { type BundledLanguage, bundledLanguages, bundledLanguagesInfo } from 'shiki/langs'
import { type BundledTheme, bundledThemes } from 'shiki/themes'
import type {
  SyntaxHighlightResult,
  SyntaxWorkerHighlightMessage,
  SyntaxWorkerResponse,
} from './protocol'
import { isSyntaxWorkerRequest } from './protocol'
import { SyntaxSourceTokenization } from './syntax-source-tokenization'
import { importedLanguageRegistration, loadImportedTheme } from './syntax-worker-registrations'
import { syntaxTokens } from './syntax-worker-tokens'

let javascriptHighlighterPromise: Promise<ShikiPrimitive> | undefined
let onigurumaHighlighterPromise: Promise<ShikiPrimitive> | undefined
const importedThemes = new Map<string, SyntaxThemeRegistration>()
const importedLanguages = new Map<string, SyntaxLanguageResource>()
let resourceRegistrationPromise = Promise.resolve()

interface WorkerTokenCacheEntry {
  readonly estimatedBytes: number
  readonly language: string
  readonly theme: string
  readonly tokenization: SyntaxSourceTokenization
  readonly elapsedMs: number
}

const tokenCache = new Map<string, WorkerTokenCacheEntry>()
let tokenCacheSourceBytes = 0
const VALIDATION_SAMPLE_REPEAT_COUNT = 32

function cachedTokens(sourceKey: string) {
  const cached = tokenCache.get(sourceKey)
  if (!cached) return null
  tokenCache.delete(sourceKey)
  tokenCache.set(sourceKey, cached)
  return cached
}

function cacheTokens(sourceKey: string, entry: WorkerTokenCacheEntry) {
  const existing = tokenCache.get(sourceKey)
  if (existing) {
    tokenCacheSourceBytes -= existing.estimatedBytes
    tokenCache.delete(sourceKey)
  }
  tokenCache.set(sourceKey, entry)
  tokenCacheSourceBytes += entry.estimatedBytes
  while (
    tokenCache.size > WORKSPACE_EDITOR_PERFORMANCE.SYNTAX_WORKER_TOKEN_CACHE_MAX_ENTRIES ||
    tokenCacheSourceBytes >
      WORKSPACE_EDITOR_PERFORMANCE.SYNTAX_WORKER_TOKEN_CACHE_MAX_ESTIMATED_BYTES
  ) {
    const oldest = tokenCache.entries().next()
    if (oldest.done) break
    tokenCache.delete(oldest.value[0])
    tokenCacheSourceBytes -= oldest.value[1].estimatedBytes
  }
}

function clearTokenCache() {
  tokenCache.clear()
  tokenCacheSourceBytes = 0
}

function highlighter(engine: SyntaxGrammarEngine) {
  if (engine === 'javascript') {
    javascriptHighlighterPromise ??= createShikiPrimitiveAsync({
      langs: [],
      themes: [],
      engine: createJavaScriptRegexEngine(),
    })
    return javascriptHighlighterPromise
  }
  onigurumaHighlighterPromise ??= createOnigurumaEngine(import('shiki/wasm')).then((regexEngine) =>
    createShikiPrimitiveAsync({ langs: [], themes: [], engine: regexEngine }),
  )
  return onigurumaHighlighterPromise
}

function isBundledLanguage(value: string): value is BundledLanguage {
  return Object.hasOwn(bundledLanguages, value)
}

function resolveBundledLanguage(value: string) {
  const normalized = value.toLowerCase()
  const resolved = bundledLanguagesInfo.find(
    (language) =>
      language.id === normalized || language.aliases?.some((alias) => alias === normalized),
  )?.id
  return resolved && isBundledLanguage(resolved) ? resolved : null
}

function isBundledTheme(value: string): value is BundledTheme {
  return Object.hasOwn(bundledThemes, value)
}

async function ensureBundledLanguage(instance: ShikiPrimitive, language: BundledLanguage) {
  if (instance.getLoadedLanguages().includes(language)) return
  await instance.loadLanguage(await bundledLanguages[language]())
}

async function ensureImportedLanguage(instance: ShikiPrimitive, resource: SyntaxLanguageResource) {
  if (instance.getLoadedLanguages().includes(resource.languageId)) return
  await instance.loadLanguage(importedLanguageRegistration(resource))
}

async function ensureBundledTheme(instance: ShikiPrimitive, theme: BundledTheme) {
  if (instance.getLoadedThemes().includes(theme)) return
  await instance.loadTheme(await bundledThemes[theme]())
}

async function ensureTheme(instance: ShikiPrimitive, theme: string) {
  await resourceRegistrationPromise
  if (isBundledTheme(theme)) {
    await ensureBundledTheme(instance, theme)
    return
  }
  const imported = importedThemes.get(theme)
  if (!imported) throw new Error(`Unknown syntax theme: ${theme}`)
  await loadImportedTheme(instance, imported)
}

async function resolveHighlighter(language: string, theme: string) {
  await resourceRegistrationPromise
  const imported = importedLanguages.get(language.toLowerCase())
  const bundled = imported ? null : resolveBundledLanguage(language)
  const resolvedLanguage = imported?.languageId ?? bundled
  if (!resolvedLanguage) throw new Error(`Unknown syntax language: ${language}`)
  const instance = await highlighter(imported?.engine ?? 'javascript')
  const languageLoad = imported
    ? ensureImportedLanguage(instance, imported)
    : bundled
      ? ensureBundledLanguage(instance, bundled)
      : Promise.reject(new Error(`Unknown syntax language: ${language}`))
  await Promise.all([languageLoad, ensureTheme(instance, theme)])
  return { instance, resolvedLanguage }
}

async function highlight(message: SyntaxWorkerHighlightMessage) {
  const cached = cachedTokens(message.sourceKey)
  let tokenization = cached?.tokenization
  if (!tokenization) {
    if (message.source === undefined) return null
    tokenization = new SyntaxSourceTokenization(message.source)
  }
  const startedAt = performance.now()
  const { instance, resolvedLanguage } = await resolveHighlighter(message.language, message.theme)
  tokenization.highlightThrough(instance, resolvedLanguage, message.theme, message.lineRange?.end)
  const highlighted: WorkerTokenCacheEntry = {
    language: message.language,
    theme: message.theme,
    tokenization,
    estimatedBytes: tokenization.estimatedBytes,
    elapsedMs: (cached?.elapsedMs ?? 0) + performance.now() - startedAt,
  }
  cacheTokens(message.sourceKey, highlighted)
  const start = Math.max(0, Math.min(message.lineRange?.start ?? 0, tokenization.tokens.length))
  const end = Math.max(
    start,
    Math.min(message.lineRange?.end ?? tokenization.tokens.length, tokenization.tokens.length),
  )

  return {
    status: 'highlighted',
    language: highlighted.language,
    theme: highlighted.theme,
    ...(tokenization.foreground ? { foreground: tokenization.foreground } : {}),
    ...(tokenization.background ? { background: tokenization.background } : {}),
    lines: syntaxTokens(tokenization.tokens.slice(start, end)),
    ...(start > 0 ? { lineOffset: start } : {}),
    elapsedMs: highlighted.elapsedMs,
  } satisfies SyntaxHighlightResult
}

async function validateLanguage(resource: SyntaxLanguageResource) {
  const instance = await highlighter(resource.engine)
  await Promise.all([
    ensureImportedLanguage(instance, resource),
    ensureBundledTheme(instance, 'dark-plus'),
  ])
  codeToTokens(
    instance,
    'const value = "openwaggle"\n# comment\n'.repeat(VALIDATION_SAMPLE_REPEAT_COUNT),
    {
      lang: resource.languageId,
      theme: 'dark-plus',
    },
  )
  return resource.languageId
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (!isSyntaxWorkerRequest(event.data)) return
  const request = event.data
  if (request.type === 'register-themes') {
    resourceRegistrationPromise = resourceRegistrationPromise.then(async () => {
      importedThemes.clear()
      clearTokenCache()
      for (const theme of request.themes) {
        importedThemes.set(theme.name, theme)
      }
      const javascript = javascriptHighlighterPromise
      const oniguruma = onigurumaHighlighterPromise
      javascriptHighlighterPromise = undefined
      onigurumaHighlighterPromise = undefined
      if (javascript) (await javascript).dispose()
      if (oniguruma) (await oniguruma).dispose()
    })
    return
  }
  if (request.type === 'register-languages') {
    resourceRegistrationPromise = resourceRegistrationPromise.then(async () => {
      importedLanguages.clear()
      clearTokenCache()
      for (const language of request.languages) {
        for (const identity of [language.languageId, ...language.registration.aliases]) {
          importedLanguages.set(identity.toLowerCase(), language)
        }
      }
      const javascript = javascriptHighlighterPromise
      const oniguruma = onigurumaHighlighterPromise
      javascriptHighlighterPromise = undefined
      onigurumaHighlighterPromise = undefined
      if (javascript) (await javascript).dispose()
      if (oniguruma) (await oniguruma).dispose()
    })
    return
  }
  if (request.type === 'validate-language') {
    void validateLanguage(request.language).then(
      (languageId) => {
        const response: SyntaxWorkerResponse = {
          type: 'language-validated',
          requestId: request.requestId,
          languageId,
        }
        self.postMessage(response)
      },
      (error: unknown) => {
        const response: SyntaxWorkerResponse = {
          type: 'failed',
          requestId: request.requestId,
          message: errorMessage(error),
        }
        self.postMessage(response)
      },
    )
    return
  }
  void highlight(request).then(
    (result) => {
      if (result === null) {
        const response: SyntaxWorkerResponse = {
          type: 'source-required',
          requestId: request.requestId,
        }
        self.postMessage(response)
        return
      }
      const response: SyntaxWorkerResponse = {
        type: 'highlighted',
        requestId: request.requestId,
        result,
        retainedSourceKeys: [...tokenCache.keys()],
      }
      self.postMessage(response)
    },
    (error: unknown) => {
      const response: SyntaxWorkerResponse = {
        type: 'failed',
        requestId: request.requestId,
        message: errorMessage(error),
      }
      self.postMessage(response)
    },
  )
})
