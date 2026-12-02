// The one export of Bun's `bun` module that egress-bun.mts imports by name. The repository has no
// Bun types, and the module exists only when Bun runs it.
declare module 'bun' {
  export function connect(options: object): Promise<unknown>
}
