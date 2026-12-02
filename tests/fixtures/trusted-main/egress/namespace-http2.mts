// Egress through a namespace import of http2.connect.
import * as http2 from 'node:http2'
import { rawPort } from './values.mts'

export async function activate() {
  http2.connect(`https://127.0.0.1:${rawPort()}`)
}
