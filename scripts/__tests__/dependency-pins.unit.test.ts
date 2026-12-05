import { describe, expect, it } from 'vitest'
import { cachedLatest, latestDistTag } from '../check-dependency-pins'
import type { RegistryClient } from '../check-provenance-downgrade'
import { changedPins, type ManifestPin, manifestPins, pinViolations } from '../dependency-pins/pins'

function pin(name: string, spec: string, overrides: Partial<ManifestPin> = {}) {
  return {
    package: name,
    spec,
    manifest: 'package.json',
    section: 'dependencies',
    ...overrides,
  } satisfies ManifestPin
}

function line(name: string, version: string, at = 1) {
  return { package: name, pin: version, held: 'Held', unblockedBy: 'Later', line: at }
}

function latestOf(versions: Record<string, string>) {
  const asked: string[] = []
  const latest = async (name: string) => {
    asked.push(name)
    return versions[name]
  }
  return { asked, latest }
}

describe('manifestPins', () => {
  it('reads pinned sections, overrides and catalogs, not peers', () => {
    const manifest = JSON.stringify({
      dependencies: { zod: '4.6.5', '@openwaggle/waggle-core': 'workspace:*' },
      devDependencies: { vitest: '4.1.11' },
      optionalDependencies: { '@img/sharp-linux-x64': '0.35.4' },
      peerDependencies: { react: '^19.0.0' },
      overrides: {
        sharp: '0.35.5',
        '@sentry/bundler-plugins': { glob: '14.0.6' },
        // Vulnerability floors accept later patches on purpose: not pins.
        'js-yaml@^4': '^4.3.2',
        qs: '^6.16.0',
      },
      workspaces: {
        packages: ['packages/*'],
        catalog: { tsx: '4.23.13' },
        catalogs: { 'pi-runtime': { '@earendil-works/pi-ai': '1.4.0' } },
      },
    })
    expect(manifestPins('package.json', manifest)).toEqual([
      pin('zod', '4.6.5'),
      pin('@openwaggle/waggle-core', 'workspace:*'),
      pin('vitest', '4.1.11', { section: 'devDependencies' }),
      pin('@img/sharp-linux-x64', '0.35.4', { section: 'optionalDependencies' }),
      pin('sharp', '0.35.5', { section: 'overrides' }),
      pin('glob', '14.0.6', { section: 'overrides:@sentry/bundler-plugins' }),
      pin('tsx', '4.23.13', { section: 'catalog:default' }),
      pin('@earendil-works/pi-ai', '1.4.0', { section: 'catalog:pi-runtime' }),
    ])
  })
})

describe('changedPins', () => {
  it('returns added and changed specs, skipping references', () => {
    const before = [pin('zod', '4.6.5'), pin('ws', '8.21.3')]
    const after = [
      pin('zod', '4.6.7'),
      pin('ws', '8.21.3'),
      pin('ms', '2.1.3'),
      pin('ws', '8.21.3', { manifest: 'website/package.json' }),
      pin('@openwaggle/extension-sdk', 'workspace:^'),
      pin('typebox', 'catalog:pi-extension-host'),
    ]
    expect(changedPins(before, after)).toEqual([
      pin('zod', '4.6.7'),
      pin('ms', '2.1.3'),
      pin('ws', '8.21.3', { manifest: 'website/package.json' }),
    ])
  })
})

describe('pinViolations', () => {
  it('passes a changed pin at latest or with a matching line', async () => {
    const { asked, latest } = latestOf({ zod: '4.6.7' })
    const changed = [pin('zod', '4.6.7'), pin('node-pty', '1.1.0')]
    const violations = await pinViolations({
      changed,
      all: changed,
      lines: [line('node-pty', '1.1.0')],
      latest,
    })
    expect(violations).toEqual([])
    expect(asked).toEqual(['zod'])
  })

  it('needs a line for the new version of a pin behind latest', async () => {
    const { latest } = latestOf({ electron: '45.2.3' })
    const changed = [pin('electron', '43.3.0', { section: 'devDependencies' })]
    const violations = await pinViolations({
      changed,
      all: changed,
      lines: [line('electron', '43.2.0', 12)],
      latest,
    })
    expect(violations).toEqual([
      {
        package: 'electron',
        manifest: 'DEPENDENCIES.md',
        line: 12,
        kind: 'stale-line',
        message:
          'the line pins `electron@43.2.0` but the manifests pin `43.3.0`; update or remove the line',
      },
      {
        package: 'electron',
        manifest: 'package.json',
        line: 1,
        kind: 'missing-line',
        message:
          '`electron` `43.3.0` in devDependencies is not the latest release (`45.2.3`); add a DEPENDENCIES.md line for `electron@43.3.0`',
      },
    ])
  })

  it('reports unknown lines, ranges and an unreachable registry', async () => {
    const { asked, latest } = latestOf({})
    const changed = [pin('ws', '^8.21.3'), pin('ms', '2.1.3')]
    const violations = await pinViolations({
      changed,
      all: [...changed, pin('typebox', 'catalog:pi-extension-host')],
      lines: [line('typebox', '1.3.27', 4), line('left-pad', '1.3.0', 5)],
      latest,
    })
    expect(violations.map((entry) => [entry.kind, entry.package, entry.line])).toEqual([
      ['unknown-line', 'typebox', 4],
      ['unknown-line', 'left-pad', 5],
      ['not-exact', 'ws', 1],
      ['latest-unknown', 'ms', 1],
    ])
    expect(asked).toEqual(['ms'])
  })

  it('checks lines offline when nothing changed', async () => {
    const violations = await pinViolations({
      changed: [],
      all: [pin('zod', '4.6.5')],
      lines: [line('zod', '4.6.5')],
      latest: () => Promise.reject(new Error('no network')),
    })
    expect(violations).toEqual([])
  })
})

describe('GitHub commit pins', () => {
  const SHA = '40f52630c7c013a1b5784101681414d6d959f9ff'
  const SPEC = `github:OpenWaggle/web-access#${SHA}`
  const NAME = '@openwaggle/web-access'
  const noRegistry = () => Promise.reject(new Error('a GitHub pin has no registry release'))

  it('passes a GitHub commit pin that has its line, without asking the registry', async () => {
    const changed = [pin(NAME, SPEC)]
    const violations = await pinViolations({
      changed,
      all: changed,
      lines: [line(NAME, SPEC)],
      latest: noRegistry,
    })
    expect(violations).toEqual([])
  })

  it('needs a line for a GitHub commit pin whether or not it changed', async () => {
    const unchanged = await pinViolations({
      changed: [],
      all: [pin(NAME, SPEC)],
      lines: [],
      latest: noRegistry,
    })
    const added = await pinViolations({
      changed: [pin(NAME, SPEC)],
      all: [pin(NAME, SPEC)],
      lines: [],
      latest: noRegistry,
    })
    const finding = {
      package: NAME,
      manifest: 'package.json',
      line: 1,
      kind: 'missing-line',
      message: `\`${NAME}\` \`${SPEC}\` in dependencies is a GitHub commit pin; add a DEPENDENCIES.md line for \`${NAME}@${SPEC}\` (docs/dependency-updates.md)`,
    }
    expect(unchanged).toEqual([finding])
    expect(added).toEqual([finding])
  })

  it('reports a line left behind when the pin moves to another commit', async () => {
    const moved = `github:OpenWaggle/web-access#${'1'.repeat(40)}`
    const violations = await pinViolations({
      changed: [pin(NAME, moved)],
      all: [pin(NAME, moved)],
      lines: [line(NAME, SPEC, 7)],
      latest: noRegistry,
    })
    expect(violations.map((entry) => [entry.kind, entry.manifest, entry.line])).toEqual([
      ['stale-line', 'DEPENDENCIES.md', 7],
      ['missing-line', 'package.json', 1],
    ])
  })

  it('reports GitHub branches, tags, short SHAs and ranges as not exact', async () => {
    const changed = [
      pin('branch', 'github:OpenWaggle/web-access#openwaggle'),
      pin('tag', 'github:OpenWaggle/web-access#v0.48.0'),
      pin('short-sha', 'github:OpenWaggle/web-access#40f5263'),
      pin('range', 'github:OpenWaggle/web-access#semver:^0.48.0'),
      pin('git-url', `git+https://github.com/OpenWaggle/web-access.git#${SHA}`),
    ]
    const violations = await pinViolations({
      changed,
      all: changed,
      lines: changed.map((entry) => line(entry.package, entry.spec)),
      latest: noRegistry,
    })
    expect(violations.map((entry) => [entry.kind, entry.package])).toEqual(
      changed.map((entry) => ['not-exact', entry.package]),
    )
  })
})

describe('cachedLatest', () => {
  const NOW = 1_800_000_000_000

  /** Packuments by package name. */
  function client(documents: Readonly<Record<string, object>>) {
    const fetched: string[] = []
    const registry: RegistryClient = {
      async fetchPackument(name) {
        fetched.push(name)
        if (!(name in documents)) throw new Error(`offline: ${name}`)
        return documents[name]
      },
    }
    return { fetched, registry }
  }

  it('reads dist-tags.latest once and caches it', async () => {
    const { fetched, registry } = client({ zod: { 'dist-tags': { latest: '4.6.7' } } })
    const cache = {}
    const latest = cachedLatest({ cache, client: registry, now: NOW })
    expect(await Promise.all([latest('zod'), latest('zod')])).toEqual(['4.6.7', '4.6.7'])
    expect(fetched).toEqual(['zod'])
    expect(cache).toEqual({ zod: { latest: '4.6.7', checkedAt: NOW } })
  })

  it('answers undefined offline and refetches an expired entry', async () => {
    const { fetched, registry } = client({ ws: { 'dist-tags': { latest: '8.22.2' } } })
    const cache = { ws: { latest: '8.21.0', checkedAt: 0 } }
    const latest = cachedLatest({ cache, client: registry, now: NOW })
    expect(await latest('ws')).toBe('8.22.2')
    expect(await latest('ms')).toBeUndefined()
    expect(fetched).toEqual(['ws', 'ms'])
    expect(latestDistTag({ 'dist-tags': {} })).toBeUndefined()
  })
})
