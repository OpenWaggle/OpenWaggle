import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkNativePlatformFloor } from '../check-native-platform-floor'
import { packageJson } from './asar-fixtures'
import { ELF_MACHINE, elfImage, MACHO_CPU, machOImage } from './native-binary-fixtures'

const temporaryRoots: string[] = []

async function hostTree(files: Record<string, Buffer | string>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'native-floor-host-'))
  temporaryRoots.push(root)
  for (const [relative, contents] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true })
    await fs.writeFile(path.join(root, relative), contents)
  }
  return root
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
  )
})

describe('checkNativePlatformFloor (standalone Linux Host tarball)', () => {
  it('passes linux-x64 and linux-arm64 Host trees at the glibc 2.35 floor', async () => {
    for (const [arch, machine] of [
      ['x64', ELF_MACHINE.x86_64],
      ['arm64', ELF_MACHINE.aarch64],
    ] as const) {
      const root = await hostTree({
        'node/bin/node': elfImage({
          machine,
          needs: [
            { file: 'libc.so.6', versions: ['GLIBC_2.28'] },
            { file: 'libstdc++.so.6', versions: ['GLIBCXX_3.4.21', 'CXXABI_1.3.9'] },
          ],
        }),
        'bin/openwaggle': '#!/bin/sh\n',
        'app/standalone.json': JSON.stringify({ kind: 'standalone-host', arch }),
        'app/package.json': packageJson('openwaggle'),
        'app/node_modules/sharp/package.json': packageJson('sharp', [
          `@img/sharp-linux-${arch}`,
          '@img/sharp-darwin-arm64',
        ]),
        [`app/node_modules/@img/sharp-linux-${arch}/package.json`]: packageJson(
          `@img/sharp-linux-${arch}`,
        ),
        'app/node_modules/node-pty/build/Release/pty.node': elfImage({
          machine,
          needs: [
            { file: 'libc.so.6', versions: ['GLIBC_2.35'] },
            { file: 'libstdc++.so.6', versions: ['GLIBCXX_3.4.30', 'CXXABI_1.3.13'] },
          ],
        }),
      })
      const report = await checkNativePlatformFloor(root, 'linux', undefined, 'host-tarball')
      expect(report.architectures).toEqual([arch])
      expect(report.checked).toBe(2)
      expect(report.foreign).toEqual([])
      expect(report.violations).toEqual([])
    }
  })

  it('rejects Host tarball native addons exceeding the glibc 2.35 / GLIBCXX 3.4.30 floor', async () => {
    const root = await hostTree({
      'node/bin/node': elfImage({
        machine: ELF_MACHINE.aarch64,
        needs: [{ file: 'libc.so.6', versions: ['GLIBC_2.28'] }],
      }),
      'bin/openwaggle': '#!/bin/sh\n',
      'app/standalone.json': '{}',
      'app/package.json': packageJson('openwaggle'),
      'app/node_modules/better-sqlite3/build/Release/better_sqlite3.node': elfImage({
        machine: ELF_MACHINE.aarch64,
        needs: [
          { file: 'libc.so.6', versions: ['GLIBC_2.38'] },
          { file: 'libstdc++.so.6', versions: ['GLIBCXX_3.4.31'] },
        ],
      }),
    })
    const report = await checkNativePlatformFloor(root, 'linux', undefined, 'host-tarball')
    expect(report.violations).toEqual([
      'app/node_modules/better-sqlite3/build/Release/better_sqlite3.node needs GLIBC_2.38 (libc.so.6), above the supported GLIBC_2.35',
      'app/node_modules/better-sqlite3/build/Release/better_sqlite3.node needs GLIBCXX_3.4.31 (libstdc++.so.6), above the supported GLIBCXX_3.4.30',
    ])
  })

  it('rejects foreign-architecture and foreign-OS binaries inside a Host tarball', async () => {
    const root = await hostTree({
      'node/bin/node': elfImage({
        machine: ELF_MACHINE.aarch64,
        needs: [{ file: 'libc.so.6', versions: ['GLIBC_2.28'] }],
      }),
      'bin/openwaggle': '#!/bin/sh\n',
      'app/standalone.json': '{}',
      'app/package.json': packageJson('openwaggle'),
      'app/node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so': elfImage({
        machine: ELF_MACHINE.x86_64,
        needs: [{ file: 'libc.so.6', versions: ['GLIBC_2.27'] }],
      }),
      'app/node_modules/stray/addon.node': machOImage({ cpu: MACHO_CPU.arm64, minos: '13.0' }),
    })
    const report = await checkNativePlatformFloor(root, 'linux', undefined, 'host-tarball')
    expect(report.foreign).toEqual([
      'app/node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so (ELF x64)',
      'app/node_modules/stray/addon.node (Mach-O arm64)',
    ])
    expect(report.violations).toHaveLength(2)
  })

  it('reports missing target-architecture native optional packages under app/node_modules', async () => {
    const root = await hostTree({
      'node/bin/node': elfImage({
        machine: ELF_MACHINE.x86_64,
        needs: [{ file: 'libc.so.6', versions: ['GLIBC_2.28'] }],
      }),
      'bin/openwaggle': '#!/bin/sh\n',
      'app/standalone.json': '{}',
      'app/package.json': packageJson('openwaggle'),
      'app/node_modules/sharp/package.json': packageJson('sharp', [
        '@img/sharp-linux-x64',
        '@img/sharp-linux-arm64',
      ]),
    })
    const report = await checkNativePlatformFloor(root, 'linux', undefined, 'host-tarball')
    expect(report.violations).toEqual([
      '@img/sharp-linux-x64, which sharp needs on linux-x64, is not in the app',
    ])
  })

  it('fails closed when standalone Host layout files or bundled node are missing', async () => {
    const missingLauncher = await hostTree({
      'node/bin/node': elfImage({ machine: ELF_MACHINE.x86_64 }),
      'app/standalone.json': '{}',
    })
    await expect(
      checkNativePlatformFloor(missingLauncher, 'linux', undefined, 'host-tarball'),
    ).rejects.toThrow(/bin\/openwaggle/u)

    const missingNode = await hostTree({
      'bin/openwaggle': '#!/bin/sh\n',
      'app/standalone.json': '{}',
    })
    await expect(
      checkNativePlatformFloor(missingNode, 'linux', undefined, 'host-tarball'),
    ).rejects.toThrow(/node\/bin\/node/u)
  })
})
