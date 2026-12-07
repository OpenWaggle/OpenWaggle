import type { SessionId } from './brand'
import type {
  InlineVisualizationDownloadInput,
  InlineVisualizationFrameRegisterInput,
  InlineVisualizationFrameRegisterResult,
  InlineVisualizationFrameUnregisterInput,
  InlineVisualizationReadResult,
  InlineVisualizationSourceOwner,
} from './inline-visualization'

export interface IpcInlineVisualizationInvokeChannelMap {
  'inline-visualization:prepare-source': {
    args: [sessionId: SessionId]
    return: InlineVisualizationSourceOwner | null
  }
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
  'visualizations:unregister-frame': {
    args: [input: InlineVisualizationFrameUnregisterInput]
    return: undefined
  }
  'visualizations:save-download': {
    args: [input: InlineVisualizationDownloadInput]
    return: boolean
  }
}
