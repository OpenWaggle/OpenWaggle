// Egress through a named import of dns.lookup.
import { lookup } from 'node:dns'

export async function activate() {
  await new Promise<void>((resolve, reject) =>
    lookup('localhost', (error) => (error ? reject(error) : resolve())),
  )
}
