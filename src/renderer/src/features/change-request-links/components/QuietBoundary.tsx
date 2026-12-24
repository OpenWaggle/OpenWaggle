import { Component, type ErrorInfo, type ReactNode } from 'react'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('change-request-links')

/**
 * The change request pieces of the sidebar and the transcript render `fallback` (nothing by
 * default) once they throw, and say why in the log: a glyph, the read or a link's preview that
 * fails must not take the Sidebar or the chat down. Their loaders catch a chunk that does not load
 * (`SessionRowChangeRequest.tsx`, `ChangeRequestLinkScope.tsx`); this catches what throws once it
 * did. Not the shared `RenderErrorBoundary`: the chat surface holds that, and importing it here
 * would split it into a chunk of its own (`model/chunk-peers.ts`).
 */
export class QuietBoundary extends Component<
  {
    readonly children: ReactNode
    /** What failed, for the log. */
    readonly what?: string
    readonly fallback?: ReactNode
  },
  { readonly failed: boolean }
> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.warn(`${this.props.what ?? 'A change request glyph'} failed to render`, {
      message: error.message,
      stack: errorInfo.componentStack,
    })
  }

  override render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children
  }
}
