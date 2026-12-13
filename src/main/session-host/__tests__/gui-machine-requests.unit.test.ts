import { describe, expect, it, vi } from 'vitest'
import {
  type GuiMachineOutgoing,
  type GuiMachineRequestLimits,
  GuiMachineRequests,
} from '../gui-machine-requests'
import { SerializedLocalSessionFrame } from '../local-session-serialized-frame'

const LIMITS: GuiMachineRequestLimits = { lanes: 2, perLane: 2, frames: 3, bytes: 100 }

function outgoing(requestId: string, laneKey: string, bytes = 10) {
  const request: GuiMachineOutgoing = {
    requestId,
    channel: 'test:echo',
    laneKey,
    frame: new SerializedLocalSessionFrame('machine', '{}'),
    bytes,
    resolve: vi.fn(),
    reject: vi.fn(),
  }
  return request
}

function requests(limits = LIMITS) {
  const sent: string[] = []
  const subject = new GuiMachineRequests((request) => sent.push(request.requestId), limits)
  return { subject, sent }
}

describe('GUI machine requests', () => {
  it('holds a lane past its bound and sends the rest of it in order as answers come', () => {
    const { subject, sent } = requests()
    for (const id of ['a1', 'a2', 'a3', 'a4']) subject.submit(outgoing(id, 'a'))

    expect(sent).toEqual(['a1', 'a2'])
    subject.settle('a1')
    expect(sent).toEqual(['a1', 'a2', 'a3'])
    subject.settle('a2')
    subject.settle('a3')
    expect(sent).toEqual(['a1', 'a2', 'a3', 'a4'])
    expect(subject.counts).toEqual({ sent: 1, held: 0 })
  })

  it('lets another lane go while one lane waits, within the connection bounds', () => {
    const { subject, sent } = requests()
    for (const id of ['a1', 'a2', 'a3']) subject.submit(outgoing(id, 'a'))
    subject.submit(outgoing('b1', 'b'))
    // The connection bound of 3 frames is reached, and a third lane is past the lane bound.
    subject.submit(outgoing('b2', 'b'))
    subject.submit(outgoing('c1', 'c'))

    expect(sent).toEqual(['a1', 'a2', 'b1'])
    subject.settle('b1')
    expect(sent).toEqual(['a1', 'a2', 'b1', 'b2'])
  })

  it('holds a request past the byte bound unless nothing else is out', () => {
    const { subject, sent } = requests()
    subject.submit(outgoing('large', 'a', 500))
    subject.submit(outgoing('small', 'b', 10))

    expect(sent).toEqual(['large'])
    subject.settle('large')
    expect(sent).toEqual(['large', 'small'])
  })

  it('takes back a held request, but not one already sent', () => {
    const { subject, sent } = requests()
    const first = outgoing('a1', 'a')
    const held = outgoing('a3', 'a')
    subject.submit(first)
    subject.submit(outgoing('a2', 'a'))
    subject.submit(held)

    expect(subject.withdraw(held)).toBe(true)
    expect(subject.withdraw(first)).toBe(false)
    subject.settle('a1')
    expect(sent).toEqual(['a1', 'a2'])
  })

  it('returns what was sent and what was held when the connection goes', () => {
    const { subject } = requests()
    for (const id of ['a1', 'a2', 'a3']) subject.submit(outgoing(id, 'a'))

    const dropped = subject.drop()

    expect(dropped.sent.map((request) => request.requestId)).toEqual(['a1', 'a2'])
    expect(dropped.held.map((request) => request.requestId)).toEqual(['a3'])
    expect(subject.counts).toEqual({ sent: 0, held: 0 })
  })
})
