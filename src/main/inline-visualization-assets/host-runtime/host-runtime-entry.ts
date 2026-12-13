import { INLINE_VISUALIZATION_PROTOCOL } from '@shared/constants/inline-visualization'
import { startInlineVisualizationHostRuntime } from './host-runtime'

/**
 * The script an inline visualization frame loads from its head (inline-visualization-protocol.ts).
 * The document passes its values as data on this script's element.
 */
startInlineVisualizationHostRuntime(window, {
  lucideRuntimeUrl:
    document.currentScript?.getAttribute(INLINE_VISUALIZATION_PROTOCOL.LUCIDE_RUNTIME_ATTRIBUTE) ??
    null,
})
