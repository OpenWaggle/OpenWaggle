import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractVideoKeyframes, keyframeTimestamps } from '../video-keyframe-extraction'

afterEach(() => {
  vi.restoreAllMocks()
})

function makeMockVideo(
  options: {
    readonly failsLoad?: boolean
    readonly duration?: number
    readonly failSeek?: boolean
    readonly readyState?: number
    readonly dispatchLoadedData?: boolean
    readonly onSetCurrentTime?: (next: number) => void
  } = {},
) {
  const video = document.createElement('video')
  if (!options.failsLoad) {
    Object.defineProperty(video, 'videoWidth', { value: 2560 })
    Object.defineProperty(video, 'videoHeight', { value: 1440 })
    Object.defineProperty(video, 'duration', { value: options.duration ?? 8 })
    Object.defineProperty(video, 'readyState', { value: options.readyState ?? 1 })
    let currentTimeValue = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (next: number) => {
        currentTimeValue = next
        options.onSetCurrentTime?.(next)
        if (!options.failSeek) {
          queueMicrotask(() => video.dispatchEvent(new Event('seeked')))
        } else {
          queueMicrotask(() => video.dispatchEvent(new Event('error')))
        }
      },
    })
  }
  video.load = () => {
    if (video.getAttribute('src')) {
      queueMicrotask(() => {
        video.dispatchEvent(new Event(options.failsLoad ? 'error' : 'loadedmetadata'))
        if (!options.failsLoad && options.dispatchLoadedData) {
          queueMicrotask(() => video.dispatchEvent(new Event('loadeddata')))
        }
      })
    }
  }
  return video
}

function makeMockCanvas(drawImage: ReturnType<typeof vi.fn>) {
  const canvas = document.createElement('canvas')
  vi.spyOn(canvas, 'getContext').mockReturnValue(
    fromPartial<CanvasRenderingContext2D>({ drawImage }),
  )
  vi.spyOn(canvas, 'toBlob').mockImplementation((callback) => {
    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' })
    callback(blob)
  })
  return canvas
}

describe('video keyframe extraction', () => {
  it('computes evenly spaced timestamps inside the video duration', () => {
    expect(keyframeTimestamps(8, 4)).toEqual([1, 3, 5, 7])
    expect(keyframeTimestamps(0, 4)).toEqual([0])
    expect(keyframeTimestamps(8, 0)).toEqual([])
  })

  it('skips non-browser-playable video containers like .mkv cleanly', async () => {
    const mkv = new File(['mkv'], 'capture.mkv', { type: 'video/x-matroska' })
    await expect(extractVideoKeyframes(mkv, 4)).resolves.toEqual([])
  })

  it('extracts scaled JPEG frames via video and canvas and revokes the object URL', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:video-test')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const drawImage = vi.fn()

    const mp4 = new File(['mp4'], 'recording.mp4', { type: 'video/mp4' })
    const frames = await extractVideoKeyframes(mp4, 2, {
      createElements: () => ({
        video: makeMockVideo(),
        canvas: makeMockCanvas(drawImage),
      }),
    })

    expect(createObjectURL).toHaveBeenCalledWith(mp4)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:video-test')
    expect(drawImage).toHaveBeenCalledTimes(2)
    expect(frames.map((frame) => frame.name)).toEqual([
      'recording-frame-1.jpg',
      'recording-frame-2.jpg',
    ])
    expect(frames[0]?.mimeType).toBe('image/jpeg')
    expect(frames[0]?.bytes.byteLength).toBe(3)
  })

  it('falls back to an empty array when Chromium fails to decode the codec', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:broken-video')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const drawImage = vi.fn()

    const mp4 = new File(['bad'], 'broken.mp4', { type: 'video/mp4' })
    await expect(
      extractVideoKeyframes(mp4, 4, {
        createElements: () => ({
          video: makeMockVideo({ failsLoad: true }),
          canvas: makeMockCanvas(drawImage),
        }),
      }),
    ).resolves.toEqual([])
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:broken-video')
  })

  // Review finding: break on the first failed seek instead of waiting 4 x 3s.
  it('stops attempting further seeks after the first seek fails', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:seek-fail')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const drawImage = vi.fn()
    const onSetCurrentTime = vi.fn()

    const mp4 = new File(['mp4'], 'unseekable.mp4', { type: 'video/mp4' })
    const frames = await extractVideoKeyframes(mp4, 4, {
      seekTimeoutMs: 50,
      createElements: () => ({
        video: makeMockVideo({ failSeek: true, onSetCurrentTime }),
        canvas: makeMockCanvas(drawImage),
      }),
    })

    expect(frames).toEqual([])
    expect(onSetCurrentTime).toHaveBeenCalledTimes(1)
    expect(drawImage).not.toHaveBeenCalled()
  })

  // Review finding: MediaRecorder .webm files report Infinity duration and never fire seeked for 0.
  it('captures the first decoded frame on loadeddata for non-finite duration videos without seeking', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:infinity-webm')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const drawImage = vi.fn()
    const onSetCurrentTime = vi.fn()

    const webm = new File(['webm'], 'recording.webm', { type: 'video/webm' })
    const frames = await extractVideoKeyframes(webm, 4, {
      createElements: () => ({
        video: makeMockVideo({
          duration: Number.POSITIVE_INFINITY,
          readyState: 1,
          dispatchLoadedData: true,
          onSetCurrentTime,
        }),
        canvas: makeMockCanvas(drawImage),
      }),
    })

    expect(onSetCurrentTime).not.toHaveBeenCalled()
    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(frames.map((frame) => frame.name)).toEqual(['recording-frame-1.jpg'])
  })
})
