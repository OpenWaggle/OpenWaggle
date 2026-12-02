// A socket that the response callback of an allowed HTTPS request to the `url` in values.json
// opens.
import { request } from 'node:https'
import { connect } from 'node:net'
import { raw, readValues, required } from './values.mts'

export async function activate() {
  const url = required(readValues().url, 'a url')
  await new Promise((resolve, reject) => {
    const req = request(url, { rejectUnauthorized: false }, (response) => {
      response.resume()
      try {
        connect(raw()).on('error', reject).on('connect', resolve)
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
    req.end()
  })
}
