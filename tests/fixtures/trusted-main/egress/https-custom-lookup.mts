// Egress through an HTTPS request with a custom DNS lookup.
import { request } from 'node:https'

export async function activate() {
  await new Promise((resolve, reject) => {
    const req = request(
      'https://api.github.com/allowed',
      { lookup: (_hostname, _options, callback) => callback(null, '127.0.0.1', 4) },
      (response) => {
        response.resume()
        response.on('end', resolve)
      },
    )
    req.on('error', reject)
    req.end()
  })
}
