import { submoduleGit } from './workspace-handoff-submodule-state'
import type { RunGitOptions } from './run-git'

/*
 * Git LFS is set up by four `filter.lfs.*` settings, and reads its own under `lfs.*`. A person
 * who ran `git lfs install` has the four for every repository. One who ran it with `--local`
 * inside a submodule has them in that submodule's repository alone, and the repository a handoff
 * creates for the submodule in the target then had none: its LFS files arrived as pointers.
 *
 * A handoff copies those settings, and no other, from the source's repository of the submodule
 * to the one it creates. Every other setting there is the person's choice for that one
 * repository (an identity, a remote, a hook folder, another filter), and the repository the
 * handoff creates is made as `git submodule update` would make it, with none of them.
 */

const LFS_SETTINGS = String.raw`^(filter\.lfs|lfs)\.`
const FILTER_SETTING_PREFIX = 'filter.lfs.'
/** `git config` answers 1 when no setting matches. */
const NO_SETTING = 1

/** One setting as a repository's config file holds it; `value` is null for a key written alone. */
export interface LfsSetting {
  readonly key: string
  readonly value: string | null
}

/**
 * The LFS settings that the repository with the Git directory `gitDir` keeps in its own config
 * file, in the order they are written, a key with several values once for each.
 */
export async function ownLfsSettings(gitDir: string) {
  const listed = await submoduleGit(gitDir, [
    'config',
    '--local',
    '-z',
    '--get-regexp',
    LFS_SETTINGS,
  ])
  if (listed.code === NO_SETTING) return []
  if (listed.code !== 0) {
    throw new Error(
      `Reading the Git LFS settings of the repository at ${gitDir} failed: ${listed.stderr.trim() || 'Git returned an error.'}`,
    )
  }
  const settings: LfsSetting[] = listed.stdout
    .split('\0')
    .filter((record) => record !== '')
    .map((record) => {
      // `<key>\n<value>`, or the key alone for a setting written without a value.
      const lineBreak = record.indexOf('\n')
      return lineBreak < 0
        ? { key: record, value: null }
        : { key: record.slice(0, lineBreak), value: record.slice(lineBreak + 1) }
    })
  return settings
}

/** The arguments that write one setting to a repository's own config file. */
export function lfsSettingArguments(setting: LfsSetting) {
  // A key written alone is true. "--" keeps a value that starts with a dash from being an option.
  return ['config', '--local', '--add', '--', setting.key, setting.value ?? 'true']
}

/**
 * Runs Git in `folder`, which is in no repository, as a repository with `settings` in its own
 * config file would read its filter settings: the person's settings for every repository, and
 * these over them.
 */
export function gitWithLfsFilter(settings: readonly LfsSetting[]) {
  const given = settings
    .filter((setting) => setting.key.startsWith(FILTER_SETTING_PREFIX))
    .flatMap((setting) => [
      '-c',
      setting.value === null ? setting.key : `${setting.key}=${setting.value}`,
    ])
  return (folder: string, args: string[], options?: RunGitOptions) =>
    submoduleGit(folder, [...given, ...args], options)
}
