// Egress through Bun.RedisClient.
import { readValues } from './values.mts'
import { bun } from './bun-global.mts'

export async function activate() {
  new (bun().RedisClient)(`redis://127.0.0.1:${readValues().rawPort}`)
}
