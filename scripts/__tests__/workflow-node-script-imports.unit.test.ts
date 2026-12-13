import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { workflowNodeScripts } from '../node-runtime-tests'
import { nodeRuntime } from '../support/node-runtime'

const WORKFLOW_DIRECTORIES = ['.github/workflows', '.github/actions']

function workflowFiles() {
  return WORKFLOW_DIRECTORIES.flatMap((directory) =>
    readdirSync(directory, { recursive: true })
      .map((entry) => path.posix.join(directory, String(entry)))
      .filter((file) => /\.ya?ml$/u.test(file)),
  )
}

/**
 * `from '<specifier>'` of a value import or export, `import '<specifier>'`, `import('<specifier>')`,
 * and `new URL('<specifier>', import.meta.url)`, which promote-style scripts pass to `import()`.
 */
const RUNTIME_SPECIFIER =
  /^\s*(?:import|export)\s+(?!type\s)[^'";]*?\bfrom\s+'([^']+)'|^\s*import\s+'([^']+)'|\bimport\(\s*'([^']+)'\s*\)|\bnew\s+URL\(\s*'(\.[^']+)'\s*,\s*import\.meta\.url\s*\)/gmu

function runtimeSpecifiers(source: string) {
  return [...source.matchAll(RUNTIME_SPECIFIER)].flatMap((match) =>
    [match[1], match[2], match[3], match[4]].filter((value) => value !== undefined),
  )
}

/** Every file `script` loads at runtime, itself included, and what plain Node cannot load. */
function importClosure(script: string) {
  const files = new Set<string>()
  const problems: string[] = []
  const pending = [script]
  while (pending.length > 0) {
    const file = pending.pop()
    if (file === undefined || files.has(file)) continue
    files.add(file)
    for (const specifier of runtimeSpecifiers(readFileSync(file, 'utf8'))) {
      if (specifier.startsWith('node:')) continue
      if (!specifier.startsWith('.')) {
        problems.push(
          `${file} imports ${specifier}, which plain Node resolves from no node_modules.`,
        )
        continue
      }
      const target = path.posix.join(path.posix.dirname(file), specifier)
      if (!specifier.endsWith('.ts') || !existsSync(target)) {
        problems.push(
          `${file} imports ${specifier}; plain Node loads only a .ts file named in full.`,
        )
        continue
      }
      pending.push(target)
    }
  }
  return { files: [...files].sort(), problems }
}

/** The paths of each `sparse-checkout:` value, one per line in a block or a single path. */
function sparseCheckouts(workflow: string) {
  return [...workflow.matchAll(/^(\s*)sparse-checkout:\s*(\|?)(.*)\n((?:\1\s+\S.*\n)*)/gmu)].map(
    (match) =>
      match[2] === '|'
        ? (match[4] ?? '')
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        : [(match[3] ?? '').trim()],
  )
}

const TYPE_STRIPPING_CHECK = 'scripts/test-support/node-type-stripping-check.ts'

const workflows = workflowFiles().map((file) => readFileSync(file, 'utf8'))
/** `bun run` scripts that start a script with `node` (`package-release:publish`). */
const packageScripts = [
  ...readFileSync('package.json', 'utf8').matchAll(
    /"node\s+(?:--\S+\s+)*scripts\/([\w./-]+)\.ts\b/gu,
  ),
].flatMap((match) => (match[1] === undefined ? [] : [match[1]]))
const nodeScripts = [...new Set([...workflowNodeScripts(workflows), ...packageScripts])]
  .sort()
  .map((name) => `scripts/${name}.ts`)

// The release and package workflows run these with plain `node`, whose type stripping loads a
// relative import only by its full .ts name and has no path aliases or packages to resolve.
describe('scripts the workflows run on plain Node', () => {
  it('are found, from the workflows and from package.json', () => {
    expect(nodeScripts).toEqual(
      expect.arrayContaining([
        'scripts/package-consumer-tools.ts',
        'scripts/package-release-publish.ts',
      ]),
    )
  })

  it.each(nodeScripts)('%s loads only Node built-ins and .ts files that exist', (script) => {
    expect(importClosure(script).problems).toEqual([])
  })

  // Type stripping refuses syntax that needs a transform (enum, namespace, parameter properties).
  // `erasableSyntaxOnly` in the scripts' tsconfig refuses the same at typecheck; this runs the
  // stripper itself, on the Node on PATH (CI's unit job: the pinned 24.x), for files the typecheck
  // might not cover. A type imported without `type` is `verbatimModuleSyntax`'s to catch.
  it.each(nodeScripts)('%s and every file it loads parse under Node type stripping', (script) => {
    const checked = spawnSync(
      nodeRuntime().execPath,
      ['--no-warnings', TYPE_STRIPPING_CHECK, ...importClosure(script).files],
      { encoding: 'utf8' },
    )
    expect(checked.stderr).toBe('')
    expect(checked.status).toBe(0)
  })

  it('are checked out with every file they load where a workflow checks out only some files', () => {
    const sparseWithScripts = workflows
      .flatMap(sparseCheckouts)
      .filter((listed) => listed.some((file) => nodeScripts.includes(file)))
    expect(sparseWithScripts.length).toBeGreaterThan(0)
    const missing = workflows.flatMap((workflow) =>
      sparseCheckouts(workflow).flatMap((listed) =>
        listed
          .filter((file) => nodeScripts.includes(file))
          .flatMap((script) =>
            importClosure(script)
              .files.filter((file) => !listed.includes(file))
              .map((file) => `${script} needs ${file} in the same sparse checkout.`),
          ),
      ),
    )

    expect(missing).toEqual([])
  })

  it('reads a sparse checkout written as a block or as one path', () => {
    const workflow = [
      '      - uses: actions/checkout@v6',
      '        with:',
      '          sparse-checkout: |',
      '            scripts/a.ts',
      '            scripts/support/b.ts',
      '          sparse-checkout-cone-mode: false',
      '      - uses: actions/checkout@v6',
      '        with:',
      '          sparse-checkout: scripts/c.ts',
      '',
    ].join('\n')

    expect(sparseCheckouts(workflow)).toEqual([
      ['scripts/a.ts', 'scripts/support/b.ts'],
      ['scripts/c.ts'],
    ])
  })
})
