/**
 * The voice model the composer transcribes with, downloaded in the background once the window's
 * backend is up, so the first voice input does not wait for it (#464). Lives in the GUI main
 * process, where transcription runs.
 */
import { VOICE_TIMEOUT } from '@shared/constants/time'
import { VOICE_MODEL_BASE, type VoiceModel, type VoiceModelStatus } from '@shared/types/voice'
import { isAutomationMode } from '../desktop-automation-policy'
import { env } from '../env'
import { createLogger } from '../logger'
import { broadcastToWindows } from '../utils/broadcast'
import {
  createVoiceModelDownload,
  VoiceModelDownloadStalledError,
  VoiceModelLoadTimeoutError,
} from './voice-model-download'
import {
  loadTranscriber,
  rememberWhisperModelDownloaded,
  whisperModelDownloadSource,
} from './whisper-runtime'

const logger = createLogger('voice-model')
const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60

/** The model the composer asks for (`useVoiceCapture`), so the one downloaded ahead of time. */
const DOWNLOADED_VOICE_MODEL: VoiceModel = VOICE_MODEL_BASE

function errorCodeOf(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined
  for (const candidate of [error, cause]) {
    if (typeof candidate !== 'object' || candidate === null || !('code' in candidate)) continue
    if (typeof candidate.code === 'string') return candidate.code
  }
  return null
}

export function describeVoiceModelFailure(error: unknown) {
  if (error instanceof VoiceModelDownloadStalledError) {
    const seconds = error.stallTimeoutMs / MS_PER_SECOND
    return `The voice model download stalled: nothing arrived for ${String(seconds)} seconds.`
  }
  if (error instanceof VoiceModelLoadTimeoutError) {
    const minutes = error.loadTimeoutMs / MS_PER_SECOND / SECONDS_PER_MINUTE
    return `The voice model downloaded but did not load within ${String(minutes)} minutes.`
  }
  const message = error instanceof Error ? error.message : String(error)
  const code = errorCodeOf(error)
  const detail = code && !message.includes(code) ? `${message} (${code})` : message
  return `Couldn't download the voice model: ${detail}`
}

function logVoiceModelStatus(status: VoiceModelStatus) {
  if (status.state === 'failed') {
    logger.warn('Voice model download failed', { message: status.message })
    return
  }
  if (status.state !== 'downloading') {
    logger.info(`Voice model ${status.state}`)
    return
  }
  if (status.totalBytes === 0) logger.info('Voice model download started')
}

function publishVoiceModelStatus(status: VoiceModelStatus) {
  logVoiceModelStatus(status)
  broadcastToWindows('voice:model-status-changed', status)
}

function createAppVoiceModelDownload() {
  return createVoiceModelDownload({
    source: whisperModelDownloadSource(DOWNLOADED_VOICE_MODEL),
    publish: publishVoiceModelStatus,
    stallTimeoutMs: VOICE_TIMEOUT.MODEL_DOWNLOAD_STALL_MS,
    loadTimeoutMs: VOICE_TIMEOUT.MODEL_DOWNLOAD_LOAD_MS,
    describeFailure: describeVoiceModelFailure,
  })
}

let voiceModelDownload = createAppVoiceModelDownload()

/** A new process's download: nothing checked yet. */
export function resetVoiceModelForTests() {
  voiceModelDownload = createAppVoiceModelDownload()
}

export function voiceModelStatus() {
  return voiceModelDownload.status()
}

export function prepareVoiceModel() {
  return voiceModelDownload.prepare()
}

/**
 * The transcriber for `model`. The downloaded model waits for a download under way instead of
 * starting a second one, and a load that succeeds some other way records the model as there.
 */
export async function loadVoiceTranscriber(model: VoiceModel) {
  if (model !== DOWNLOADED_VOICE_MODEL) return loadTranscriber(model)
  await voiceModelDownload.settled()
  const transcriber = await loadTranscriber(model)
  if (voiceModelDownload.status().state !== 'ready') {
    voiceModelDownload.markReady()
    rememberWhisperModelDownloaded(model).catch((error: unknown) => {
      logger.warn('Could not record the downloaded voice model', { error: String(error) })
    })
  }
  return transcriber
}

/**
 * Starts the background download a little after the window's backend is ready, so it never
 * competes with the first window. Hidden QA skips it unless it asks for it.
 */
export function scheduleVoiceModelDownload() {
  if (isAutomationMode() && env.OPENWAGGLE_AUTOMATION_VOICE_MODEL !== '1') return
  const timer = setTimeout(prepareVoiceModel, VOICE_TIMEOUT.MODEL_DOWNLOAD_START_DELAY_MS)
  timer.unref()
}
