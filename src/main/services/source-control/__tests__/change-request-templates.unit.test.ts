import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  defaultChangeRequestTemplate,
  discoverChangeRequestTemplatesAndConventions,
  resolveChangeRequestTemplate,
} from '../change-request-templates'

const tempDirs: string[] = []

async function createRepoFixture(files: Record<string, string>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ow-pr-templates-'))
  tempDirs.push(dir)
  for (const [relPath, content] of Object.entries(files)) {
    const full = path.join(dir, relPath)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, content, 'utf8')
  }
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('discoverChangeRequestTemplatesAndConventions — templates', () => {
  it.each([
    ['.github/pull_request_template.md'],
    ['.github/PULL_REQUEST_TEMPLATE.md'],
    ['docs/pull_request_template.md'],
    ['docs/PULL_REQUEST_TEMPLATE.md'],
    ['pull_request_template.md'],
    ['PULL_REQUEST_TEMPLATE.md'],
  ])('discovers single GitHub template at %s and marks it default', async (templatePath) => {
    const repo = await createRepoFixture({
      [templatePath]: '## Summary\n\nDescribe changes.\n',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.templates).toHaveLength(1)
    expect(result.templates[0]).toMatchObject({
      name: 'Default',
      path: templatePath,
      body: '## Summary\n\nDescribe changes.',
      isDefault: true,
    })
  })

  it('discovers multiple GitHub templates sorted cleanly after the canonical default', async () => {
    const repo = await createRepoFixture({
      '.github/pull_request_template.md': '## Default Summary',
      '.github/PULL_REQUEST_TEMPLATE/feature_request.md': '## Feature',
      '.github/PULL_REQUEST_TEMPLATE/bug-fix.md': '## Bug Fix',
      '.github/PULL_REQUEST_TEMPLATE/ignored.txt': 'Not markdown',
      '.github/PULL_REQUEST_TEMPLATE/empty.md': '   \n\t ',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(
      result.templates.map((item) => ({
        name: item.name,
        path: item.path,
        isDefault: item.isDefault,
      })),
    ).toEqual([
      { name: 'Default', path: '.github/pull_request_template.md', isDefault: true },
      { name: 'Bug fix', path: '.github/PULL_REQUEST_TEMPLATE/bug-fix.md', isDefault: undefined },
      {
        name: 'Feature request',
        path: '.github/PULL_REQUEST_TEMPLATE/feature_request.md',
        isDefault: undefined,
      },
    ])
    expect(defaultChangeRequestTemplate(result.templates)?.path).toBe(
      '.github/pull_request_template.md',
    )
    expect(resolveChangeRequestTemplate(result.templates, 'bug fix')?.path).toBe(
      '.github/PULL_REQUEST_TEMPLATE/bug-fix.md',
    )
    expect(resolveChangeRequestTemplate(result.templates, 'feature_request')?.path).toBe(
      '.github/PULL_REQUEST_TEMPLATE/feature_request.md',
    )
  })

  it('collects a template from each of .github, docs and the root, and only the first is the default', async () => {
    const repo = await createRepoFixture({
      '.github/pull_request_template.md': '## From .github',
      'docs/pull_request_template.md': '## From docs',
      'pull_request_template.md': '## From root',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(
      result.templates.map(({ name, path, isDefault }) => ({ name, path, isDefault })),
    ).toEqual([
      { name: 'Default', path: '.github/pull_request_template.md', isDefault: true },
      { name: 'Default (docs)', path: 'docs/pull_request_template.md', isDefault: undefined },
      { name: 'Default (root)', path: 'pull_request_template.md', isDefault: undefined },
    ])
  })

  it('discovers GitLab merge request templates with Default.md first', async () => {
    const repo = await createRepoFixture({
      '.gitlab/merge_request_templates/Release.md': '## Release',
      '.gitlab/merge_request_templates/Default.md': '## Default MR',
      '.gitlab/merge_request_templates/Bug.md': '## Bug MR',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'gitlab')

    expect(
      result.templates.map((item) => ({
        name: item.name,
        path: item.path,
        isDefault: item.isDefault,
      })),
    ).toEqual([
      { name: 'Default', path: '.gitlab/merge_request_templates/Default.md', isDefault: true },
      { name: 'Bug', path: '.gitlab/merge_request_templates/Bug.md', isDefault: undefined },
      { name: 'Release', path: '.gitlab/merge_request_templates/Release.md', isDefault: undefined },
    ])
  })

  it('prefers .source templates for TanStack Source and falls back to .github when absent', async () => {
    const sourceRepo = await createRepoFixture({
      '.source/PULL_REQUEST_TEMPLATE.md': '## Source Template',
      '.github/pull_request_template.md': '## GitHub Template',
    })
    const fallbackRepo = await createRepoFixture({
      '.github/PULL_REQUEST_TEMPLATE/feature.md': '## Fallback Feature',
    })

    const fromSource = await discoverChangeRequestTemplatesAndConventions(
      sourceRepo,
      'tanstack-source',
    )
    const fromFallback = await discoverChangeRequestTemplatesAndConventions(
      fallbackRepo,
      'tanstack-source',
    )

    expect(fromSource.templates).toEqual([
      {
        name: 'Default',
        path: '.source/PULL_REQUEST_TEMPLATE.md',
        body: '## Source Template',
        isDefault: true,
      },
    ])
    expect(fromFallback.templates).toEqual([
      {
        name: 'Feature',
        path: '.github/PULL_REQUEST_TEMPLATE/feature.md',
        body: '## Fallback Feature',
      },
    ])
  })

  it('rejects symlinks escaping the repository root', async () => {
    const outsideDir = await createRepoFixture({ 'secret.md': 'TOP SECRET' })
    const repo = await createRepoFixture({
      '.github/PULL_REQUEST_TEMPLATE/safe.md': '## Safe Template',
    })
    await symlink(
      path.join(outsideDir, 'secret.md'),
      path.join(repo, '.github/pull_request_template.md'),
    )
    await symlink(outsideDir, path.join(repo, '.gitlab'))

    const githubResult = await discoverChangeRequestTemplatesAndConventions(repo, 'github')
    const gitlabResult = await discoverChangeRequestTemplatesAndConventions(repo, 'gitlab')

    expect(githubResult.templates).toEqual([
      {
        name: 'Safe',
        path: '.github/PULL_REQUEST_TEMPLATE/safe.md',
        body: '## Safe Template',
      },
    ])
    expect(gitlabResult.templates).toEqual([])
  })

  it('bounds template count to 20 and individual template size to 64 KiB', async () => {
    const files: Record<string, string> = {}
    for (let index = 1; index <= 25; index += 1) {
      files[`.github/PULL_REQUEST_TEMPLATE/t-${String(index).padStart(2, '0')}.md`] =
        index === 1
          ? `## Large\n${`${'a'.repeat(99)}\n`.repeat(800)}`
          : `## Template ${String(index)}`
    }
    const repo = await createRepoFixture(files)

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.templates).toHaveLength(20)
    const first = result.templates[0]
    expect(first?.body).not.toContain('[truncated]')
    // Cut at the last line break: every kept line is whole.
    const lines = (first?.body ?? '').split('\n')
    expect(lines.slice(1).every((line) => line.length === 99)).toBe(true)
    expect(first?.body.length).toBeGreaterThan(64 * 1_024 - 200)
    expect(new TextEncoder().encode(first?.body ?? '').byteLength).toBeLessThanOrEqual(64 * 1_024)
  })
})

describe('discoverChangeRequestTemplatesAndConventions — writing conventions', () => {
  it.each([
    ['.commitlintrc.json', '{"extends": ["@commitlint/config-conventional"]}'],
    ['scripts/check-conventional-commits.ts', 'export const types = ["feat", "fix"]'],
    ['.husky/commit-msg', 'bun scripts/check-conventional-commits.ts "$1"'],
  ])('detects Conventional Commits from %s', async (filePath, content) => {
    const repo = await createRepoFixture({ [filePath]: content })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.writingConventions).toEqual({
      titleStyle: 'conventional-commits',
      titleStyleSource: filePath,
      guidance: [],
    })
  })

  it.each([
    ['do not use Conventional Commits here', false],
    ["We don't follow Conventional Commits.", false],
    ['Never use Conventional Commits for titles.', false],
    ['Use Conventional Commits, not free-form titles.', true],
    ['Use Conventional Commits for PR titles.', true],
  ])('reads "%s" as a Conventional Commits rule: %s', async (line, expected) => {
    const repo = await createRepoFixture({ 'CONTRIBUTING.md': `## Pull Requests\n\n${line}\n` })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.writingConventions?.titleStyle).toBe(
      expected ? 'conventional-commits' : undefined,
    )
  })

  it('tests a very long line only up to a cap, so the negation pattern stays fast', async () => {
    const repo = await createRepoFixture({
      'AGENTS.md': `Use Conventional Commits for PR titles. ${'no '.repeat(100_000)}\n`,
      'CONTRIBUTING.md': `${'no '.repeat(100_000)} Conventional Commits\n`,
    })
    const started = performance.now()

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(performance.now() - started).toBeLessThan(1_000)
    // The mention inside the first 500 characters counts; one past them is not read.
    expect(result.writingConventions?.titleStyleSource).toBe('AGENTS.md')
  })

  it.each([
    [481, 'conventional-commits'],
    [482, undefined],
  ])('reads a mention starting at column %i of a line as %s', async (column, expected) => {
    // The pattern needs "Conventional Commit" (19 characters): one starting at column 481 ends at
    // the 500-character cap, and one starting at 482 is cut before its last letter.
    const repo = await createRepoFixture({
      'CONTRIBUTING.md': `${'x'.repeat(column - 1)} Conventional Commits\n`,
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.writingConventions?.titleStyle).toBe(expected)
  })

  it('counts a later line that asks for Conventional Commits after one that negates it', async () => {
    const repo = await createRepoFixture({
      'AGENTS.md':
        'Do not use Conventional Commits in branch names.\nUse Conventional Commits for PR titles.\n',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.writingConventions?.titleStyleSource).toBe('AGENTS.md')
  })

  it('extracts bounded PR guidance from CONTRIBUTING.md and AGENTS.md', async () => {
    const repo = await createRepoFixture({
      '.github/CONTRIBUTING.md': [
        '# Contributing',
        '',
        '## Local Setup',
        'Run bun install.',
        '',
        '## Pull Requests',
        'Use Conventional Commits for PR titles and include test validation in the body.',
        'Extra details '.repeat(80),
      ].join('\n'),
      'AGENTS.md': [
        '# AGENTS',
        '',
        '## PR Workflow',
        'Keep PRs focused and fill in every section of the PR template.',
      ].join('\n'),
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.writingConventions?.titleStyle).toBe('conventional-commits')
    expect(result.writingConventions?.titleStyleSource).toBe('.github/CONTRIBUTING.md')
    expect(result.writingConventions?.guidance).toHaveLength(2)
    expect(result.writingConventions?.guidance[0]?.source).toBe('.github/CONTRIBUTING.md')
    expect(result.writingConventions?.guidance[0]?.summary).toContain('Conventional Commits')
    expect(result.writingConventions?.guidance[0]?.summary.length).toBeLessThanOrEqual(601)
    expect(result.writingConventions?.guidance[1]?.source).toBe('AGENTS.md')
    expect(result.writingConventions?.guidance[1]?.summary).toContain('Keep PRs focused')
  })

  it('omits writingConventions when no conventions or PR guidance exist', async () => {
    const repo = await createRepoFixture({
      'README.md': '# Widgets\n\nJust a readme.',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.templates).toEqual([])
    expect(result.writingConventions).toBeUndefined()
  })
})
