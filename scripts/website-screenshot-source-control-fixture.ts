import fs from 'node:fs/promises'
import path from 'node:path'

/*
 * Source control hosts for the screenshots, with no real CLI, sign-in or token. The capture puts
 * a folder of stand-in `gh`, `glab` and `src` commands first on the app's PATH. Each answers only
 * the check that tells OpenWaggle it is installed (`--version`, or `--help` for `src`) and refuses
 * everything else, so no capture reaches a host or reads a keychain, whatever the machine has
 * installed. The hosts themselves are CLI config files in the scratch HOME, written only while a
 * capture needs them: with none, Settings lists no host and every other image stays as it was.
 */

const FIXTURE_BIN_DIRECTORY = 'source-control-bin'
const CLI_NAMES = ['gh', 'glab', 'src'] as const
/** Read and run for everyone, as an installed command is. */
const EXECUTABLE_MODE = 0o755
/** `src` writes `hosts.json` indented by two spaces. */
const JSON_INDENT = 2

/** An invented login, the same on every host. */
export const FIXTURE_SOURCE_CONTROL_LOGIN = 'sam'
/** A self-managed GitLab, as the docs' examples name one. */
export const FIXTURE_GITLAB_HOST = 'git.acme.io'

function cliShim(name: string) {
  return [
    '#!/bin/sh',
    '# A screenshot fixture: it answers only the installed check.',
    'case "$1" in',
    `  --version|--help) echo "${name} fixture"; exit 0 ;;`,
    'esac',
    `echo "${name} fixture: no host is reachable from a screenshot capture" >&2`,
    'exit 1',
    '',
  ].join('\n')
}

/** Writes the stand-in commands under `root` and answers the folder to put first on PATH. */
export async function writeSourceControlCliShims(root: string) {
  const directory = path.join(root, FIXTURE_BIN_DIRECTORY)
  await fs.mkdir(directory, { recursive: true })
  await Promise.all(
    CLI_NAMES.map((name) =>
      fs.writeFile(path.join(directory, name), cliShim(name), { mode: EXECUTABLE_MODE }),
    ),
  )
  return directory
}

/** The app's PATH: the stand-in commands, then the caller's own PATH. */
export function sourceControlFixturePath(shimDirectory: string, inherited: string | undefined) {
  return inherited ? `${shimDirectory}${path.delimiter}${inherited}` : shimDirectory
}

/** Each CLI's config file in HOME, as gh, glab and src write them, with no token in any. */
function hostConfigFiles(homeDir: string) {
  const config = path.join(homeDir, '.config')
  const login = FIXTURE_SOURCE_CONTROL_LOGIN
  return [
    {
      file: path.join(config, 'gh', 'hosts.yml'),
      contents: `github.com:\n    users:\n        ${login}:\n    git_protocol: https\n    user: ${login}\n`,
    },
    {
      file: path.join(config, 'glab-cli', 'config.yml'),
      contents: `hosts:\n    ${FIXTURE_GITLAB_HOST}:\n        api_protocol: https\n        git_protocol: ssh\n        user: ${login}\n`,
    },
    {
      file: path.join(config, 'src', 'hosts.json'),
      contents: `${JSON.stringify({ 'source.tanstack.com': { user: login } }, null, JSON_INDENT)}\n`,
    },
  ]
}

/**
 * Runs `step` with one host per provider signed in through its CLI: github.com, a self-managed
 * GitLab and source.tanstack.com. The config files are removed afterwards, whatever `step` does.
 */
export async function withSourceControlHosts<T>(homeDir: string, step: () => Promise<T>) {
  const files = hostConfigFiles(homeDir)
  try {
    for (const { file, contents } of files) {
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, contents)
    }
    return await step()
  } finally {
    await Promise.all(files.map(({ file }) => fs.rm(file, { force: true })))
  }
}
