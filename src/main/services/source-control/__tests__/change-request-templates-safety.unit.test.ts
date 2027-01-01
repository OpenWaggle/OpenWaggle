import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { discoverChangeRequestTemplatesAndConventions } from '../change-request-templates'
import { discoverWritingConventions } from '../change-request-writing-conventions'

/*
 * Reading a repository's templates must stay inside the repository (#702 story 70): a template or
 * a directory that is a symlink out, a file too big to read, and a root that is gone all yield
 * nothing rather than a read outside the checkout or a throw.
 */

const MEBIBYTE = 1_024 * 1_024
const tempDirs: string[] = []

async function repoWith(files: Record<string, string>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ow-pr-templates-safety-'))
  tempDirs.push(dir)
  for (const [relative, content] of Object.entries(files)) {
    const full = path.join(dir, relative)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, content, 'utf8')
  }
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('template discovery containment and bounds', () => {
  it('ignores a .github directory that is a symlink to a folder outside the repository', async () => {
    const outside = await repoWith({ 'pull_request_template.md': 'TOP SECRET' })
    const repo = await repoWith({ 'README.md': '# Widgets' })
    await symlink(outside, path.join(repo, '.github'))

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.templates).toEqual([])
  })

  it('ignores a template directory entry that links to a file outside the repository', async () => {
    const outside = await repoWith({ 'secret.md': 'TOP SECRET' })
    const repo = await repoWith({ '.github/PULL_REQUEST_TEMPLATE/safe.md': '## Safe' })
    await symlink(
      path.join(outside, 'secret.md'),
      path.join(repo, '.github/PULL_REQUEST_TEMPLATE/leak.md'),
    )

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.templates.map((template) => template.path)).toEqual([
      '.github/PULL_REQUEST_TEMPLATE/safe.md',
    ])
  })

  it('keeps a symlink that stays inside the repository and reads it once', async () => {
    const repo = await repoWith({ 'docs/shared.md': '## Shared' })
    await mkdir(path.join(repo, '.github'), { recursive: true })
    await symlink(
      path.join(repo, 'docs/shared.md'),
      path.join(repo, '.github/pull_request_template.md'),
    )
    await symlink(
      path.join(repo, 'docs/shared.md'),
      path.join(repo, 'docs/pull_request_template.md'),
    )

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.templates.map((template) => template.path)).toEqual([
      '.github/pull_request_template.md',
    ])
  })

  it('skips a template over the read cap and keeps its siblings', async () => {
    const repo = await repoWith({
      '.github/PULL_REQUEST_TEMPLATE/huge.md': `## Huge\n${'a'.repeat(MEBIBYTE + 1)}`,
      '.github/PULL_REQUEST_TEMPLATE/small.md': '## Small',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.templates.map((template) => template.path)).toEqual([
      '.github/PULL_REQUEST_TEMPLATE/small.md',
    ])
  })

  it('matches the standard names and folders whatever their case', async () => {
    const repo = await repoWith({
      '.GitHub/Pull_Request_Template/Bug_Fix.MD': '## Bug',
      'DOCS/Pull_Request_Template.md': '## Docs default',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result.templates.map((template) => template.name)).toEqual(['Default', 'Bug Fix'])
    expect(result.templates[0]?.isDefault).toBe(true)
  })

  it('reads TanStack Source templates from its own directory before .github', async () => {
    const repo = await repoWith({
      '.source/PULL_REQUEST_TEMPLATE/feature.md': '## Source feature',
      '.github/pull_request_template.md': '## GitHub default',
    })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'tanstack-source')

    expect(result.templates.map((template) => template.path)).toEqual([
      '.source/PULL_REQUEST_TEMPLATE/feature.md',
    ])
  })

  it('answers no templates for a repository root that does not exist', async () => {
    const repo = await repoWith({})
    await rm(repo, { recursive: true, force: true })

    const result = await discoverChangeRequestTemplatesAndConventions(repo, 'github')

    expect(result).toEqual({ templates: [] })
  })

  it('answers no templates when the repository root is a file', async () => {
    const repo = await repoWith({ 'notes.txt': 'not a directory' })

    const result = await discoverChangeRequestTemplatesAndConventions(
      path.join(repo, 'notes.txt'),
      'github',
    )

    expect(result).toEqual({ templates: [] })
  })

  it.each([['CONTRIBUTING.md'], ['AGENTS.md']])(
    'refuses a %s that is a symlink to a file outside the repository',
    async (name) => {
      const outside = await repoWith({
        'secret.md': '## Pull Requests\n\nUse Conventional Commits and TOP SECRET details.',
      })
      const repo = await repoWith({ 'README.md': '# Widgets' })
      await symlink(path.join(outside, 'secret.md'), path.join(repo, name))

      expect(await discoverWritingConventions(await realpath(repo))).toBeUndefined()
    },
  )

  it('cuts a template at a line break, never inside a multibyte character, and leaves no marker', async () => {
    // Each line is 151 bytes, and 65,536 is not a multiple of 151 or of 3.
    const repo = await repoWith({
      '.github/pull_request_template.md': `## Summary\n${`${'€'.repeat(50)}\n`.repeat(1_000)}`,
    })

    const [template] = (await discoverChangeRequestTemplatesAndConventions(repo, 'github'))
      .templates

    const body = template?.body ?? ''
    const bytes = new TextEncoder().encode(body).byteLength
    expect(body).not.toContain('[truncated]')
    expect(body).not.toContain('\uFFFD')
    expect(bytes).toBeLessThanOrEqual(64 * 1_024)
    expect(bytes).toBeGreaterThan(64 * 1_024 - 151)
    expect(
      body
        .split('\n')
        .slice(1)
        .every((line) => line === '€'.repeat(50)),
    ).toBe(true)
  })

  it('keeps most of a template whose only early line break is after a short header', async () => {
    const repo = await repoWith({
      '.github/pull_request_template.md': `## T\n${'a'.repeat(70_000)}`,
    })

    const [template] = (await discoverChangeRequestTemplatesAndConventions(repo, 'github'))
      .templates

    const bytes = new TextEncoder().encode(template?.body ?? '').byteLength
    expect(bytes).toBe(64 * 1_024)
    expect(template?.body.startsWith('## T\naaaa')).toBe(true)
  })

  it.each([
    [32_767, 64 * 1_024],
    [32_768, 32_768],
  ])('with its last line break at index %i keeps %i bytes', async (lineBreakIndex, kept) => {
    // A break keeping under half the limit (index 32,767) is passed over for the last character;
    // one at index 32,768 keeps exactly half and is taken.
    const repo = await repoWith({
      '.github/pull_request_template.md': `${'a'.repeat(lineBreakIndex)}\n${'a'.repeat(40_000)}`,
    })

    const [template] = (await discoverChangeRequestTemplatesAndConventions(repo, 'github'))
      .templates

    expect(new TextEncoder().encode(template?.body ?? '').byteLength).toBe(kept)
  })

  it('cuts a template with no line break at the last whole character', async () => {
    // 65,536 is not a multiple of 3, so the byte cap falls inside a three-byte character.
    const repo = await repoWith({
      '.github/pull_request_template.md': '€'.repeat(30_000),
    })

    const [template] = (await discoverChangeRequestTemplatesAndConventions(repo, 'github'))
      .templates

    const body = template?.body ?? ''
    expect(body).not.toContain('\uFFFD')
    expect(new TextEncoder().encode(body).byteLength).toBeGreaterThan(64 * 1_024 - 4)
    expect(new TextEncoder().encode(body).byteLength).toBeLessThanOrEqual(64 * 1_024)
    expect(body).toBe('€'.repeat(body.length))
  })
})
