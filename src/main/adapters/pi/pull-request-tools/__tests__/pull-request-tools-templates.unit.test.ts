import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import { createPullRequestToolsExtension } from '../pull-request-tools-extension'
import {
  GITHUB_REPOSITORY,
  parsed,
  pullRequestToolsHarness,
} from './pull-request-tools.test-harness'
import { fromPartial } from '@total-typescript/shoehorn'
import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import { OPENWAGGLE_AUTHORIZE_KEY } from '../../agent-kernel/openwaggle-authorize-channel'

const CREATES = { create: true, draftRequests: true }
const tempDirs: string[] = []

async function createRepoDir(files: Record<string, string>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ow-pr-tool-templates-'))
  tempDirs.push(dir)
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, content, 'utf8')
  }
  return dir
}

/** Runs `pull_request_create` against a real temporary workspace directory. */
function createRepoHarness(
  workingPath: string,
  options: Parameters<typeof pullRequestToolsHarness>[0] = {},
) {
  const base = pullRequestToolsHarness({ capabilities: CREATES, ...options })
  const tools = new Map<string, ToolDefinition>()
  createPullRequestToolsExtension({
    sessionId: 'session-1',
    workspaces: {
      getBound: () =>
        Effect.succeed({
          id: 'workspace-1',
          projectPath: workingPath,
          workingPath,
          kind: 'managed-worktree',
          pending: false,
          worktreeBranch: 'fix',
        }),
    },
    backend: base.backend,
    resolveAuthorizationMode: async () => options.mode ?? 'ask-for-approval',
    scratchDirectory: '/scratch',
  })(
    fromPartial<ExtensionAPI>({
      registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
      on: () => undefined,
      getAllTools: () => [],
      getActiveTools: () => [],
    }),
  )
  const ctx = fromPartial<ExtensionToolContext>({
    hasUI: true,
    ui: Object.assign(
      { confirm: async () => false },
      { [OPENWAGGLE_AUTHORIZE_KEY]: base.authorize },
    ),
  })
  const run = async (params: unknown) => {
    const tool = tools.get('pull_request_create')
    if (!tool) throw new Error('pull_request_create was not registered')
    const result = await tool.execute('call-1', params, undefined, undefined, ctx)
    const [content] = result.content
    return {
      text: content?.type === 'text' ? content.text : '',
      details: result.details,
      isError: 'isError' in result && result.isError,
    }
  }
  return { ...base, run }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('pull_request_create templates and writing conventions', () => {
  it('inspectTemplates returns templates and writing conventions read-only without authorization', async () => {
    const repo = await createRepoDir({
      '.github/pull_request_template.md': '## Summary\n\n- What changed\n',
      '.commitlintrc.json': '{"extends": ["@commitlint/config-conventional"]}',
      'CONTRIBUTING.md': '## Pull Requests\n\nKeep PR titles in Conventional Commits format.',
    })
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = createRepoHarness(repo, {
      branch: null,
      driver: { create },
    })

    const result = await run({ inspectTemplates: true })

    expect(result.isError).toBe(false)
    expect(authorize).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    expect(parsed(result)).toEqual({
      provider: 'github',
      writingConventions: {
        titleStyle: 'conventional-commits',
        titleStyleSource: '.commitlintrc.json',
        guidance: [
          {
            source: 'CONTRIBUTING.md',
            summary: 'Pull Requests: Keep PR titles in Conventional Commits format.',
          },
        ],
      },
      templates: [{ name: 'Default', path: '.github/pull_request_template.md', isDefault: true }],
    })
  })

  it('inspectTemplates keeps the conventions whole when the templates are large, and returns a body only for the template named', async () => {
    const big = (label: string) => `## ${label}\n\n${'x'.repeat(64 * 1_024 - 64)}`
    const repo = await createRepoDir({
      '.github/PULL_REQUEST_TEMPLATE/bug_fix.md': big('Bug'),
      '.github/PULL_REQUEST_TEMPLATE/feature.md': big('Feature'),
      '.commitlintrc.json': '{}',
    })
    const { run } = createRepoHarness(repo, { branch: null })

    const listed = await run({ inspectTemplates: true })

    expect(listed.isError).toBe(false)
    expect(listed.text.length).toBeLessThan(32 * 1_024)
    expect(listed.text.indexOf('writingConventions')).toBeLessThan(listed.text.indexOf('templates'))
    expect(parsed(listed)).toMatchObject({
      writingConventions: { titleStyle: 'conventional-commits' },
      templates: [
        { name: 'Bug fix', path: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md' },
        { name: 'Feature', path: '.github/PULL_REQUEST_TEMPLATE/feature.md' },
      ],
    })
    expect(listed.text).not.toContain('xxxx')

    const one = await run({ inspectTemplates: true, template: 'Feature' })
    const text = JSON.stringify(parsed(one))
    expect(one.text.startsWith('{"provider":"github","writingConventions"')).toBe(true)
    expect(text).toContain('## Feature')
    expect(text).not.toContain('## Bug')
    expect(one.text.length).toBeLessThan(32 * 1_024)
    expect(parsed(one)).toMatchObject({
      templates: [{}, { name: 'Feature', bodyClipped: expect.any(String) }],
    })

    const unknown = await run({ inspectTemplates: true, template: 'nope' })
    expect(unknown.isError).toBe(true)
    expect(unknown.text).toContain('Unknown template "nope"')
  })

  it('does not report a templateUsed when an explicit body overrides the named template', async () => {
    const repo = await createRepoDir({
      '.github/PULL_REQUEST_TEMPLATE/bug_fix.md': '## Bug',
    })
    const create = vi.fn(async () => ok(detail()))
    const { run } = createRepoHarness(repo, { driver: { create } })

    const result = await run({ title: 'fix: x', template: 'Bug fix', body: 'My own text' })

    expect(result.isError).toBe(false)
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ body: 'My own text' }),
    )
    expect(parsed(result)).not.toHaveProperty('templateUsed')
    expect(parsed(result)).toMatchObject({
      availableTemplates: [{ name: 'Bug fix', path: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md' }],
    })
  })

  it('requires title when inspectTemplates is not true', async () => {
    const repo = await createRepoDir({})
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = createRepoHarness(repo, { driver: { create } })

    const result = await run({})

    expect(result.isError).toBe(true)
    expect(result.text).toContain('title is required')
    expect(authorize).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('auto-fills body from a single/default template when body is omitted and surfaces conventions', async () => {
    const repo = await createRepoDir({
      '.github/pull_request_template.md': '## Summary\n\n## Validation\n',
      '.commitlintrc.json': '{}',
    })
    const create = vi.fn(async () => ok(detail()))
    const { run } = createRepoHarness(repo, { driver: { create } })

    const result = await run({ title: 'feat: add widgets' })

    expect(result.isError).toBe(false)
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ repository: GITHUB_REPOSITORY }),
      expect.objectContaining({
        title: 'feat: add widgets',
        body: '## Summary\n\n## Validation',
      }),
    )
    expect(parsed(result)).toMatchObject({
      templateUsed: '.github/pull_request_template.md',
      availableTemplates: [
        { name: 'Default', path: '.github/pull_request_template.md', isDefault: true },
      ],
      writingConventions: {
        titleStyle: 'conventional-commits',
        titleStyleSource: '.commitlintrc.json',
        guidance: [],
      },
    })
  })

  it('resolves a named template and refuses an unknown template before authorization', async () => {
    const repo = await createRepoDir({
      '.github/PULL_REQUEST_TEMPLATE/bug_fix.md': '## Bug\n\nSteps to reproduce.',
      '.github/PULL_REQUEST_TEMPLATE/feature.md': '## Feature\n\nMotivation.',
    })
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = createRepoHarness(repo, { driver: { create } })

    const missing = await run({ title: 'fix: broken widget', template: 'nonexistent' })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('Unknown template "nonexistent"')
    expect(missing.text).toContain('Bug fix (.github/PULL_REQUEST_TEMPLATE/bug_fix.md)')
    expect(authorize).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()

    const created = await run({ title: 'fix: broken widget', template: 'Bug fix' })
    expect(created.isError).toBe(false)
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ body: '## Bug\n\nSteps to reproduce.' }),
    )
    expect(parsed(created)).toMatchObject({
      templateUsed: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md',
    })
  })
})
