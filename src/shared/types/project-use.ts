/**
 * One project's **Project use** (CONTEXT.md): the Sessions the person started there in the window
 * the Host counts (the last 30 days), archived included and Workers left out.
 */
export interface ProjectUse {
  readonly projectPath: string
  readonly sessionCount: number
  /** Creation time of the newest of those Sessions, the tie-break between equal counts. */
  readonly lastSessionAt: number
}
