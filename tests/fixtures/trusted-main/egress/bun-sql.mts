// Egress through Bun.SQL.
import { readValues } from './values.mts'
import { bun } from './bun-global.mts'

export async function activate() {
  new (bun().SQL)(`postgres://u:p@127.0.0.1:${readValues().rawPort}/db`)
}
