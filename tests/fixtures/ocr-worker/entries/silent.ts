// An OCR worker entry that never answers a job.
import { parentPort } from 'node:worker_threads'

parentPort?.on('message', () => undefined)
