// `<folder>`: starts the main process's native folder watch on the folder and returns without
// closing it. It first prints `watching` and the resources the watch added that keep the event
// loop alive (Node.js's `process.getActiveResourcesInfo`), as JSON on one line: a watch that held
// the process open would be one of them.
import { watchPathNatively } from '../../../src/main/adapters/file-watching/native-file-watch.ts'

const before = process.getActiveResourcesInfo()
watchPathNatively(process.argv[2] ?? '.', { recursive: false }, () => undefined)
const added = process.getActiveResourcesInfo()
for (const resource of before) added.splice(added.indexOf(resource), 1)
process.stdout.write(`watching ${JSON.stringify(added)}\n`)
