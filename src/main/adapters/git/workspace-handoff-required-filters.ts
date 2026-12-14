import { type GitExecResult, runGit, type RunGitOptions } from './run-git'

/*
 * A filter marked `required` whose program is not installed stops Git in the middle of whatever
 * reads or writes a file under it, with text such as "clean filter 'lfs' failed". A handoff
 * names the filter and the program instead, and says so before it writes a file.
 */

/** A program named plainly, so asking the shell for it cannot run anything else. */
const PLAIN_PROGRAM = /^[\w.+/@-]+$/u
const TRUE_VALUES = new Set(['', 'true', 'yes', 'on', '1'])
/** `filter.<name>.<setting>`; a name can hold dots. */
const FILTER_SETTING = /^filter\.(?<name>.+)\.(?<setting>required|clean|smudge|process)$/u

/** A `check-attr -z` record is three fields; the value is the third. */
const RECORD_FIELDS = 3
const VALUE_FIELD = 2

export type FilterDirection = 'clean' | 'smudge'

export interface MissingFilterProgram {
  readonly filter: string
  readonly program: string
}

export type FilterSettings = Partial<Record<'required' | 'clean' | 'smudge' | 'process', string>>

/** How Git is run where the settings are read: `runGit`, or in a submodule's folder alone. */
type GitRunner = (cwd: string, args: string[], options?: RunGitOptions) => Promise<GitExecResult>

/** The checkout's filters, by name, with the settings that decide what a required one runs. */
export async function filterSettings(workingPath: string, git: GitRunner) {
  const filters = new Map<string, FilterSettings>()
  const listed = await git(workingPath, [
    'config',
    '-z',
    '--get-regexp',
    String.raw`^filter\..*\.(required|clean|smudge|process)$`,
  ])
  // Git answers 1 when no setting matches.
  if (listed.code !== 0) return filters
  for (const record of listed.stdout.split('\0')) {
    // `<key>\n<value>`, or the key alone for a setting written without a value, which is true.
    const lineBreak = record.indexOf('\n')
    const key = lineBreak < 0 ? record : record.slice(0, lineBreak)
    const value = lineBreak < 0 ? '' : record.slice(lineBreak + 1)
    const groups = FILTER_SETTING.exec(key)?.groups
    if (!groups?.name || !groups.setting) continue
    filters.set(groups.name, { ...filters.get(groups.name), [groups.setting]: value })
  }
  return filters
}

/** Asks the shell Git runs filters with, through Git itself, whether it finds `program`. */
async function shellFinds(workingPath: string, program: string, git: GitRunner) {
  const found = await git(workingPath, [
    '-c',
    'alias.openwaggle-finds=!command -v',
    'openwaggle-finds',
    program,
  ])
  // An answer that is not the shell's (Git could not run, or was stopped) proves nothing.
  return found.code === 0 || found.executionFailed === true || found.timedOut === true
}

/**
 * The required filters of a checkout whose program for `direction` the shell does not find. A
 * command that is more than a plainly named program followed by arguments is not judged.
 */
export async function missingFilterPrograms(
  workingPath: string,
  direction: FilterDirection,
  git: GitRunner = runGit,
) {
  const required = [...(await filterSettings(workingPath, git))].flatMap(([filter, settings]) => {
    if (!TRUE_VALUES.has((settings.required ?? 'false').toLowerCase())) return []
    const program = (settings.process ?? settings[direction] ?? '').trim().split(/\s+/u)[0] ?? ''
    return PLAIN_PROGRAM.test(program) ? [{ filter, program }] : []
  })
  const found = await Promise.all(
    required.map((candidate) => shellFinds(workingPath, candidate.program, git)),
  )
  const missing: MissingFilterProgram[] = required.filter((_candidate, index) => !found[index])
  return missing
}

export function missingFilterSentence(missing: MissingFilterProgram, workspace: string) {
  return `Files in ${workspace} go through the "${missing.filter}" filter, which is marked required, and its program, ${missing.program}, is not installed or not on the PATH. Install ${missing.program}, then hand the Workspace off again.`
}

/**
 * The filter each of `paths` is under in `workingPath`, by path, for the paths that have one:
 * by the attribute files the checkout holds, or, with `indexEnv`, by the ones in the index that
 * environment names.
 */
export async function filterOfEach(
  workingPath: string,
  paths: readonly string[],
  indexEnv?: Readonly<Record<string, string>>,
) {
  const filters = new Map<string, string>()
  if (paths.length === 0) return filters
  const checked = await runGit(
    workingPath,
    ['check-attr', ...(indexEnv ? ['--cached'] : []), '-z', '--stdin', 'filter'],
    { input: `${paths.join('\0')}\0`, ...(indexEnv ? { env: indexEnv } : {}) },
  )
  if (checked.code !== 0) return filters
  // `<path>\0<attribute>\0<value>\0` for each path.
  const fields = checked.stdout.split('\0')
  for (let index = VALUE_FIELD; index < fields.length; index += RECORD_FIELDS) {
    const value = fields[index] ?? ''
    const name = fields[index - VALUE_FIELD] ?? ''
    if (value !== 'unspecified' && value !== 'unset') filters.set(name, value)
  }
  return filters
}

/**
 * Refuses, before the handoff writes a file in `workingPath`, a required filter whose program is
 * missing when one of the paths `written` answers is under it.
 */
export async function assertFiltersCanWrite(
  workingPath: string,
  written: () => Promise<readonly string[]>,
) {
  const missing = await missingFilterPrograms(workingPath, 'smudge')
  if (missing.length === 0) return
  const used = new Set((await filterOfEach(workingPath, await written())).values())
  const needed = missing.find((candidate) => used.has(candidate.filter))
  if (needed) throw new Error(missingFilterSentence(needed, 'the target Workspace'))
}
