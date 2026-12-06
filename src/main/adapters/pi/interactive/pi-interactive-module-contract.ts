/**
 * The modules the main bundle holds that the emitted Pi interactive module imports, by the name the
 * file asks for (a package as Pi names it, or `piInteractivePeerFile` of one of Pi's own modules).
 * Each is read when the file first imports it, so handing them over evaluates nothing.
 */
export type PiInteractivePeers = Readonly<Record<string, () => unknown>>

/** What the emitted Pi interactive module exports (pi-interactive-module-entry.ts). */
export interface PiInteractiveModule {
  /** The exports Pi's index re-exports from its terminal UI's modules, by name. */
  readonly loadPiInteractive: (peers: PiInteractivePeers) => object
}
