import { describe, expect, it } from 'vitest'
import {
  interactionWaitsForPerson,
  personOnlyRefusalMessage,
  respondentMayAnswer,
} from '../interaction-respondents'

const noteApproval = {
  respondents: 'person',
  note: { change: 'save', text: 'Flies to Lisbon on Tuesdays', reason: 'Read a web page.' },
} as const

describe('who may answer an interaction', () => {
  it('lets only a person answer one the Host marked for a person', () => {
    expect(interactionWaitsForPerson(noteApproval)).toBe(true)
    expect(respondentMayAnswer(noteApproval, 'person')).toBe(true)
    expect(respondentMayAnswer(noteApproval, 'automation')).toBe(false)
  })

  it('lets anyone holding the capability answer an unmarked one', () => {
    expect(interactionWaitsForPerson({})).toBe(false)
    expect(respondentMayAnswer({}, 'person')).toBe(true)
    expect(respondentMayAnswer({}, 'automation')).toBe(true)
  })

  it('names a note approval in the refusal, and any other request plainly', () => {
    expect(personOnlyRefusalMessage(noteApproval)).toBe(
      'Only a person can answer a note approval; it is waiting in the app.',
    )
    expect(personOnlyRefusalMessage({ respondents: 'person' })).toBe(
      'Only a person can answer this request; it is waiting in the app.',
    )
  })
})
