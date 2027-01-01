import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PROJECT_ICON_MAX_BYTES } from '../../../domain/project-icon/project-icon-locations'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { findProjectIconFile } from '../project-icon-files'
import { readProjectGitHubOwner } from '../project-git-origin'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const ICO = Buffer.from([0, 0, 1, 0, 1, 0])
const SVG = (label: string) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><title>${label}</title></svg>`)

function dataUrlOf(mime: string, bytes: Buffer) {
  return `data:${mime};base64,${bytes.toString('base64')}`
}

async function project(files: Readonly<Record<string, Buffer | string>>) {
  const root = await temporaryTestDirectory('ow-project-icon-')
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(root, ...relative.split('/'))
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, content)
  }
  return root
}

function find(root: string) {
  return runPlatformEffect(findProjectIconFile(root))
}

describe('project icon discovery order', () => {
  it('prefers an icon a page declares over a favicon file', async () => {
    const root = await project({
      'index.html': '<html><head><link rel="icon" href="/brand.png"></head></html>',
      'public/brand.png': PNG,
      'favicon.svg': SVG('favicon'),
    })

    expect(await find(root)).toBe(dataUrlOf('image/png', PNG))
  })

  it.each([
    ['rel="shortcut icon"', 'shortcut icon'],
    ['rel="apple-touch-icon"', 'apple-touch-icon'],
  ])('reads a page link with %s', async (_label, rel) => {
    const root = await project({
      'public/index.html': `<head><link rel="${rel}" href="./mark.png"></head>`,
      'public/mark.png': PNG,
    })

    expect(await find(root)).toBe(dataUrlOf('image/png', PNG))
  })

  it('reads a page link in src/index.html relative to that folder', async () => {
    const root = await project({
      'src/index.html': '<head><link rel="icon" href="assets/mark.svg"></head>',
      'src/assets/mark.svg': SVG('mark'),
    })

    expect(await find(root)).toBe(dataUrlOf('image/svg+xml', SVG('mark')))
  })

  it('reads an inline data: icon a page declares', async () => {
    const inline = dataUrlOf('image/png', PNG)
    const root = await project({
      'index.html': `<head><link rel="icon" href="${inline}"></head>`,
    })

    expect(await find(root)).toBe(inline)
  })

  it('reads the icons of a web manifest, taking the size nearest 64 px', async () => {
    const small = Buffer.concat([PNG, Buffer.from('small')])
    const root = await project({
      'public/site.webmanifest': JSON.stringify({
        icons: [
          { src: 'icons/16.png', sizes: '16x16' },
          { src: 'icons/96.png', sizes: '96x96' },
          { src: 'icons/512.png', sizes: '512x512' },
        ],
      }),
      'public/icons/16.png': small,
      'public/icons/96.png': PNG,
      'public/icons/512.png': Buffer.concat([PNG, Buffer.from('large')]),
    })

    expect(await find(root)).toBe(dataUrlOf('image/png', PNG))
  })

  it('skips a manifest that is not JSON and goes on to framework locations', async () => {
    const root = await project({
      'manifest.json': '{ not json',
      'static/favicon.ico': ICO,
    })

    expect(await find(root)).toBe(dataUrlOf('image/x-icon', ICO))
  })

  it.each([
    ['favicon.svg', 'image/svg+xml'],
    ['public/favicon.png', 'image/png'],
    ['static/favicon.ico', 'image/x-icon'],
    ['app/favicon.ico', 'image/x-icon'],
    ['src/app/favicon.png', 'image/png'],
    ['assets/favicon.svg', 'image/svg+xml'],
    ['app/icon.png', 'image/png'],
    ['src/app/apple-icon.png', 'image/png'],
    ['build/icon.png', 'image/png'],
    ['resources/icon.png', 'image/png'],
    ['.github/logo.svg', 'image/svg+xml'],
    ['.github/icon.png', 'image/png'],
  ])('finds %s', async (file, mime) => {
    const bytes = mime === 'image/svg+xml' ? SVG(file) : mime === 'image/x-icon' ? ICO : PNG
    const root = await project({ [file]: bytes })

    expect(await find(root)).toBe(dataUrlOf(mime, bytes))
  })

  it('looks in the framework locations in order', async () => {
    const root = await project({
      'build/icon.png': PNG,
      'public/favicon.ico': ICO,
      '.github/logo.svg': SVG('github'),
    })

    expect(await find(root)).toBe(dataUrlOf('image/x-icon', ICO))
  })

  it.each([
    ['apps/web/public/favicon.ico', 'image/x-icon'],
    ['packages/ui/favicon.svg', 'image/svg+xml'],
    ['website/public/favicon.png', 'image/png'],
  ])('finds %s one level down in a monorepo', async (file, mime) => {
    const bytes = mime === 'image/svg+xml' ? SVG(file) : mime === 'image/x-icon' ? ICO : PNG
    const root = await project({ [file]: bytes })

    expect(await find(root)).toBe(dataUrlOf(mime, bytes))
  })

  it('reads a page declared in a monorepo package', async () => {
    const root = await project({
      'apps/web/index.html': '<head><link rel="icon" href="/logo.png"></head>',
      'apps/web/public/logo.png': PNG,
    })

    expect(await find(root)).toBe(dataUrlOf('image/png', PNG))
  })

  it('prefers the project root to a monorepo package', async () => {
    const root = await project({
      'build/icon.png': PNG,
      'apps/web/public/favicon.ico': ICO,
    })

    expect(await find(root)).toBe(dataUrlOf('image/png', PNG))
  })

  it('does not look two levels down', async () => {
    const root = await project({ 'apps/web/nested/favicon.ico': ICO })

    expect(await find(root)).toBeNull()
  })

  it('gives nothing for a folder with no icon', async () => {
    const root = await project({ 'README.md': '# hello' })

    expect(await find(root)).toBeNull()
  })

  it('gives nothing for a folder that does not exist', async () => {
    const root = await project({})

    expect(await find(path.join(root, 'missing'))).toBeNull()
  })
})

describe('project icon file limits', () => {
  it('skips a file over the size limit and takes the next candidate', async () => {
    const huge = Buffer.concat([PNG, Buffer.alloc(PROJECT_ICON_MAX_BYTES)])
    const root = await project({ 'favicon.png': huge, 'public/favicon.ico': ICO })

    expect(await find(root)).toBe(dataUrlOf('image/x-icon', ICO))
  })

  it('takes a file just under the size limit', async () => {
    const large = Buffer.concat([PNG, Buffer.alloc(PROJECT_ICON_MAX_BYTES - PNG.length)])
    const root = await project({ 'favicon.png': large })

    expect(await find(root)).toBe(dataUrlOf('image/png', large))
  })

  it('skips a file whose bytes are not an image', async () => {
    const root = await project({
      'favicon.svg': '<html>login</html>',
      'favicon.png': 'not a png',
      'public/favicon.ico': ICO,
    })

    expect(await find(root)).toBe(dataUrlOf('image/x-icon', ICO))
  })

  it('skips an SVG that carries a script', async () => {
    const root = await project({
      'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      'public/favicon.png': PNG,
    })

    expect(await find(root)).toBe(dataUrlOf('image/png', PNG))
  })

  it('never follows a reference out of the project', async () => {
    const outer = await project({ 'secret.png': PNG, 'inner/index.html': '' })
    await fs.writeFile(
      path.join(outer, 'inner', 'index.html'),
      '<head><link rel="icon" href="../secret.png"></head>',
    )

    expect(await find(path.join(outer, 'inner'))).toBeNull()
  })

  // Regression: a hostile repository could make one lookup read without limit (PR #825 review).
  it.each([
    [3, 'finds the icon after a few large files that are not images', true],
    [20, 'stops reading once one lookup has read its byte budget', false],
  ])('with %i large packages, %s', async (junkPackages, _case, found) => {
    const junk = Buffer.alloc(PROJECT_ICON_MAX_BYTES - 1, 0x61)
    const files: Record<string, Buffer> = { 'packages/z/favicon.svg': SVG('last') }
    for (let index = 0; index < junkPackages; index += 1) {
      files[`packages/a${String(index).padStart(2, '0')}/favicon.png`] = junk
    }
    const root = await project(files)

    expect(await find(root)).toBe(found ? dataUrlOf('image/svg+xml', SVG('last')) : null)
  })
})

describe('project Git origin owner', () => {
  it('reads the owner from .git/config', async () => {
    const root = await project({
      '.git/config': '[remote "origin"]\n\turl = git@github.com:OpenWaggle/OpenWaggle.git\n',
    })

    expect(await runPlatformEffect(readProjectGitHubOwner(root))).toBe('OpenWaggle')
  })

  it('reads the config of the main repository from a linked worktree', async () => {
    const main = await project({
      '.git/config': '[remote "origin"]\n\turl = https://github.com/some-org/repo.git\n',
      '.git/worktrees/feature/commondir': '../..\n',
    })
    const worktree = await project({
      '.git': `gitdir: ${path.join(main, '.git', 'worktrees', 'feature')}\n`,
    })

    expect(await runPlatformEffect(readProjectGitHubOwner(worktree))).toBe('some-org')
  })

  it.each([
    ['another host', '[remote "origin"]\n\turl = git@gitlab.com:group/repo.git\n'],
    ['no origin', '[core]\n\tbare = false\n'],
  ])('gives nothing for %s', async (_label, config) => {
    const root = await project({ '.git/config': config })

    expect(await runPlatformEffect(readProjectGitHubOwner(root))).toBeNull()
  })

  it('gives nothing for a folder that is not a repository', async () => {
    const root = await project({})

    expect(await runPlatformEffect(readProjectGitHubOwner(root))).toBeNull()
  })
})
