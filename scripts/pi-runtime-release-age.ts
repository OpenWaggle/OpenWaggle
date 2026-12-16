import { BUNFIG, parseMinimumReleaseAgeExcludes } from './support/bun-workspace'

/**
 * Pi packages are always exempt from Bun's seven-day minimum release age, so OpenWaggle can take a
 * Pi release as soon as a person who upgrades Pi on their own machine would, with the same models
 * and behaviour (maintainer policy, docs/dependency-updates.md). `minimumReleaseAgeExcludes`
 * therefore names every Pi package by its bare name, which Bun reads as every version of it.
 * Packages outside Pi keep exact `name@version` exceptions.
 */
const PI_SCOPE = '@earendil-works/'
const PI_PACKAGE = /^@earendil-works\/pi-[a-z0-9-]+$/

/**
 * The marker that dated the temporary Pi exclusions before Pi packages became always exempt; a
 * leftover one would claim an expiry that no longer exists.
 */
const RETIRED_EXPIRY_MARKER = 'pi-runtime-release-age-exclusions-expire'

/**
 * The Pi exemptions `minimumReleaseAgeExcludes` must hold: every package of the `pi-runtime`
 * catalog and every other Pi package the lockfile resolves (`@earendil-works/pi-schema`), each by
 * its bare name, and nothing else from Pi's scope.
 */
export function releaseAgeExemptionProblems(
  bunfig: string,
  /** `@earendil-works/pi-*` names of the catalog and the lockfile. */
  required: ReadonlySet<string>,
) {
  let items: readonly string[]
  try {
    items = parseMinimumReleaseAgeExcludes(bunfig)
  } catch (error) {
    return [`${BUNFIG} is unreadable: ${error instanceof Error ? error.message : String(error)}`]
  }
  const piItems = items.filter((item) => item.startsWith(PI_SCOPE))
  const notBareNames = piItems.filter((item) => !PI_PACKAGE.test(item))
  const exempt = new Set(piItems.filter((item) => PI_PACKAGE.test(item)))
  const missing = [...required].filter((name) => !exempt.has(name)).sort()
  const unneeded = [...exempt].filter((name) => !required.has(name)).sort()
  const problems: string[] = []
  if (notBareNames.length > 0) {
    problems.push(
      `minimumReleaseAgeExcludes names each Pi package by its bare name, with no version, range or wildcard, since every release of it is exempt: ${notBareNames.join(', ')}.`,
    )
  }
  if (missing.length > 0) {
    problems.push(
      `minimumReleaseAgeExcludes must exempt every Pi package the pi-runtime catalog pins or the lockfile resolves; add ${missing.map((name) => `"${name}"`).join(', ')}.`,
    )
  }
  if (unneeded.length > 0) {
    problems.push(
      `minimumReleaseAgeExcludes exempts Pi packages neither the pi-runtime catalog nor the lockfile has; remove ${unneeded.join(', ')}.`,
    )
  }
  if (bunfig.includes(`# ${RETIRED_EXPIRY_MARKER}`)) {
    problems.push(
      `Remove the ${RETIRED_EXPIRY_MARKER} line: Pi packages are always exempt, so their exclusions no longer expire.`,
    )
  }
  return problems
}
