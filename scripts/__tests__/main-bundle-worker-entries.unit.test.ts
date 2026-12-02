import { describe, expect, it } from 'vitest'
import { dirnameJoinedNames } from '../main-bundle-dirname-joins'
import { MAIN_WORKER_FILES, mainWorkerEntryFailures } from '../main-bundle-worker-entries'
import { MAIN_WORKER_ENTRIES } from '../vite/main-worker-entries'

/** A main bundle that starts every entry as the app does, minified as Rolldown writes it. */
function mainBundle(skip?: string) {
  return MAIN_WORKER_ENTRIES.filter((worker) => worker.fileName !== skip)
    .map((worker, index) =>
      worker.startedFrom === 'main-directory'
        ? `var w${index}=__esmMin(()=>{w${index}=\`${worker.fileName}\`});start(X.default.join(__dirname,w${index}));`
        : `var o${index}=\`${worker.fileName}\`;hand(X.default.join(X.default.dirname(p),o${index}));`,
    )
    .join('\n')
}

const WORKER_SOURCE =
  'var e=require(`node:worker_threads`);async function run(){await import(`mammoth`)}'

function build(
  overrides: {
    emitted?: readonly string[]
    chunks?: Record<string, string>
    workers?: Record<string, string>
  } = {},
) {
  const chunks = overrides.chunks ?? { 'index.js': mainBundle() }
  const workers = {
    ...Object.fromEntries(MAIN_WORKER_FILES.map((file) => [file, WORKER_SOURCE])),
    ...overrides.workers,
  }
  const files: Record<string, string> = { ...workers, ...chunks }
  return {
    emitted: new Set(
      overrides.emitted ?? ['boot.js', ...Object.keys(chunks), ...MAIN_WORKER_FILES],
    ),
    chunks: Object.keys(chunks),
    read: (file: string) => {
      const source = files[file]
      if (source === undefined) throw new Error(`read ${file}`)
      return source
    },
  }
}

describe('the main worker entries check', () => {
  it('passes a build with every entry beside a one-file main bundle that starts it', () => {
    expect(mainWorkerEntryFailures(build())).toEqual([])
  })

  it.each(MAIN_WORKER_FILES)('fails a build that did not emit %s', (file) => {
    const emitted = ['boot.js', 'index.js', ...MAIN_WORKER_FILES.filter((name) => name !== file)]

    expect(mainWorkerEntryFailures(build({ emitted }))).toEqual([
      expect.stringContaining(`out/main/${file} is missing`),
    ])
  })

  // The parser starts its entry from `__dirname`: a chunk in a subdirectory would look there.
  it('fails a main chunk emitted outside out/main itself', () => {
    const chunks = { 'index.js': mainBundle(), 'chunks/attachments.js': '' }

    expect(mainWorkerEntryFailures(build({ chunks }))).toEqual([
      expect.stringContaining('out/main/chunks/attachments.js is not beside the worker entries'),
    ])
  })

  it.each(MAIN_WORKER_FILES)(
    'fails %s when it hoists a package require to its top level',
    (file) => {
      const workers = { [file]: 'var e=require(`node:worker_threads`),m=require(`mammoth`);' }

      expect(mainWorkerEntryFailures(build({ workers }))).toEqual([
        expect.stringContaining(`out/main/${file} requires mammoth at its top level`),
      ])
    },
  )

  it.each(MAIN_WORKER_ENTRIES.map((worker) => [worker.fileName, worker.startedFrom] as const))(
    'fails a main bundle that no longer starts %s (%s)',
    (file) => {
      const chunks = { 'index.js': mainBundle(file) }

      expect(mainWorkerEntryFailures(build({ chunks }))).toEqual([expect.stringContaining(file)])
    },
  )

  it('fails an entry the main bundle starts from somewhere other than its own directory', () => {
    const started = MAIN_WORKER_ENTRIES.find((worker) => worker.startedFrom === 'main-directory')
    if (started === undefined) throw new Error('No entry is started from the main directory.')
    const chunks = {
      'index.js':
        mainBundle(started.fileName) + `start(X.join(process.cwd(),\`${started.fileName}\`))`,
    }

    expect(mainWorkerEntryFailures(build({ chunks }))).toEqual([
      expect.stringContaining(`No main chunk starts ${started.fileName} at path.join(__dirname`),
    ])
  })
})

describe('dirnameJoinedNames', () => {
  it('fails an entry another worker starts when the bundle only names it, joined onto nothing', () => {
    const other = MAIN_WORKER_ENTRIES.find((worker) => worker.startedFrom === 'other-worker')
    if (other === undefined) throw new Error('No entry is started by another worker.')
    const chunks = { 'index.js': mainBundle(other.fileName) + `var named=\`${other.fileName}\`;` }

    expect(mainWorkerEntryFailures(build({ chunks }))).toEqual([
      expect.stringContaining(`No main chunk joins ${other.fileName} onto a directory`),
    ])
  })

  // Minified names are not scoped: a name reused in two scopes resolves to both strings. That can
  // only accept a start the bundle does not make, which the header comment accepts; pinned here.
  it('resolves a minified name reused in two scopes to both of its strings', () => {
    const source =
      'function a(){var e=`entry.js`;return e}function b(){var e=`other.js`;return X.join(__dirname,e)}'

    expect([...dirnameJoinedNames(source)].sort()).toEqual(['entry.js', 'other.js'])
  })

  it('reads every way the minifier writes a join onto __dirname', () => {
    const source = [
      'var a=`hoisted.js`,b;',
      'b=`assigned.js`;',
      'f(X.default.join(__dirname,a));',
      'f((0,X.join)(__dirname,b));',
      'f(path.join(__dirname,"literal.js"));',
      'f(path.join(__dirname,`template.js`));',
      'f(path.join(process.cwd(),"elsewhere.js"));',
      'f(path.join(__dirname,`${dynamic}.js`));',
      'f(path.resolve(__dirname,"resolved.js"));',
    ].join('\n')

    expect([...dirnameJoinedNames(source)].sort()).toEqual([
      'assigned.js',
      'hoisted.js',
      'literal.js',
      'template.js',
    ])
  })
})
