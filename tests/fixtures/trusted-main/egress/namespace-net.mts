// Egress through a namespace import of node:net.
import * as net from 'node:net'
import { raw } from './values.mts'

export async function activate() {
  net.connect(raw())
}
