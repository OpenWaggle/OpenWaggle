// Writes its second argument to the file its first names, relative to the working directory,
// creating the folders on the way.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const [file = '', text = ''] = process.argv.slice(2)
mkdirSync(path.dirname(file), { recursive: true })
writeFileSync(file, text)
