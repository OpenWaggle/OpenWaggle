import { createHash } from 'node:crypto'
import {
  USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
  USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS,
} from '@shared/usage-statistics/contract'
import { describe, expect, it } from 'vitest'
import visualizeSkillSource from '../visualize-skill/SKILL.md.raw?raw'

/**
 * The SHA-256 of `SKILL.md` for each published skill version. `visualization.shown` reports the
 * version, so a skill that changes without a new one would blur which wording a failure came from.
 */
const SKILL_SHA256_BY_VERSION: Readonly<Record<string, string>> = {
  '1': 'b4e3a3213ada8ff09e3ff7eff53eb9de2324658d7d9bf36fd4a84eae81e8673b',
}

describe('the visualize skill version published with visualization.shown', () => {
  it('has a recorded SKILL.md for every published version', () => {
    expect(Object.keys(SKILL_SHA256_BY_VERSION).sort()).toEqual(
      [...USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS].sort(),
    )
  })

  it('changes version when SKILL.md changes', () => {
    const digest = createHash('sha256').update(visualizeSkillSource).digest('hex')

    // To fix a failure: add the next number to USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS and
    // USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION (src/shared/usage-statistics/contract.ts),
    // add its digest here, update the field lists, and deploy the endpoint before the app.
    expect(SKILL_SHA256_BY_VERSION[USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION]).toBe(digest)
  })
})
