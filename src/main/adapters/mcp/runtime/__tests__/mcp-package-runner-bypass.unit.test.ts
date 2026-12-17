import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PACKAGE_BIN_UNPINNED_TTL_MS } from '../mcp-package-runner-bins'
import { PackageRunnerBypass } from '../mcp-package-runner-bypass'
import { packageBinPath, parsePackageRunnerCommand } from '../mcp-package-runner-launch'
import { PACKAGE_RUNNER_PROBE_SCRIPT, type PackageRunnerProbe } from '../mcp-package-runner-probe'
import {
  launchInput,
  memoryStore,
  removeScratchDirectories,
  runnerCache,
} from './package-runner-fixtures'

afterEach(removeScratchDirectories)

describe('package runner parsing (D1.2)', () => {
  it('reads npx, npm exec, pnpm dlx and bunx launches', async () => {
    expect(
      await parsePackageRunnerCommand('npx', ['-y', 'figma-developer-mcp', '--stdio']),
    ).toEqual({
      runner: 'npx',
      packageSpec: 'figma-developer-mcp',
      packageName: 'figma-developer-mcp',
      binName: undefined,
      serverArgs: ['--stdio'],
      pinned: false,
    })
    expect(
      await parsePackageRunnerCommand('/usr/local/bin/npx', ['mcp-remote@0.1.37', 'https://x']),
    ).toMatchObject({
      packageName: 'mcp-remote',
      pinned: true,
      serverArgs: ['https://x'],
    })
    expect(
      await parsePackageRunnerCommand('npm', [
        'exec',
        '--yes',
        '--package=@playwright/mcp@latest',
        '--',
        'mcp-server-playwright',
      ]),
    ).toMatchObject({
      runner: 'npm-exec',
      packageName: '@playwright/mcp',
      binName: 'mcp-server-playwright',
      serverArgs: [],
    })
    expect(
      await parsePackageRunnerCommand('pnpm', ['dlx', 'chrome-devtools-mcp@latest']),
    ).toMatchObject({
      runner: 'pnpm-dlx',
      packageName: 'chrome-devtools-mcp',
    })
    expect(await parsePackageRunnerCommand('bunx', ['--silent', 'pkg@1.2.3'])).toMatchObject({
      runner: 'bunx',
      pinned: true,
    })
  })

  it('keeps the runner for forms a direct spawn would not reproduce', async () => {
    expect(await parsePackageRunnerCommand('node', ['server.js'])).toBeUndefined()
    expect(await parsePackageRunnerCommand('npx', ['-p', 'a', '-p', 'b', 'cmd'])).toBeUndefined()
    expect(await parsePackageRunnerCommand('npx', ['-c', 'echo hi'])).toBeUndefined()
    expect(await parsePackageRunnerCommand('npx', ['github:owner/repo'])).toBeUndefined()
    expect(await parsePackageRunnerCommand('npx', ['./local-server'])).toBeUndefined()
    expect(
      await parsePackageRunnerCommand('npx', ['--registry', 'https://r', 'pkg']),
    ).toBeUndefined()
    expect(await parsePackageRunnerCommand('npm', ['install', 'pkg'])).toBeUndefined()
    expect(await parsePackageRunnerCommand('npx', ['-y'])).toBeUndefined()
  })

  it('reads the package name of a local `file:` folder from its package.json', async () => {
    const cache = runnerCache('local-fixture')
    const folder = path.join(path.dirname(cache.binDirectory), 'local-fixture')
    const cwd = path.dirname(folder)
    expect(
      await parsePackageRunnerCommand('npx', ['-y', 'file:./local-fixture', 'atlassian'], cwd),
    ).toMatchObject({
      packageSpec: 'file:./local-fixture',
      packageName: 'local-fixture',
      serverArgs: ['atlassian'],
      pinned: false,
    })
    expect(await parsePackageRunnerCommand('npx', ['-y', 'file:./missing'], cwd)).toBeUndefined()
    expect(await parsePackageRunnerCommand('npx', ['-y', 'file:./local-fixture'])).toBeUndefined()
  })

  it('picks the bin npm would run', () => {
    expect(packageBinPath({ bin: 'cli.js' }, '@s/tool', undefined)).toBe('cli.js')
    expect(packageBinPath({ bin: { only: 'a.js' } }, 'tool', undefined)).toBe('a.js')
    expect(packageBinPath({ bin: { other: 'a.js', tool: 'b.js' } }, '@s/tool', undefined)).toBe(
      'b.js',
    )
    expect(packageBinPath({ bin: { a: 'a.js', b: 'b.js' } }, 'tool', undefined)).toBeUndefined()
    expect(packageBinPath({ bin: { a: 'a.js', b: 'b.js' } }, 'tool', 'b')).toBe('b.js')
  })
})

describe('package runner bypass (D1.2)', () => {
  it('launches through the runner once, then spawns the resolved bin with the runner’s PATH', async () => {
    const cache = runnerCache()
    const probes: Parameters<PackageRunnerProbe>[0][] = []
    const bypass = new PackageRunnerBypass({
      store: memoryStore(),
      probe: async (input) => {
        probes.push(input)
        return JSON.stringify({
          path: `${cache.binDirectory}${path.delimiter}/usr/bin`,
          node: '/opt/node',
        })
      },
    })

    expect(bypass.launch(launchInput)).toEqual(launchInput)
    await bypass.settled()
    expect(probes).toEqual([
      {
        command: 'npx',
        args: [
          '--yes',
          '--package=@scope/server@latest',
          '--',
          'node',
          PACKAGE_RUNNER_PROBE_SCRIPT,
        ],
        cwd: '/work',
        env: { PATH: '/usr/bin' },
      },
    ])

    // `/opt/node` does not exist here: a direct launch needs its files, so it stays on the runner.
    expect(bypass.launch(launchInput).command).toBe('npx')
  })

  it('spawns node with the bin script when its files exist, and re-resolves a stale tag', async () => {
    const cache = runnerCache()
    let now = 1_000
    const store = memoryStore()
    const bypass = new PackageRunnerBypass({
      store,
      now: () => now,
      probe: async () => JSON.stringify({ path: cache.binDirectory, node: process.execPath }),
    })
    bypass.launch(launchInput)
    await bypass.settled()

    expect(bypass.launch(launchInput)).toEqual({
      ...launchInput,
      command: process.execPath,
      args: [cache.script, '--port', '9'],
      env: { PATH: `${cache.binDirectory}${path.delimiter}/usr/bin` },
    })
    // A new Host reads the saved resolution.
    const next = new PackageRunnerBypass({ store, now: () => now, probe: async () => '' })
    await next.prepare(launchInput, 0)
    expect(next.launch(launchInput).command).toBe(process.execPath)

    now += PACKAGE_BIN_UNPINNED_TTL_MS
    expect(bypass.launch(launchInput).command).toBe('npx')
    // Settings' check always uses the runner.
    await bypass.settled()
    expect(bypass.launch(launchInput, { refresh: true }).command).toBe('npx')
  })

  it('keeps the runner when the probe fails or finds no bin', async () => {
    const failures: unknown[] = []
    const bypass = new PackageRunnerBypass({
      store: memoryStore(),
      probe: async () => {
        throw new Error('offline')
      },
      onProbeFailed: (error) => failures.push(error),
    })
    bypass.launch(launchInput)
    await bypass.settled()
    expect(bypass.launch(launchInput).command).toBe('npx')
    expect(failures).toHaveLength(1)

    const cache = runnerCache('@scope/server', { a: 'a.js', b: 'b.js' })
    const ambiguous = new PackageRunnerBypass({
      store: memoryStore(),
      probe: async () => JSON.stringify({ path: cache.binDirectory, node: process.execPath }),
    })
    ambiguous.launch(launchInput)
    await ambiguous.settled()
    expect(ambiguous.launch(launchInput).command).toBe('npx')
  })
})

describe('package runner bin before the first spawn (D1.2, cold wave)', () => {
  it('resolves once for every folder, so even the first spawn skips the runner', async () => {
    const cache = runnerCache()
    let probes = 0
    const bypass = new PackageRunnerBypass({
      store: memoryStore(),
      probe: async () => {
        probes += 1
        return JSON.stringify({ path: cache.binDirectory, node: process.execPath })
      },
    })
    const worktrees = ['/work/a', '/work/b', '/work/c'].map((cwd) => ({ ...launchInput, cwd }))

    await Promise.all(worktrees.map((input) => bypass.prepare(input, 5_000)))

    expect(probes).toBe(1)
    for (const input of worktrees) expect(bypass.launch(input).command).toBe(process.execPath)
  })

  it('gives up waiting after the bound and keeps the runner for that spawn', async () => {
    const bypass = new PackageRunnerBypass({
      store: memoryStore(),
      probe: () => new Promise<string>(() => undefined),
    })
    const started = Date.now()
    await bypass.prepare(launchInput, 30)
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(bypass.launch(launchInput).command).toBe('npx')
  })

  it('leaves a package installed in the project to the runner, which uses that copy', async () => {
    const project = runnerCache('@scope/server')
    const cwd = path.dirname(path.dirname(project.binDirectory))
    let probes = 0
    const bypass = new PackageRunnerBypass({
      store: memoryStore(),
      probe: async () => {
        probes += 1
        return ''
      },
    })
    await bypass.prepare({ ...launchInput, cwd }, 1_000)
    expect(probes).toBe(0)
    expect(bypass.launch({ ...launchInput, cwd })).toEqual({ ...launchInput, cwd })
  })
})
