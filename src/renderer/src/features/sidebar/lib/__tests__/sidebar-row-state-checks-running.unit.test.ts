import type { SessionStatus } from '@shared/types/session-status'
import { describe, expect, it } from 'vitest'
import {
  isInFlightState,
  resolveSidebarRowState,
  sidebarRowStateIcon,
  sidebarRowStateMeta,
  sidebarRowStatus,
} from '../sidebar-row-state'

/*
 * "Working while checks run": a Session whose agent is idle but watches a linked change request's
 * checks reads as working, so the person does not take it for finished. It must never cover a
 * state that asks something of the person.
 */
describe('checks running on a sidebar row', () => {
  it('turns an idle Session whose agent waits on checks into the working treatment', () => {
    const state = resolveSidebarRowState({
      status: 'idle',
      hasInterruptedRun: false,
      checksRunning: true,
    })
    expect(state).toBe('checks-running')
    expect(isInFlightState(state)).toBe(true)
    expect(sidebarRowStateMeta(state)).toMatchObject({
      shortLabel: 'Checks running',
      label: 'Working while checks run',
      colorVar: sidebarRowStateMeta('working').colorVar,
    })
    expect(sidebarRowStatus('checks-running')).toBe('working')
    expect(sidebarRowStateIcon(state)).toBe(sidebarRowStateIcon('working'))
  })

  it('leaves an idle Session idle when nothing waits on checks', () => {
    expect(resolveSidebarRowState({ status: 'idle', hasInterruptedRun: false })).toBe('idle')
    expect(
      resolveSidebarRowState({ status: 'idle', hasInterruptedRun: false, checksRunning: false }),
    ).toBe('idle')
  })

  it.each<SessionStatus>([
    'awaiting-input',
    'error',
    'working',
    'connecting',
    'waggle-running',
    'completed',
  ])('never covers %s', (status) => {
    expect(resolveSidebarRowState({ status, hasInterruptedRun: false, checksRunning: true })).toBe(
      status,
    )
  })

  it('never covers an interrupted Run', () => {
    expect(
      resolveSidebarRowState({ status: 'idle', hasInterruptedRun: true, checksRunning: true }),
    ).toBe('interrupted')
  })

  it('ranks below a Run in flight and above connecting', () => {
    const rank = (state: Parameters<typeof sidebarRowStateMeta>[0]) =>
      sidebarRowStateMeta(state).rank
    expect(rank('working')).toBeLessThan(rank('checks-running'))
    expect(rank('checks-running')).toBeLessThan(rank('connecting'))
    expect(rank('error')).toBeLessThan(rank('checks-running'))
  })
})
