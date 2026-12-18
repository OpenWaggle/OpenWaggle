import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { runPackageReleaseGateCli, validatePackageReleaseGate } from '../package-release-gate'

const ALL_SUCCESS = {
  candidateResult: 'success',
  changesResult: 'success',
  checkResult: 'success',
  commitPolicyResult: 'success',
  mcpConformanceResult: 'success',
  rehearsalPackageResult: 'success',
  rehearsalWebsiteResult: 'success',
  testIntegrationComponentResult: 'success',
  testIntegrationSecondHalfResult: 'success',
  testNodeIntegrationFirstHalfResult: 'success',
  testNodeIntegrationSecondHalfResult: 'success',
  testUnitResult: 'success',
} as const

describe('Package Release Gate', () => {
  it('passes the full tier when every job succeeded', () => {
    expect(() => validatePackageReleaseGate({ results: ALL_SUCCESS, tier: 'full' })).not.toThrow()
  })

  it('passes the full tier when path-scoped rehearsals were skipped by an app-only merge result', () => {
    expect(() =>
      validatePackageReleaseGate({
        results: {
          ...ALL_SUCCESS,
          rehearsalPackageResult: 'skipped',
          rehearsalWebsiteResult: 'skipped',
        },
        tier: 'full',
      }),
    ).not.toThrow()
  })

  it('passes the fast tier when the path-scoped rehearsals were skipped', () => {
    expect(() =>
      validatePackageReleaseGate({
        results: {
          ...ALL_SUCCESS,
          rehearsalPackageResult: 'skipped',
          rehearsalWebsiteResult: 'skipped',
        },
        tier: 'fast',
      }),
    ).not.toThrow()
  })

  it('passes the fast tier on a push where the path-scoped changes job is skipped', () => {
    // The `changes` job carries `if: github.event_name != 'push'`, so on a push to main it
    // reports `skipped`. The fast tier must tolerate that (a changes job that actually runs
    // and fails is still rejected by the generic non-success check).
    expect(() =>
      validatePackageReleaseGate({
        results: {
          ...ALL_SUCCESS,
          changesResult: 'skipped',
          rehearsalPackageResult: 'skipped',
          rehearsalWebsiteResult: 'skipped',
        },
        tier: 'fast',
      }),
    ).not.toThrow()
  })

  it('passes the release-pr tier when the app test suite is skipped on the version-bump PR', () => {
    expect(() =>
      validatePackageReleaseGate({
        results: {
          ...ALL_SUCCESS,
          testUnitResult: 'skipped',
          testIntegrationComponentResult: 'skipped',
          testIntegrationSecondHalfResult: 'skipped',
          testNodeIntegrationFirstHalfResult: 'skipped',
          testNodeIntegrationSecondHalfResult: 'skipped',
          mcpConformanceResult: 'skipped',
          changesResult: 'skipped',
          rehearsalPackageResult: 'skipped',
          rehearsalWebsiteResult: 'skipped',
        },
        tier: 'release-pr',
      }),
    ).not.toThrow()
  })

  it.each([
    ['full', 'changesResult', 'failure', 'changed-surface detection'],
    ['full', 'rehearsalPackageResult', 'failure', 'package consumer rehearsal'],
    ['full', 'rehearsalWebsiteResult', 'cancelled', 'website and docs rehearsal'],
    ['fast', 'testUnitResult', 'skipped', 'unit tests'],
    ['full', 'testNodeIntegrationFirstHalfResult', 'skipped', 'Node integration tests (1/2)'],
    ['fast', 'testNodeIntegrationFirstHalfResult', 'skipped', 'Node integration tests (1/2)'],
    ['fast', 'testNodeIntegrationSecondHalfResult', 'skipped', 'Node integration tests (2/2)'],
    ['fast', 'testNodeIntegrationSecondHalfResult', 'failure', 'Node integration tests (2/2)'],
    ['release-pr', 'testNodeIntegrationFirstHalfResult', 'failure', 'Node integration tests (1/2)'],
    // Each half of a tier is required: one half passing proves half the files.
    ['fast', 'testIntegrationSecondHalfResult', 'skipped', 'integration tests (2/2)'],
    ['full', 'testIntegrationSecondHalfResult', 'cancelled', 'integration tests (2/2)'],
    ['fast', 'testIntegrationComponentResult', 'failure', 'integration (1/2) and component tests'],
    ['fast', 'candidateResult', 'failure', 'package release candidate'],
    // A pull request that changes packages or docs runs the rehearsals, and their failure fails it.
    ['fast', 'rehearsalPackageResult', 'failure', 'package consumer rehearsal'],
    ['fast', 'rehearsalWebsiteResult', 'cancelled', 'website and docs rehearsal'],
    ['release-pr', 'checkResult', 'failure', 'typecheck and lint'],
    ['release-pr', 'candidateResult', 'skipped', 'package release candidate'],
  ] as const)('fails on tier %s when %s is %s', (tier, job, result, label) => {
    expect(() =>
      validatePackageReleaseGate({
        results: { ...ALL_SUCCESS, [job]: result },
        tier,
      }),
    ).toThrow(label)
  })

  it('rejects a failed job even when the job is not required for the tier', () => {
    expect(() =>
      validatePackageReleaseGate({
        results: { ...ALL_SUCCESS, rehearsalPackageResult: 'failure' },
        tier: 'fast',
      }),
    ).toThrow('package consumer rehearsal did not succeed: failure.')
  })

  it('fails the full tier when change detection broke and left the rehearsals unknown', () => {
    expect(() =>
      validatePackageReleaseGate({
        results: { ...ALL_SUCCESS, changesResult: 'failure', rehearsalPackageResult: 'skipped' },
        tier: 'full',
      }),
    ).toThrow('changed-surface detection did not succeed: failure.')
  })

  it('reads the results in the order the CI gate step passes them', () => {
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')
    const gateStep = workflow
      .split('\n')
      .find((line) => line.includes('scripts/package-release-gate.ts'))
    const jobs = [...(gateStep ?? '').matchAll(/needs\.([\w-]+)\.result/gu)].map(
      (match) => match[1],
    )
    expect(jobs).toEqual([
      'commit-policy',
      'check',
      'changes',
      'test-unit',
      'test-integration-component',
      'test-integration-2',
      'test-node-integration-1',
      'test-node-integration-2',
      'test-mcp-conformance',
      'package-release-rehearsal-package',
      'package-release-rehearsal-website',
      'package-release-candidate',
    ])
    const results = jobs.map(() => 'success')
    expect(() => runPackageReleaseGateCli(['fast', ...results])).not.toThrow()
    results[jobs.indexOf('test-node-integration-2')] = 'failure'
    expect(() => runPackageReleaseGateCli(['fast', ...results])).toThrow(
      'Node integration tests (2/2) did not succeed: failure.',
    )
  })

  it('rejects unknown tiers', () => {
    expect(() => validatePackageReleaseGate({ results: ALL_SUCCESS, tier: 'everything' })).toThrow(
      'Unknown package release gate tier',
    )
  })
})
