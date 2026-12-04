import { safeDecodeUnknown, Schema } from '@shared/schema'
import { lenientOptional, lenientRecord, lenientStringRecordSchema } from '@shared/schemas/lenient'
import { isGitHubCommitPin } from '../support/github-commit-pin'
import { code, DEPENDENCIES_FILE, type DependencyLine } from './lines'
/**
 * The manifest pins DEPENDENCIES.md explains (./lines.ts reads its lines), and what is wrong with
 * them. This module is pure: the CLI (scripts/check-dependency-pins.ts) reads the files, runs git
 * and asks the registry.
 */

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
/** References resolve elsewhere: a catalog entry or a sibling workspace package. */
const REFERENCE_SPEC = /^(?:catalog|workspace):/
const PINNED_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const
const MANIFEST_LINE = 1

export interface ManifestPin {
  readonly package: string
  readonly spec: string
  /** The repository-relative manifest path, such as `packages/extension-sdk/package.json`. */
  readonly manifest: string
  /**
   * `dependencies`, `devDependencies`, `optionalDependencies`, `catalog:<name>`, `overrides`, or
   * `overrides:<parent>` for an override scoped to one package's dependencies.
   */
  readonly section: string
}

export type PinViolationKind =
  | 'missing-line'
  | 'stale-line'
  | 'unknown-line'
  | 'not-exact'
  | 'latest-unknown'

export interface PinViolation {
  readonly package: string
  /** The manifest the finding is about, or DEPENDENCIES.md for a line finding. */
  readonly manifest: string
  /** The DEPENDENCIES.md line for a line finding, otherwise 1. */
  readonly line: number
  readonly message: string
  readonly kind: PinViolationKind
}

/** `file:line:1 kind message`, the line format of the repository checks. */
export function formatPinFinding(finding: {
  readonly file: string
  readonly line: number
  readonly kind: string
  readonly message: string
}) {
  return `${finding.file}:${finding.line}:1 ${finding.kind} ${finding.message}`
}

/** The pinned sections of a package manifest; a malformed section or spec pins nothing. */
const pinnedManifestSchema = Schema.Struct({
  dependencies: lenientOptional(lenientStringRecordSchema),
  devDependencies: lenientOptional(lenientStringRecordSchema),
  optionalDependencies: lenientOptional(lenientStringRecordSchema),
  overrides: lenientOptional(
    lenientRecord(Schema.Union([Schema.String, lenientStringRecordSchema])),
  ),
  workspaces: lenientOptional(
    Schema.Struct({
      catalog: lenientOptional(lenientStringRecordSchema),
      catalogs: lenientOptional(lenientRecord(lenientStringRecordSchema)),
    }),
  ),
})

function sectionPins(
  manifest: string,
  section: string,
  specs: Readonly<Record<string, string>> | undefined,
) {
  return Object.entries(specs ?? {}).map(([name, spec]) => ({
    package: name,
    spec,
    manifest,
    section,
  }))
}

/**
 * Root overrides that pin an exact version: for every copy (`overrides`), or for one parent's
 * (`overrides:<parent>`). A range override such as `"js-yaml@^4": "^4.3.2"` is a vulnerability
 * floor that accepts later patches on purpose (docs/dependency-updates.md), so it pins nothing.
 */
function overridePins(
  manifest: string,
  overrides: Readonly<Record<string, string | Readonly<Record<string, string>>>> | undefined,
) {
  const pins = Object.entries(overrides ?? {}).flatMap(([name, value]) =>
    typeof value === 'string'
      ? [{ package: name, spec: value, manifest, section: 'overrides' }]
      : sectionPins(manifest, `overrides:${name}`, value),
  )
  return pins.filter((pin) => EXACT_VERSION.test(pin.spec) && !pin.package.includes('@', 1))
}

/**
 * The dependency, devDependency and optionalDependency specs of one manifest, its overrides, and
 * the catalog entries under `workspaces` (section `catalog:<name>`, `catalog:default` for
 * `workspaces.catalog`). Peer dependencies state what a published package accepts, so they are
 * not pins.
 */
export function manifestPins(manifestPath: string, manifestText: string) {
  const decoded = safeDecodeUnknown(pinnedManifestSchema, JSON.parse(manifestText))
  if (!decoded.success) {
    const pin: readonly ManifestPin[] = []
    return pin
  }
  const manifest = decoded.data
  const pins = [
    ...PINNED_SECTIONS.flatMap((section) => sectionPins(manifestPath, section, manifest[section])),
    ...overridePins(manifestPath, manifest.overrides),
  ]
  const { workspaces } = manifest
  if (workspaces === undefined) {
    const pin: readonly ManifestPin[] = pins
    return pin
  }
  pins.push(...sectionPins(manifestPath, 'catalog:default', workspaces.catalog))
  for (const [name, catalog] of Object.entries(workspaces.catalogs ?? {})) {
    pins.push(...sectionPins(manifestPath, `catalog:${name}`, catalog))
  }
  const pin: readonly ManifestPin[] = pins
  return pin
}

function pinKey(pin: ManifestPin) {
  return `${pin.manifest}\u0000${pin.section}\u0000${pin.package}`
}

/** Pins added or given a new spec in `after`; `workspace:` and `catalog:` references are skipped. */
export function changedPins(before: readonly ManifestPin[], after: readonly ManifestPin[]) {
  const previous = new Map(before.map((pin) => [pinKey(pin), pin.spec]))
  const result: readonly ManifestPin[] = after.filter(
    (pin) => !REFERENCE_SPEC.test(pin.spec) && previous.get(pinKey(pin)) !== pin.spec,
  )
  return result
}

function lineViolations(lines: readonly DependencyLine[], all: readonly ManifestPin[]) {
  const specs = new Map<string, Set<string>>()
  for (const pin of all) {
    if (REFERENCE_SPEC.test(pin.spec)) continue
    specs.set(pin.package, (specs.get(pin.package) ?? new Set()).add(pin.spec))
  }
  return lines.flatMap<PinViolation>((entry) => {
    const pinned = specs.get(entry.package)
    const base = { package: entry.package, manifest: DEPENDENCIES_FILE, line: entry.line }
    if (!pinned) {
      return [
        {
          ...base,
          kind: 'unknown-line',
          message: `no manifest pins ${code(entry.package)}; remove its line`,
        },
      ]
    }
    if (pinned.has(entry.pin)) return []
    const current = [...pinned].map(code).join(', ')
    return [
      {
        ...base,
        kind: 'stale-line',
        message: `the line pins ${code(`${entry.package}@${entry.pin}`)} but the manifests pin ${current}; update or remove the line`,
      },
    ]
  })
}

function hasLine(pin: ManifestPin, lines: readonly DependencyLine[]) {
  return lines.some((entry) => entry.package === pin.package && entry.pin === pin.spec)
}

/**
 * A GitHub commit pin has no npm release to compare with, so every one, changed or not, needs its
 * line, written with its whole spec: `name@github:<owner>/<repo>#<sha>`.
 */
function gitHubPinViolations(all: readonly ManifestPin[], lines: readonly DependencyLine[]) {
  return all.flatMap<PinViolation>((pin) =>
    isGitHubCommitPin(pin.spec) && !hasLine(pin, lines)
      ? [
          {
            package: pin.package,
            manifest: pin.manifest,
            line: MANIFEST_LINE,
            kind: 'missing-line',
            message: `${code(pin.package)} ${code(pin.spec)} in ${pin.section} is a GitHub commit pin; add a ${DEPENDENCIES_FILE} line for ${code(`${pin.package}@${pin.spec}`)} (docs/dependency-updates.md)`,
          },
        ]
      : [],
  )
}

async function changedPinViolation(
  pin: ManifestPin,
  lines: readonly DependencyLine[],
  latest: (name: string) => Promise<string | undefined>,
) {
  const base = { package: pin.package, manifest: pin.manifest, line: MANIFEST_LINE }
  const where = `${code(pin.package)} ${code(pin.spec)} in ${pin.section}`
  if (!EXACT_VERSION.test(pin.spec)) {
    const violation: PinViolation | undefined = {
      ...base,
      kind: 'not-exact',
      message: `${where} is a range; pin an exact version (docs/dependency-updates.md)`,
    }
    return violation
  }
  if (hasLine(pin, lines)) return undefined
  const newest = await latest(pin.package)
  if (newest === pin.spec) return undefined
  if (newest === undefined) {
    const violation: PinViolation | undefined = {
      ...base,
      kind: 'latest-unknown',
      message: `${where} has no ${DEPENDENCIES_FILE} line and the registry's latest version could not be read; add a line or rerun online`,
    }
    return violation
  }
  const violation: PinViolation | undefined = {
    ...base,
    kind: 'missing-line',
    message: `${where} is not the latest release (${code(newest)}); add a ${DEPENDENCIES_FILE} line for ${code(`${pin.package}@${pin.spec}`)}`,
  }
  return violation
}

/**
 * Changed pins that are ranges, changed pins behind `latest` without a line, GitHub commit pins
 * without a line, lines whose version no manifest pins any more, and lines for packages no
 * manifest pins. `latest` is asked only about changed exact pins without a line, so line findings
 * need no network.
 */
export async function pinViolations(input: {
  readonly changed: readonly ManifestPin[]
  readonly all: readonly ManifestPin[]
  readonly lines: readonly DependencyLine[]
  readonly latest: (name: string) => Promise<string | undefined>
}) {
  const changed = await Promise.all(
    input.changed
      .filter((pin) => !REFERENCE_SPEC.test(pin.spec) && !isGitHubCommitPin(pin.spec))
      .map((pin) => changedPinViolation(pin, input.lines, input.latest)),
  )
  const result: readonly PinViolation[] = [
    ...lineViolations(input.lines, input.all),
    ...gitHubPinViolations(input.all, input.lines),
    ...changed.filter((violation) => violation !== undefined),
  ]
  return result
}
