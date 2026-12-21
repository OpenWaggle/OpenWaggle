import { getWaggleTurnAgentIndex } from './turn-policy.js'

/** The tool each Waggle agent calls to say it has nothing left to add. */
export const WAGGLE_AGREE_TOOL_NAME = 'waggle_agree'

/**
 * Tools that write to the project. A turn that calls one changed something the other agent has
 * not seen, so its own agreement does not count for the other agent.
 */
export const WAGGLE_CHANGE_TOOL_NAMES = ['edit', 'write'] as const

/** What one finished turn did, as far as agreement is concerned. */
export interface WaggleAgreementTurn {
  readonly turnNumber: number
  /** The agent called `waggle_agree` (and the call succeeded). */
  readonly calledAgree: boolean
  /** The turn used a tool that writes to the project. */
  readonly madeChanges: boolean
  /** The reason the agent gave to `waggle_agree`, if any. */
  readonly agreeReason?: string
}

export interface WaggleAgreementState {
  /** Whether each agent's latest agreement still stands, indexed by agent. */
  readonly agreed: readonly [boolean, boolean]
  readonly reasons: readonly [string | undefined, string | undefined]
}

export interface WaggleAgreementUpdate {
  readonly state: WaggleAgreementState
  /** Both agents' agreements stand: the Waggle may stop early. */
  readonly reached: boolean
}

export function createWaggleAgreementState() {
  const state: WaggleAgreementState = { agreed: [false, false], reasons: [undefined, undefined] }
  return state
}

/**
 * The agreement rule. An agent's agreement is its latest `waggle_agree` call, and it stands until
 * the other agent next does something substantive:
 *
 * - A turn that calls `waggle_agree` records that agent's agreement.
 * - A turn that calls it but also writes to the project records the agreement and withdraws the
 *   other agent's: it has not seen those changes.
 * - A turn that does not call it is substantive (the agent still had something to add): it
 *   withdraws that agent's own agreement and the other's.
 *
 * The Waggle has reached agreement when both agreements stand after a turn.
 */
export function recordWaggleAgreementTurn(state: WaggleAgreementState, turn: WaggleAgreementTurn) {
  const agent = getWaggleTurnAgentIndex(turn.turnNumber)
  const other = agent === 0 ? 1 : 0
  const agreed: [boolean, boolean] = [state.agreed[0], state.agreed[1]]
  const reasons: [string | undefined, string | undefined] = [state.reasons[0], state.reasons[1]]

  agreed[agent] = turn.calledAgree
  reasons[agent] = turn.calledAgree ? turn.agreeReason : undefined
  if (!turn.calledAgree || turn.madeChanges) {
    agreed[other] = false
    reasons[other] = undefined
  }

  const update: WaggleAgreementUpdate = {
    state: { agreed, reasons },
    reached: agreed[0] && agreed[1],
  }
  return update
}
