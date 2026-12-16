import fs from 'node:fs/promises'
import path from 'node:path'
import { vi } from 'vitest'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  git,
  statusOf,
} from './workspace-handoff-git.test-support'

/*
 * A handoff apply that stops between two of its steps, as when the app quits: the step named is
 * done, and nothing after it runs, not even the undo a refusal gets. Each step the apply takes is
 * wrapped, so the test names the one to stop after.
 *
 * An app that is started again has nothing in memory and holds no lock. `startApp` gives the
 * handoff's code loaded anew, which is that.
 */

const crash: { after: string | null; reached: () => void } = {
  after: null,
  reached: () => undefined,
}

/** `step`, which never answers once it is the one to stop after. */
function stopping<Args extends readonly unknown[], Result>(
  step: (...args: Args) => Promise<Result>,
  nameOf: (...args: Args) => string,
) {
  return async (...args: Args) => {
    const result = await step(...args)
    if (crash.after !== nameOf(...args)) return result
    crash.reached()
    return new Promise<Result>(() => undefined)
  }
}

export const RECORD_WRITTEN = 'the record of the apply'
export const HIDDEN_EDITS_WRITTEN = 'the edits Git does not look at'
export const BYTES_OUT_OF_GIT = 'the bytes of a file, out of Git'
export const FLAGS_SET = 'the index flags'
export const SUBMODULES_BACK = 'the submodules, back'
export const HIDDEN_EDITS_BACK = 'the edits Git does not look at, back'
export const EMPTY_FOLDERS_BACK = 'the empty folders, back'
export const CHECKED = 'the check after the apply'
/** The same steps inside the submodule `lib`, which has an index and files of its own. */
export const HIDDEN_EDITS_WRITTEN_IN_SUBMODULE = `${HIDDEN_EDITS_WRITTEN}, in lib`
export const HIDDEN_EDITS_BACK_IN_SUBMODULE = `${HIDDEN_EDITS_BACK}, in lib`
export const FLAGS_SET_IN_SUBMODULE = `${FLAGS_SET}, in lib`

/** A step's name, by the checkout it is taken in: the project's, or the submodule's. */
function stepIn(workingPath: string, step: string) {
  return path.basename(workingPath) === 'lib' ? `${step}, in lib` : step
}
export const CHECKOUT_MOVED = 'moving the checkout'
const GIT_VERBS = ['init', 'config', 'fetch', 'cat-file', 'read-tree', 'update-ref', 'symbolic-ref']

/**
 * Wraps each step of the modules that are loaded next. A wrapped module keeps the code it was
 * made from, and with it everything that code holds in memory, so the steps are wrapped again
 * for each app that starts: its wrapped modules are then loaded anew like the rest.
 */
function wrapSteps() {
  vi.doMock('../git/workspace-handoff-apply-marker', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/workspace-handoff-apply-marker')>()
    return { ...real, writeApplyMarker: stopping(real.writeApplyMarker, () => RECORD_WRITTEN) }
  })
  vi.doMock('../git/workspace-handoff-git', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/workspace-handoff-git')>()
    // Named as the apply names it: "Workspace handoff index patch".
    return { ...real, applyTreeDelta: stopping(real.applyTreeDelta, (input) => input.operation) }
  })
  vi.doMock('../git/workspace-handoff-worktree-delta', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/workspace-handoff-worktree-delta')>()
    return {
      ...real,
      applyWorktreeDelta: stopping(real.applyWorktreeDelta, (input) => input.operation),
    }
  })
  vi.doMock('../git/stream-git', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/stream-git')>()
    return {
      ...real,
      // Git has written a file's bytes to a new file, which is not yet moved onto its path.
      streamGitIntoFile: stopping(real.streamGitIntoFile, (_cwd, args) =>
        args[0] === 'cat-file' && args[1] === 'blob' ? BYTES_OUT_OF_GIT : '',
      ),
    }
  })
  vi.doMock('../git/workspace-handoff-hidden-edits', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/workspace-handoff-hidden-edits')>()
    return {
      ...real,
      writeHiddenEdits: stopping(real.writeHiddenEdits, (workingPath) =>
        stepIn(workingPath, HIDDEN_EDITS_WRITTEN),
      ),
      takeBackHiddenEdits: stopping(real.takeBackHiddenEdits, (input) =>
        stepIn(input.workingPath, HIDDEN_EDITS_BACK),
      ),
    }
  })
  vi.doMock('../git/workspace-handoff-submodule-undo', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/workspace-handoff-submodule-undo')>()
    return {
      ...real,
      undoSubmoduleCarries: stopping(real.undoSubmoduleCarries, () => SUBMODULES_BACK),
    }
  })
  vi.doMock('../git/workspace-handoff-empty-folders', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/workspace-handoff-empty-folders')>()
    return { ...real, recreateFolders: stopping(real.recreateFolders, () => EMPTY_FOLDERS_BACK) }
  })
  vi.doMock('../git/workspace-handoff-submodule-carry', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/workspace-handoff-submodule-carry')>()
    return {
      ...real,
      // "Checking out: read-tree": what the carry says it does, and the Git command it runs for it.
      carryGit: stopping(
        real.carryGit,
        (_carry, args, operation) =>
          `${operation}: ${args.find((argument) => GIT_VERBS.includes(argument)) ?? ''}`,
      ),
      moveCheckout: stopping(real.moveCheckout, () => CHECKOUT_MOVED),
    }
  })
  vi.doMock('../git/workspace-handoff-index-flags', async (importOriginal) => {
    const real = await importOriginal<typeof import('../git/workspace-handoff-index-flags')>()
    return {
      ...real,
      setIndexFlags: stopping(real.setIndexFlags, (workingPath) => stepIn(workingPath, FLAGS_SET)),
      // The last thing the apply reads before it deletes its record.
      indexFlagsSet: stopping(real.indexFlagsSet, () => CHECKED),
    }
  })
}
wrapSteps()

/** The handoff's code as an app that has just started has it. */
export async function startApp() {
  vi.resetModules()
  wrapSteps()
  crash.after = null
  const [snapshot, restore, birth] = await Promise.all([
    import('../git/workspace-handoff-snapshot'),
    import('../git/workspace-handoff-restore'),
    import('../pi/agent-kernel/session-worktree-birth-support'),
  ])
  return {
    capture: snapshot.captureWorkspaceHandoffSeed,
    apply: snapshot.applyWorkspaceHandoffSeed,
    rollBack: restore.restoreWorkspaceHandoffSeed,
    applyPending: birth.applyPendingHandoffSeed,
  }
}

/** Runs `apply` until the step named is done and leaves it there for good: the app has quit. */
export async function stoppedAfter(step: string, apply: () => Promise<unknown>) {
  const reached = new Promise<string>((resolve) => {
    crash.reached = () => resolve('stopped')
  })
  crash.after = step
  const ended = apply().then(
    () => 'it finished',
    (error: unknown) => `it was refused: ${String(error)}`,
  )
  const how = await Promise.race([reached, ended])
  if (how !== 'stopped') throw new Error(`The apply never stopped after "${step}": ${how}`)
}

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
/** The ref an apply or a rollback keeps in the checkout while it runs. */
export const RECORD = 'refs/worktree/openwaggle/handoff-apply'

/**
 * A repository and another checkout of it, `target`, which holds an empty `docs` folder. The
 * source has a staged file, an edited one, two new ones (one in `docs`), one edited and marked
 * assume-unchanged, and a submodule with a new commit, a staged file and a new file of its own.
 */
export async function sourceWithEveryKindOfChange() {
  const { temporaryRoot, repository } = await createHandoffRepository()
  const { folder } = await addSubmodule({ temporaryRoot, repository })
  const target = path.join(temporaryRoot, 'existing')
  await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
  await fs.mkdir(path.join(target, 'docs'))
  await fs.writeFile(path.join(repository, 'staged.txt'), 'staged\n')
  await git(repository, ['add', 'staged.txt'])
  await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')
  await fs.writeFile(path.join(repository, 'new.txt'), 'new\n')
  await fs.mkdir(path.join(repository, 'docs'))
  await fs.writeFile(path.join(repository, 'docs', 'new.txt'), 'new\n')
  await git(repository, ['update-index', '--assume-unchanged', 'old.txt'])
  await fs.writeFile(path.join(repository, 'old.txt'), 'edited, and Git is not to look\n')
  await commitInSubmodule(folder, 'two\n')
  await fs.writeFile(path.join(folder, 'staged-in-lib.txt'), 'staged\n')
  await git(folder, ['add', 'staged-in-lib.txt'])
  await fs.writeFile(path.join(folder, 'new-in-lib.txt'), 'new\n')
  return {
    temporaryRoot,
    repository,
    target,
    /** The target gets the submodule checked out, at the commit its HEAD names: an older one. */
    checkOutSubmoduleInTarget: () =>
      git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init']),
  }
}

/** What the handoff brings, read the same way in the source and in the target. */
export async function carried(checkout: string) {
  const lib = path.join(checkout, 'lib')
  return {
    status: await statusOf(checkout),
    flags: await git(checkout, ['ls-files', '-v', 'old.txt']),
    hiddenEdit: await fs.readFile(path.join(checkout, 'old.txt'), 'utf8'),
    submoduleCommit: await git(lib, ['rev-parse', 'HEAD']),
    submoduleStatus: await statusOf(lib),
  }
}

/** The record of an apply or a rollback under way in `checkout`, or nothing. */
export function recordIn(checkout: string) {
  return git(checkout, ['for-each-ref', '--format=%(refname)', 'refs/worktree'])
}
