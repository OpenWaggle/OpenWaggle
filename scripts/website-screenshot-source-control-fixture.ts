import fs from 'node:fs/promises'
import path from 'node:path'

/*
 * Source control hosts for the screenshots, with no real CLI, sign-in or token. The capture puts
 * a folder of stand-in `gh`, `glab` and `src` commands first on the app's PATH. Each answers only
 * the check that tells OpenWaggle it is installed (`--version`, or `--help` for `src`) and refuses
 * everything else. The app puts its login shell's PATH before the one it was launched with
 * (`desktop-shell-environment.ts`), and a login shell's system profile adds folders such as
 * `/usr/local/bin` or `/opt/homebrew/bin`, where a real CLI may be. So the scratch HOME also gets a
 * zsh, bash and fish login file that puts the stand-ins first again: with any of those shells, no
 * capture runs the machine's own CLI, which could sign in from its keychain whatever HOME says.
 * Another login shell keeps its own order. The hosts themselves are CLI config files in the
 * scratch HOME, with an invented login and no token, written only while a capture needs them:
 * with none, Settings lists no host and every other image stays as it was.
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

/** `value` as one single-quoted word, for sh and for fish. */
function quoted(value: string, shell: 'posix' | 'fish') {
  const escaped =
    shell === 'fish'
      ? value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
      : value.replaceAll("'", "'\\''")
  return `'${escaped}'`
}

/**
 * The login files that put `shimDirectory` first on a login shell's PATH, after the system
 * profile's own folders: zsh reads `.zlogin` last, a login bash reads `.bash_login` when the HOME
 * has no `.bash_profile`, and fish reads every `conf.d` file. None of them is a file another
 * capture writes (`.zshrc`, `.bashrc`).
 */
function loginShellFiles(homeDir: string, shimDirectory: string) {
  const posix = `export PATH=${quoted(shimDirectory, 'posix')}:"$PATH"\n`
  return [
    { file: path.join(homeDir, '.zlogin'), contents: posix },
    { file: path.join(homeDir, '.bash_login'), contents: posix },
    {
      file: path.join(homeDir, '.config', 'fish', 'conf.d', 'openwaggle-screenshot-clis.fish'),
      contents: `set -gx PATH ${quoted(shimDirectory, 'fish')} $PATH\n`,
    },
  ]
}

/** Writes the login files that keep the stand-in commands first in the app's login shell. */
export async function putShimsFirstInLoginShells(homeDir: string, shimDirectory: string) {
  for (const { file, contents } of loginShellFiles(homeDir, shimDirectory)) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, contents)
  }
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
