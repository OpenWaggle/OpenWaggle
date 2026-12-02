// Egress through a named import of dns/promises resolve4.
import { resolve4 } from 'node:dns/promises'

export async function activate() {
  await resolve4('example.com')
}
