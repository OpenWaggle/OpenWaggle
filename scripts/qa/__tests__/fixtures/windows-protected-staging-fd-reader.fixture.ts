// The protected-staging probe's descriptor reader (windows-protected-staging.fixture.ts):
// `fd-reader.cjs <sentinel>` prints MATCH when its inherited descriptor 3 holds the sentinel.
import fs from 'node:fs'

const INHERITED_DESCRIPTOR = 3

const [sentinel] = process.argv.slice(2)
try {
  process.stdout.write(
    fs.readFileSync(INHERITED_DESCRIPTOR, 'utf8') === sentinel ? 'MATCH' : 'MISMATCH',
  )
} catch {
  process.exitCode = 1
}
