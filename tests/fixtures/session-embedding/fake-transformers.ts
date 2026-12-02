/**
 * transformers.js stand-in for the embedding child: a pipeline that returns 384-dimension vectors
 * whose first value is the text's length, and records, in `record.json` beside this file, the
 * process it runs in and the options it was loaded with. The test copies it into a temporary
 * directory, so each test reads its own record.
 */
import fs from 'node:fs'
import path from 'node:path'

const DIMENSIONS = 384

export const env: { localModelPath?: string; allowRemoteModels?: boolean } = {}

export async function pipeline(task: string, model: string, options: object) {
  fs.writeFileSync(
    path.join(import.meta.dirname, 'record.json'),
    JSON.stringify({ pid: process.pid, task, model, options, env }),
  )
  return async (texts: readonly string[]) => {
    const data = new Float32Array(texts.length * DIMENSIONS)
    for (const [index, text] of texts.entries()) data[index * DIMENSIONS] = text.length
    return { dims: [texts.length, DIMENSIONS], data, dispose() {} }
  }
}
