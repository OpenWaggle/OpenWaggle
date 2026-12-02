/**
 * Run with plain `node <this file> <files…>`: strips each file's types the way Node does when it
 * runs a `.ts` file, and prints each file it refuses (an enum, a namespace, a parameter property).
 */
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

const FIRST_FILE_ARGUMENT = 2

for (const file of process.argv.slice(FIRST_FILE_ARGUMENT)) {
  try {
    stripTypeScriptTypes(readFileSync(file, 'utf8'))
  } catch (error) {
    console.error(`${file}: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
