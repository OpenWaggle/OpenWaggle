import { WagglePresetId } from '@shared/types/brand'
import {
  DEFAULT_WAGGLE_MAX_TURNS,
  WAGGLE_INHERIT_MODEL,
  type WaggleAgentSlot,
  type WaggleConfig,
  type WagglePreset,
} from '@shared/types/waggle'

/*
 * The composer's Sequential Waggle: the Pair this message runs (CONTEXT.md, "Pair"), stored as a
 * Waggle preset. Changes made in the dock apply to this message only. The saved Pair is never
 * edited here; Save as pair… stores a new one.
 */

/** The id of a custom pair that is not saved yet. A message only reads it as a label. */
const UNSAVED_PAIR_ID = WagglePresetId('custom-pair')
const UNSAVED_PAIR_NAME = 'Custom pair'

type AgentIndex = 0 | 1

export function withAgent(pair: WagglePreset, index: AgentIndex, patch: Partial<WaggleAgentSlot>) {
  const [first, second] = pair.config.agents
  const config: WaggleConfig = {
    ...pair.config,
    agents: index === 0 ? [{ ...first, ...patch }, second] : [first, { ...second, ...patch }],
  }
  const next: WagglePreset = { ...pair, config }
  return next
}

export function withStop(pair: WagglePreset, patch: Partial<WaggleConfig['stop']>) {
  const config: WaggleConfig = { ...pair.config, stop: { ...pair.config.stop, ...patch } }
  const next: WagglePreset = { ...pair, config }
  return next
}

function sameAgent(first: WaggleAgentSlot, second: WaggleAgentSlot) {
  return (
    first.label === second.label &&
    first.model === second.model &&
    first.roleDescription === second.roleDescription &&
    first.color === second.color
  )
}

/** Whether this message's Pair differs from the saved one it started as. */
export function pairWasEdited(pair: WagglePreset, saved: WagglePreset | undefined) {
  // An unsaved custom pair has nothing to differ from; Save as pair… is how it is kept.
  if (!saved) return false
  const [firstA, secondA] = pair.config.agents
  const [firstB, secondB] = saved.config.agents
  return (
    !sameAgent(firstA, firstB) ||
    !sameAgent(secondA, secondB) ||
    pair.config.stop.maxTurns !== saved.config.stop.maxTurns ||
    pair.config.stop.stopEarlyOnAgreement !== saved.config.stop.stopEarlyOnAgreement
  )
}

/** A blank pair, both agents on the Session's model, for "New custom pair…". */
export function unsavedCustomPair() {
  const pair: WagglePreset = {
    id: UNSAVED_PAIR_ID,
    name: UNSAVED_PAIR_NAME,
    description: '',
    config: {
      mode: 'sequential',
      agents: [
        { label: 'Agent A', model: WAGGLE_INHERIT_MODEL, roleDescription: '', color: 'blue' },
        { label: 'Agent B', model: WAGGLE_INHERIT_MODEL, roleDescription: '', color: 'amber' },
      ],
      stop: { stopEarlyOnAgreement: true, maxTurns: DEFAULT_WAGGLE_MAX_TURNS },
    },
    isBuiltIn: false,
    createdAt: 0,
    updatedAt: 0,
  }
  return pair
}

/** What Save as pair… stores: this message's agents and turns under a new name; the Host makes the id. */
export function pairToSave(pair: WagglePreset, name: string) {
  const saved: WagglePreset = {
    id: WagglePresetId(''),
    name,
    description: '',
    config: pair.config,
    isBuiltIn: false,
    createdAt: 0,
    updatedAt: 0,
  }
  return saved
}

/** The turns button's words: "≤ 8 turns" when it may stop early, or "8 turns". */
export function turnsSummary(config: WaggleConfig) {
  const { maxTurns, stopEarlyOnAgreement } = config.stop
  return stopEarlyOnAgreement ? `≤ ${String(maxTurns)} turns` : `${String(maxTurns)} turns`
}

/** The same rule in full, for the button's name and tooltip. */
export function turnsDescription(config: WaggleConfig) {
  const { maxTurns, stopEarlyOnAgreement } = config.stop
  return stopEarlyOnAgreement
    ? `up to ${String(maxTurns)} turns, stops early on agreement`
    : `${String(maxTurns)} turns`
}
