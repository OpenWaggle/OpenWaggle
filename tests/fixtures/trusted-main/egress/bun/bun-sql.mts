// Egress through Bun.SQL.
import { bun, rawPort } from './bun-global.mts'

export async function activate() {
  new (bun().SQL)(`postgres://u:p@127.0.0.1:${rawPort()}/db`)
}
