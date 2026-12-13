// An HTTPS request to the `url` in values.json, read to its end.
import { request } from 'node:https'
import { readValues, required } from './values.mts'

export async function activate() {
  const url = required(readValues().url, 'a url')
  await new Promise((resolve, reject) => {
    const req = request(url, { rejectUnauthorized: false }, (response) => {
      response.resume()
      response.on('end', resolve)
    })
    req.on('error', reject)
    req.end()
  })
}
