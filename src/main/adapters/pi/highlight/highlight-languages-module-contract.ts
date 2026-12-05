/**
 * The part of highlight.js's core that `highlight.js/lib/index.js` uses: it registers each language
 * definition under its name. highlight.js is Pi's dependency, not the app's, so its own types are
 * not the app's to import.
 */
export interface HighlightLanguageRegistry {
  readonly registerLanguage: (name: string, language: unknown) => void
}

/**
 * What the emitted highlight.js languages module exports (highlight-language-list.ts): a function
 * that registers every language of the package's `lib/index.js`, in its order, on the core it is
 * given.
 */
export interface HighlightLanguagesModule {
  readonly registerHighlightLanguages: (core: HighlightLanguageRegistry) => void
}
