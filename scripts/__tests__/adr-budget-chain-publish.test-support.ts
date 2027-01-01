import { CLONE_BUDGET_STEPS } from './adr-budget-chain-clone.test-support.ts'

/** The budget changes of publishing a local repository (#702 story 68, #828), after the clone work's. */
const PUBLISH_BUDGET_STEPS: readonly { name: string; from: number; to: number }[] = [
  // The lazy `PublishRepositoryDialog` chunk (22.9 KB raw: host, owner, name, visibility and
  // description fields, the result and partial-failure views) and the sidebar and diff panel
  // entries take the build to 573 files and 21,966,625 bytes, against main's 572 and 21,954,560
  // (files round up to 576). The dialog is one lazy chunk and cannot shrink 12,065 bytes to fit;
  // initial, chat-surface and chat-ready budgets hold.
  { name: 'renderer.assets.files', from: 572, to: 576 },
  { name: 'renderer.assets.bytes', from: 21_954_560, to: 22_020_096 },
]

/** The clone steps, then this one's: the order they land in. */
export const BUDGET_STEPS_WITH_PUBLISH = CLONE_BUDGET_STEPS.concat(PUBLISH_BUDGET_STEPS)
