import { WagglePresetId } from '@shared/types/brand'
import {
  DEFAULT_WAGGLE_MAX_TURNS,
  WAGGLE_INHERIT_MODEL,
  type WaggleAgentSlot,
  type WaggleConfig,
  type WagglePreset,
} from '@shared/types/waggle'

/*
 * The Waggle Mode page's view of a Pair, which the code stores as a Waggle preset: the words its
 * cards and Turns panel show, and the presets a new or duplicated Pair starts from.
 */

const NEW_PAIR_NAME = 'New pair'
const COPY_SUFFIX = ' copy'
const FIRST_TURN = 1
/** Turns before this one are always played; a turn after it may be cut short by agreement. */
const TURNS_BEFORE_AGREEMENT_COUNTS = 2

type AgentIndex = 0 | 1

export function pairName(pair: Pick<WagglePreset, 'name'>) {
  return pair.name.trim() || 'Untitled pair'
}

/** The line at the foot of a Pair card: "Up to 8 turns, stops on agreement". */
export function pairRuleText(config: WaggleConfig) {
  const { maxTurns, stopEarlyOnAgreement } = config.stop
  return stopEarlyOnAgreement
    ? `Up to ${String(maxTurns)} turns, stops on agreement`
    : `${String(maxTurns)} turns`
}

/** The sentence under the turn strip. */
export function turnSummarySentence(config: WaggleConfig) {
  const [first, second] = config.agents
  const names = `${first.label} and ${second.label}`
  const { maxTurns, stopEarlyOnAgreement } = config.stop
  return stopEarlyOnAgreement
    ? `${names} take turns for up to ${String(maxTurns)} replies, and stop as soon as both agree.`
    : `${names} take turns for ${String(maxTurns)} replies.`
}

export interface TurnCell {
  readonly turn: number
  readonly agent: WaggleAgentSlot
  /** With early stop on, a turn after the first exchange may never be played. */
  readonly mayBeSkipped: boolean
}

/** One cell per turn, agents alternating from the first. */
export function turnCells(config: WaggleConfig) {
  const cells: TurnCell[] = []
  for (let turn = FIRST_TURN; turn <= config.stop.maxTurns; turn++) {
    cells.push({
      turn,
      agent: config.agents[(turn - FIRST_TURN) % config.agents.length] ?? config.agents[0],
      mayBeSkipped: config.stop.stopEarlyOnAgreement && turn > TURNS_BEFORE_AGREEMENT_COUNTS,
    })
  }
  return cells
}

export function withAgent(
  config: WaggleConfig,
  index: AgentIndex,
  patch: Partial<WaggleAgentSlot>,
) {
  const [first, second] = config.agents
  const next: WaggleConfig = {
    ...config,
    agents: index === 0 ? [{ ...first, ...patch }, second] : [first, { ...second, ...patch }],
  }
  return next
}

export function withStop(config: WaggleConfig, patch: Partial<WaggleConfig['stop']>) {
  const next: WaggleConfig = { ...config, stop: { ...config.stop, ...patch } }
  return next
}

/**
 * Whether a Pair can be stored as it is. A blank name or agent name would leave a card and a
 * composer chip with nothing to read, so the page keeps the last stored value until one is typed.
 */
export function pairCanBeSaved(pair: WagglePreset) {
  return (
    pair.name.trim().length > 0 &&
    pair.config.agents.every((agent) => agent.label.trim().length > 0)
  )
}

/** What "New pair" stores: two agents on the Session's model, the Host names the id. */
export function newPair() {
  const pair: WagglePreset = {
    id: WagglePresetId(''),
    name: NEW_PAIR_NAME,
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

/** A custom copy of any Pair, built-in or not. */
export function duplicatePair(source: WagglePreset) {
  const copy: WagglePreset = {
    ...source,
    id: WagglePresetId(''),
    name: `${pairName(source)}${COPY_SUFFIX}`,
    isBuiltIn: false,
    createdAt: 0,
    updatedAt: 0,
  }
  return copy
}
