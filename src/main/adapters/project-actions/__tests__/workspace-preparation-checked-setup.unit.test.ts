import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import { describe, expect, it } from 'vitest'
import { fixture, workspace } from './workspace-preparation.test-fixture'

const NEEDS_CHECK = workspaceSetupBlockedMessage('review-required')

/** An engine whose project setup needs checking, stopped there as a first send stops. */
async function stoppedForReview() {
  const test = fixture()
  test.change({
    ...test.catalog(),
    preparation: test.catalog().preparation.map((entry) => ({
      ...entry,
      source: 'project' as const,
      review: 'required' as const,
    })),
  })
  await test.engine.capture(workspace)
  await expect(test.engine.requireSetup(workspace)).rejects.toThrow(NEEDS_CHECK)
  const state = await test.engine.read(workspace)
  if (state?.setup.status !== 'review-required') throw new Error('setup did not stop for review')
  return { test, state }
}

/*
 * QA round 18 (D4). After a first send stopped for setup review, the person checks the setup in
 * Workspace setup and sends again (the card's Retry). The setup kept its review-required status,
 * so every send stopped again with "needs you to check it", the setup checked or not. A checked
 * setup now runs when the person sends again, and one kept off is skipped.
 */
describe('a setup that stopped for review, once checked', () => {
  it('runs on the next send after "Turn on this version"', async () => {
    const { test, state } = await stoppedForReview()
    await test.engine.review(workspace, 'setup', true, state.revision)

    await test.engine.requireSetup(workspace)

    expect(test.execute).toHaveBeenCalledOnce()
    expect((await test.engine.read(workspace))?.setup.status).toBe('succeeded')
  })

  it('is skipped on the next send after "Keep it off"', async () => {
    const { test, state } = await stoppedForReview()
    await test.engine.review(workspace, 'setup', false, state.revision)

    await test.engine.requireSetup(workspace)

    expect(test.execute).not.toHaveBeenCalled()
    expect((await test.engine.read(workspace))?.setup.status).toBe('skipped')
  })

  it('still stops every send while nobody has checked it', async () => {
    const { test } = await stoppedForReview()

    await expect(test.engine.requireSetup(workspace)).rejects.toThrow(NEEDS_CHECK)
    expect(test.execute).not.toHaveBeenCalled()
  })
})
