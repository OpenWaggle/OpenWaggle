import {
  HOST_RUN_HELP,
  HOST_RUN_USAGE,
  HOST_STOP_DESKTOP_HELP,
  HOST_UPDATE_STOP_DESKTOP_HELP,
} from './host-cli-stop-options'

/** The help of `openwaggle host`; `host run` is listed by the build that runs it. */
export function hostCliUsage(standalone: boolean) {
  return `OpenWaggle Session Host

The Session Host is the background process that owns Sessions and agent Runs. It starts
on demand and exits on its own a few minutes after its last work ends.

Usage:
  openwaggle host status [--json]
  openwaggle host start [--json]   Start the Host with no window (used by Background start)
  openwaggle host stop [--wait [--timeout-ms <ms>]] [--json]
  openwaggle host stop --update [--if-idle] [--json]
  openwaggle host restart [--yes] [--json]${standalone ? HOST_RUN_USAGE : ''}

'host status' is the same as 'openwaggle status'. It exits with status 8 when the Host is
stale: on macOS, a Host that outlived the login it started in can no longer look up your user,
so git, GitHub and stored accounts fail in its Runs. 'host start' replaces a stale Host that has
no active Run or Action, and otherwise leaves it and exits with status 8.

'host restart' ends the running Host and starts a new one from this login: for a stale Host, or
one that does not answer. It stops active agent Runs, so it asks first when there are any;
without a terminal it needs --yes. A Host that has not exited 20 seconds after it was asked is
ended with SIGKILL, once its process record proves it is this profile's Host.

'host stop' refuses new requests at once and lets active Runs, including the Follow-ups
already queued behind them, finish before the Host exits.
With --wait it returns only once the Host has exited (default timeout: 2 minutes).${standalone ? '' : HOST_STOP_DESKTOP_HELP}

'host stop --update' is the stop that installing an update uses. If agent Runs are active it
asks whether to wait for them, stop them now, or cancel. Then the Host gets 10 seconds to finish
its work, interrupts any Run still active, and exits; the command returns once its process is
gone.${standalone ? '' : HOST_UPDATE_STOP_DESKTOP_HELP}

'host stop --update --if-idle' never asks. It never stops a Host that has active agent Runs, and
exits with status 6 when it finds one, as a cancel does. It is for scripts and package managers
that cannot answer.

${standalone ? HOST_RUN_HELP : ''}Only the local user can stop or restart the Host; access profiles cannot.

Options:
  -h, --help`
}
