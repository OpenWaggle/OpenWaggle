import type {
  ChangeRequestHostList,
  ChangeRequestPageList,
  ChangeRequestPageRow,
} from '@shared/types/change-request-page'
import type { ChangeRequestFailureCode } from '@shared/types/change-request-driver'

/** A list row on github.com, open, updated at `updatedAt`; any field may be replaced. */
export function pageRow(number: number, overrides: Partial<ChangeRequestPageRow> = {}) {
  const row: ChangeRequestPageRow = {
    title: `Request ${String(number)}`,
    url: `https://github.com/acme/jotter/pull/${String(number)}`,
    baseRef: 'main',
    headRef: `branch-${String(number)}`,
    state: 'open',
    repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'jotter' },
    number,
    headCommit: null,
    author: 'octo',
    reviewDecision: 'none',
    mergeability: 'unknown',
    checksState: 'passing',
    updatedAt: `2026-12-${String(10 + number).padStart(2, '0')}T10:00:00Z`,
    labels: [],
    projectPath: '/work/jotter',
    ...overrides,
  }
  return row
}

/** One host's part that answered `rows`, with `nextCursor` when it has more. */
export function hostRows(
  rows: readonly ChangeRequestPageRow[],
  options: { readonly host?: string; readonly nextCursor?: string | null } = {},
) {
  const part: ChangeRequestHostList = {
    provider: 'github',
    host: options.host ?? 'github.com',
    scope: 'host',
    capabilities: null,
    outcome: { ok: true, value: { items: rows, nextCursor: options.nextCursor ?? null } },
  }
  return part
}

/** One host's part that failed with `code`. */
export function hostFailure(code: ChangeRequestFailureCode, host = 'gitlab.com') {
  const part: ChangeRequestHostList = {
    provider: 'gitlab',
    host,
    scope: 'projects',
    capabilities: null,
    outcome: { ok: false, code, message: `${host} said ${code}.` },
  }
  return part
}

export function pageList(...hosts: ChangeRequestHostList[]) {
  const list: ChangeRequestPageList = { hosts }
  return list
}
