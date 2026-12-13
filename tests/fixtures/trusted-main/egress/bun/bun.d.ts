// The one export of Bun's `bun` module that bun-named-import-connect.mts imports by name. The
// repository has no Bun types; only this project, the Bun egress fixtures, sees the declaration.
declare module 'bun' {
  export function connect(options: object): Promise<unknown>
}
