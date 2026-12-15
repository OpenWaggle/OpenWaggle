/**
 * The modules the main bundle holds that the emitted Pi provider APIs module imports, by the name
 * the file asks for (a package as pi-ai names it, or `piProviderApisPeerFile` of one of pi-ai's own
 * modules). Each is read when the file first imports it, so handing them over evaluates nothing.
 */
export type PiProviderApisPeers = Readonly<Record<string, () => unknown>>

/** What the emitted Pi provider APIs module exports (pi-provider-apis-module-entry.ts). */
export interface PiProviderApisModule {
  /** The exports of one API module, by its path inside pi-ai's dist (`api/openai-completions.js`). */
  readonly loadPiProviderApi: (api: string, peers: PiProviderApisPeers) => object
}
