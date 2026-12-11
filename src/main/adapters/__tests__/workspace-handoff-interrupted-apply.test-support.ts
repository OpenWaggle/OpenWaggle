import { vi } from 'vitest'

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
export const FLAGS_SET = 'the index flags'
export const CHECKED = 'the check after the apply'
export const CHECKOUT_MOVED = 'moving the checkout'
const GIT_VERBS = ['init', 'config', 'fetch', 'cat-file', 'read-tree', 'update-ref', 'symbolic-ref']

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
vi.doMock('../git/workspace-handoff-hidden-edits', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/workspace-handoff-hidden-edits')>()
  return {
    ...real,
    writeHiddenEdits: stopping(real.writeHiddenEdits, () => HIDDEN_EDITS_WRITTEN),
  }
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
    setIndexFlags: stopping(real.setIndexFlags, () => FLAGS_SET),
    // The last thing the apply reads before it deletes its record.
    indexFlagsSet: stopping(real.indexFlagsSet, () => CHECKED),
  }
})

/** The handoff's code as an app that has just started has it. */
export async function startApp() {
  vi.resetModules()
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
