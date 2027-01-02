import { BUDGET_STEPS_WITH_PUBLISH } from './adr-budget-chain-publish.test-support.ts'

/** The budget change of the review diff UX (#820), after the publish work's. */
const REVIEW_DIFF_BUDGET_STEPS: readonly { name: string; from: number; to: number }[] = [
  // The unified review diff (file cards with collapse, viewed marks, section Stage and Revert
  // bars, PR/MR threads, the Hive rollup) adds 72,728 bytes across 52 renderer modules to main's
  // 21,974,625 (22,047,353 raw). Every module sits in one chunk, none is duplicated, and the chunks
  // load on use already, which does not lower a total of all assets: the 27,257 bytes over the
  // 22,020,096 budget are the feature's code.
  { name: 'renderer.assets.bytes', from: 22_020_096, to: 22_085_632 },
]

/** The publish steps, then this one's: the order they land in. */
export const BUDGET_STEPS_WITH_REVIEW_DIFF =
  BUDGET_STEPS_WITH_PUBLISH.concat(REVIEW_DIFF_BUDGET_STEPS)
