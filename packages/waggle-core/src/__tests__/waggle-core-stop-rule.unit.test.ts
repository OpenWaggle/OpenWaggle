import { describe, expect, it } from 'vitest'
import {
  createWaggleAgreementState,
  recordWaggleAgreementTurn,
  type WaggleAgreementState,
  type WaggleAgreementTurn,
} from '../agreement.js'
import {
  type WaggleConfig,
  migrateLegacyWaggleStopConfig,
  parseWaggleConfig,
  parseWagglePreset,
} from '../config.js'
import { checkConsensus } from '../consensus.js'
import { BUILT_IN_WAGGLE_PRESETS } from '../presets.js'
import { buildWaggleTurnPrompt } from '../prompts.js'
import { decideNextWaggleTurn } from '../turn-policy.js'

const MAX_TURNS = 4
const MIN_TURNS = 2
const LAST_TURN_BEFORE_LIMIT = 2
const LIMIT_TURN = 3
const FIRST_TURN = 0
const SECOND_TURN = 1
const THIRD_TURN = 2
const TURN_COUNT_FOR_HEURISTIC = 2
const BIG_TURN_LIMIT = 100
const CLAMPED_TURN_LIMIT = 20

function config(stop: WaggleConfig['stop'] = { stopEarlyOnAgreement: true, maxTurns: MAX_TURNS }) {
  return {
    mode: 'sequential',
    agents: [
      { label: 'Architect', model: 'p/a', roleDescription: 'Designs.', color: 'blue' },
      { label: 'Reviewer', model: 'p/r', roleDescription: 'Checks.', color: 'amber' },
    ],
    stop,
  } satisfies WaggleConfig
}

describe('stop config migration', () => {
  it('turns consensus into stopEarlyOnAgreement: true and user-stop into false', () => {
    expect(migrateLegacyWaggleStopConfig({ primary: 'consensus', maxTurnsSafety: 8 })).toEqual({
      stopEarlyOnAgreement: true,
      maxTurns: 8,
    })
    expect(migrateLegacyWaggleStopConfig({ primary: 'user-stop', maxTurnsSafety: 6 })).toEqual({
      stopEarlyOnAgreement: false,
      maxTurns: 6,
    })
  })

  it('clamps the old 1 to 100 turn limit into 2 to 20', () => {
    expect(migrateLegacyWaggleStopConfig({ primary: 'consensus', maxTurnsSafety: 1 })).toEqual({
      stopEarlyOnAgreement: true,
      maxTurns: MIN_TURNS,
    })
    expect(
      migrateLegacyWaggleStopConfig({ primary: 'user-stop', maxTurnsSafety: BIG_TURN_LIMIT }),
    ).toEqual({ stopEarlyOnAgreement: false, maxTurns: CLAMPED_TURN_LIMIT })
  })

  it('leaves the current shape and never-valid legacy values for validation', () => {
    const current = { stopEarlyOnAgreement: false, maxTurns: 5 }
    expect(migrateLegacyWaggleStopConfig(current)).toBe(current)
    const unknownCondition = { primary: 'timeout', maxTurnsSafety: 8 }
    expect(migrateLegacyWaggleStopConfig(unknownCondition)).toBe(unknownCondition)
    const zeroLimit = { primary: 'consensus', maxTurnsSafety: 0 }
    expect(migrateLegacyWaggleStopConfig(zeroLimit)).toBe(zeroLimit)
  })

  it('migrates a legacy config and a legacy preset on read', () => {
    const legacy = { ...config(), stop: { primary: 'user-stop', maxTurnsSafety: 12 } }

    const parsed = parseWaggleConfig(legacy)
    expect(parsed.success ? parsed.value.stop : null).toEqual({
      stopEarlyOnAgreement: false,
      maxTurns: 12,
    })

    const preset = parseWagglePreset({
      id: 'x',
      name: 'X',
      description: '',
      config: legacy,
      isBuiltIn: false,
      createdAt: 0,
      updatedAt: 0,
    })
    expect(preset.success ? preset.value.config.stop.stopEarlyOnAgreement : null).toBe(false)
  })

  it('reports a legacy stop that was never valid', () => {
    const parsed = parseWaggleConfig({
      ...config(),
      stop: { primary: 'timeout', maxTurnsSafety: 8 },
    })

    expect(parsed.success).toBe(false)
    expect(parsed.success ? [] : parsed.issues.join(' ')).toContain('stop.primary must be one of')
  })

  it('enforces the 2 to 20 turn range and a boolean stopEarlyOnAgreement', () => {
    expect(parseWaggleConfig({ ...config(), stop: { maxTurns: 6 } }).success).toBe(false)

    for (const maxTurns of [1, 21, 2.5, '8']) {
      const result = parseWaggleConfig({
        ...config(),
        stop: { stopEarlyOnAgreement: true, maxTurns },
      })
      expect(result.success).toBe(false)
      expect(result.success ? [] : result.issues).toContain(
        'stop.maxTurns must be an integer from 2 to 20.',
      )
    }
    expect(
      parseWaggleConfig({ ...config(), stop: { stopEarlyOnAgreement: 'yes', maxTurns: 4 } })
        .success,
    ).toBe(false)
  })

  it('ships built-in presets that stop early on agreement within the turn range', () => {
    for (const preset of BUILT_IN_WAGGLE_PRESETS) {
      expect(preset.config.stop.stopEarlyOnAgreement).toBe(true)
      expect(parseWagglePreset(preset).success).toBe(true)
    }
  })
})

describe('turn policy', () => {
  it('always enforces maxTurns, with or without early agreement', () => {
    for (const stopEarlyOnAgreement of [true, false]) {
      const subject = config({ stopEarlyOnAgreement, maxTurns: MAX_TURNS })
      expect(decideNextWaggleTurn(subject, { turnNumber: LAST_TURN_BEFORE_LIMIT }).continue).toBe(
        true,
      )
      expect(decideNextWaggleTurn(subject, { turnNumber: LIMIT_TURN })).toEqual({
        continue: false,
        reason: 'turn-limit',
      })
    }
  })

  it('stops on agreement only while stopEarlyOnAgreement is on', () => {
    const on = decideNextWaggleTurn(config(), { turnNumber: FIRST_TURN, agreementReached: true })
    expect(on).toEqual({ continue: false, reason: 'agreement' })

    const off = decideNextWaggleTurn(config({ stopEarlyOnAgreement: false, maxTurns: MAX_TURNS }), {
      turnNumber: FIRST_TURN,
      agreementReached: true,
    })
    expect(off.continue).toBe(true)
    expect(off.nextTurn?.turnNumber).toBe(SECOND_TURN)
  })

  it('a terminal error outranks agreement', () => {
    const decision = decideNextWaggleTurn(config(), {
      turnNumber: FIRST_TURN,
      agreementReached: true,
      terminalError: 'boom',
    })
    expect(decision.reason).toBe('terminal-error')
  })
})

describe('waggle_agree agreement rule', () => {
  function run(turns: readonly Omit<WaggleAgreementTurn, 'turnNumber'>[]) {
    let state: WaggleAgreementState = createWaggleAgreementState()
    let reached = false
    turns.forEach((turn, turnNumber) => {
      const update = recordWaggleAgreementTurn(state, { ...turn, turnNumber })
      state = update.state
      reached = update.reached
    })
    return { state, reached }
  }

  const agree = { calledAgree: true, madeChanges: false }
  const contribute = { calledAgree: false, madeChanges: false }
  const agreeWithChanges = { calledAgree: true, madeChanges: true }

  it('needs both agents to have called it', () => {
    expect(run([agree]).reached).toBe(false)
    expect(run([agree, agree]).reached).toBe(true)
  })

  it('a substantive turn withdraws the other agent agreement', () => {
    expect(run([agree, contribute]).state.agreed).toEqual([false, false])
    // A agrees, B adds something, A agrees to B's addition, B has nothing more: stops.
    expect(run([agree, contribute, agree]).reached).toBe(false)
    expect(run([agree, contribute, agree, agree]).reached).toBe(true)
  })

  it('an agreement that comes with changes withdraws the other agreement', () => {
    const afterChange = run([agree, agreeWithChanges])
    expect(afterChange.state.agreed).toEqual([false, true])
    expect(afterChange.reached).toBe(false)
    expect(run([agree, agreeWithChanges, agree]).reached).toBe(true)
  })

  it('a later turn without the call withdraws the agent own agreement', () => {
    const state = run([agree, contribute, contribute]).state
    expect(state.agreed).toEqual([false, false])
  })

  it('keeps the reason of each standing agreement', () => {
    const { state } = run([
      { ...agree, agreeReason: 'The plan is sound.' },
      { ...agree, agreeReason: 'Tests cover it.' },
    ])
    expect(state.reasons).toEqual(['The plan is sound.', 'Tests cover it.'])
  })

  it('uses the turn number, not the call order, to tell the agents apart', () => {
    const update = recordWaggleAgreementTurn(createWaggleAgreementState(), {
      turnNumber: THIRD_TURN,
      ...agree,
    })
    expect(update.state.agreed).toEqual([true, false])
  })
})

describe('turn prompt', () => {
  it('names waggle_agree and the turn limit only while early agreement is on', () => {
    const on = buildWaggleTurnPrompt({ config: config(), turnNumber: 0, userPrompt: 'Go.' })
    expect(on).toContain('`waggle_agree`')
    expect(on).toContain(`of at most ${String(MAX_TURNS)}`)

    const off = buildWaggleTurnPrompt({
      config: config({ stopEarlyOnAgreement: false, maxTurns: MAX_TURNS }),
      turnNumber: 0,
      userPrompt: 'Go.',
    })
    expect(off).not.toContain('waggle_agree')
    expect(off).toContain(`of at most ${String(MAX_TURNS)}`)
  })
})

describe('conservative consensus heuristic', () => {
  const longPlan =
    'The plan is to move the cache behind the repository port, add a migration for the new column, and cover the retry path with an integration test before shipping it.'

  function consensus(previous: string, current: string) {
    return checkConsensus([previous, current], TURN_COUNT_FOR_HEURISTIC, MAX_TURNS)
  }

  it('does not stop on a single polite phrase', () => {
    expect(consensus(longPlan, 'I agree, that works for me, thanks for the update.').reached).toBe(
      false,
    )
    expect(consensus(longPlan, 'Looks good to me, nice work on the cache change.').reached).toBe(
      false,
    )
  })

  it('does not stop on similar or shrinking replies without an agreement phrase', () => {
    expect(consensus(longPlan, longPlan).reached).toBe(false)
    expect(
      consensus(longPlan.repeat(2), 'Moving on to the migration now, the cache port is next.')
        .reached,
    ).toBe(false)
  })

  it('ignores an agreement phrase that is hedged', () => {
    const hedged = 'I agree with the plan, but the retry path still needs an integration test.'
    expect(consensus(longPlan, hedged).signals.map((signal) => signal.type)).not.toContain(
      'explicit-agreement',
    )
  })

  it('does not count the approaching turn limit as agreement', () => {
    const result = checkConsensus([longPlan, 'Sounds good, thanks for the detail on that.'], 4, 4)
    expect(result.reached).toBe(false)
  })

  it('stops on an unhedged agreement phrase backed by a reply that adds nothing new', () => {
    const result = consensus(longPlan, `${longPlan} I agree.`)
    expect(result.reached).toBe(true)
    expect(result.signals.map((signal) => signal.type)).toContain('explicit-agreement')
  })
})
