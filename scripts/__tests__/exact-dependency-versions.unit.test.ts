import { describe, expect, it } from 'vitest'
import { collectExactDependencyVersionViolations } from '../standards/exact-dependency-versions'

describe('exact dependency versions', () => {
  const manifest = (sections: Record<string, Record<string, string>>) => JSON.stringify(sections)

  it('accepts exact versions, prereleases, catalogs, and workspace links', () => {
    const contents = manifest({
      dependencies: {
        effect: '3.19.0',
        '@earendil-works/pi-ai': 'catalog:pi-runtime',
        '@openwaggle/waggle-core': 'workspace:^',
      },
      devDependencies: { electron: '39.0.0-beta.3' },
    })

    expect(collectExactDependencyVersionViolations('package.json', contents)).toEqual([])
    expect(
      collectExactDependencyVersionViolations('packages/pi-waggle/package.json', contents),
    ).toEqual([])
  })

  it('accepts a GitHub dependency pinned to a full commit SHA', () => {
    const contents = manifest({
      dependencies: {
        '@openwaggle/web-access':
          'github:OpenWaggle/web-access#40f52630c7c013a1b5784101681414d6d959f9ff',
      },
    })

    expect(collectExactDependencyVersionViolations('package.json', contents)).toEqual([])
  })

  it('reports GitHub branches, tags, short SHAs, ranges and every other git spec', () => {
    const sha = '40f52630c7c013a1b5784101681414d6d959f9ff'
    const specs = {
      branch: 'github:OpenWaggle/web-access#openwaggle',
      tag: 'github:OpenWaggle/web-access#v0.48.0',
      'short-sha': 'github:OpenWaggle/web-access#40f5263',
      'long-sha': `github:OpenWaggle/web-access#${sha}0`,
      'upper-sha': `github:OpenWaggle/web-access#${sha.toUpperCase()}`,
      range: 'github:OpenWaggle/web-access#semver:^0.48.0',
      'default-branch': 'github:OpenWaggle/web-access',
      shorthand: `OpenWaggle/web-access#${sha}`,
      'git-url': `git+https://github.com/OpenWaggle/web-access.git#${sha}`,
      'other-host': `gitlab:OpenWaggle/web-access#${sha}`,
      tarball: `https://github.com/OpenWaggle/web-access/archive/${sha}.tar.gz`,
    }

    expect(
      collectExactDependencyVersionViolations(
        'package.json',
        manifest({ dependencies: specs }),
      ).map((violation) => violation.detail),
    ).toEqual(Object.entries(specs).map(([name, spec]) => `${name}: ${spec}`))
  })

  it('reports caret, tilde, and open ranges in every installed section', () => {
    const contents = manifest({
      dependencies: { lexical: '^0.30.0' },
      devDependencies: { vitest: '~4.1.0' },
      optionalDependencies: { 'dmg-license': '*' },
    })

    expect(
      collectExactDependencyVersionViolations('website/package.json', contents).map(
        (violation) => violation.detail,
      ),
    ).toEqual(['lexical: ^0.30.0', 'vitest: ~4.1.0', 'dmg-license: *'])
  })

  it('requires exact versions in the default and named workspace catalogs', () => {
    const rootManifest = JSON.stringify({
      workspaces: {
        packages: ['packages/*'],
        catalog: { zod: '^4.0.0' },
        catalogs: {
          'pi-runtime': { '@earendil-works/pi-ai': '1.4.0', '@earendil-works/pi-tui': '~1.4.0' },
        },
      },
      overrides: { qs: '^6.16.0' },
    })

    expect(
      collectExactDependencyVersionViolations('package.json', rootManifest).map(
        (violation) => violation.detail,
      ),
    ).toEqual(['zod: ^4.0.0', '@earendil-works/pi-tui: ~1.4.0'])
    expect(
      collectExactDependencyVersionViolations('packages/pi-waggle/package.json', rootManifest),
    ).toEqual([])
  })

  it('leaves peer ranges and fixture packages alone', () => {
    expect(
      collectExactDependencyVersionViolations(
        'packages/extension-react/package.json',
        manifest({ peerDependencies: { react: '^19.0.0' } }),
      ),
    ).toEqual([])
    expect(
      collectExactDependencyVersionViolations(
        'fixtures/extensions/openwaggle-reload-qa/package.json',
        manifest({ dependencies: { react: '^19.0.0' } }),
      ),
    ).toEqual([])
  })
})
