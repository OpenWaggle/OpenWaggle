import path from 'node:path'
import { parseSync } from 'vite'
import { type AstNode, field, identifierName, isAstNode, nodeField } from '../support/estree'
import { readsScriptPath } from './code-from-strings-argv'
import { type CommandKind, commandSites, isCommandFile } from './code-from-strings-commands'
import { type RuntimeKind, runtimeKinds } from './code-from-strings-runtime'
import { type SinkKind, sinkKinds } from './code-from-strings-sinks'
import { collectBindings, type SiteContext } from './code-from-strings-syntax'
import { mayRunSource } from './code-from-strings-gate'
import { withoutCommentLines } from './comment-stripping'
import { isAcceptedPageSourceSender } from './code-from-strings-page-senders'
import type { Violation } from './violation'

/**
 * No JavaScript runs from a string (maintainer decision on #537, .agents/standards.md, Electron
 * runtime). Code that runs in another process, thread or page is a typed TypeScript module the build
 * emits, started by path with its values passed as data; nothing compiles text. This rule flags the
 * sinks that run text, in every TypeScript code file, tests included:
 *
 * - `eval`, direct, indirect (`(0, eval)`, `globalThis.eval`) or handed on as a value;
 * - `Function`/`new Function`, the async and generator constructors, `fn.constructor('…')`, and a
 *   function's own constructor (`Object.getPrototypeOf(async () => {}).constructor`), also kept in
 *   a `const`;
 * - any load of `node:vm`, whose runners all take source text: `import`, `require`,
 *   `module.require`, `createRequire(…)(…)` and `process.getBuiltinModule`;
 * - a JavaScript runtime (`process.execPath`, `node`, `bun`, `deno`, `tsx`, `ts-node`, `electron`
 *   run as Node, `childScriptRuntime.executable()`) spawned with `-e`, `--eval`, `-p`, `--print`,
 *   `--input-type` or `-`, as an argument array or a command line (`execSync('node -e …')`, a
 *   heredoc), also in shell scripts, workflows, package.json scripts, git hooks, Dockerfiles,
 *   Makefiles, PowerShell and cmd scripts and `.openwaggle/actions.json`
 *   (scripts/standards/code-from-strings-commands.ts), and a workflow step that uses
 *   `actions/github-script`;
 * - `executeJavaScript` and `executeJavaScriptInIsolatedWorld`;
 * - a page function given as text: `page.evaluate('…')`, `addInitScript({ content })`, CDP
 *   `Runtime.evaluate` (`send`, `sendCommand`, `Session.post`, `client.Runtime.evaluate(…)`), or
 *   `Runtime.callFunctionOn` with a function written as text. A typed function handed to the
 *   driver, with its arguments, passes (scripts/standards/code-from-strings-page.ts);
 * - `setTimeout('…')` or a timer given a `const` holding a string, a `Blob` with a JavaScript MIME
 *   type (also from a `const`), `import('data:…')`;
 * - a worker from source text (the `eval` option or a `data:` URL), and a JavaScript `data:` URL
 *   with values spliced into it.
 *
 * A string that is only written to a file, parsed or asserted on is data and passes: the rule flags
 * sinks, not strings. It also flags a script's hand-written `process.argv[1]` invocation check, which
 * a symlink defeats (scripts/support/direct-invocation.ts).
 *
 * The rule is syntactic and best effort. It follows a value only through the file's own
 * declarations (`const`, `let`, `var`, `function`), by name, so source text or a runtime path
 * passed through a parameter, a property or another module gets past it; an unrelated declaration
 * of the same name can cause a false positive. A page method's argument named like source text
 * counts as text unless the file declares it as a function. Declaration files (`.d.ts`) hold no
 * code and are skipped. A file that does not parse gets a text match. Review the rest.
 */
type Kind = SinkKind | RuntimeKind | CommandKind | 'script-path-argument'

const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/u
const DECLARATION_FILE = /\.d\.[cm]?ts$/u
const ASTRO_EXTENSION = '.astro'
/** An Astro component's frontmatter and its `<script>` blocks, which are TypeScript. */
const ASTRO_CODE = /^---\r?\n([\s\S]*?)\r?\n---|<script\b([^>]*)>([\s\S]*?)<\/script>/gu
const NON_CODE_SCRIPT_TYPE = /\btype\s*=\s*["'](?!module|text\/javascript)/u

/** Text fallbacks for a file that does not parse. */
const TEXT_FALLBACKS: readonly (readonly [Kind, RegExp])[] = [
  ['worker-source-text', /\beval\s*:\s*(?!false\b)[^\s,}]/u],
  ['worker-source-text', /\bnew\s+(?:[\w$]+\.)*Worker\s*\(\s*(?:new\s+URL\s*\(\s*)?["'`]data:/u],
  ['eval-call', /(?<![\w$.])eval\s*\(/u],
  ['function-constructor', /\bnew\s+Function\s*\(/u],
  ['node-vm', /["'](?:node:)?vm["']/u],
  ['execute-javascript', /\.executeJavaScript(?:InIsolatedWorld)?\s*\(/u],
  [
    'script-path-argument',
    /\bprocess\.argv\s*(?:\?\.)?(?:\[\s*1\s*\]|(?:\?\.)?\.?at\s*(?:\?\.)?\(\s*1\s*\))|\[\s*,\s*[\w$]+[^\]]*\]\s*=\s*process\.argv(?![\w$.?[])/u,
  ],
]

/**
 * Scripts that may read `process.argv[1]`: the helper, and the Pi bundle smoke entry, which finds
 * the files bundled beside it from its own path and never decides whether to run from it.
 */
const SCRIPT_PATH_READERS = new Set([
  'scripts/support/direct-invocation.ts',
  'scripts/support/pi-main-bundle-smoke-entry.ts',
])

const TYPED_MODULE =
  'Write a typed TypeScript module the build emits, start it by path, and pass its values as data (workerData, argv JSON, env, IPC), never spliced into source.'

const MESSAGES: Readonly<Record<Kind, string>> = {
  'eval-call': `eval runs a string as JavaScript. ${TYPED_MODULE}`,
  'function-constructor': `Function and new Function compile a string as JavaScript. ${TYPED_MODULE}`,
  'node-vm': `node:vm only runs source text. ${TYPED_MODULE}`,
  'runtime-eval-flag': `A JavaScript runtime started with -e, --eval, -p, --print, --input-type or - runs source text. ${TYPED_MODULE}`,
  'runtime-command-string': `This command line runs a JavaScript runtime on source text (node -e, -p, --eval, --print, deno eval). ${TYPED_MODULE}`,
  'execute-javascript':
    'executeJavaScript runs a string in the page. Expose the behaviour from a typed preload or page module and call it with data over IPC.',
  'page-evaluate-string':
    'A page function given as text runs a string in the page. Pass a typed function and its arguments (page.evaluate(fn, arg)).',
  'cdp-evaluate-string':
    'CDP Runtime.evaluate (or a callFunctionOn function written as text) runs a string in the page. Pass a typed function to the driver and its values as arguments.',
  'timer-string': 'A timer given a string runs it as JavaScript. Pass a function.',
  'javascript-blob': `A Blob of JavaScript becomes a blob: script URL that runs source text. ${TYPED_MODULE}`,
  'data-url-import': `Importing a data: URL runs its text as a module. ${TYPED_MODULE}`,
  'worker-source-text':
    'Never run a worker from source text (the eval option or a data: URL). Write a typed worker entry, add it to MAIN_WORKER_ENTRIES (scripts/vite/main-worker-entries.ts) and start it by path with its values in workerData.',
  'workflow-script':
    'actions/github-script runs its script: input as JavaScript from a string. Write the step as a typed TypeScript script and run it with bun, passing its values as arguments or env.',
  'script-path-argument':
    'A script that checks its own path argument (argv[1]) to decide whether to run is false through a symlink, so it exits 0 without running. Use isInvokedDirectly or runWhenInvokedDirectly (scripts/support/direct-invocation.ts).',
}

interface Site {
  readonly kind: Kind
  readonly offset: number
}

interface CodeSegment {
  readonly text: string
  readonly offset: number
}

function isCheckedFile(file: string) {
  if (file.startsWith('node_modules/') || file.includes('/node_modules/')) return false
  // A declaration file holds no code that runs: `declare function eval(…)` is a type.
  if (DECLARATION_FILE.test(file)) return false
  return CODE_FILE.test(file) || file.endsWith(ASTRO_EXTENSION) || isCommandFile(file)
}

function readsScriptPathAllowed(file: string) {
  return !file.startsWith('scripts/') || file.includes('__tests__') || SCRIPT_PATH_READERS.has(file)
}

/** The parts of `contents` that are TypeScript. */
function codeSegments(file: string, contents: string) {
  if (!file.endsWith(ASTRO_EXTENSION)) return [{ text: contents, offset: 0 }]
  return [...contents.matchAll(ASTRO_CODE)].flatMap((match) => {
    const [, frontmatter, attributes, script] = match
    if (frontmatter !== undefined) {
      return [{ text: frontmatter, offset: match.index + match[0].indexOf(frontmatter) }]
    }
    if (script === undefined || NON_CODE_SCRIPT_TYPE.test(attributes ?? '')) return []
    return [{ text: script, offset: match.index + match[0].lastIndexOf(script) }]
  })
}

function childEntries(node: AstNode) {
  return Object.keys(node)
    .filter((key) => key !== 'type')
    .map((key) => {
      const entry: readonly [string, unknown] = [key, field(node, key)]
      return entry
    })
}

interface Visit {
  readonly node: AstNode
  readonly parent: AstNode | undefined
  readonly key: string | undefined
  /** The nearest enclosing named function. */
  readonly owner: string | undefined
}

interface Pending {
  readonly value: unknown
  readonly parent: AstNode | undefined
  readonly key: string | undefined
  readonly owner: string | undefined
}

const FUNCTION_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
])

/** A function's name: its own, or the declarator, property or method it is assigned to. */
function functionName(node: AstNode, parent: AstNode | undefined) {
  const own = identifierName(nodeField(node, 'id'))
  if (own !== undefined || parent === undefined) return own
  if (parent.type === 'VariableDeclarator') return identifierName(nodeField(parent, 'id'))
  if (parent.type === 'Property' || parent.type === 'MethodDefinition') {
    return identifierName(nodeField(parent, 'key'))
  }
  return undefined
}

/** Every node of `program` with its parent and enclosing function. */
function visits(program: AstNode) {
  const found: Visit[] = []
  const pending: Pending[] = [
    { value: program, parent: undefined, key: undefined, owner: undefined },
  ]
  while (pending.length > 0) {
    const item = pending.pop()
    if (item === undefined) break
    const { value, parent, key } = item
    if (Array.isArray(value)) {
      const items: readonly unknown[] = value
      pending.push(...items.map((child) => ({ ...item, value: child })))
      continue
    }
    if (!isAstNode(value)) continue
    found.push({ node: value, parent, key, owner: item.owner })
    const owner = FUNCTION_TYPES.has(value.type)
      ? (functionName(value, parent) ?? item.owner)
      : item.owner
    for (const [childKey, child] of childEntries(value)) {
      if (typeof child === 'object') {
        pending.push({ value: child, parent: value, key: childKey, owner })
      }
    }
  }
  return found
}

const BINDING_NODES = new Set(['VariableDeclarator', 'FunctionDeclaration', 'TSDeclareFunction'])

function nodeOffset(node: AstNode) {
  const start = field(node, 'start')
  return typeof start === 'number' ? start : 0
}

/** The sites in one parsed segment, or undefined when it does not parse. */
function parsedSites(file: string, segment: CodeSegment) {
  const parseName = file.endsWith(ASTRO_EXTENSION) ? `${file}.ts` : file
  const parsed = parseSync(parseName, segment.text)
  if (parsed.errors.length > 0) return undefined
  const all = visits(parsed.program)
  const bindings = collectBindings(
    all.filter(({ node }) => BINDING_NODES.has(node.type)).map(({ node }) => node),
  )
  const checkArgv = !readsScriptPathAllowed(file)
  return all.flatMap(({ node, parent, key, owner }) => {
    const context: SiteContext = { parent, key, bindings }
    const kinds: Kind[] = [...sinkKinds(node, context), ...runtimeKinds(node, context)]
    if (checkArgv && readsScriptPath(node)) kinds.push('script-path-argument')
    return kinds
      .filter((kind) => !isAcceptedPageSourceSender(file, kind, owner))
      .map((kind) => ({ kind, offset: segment.offset + nodeOffset(node) }))
  })
}

function textSites(file: string, contents: string) {
  const source = withoutCommentLines(contents, file)
  return TEXT_FALLBACKS.flatMap(([kind, pattern]) => {
    if (kind === 'script-path-argument' && readsScriptPathAllowed(file)) return []
    const match = pattern.exec(source)
    if (match === null) return []
    const offset = contents.indexOf(match[0])
    return [{ kind, offset: offset < 0 ? 0 : offset }]
  })
}

function codeSites(file: string, contents: string) {
  if (!mayRunSource(contents)) return []
  return codeSegments(file, contents).flatMap(
    (segment) =>
      parsedSites(file, segment) ??
      textSites(file, segment.text).map((site) => ({
        ...site,
        offset: segment.offset + site.offset,
      })),
  )
}

function lineAt(contents: string, offset: number) {
  let line = 1
  for (let index = contents.indexOf('\n'); index >= 0 && index < offset;) {
    line += 1
    index = contents.indexOf('\n', index + 1)
  }
  return line
}

export function collectCodeFromStringsViolations(file: string, contents: string) {
  const normalized = file.split(path.sep).join('/').replaceAll('\\', '/')
  if (!isCheckedFile(normalized)) return []
  const sites: Site[] = isCommandFile(normalized)
    ? commandSites(normalized, contents)
    : codeSites(normalized, contents)
  const seen = new Set<string>()
  const violations: Violation[] = []
  for (const site of sites.sort((left, right) => left.offset - right.offset)) {
    const line = lineAt(contents, site.offset)
    const key = `${line}\0${site.kind}`
    if (seen.has(key)) continue
    seen.add(key)
    violations.push({
      file: normalized,
      message: `[${site.kind}] ${MESSAGES[site.kind]}`,
      detail: `${normalized}:${line}`,
    })
  }
  return violations
}
