export const MAX_VIDEO_KEYFRAMES = 4
const VIDEO_KEYFRAME_MAX_DIMENSION = 1280
const VIDEO_KEYFRAME_JPEG_QUALITY = 0.85
const VIDEO_METADATA_TIMEOUT_MS = 5_000
const VIDEO_SEEK_TIMEOUT_MS = 3_000
const VIDEO_FRAME_TIMING_OFFSET = 0.5
const VIDEO_HAVE_CURRENT_DATA = 2
const PLAYABLE_VIDEO_EXTENSION_PATTERN = /\.(?:mp4|m4v|webm|mov)$/iu
const PLAYABLE_VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

function isPlayableVideoFile(fileName: string, mimeType: string) {
  return (
    PLAYABLE_VIDEO_MIME_TYPES.has(mimeType.toLowerCase()) ||
    PLAYABLE_VIDEO_EXTENSION_PATTERN.test(fileName)
  )
}

export interface ExtractedVideoKeyframe {
  readonly name: string
  readonly bytes: Uint8Array
  readonly mimeType: 'image/jpeg'
}

export interface VideoKeyframeExtractionOptions {
  readonly metadataTimeoutMs?: number
  readonly seekTimeoutMs?: number
  readonly createElements?: () => {
    readonly video: HTMLVideoElement
    readonly canvas: HTMLCanvasElement
  }
}

function fileStem(name: string) {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

export function keyframeTimestamps(durationSeconds: number, count: number) {
  if (count <= 0) return []
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return [0]
  return Array.from(
    { length: count },
    (_, index) => ((index + VIDEO_FRAME_TIMING_OFFSET) / count) * durationSeconds,
  )
}

function scaledDimensions(width: number, height: number) {
  const longest = Math.max(width, height)
  if (longest <= VIDEO_KEYFRAME_MAX_DIMENSION) return { width, height }
  const scale = VIDEO_KEYFRAME_MAX_DIMENSION / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  eventName: 'loadedmetadata' | 'loadeddata' | 'seeked',
  timeoutMs: number,
) {
  if (video.error) return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      video.removeEventListener(eventName, onSuccess)
      video.removeEventListener('error', onError)
      resolve(ok)
    }
    const onSuccess = () => finish(true)
    const onError = () => finish(false)
    const timer = window.setTimeout(() => finish(false), timeoutMs)
    video.addEventListener(eventName, onSuccess, { once: true })
    video.addEventListener('error', onError, { once: true })
  })
}

function canvasToJpegBytes(canvas: HTMLCanvasElement) {
  return new Promise<Uint8Array | null>((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(null)
          return
        }
        void blob.arrayBuffer().then(
          (buffer) => resolve(new Uint8Array(buffer)),
          () => resolve(null),
        )
      },
      'image/jpeg',
      VIDEO_KEYFRAME_JPEG_QUALITY,
    )
  })
}

function captureCurrentFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
) {
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  return canvasToJpegBytes(canvas)
}

async function captureFrameAt(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  timestamp: number,
  seekTimeoutMs: number,
) {
  if (video.error) return { status: 'seek-failed' as const }
  const seekPromise = waitForVideoEvent(video, 'seeked', seekTimeoutMs)
  video.currentTime = timestamp
  if (!(await seekPromise) || video.error) return { status: 'seek-failed' as const }
  const bytes = await captureCurrentFrame(video, canvas, context)
  return bytes && bytes.byteLength > 0
    ? { status: 'captured' as const, bytes }
    : { status: 'empty' as const }
}

async function extractFirstDecodedFrame(input: {
  readonly video: HTMLVideoElement
  readonly canvas: HTMLCanvasElement
  readonly context: CanvasRenderingContext2D
  readonly stem: string
  readonly seekTimeoutMs: number
}) {
  if (input.video.error) return []
  if (input.video.readyState < VIDEO_HAVE_CURRENT_DATA) {
    if (!(await waitForVideoEvent(input.video, 'loadeddata', input.seekTimeoutMs))) return []
  }
  if (input.video.error) return []
  const bytes = await captureCurrentFrame(input.video, input.canvas, input.context)
  if (!bytes || bytes.byteLength === 0) return []
  return [{ name: `${input.stem}-frame-1.jpg`, bytes, mimeType: 'image/jpeg' as const }]
}

async function extractFramesFromLoadedVideo(input: {
  readonly video: HTMLVideoElement
  readonly canvas: HTMLCanvasElement
  readonly fileName: string
  readonly targetCount: number
  readonly seekTimeoutMs: number
}) {
  if (input.video.videoWidth <= 0 || input.video.videoHeight <= 0) return []
  const dimensions = scaledDimensions(input.video.videoWidth, input.video.videoHeight)
  input.canvas.width = dimensions.width
  input.canvas.height = dimensions.height
  const context = input.canvas.getContext('2d')
  if (!context) return []

  const stem = fileStem(input.fileName)
  if (!Number.isFinite(input.video.duration) || input.video.duration <= 0) {
    return extractFirstDecodedFrame({
      video: input.video,
      canvas: input.canvas,
      context,
      stem,
      seekTimeoutMs: input.seekTimeoutMs,
    })
  }
  const timestamps = keyframeTimestamps(input.video.duration, input.targetCount)
  const frames: ExtractedVideoKeyframe[] = []
  for (let index = 0; index < timestamps.length; index += 1) {
    const timestamp = timestamps[index]
    if (timestamp === undefined) continue
    const captured = await captureFrameAt(
      input.video,
      input.canvas,
      context,
      timestamp,
      input.seekTimeoutMs,
    )
    if (captured.status === 'seek-failed') break
    if (captured.status === 'empty') continue
    frames.push({
      name: `${stem}-frame-${String(index + 1)}.jpg`,
      bytes: captured.bytes,
      mimeType: 'image/jpeg',
    })
  }
  return frames
}

function defaultCreateElements() {
  return {
    video: document.createElement('video'),
    canvas: document.createElement('canvas'),
  }
}

async function withObjectUrl<T>(file: File, run: (objectUrl: string) => Promise<T>) {
  const objectUrl = URL.createObjectURL(file)
  try {
    return await run(objectUrl)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Extracts up to `maxFrames` evenly spaced JPEG keyframes from a browser-playable video file using
 * `<video>` and `<canvas>`. Returns an empty list on unsupported codecs, decode failures, or
 * timeouts so attaching always falls back cleanly to the copied video file alone.
 */
export async function extractVideoKeyframes(
  file: File,
  maxFrames: number,
  options: VideoKeyframeExtractionOptions = {},
) {
  const empty: readonly ExtractedVideoKeyframe[] = []
  const targetCount = Math.min(maxFrames, MAX_VIDEO_KEYFRAMES)
  if (targetCount <= 0 || !isPlayableVideoFile(file.name, file.type)) return empty
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return empty

  const metadataTimeoutMs = options.metadataTimeoutMs ?? VIDEO_METADATA_TIMEOUT_MS
  const seekTimeoutMs = options.seekTimeoutMs ?? VIDEO_SEEK_TIMEOUT_MS
  const { video, canvas } = (options.createElements ?? defaultCreateElements)()
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'

  return await withObjectUrl(file, async (objectUrl) => {
    try {
      const metadataPromise = waitForVideoEvent(video, 'loadedmetadata', metadataTimeoutMs)
      video.src = objectUrl
      video.load()
      if (!(await metadataPromise)) return empty
      return await extractFramesFromLoadedVideo({
        video,
        canvas,
        fileName: file.name,
        targetCount,
        seekTimeoutMs,
      })
    } catch {
      return empty
    } finally {
      video.removeAttribute('src')
      video.load()
    }
  })
}
