import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { runHostBrowserSetup, type HostBrowserSetupSystem } from '../host-browser-setup'
import {
  aptOffersPackage,
  hostBrowserAppArmorProfileName,
  hostBrowserAppArmorProfilePath,
  missingLibrariesFrom,
  USERNS_RESTRICTION_PATH,
} from '../host-browser-setup-plan'

interface FakeHost {
  readonly platform?: NodeJS.Platform
  readonly userId?: number
  readonly sudoUser?: string
  readonly restricted?: boolean
  /** The AppArmor profiles already in /etc/apparmor.d. */
  readonly profilesOnDisk?: readonly string[]
  readonly apt?: boolean
  /** Packages dpkg reports installed. */
  readonly installed?: readonly string[]
  /** Packages apt offers, for the `t64` choice. */
  readonly offered?: readonly string[]
  readonly font?: boolean
  readonly browsers?: Readonly<Record<string, { version: string; ldd: string }>>
  readonly browsersPath?: string
}

const BROWSERS_PATH = '/home/ada/.config/OpenWaggle/host-browser/browsers'
const BOB_BROWSERS_PATH = '/home/bob/.config/OpenWaggle/host-browser/browsers'

function profilePath(userId: number, browsersPath = BROWSERS_PATH) {
  return hostBrowserAppArmorProfilePath(userId, browsersPath)
}

/** The profile of user 1000's browser folder, the fake host's unless a test names another. */
const ADA_PROFILE = profilePath(1000)

/** What the host's commands print: fontconfig, dpkg, apt and a downloaded browser. */
function captured(host: FakeHost, command: string, name: string) {
  const installed = new Set(host.installed ?? [])
  const offered = new Set(host.offered ?? [])
  const browsers = host.browsers ?? {}
  const outputs: Record<string, () => string> = {
    'fc-match': () => (host.font === false ? '' : '/fonts/Liberation.ttf'),
    'dpkg-query': () => (installed.has(name) ? 'installed' : ''),
    'apt-cache': () => `${name}:\n  Candidate: ${offered.has(name) ? '1.0' : '(none)'}`,
    ldd: () => browsers[name]?.ldd ?? '',
  }
  return outputs[command]?.() ?? browsers[command]?.version ?? ''
}

function fakeSystem(host: FakeHost) {
  const commands: string[] = []
  const output: string[] = []
  const temporaryFiles: string[] = []
  const system: HostBrowserSetupSystem = {
    platform: host.platform ?? 'linux',
    userId: host.userId ?? 1000,
    sudoUser: host.sudoUser,
    sandboxDisabled: false,
    browsersPath: host.browsersPath ?? BROWSERS_PATH,
    exists: (file) =>
      Effect.succeed(
        (host.profilesOnDisk ?? []).includes(file) ||
          (file === '/usr/bin/apt-get' && host.apt !== false),
      ),
    readFile: (file) =>
      Effect.succeed(file === USERNS_RESTRICTION_PATH ? (host.restricted ? '1\n' : '0\n') : null),
    writeTemporaryFile: (content) =>
      Effect.sync(() => {
        temporaryFiles.push(content)
        return '/tmp/profile'
      }),
    run: (command, args) =>
      Effect.sync(() => {
        commands.push([command, ...args].join(' '))
        return 0
      }),
    capture: (command, args) => Effect.sync(() => captured(host, command, args.at(-1) ?? '')),
    downloadedBrowsers: Effect.succeed(Object.keys(host.browsers ?? {})),
    print: (line) => Effect.sync(() => void output.push(line)),
  }
  return { system, commands, output, temporaryFiles }
}

const EVERY_LIBRARY = [
  'libnss3',
  'libglib2.0-0t64',
  'libatk1.0-0t64',
  'libatk-bridge2.0-0t64',
  'libatspi2.0-0t64',
  'libcups2t64',
  'libdbus-1-3',
  'libdrm2',
  'libx11-6',
  'libxcb1',
  'libxcomposite1',
  'libxdamage1',
  'libxext6',
  'libxfixes3',
  'libxrandr2',
  'libxkbcommon0',
  'libgbm1',
  'libpango-1.0-0',
  'libcairo2',
  'libasound2t64',
  'libexpat1',
]

function setup(host: FakeHost, dryRun = false) {
  const fake = fakeSystem(host)
  return Effect.runPromise(runHostBrowserSetup(fake.system, { dryRun })).then(() => fake)
}

describe('openwaggle browser setup', () => {
  it('has nothing to do off Linux', async () => {
    const { commands, output } = await setup({ platform: 'darwin' })
    expect(commands).toEqual([])
    expect(output.join('\n')).toContain('Nothing to set up')
  })

  it('reports a ready host and changes nothing', async () => {
    const { commands, output } = await setup({ installed: EVERY_LIBRARY })
    expect(commands).toEqual([])
    expect(output.at(-1)).toContain('ready')
  })

  it("loads the AppArmor profile through sudo where Ubuntu restricts Chrome's sandbox", async () => {
    const { commands, temporaryFiles } = await setup({
      restricted: true,
      installed: EVERY_LIBRARY,
    })
    expect(temporaryFiles).toHaveLength(1)
    expect(commands).toEqual([
      `sudo -- install -m 0644 /tmp/profile ${ADA_PROFILE}`,
      `sudo -- apparmor_parser -r ${ADA_PROFILE}`,
    ])
  })

  it("writes a second user's own profile beside the first user's, for their own folder", async () => {
    const { commands, temporaryFiles } = await setup({
      restricted: true,
      installed: EVERY_LIBRARY,
      userId: 1001,
      browsersPath: BOB_BROWSERS_PATH,
      profilesOnDisk: [ADA_PROFILE],
    })
    const name = hostBrowserAppArmorProfileName(1001, BOB_BROWSERS_PATH)
    expect(commands).toEqual([
      `sudo -- install -m 0644 /tmp/profile ${profilePath(1001, BOB_BROWSERS_PATH)}`,
      `sudo -- apparmor_parser -r ${profilePath(1001, BOB_BROWSERS_PATH)}`,
    ])
    expect(temporaryFiles[0]).toContain(
      `profile ${name} "${BOB_BROWSERS_PATH}/chromium_headless_shell-*/`,
    )
    expect(temporaryFiles[0]).toContain(`include if exists <local/${name}>`)
  })

  // Review round 2 of #663: a profile named by user alone made the same user's second app data
  // folder (a development build, OPENWAGGLE_USER_DATA_DIR) look set up, and its browser then failed.
  it("writes a profile for the same user's second browser folder beside the first's", async () => {
    const secondFolder = '/home/ada/.config/OpenWaggle-dev/host-browser/browsers'
    const { commands, output } = await setup({
      restricted: true,
      installed: EVERY_LIBRARY,
      browsersPath: secondFolder,
      profilesOnDisk: [ADA_PROFILE],
    })
    expect(profilePath(1000, secondFolder)).not.toBe(ADA_PROFILE)
    expect(commands).toEqual([
      `sudo -- install -m 0644 /tmp/profile ${profilePath(1000, secondFolder)}`,
      `sudo -- apparmor_parser -r ${profilePath(1000, secondFolder)}`,
    ])
    expect(output[0]).toContain(profilePath(1000, secondFolder))
  })

  it('names a profile by its user and a short hash of its browser folder', () => {
    expect(hostBrowserAppArmorProfileName(1000, BROWSERS_PATH)).toMatch(
      /^openwaggle-chrome-headless-shell-1000-[0-9a-f]{8}$/u,
    )
  })

  it("writes the profile for this Host's browser folder only, not any user's", async () => {
    const { temporaryFiles } = await setup({ restricted: true, installed: EVERY_LIBRARY })
    const attachment = temporaryFiles[0]?.split('\n').find((line) => line.startsWith('profile '))
    expect(attachment).toBe(
      `profile ${hostBrowserAppArmorProfileName(1000, BROWSERS_PATH)} "${BROWSERS_PATH}/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell" flags=(unconfined) {`,
    )
  })

  it("keeps globbing and quotes in the folder's name literal", async () => {
    const { temporaryFiles } = await setup({
      restricted: true,
      installed: EVERY_LIBRARY,
      browsersPath: '/home/a "b"/{x}*/browsers',
    })
    expect(temporaryFiles[0]).toContain(
      '"/home/a \\"b\\"/\\{x\\}\\*/browsers/chromium_headless_shell-*/',
    )
  })

  it('leaves a profile already on disk as it is, and loads it again as root', async () => {
    const asUser = await setup({
      restricted: true,
      profilesOnDisk: [ADA_PROFILE],
      installed: EVERY_LIBRARY,
    })
    expect(asUser.commands).toEqual([])

    const asRoot = await setup({
      restricted: true,
      profilesOnDisk: [profilePath(0)],
      installed: EVERY_LIBRARY,
      userId: 0,
      sudoUser: 'ada',
    })
    expect(asRoot.temporaryFiles).toEqual([])
    expect(asRoot.commands).toEqual([`apparmor_parser -r ${profilePath(0)}`])
  })

  // Review round 2 of #663: through sudo, setup quietly prepared root's folder.
  it("warns that sudo sets up root's browser folder, not the person's", async () => {
    const { output } = await setup({ installed: EVERY_LIBRARY, userId: 0, sudoUser: 'ada' })
    expect(output[0]).toContain("sets up root's browser folder, not ada's")
    expect(output[0]).toContain('as ada without sudo')

    const asAda = await setup({ installed: EVERY_LIBRARY })
    expect(asAda.output.join('\n')).not.toContain('through sudo')
  })

  it('installs the missing libraries under the names apt offers, and the fonts', async () => {
    const { commands } = await setup({
      installed: EVERY_LIBRARY.filter((name) => !['libnss3', 'libasound2t64'].includes(name)),
      offered: ['libnss3', 'libasound2'],
      font: false,
    })
    expect(commands).toEqual([
      'sudo -- apt-get update',
      'sudo -- apt-get install -y --no-install-recommends libnss3 libasound2 fontconfig fonts-liberation',
    ])
  })

  it('counts a library installed under its older name', async () => {
    const { commands } = await setup({
      installed: [...EVERY_LIBRARY.filter((name) => name !== 'libglib2.0-0t64'), 'libglib2.0-0'],
    })
    expect(commands).toEqual([])
  })

  it('only reports what it would do with --dry-run', async () => {
    const { commands, output } = await setup({ restricted: true, font: false }, true)
    expect(commands).toEqual([])
    expect(output.join('\n')).toContain(ADA_PROFILE)
    expect(output.at(-1)).toContain('--dry-run')
  })

  it("names a downloaded browser's missing libraries where there is no apt", async () => {
    const { commands, output } = await setup({
      apt: false,
      browsers: {
        '/host/chrome-headless-shell': {
          version: 'error while loading shared libraries: libnss3.so: cannot open',
          ldd: '\tlibnss3.so => not found\n\tlibc.so.6 => /lib/libc.so.6\n',
        },
      },
    })
    expect(commands).toEqual([])
    expect(output.join('\n')).toContain('missing libnss3.so')
  })

  it('warns a root account that the Host browser does not run as root', async () => {
    const { output } = await setup({ userId: 0, installed: EVERY_LIBRARY })
    expect(output.at(-1)).toContain('OPENWAGGLE_HOST_BROWSER_SANDBOX=0')
  })
})

describe('the setup checks', () => {
  it("reads the libraries ldd cannot find, or the loader's one", () => {
    expect(missingLibrariesFrom('Chrome 159', '')).toEqual([])
    expect(
      missingLibrariesFrom(
        'error while loading shared libraries: libgbm.so.1: cannot open shared object file',
        '',
      ),
    ).toEqual(['libgbm.so.1'])
  })

  it('reads whether apt offers a package', () => {
    expect(aptOffersPackage('libasound2t64:\n  Installed: (none)\n  Candidate: 1.2.11')).toBe(true)
    expect(aptOffersPackage('libasound2t64:\n  Installed: (none)\n  Candidate: (none)')).toBe(false)
    expect(aptOffersPackage('')).toBe(false)
  })
})
