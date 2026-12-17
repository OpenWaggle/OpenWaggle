import { updateEnabledModels } from '../state/enabled-models-writes'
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
 * The first-run rule as the dialog's pages read it (`setup.rule`). Part of the first-run chunk:
 * the first load imports none of it.
 */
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
}

export type FirstRunHost = typeof FIRST_RUN_HOST
export type FirstRunRule = FirstRunHost['rule']
