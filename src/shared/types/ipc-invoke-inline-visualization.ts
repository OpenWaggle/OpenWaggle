import type { SessionId } from './brand'
import type {
  InlineVisualizationDownloadInput,
  InlineVisualizationFrameRegisterInput,
  InlineVisualizationFrameRegisterResult,
  InlineVisualizationFrameUnregisterInput,
  InlineVisualizationOpenInBrowserInput,
  InlineVisualizationOutcomeInput,
  InlineVisualizationReadResult,
} from './inline-visualization'

export interface IpcInlineVisualizationInvokeChannelMap {
  /**
   * Internal Host UI transport channel; not exposed through the preload API. The Session Host
   * checks the owner Session and reads the visualization file for the window's protocol.
   */
  'inline-visualization:read-source': {
    args: [sessionId: SessionId, sourcePath: string]
    return: InlineVisualizationReadResult
  }
  'visualizations:register-frame': {
    args: [input: InlineVisualizationFrameRegisterInput]
    return: InlineVisualizationFrameRegisterResult
  }
  /**
   * Releases a frame's registration, or reports the outcome of a visualization that stopped being
   * shown (ADR 0111). One channel for both keeps the preload's size: it is near its budget.
   */
  'visualizations:unregister-frame': {
    args: [input: InlineVisualizationFrameUnregisterInput | InlineVisualizationOutcomeInput]
    return: undefined
  }
  /**
   * Saves a visualization download, or wraps and opens a visualization as standalone HTML in the
   * person's browser (ADR 0111). Shared channel keeps preload size within its budget.
   */
  'visualizations:save-download': {
    args: [input: InlineVisualizationDownloadInput | InlineVisualizationOpenInBrowserInput]
    return: boolean
  }
}
