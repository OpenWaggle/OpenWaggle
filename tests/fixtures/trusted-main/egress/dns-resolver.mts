// Egress through a DNS Resolver instance.
import { Resolver } from 'node:dns'

export async function activate() {
  await new Promise<void>((resolve, reject) =>
    new Resolver().resolve4('localhost', (error) => (error ? reject(error) : resolve())),
  )
}
