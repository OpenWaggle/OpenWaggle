import { MAX_ATTEMPTS_PER_MODEL } from '@shared/constants/parallel-waggle'
import type { ParallelWaggleRunModel } from '@shared/types/parallel-waggle-operations'
import { SupportedModelId } from '@shared/types/brand'
import { THINKING_LEVELS, type ThinkingLevel } from '@shared/types/settings'
import { CommandCliUsageError } from './command-cli-option-contract'

/** `provider/model` with an optional `xN` suffix that runs the model N times. */
const MODEL_SPEC = /^(?<model>[^/\s,]+\/[^\s,]+?)(?:x(?<attempts>\d+))?$/

export function waggleThinkingLevel(value: string | undefined) {
  if (value === undefined) return undefined
  const level = THINKING_LEVELS.find((candidate) => candidate === value)
  if (!level) {
    throw new CommandCliUsageError(`--thinking must be one of ${THINKING_LEVELS.join(', ')}.`)
  }
  return level
}

/**
 * Parses `--models provider/model[xN],...`: each entry is a model, run N times when `xN` follows
 * it. The Host checks the total (2 to 16 Attempts, the source Session of `--from-session` among
 * them), since only it knows whether one joins.
 */
export function parseWaggleModels(value: string, thinkingLevel: ThinkingLevel | undefined) {
  const models: ParallelWaggleRunModel[] = []
  for (const entry of value.split(',').map((part) => part.trim())) {
    const parsed = MODEL_SPEC.exec(entry)?.groups
    if (!parsed?.model) {
      throw new CommandCliUsageError(
        `--models takes provider/model[xN],... — "${entry}" is not one of those.`,
      )
    }
    const count = parsed.attempts === undefined ? 1 : Number(parsed.attempts)
    if (count < 1 || count > MAX_ATTEMPTS_PER_MODEL) {
      throw new CommandCliUsageError(
        `A model runs 1 to ${String(MAX_ATTEMPTS_PER_MODEL)} times; "${entry}" asks for ${String(count)}.`,
      )
    }
    models.push({
      model: SupportedModelId(parsed.model),
      ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
      ...(count === 1 ? {} : { attempts: count }),
    })
  }
  return models
}
