/**
 * The optional onboarding question "How did you hear about OpenWaggle?". The answer is checked
 * against the fixed choices here, so nothing but a published value reaches the saved file.
 */
import { SchemaParse } from '@shared/schema'
import { USAGE_STATISTICS_HEARD_FROM_ANSWERS } from '@shared/usage-statistics/heard-from'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import { UsageStatisticsHeardFrom } from '../ports/usage-statistics-heard-from'
import { typedHandle } from './typed-ipc'

const decodeAnswer = SchemaParse.decodeUnknownEffect(
  Schema.Literals(USAGE_STATISTICS_HEARD_FROM_ANSWERS),
)

export function registerUsageStatisticsHandlers() {
  typedHandle('app:get-usage-statistics-heard-from-question', () =>
    Effect.serviceOption(UsageStatisticsHeardFrom).pipe(
      Effect.flatMap((heardFrom) =>
        Option.isSome(heardFrom) ? heardFrom.value.question() : Effect.succeed('skip' as const),
      ),
    ),
  )

  typedHandle('app:answer-usage-statistics-heard-from', (_event, rawAnswer: unknown) =>
    Effect.gen(function* () {
      const answer = yield* decodeAnswer(rawAnswer)
      const heardFrom = yield* Effect.serviceOption(UsageStatisticsHeardFrom)
      if (Option.isSome(heardFrom)) yield* heardFrom.value.answer(answer)
    }),
  )
}
