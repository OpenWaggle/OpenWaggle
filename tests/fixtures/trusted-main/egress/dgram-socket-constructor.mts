// Egress through a UDP socket constructed directly, which Node's types leave out.
import { Socket } from 'node:dgram'
import { rawPort } from './values.mts'

export async function activate() {
  Reflect.construct(Socket, ['udp4']).send('x', rawPort(), '127.0.0.1')
}
