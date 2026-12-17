// `<folder>`: starts the main process's native folder watch on the folder, prints `watching` and
// returns without closing it. A watch that held the process open would keep it running.
import { watchPathNatively } from '../../../src/main/adapters/file-watching/native-file-watch.ts'

watchPathNatively(process.argv[2] ?? '.', { recursive: false }, () => undefined)
process.stdout.write('watching')
