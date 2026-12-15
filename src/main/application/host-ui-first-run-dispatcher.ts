import { match } from '@diegogbrisa/ts-match'
import { HOST_UI_REVISION_36_FIRST_RUN_CHANNELS } from '@shared/types/host-ui-protocol'
import * as Effect from 'effect/Effect'
import {
  connectOllamaOperation,
  detectOllamaOperation,
  prepareSampleProjectOperation,
} from './first-run-setup-operations'
import { areaChannelGuard } from './host-ui-area-dispatch'
import { requireHostUiArgCount } from './host-ui-operation-validation'

/** The first-run checklist's work on the Host's computer (docs/specs/first-run-checklist.md). */
export const isHostUiFirstRunChannel = areaChannelGuard(HOST_UI_REVISION_36_FIRST_RUN_CHANNELS)
export type HostUiFirstRunChannel = (typeof HOST_UI_REVISION_36_FIRST_RUN_CHANNELS)[number]

export function dispatchHostUiFirstRunOperation(
  channel: HostUiFirstRunChannel,
  args: readonly unknown[],
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, 0)
    return yield* match(channel)
      .with('first-run:detect-ollama', () => detectOllamaOperation())
      .with('first-run:connect-ollama', () => connectOllamaOperation())
      .with('first-run:prepare-sample-project', () => prepareSampleProjectOperation())
      .exhaustive()
  })
}
