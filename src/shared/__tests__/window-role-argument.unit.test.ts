import { describe, expect, it } from 'vitest'
import { SessionId } from '../types/brand'
import {
  windowRoleFromRendererArguments,
  windowRoleRendererArguments,
} from '../window-role-argument'

describe('window role renderer argument', () => {
  // The format is a contract between main, which writes it, and every preload that reads it.
  it('pins the argument main writes for a Session pop-out', () => {
    expect(windowRoleRendererArguments({ kind: 'pop-out', sessionId: SessionId('a b/c') })).toEqual(
      ['--openwaggle-window-role=pop-out:a%20b%2Fc'],
    )
  })

  it.each([
    'session-1',
    // A discovered Pi Session id can hold any character; the argument must carry it unchanged.
    'a b/c?d#e%f:g=h',
  ])('round-trips a Session pop-out for %j', (sessionId) => {
    const argv = [
      'electron',
      '--type=renderer',
      ...windowRoleRendererArguments({ kind: 'pop-out', sessionId: SessionId(sessionId) }),
    ]

    expect(windowRoleFromRendererArguments(argv)).toEqual({
      kind: 'pop-out',
      sessionId: SessionId(sessionId),
    })
  })

  it('passes no argument for the main window, which reads as the main window', () => {
    expect(windowRoleRendererArguments({ kind: 'main' })).toEqual([])
    expect(windowRoleFromRendererArguments(['electron', '--type=renderer'])).toEqual({
      kind: 'main',
    })
  })

  it.each([
    '--openwaggle-window-role=',
    '--openwaggle-window-role=pop-out:',
    '--openwaggle-window-role=pop-out:%E0%A4%A',
    '--openwaggle-window-role=settings',
  ])('reads %j, which names no Session, as unreadable, not as the main window', (argument) => {
    expect(windowRoleFromRendererArguments(['electron', argument])).toEqual({
      kind: 'unreadable',
      argument,
    })
  })
})
