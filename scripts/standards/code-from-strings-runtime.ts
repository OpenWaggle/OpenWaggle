/**
 * Spawning a JavaScript runtime with source text, for the code-from-strings rule
 * (scripts/standards/code-from-strings.ts): `spawn(process.execPath, ['-e', source])`,
 * `Bun.spawn(['node', '--eval', source])`, `execSync('node -p "…"')` and their kin.
 *
 * A flag only counts after an executable that is a JavaScript runtime (Node, Bun, Electron run as
 * Node, Deno), so `sh -e`, `git cat-file -e`, `tsc -p`, `docker run -e` and `sudo -p` pass. The
 * runtime is recognised by shape and name, through the file's own `const` declarations only. When
 * the executable is unknown (a parameter, a config field), an argument array that opens with `-e`,
 * `--eval`, `--print` or `--input-type` counts, given to a spawn-like call, held in an object that
 * names no other tool, or kept in a variable or returned for a later spawn.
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

export type RuntimeKind = 'runtime-eval-flag' | 'runtime-command-string'

/** A runtime executable named by path: `node`, `/usr/bin/node`, `bun.exe`, `${dir}/electron`. */
const RUNTIME_PATH = /(?:^|[\\/])(?:node|nodejs|bun|electron|deno)(?:\.exe|\.cmd)?$/iu
/** A variable or function named for a runtime, lower-cased with `_` removed: `NODE_BINARY`, `getElectronPath`. */
const RUNTIME_NAME =
  /^(?:get|resolve|find)?(?:node|nodejs|bun|electron|deno)(?:path|binary|bin|executable|exe|command|cmd|runtime)?$|execpath$|^argv0$/u
/** A flag that makes the runtime run the next argument, or standard input, as source. */
const EVAL_FLAG = /^(?:-e|-p|-pe|-ep|--eval|--print|--input-type|-)$|^--(?:eval|print|input-type)=/u
/** An eval flag that opens an argument list: `-p` and `-` are left out, as other tools take them. */
const LEADING_EVAL_FLAG = /^(?:-e|--eval|--print|--input-type)$|^--(?:eval|print|input-type)=/u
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
/** A runtime with an eval flag in a command line, or `deno eval`. */
const COMMAND =
  /(?:^|[\s;&|(`'"=])(?:[^\s;&|()'"`=]*[\\/])?(?:node|nodejs|bun|electron|deno)(?:\.exe)?['"]?(?:\s+-[^\s;&|'"`]*)*?\s+(?:-e|-p|-pe|-ep|--eval|--print|--input-type)(?=[\s=;&|'"`]|$)|(?:^|[\s;&|(`'"=])deno\s+eval\b/iu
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
 * `['-e', source]`: arguments that open with an eval flag other than `-p` and `-` (which `tsc`,
 * `ps` and `git` take), whatever runs them.
 */
function isEvalLed(node: AstNode | undefined, bindings: Bindings) {
  return mayHold(node, bindings, (value) => {
    if (value.type !== 'ArrayExpression') return false
    const [first, second] = arrayField(value, 'elements')
    const flag = constantValue(unwrap(first), bindings)
    return second !== undefined && flag !== undefined && LEADING_EVAL_FLAG.test(flag)
  })
}

/** A constant executable that is not a JavaScript runtime: `'sh'`, `'git'`, `'/usr/bin/sed'`. */
function isOtherTool(node: AstNode | undefined, bindings: Bindings) {
  const text = constantValue(node, bindings)
  return text !== undefined && !RUNTIME_PATH.test(text.trim())
}

/**
 * `spawn(runtime, ['-e', source])`, `execa(runtime, …)`, options running Electron as Node, or an
 * eval-led argument array given to a process-starting call whose executable is not a known other
 * tool.
 */
function callSpawnsEval(node: AstNode, bindings: Bindings) {
  if (!isCall(node)) return false
  const args = argumentsOf(node)
  const asNode = args.some((argument) => runsElectronAsNode(argument, bindings))
  const runtime = asNode ? -1 : args.findIndex((argument) => isRuntime(argument, bindings))
  if (asNode || runtime >= 0) {
    return args.slice(runtime + 1).some((argument) => arrayHoldsEvalFlag(argument, bindings))
  }
  if (!SPAWNING_CALL.test(calleeName(node) ?? '') || isOtherTool(args[0], bindings)) return false
  return args.some((argument) => isEvalLed(argument, bindings))
}

/** Calls that start a process, for an eval-led array whose executable is unknown. */
const SPAWNING_CALL = /spawn|exec|fork|launch|run|start/iu

/** Property values that name what is run: `{ command }`, `{ file }`, `{ executable }`. */
const EXECUTABLE_KEYS = ['command', 'file', 'executable', 'cmd', 'bin', 'program']

/**
 * `{ command: runtime, args: ['-e', source] }` (an MCP server or a launcher config), an eval-led
 * argument array in an object that names no other tool, or `{ execArgv: ['-e', …] }`.
 */
function objectSpawnsEval(node: AstNode, bindings: Bindings) {
  if (arrayHoldsEvalFlag(propertyValue(node, 'execArgv'), bindings)) return true
  const values = arrayField(node, 'properties').map((property) =>
    isAstNode(property) && property.type === 'Property'
      ? unwrap(nodeField(property, 'value'))
      : undefined,
  )
  if (values.some((value) => isRuntime(value, bindings))) {
    return values.some((value) => arrayHoldsEvalFlag(value, bindings))
  }
  const otherTool = EXECUTABLE_KEYS.some((key) => isOtherTool(propertyValue(node, key), bindings))
  return !otherTool && values.some((value) => isEvalLed(value, bindings))
}

/** `[runtime, '-e', source]` (`Bun.spawn`, `{ cmd }`), or an eval-led array on its own. */
function arraySpawnsEval(node: AstNode, context: SiteContext) {
  const { bindings, parent } = context
  const elements = arrayField(node, 'elements')
  const withRuntime = elements.some(
    (element, index) =>
      isRuntime(unwrap(element), bindings) && evalFlagFollows(elements.slice(index + 1), bindings),
  )
  // An array given to a call or held by a property is judged with its executable there; one kept
  // in a variable or returned for a later spawn is judged on its own.
  const heldForLater = parent?.type === 'VariableDeclarator' || parent?.type === 'ReturnStatement'
  return withRuntime || (heldForLater && isEvalLed(node, bindings))
}

function spawnsEval(node: AstNode, context: SiteContext) {
  if (node.type === 'ObjectExpression') return objectSpawnsEval(node, context.bindings)
  if (node.type === 'ArrayExpression') return arraySpawnsEval(node, context)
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
      COMMAND_RUNNER.test(name ?? '') && COMMAND.test(stringText(nodeField(node, 'quasi')) ?? '')
    )
  }
  if (!isCall(node) || !COMMAND_RUNNER.test(calleeName(node) ?? '')) return false
  return argumentStrings(node, bindings).some((text) => COMMAND.test(text))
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

/** A command line in a shell script, a workflow or a package.json script that runs source text. */
export function isEvalCommandLine(line: string) {
  return COMMAND.test(line)
}
