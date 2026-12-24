import { Component, type ErrorInfo, type ReactNode } from 'react'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('sidebar')

/**
 * The sidebar's change request pieces render nothing once they throw, and say why in the log: a
 * glyph or the read that fails must not take the Sidebar down. Their loaders catch a chunk that
 * does not load (`SessionRowChangeRequest.tsx`); this catches what throws once it did. Not the
 * shared `RenderErrorBoundary`: the chat surface holds that, and importing it here would split
 * it into a chunk of its own (`model/chunk-peers.ts`).
 */
export class QuietBoundary extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.warn('A change request glyph failed to render', {
      message: error.message,
      stack: errorInfo.componentStack,
    })
  }

  override render() {
    return this.state.failed ? null : this.props.children
  }
}
