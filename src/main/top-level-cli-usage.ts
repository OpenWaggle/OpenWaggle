import { USAGE_STATISTICS_DOCS_URL } from '@shared/constants/usage-statistics'

export function topLevelCliUsage(version: string) {
  return `OpenWaggle ${version}

Usage:
  openwaggle                    Open the desktop app, or focus it if already open
  openwaggle <path>             Open the desktop app on a project (a file opens its folder)
  openwaggle <session-link>     Open the desktop app on a Session (openwaggle://sessions/<id>)
  openwaggle <command> [args]   Run a command without opening the desktop app

Commands:
  run          Run an agent in a project and stream its reply to the terminal
  status       Show whether the Session Host is running and which runs are active
  host         Check on or stop the background Session Host
  setup        Set up the boot service, sign in to a provider, and check the Host
  providers    List, sign in to, or sign out of AI providers
  uninstall    Remove the standalone Session Host and its service
  hive         Coordinate Sessions: spawn and message Workers, review Delegations, wait, export
  schedules    Create and manage Scheduled tasks (Heartbeats and Launch schedules)
  waggle       Run one message on several models at once, then compare, fuse or keep
  agents       Validate, import, explain, and edit Agent definitions
  access       Manage named access profiles for agents and scripts
  mcp          Manage MCP servers, or serve OpenWaggle over MCP
  extensions   Install and manage extensions
  update       Check for and install updates
  recovery     Inspect or restore the pre-migration database copy
  browser      Set up Linux for the headless browser
  help         Show help for a command

Options:
  -h, --help         Show this help
  -v, -V, --version  Print the version

Commands run in the background Session Host, which starts on demand and keeps
running while work is active. Sessions started from the terminal appear in the
desktop app whenever it is open.

Released builds send anonymous usage statistics (Runs, features, provider and
model) and error reports, described at
${USAGE_STATISTICS_DOCS_URL}
Turn them off with the switch in the desktop app's Settings. DO_NOT_TRACK=1
turns them off only for the processes started with it, including a Session
Host that such a command starts. A Session Host that is already running, or
one the desktop app starts, keeps its own environment.

Run 'openwaggle help <command>' or 'openwaggle <command> --help' for details.`
}
