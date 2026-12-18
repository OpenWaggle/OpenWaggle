import { pathListDelimiter } from './adapters/platform/platform-info'
import { platformPathFor } from './platform/platform-services'

/**
 * Variables that describe the terminal session a process was started from, not the person: the
 * multiplexer it ran in, the terminal emulator's window, the Python or Conda environment it had
 * activated. The Session Host inherits its launcher's environment, which is a terminal when the
 * `openwaggle` CLI started it (ADR 0079). An app terminal is a new session of its own, so it must
 * not claim to run inside that tmux (which then refuses to start) or that virtual environment.
 */
const LAUNCHING_TERMINAL_ENV_NAMES = new Set([
  'TMUX',
  'TMUX_PANE',
  'STY',
  'WINDOW',
  'ZELLIJ',
  'ZELLIJ_SESSION_NAME',
  'ZELLIJ_PANE_ID',
  'TERM_SESSION_ID',
  'ITERM_SESSION_ID',
  'ITERM_PROFILE',
  'LC_TERMINAL',
  'LC_TERMINAL_VERSION',
  'KITTY_WINDOW_ID',
  'KITTY_PID',
  'KITTY_LISTEN_ON',
  'WEZTERM_PANE',
  'WEZTERM_UNIX_SOCKET',
  'ALACRITTY_WINDOW_ID',
  'ALACRITTY_SOCKET',
  'GHOSTTY_RESOURCES_DIR',
  'WT_SESSION',
  'WINDOWID',
  'VTE_VERSION',
  'NVIM',
  'VIRTUAL_ENV',
  'VIRTUAL_ENV_PROMPT',
  'CONDA_PREFIX',
  'CONDA_DEFAULT_ENV',
  'CONDA_SHLVL',
  'CONDA_PROMPT_MODIFIER',
  'PIPENV_ACTIVE',
  'POETRY_ACTIVE',
  'SHLVL',
  'OLDPWD',
])

/** The `bin` folders an activated environment put first on PATH, by the variable that names it. */
const ACTIVATED_ENVIRONMENT_ROOTS = ['VIRTUAL_ENV', 'CONDA_PREFIX'] as const

function binFolders(environment: Readonly<Record<string, string>>, platform: NodeJS.Platform) {
  const folders = new Set<string>()
  for (const name of ACTIVATED_ENVIRONMENT_ROOTS) {
    const root = environment[name]
    if (root === undefined || root === '') continue
    folders.add(
      platform === 'win32'
        ? platformPathFor('win32').join(root, 'Scripts')
        : platformPathFor('posix').join(root, 'bin'),
    )
  }
  return folders
}

/**
 * The environment without the launching terminal session (see above), including the PATH entries
 * of an environment it had activated. Everything else, such as the person's PATH, SSH agent,
 * locale and proxies, stays.
 */
export function withoutLaunchingTerminalSession(
  environment: Readonly<Record<string, string>>,
  platform: NodeJS.Platform,
) {
  const activated = binFolders(environment, platform)
  const delimiter = pathListDelimiter(platform)
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(environment)) {
    if (LAUNCHING_TERMINAL_ENV_NAMES.has(name.toUpperCase())) continue
    result[name] =
      name.toUpperCase() === 'PATH' && activated.size > 0
        ? value
            .split(delimiter)
            .filter((entry) => !activated.has(entry))
            .join(delimiter)
        : value
  }
  return result
}
