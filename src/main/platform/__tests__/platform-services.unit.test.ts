import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  installPlatformServices,
  PlatformServicesLive,
  platformPath,
  platformPathFor,
  runPlatformEffect,
} from '../platform-services'
import { nodePlatformServices } from '../../test-support/platform-file-system'

/** Node's services with an in-memory file system that holds one file. */
function servicesWithOneFile(content: string) {
  const fileSystem = FileSystem.makeNoop({
    readFileString: () => Effect.succeed(content),
  })
  return Context.add(nodePlatformServices(), FileSystem.FileSystem, fileSystem)
}

const readAgents = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  return yield* fs.readFileString('/project/AGENTS.md')
})

afterEach(() => {
  installPlatformServices(nodePlatformServices())
})

describe('platform services', () => {
  it('runs an effect from Promise code with the services the composition root installed', async () => {
    installPlatformServices(servicesWithOneFile('# from memory'))

    await expect(runPlatformEffect(readAgents)).resolves.toBe('# from memory')
  })

  it('gives a runtime layer the installed services, read when the layer is built', async () => {
    installPlatformServices(servicesWithOneFile('# layer'))

    await expect(Effect.runPromise(Effect.provide(readAgents, PlatformServicesLive))).resolves.toBe(
      '# layer',
    )
  })

  it('hands synchronous code the installed Path service', () => {
    const services = nodePlatformServices()
    installPlatformServices(services)

    expect(platformPath()).toBe(Context.get(services, Path.Path))
    expect(platformPath().join('a', 'b')).toBe(['a', 'b'].join(platformPath().sep))
  })

  it.each([
    ['win32', 'C:/venv', 'Scripts', 'C:\\venv\\Scripts'],
    ['posix', '/home/me/venv/', 'bin', '/home/me/venv/bin'],
  ] as const)(
    'hands synchronous code %s path semantics on any system',
    (flavour, root, folder, joined) => {
      expect(platformPathFor(flavour).join(root, folder)).toBe(joined)
    },
  )

  // Regression: tests that call vi.resetModules() load a fresh copy of this module, which found
  // no services and failed every platform effect (pi-session-projection-refresh).
  it('serves a copy of the module loaded after the install', async () => {
    const services = nodePlatformServices()
    installPlatformServices(services)
    vi.resetModules()

    const fresh = await import('../platform-services')

    expect(fresh.platformPath()).toBe(Context.get(services, Path.Path))
  })

  // A module that imports a value runs before the entry's own code, so the install must come
  // before the first of them, with the side-effect imports that prepare the process.
  it('is installed by the main entry before any module it imports for a value', async () => {
    const source = await readFile(path.join(__dirname, '..', '..', 'index.ts'), 'utf8')
    const imports = [...source.matchAll(/^import (?:(.+) from )?'([^']+)'/gmu)]
    const install = imports.findIndex((match) => match[2] === './install-node-platform-services')
    const firstValueImport = imports.findIndex(
      (match) => match[1] !== undefined && match[2]?.startsWith('node:') !== true,
    )

    expect(install).toBeGreaterThanOrEqual(0)
    expect(install).toBeLessThan(firstValueImport)
  })
})
