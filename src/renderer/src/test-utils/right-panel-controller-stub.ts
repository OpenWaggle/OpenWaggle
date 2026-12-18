import { type Mock, vi } from 'vitest'
import type { RightPanelController } from '@/shared/lib/right-panel-surfaces'

/** Every command a Right panel controller must have, each a spy. */
type RightPanelControllerSpies = {
  readonly [
    K in keyof RightPanelController as undefined extends RightPanelController[K] ? never : K
  ]-?: Mock<NonNullable<RightPanelController[K]>>
}

/** A Right panel controller whose every command is a spy, for a test that registers one. */
export function rightPanelControllerStub() {
  const stub: RightPanelControllerSpies = {
    toggleSurface: vi.fn(),
    showSurface: vi.fn(),
    showRunningWorkers: vi.fn(),
    togglePanel: vi.fn(),
    closePanel: vi.fn(),
  }
  return stub
}
