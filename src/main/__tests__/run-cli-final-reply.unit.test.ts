import { describe, expect, it } from 'vitest'
import { RunCliReplyGap } from '../run-cli-final-reply'

describe("openwaggle run's record of a reply it may have missed", () => {
  it('is closed after a replay that follows a failed resume', () => {
    const gap = new RunCliReplyGap()

    // The stream drops mid-reply; the first resume fails at once and drops again.
    gap.streamLost({ replyComplete: false })
    gap.streamLost({ replyComplete: false })
    // The second resume replays every event since the last one seen.
    gap.replayed()

    // Review round 2 of #663: the second loss stored "open" as the state before loss, so the
    // replay reopened the gap and the final message was printed after it streamed in full.
    expect(gap.missed()).toBe(false)
  })

  it('stays open after a replay when events were already lost before the stream dropped', () => {
    const gap = new RunCliReplyGap()

    gap.lost()
    gap.streamLost({ replyComplete: false })
    gap.streamLost({ replyComplete: false })
    gap.replayed()

    expect(gap.missed()).toBe(true)
  })
})
