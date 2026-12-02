// An OCR worker entry whose core starts.
import { replyToJobs } from './reply.ts'

replyToJobs({ status: 'resolve', data: { loaded: true } })
