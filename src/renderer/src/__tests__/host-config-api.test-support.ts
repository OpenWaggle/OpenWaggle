/**
 * The renderer's `api` for the Pi and project config channels the Session Host answers (ADR 0079,
 * package G), wired straight to the Host: each call's arguments are cloned as Electron IPC clones
 * them, encoded as GUI main encodes a Host UI request, and decoded and answered by
 * `dispatchHostUiRequest`. A component test that renders the real caller therefore proves the
 * arguments it really sends are ones the Host accepts.
 */
import {
  type ConfigChannel,
  dispatch,
} from '../../../main/application/__tests__/host-ui-config-dispatch.test-support'

/** The preload method behind each config channel the renderer calls. */
const CONFIG_METHODS = {
  listWagglePresets: 'waggle-presets:list',
  saveWagglePreset: 'waggle-presets:save',
  deleteWagglePreset: 'waggle-presets:delete',
  getPiTreeFilterMode: 'pi-settings:get-tree-filter-mode',
  setPiTreeFilterMode: 'pi-settings:set-tree-filter-mode',
  getPiBranchSummarySkipPrompt: 'pi-settings:get-branch-summary-skip-prompt',
  getStandardsStatus: 'standards:get-status',
  getEffectiveAgents: 'standards:get-effective-agents',
  listAuthorizationGrants: 'authorization-grants:list',
  getUsageCostView: 'usage-cost:get-view',
  getUsageCostSessions: 'usage-cost:get-sessions',
  getUsageCostLayout: 'usage-cost:get-layout',
} as const satisfies Record<string, ConfigChannel>

/** One renderer call as the Session Host received it. */
export interface HostConfigCall {
  readonly channel: ConfigChannel
  readonly args: readonly unknown[]
  /** The Host's answer, or its refusal. */
  readonly result: Promise<unknown>
}

export const hostConfigCalls: HostConfigCall[] = []

function isConfigMethod(name: string): name is keyof typeof CONFIG_METHODS {
  return name in CONFIG_METHODS
}

/** Config methods reach the Host; any other method resolves `fallback(name)`. */
export function hostConfigApi(fallback: (method: string) => unknown = () => undefined) {
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property !== 'string') return undefined
        if (!isConfigMethod(property)) {
          return () => Promise.resolve(fallback(property))
        }
        const channel = CONFIG_METHODS[property]
        return (...args: readonly unknown[]) => {
          // Electron's IPC sends a structured clone of the renderer's arguments.
          const sent = structuredClone(args)
          const result = dispatch(channel, sent)
          // A caller may swallow a refusal; the test reads it from here.
          result.catch(() => undefined)
          hostConfigCalls.push({ channel, args: sent, result })
          return result
        }
      },
    },
  )
}

/** The calls the renderer has made on `channel` so far. */
export function hostConfigCallsTo(channel: ConfigChannel) {
  return hostConfigCalls.filter((call) => call.channel === channel)
}
