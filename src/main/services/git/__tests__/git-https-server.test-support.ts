import { execFileSync, spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import {
  LOCAL_HTTPS_CERT,
  LOCAL_HTTPS_KEY,
} from '../../../extensions/__tests__/trusted-main-test-certificate'

/*
 * A Git host over HTTPS on 127.0.0.1, for a fetch or a push that presents a token: real
 * `git http-backend` under a Node server that asks for a sign-in on every request, as TanStack
 * Source and GitHub ask for one on a push's ref advertisement. It records the password each
 * request presented. Git trusts its certificate through `GIT_SSL_CAINFO` (`caFile`).
 */

const BACKEND = path.join(
  execFileSync('git', ['--exec-path']).toString().trim(),
  'git-http-backend',
)

/** The CGI reply `git http-backend` printed: a header block, a blank line, then the body. */
function cgiReply(output: Buffer) {
  const end = output.indexOf('\r\n\r\n')
  const headers: Record<string, string> = {}
  let status = 200
  for (const line of output.subarray(0, end).toString().split('\r\n')) {
    const colon = line.indexOf(':')
    const name = line.slice(0, colon)
    const value = line.slice(colon + 1).trim()
    if (name.toLowerCase() === 'status') status = Number.parseInt(value, 10)
    else headers[name] = value
  }
  return { status, headers, body: output.subarray(end + 4) }
}

function passwordOf(authorization: string | undefined) {
  if (authorization?.startsWith('Basic ') !== true) return null
  const pair = Buffer.from(authorization.slice('Basic '.length), 'base64').toString()
  return pair.slice(pair.indexOf(':') + 1)
}

function portOf(address: string | AddressInfo | null) {
  if (address === null || typeof address === 'string') throw new Error('Expected a TCP address.')
  return address
}

/** Serves the bare repositories under `root` until `close`. */
export async function listenGitHttpsServer(root: string) {
  const passwords: string[] = []
  const server = createServer(
    { key: LOCAL_HTTPS_KEY, cert: LOCAL_HTTPS_CERT },
    (request, response) => {
      const password = passwordOf(request.headers.authorization)
      if (password === null) {
        response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="test"' })
        response.end()
        return
      }
      passwords.push(password)
      const url = new URL(request.url ?? '/', 'https://127.0.0.1')
      const child = spawn(BACKEND, [], {
        env: {
          GIT_PROJECT_ROOT: root,
          GIT_HTTP_EXPORT_ALL: '1',
          PATH_INFO: url.pathname,
          QUERY_STRING: url.search.slice(1),
          REQUEST_METHOD: request.method ?? 'GET',
          CONTENT_TYPE: request.headers['content-type'] ?? '',
          REMOTE_USER: 'person',
          REMOTE_ADDR: '127.0.0.1',
        },
      })
      request.pipe(child.stdin)
      const output: Buffer[] = []
      child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
      child.on('close', () => {
        const reply = cgiReply(Buffer.concat(output))
        response.writeHead(reply.status, reply.headers)
        response.end(reply.body)
      })
    },
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = portOf(server.address())
  const caFile = path.join(root, 'ca.pem')
  await writeFile(caFile, LOCAL_HTTPS_CERT)
  return {
    host: `127.0.0.1:${String(port)}`,
    url: (repository: string) => `https://127.0.0.1:${String(port)}/${repository}`,
    caFile,
    passwords,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
