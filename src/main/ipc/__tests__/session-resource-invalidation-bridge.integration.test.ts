import { SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { registerMainWindow } from '../../app-windows'
import { publishSessionResourceInvalidation } from '../../application/session-resource-invalidation'
import {
  disposeSessionResourceInvalidationBridge,
  registerSessionResourceInvalidationBridge,
} from '../session-resource-invalidation-bridge'

describe('session resource invalidation main-to-renderer integration', () => {
  beforeEach(() => {
    disposeSessionResourceInvalidationBridge()
    registerSessionResourceInvalidationBridge()
  })

  afterEach(() => {
    disposeSessionResourceInvalidationBridge()
  })

  it('delivers the exact changed Session to the main window', () => {
    const main = fakeDesktopWindow()
    registerMainWindow(main.window)

    publishSessionResourceInvalidation(SessionId('session-owner'))

    expect(main.sent).toEqual([
      ['sessions:resources-invalidated', { sessionId: SessionId('session-owner') }],
    ])
  })
})
