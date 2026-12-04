/**
 * A Chat the person moved to a project, once (ADR 0075). It is a Session in that project from then
 * on and still owns its Chat folder, which nothing copied into the project.
 */
export interface SessionMovedFromChat {
  /** The Chat folder the Session owns, which holds the files from its time as a Chat. */
  readonly chatFolderPath: string
  /** The project it moved to. */
  readonly projectPath: string
  readonly movedAt: number
  /**
   * The `created_order` of the Session's newest transcript node when it moved: the transcript
   * marks the move after it. Absent when the Chat had no transcript yet.
   */
  readonly afterNodeCreatedOrder?: number
}
