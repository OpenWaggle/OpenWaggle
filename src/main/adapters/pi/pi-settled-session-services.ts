import {
  type AgentSessionServices,
  createAgentSessionServices,
  type CreateAgentSessionServicesOptions,
  type ModelRuntime,
} from '@earendil-works/pi-coding-agent'
import { createLogger } from '../../logger'
import { createPiModelRuntime } from './pi-model-runtime'
import { platformPath } from '../../platform/platform-services'

const logger = createLogger('pi-session-services')

/** Services whose provider availability had not settled when the wait ran out. */
const unsettledServices = new WeakSet<AgentSessionServices>()

/** False for services built while Pi's provider availability was still changing (#603). */
export function piProviderAvailabilitySettled(services: AgentSessionServices) {
  return !unsettledServices.has(services)
}

/**
 * How long building services waits for Pi's provider availability to settle after Pi's own
 * refresh. It normally settles within milliseconds; a provider whose key lookup hangs then reads as
 * signed out for this build only (#603).
 */
export const PI_PROVIDER_AVAILABILITY_SETTLE_TIMEOUT_MS = 3_000

/**
 * Every refresh of `modelRuntime` still running. Registering an extension's provider starts one
 * Pi does not wait for, and it can supersede the refresh `createAgentSessionServices` awaits.
 */
function runningRefreshes(modelRuntime: ModelRuntime) {
  const running = new Set<Promise<unknown>>()
  const refresh = modelRuntime.refresh.bind(modelRuntime)
  modelRuntime.refresh = (options) => {
    const refreshing = refresh(options)
    running.add(refreshing)
    const forget = () => running.delete(refreshing)
    refreshing.then(forget, forget)
    return refreshing
  }
  return running
}

/** Whether every running refresh ended within `timeoutMs`, waiting for those they start too. */
async function refreshesSettle(running: ReadonlySet<Promise<unknown>>, timeoutMs: number) {
  if (running.size === 0) return true
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs)
    timer.unref?.()
  })
  try {
    while (running.size > 0) {
      const settled = await Promise.race([
        Promise.allSettled([...running]).then(() => true),
        timedOut,
      ])
      if (!settled) return false
    }
    return true
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Pi's `createAgentSessionServices`, returned once the model runtime's provider availability has
 * settled. In Pi 1.7.0 each refresh takes a new availability pass and only the newest one applies;
 * the refresh that registering an extension's provider starts can take a newer pass than the one
 * `createAgentSessionServices` awaits, so it returns while a provider whose key is resolved (not
 * stored or configured) still reads as signed out (#603). When the wait runs out the services are
 * returned as Pi had them, and `piProviderAvailabilitySettled` says so: a catalog of them is not kept.
 */
export async function createSettledAgentSessionServices(
  options: CreateAgentSessionServicesOptions & { readonly agentDir: string },
  settleTimeoutMs = PI_PROVIDER_AVAILABILITY_SETTLE_TIMEOUT_MS,
) {
  const modelRuntime =
    options.modelRuntime ??
    (await createPiModelRuntime({
      authPath: platformPath().join(options.agentDir, 'auth.json'),
      modelsPath: platformPath().join(options.agentDir, 'models.json'),
    }))
  const running = runningRefreshes(modelRuntime)
  const services = await createAgentSessionServices({ ...options, modelRuntime })
  if (!(await refreshesSettle(running, settleTimeoutMs))) {
    unsettledServices.add(services)
    logger.warn('Pi provider availability did not settle; providers may read as signed out', {
      cwd: options.cwd,
      timeoutMs: settleTimeoutMs,
    })
  }
  return services
}
