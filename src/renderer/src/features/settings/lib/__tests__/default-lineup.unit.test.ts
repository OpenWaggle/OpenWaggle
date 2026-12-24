import { LineupId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { defaultChoices, defaultTag } from '../default-lineup'

const MINE = LineupId('mine')
const TEAM = LineupId('team')
const GONE = LineupId('gone')

describe('defaultTag', () => {
  it('says Default for the only default, with or without a project open', () => {
    const defaults = { ownId: MINE, projectId: null, projectWins: false }
    expect(defaultTag(MINE, defaults, false)).toBe('Default')
    expect(defaultTag(MINE, defaults, true)).toBe('Default')
    expect(defaultTag(TEAM, defaults, true)).toBeNull()
  })

  it('names the project’s default, and the person’s as overridden, only while the project’s is in force', () => {
    const inForce = { ownId: MINE, projectId: TEAM, projectWins: true }
    expect(defaultTag(TEAM, inForce, true)).toBe('Project default')
    expect(defaultTag(MINE, inForce, true)).toBe('Your default (project wins)')
  })

  it('calls the person’s default plain Default when the project’s names nothing', () => {
    const stale = { ownId: MINE, projectId: GONE, projectWins: false }
    expect(defaultTag(MINE, stale, true)).toBe('Default')
  })
})

describe('defaultChoices', () => {
  const lineups = (...ids: LineupId[]) => ids.map((id) => ({ id }))

  it('lists only the project’s own Lineups as the ones its file may name', () => {
    const choices = defaultChoices({
      ownId: null,
      projectId: null,
      ownLineups: lineups(MINE),
      listedLineups: lineups(MINE, TEAM),
      settled: true,
    })
    expect([...choices.projectLineupIds]).toEqual([TEAM])
    expect([...choices.ownLineupIds]).toEqual([MINE])
  })

  it('calls a choice that names no listed Lineup stale, and a listed one not', () => {
    const choices = defaultChoices({
      ownId: GONE,
      projectId: TEAM,
      ownLineups: lineups(MINE),
      listedLineups: lineups(MINE, TEAM),
      settled: true,
    })
    expect(choices.ownIsStale).toBe(true)
    expect(choices.projectIsStale).toBe(false)
    expect(choices.projectWins).toBe(true)
  })

  it('passes a stale project choice over for the person’s', () => {
    const choices = defaultChoices({
      ownId: MINE,
      projectId: GONE,
      ownLineups: lineups(MINE),
      listedLineups: lineups(MINE),
      settled: true,
    })
    expect(choices.projectIsStale).toBe(true)
    expect(choices.projectWins).toBe(false)
  })

  it('calls nothing stale until the Lineups and the choices are known and current', () => {
    const choices = defaultChoices({
      ownId: GONE,
      projectId: GONE,
      ownLineups: [],
      listedLineups: [],
      settled: false,
    })
    expect(choices.ownIsStale).toBe(false)
    expect(choices.projectIsStale).toBe(false)
  })

  it('has no stale choice when none is stored', () => {
    const choices = defaultChoices({
      ownId: null,
      projectId: null,
      ownLineups: lineups(MINE),
      listedLineups: lineups(MINE),
      settled: true,
    })
    expect(choices.ownIsStale).toBe(false)
    expect(choices.projectIsStale).toBe(false)
    expect(choices.projectWins).toBe(false)
  })
})
