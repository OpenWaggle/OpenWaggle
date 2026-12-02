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
})
