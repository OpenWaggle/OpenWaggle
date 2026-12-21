/**
 * npm provenance: the repository an npm package version was built from, read from npm's
 * attestations API (`/-/npm/v1/attestations/<name>@<version>`). The registry checks the
 * Sigstore bundle when the version is published, and refuses provenance whose source repository
 * differs from the package's `repository`, so the job reads the SLSA statement without verifying
 * the signature again. It only accepts a statement whose subject is this exact tarball: its name,
 * version and sha512 digest.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'
import { type ListJobOptions, readJson } from './job'
import { repositoryAddress } from './repository'

const NPM_REGISTRY = 'https://registry.npmjs.org'
const SLSA_PROVENANCE_TYPES: ReadonlySet<string> = new Set([
  'https://slsa.dev/provenance/v1',
  'https://slsa.dev/provenance/v0.2',
])
const MAX_ATTESTATIONS_BYTES = 1024 * 1024
const SHA512_INTEGRITY = /^sha512-(?<digest>[A-Za-z0-9+/=]+)$/u

const isAttestations = isMatching({
  attestations: P.array({
    predicateType: P.string,
    bundle: { dsseEnvelope: { payload: P.string } },
  }),
})
const isStatement = isMatching({
  subject: P.array({ name: P.string, digest: { sha512: P.string } }),
  predicateType: P.string,
})
const isV1Workflow = isMatching({
  predicate: { buildDefinition: { externalParameters: { workflow: { repository: P.string } } } },
})
const isV1Dependency = isMatching({
  predicate: { buildDefinition: { resolvedDependencies: P.nonEmptyArray({ uri: P.string }) } },
})
const isV02ConfigSource = isMatching({
  predicate: { invocation: { configSource: { uri: P.string } } },
})

/** The version a provenance statement must be about. */
export interface ProvenanceSubject {
  readonly name: string
  readonly version: string
  /** The version's `dist.integrity`, `sha512-<base64>`. */
  readonly integrity: string | undefined
}

function encodedName(name: string) {
  return name.replace('/', '%2f')
}

/** The source repository a statement names, by the SLSA version's own field. */
function sourceRepository(statement: unknown) {
  if (isV1Workflow(statement)) {
    return statement.predicate.buildDefinition.externalParameters.workflow.repository
  }
  if (isV1Dependency(statement)) {
    return statement.predicate.buildDefinition.resolvedDependencies[0].uri
  }
  if (isV02ConfigSource(statement)) return statement.predicate.invocation.configSource.uri
  return undefined
}

function decodedStatement(payload: string) {
  try {
    const statement: unknown = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
    return statement
  } catch {
    return undefined
  }
}

function isAboutSubject(statement: unknown, subject: ProvenanceSubject, digest: string) {
  if (!isStatement(statement) || !SLSA_PROVENANCE_TYPES.has(statement.predicateType)) return false
  const wanted = `pkg:npm/${subject.name}@${subject.version}`
  return statement.subject.some(
    (each) => decodeURIComponent(each.name) === wanted && each.digest.sha512 === digest,
  )
}

/**
 * The repository root the version's SLSA provenance names, or `undefined` when the version has
 * none, or none about this tarball.
 */
export async function provenanceRepository(options: ListJobOptions, subject: ProvenanceSubject) {
  const integrity = SHA512_INTEGRITY.exec(subject.integrity ?? '')?.groups?.digest
  if (integrity === undefined) return undefined
  const digest = Buffer.from(integrity, 'base64').toString('hex')
  const url = `${NPM_REGISTRY}/-/npm/v1/attestations/${encodedName(subject.name)}@${subject.version}`
  const read = await readJson(options, url, { Accept: 'application/json' }, MAX_ATTESTATIONS_BYTES)
  if (!read.found || !isAttestations(read.body)) return undefined
  for (const attestation of read.body.attestations) {
    if (!SLSA_PROVENANCE_TYPES.has(attestation.predicateType)) continue
    const statement = decodedStatement(attestation.bundle.dsseEnvelope.payload)
    if (!isAboutSubject(statement, subject, digest)) continue
    const source = sourceRepository(statement)
    const address = source === undefined ? undefined : repositoryAddress(source)
    if (address !== undefined) return address.root
  }
  return undefined
}
