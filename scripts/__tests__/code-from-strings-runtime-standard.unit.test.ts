import { describe, expect, it } from 'vitest'
import { collectCodeFromStringsViolations } from '../standards/code-from-strings'

function kindsOf(source: string, file = 'src/main/spawn.ts') {
  return collectCodeFromStringsViolations(file, source).map(
    (violation) => /^\[([a-z-]+)\]/u.exec(violation.message)?.[1],
  )
}

describe('no code run from strings: a JavaScript runtime started on source text', () => {
  it.each([
    "spawn(process.execPath, ['-e', source])",
    "spawnSync(process.execPath, ['--no-warnings', '--eval', source])",
    "execFileSync('node', ['-p', 'process.version'])",
    "spawn(process.execPath, ['-pe', 'process.version'])",
    "execa('bun', ['--print', expression])",
    "spawn(childScriptRuntime.executable(), ['-e', SOURCE, argument])",
    "spawnSync(subject.executable(), ['-e', SOURCE])",
    "const args = ['--eval', SOURCE]\nspawn(process.execPath, args)",
    "Bun.spawn([process.execPath, '-e', source])",
    "Bun.spawn({ cmd: ['node', '--input-type=module'], stdin: 'pipe' })",
    "spawn(binary, ['-e', source], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' } })",
    "spawn(process.execPath, ['--import', loader, '-e', source])",
    "spawn(process.execPath, ['--import', 'data:text/javascript,1', script])",
    "spawn(process.execPath, ['--import=data:text/javascript,1', script])",
    "spawn('/usr/local/bin/node', ['-'], { stdio: 'pipe' })",
    "spawn(NODE_BINARY, ['-e', source])",
    "fork(entry, [], { execArgv: ['--eval', source] })",
    "const server = { command: process.execPath, args: ['-e', SERVER] }",
    "const app = { executable: process.execPath, leadingArguments: ['-e', source] }",
    "launchGui(process.execPath, {}, ['-e', ''])",
    "const executablePath = process.execPath\nnodePty.spawn(executablePath, ['-e', script])",
    "const bin = 'node'\nspawn(bin, ['-e', p])",
    "function helper() {\n  return [process.execPath, '-e', source]\n}",
    "expect(spawn(process.execPath, ['-e', source])).toBeDefined()",
  ])('flags a runtime spawned with an eval flag: %s', (source) => {
    expect(kindsOf(source)).toContain('runtime-eval-flag')
  })

  it.each([
    'execSync(\'node -e "process.exit(1)"\')',
    'exec(`bun --eval ${source}`)',
    "spawn('sh', ['-c', 'cd app && node -p 1'])",
    'await $`node -e ${source}`',
    'runBuild(\'node --no-warnings -e "process.exit(7)"\')',
    "execSync('/usr/bin/node -p 1')",
    'execSync(\'deno eval "1"\')',
    'execSync(`CURRENT=$(node -p "require(\'./package.json\').version")`)',
  ])('flags a command line that runs source text: %s', (source) => {
    expect(kindsOf(source)).toContain('runtime-command-string')
  })

  it.each([
    "spawn('sh', ['-e', script])",
    "execFile('git', ['cat-file', '-e', ref])",
    "execFile('tsc', ['-p', 'tsconfig.json'])",
    "spawn('docker', ['run', '-e', 'A=1', image])",
    "spawn('sudo', ['-p', prompt, command])",
    "spawn(process.execPath, [scriptPath, '-e', value])",
    "spawn(process.execPath, [entry, '-p', port])",
    "execFileSync('ps', ['-o', 'args=', '-p', pid])",
    "const ENV_FLAGS = new Set(['-e', '--env'])",
    "const launcher = { command: 'docker', args: ['run', ...names.flatMap((name) => ['-e', name])] }",
    "const shell = { command: 'sh', args: ['-e', script] }",
    "const parents = commits.flatMap((parent) => ['-p', parent])",
    'spawn(process.execPath, [entry], { env })',
    "spawn(process.execPath, ['--no-warnings', entry, '--eval-mode'])",
    "execSync('git cat-file -e HEAD')",
    "execSync('tsc -p tsconfig.json')",
    "execSync('docker run -e NODE_ENV=production image')",
    "throw new Error('node -p did not report its executable path')",
    "const note = 'run node -e 1 to check'",
    "await writeFile(file, JSON.stringify({ scripts: { build: 'node -e 0' } }))",
    // An eval-led array whose executable is not a JavaScript runtime, or is unknown.
    "const args = ['-e', pattern, file]\nexecFileSync('grep', args)",
    "const envArgs = ['-e', `A=${v}`]\nspawn('docker', ['run', ...envArgs, image])",
    "function grepArguments() {\n  return ['-e', pattern]\n}",
    "spawn(bin, ['-e', p])",
    "launch({ executable: binary, args: ['-e', source] })",
    "nodePty.spawn(executablePath, ['-e', script], options)",
    "spawn('docker', ['run', 'node', '-e', 'A=1'])",
    // Data an assertion compares with.
    "expect(argsOf(call)).toEqual(['node', '-e', 'x'])",
    "expect(spawnMock).toHaveBeenCalledWith(process.execPath, expect.arrayContaining(['-e']))",
    "expect(config).toEqual({ command: 'node', args: ['-e', 'x'] })",
    "expect(spawn).toHaveBeenCalledWith(process.execPath, ['-e', 'x'])",
  ])('passes another tool, a script argument or data: %s', (source) => {
    expect(kindsOf(source)).toEqual([])
  })

  it.each([
    ['.github/workflows/release.yml', 'jobs:\n  x:\n    steps:\n      - run: node -p "1"', 4],
    ['scripts/setup.sh', '#!/bin/sh\nset -e\nnode --eval "1"', 3],
    ['package.json', '{\n  "scripts": {\n    "build": "node -e 0"\n  }\n}', 3],
  ])('flags a command line in %s', (file, contents, line) => {
    expect(collectCodeFromStringsViolations(file, contents)).toEqual([
      expect.objectContaining({ detail: `${file}:${line}` }),
    ])
  })

  it.each([
    ['.github/workflows/ci.yml', '# node -e is not allowed\n- run: bun scripts/check.ts'],
    ['scripts/setup.sh', 'set -e\ngit cat-file -e HEAD\ntsc -p tsconfig.json'],
    ['docs/guide.md', 'Run `node -e 1` to see.'],
  ])('passes %s without one', (file, contents) => {
    expect(collectCodeFromStringsViolations(file, contents)).toEqual([])
  })
})
