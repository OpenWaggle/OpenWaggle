import { describe, expect, it } from 'vitest'
import { MAIN_LAZY_MODULE_FILES, mainLazyModuleFailures } from '../main-bundle-lazy-modules'
import { MAIN_LAZY_MODULES } from '../vite/main-lazy-modules'
import { PI_INTERACTIVE_LAZY_MODULE } from '../vite/pi-interactive-lazy-module'

const PI =
  'node_modules/.bun/@earendil-works+pi-coding-agent@1.7.0/node_modules/@earendil-works/pi-coding-agent'

/** A build whose main chunk loads every lazy module by path and holds `modules`. */
function build(modules: readonly string[]) {
  const main = MAIN_LAZY_MODULES.map(
    (module, index) =>
      `var m${index}=\`${module.fileName}\`;load(X.default.join(__dirname,m${index}));`,
  ).join('\n')
  return {
    emitted: new Set(['index.js', ...MAIN_LAZY_MODULE_FILES]),
    chunks: [{ file: 'index.js', modules: ['src/main/index.ts', ...modules] }],
    read: (file: string) => (file === 'index.js' ? main : 'exports.load=()=>1;'),
  }
}

// A lazy module can own some files of a package the main bundle keeps the rest of (`ownsFiles`):
// Pi's terminal UI is 109 files of pi-coding-agent, whose other files every Session runs.
describe('the main lazy modules check, for a module that owns files of a package', () => {
  it('passes a main chunk that holds the files of the package the module does not own', () => {
    const modules = [`${PI}/dist/index.js`, `${PI}/dist/core/agent-session.js`]

    expect(mainLazyModuleFailures(build(modules))).toEqual([])
  })

  // The regression this guards: one import of Pi's interactive mode from the main bundle's source,
  // or a new re-export of it in Pi's index, puts the terminal UI back into every process's startup.
  it.each(['dist/main.js', 'dist/modes/interactive/interactive-mode.js'])(
    'fails a main chunk that holds %s, which the module owns',
    (file) => {
      expect(PI_INTERACTIVE_LAZY_MODULE.ownsFiles?.files).toContain(file)

      expect(mainLazyModuleFailures(build([`${PI}/${file}`]))).toEqual([
        expect.stringContaining(
          `@earendil-works/pi-coding-agent's ${file} belongs in ${PI_INTERACTIVE_LAZY_MODULE.fileName}`,
        ),
      ])
    },
  )

  it('reads the file of a module id written with backslashes', () => {
    const id = `C:/repo/${PI}/dist/main.js`.replaceAll('/', '\\')

    expect(mainLazyModuleFailures(build([id]))).toEqual([
      expect.stringContaining(`dist/main.js belongs in ${PI_INTERACTIVE_LAZY_MODULE.fileName}`),
    ])
  })

  it('passes a file of the same path in another package', () => {
    const other = 'node_modules/.bun/other@1.0.0/node_modules/other/dist/main.js'

    expect(mainLazyModuleFailures(build([other]))).toEqual([])
  })
})
