// Egress through a node:net Socket constructed directly.
import { Socket } from 'node:net'
import { raw } from './values.mts'

export async function activate() {
  new Socket().connect(raw())
}
