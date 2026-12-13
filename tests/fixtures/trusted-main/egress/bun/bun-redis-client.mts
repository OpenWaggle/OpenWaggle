// Egress through Bun.RedisClient.
import { bun, rawPort } from './bun-global.mts'

export async function activate() {
  new (bun().RedisClient)(`redis://127.0.0.1:${rawPort()}`)
}
