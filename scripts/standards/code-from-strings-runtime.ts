/**
 * Spawning a JavaScript runtime with source text, for the code-from-strings rule
 * (scripts/standards/code-from-strings.ts): `spawn(process.execPath, ['-e', source])`,
 * `Bun.spawn(['node', '--eval', source])`, `execSync('node -p "…"')` and their kin.
 *
 * A flag only counts with an executable that is a JavaScript runtime (Node, Bun, Electron run as
 * Node, Deno, tsx, ts-node): the call's executable, a property beside the arguments in the same
 * object (`{ command, args }`), `execArgv`, or the array's own first element
 * (`Bun.spawn([runtime, '-e', s])`, `spawn('npx', ['tsx', '-e', s])`). So `sh -e`,
 * `git cat-file -e`, `tsc -p`, `docker run -e`, `grep -e` and an array whose executable is unknown
 * (a parameter, a config field) pass. The runtime is recognised by shape and by name, through the
 * file's own declarations: a path or command word naming a runtime, `process.execPath`,
 * `process.argv[0]`, `.executable()`, `which('node')`, and one heuristic, a variable or function
 * named for a runtime (`NODE_BINARY`, `nodePath`, `getElectronPath`, `execPath`, `argv0`). An array
 * or object inside an assertion (`expect(x).toEqual(['node', '-e', s])`) is data and passes. Command
 * lines are matched by scripts/standards/code-from-strings-command-line.ts.
 */
import {
  arrayField,
  type AstNode,
  constantString,
  field,
  identifierName,
  isAstNode,
  nodeField,
} from '../support/estree'
import {
  argumentsOf,
  type Bindings,
  calleeName,
  candidates,
  isCall,
  leadingText,
  mayHold,
  propertyName,
  propertyValue,
  type SiteContext,
  stringText,
  unwrap,
} from './code-from-strings-syntax'
import { isEvalCommandLine } from './code-from-strings-command-line'
import { isAssertion } from './code-from-strings-visits'

export type RuntimeKind = 'runtime-eval-flag' | 'runtime-command-string'

/** A runtime executable named by path: `node`, `/usr/bin/node`, `bun.exe`, `${dir}/electron`, `tsx`. */
const RUNTIME_PATH = /(?:^|[\\/])(?:node|nodejs|bun|electron|deno|tsx|ts-node)(?:\.exe|\.cmd)?$/iu
/** A variable or function named for a runtime, lower-cased with `_` removed: `NODE_BINARY`, `getElectronPath`. */
const RUNTIME_NAME =
  /^(?:get|resolve|find)?(?:node|nodejs|bun|electron|deno|tsx|tsnode)(?:path|binary|bin|executable|exe|command|cmd|runtime)?$|execpath$|^argv0$/u
/** A flag that makes the runtime run the next argument, or standard input, as source. */
const EVAL_FLAG = /^(?:-e|-p|-pe|-ep|--eval|--print|--input-type|-)$|^--(?:eval|print|input-type)=/u
/** A preload flag given a `data:` module in the same argument. */
const DATA_PRELOAD = /^--(?:import|require|loader|experimental-loader)=data:/u
/** Runtime options whose value is the next argument. */
const VALUE_OPTIONS = new Set([
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
  '-C',
  '--conditions',
  '--env-file',
  '--title',
])
/** Calls and template tags that run a command line: `exec`, `spawnSync`, `execa`, `$`, `runCommand`. */
const COMMAND_RUNNER = /^(?:exec|spawn|run|shell|sh)|Command(?:Sync)?$|^\$$/iu

function normalizedName(name: string | undefined) {
  return name?.replaceAll('_', '').toLowerCase()
}

function isRuntimeName(name: string | undefined) {
  const normalized = normalizedName(name)
  return normalized !== undefined && RUNTIME_NAME.test(normalized)
}

/** `process.argv[0]`. */
function isArgvZero(node: AstNode) {
  const property = nodeField(node, 'property')
  return (
    propertyName(unwrap(nodeField(node, 'object'))) === 'argv' &&
    property?.type === 'Literal' &&
    field(property, 'value') === 0
  )
}

/** `childScriptRuntime.executable()` (any `.executable()`), `getNodePath()`, `which('node')`. */
function callsForRuntime(node: AstNode) {
  const name = calleeName(node)
  if (name === 'executable') return true
  if (name === 'which') return RUNTIME_PATH.test(constantString(argumentsOf(node)[0]) ?? '')
  return isRuntimeName(name)
}

function isRuntimeValue(node: AstNode) {
  if (node.type === 'Identifier') return isRuntimeName(identifierName(node))
  if (node.type === 'MemberExpression') return isRuntimeName(propertyName(node)) || isArgvZero(node)
  if (node.type === 'CallExpression') return callsForRuntime(node)
  const text = stringText(node)
  return text !== undefined && RUNTIME_PATH.test(text.trim())
}

function isRuntime(node: AstNode | undefined, bindings: Bindings) {
  return mayHold(node, bindings, isRuntimeValue)
}

function constantValue(node: AstNode | undefined, bindings: Bindings) {
  return candidates(node, bindings)
    .map(constantString)
    .find((text) => text !== undefined)
}

/**
 * Runtime arguments that reach an eval flag before the script: options are read in order, a value
 * option skips its value, and the first other argument (the script, or anything unknown) ends it.
 */
function evalFlagFollows(elements: readonly unknown[], bindings: Bindings) {
  let skipValue = false
  for (const element of elements) {
    const value = unwrap(element)
    if (value?.type === 'SpreadElement') continue
    if (skipValue) {
      skipValue = false
      if (leadingText(value)?.startsWith('data:') === true) return true
      continue
    }
    const text = constantValue(value, bindings)
    if (text === undefined || !text.startsWith('-')) return false
    if (EVAL_FLAG.test(text) || DATA_PRELOAD.test(text)) return true
    skipValue = VALUE_OPTIONS.has(text)
  }
  return false
}

function arrayHoldsEvalFlag(node: AstNode | undefined, bindings: Bindings) {
  return mayHold(
    node,
    bindings,
    (value) =>
      value.type === 'ArrayExpression' && evalFlagFollows(arrayField(value, 'elements'), bindings),
  )
}

/** Options whose `env` sets ELECTRON_RUN_AS_NODE: the executable is Electron run as Node. */
function runsElectronAsNode(node: AstNode | undefined, bindings: Bindings) {
  return mayHold(node, bindings, (options) =>
    mayHold(
      propertyValue(options, 'env'),
      bindings,
      (env) => propertyValue(env, 'ELECTRON_RUN_AS_NODE') !== undefined,
    ),
  )
}

/**
 * `spawn(runtime, ['-e', source])`, `execa(runtime, …)`, or options running Electron as Node: the
 * executable is a JavaScript runtime and a later argument array reaches an eval flag.
 */
function callSpawnsEval(node: AstNode, bindings: Bindings) {
  if (!isCall(node)) return false
  const args = argumentsOf(node)
  const asNode = args.some((argument) => runsElectronAsNode(argument, bindings))
  const runtime = asNode ? -1 : args.findIndex((argument) => isRuntime(argument, bindings))
  if (!asNode && runtime < 0) return false
  return args.slice(runtime + 1).some((argument) => arrayHoldsEvalFlag(argument, bindings))
}

/**
 * `{ command: runtime, args: ['-e', source] }` (an MCP server or a launcher config) or
 * `{ execArgv: ['-e', …] }`.
 */
function objectSpawnsEval(node: AstNode, bindings: Bindings) {
  if (arrayHoldsEvalFlag(propertyValue(node, 'execArgv'), bindings)) return true
  const values = arrayField(node, 'properties').map((property) =>
    isAstNode(property) && property.type === 'Property'
      ? unwrap(nodeField(property, 'value'))
      : undefined,
  )
  return (
    values.some((value) => isRuntime(value, bindings)) &&
    values.some((value) => arrayHoldsEvalFlag(value, bindings))
  )
}

/** `[runtime, '-e', source]` (`Bun.spawn`, `{ cmd }`, `['tsx', '-e', source]` for npx). */
function arraySpawnsEval(node: AstNode, bindings: Bindings) {
  const [first, ...rest] = arrayField(node, 'elements')
  return isRuntime(unwrap(first), bindings) && evalFlagFollows(rest, bindings)
}

/**
 * Arrays and objects asserted on (`expect(x).toEqual(['node', '-e', s])`), and a matcher's own
 * arguments (`toHaveBeenCalledWith(process.execPath, ['-e', s])`), are data.
 */
function spawnsEval(node: AstNode, context: SiteContext) {
  const data = node.type === 'ObjectExpression' || node.type === 'ArrayExpression'
  if ((data && context.asserted) || isAssertion(node)) return false
  if (node.type === 'ObjectExpression') return objectSpawnsEval(node, context.bindings)
  if (node.type === 'ArrayExpression') return arraySpawnsEval(node, context.bindings)
  return callSpawnsEval(node, context.bindings)
}

/** Strings in a call's arguments, through arrays. */
function argumentStrings(node: AstNode, bindings: Bindings) {
  return argumentsOf(node)
    .flatMap((argument) =>
      candidates(argument, bindings).flatMap((value) => {
        if (value.type === 'ArrayExpression') {
          return arrayField(value, 'elements').flatMap((element) =>
            candidates(unwrap(element), bindings).map(stringText),
          )
        }
        return [stringText(value)]
      }),
    )
    .filter((text): text is string => text !== undefined)
}

/** `execSync('node -e …')`, `` $`bun -e ${source}` ``, `spawn('sh', ['-c', 'node -p …'])`. */
function commandRunsEval(node: AstNode, bindings: Bindings) {
  if (node.type === 'TaggedTemplateExpression') {
    const tag = unwrap(nodeField(node, 'tag'))
    const name =
      tag?.type === 'CallExpression' ? calleeName(tag) : (identifierName(tag) ?? propertyName(tag))
    return (
      COMMAND_RUNNER.test(name ?? '') &&
      isEvalCommandLine(stringText(nodeField(node, 'quasi')) ?? '')
    )
  }
  if (!isCall(node) || !COMMAND_RUNNER.test(calleeName(node) ?? '')) return false
  return argumentStrings(node, bindings).some(isEvalCommandLine)
}

/** The runtime-spawning kinds `node` is. */
export function runtimeKinds(node: AstNode, context: SiteContext) {
  const kinds: RuntimeKind[] = []
  if (spawnsEval(node, context)) {
    kinds.push('runtime-eval-flag')
  }
  if (commandRunsEval(node, context.bindings)) kinds.push('runtime-command-string')
  return kinds
}
