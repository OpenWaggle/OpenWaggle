import { listProcesses, type ProcessRow } from './app-processes'

/**
 * The processes of one app this script launched, followed by ancestry: a process is the app's when
 * it descends from a process the script started for it, and it stays the app's once its parent has
 * exited. No command line is matched, so a process that only names the app's directory, or runs
 * the same Electron for someone else, is never counted or stopped.
 *
 * Each `observe` reads the process table once. Call it while the window still runs: the Session
 * Host is the window's child until the window quits, and is not found after that.
 *
 * A process id seen with another command line is taken for another process that was given the id,
 * and is followed again only as the child of a process still followed. So a process that replaces
 * its command line after its parent exited is no longer followed: leaving it running is the safe
 * side of that guess, since what is followed is killed.
 */
export class AppProcessTracker {
  /** Each process of the app with its command line, `null` until it is first seen. */
  private readonly known = new Map<number, string | null>()
  /** Candidate pids verified against the live process table on the next `observe`. */
  private readonly guarded = new Map<
    number,
    { readonly matches: (row: ProcessRow) => boolean; readonly onMatched?: () => void }
  >()
  private readonly list: () => readonly ProcessRow[]
  private last: readonly ProcessRow[] = []

  constructor(list: () => readonly ProcessRow[] = listProcesses) {
    this.list = list
  }

  /** Follows a process this script started for the app, and what it starts. */
  follow(pid: number | undefined) {
    if (pid !== undefined && !this.known.has(pid)) this.known.set(pid, null)
  }

  /**
   * Follows `pid` on the next `observe` only if it is running and `matches` accepts its command
   * line (for example, a Windows Session Host launched through a short-lived PowerShell helper
   * whose parent exited before `observe` ran). Recycled or exited pids are discarded.
   */
  followIfMatching(
    pid: number | undefined,
    matches: (row: ProcessRow) => boolean,
    onMatched?: () => void,
  ) {
    if (pid !== undefined && !this.known.has(pid) && !this.guarded.has(pid)) {
      this.guarded.set(pid, onMatched === undefined ? { matches } : { matches, onMatched })
    }
  }

  private acceptGuarded(byPid: ReadonlyMap<number, ProcessRow>) {
    for (const [pid, entry] of this.guarded) {
      this.guarded.delete(pid)
      const row = byPid.get(pid)
      if (row !== undefined && entry.matches(row)) {
        this.known.set(pid, row.command)
        entry.onMatched?.()
      }
    }
  }

  /** The app's processes running now. */
  observe() {
    const rows = this.list()
    const byPid = new Map(rows.map((row) => [row.pid, row]))
    for (const [pid, command] of this.known) {
      const row = byPid.get(pid)
      // It exited, or exited and another process was given its id.
      if (row === undefined || (command !== null && command !== row.command)) this.known.delete(pid)
    }
    this.acceptGuarded(byPid)
    const children = new Map<number, number[]>()
    for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row.pid])
    const pending = [...this.known.keys()]
    for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
      const row = byPid.get(pid)
      if (row === undefined) continue
      this.known.set(pid, row.command)
      for (const child of children.get(pid) ?? []) {
        if (!this.known.has(child)) pending.push(child)
      }
    }
    this.last = rows.filter((row) => this.known.has(row.pid))
    return this.last
  }

  /**
   * `observe` for a cleanup, which must go on to stop the window and remove its files: the
   * processes last seen when the process table cannot be read.
   */
  observeOrLast() {
    try {
      return this.observe()
    } catch (error) {
      console.error(`The process table could not be read: ${String(error)}`)
      return this.last
    }
  }
}
