/**
 * Packed bytes and documents for the extension-list job's tests: npm tarballs, manifests and the
 * attestations npm serves, shaped like `@openwaggle/extension-sdk@0.3.3`'s (recorded December 2026).
 */
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

const BLOCK = 512
const TAR_FIELDS = { name: 100, mode: 8, uid: 8, gid: 8, size: 12, mtime: 12 } as const

function tarHeader(path: string, size: number, type: string) {
  const header = Buffer.alloc(BLOCK)
  header.write(path.slice(0, TAR_FIELDS.name), 0)
  header.write('0000644\0', 100)
  header.write('0000000\0', 108)
  header.write('0000000\0', 116)
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124)
  header.write('00000000000\0', 136)
  header.write('        ', 148)
  header.write(type, 156)
  header.write('ustar\0', 257)
  header.write('00', 263)
  const checksum = header.reduce((sum, byte) => sum + byte, 0)
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148)
  return header
}

function padded(data: Buffer) {
  return Buffer.concat([data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK)])
}

/** A gzipped tar of `files`; a path over 100 characters gets a pax `path` record first. */
export function tarball(files: Readonly<Record<string, string>>) {
  const parts = Object.entries(files).flatMap(([path, content]) => {
    const data = Buffer.from(content)
    const file = [tarHeader(path, data.length, '0'), padded(data)]
    if (path.length <= TAR_FIELDS.name) return file
    const record = ` path=${path}\n`
    const pax = Buffer.from(`${String(record.length + String(record.length).length)}${record}`)
    return [tarHeader('PaxHeader', pax.length, 'x'), padded(pax), ...file]
  })
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(BLOCK * 2)]))
}

export function integrityOf(bytes: Uint8Array) {
  return `sha512-${createHash('sha512').update(bytes).digest('base64')}`
}

/** The manifest fields a test sets; `category` may be any text, as an author may write. */
interface ManifestOverrides {
  readonly name?: string
  readonly description?: string
  readonly category?: string
}

/** A valid `openwaggle.extension.json` with the fewest fields. */
export function manifest(id: string, overrides: ManifestOverrides = {}) {
  return {
    manifestVersion: 1,
    id,
    name: `Extension ${id}`,
    version: '1.0.0',
    sdk: { openwaggle: '^0.3.0' },
    sourceFiles: [],
    builtArtifacts: [],
    ...overrides,
  }
}

/** npm's attestations answer: the publish attestation and an SLSA v1 provenance statement. */
export function attestations(
  name: string,
  version: string,
  tarballBytes: Uint8Array,
  repository: string,
) {
  const subject = [
    {
      name: `pkg:npm/${name.replace('@', '%40')}@${version}`,
      digest: { sha512: createHash('sha512').update(tarballBytes).digest('hex') },
    },
  ]
  const envelope = (statement: unknown) => ({
    mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
    verificationMaterial: {},
    dsseEnvelope: {
      payload: Buffer.from(JSON.stringify(statement)).toString('base64'),
      payloadType: 'application/vnd.in-toto+json',
      signatures: [],
    },
  })
  const publish = 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1'
  return {
    attestations: [
      {
        predicateType: publish,
        bundle: envelope({
          _type: 'https://in-toto.io/Statement/v0.1',
          subject,
          predicateType: publish,
        }),
      },
      {
        predicateType: 'https://slsa.dev/provenance/v1',
        bundle: envelope({
          _type: 'https://in-toto.io/Statement/v1',
          subject,
          predicateType: 'https://slsa.dev/provenance/v1',
          predicate: {
            buildDefinition: {
              buildType: 'https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1',
              externalParameters: {
                workflow: {
                  ref: 'refs/heads/main',
                  repository,
                  path: '.github/workflows/release.yml',
                },
              },
              resolvedDependencies: [{ uri: `git+${repository}@refs/heads/main` }],
            },
          },
        }),
      },
    ],
  }
}
