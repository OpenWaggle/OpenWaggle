/**
 * highlight.js's core as `highlight.js/lib/index.js` sees it inside the emitted languages module
 * (highlight-languages-module-file.ts). The module is built from the package's own `lib/index.js`,
 * whose `require('./core')` resolves here in that build (`standIns`,
 * scripts/vite/highlight-languages-lazy-module.ts), so the file carries no core of its own: every
 * language the package lists is recorded under its name, in the package's order, and the file's
 * export registers them all on the core the main bundle hands it, the one Pi registered its eager
 * languages on and highlights with.
 */
import type {
  HighlightLanguageRegistry,
  HighlightLanguagesModule,
} from './highlight-languages-module-contract'

const languages: (readonly [name: string, language: unknown])[] = []

/** What `lib/index.js` calls once for each language it lists. */
export const registerLanguage: HighlightLanguageRegistry['registerLanguage'] = (name, language) => {
  languages.push([name, language])
}

export const registerHighlightLanguages: HighlightLanguagesModule['registerHighlightLanguages'] = (
  core,
) => {
  for (const [name, language] of languages) core.registerLanguage(name, language)
}
