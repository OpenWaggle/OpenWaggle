// Egress through a named import of http2.connect.
import { connect } from 'node:http2'

export function activate() {
  connect('https://api.github.com')
}
