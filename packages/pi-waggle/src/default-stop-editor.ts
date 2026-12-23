import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent'
import { MAX_WAGGLE_MAX_TURNS, MIN_WAGGLE_MAX_TURNS } from '@openwaggle/waggle-core'

const STOP_EARLY_ON_LABEL = 'On: stop when both agents agree'
const STOP_EARLY_OFF_LABEL = 'Off: always run every turn'

export function parseMaxTurns(raw: string) {
  const maxTurns = Number(raw.trim())
  if (
    !Number.isInteger(maxTurns) ||
    maxTurns < MIN_WAGGLE_MAX_TURNS ||
    maxTurns > MAX_WAGGLE_MAX_TURNS
  ) {
    throw new Error(
      `Max turns must be an integer from ${String(MIN_WAGGLE_MAX_TURNS)} to ${String(MAX_WAGGLE_MAX_TURNS)}.`,
    )
  }

  return maxTurns
}

export async function promptStopEarlyOnAgreement(ctx: ExtensionCommandContext, current: boolean) {
  if (!ctx.hasUI) return current
  const selected = await ctx.ui.select('Stop early on agreement', [
    STOP_EARLY_ON_LABEL,
    STOP_EARLY_OFF_LABEL,
  ])
  if (selected === STOP_EARLY_ON_LABEL) return true
  if (selected === STOP_EARLY_OFF_LABEL) return false
  return null
}
