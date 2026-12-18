import { describe, expect, it } from 'vitest'

import {
  packageReleaseArtifactRunEnvironment,
  selectPackageReleaseArtifactRun,
} from '../package-release-artifact-locator'

describe('package release artifact locator', () => {
  it('hands the selected CI run identity to subsequent promotion steps', () => {
    expect(packageReleaseArtifactRunEnvironment({ runId: 123, sourceSha: 'release-head' })).toBe(
      'EXPECTED_ARTIFACT_RUN_ID=123\n',
    )
  })

  it('selects the newest unexpired artifact from a successful pull-request CI run', async () => {
    const selection = await selectPackageReleaseArtifactRun(
      'package-release-tree',
      [
        {
          createdAt: '2026-07-15T10:00:00Z',
          expired: false,
          name: 'package-release-tree',
          runId: 10,
          sourceSha: 'older',
        },
        {
          createdAt: '2026-07-15T11:00:00Z',
          expired: false,
          name: 'package-release-tree',
          runId: 11,
          sourceSha: 'head',
        },
      ],
      async (runId) => ({
        conclusion: runId === 11 ? 'success' : 'failure',
        event: 'pull_request',
        headSha: runId === 11 ? 'head' : 'older',
        path: '.github/workflows/ci.yml',
      }),
    )

    expect(selection).toEqual({ runId: 11, sourceSha: 'head' })
  })

  it('accepts exact-SHA workflow dispatch artifacts from the CI workflow', async () => {
    const selection = await selectPackageReleaseArtifactRun(
      'package-release-tree',
      [
        {
          createdAt: '2026-07-15T11:00:00Z',
          expired: false,
          name: 'package-release-tree',
          runId: 12,
          sourceSha: 'release-head',
        },
      ],
      async () => ({
        conclusion: 'success',
        event: 'workflow_dispatch',
        headSha: 'release-head',
        path: '.github/workflows/ci.yml',
      }),
    )

    expect(selection).toEqual({ runId: 12, sourceSha: 'release-head' })
  })

  it('rejects artifacts from a push, another workflow, or a mismatched head', async () => {
    const candidates = [
      {
        createdAt: '2026-07-15T11:00:00Z',
        expired: false,
        name: 'package-release-tree',
        runId: 11,
        sourceSha: 'head',
      },
    ]

    await expect(
      selectPackageReleaseArtifactRun('package-release-tree', candidates, async () => ({
        conclusion: 'success',
        event: 'push',
        headSha: 'head',
        path: '.github/workflows/ci.yml',
      })),
    ).rejects.toThrow('No exact successful release-candidate CI artifact')
  })

  /*
   * #628 was merged 101 commits behind main (run 50070488713): CI had attested the tree of its head,
   * the merged tree was another one, and no artifact carried its name. The message said only that
   * none existed, and the job was re-run twice.
   */
  it('says why no artifact carries the merged tree, and which cause a re-run cannot fix', async () => {
    const failure = selectPackageReleaseArtifactRun('package-release-merged-tree', [], async () => {
      throw new Error('No run is read when no artifact carries the name.')
    })

    await expect(failure).rejects.toThrow(
      'No exact successful release-candidate CI artifact exists for package-release-merged-tree.',
    )
    await expect(failure).rejects.toThrow('merged while behind main')
    await expect(failure).rejects.toThrow('No re-run fixes that')
    await expect(failure).rejects.toThrow('"A package release PR merged stale"')
    await expect(failure).rejects.toThrow('it expired (30 days)')
  })
})
