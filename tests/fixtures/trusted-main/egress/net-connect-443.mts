// Raw socket egress through a named import of net.connect, to port 443.
import { connect } from 'node:net'

export function activate() {
  connect({ host: '127.0.0.1', port: 443 })
}
