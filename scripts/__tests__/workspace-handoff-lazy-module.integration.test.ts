import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { parseSync } from 'vite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../src/main/adapters/__tests__/workspace-handoff-git.test-support'
import { captureWorkspaceHandoffSeed } from '../../src/main/adapters/git/workspace-handoff-snapshot'
import {
  loadWorkspaceHandoffModule,
  type WorkspaceHandoffApi,
} from '../../src/main/adapters/git/workspace-handoff-module'
import {
  WORKSPACE_HANDOFF_PEER_PACKAGES,
  WORKSPACE_HANDOFF_PEER_SOURCES,
  type WorkspaceHandoffPeers,
} from '../../src/main/adapters/git/workspace-handoff-module-file'
import {
  layer as worktreeActionServices,
  PROJECT,
  workspace,
} from '../../src/main/application/__tests__/session-worktree-actions.test-support'
import * as logger from '../../src/main/logger'
import * as gitMutationBounds from '../../src/main/services/git/git-mutation-bounds'
import * as mutationLock from '../../src/main/services/git/mutation-lock'
import * as mutationLockFile from '../../src/main/services/git/mutation-lock-file'
import { sharedModuleCopyFailures } from '../main-bundle-lazy-modules'
import { packageMembersRead } from '../package-members-read'
import { MAIN_LAZY_MODULE_DEFINE } from '../vite/main-lazy-module-define'
import { buildMainLazyModule } from '../vite/main-lazy-modules'
import { WORKSPACE_HANDOFF_LAZY_MODULE } from '../vite/workspace-handoff-lazy-module'

/**
 * The Workspace handoff as the main build emits it beside the main bundle
 * (scripts/vite/workspace-handoff-lazy-module.ts), loaded by its loader with the main bundle's own
 * modules handed over. Built inside the checkout, as beside the main bundle.
 */
const FILE = WORKSPACE_HANDOFF_LAZY_MODULE.fileName

/** The shared state #616 names: one Git mutation lock and one set of bounds per process. */
const SHARED_STATE = {
  'src/main/services/git/mutation-lock.ts': mutationLock,
  'src/main/services/git/mutation-lock-file.ts': mutationLockFile,
  'src/main/services/git/git-mutation-bounds.ts': gitMutationBounds,
  'src/main/logger.ts': logger,
} as const
const SHARED_STATE_SOURCES = Object.keys(SHARED_STATE)

/** Long enough for an apply that does not wait to have written its files. */
const WOULD_HAVE_WRITTEN_MS = 1500

let outDir = ''
let mapSources: readonly string[] = []
let handedOver: WorkspaceHandoffPeers | null = null
let handoff: WorkspaceHandoffApi | null = null

const requireFile = createRequire(import.meta.url)

/** Requires the built file as the app does, keeping the peers the loader hands it. */
const RECORDING_RUNTIME = {
  requireFile: (file: string) => {
    const loaded: unknown = requireFile(file)
    const load: unknown =
      typeof loaded === 'object' && loaded !== null
        ? Reflect.get(loaded, 'loadWorkspaceHandoff')
        : null
    if (typeof load !== 'function') return loaded
    return {
      loadWorkspaceHandoff: (peers: WorkspaceHandoffPeers) => {
        handedOver = peers
        const api: unknown = Reflect.apply(load, loaded, [peers])
        return api
      },
    }
  },
  flushCompileCache: () => undefined,
  defer: () => undefined,
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'workspace-handoff-lazy-module-'))
  await buildMainLazyModule(WORKSPACE_HANDOFF_LAZY_MODULE, outDir, {
    define: MAIN_LAZY_MODULE_DEFINE,
  })
  const map: unknown = JSON.parse(await readFile(path.join(outDir, `${FILE}.map`), 'utf8'))
  const sources: unknown =
    typeof map === 'object' && map !== null ? Reflect.get(map, 'sources') : []
  mapSources = (Array.isArray(sources) ? sources : [])
    .filter((source): source is string => typeof source === 'string')
    .map((source) => source.replace(/^(?:\.\.\/)+/u, ''))
  handoff = await loadWorkspaceHandoffModule(path.join(outDir, FILE), RECORDING_RUNTIME)
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

/** The file's own source modules, as the source map names them. */
function emittedSources() {
  return Promise.all(
    mapSources
      .filter((source) => source.startsWith('src/'))
      .map(async (file) => ({ file, source: await readFile(path.resolve(file), 'utf8') })),
  )
}

/** The source peer an import of `request` from `file` reaches, or null when it is none. */
function sourcePeerOf(file: string, request: string) {
  const base = request.startsWith('@shared/')
    ? path.join('src/shared', request.slice('@shared/'.length))
    : request.startsWith('.')
      ? path.join(path.dirname(file), request)
      : null
  if (base === null) return null
  return (
    WORKSPACE_HANDOFF_PEER_SOURCES.find(
      (peer) => peer === `${base}.ts` || peer === path.join(base, 'index.ts'),
    ) ?? null
  )
}

function loadedHandoff() {
  if (handoff === null) throw new Error(`${FILE} was not loaded.`)
  return handoff
}

describe('the emitted Workspace handoff module', () => {
  // #616: a copy of the mutation lock in the lazy file would be a second lock, which a handoff
  // would take while a commit or a worktree removal of the same repository holds the first.
  it.each(SHARED_STATE_SOURCES)('holds no copy of %s', (source) => {
    expect(mapSources).not.toContain(source)
  })

  it('holds none of its peers and no package: the main bundle hands each over', () => {
    expect(mapSources.filter((source) => !source.startsWith('src/'))).toEqual([])
    expect(
      sharedModuleCopyFailures(
        {
          emitted: new Set([FILE]),
          chunks: [{ file: 'index.js', modules: [...WORKSPACE_HANDOFF_PEER_SOURCES] }],
          read: () => JSON.stringify({ sources: mapSources }),
        },
        [WORKSPACE_HANDOFF_LAZY_MODULE],
      ),
    ).toEqual([])
  })

  it.each(Object.entries(SHARED_STATE))("is handed the main bundle's own %s", (source, own) => {
    expect(Reflect.get(handedOver ?? {}, source)).toBe(own)
  })

  // Rolldown leaves a member the main bundle did not hand over undefined, which fails only the
  // handoff that reads it. A package peer is handed over member by member, so the main bundle keeps
  // only what the handoff reads instead of the whole namespace (Effect Schema's alone was 47
  // modules and 250 KB of every process's startup).
  it.each([
    ['@openwaggle/ts-match', '@openwaggle/ts-match', []],
    ['effect/Effect', 'effect/Effect', []],
    ['effect/FileSystem', 'effect/FileSystem', []],
    ['effect/Option', 'effect/Option', []],
    ['@shared/schema', 'src/shared/schema.ts', ['Schema']],
  ] as const)('is handed every member it reads of %s', async (specifier, peer, namespaces) => {
    const modules = await emittedSources()
    const read = packageMembersRead(modules, specifier, namespaces)
    const given = handedOver?.[peer] ?? {}
    const handed = Object.keys(given).flatMap((name) =>
      namespaces.some((namespace) => namespace === name)
        ? Object.keys(Reflect.get(given, name) ?? {}).map((member) => `${name}.${member}`)
        : [name],
    )

    expect(read.unlisted).toEqual([])
    expect(handed.toSorted()).toEqual(read.names)
  })

  // The worktree actions' source peers are handed over member by member too: a name a module of
  // the file imports and the main bundle did not hand over would be undefined in that action alone.
  it('is handed every name it imports of each source peer', async () => {
    const read = new Map<string, Set<string>>()
    const unlisted: string[] = []
    for (const module of await emittedSources()) {
      const { module: record } = parseSync(module.file, module.source, { sourceType: 'module' })
      for (const { moduleRequest } of record.staticImports) {
        const peer = sourcePeerOf(module.file, moduleRequest.value)
        if (peer === null) continue
        const uses = packageMembersRead([module], moduleRequest.value)
        unlisted.push(...uses.unlisted)
        read.set(peer, new Set([...(read.get(peer) ?? []), ...uses.names]))
      }
    }
    const missing = [...read].flatMap(([peer, names]) =>
      [...names]
        .filter((name) => !Object.hasOwn(Reflect.get(handedOver ?? {}, peer) ?? {}, name))
        .map((name) => `${peer}: ${name}`),
    )

    expect(unlisted).toEqual([])
    expect(missing).toEqual([])
  })

  it('lists every package peer the handoff imports', () => {
    expect(Object.keys(handedOver ?? {}).filter((name) => !name.startsWith('src/'))).toEqual([
      ...WORKSPACE_HANDOFF_PEER_PACKAGES,
    ])
  })
})

// The Hive's worktree actions ride in the same file (session-worktree-actions.ts). Their refusals
// read the main bundle's ports, so a copy of a port's tag would leave its service unfound.
describe('a worktree action from the emitted module', () => {
  const REQUEST = { contractVersion: 2, requestId: 'request-1', idempotencyKey: 'key-1' } as const

  it('refuses a remove that names no absolute path, changing nothing', async () => {
    const response = await Effect.runPromise(
      loadedHandoff()
        .removeProjectWorktree({
          ...REQUEST,
          command: { operation: 'worktree-remove', path: 'session-1', projectPath: PROJECT },
        })
        .pipe(Effect.provide(worktreeActionServices())),
    )

    expect(response.outcome).toMatchObject({
      effect: 'rejected',
      code: 'invalid_target',
      message: "Give the worktree's absolute path, not session-1.",
    })
  })

  it("refuses to recreate a Session's worktree when it works in no managed worktree", async () => {
    const response = await Effect.runPromise(
      loadedHandoff()
        .recreateSessionWorktree({
          ...REQUEST,
          command: { operation: 'worktree-recreate', sessionId: 'session-1' },
        })
        .pipe(Effect.provide(worktreeActionServices(workspace({ kind: 'local' })))),
    )

    expect(response.outcome).toMatchObject({
      effect: 'rejected',
      code: 'session_not_in_managed_worktree',
    })
  })
})

describe('a Workspace handoff from the emitted module', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')
  })

  afterEach(async () => {
    await rm(temporaryRoot, { recursive: true, force: true })
  })

  // The lock is the main bundle's: the apply waits while the rest of the process holds it.
  it(
    "waits to apply until a mutation that holds the main bundle's lock has ended",
    async () => {
      const source = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'lazy-module-source',
      })
      const edited = () => readFile(path.join(target, 'src', 'e.txt'), 'utf8')
      let finish: () => void = () => undefined
      const canFinish = new Promise<void>((resolve) => {
        finish = resolve
      })
      let started: () => void = () => undefined
      const running = new Promise<void>((resolve) => {
        started = resolve
      })
      const other = mutationLock.runWithGitMutationLock(
        repository,
        async () => {
          started()
          await canFinish
        },
        { waitLimitMs: gitMutationBounds.GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
      )
      await running

      const applying = loadedHandoff().applyWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        ...source,
      })
      await new Promise((resolve) => setTimeout(resolve, WOULD_HAVE_WRITTEN_MS))
      const during = await edited()
      finish()
      await Promise.all([other, applying])

      expect({ during, after: await edited() }).toEqual({ during: 'one\n', after: 'two\n' })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
