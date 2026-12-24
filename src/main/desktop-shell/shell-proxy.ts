import { electronShellProxy } from '../adapters/electron/electron-shell-proxy'
import type { ShellProxyShape } from '../ports/desktop-shell/shell-proxy'

/** The desktop shell's ShellProxy (ADR 0064, ADR 0107), bound to its Electron adapter. */
export const shellProxy: ShellProxyShape = electronShellProxy
