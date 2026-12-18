import { describe, expect, it } from 'vitest'
import { collectPiRuntimeAlignmentProblems } from '../check-pi-runtime-alignment'
import { alignedInput, version } from './pi-runtime-alignment.test-support'

/*
 * Pi packages are always exempt from the seven-day minimum release age (docs/dependency-updates.md):
 * minimumReleaseAgeExcludes names each one by its bare name, which Bun reads as every version.
 */
describe('Pi release-age exemptions', () => {
  it.each([
    `"@earendil-works/pi-ai@${version}"`,
    `"@earendil-works/pi-ai@${version} || 1.2.1"`,
    "'@earendil-works/pi-ai@^1.2.0'",
    '"@earendil-works/*"',
    '"@earendil-works/pi-*"',
  ])('rejects %s, which is not the bare name of one Pi package', (entry) => {
    const input = alignedInput()
    const bunfig = input.bunfig.replace(
      'minimumReleaseAgeExcludes = [\n',
      `minimumReleaseAgeExcludes = [\n  ${entry}, # a comment\n`,
    )

    expect(collectPiRuntimeAlignmentProblems({ ...input, bunfig })).toEqual([
      expect.stringContaining('by its bare name, with no version, range or wildcard'),
    ])
  })

  it('reports the expiry marker the temporary Pi exclusions used to carry', () => {
    const input = alignedInput()
    const bunfig = input.bunfig.replace(
      'minimumReleaseAgeExcludes = [\n',
      'minimumReleaseAgeExcludes = [\n  # pi-runtime-release-age-exclusions-expire: 2026-10-19T23:04:00Z\n',
    )

    expect(collectPiRuntimeAlignmentProblems({ ...input, bunfig })).toEqual([
      expect.stringContaining('Remove the pi-runtime-release-age-exclusions-expire line'),
    ])
  })

  it('reports a bunfig.toml that is not valid TOML instead of throwing', () => {
    const input = alignedInput()
    const bunfig = `${input.bunfig}minimumReleaseAgeExcludes = [unclosed\n`

    expect(collectPiRuntimeAlignmentProblems({ ...input, bunfig })).toContainEqual(
      expect.stringContaining('bunfig.toml is unreadable'),
    )
  })

  it('leaves exact exceptions for packages outside Pi to the other checks', () => {
    const input = alignedInput()
    const bunfig = input.bunfig.replace(
      'minimumReleaseAgeExcludes = [\n',
      'minimumReleaseAgeExcludes = [\n  "@diegogbrisa/ts-match@1.6.2",\n  "hono@4.13.7",\n',
    )

    expect(collectPiRuntimeAlignmentProblems({ ...input, bunfig })).toEqual([])
  })
})
