import fs from 'node:fs/promises'
import path from 'node:path'
import { git, gitAsTester, statusOf } from './workspace-handoff-git.test-support'

/*
 * Three paths of a checkout and what each is on disk: a plain file, an executable one, or a
 * symbolic link. Under assume-unchanged a path can become another of the three and Git says
 * nothing.
 */

export const SCRIPT = 'echo one\n'
const EXECUTABLE = 0o100

/** What the checkout holds at each of the three paths, kind and all. */
export async function kinds(checkout: string) {
  const kindOf = async (name: string) => {
    const file = path.join(checkout, name)
    const found = await fs.lstat(file)
    if (found.isSymbolicLink()) return `a link to ${await fs.readlink(file)}`
    const executable = (found.mode & EXECUTABLE) !== 0
    return `${executable ? 'an executable' : 'a plain'} file: ${await fs.readFile(file, 'utf8')}`
  }
  return {
    tool: await kindOf('tool.sh'),
    current: await kindOf('current'),
    plain: await kindOf('plain.txt'),
    marks: await git(checkout, ['ls-files', '-v', 'tool.sh', 'current', 'plain.txt']),
    status: await statusOf(checkout),
  }
}

/** `tool.sh` and `plain.txt` are plain files, and `current` is a link to `old.txt`. */
export async function commitThreeKinds(checkout: string) {
  await fs.writeFile(path.join(checkout, 'tool.sh'), SCRIPT)
  await fs.writeFile(path.join(checkout, 'plain.txt'), 'plain\n')
  await fs.symlink('old.txt', path.join(checkout, 'current'))
  await git(checkout, ['add', '.'])
  await gitAsTester(checkout, ['commit', '-m', 'a script, a file and a link'])
}

/** Under assume-unchanged: the script made executable, the link retargeted, the file a link. */
export async function changeKindsWhereGitDoesNotLook(checkout: string) {
  await git(checkout, ['update-index', '--assume-unchanged', 'tool.sh', 'current', 'plain.txt'])
  await fs.chmod(path.join(checkout, 'tool.sh'), 0o755)
  await fs.rm(path.join(checkout, 'current'))
  await fs.symlink('src/e.txt', path.join(checkout, 'current'))
  await fs.rm(path.join(checkout, 'plain.txt'))
  await fs.symlink('tool.sh', path.join(checkout, 'plain.txt'))
}
