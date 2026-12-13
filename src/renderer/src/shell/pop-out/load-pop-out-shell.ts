/**
 * Fetches the Session pop-out's shell. Only a pop-out loads it: a static re-export from the shell's
 * index would put it in the main window's first load, since Rolldown chunks a barrel's modules
 * before it drops unused exports (`docs/specs/session-pop-out.md`, Performance).
 */
export function loadPopOutShell() {
  return import('./PopOutShell').then((module) => module.popOutShellElement)
}
