import { createHash } from 'node:crypto'
import {
  USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
  USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS,
} from '@shared/usage-statistics/contract'
import { describe, expect, it } from 'vitest'
import chartsReferenceSource from '../visualize-skill/references/charts.md.raw?raw'
import interactionReferenceSource from '../visualize-skill/references/interaction.md.raw?raw'
import mapsReferenceSource from '../visualize-skill/references/maps.md.raw?raw'
import mockupsReferenceSource from '../visualize-skill/references/mockups.md.raw?raw'
import visualizeSkillSource from '../visualize-skill/SKILL.md.raw?raw'

/**
 * The SHA-256 for each published skill version. `visualization.shown` reports the version, so a
 * skill that changes without a new one would blur which wording a failure came from. Version 1 is
 * of `SKILL.md` alone. From version 2 the references the core names (read by the model on demand)
 * are hashed too, each after a line naming it, in this order: they carry rules the model follows.
 */
const SKILL_SHA256_BY_VERSION: Readonly<Record<string, string>> = {
  '1': 'b4e3a3213ada8ff09e3ff7eff53eb9de2324658d7d9bf36fd4a84eae81e8673b',
  '2': '994bc7b420eccb5e23127ca7aee6f2dd7d3db9e349bf0c3d5655a1dcd6f5af27',
  '3': '3e4b7ba7cd7a116b54f643b7b2c137ffa337159514ba14fafb2bb9e9ff574964',
}

function skillDigest() {
  const hash = createHash('sha256').update(visualizeSkillSource)
  for (const [name, source] of [
    ['charts', chartsReferenceSource],
    ['maps', mapsReferenceSource],
    ['mockups', mockupsReferenceSource],
    ['interaction', interactionReferenceSource],
  ] as const) {
    hash.update(`\n--- references/${name}.md ---\n`).update(source)
  }
  return hash.digest('hex')
}

describe('the visualize skill version published with visualization.shown', () => {
  it('has a recorded SKILL.md for every published version', () => {
    expect(Object.keys(SKILL_SHA256_BY_VERSION).sort()).toEqual(
      [...USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS].sort(),
    )
  })

  it('changes version when SKILL.md or a reference changes', () => {
    const digest = skillDigest()

    // A change to SKILL.md or a reference fails this. To fix it, add the next number to
    // USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS and USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION
    // (src/shared/usage-statistics/visualization-contract.ts), add its digest here, update the field lists, and deploy the endpoint before the app.
    expect(SKILL_SHA256_BY_VERSION[USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION]).toBe(digest)
  })
})
