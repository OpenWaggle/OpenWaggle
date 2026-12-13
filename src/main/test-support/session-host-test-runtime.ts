import type { SessionHostLiveness } from '../application/session-host-liveness'

/** Well inside the 60 s hook deadline, so a stop that never ends says what held the Host. */
const HOST_STOP_DEADLINE_MS = 20_000
/** Longer than any test, so the Host asks to shut down only once drained. */
const IDLE_GRACE_PERIOD_MS = 60_000

/**
 * The Session Host's event runtime and liveness, installed for a test that runs Host work in its
 * own process. A Run outlives the command that started it, so a test that returns once it has what
 * it needs can leave Runs going. Torn down under them, they fail on the closed database and drain
 * whichever Host is installed by then: the next test's, whose first Run is then refused with
 * `host_draining`. `stop` stops the Host as a real one stops instead.
 */
export async function installSessionHostTestRuntime() {
  const [
    { installSessionHostEventRuntime },
    { SessionHostEventHub },
    { SessionHostLiveness },
    { SESSION_HOST_LIVENESS_KINDS },
  ] = await Promise.all([
    import('../session-host/session-host-events'),
    import('../application/session-host-event-hub'),
    import('../application/session-host-liveness'),
    import('../application/session-host-liveness-kinds'),
  ])
  const drained = Promise.withResolvers<void>()
  const eventHub = new SessionHostEventHub()
  const liveness = new SessionHostLiveness({
    idleGracePeriodMs: IDLE_GRACE_PERIOD_MS,
    requestShutdown: () => drained.resolve(),
  })
  const release = installSessionHostEventRuntime({ eventHub, liveness })

  function heldWork(held: SessionHostLiveness) {
    return SESSION_HOST_LIVENESS_KINDS.filter((kind) => held.ownerCount(kind) > 0)
      .map((kind) => `${String(held.ownerCount(kind))} ${kind}`)
      .join(', ')
  }

  /** Refuses new work and resolves once no Run, Follow-up delivery, wait or operation holds it. */
  async function drain(deadlineMs: number) {
    liveness.requestDrain('stop')
    const deadline = Promise.withResolvers<'late'>()
    const timer = setTimeout(() => deadline.resolve('late'), deadlineMs)
    try {
      if ((await Promise.race([drained.promise, deadline.promise])) !== 'late') return
    } finally {
      clearTimeout(timer)
    }
    throw new Error(
      `The Session Host still held ${heldWork(liveness)} ${String(deadlineMs)} ms after the test asked it to stop. Work the test started has not ended: a scripted agent may be waiting on something the test never resolved.`,
    )
  }

  /**
   * Drains the Host, then `dispose` closes the app runtime and its database, then the Host is
   * uninstalled. It stays installed and refusing work until the database is closed, so work that
   * ends late finds this Host, not the next test's. A Host still held at the deadline is torn down
   * all the same. Like a real Host, it does not wait for the fire-and-forget Hive cleanup pass and
   * Hive wake check a Run's end starts: once drained they start no Run, and any still going fails
   * on the closed database with a warning.
   */
  async function stop(dispose: () => Promise<void>, deadlineMs = HOST_STOP_DEADLINE_MS) {
    try {
      await drain(deadlineMs)
    } finally {
      try {
        await dispose()
      } finally {
        release()
        eventHub.close()
        liveness.close()
      }
    }
  }

  return { liveness, stop }
}
