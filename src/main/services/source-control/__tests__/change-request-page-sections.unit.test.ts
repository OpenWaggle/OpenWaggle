import type {
  ChangeRequestImage,
  ChangeRequestSectionRequest,
} from '@shared/types/change-request-page'
import { describe, expect, it, vi } from 'vitest'
import { readChangeRequestFromWindow } from '../change-request-page-api'
import { pageBackend } from './change-request-page-fixtures'
import { detail, fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'

/* The Pull requests page's sections of one request, read by its address (issue #702). */

const TARGET = { url: 'https://github.com/acme/app/pull/7' }
const PERMISSIONS = {
  actions: ['merge' as const],
  mergeMethods: ['squash' as const],
  edit: true,
  comment: true,
  resolveThreads: true,
  reviewVerdicts: ['comment' as const],
  requestReviewers: false,
  labels: true,
}

function driver() {
  return fakeDriver(
    {
      permissions: vi.fn(async () => ok(PERMISSIONS)),
      diffFiles: vi.fn(async (_target, cursor: string | null) =>
        ok({ files: [], nextCursor: cursor === null ? 'p2' : null }),
      ),
      filePatch: vi.fn(async (_target, file: { path: string }) =>
        ok({ path: file.path, patch: '@@ -1 +1 @@', truncated: false }),
      ),
      commits: vi.fn(async () => ok({ commits: [], nextCursor: null, totalCount: 0 })),
      checkLogs: vi.fn(async () =>
        ok([
          {
            checkId: 'c1',
            name: 'test',
            url: null,
            log: 'token ghp_abcdefghijklmnopqrstuvwxyz0123 leaked',
            truncated: true,
            detail: null,
          },
        ]),
      ),
      viewedFiles: vi.fn(async () =>
        ok({ files: [{ path: 'a.ts', viewed: true }], truncated: false }),
      ),
      setViewedFiles: vi.fn(async () => ok(null)),
      reviewerCandidates: vi.fn(async () => ok({ candidates: [], truncated: false })),
      setReviewers: vi.fn(async () => ok(null)),
      labelCandidates: vi.fn(async () =>
        ok({ candidates: [{ name: 'bug', applied: true }], truncated: false }),
      ),
      setLabels: vi.fn(async () => ok(null)),
      image: vi.fn(async (_target, input: { subjectId: string | null }) => {
        const refused: ChangeRequestImage = {
          status: 'refused',
          reason: 'not-in-item',
          message: input.subjectId ?? 'description',
        }
        return ok(refused)
      }),
    },
    {
      images: true,
      viewerPermissions: true,
      diff: true,
      commits: true,
      checkLogs: true,
      viewedFilesOnHost: true,
      reviewers: true,
      labels: true,
    },
  )
}

async function read(section: ChangeRequestSectionRequest, projects = false) {
  const { backend } = pageBackend([driver()], {
    projects: projects
      ? [{ projectPath: '/work/app', repository: { ...REPOSITORY, owner: 'ACME' } }]
      : [],
  })
  const answer = await readChangeRequestFromWindow(TARGET, section, backend)
  return answer.ok ? answer.value : answer
}

describe('the Pull requests page sections', () => {
  it('reads the detail with the permissions, the capabilities and the project here', async () => {
    await expect(read('detail', true)).resolves.toMatchObject({
      section: 'detail',
      outcome: {
        ok: true,
        value: {
          detail: detail(),
          permissions: PERMISSIONS,
          capabilities: { diff: true, commits: true, edit: false },
          projectPath: '/work/app',
        },
      },
    })
    await expect(read('detail')).resolves.toMatchObject({
      outcome: { ok: true, value: { projectPath: null } },
    })
  })

  it.each([
    [{ section: 'files', cursor: null }, { nextCursor: 'p2' }],
    [
      { section: 'patch', path: 'src/a.ts' },
      { path: 'src/a.ts', patch: '@@ -1 +1 @@' },
    ],
    [{ section: 'commits', cursor: null }, { totalCount: 0 }],
    ['viewed-files', { files: [{ path: 'a.ts', viewed: true }] }],
    [{ section: 'reviewer-candidates', query: 'mo' }, { candidates: [] }],
    ['label-candidates', { candidates: [{ name: 'bug', applied: true }] }],
  ] as const)('reads %o', async (section, value) => {
    await expect(read(section)).resolves.toMatchObject({
      section: typeof section === 'string' ? section : section.section,
      outcome: { ok: true, value },
    })
  })

  it("redacts a check's log as the agent's tools do", async () => {
    const answer = await read({ section: 'check-log', checkId: 'c1' })

    expect(answer).toMatchObject({ section: 'check-log', outcome: { ok: true } })
    expect(JSON.stringify(answer)).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123')
  })

  it('answers a check the host has no log of as not found', async () => {
    await expect(read({ section: 'check-log', checkId: 'other' })).resolves.toMatchObject({
      outcome: { ok: false, code: 'not-found' },
    })
  })

  it('answers what the host cannot do as unsupported, not as an error', async () => {
    const { backend } = pageBackend([fakeDriver()])

    await expect(
      readChangeRequestFromWindow(TARGET, { section: 'commits', cursor: null }, backend),
    ).resolves.toMatchObject({
      ok: true,
      value: { section: 'commits', outcome: { ok: false, code: 'unsupported' } },
    })
  })

  it('asks the driver for an image of the description or of a comment', async () => {
    const source = 'https://github.com/user-attachments/assets/1'

    await expect(read({ section: 'image', source })).resolves.toMatchObject({
      outcome: { ok: true, value: { message: 'description' } },
    })
    await expect(read({ section: 'image', source, subjectId: 'IC_1' })).resolves.toMatchObject({
      outcome: { ok: true, value: { message: 'IC_1' } },
    })
  })

  it('answers a diff pinned to a commit as unsupported on a host that cannot read one', async () => {
    await expect(
      read({ section: 'files', cursor: null, headCommit: 'abc1234' }),
    ).resolves.toMatchObject({ outcome: { ok: false, code: 'unsupported' } })
  })

  it('refuses a section it does not know', async () => {
    const { backend } = pageBackend([driver()])

    await expect(readChangeRequestFromWindow(TARGET, 'everything', backend)).resolves.toMatchObject(
      { ok: false },
    )
  })
})
