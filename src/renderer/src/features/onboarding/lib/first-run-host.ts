import { updateEnabledModels } from '../state/enabled-models-writes'
import { useFirstRunStore } from '../state/first-run-store'
import {
  connectedProviders,
  FIRST_RUN_SUBSCRIPTION_ORDER,
  hasRunnableEnabledModel,
  orderProviders,
  piDefaultModel,
  preferredConnectedProviders,
  runnableModels,
  startingModels,
} from './first-run-model'

/**
 * What the first-run dialog's lazy chunk takes from the first load, as values that
 * FirstRunOnboarding hands it. The app root's useAutomaticModels reads the same modules, so a
 * dialog file importing them would split them out of the first load into a chunk of their own: one
 * more request at every launch (.agents/memory/performance.md). Dialog files import only types
 * from them, which `renderer-first-run-chunk-imports.unit.test.ts` checks.
 */
const firstRunStore: Pick<typeof useFirstRunStore, 'getState' | 'subscribe'> = useFirstRunStore

export const FIRST_RUN_HOST = {
  rule: {
    connectedProviders,
    hasRunnableEnabledModel,
    orderProviders,
    piDefaultModel,
    preferredConnectedProviders,
    runnableModels,
    startingModels,
    subscriptionOrder: FIRST_RUN_SUBSCRIPTION_ORDER,
  },
  updateEnabledModels,
  /** The first-run store, read with `getState` and `subscribe`: a hook passed as a value is not one. */
  store: firstRunStore,
}

export type FirstRunHost = typeof FIRST_RUN_HOST
export type FirstRunRule = FirstRunHost['rule']
