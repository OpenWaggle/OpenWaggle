// Egress through a named import of dgram.createSocket.
import { createSocket } from 'node:dgram'

export function activate() {
  // Bun cannot intercept constructing a UDP socket object; it opens no OS socket until it binds,
  // which send does first.
  createSocket('udp4').send('probe', 9, '127.0.0.1')
}
