import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { decodeHostUiV1Result } from '@shared/schemas/host-ui-protocol'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureChangeRequestDrivers } from '../../source-control/change-request-service-runtime'
import { fakeDriver, ok } from '../../source-control/__tests__/change-request-service-fixtures'

/*
 * The create preflight carries the repository's PR/MR templates and writing conventions as two
 * optional, additive fields (#702 story 70). They ride the existing `git:change-request:preflight`
 * result, so no Local Session revision moves: a Host that predates them answers without the keys,
 * and a client that predates them reads the same result through the generic wire value.
 */

const SOURCE: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.example.test',
  owner: 'acme',
  repository: 'widgets',
}

vi.mock('../../source-control/change-request-provider', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../source-control/change-request-provider')>()
  return {
    ...real,
    resolveSourceControlRepository: async () => ({
      repository: SOURCE,
      info: { id: SOURCE.provider, host: SOURCE.host },
      remoteName: 'origin',
      provider: null,
    }),
  }
})

const { preflightChangeRequest } = await import('../change-request-operations')

const PAYLOAD = { headRef: 'feature', title: 'Add it', createFeatureBranch: false }
const tempDirs: string[] = []

async function repoWith(files: Record<string, string>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ow-preflight-templates-'))
  tempDirs.push(dir)
  for (const [relative, content] of Object.entries(files)) {
    const full = path.join(dir, relative)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, content, 'utf8')
  }
  return dir
}

afterEach(async () => {
  configureChangeRequestDrivers(null)
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('the create preflight and repository templates', () => {
  it('adds templates and writing conventions, and the result still decodes as a wire value', async () => {
    configureChangeRequestDrivers([
      fakeDriver({ id: 'tanstack-source', viewer: vi.fn(async () => ok({ login: 'mona' })) }),
    ])
    const repo = await repoWith({
      '.source/PULL_REQUEST_TEMPLATE.md': '## Summary\n',
      '.commitlintrc.json': '{}',
    })

    const preflight = await Effect.runPromise(preflightChangeRequest(repo, PAYLOAD))

    expect(preflight.templates).toEqual([
      {
        name: 'Default',
        path: '.source/PULL_REQUEST_TEMPLATE.md',
        body: '## Summary',
        isDefault: true,
      },
    ])
    expect(preflight.writingConventions).toMatchObject({
      titleStyle: 'conventional-commits',
      titleStyleSource: '.commitlintrc.json',
    })
    const decoded = decodeHostUiV1Result({
      contractVersion: 1,
      requestId: 'request-1',
      channel: 'git:change-request:preflight',
      result: { kind: 'value', value: JSON.parse(JSON.stringify(preflight)) },
    })
    expect(decoded.result).toEqual({ kind: 'value', value: JSON.parse(JSON.stringify(preflight)) })
  })

  it('leaves both keys out when the repository has neither, as an older Host answers', async () => {
    configureChangeRequestDrivers([
      fakeDriver({ id: 'tanstack-source', viewer: vi.fn(async () => ok({ login: 'mona' })) }),
    ])
    const repo = await repoWith({ 'README.md': '# Widgets\n' })

    const preflight = await Effect.runPromise(preflightChangeRequest(repo, PAYLOAD))

    expect(Object.keys(preflight)).toEqual([
      'provider',
      'readiness',
      'browserUrl',
      'plannedHeadRef',
    ])
  })
})
