import type { SessionId } from './brand'
import type {
  InlineVisualizationDownloadInput,
  InlineVisualizationFrameRegisterInput,
  InlineVisualizationFrameRegisterResult,
  InlineVisualizationFrameUnregisterInput,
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
  'visualizations:save-download': {
    args: [input: InlineVisualizationDownloadInput]
    return: boolean
  }
}
