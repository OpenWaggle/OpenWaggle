import { match, P } from '@diegogbrisa/ts-match'
import { decodeUnknownOrThrow, parseJsonUnknown, Schema } from '@shared/schema'
import micromatch from 'micromatch'
import { parseDocument } from 'yaml'
import { readTaskSource } from './task-source-files'

const stringList = Schema.Array(Schema.String)
const manifestSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  packageManager: Schema.optionalKey(Schema.String),
  scripts: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  workspaces: Schema.optionalKey(
    Schema.Union([stringList, Schema.Struct({ packages: stringList })]),
  ),
})
const workspaceSchema = Schema.Struct({
  packages: Schema.optionalKey(stringList),
})
const WORKSPACE_MATCH_OPTIONS = { dot: false, matchBase: false, posix: true, strictSlashes: false }

export function matchesWorkspaceDirectory(directory: string, pattern: string) {
  return (
    micromatch.isMatch(directory, pattern, WORKSPACE_MATCH_OPTIONS) ||
    micromatch.isMatch(`${directory}/`, pattern, WORKSPACE_MATCH_OPTIONS)
  )
}

export async function packageManifest(workspace: string, source: string) {
  const raw = await readTaskSource(workspace, source)
  return raw === null ? null : decodeUnknownOrThrow(manifestSchema, parseJsonUnknown(raw))
}

export type PackageManifest = NonNullable<Awaited<ReturnType<typeof packageManifest>>>

function safeWorkspacePattern(pattern: string) {
  const positive = pattern.startsWith('!') ? pattern.slice(1) : pattern
  if (
    !positive ||
    positive.startsWith('/') ||
    positive.includes('\\') ||
    positive.includes(':') ||
    positive.split('/').includes('..')
  ) {
    throw new Error(`Workspace pattern must stay inside the project: ${pattern}`)
  }
  return pattern
}

/**
 * The root's declared workspace patterns, whether a pnpm-workspace.yaml adds to them, and the ones
 * it adds, so a refusal names the file an exclusion came from.
 */
export async function workspaceDeclaration(workspace: string, manifest: PackageManifest) {
  const patterns = [
    ...match(manifest.workspaces)
      .with(P.array(P.string), (workspaces) => workspaces)
      .with({ packages: P.select() }, (packages) => packages)
      .otherwise(() => []),
  ]
  const pnpmSource = await readTaskSource(workspace, 'pnpm-workspace.yaml')
  const pnpmPatterns: string[] = []
  if (pnpmSource !== null) {
    const yaml = parseDocument(pnpmSource)
    if (yaml.errors.length) throw new Error(yaml.errors.map((error) => error.message).join('; '))
    const value: unknown = yaml.toJS({ maxAliasCount: 0 })
    pnpmPatterns.push(...(decodeUnknownOrThrow(workspaceSchema, value).packages ?? []))
  }
  return {
    patterns: [...patterns, ...pnpmPatterns].map(safeWorkspacePattern),
    pnpmFile: pnpmSource !== null,
    pnpmPatterns: new Set(pnpmPatterns),
  }
}
