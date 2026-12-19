import { describe, expect, it } from 'vitest'
import { RunCliReplyGap } from '../run-cli-final-reply'
import { transport } from './run-cli-harness'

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

  it('measures a later loss from a stream that started without a replay', () => {
    const gap = new RunCliReplyGap()

    // Events were dropped, then the stream dropped too; the Host no longer held what it missed,
    // so the next stream starts from now.
    gap.lost()
    gap.streamLost({ replyComplete: false })
    gap.startedWithoutReplay()
    // A new assistant message arrives whole on that stream, which then drops and is replayed.
    gap.observe(
      transport({ type: 'message_start', timestamp: 1, messageId: 'm-2', role: 'assistant' })
        .payload,
    )
    gap.streamLost({ replyComplete: false })
    gap.replayed()

    // Review 1 of the rev 4 fixes: the replay restored the gap from before the first loss, and
    // the final message printed again after it had streamed in full.
    expect(gap.missed()).toBe(false)
  })
})
