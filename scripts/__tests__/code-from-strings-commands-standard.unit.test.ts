import { describe, expect, it } from 'vitest'
import { collectCodeFromStringsViolations } from '../standards/code-from-strings'

function linesOf(file: string, contents: string) {
  return collectCodeFromStringsViolations(file, contents).map((violation) =>
    Number(violation.detail?.split(':').at(-1)),
  )
}

function kindsOf(source: string) {
  return collectCodeFromStringsViolations('src/main/spawn.ts', source).map(
    (violation) => /^\[([a-z-]+)\]/u.exec(violation.message)?.[1],
  )
}

describe('no code run from strings: command files', () => {
  it.each([
    // Continued lines are joined, and the site is the line the command starts on.
    ['scripts/setup.sh', 'set -e\nnode \\\n  --no-warnings \\\n  -e "1"', 2],
    ['scripts/benchmark/Dockerfile', 'FROM node:24\nRUN apt-get update \\\n  && node -e "1"', 2],
    ['scripts/build.ps1', 'node `\n  -e "1"', 1],
    ['scripts/build.cmd', 'node ^\n  -e "1"', 1],
    // Standard input: `-` and heredocs.
    ['scripts/setup.sh', "node - <<'EOF'\nconsole.log(1)\nEOF", 1],
    ['scripts/setup.sh', 'node <<EOF\nconsole.log(1)\nEOF', 1],
    ['scripts/setup.sh', 'cat probe | bun -', 1],
    ['scripts/setup.sh', 'deno - < probe', 1],
    [
      '.github/workflows/ci.yml',
      "      - run: |\n          node <<'EOF'\n          1\n          EOF",
      2,
    ],
    // tsx and ts-node, also through a launcher, and after environment assignments.
    ['package.json', '{\n  "scripts": {\n    "probe": "bunx tsx -e 1"\n  }\n}', 3],
    ['package.json', '{ "scripts": { "probe": "npx --yes tsx --eval 1" } }', 1],
    ['package.json', '{ "scripts": { "probe": "pnpm dlx tsx -e 1" } }', 1],
    ['package.json', '{ "scripts": { "probe": "ts-node -p 1" } }', 1],
    ['package.json', '{ "scripts": { "probe": "tsc && FOO=1 node -e 1" } }', 1],
    ['scripts/setup.sh', 'exec env NODE_OPTIONS= node -e 1', 1],
    // Hooks, Docker, Make, PowerShell, cmd and project actions.
    ['.husky/pre-push', '#!/bin/sh\nexec bun -e "1"', 2],
    ['scripts/benchmark/Dockerfile', 'FROM node:24\nRUN node -e "1"', 2],
    ['scripts/benchmark/Dockerfile.ci', 'CMD ["node", "--no-warnings", "-e", "1"]', 1],
    ['Makefile', 'probe:\n\t@node -e "1"', 2],
    ['scripts/build.ps1', '& node -e "1"', 1],
    ['scripts/build.cmd', '@echo off\ncall node -e "1"', 2],
    ['.openwaggle/actions.json', '{\n  "command": "node -e 1",\n  "directory": "."\n}', 2],
    ['scripts/setup.sh', 'sh -c "node -p 1"', 1],
    ['scripts/setup.sh', "bash -lc 'node -e 1'", 1],
    ['scripts/build.cmd', 'cmd /c node -e 1', 1],
    // Shell keywords start a command.
    ['scripts/setup.sh', 'if true; then node -e 1; fi', 1],
    ['scripts/setup.sh', 'for f in a; do node -e 1; done', 1],
    ['scripts/setup.sh', 'if false; then :; else node -e 1; fi', 1],
    ['scripts/setup.sh', 'if false; then :; elif node -e 1; then :; fi', 1],
    ['scripts/setup.sh', 'while ! node -e 1; do sleep 1; done', 1],
    // Launchers, with their options, option values and numbers.
    ['scripts/setup.sh', 'timeout 30 node -e 1', 1],
    ['scripts/setup.sh', 'timeout -s KILL 30s node -e 1', 1],
    ['scripts/setup.sh', 'sudo -E node -e 1', 1],
    ['scripts/setup.sh', 'sudo -u root node -e 1', 1],
    ['scripts/setup.sh', 'time node -e 1', 1],
    ['scripts/setup.sh', 'nohup node -e 1 &', 1],
    ['scripts/setup.sh', 'command node -e 1', 1],
    ['scripts/setup.sh', 'ls | xargs -n1 node -e 1', 1],
    ['scripts/setup.sh', 'xvfb-run -a node -e 1', 1],
    // A command substitution in double quotes runs.
    ['scripts/setup.sh', 'echo "$(node -p 1)"', 1],
    // A quoted runtime path with spaces, and a PowerShell assignment.
    ['scripts/build.ps1', String.raw`& "C:\Program Files\nodejs\node.exe" -e "1"`, 1],
    ['scripts/build.ps1', '$version = node -p "require(\'./package.json\').version"', 1],
    // .bash files, and an extensionless file a shell runs.
    ['scripts/setup.bash', 'node -e 1', 1],
    ['scripts/release-tool', '#!/usr/bin/env bash\nset -e\nnode -e 1', 3],
    ['scripts/release-tool', '#!/bin/sh\nbun -p 1', 2],
  ])('flags a runtime on source text in %s: %s', (file, contents, line) => {
    expect(linesOf(file, contents)).toEqual([line])
  })

  it('flags an actions/github-script step, which runs its script input as JavaScript', () => {
    const workflow = [
      'steps:',
      '  - uses: actions/github-script@v7',
      '    with:',
      '      script: |',
      "        core.info('hello')",
    ].join('\n')

    expect(collectCodeFromStringsViolations('.github/workflows/ci.yml', workflow)).toEqual([
      expect.objectContaining({
        message: expect.stringContaining('[workflow-script]'),
        detail: '.github/workflows/ci.yml:2',
      }),
    ])
  })

  it('flags the base branch nightly step that read the version with node -p', () => {
    // Verbatim from 2d53af82c:.github/workflows/nightly.yml, lines 138-144.
    const step = [
      '      - name: Verify Windows installer',
      "        if: matrix.label == 'Windows'",
      '        shell: pwsh',
      '        run: |',
      '          $version = node -p "require(\'./package.json\').version"',
      '          $installerPath = Join-Path $PWD "dist/openwaggle-$version-x64.exe"',
      '          bun scripts/verify-windows-installer.ts "$installerPath"',
    ].join('\n')

    expect(linesOf('.github/workflows/nightly.yml', step)).toEqual([5])
  })

  it.each(['node {0}', 'bun {0}', 'deno run {0}', 'tsx {0}', '"node {0}"'])(
    'flags a workflow step whose shell is a JavaScript runtime: shell: %s',
    (shell) => {
      const step = `    steps:\n      - shell: ${shell}\n        run: console.log(1)`
      expect(collectCodeFromStringsViolations('.github/workflows/ci.yml', step)).toEqual([
        expect.objectContaining({
          message: expect.stringContaining('[workflow-script]'),
          detail: '.github/workflows/ci.yml:2',
        }),
      ])
    },
  )

  it.each([
    // Quoted text is an argument, not a command.
    ['scripts/setup.sh', "echo 'a; node -e b'"],
    ['scripts/setup.sh', 'MSG="use; node -p"'],
    ['scripts/setup.sh', 'grep -E "(node -e|bun -p)" file'],
    ['scripts/build.ps1', 'Write-Host "run; node -e 1"'],
    // package.json is read for its scripts only, actions.json for its commands.
    [
      'package.json',
      '{\n  "description": "node -e is banned",\n  "scripts": { "x": "bun x.ts" }\n}',
    ],
    ['.openwaggle/actions.json', '{ "actions": [{ "name": "node -e 1", "command": "bun x.ts" }] }'],
    // A launcher before another tool, and a shell that is not a runtime.
    ['scripts/setup.sh', 'sudo docker run node -e FOO=1'],
    ['scripts/setup.sh', 'timeout 30 grep -e node file'],
    ['.github/workflows/ci.yml', '      - shell: bash\n        run: echo node'],
    // An extensionless file no shell runs.
    ['LICENSE', 'Permission; node -e 1'],
    ['scripts/tool', '#!/usr/bin/env python3\nos.system("x; node -e 1")'],
  ])('passes quoted text and non-commands in %s: %s', (file, contents) => {
    expect(collectCodeFromStringsViolations(file, contents)).toEqual([])
  })

  it.each([
    // docker's -e, an echoed word and other tools are not a runtime in command position.
    ['scripts/setup.sh', 'docker run node -e FOO=1'],
    ['scripts/setup.sh', 'docker run -e NODE_ENV=production node script.ts'],
    ['scripts/setup.sh', 'echo node -e 1'],
    ['scripts/setup.sh', 'echo "node -e 1"'],
    ['scripts/setup.sh', "printf '%s\\n' bun -"],
    ['scripts/setup.sh', 'nodemon -e ts'],
    ['scripts/setup.sh', 'node script.ts -e value'],
    ['scripts/setup.sh', 'node --test \\\n  scripts/probe.ts'],
    ['scripts/setup.sh', 'node scripts/x.ts - <<EOF\nEOF'],
    ['scripts/setup.sh', 'grep -e node -e bun file'],
    ['.github/workflows/ci.yml', 'name: node -e 1\n- uses: actions/checkout@v4'],
    ['scripts/build.ps1', '# node -e 1\nnode scripts/build.ts'],
    ['scripts/build.cmd', 'REM node -e 1\n:: node -e 1\nnode scripts/build.ts'],
    ['scripts/benchmark/Dockerfile', 'FROM node:24\nRUN npm install -g tsx\nCMD ["node", "x.ts"]'],
    ['.openwaggle/actions.json', '{ "command": "bun install --frozen-lockfile" }'],
    ['scripts/dev.txt', 'node -e 1'],
  ])('passes %s without one: %s', (file, contents) => {
    expect(collectCodeFromStringsViolations(file, contents)).toEqual([])
  })

  it.each([
    'execSync(\'npx tsx -e "1"\')',
    "execSync('node - <<EOF\\n1\\nEOF')",
    'exec(`bunx tsx --eval ${code}`)',
    "spawn('sh', ['-c', 'cat probe | node -'])",
    "execSync('FOO=1 ts-node -p 1')",
  ])('flags a command line in code: %s', (source) => {
    expect(kindsOf(source)).toContain('runtime-command-string')
  })

  it.each([
    "execSync('docker run node -e FOO=1 image')",
    "execSync('echo node -e 1')",
    "execSync('grep -e node file')",
  ])('passes a command line that runs no runtime on source text: %s', (source) => {
    expect(kindsOf(source)).toEqual([])
  })

  it('flags tsx and ts-node in an argument array', () => {
    expect(kindsOf("spawn('npx', ['tsx', '-e', source])")).toContain('runtime-eval-flag')
    expect(kindsOf("spawnSync('ts-node', ['--eval', source])")).toContain('runtime-eval-flag')
  })

  // A digit word is an option's value or a number; an unbounded launcher run backtracked
  // exponentially (about 1.5 s on this line), so this line would time the test out.
  it('reads a long launcher line that does not match in linear time', { timeout: 500 }, () => {
    const line = `sudo${' -a 0'.repeat(32)} node script.ts`
    expect(linesOf('scripts/setup.sh', line)).toEqual([])
  })
})
