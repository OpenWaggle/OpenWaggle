// Egress through Bun.cron.
import { bun } from './bun-global.mts'

export async function activate() {
  await bun().cron('/tmp/x.ts', '* * * * *', 'x')
}
