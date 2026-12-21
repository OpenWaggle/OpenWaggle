import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const WORKFLOW = fs.readFileSync(path.join(process.cwd(), '.github/workflows/release.yml'), 'utf8')
const CI_WORKFLOW = fs.readFileSync(path.join(process.cwd(), '.github/workflows/ci.yml'), 'utf8')

describe('desktop app release publication', () => {
  it('publishes update blockmaps for differential downloads and never the builder debug dump', () => {
    const uploads = WORKFLOW.match(
      /name: (?:macos|windows)-artifacts\n\s+path: \|(?:\n\s+dist\/\S+)+/gu,
    )
    expect(uploads?.map((upload) => upload.includes('dist/*.blockmap'))).toEqual([true, true])
    expect(WORKFLOW).toContain(
      "-o -name '*.blockmap' -o \\( -name '*.yml' ! -name 'builder-debug.yml' \\)",
    )
  })

  it('lets only Stable app releases become the GitHub Latest release', () => {
    expect(WORKFLOW).toContain(
      "make_latest: ${{ contains(needs.version.outputs.new_version, '-') && 'false' || 'true' }}",
    )
    expect(WORKFLOW).toContain(
      "RELEASE_LATEST: ${{ contains(needs.version.outputs.new_version, '-') && 'false' || 'true' }}",
    )
  })

  it('uploads to a draft, verifies it, and only then publishes', () => {
    const steps = [
      '- name: Find an already published release',
      '- name: Upload GitHub Release as a draft',
      '- name: Verify draft release assets',
      '- name: Publish GitHub Release',
      '- name: Verify published release assets',
    ].map((step) => WORKFLOW.indexOf(step))
    expect(steps.every((index) => index > 0)).toBe(true)
    expect([...steps].sort((left, right) => left - right)).toEqual(steps)
    const upload = WORKFLOW.slice(steps[1], steps[2])
    expect(upload).toContain('draft: true')
    expect(WORKFLOW).not.toContain('draft: false')
    expect(WORKFLOW.slice(steps[2], steps[3])).toContain('scripts/verify-release-assets.ts')
    expect(WORKFLOW.slice(steps[3], steps[4])).toContain(
      'gh release edit "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --draft=false',
    )
    expect(WORKFLOW.slice(steps[3], steps[4])).toContain('--latest="$RELEASE_LATEST"')
    expect(WORKFLOW.slice(steps[4])).toContain('--dir release --published')
    // A rerun after publication only verifies; it never re-uploads over a published release.
    for (const step of [
      upload,
      WORKFLOW.slice(steps[2], steps[3]),
      WORKFLOW.slice(steps[3], steps[4]),
    ]) {
      expect(step).toContain("if: steps.existing-release.outputs.published != 'true'")
    }
  })

  it('announces on Discord in its own read-only job, only after the release is published', () => {
    const announce = WORKFLOW.slice(WORKFLOW.indexOf('\n  announce:\n'))
    expect(announce).toContain('needs: [version, release]')
    expect(announce).toContain('environment: discord')
    expect(announce).toMatch(/permissions:\n\s+contents: read\n\s+steps:/u)
    expect(announce).not.toContain('write')
    // The announcement carries the published GitHub Release, never a draft or local notes.
    expect(announce).toContain('--json tagName,body,url,isDraft,publishedAt')
    expect(announce).toContain('scripts/discord-release-announcement.ts \\\n            --kind app')
    const release = WORKFLOW.slice(
      WORKFLOW.indexOf('\n  release:\n'),
      WORKFLOW.indexOf('\n  announce:\n'),
    )
    expect(release).not.toContain('DISCORD_')
  })

  it('guards every Stable version before a release PR exists and again before tagging', () => {
    expect(WORKFLOW).toMatch(
      /app-release-notes\.ts check --version "\$VERSION"[\s\S]*?exit 1\n\s+fi\n\s+verify_promotion HEAD\n\s+fi\n/u,
    )
    expect(WORKFLOW).toMatch(
      /if ! verify_release_tree "\$parent_sha" "\$commit_sha"; then\n[\s\S]*?exit 1\n\s+fi\n\s+if \[\[ "\$VERSION" != \*-\* \]\]; then\n\s+verify_promotion "\$commit_sha"\n\s+fi\n\s+\}/u,
    )
    // Both calls happen before any branch, PR, or tag exists.
    const firstGuard = WORKFLOW.indexOf('verify_promotion HEAD')
    expect(firstGuard).toBeGreaterThan(0)
    expect(firstGuard).toBeLessThan(WORKFLOW.indexOf('RELEASE_BRANCH="app-release-v${VERSION}"'))
  })

  it('compares Stable with the last published RC from the GitHub release list', () => {
    const guard = WORKFLOW.slice(
      WORKFLOW.indexOf('verify_promotion() {'),
      WORKFLOW.indexOf('verify_promotion HEAD'),
    )
    expect(guard).toContain('gh api --paginate "repos/${GITHUB_REPOSITORY}/releases?per_page=100"')
    expect(guard).toContain('--jq \'.[] | {tag_name, draft}\' > "$releases_path"')
    expect(guard).toMatch(
      /scripts\/app-release-state\.ts verify-promotion \\\n\s+--target "\$VERSION" \\\n\s+--candidate "\$candidate_ref" \\\n\s+--releases "\$releases_path"\n/u,
    )
    // No `|| true`: an unreadable release list fails the step.
    expect(guard).not.toContain('|| true')
  })

  it("lets an ordinary merge wait for a major's notes but fails a dispatch or release commit", () => {
    expect(WORKFLOW).toContain(
      'if [ -z "$RELEASE_TARGET_VERSION" ] && [ "$RELEASE_SUBJECT_VERSION" != "$VERSION" ]; then',
    )
    expect(WORKFLOW).toContain(
      'waits for its CHANGELOG.md notes (see the error above); no release PR was prepared.',
    )
  })

  it('publishes every release with the CHANGELOG entry its release PR wrote', () => {
    const notes = WORKFLOW.slice(
      WORKFLOW.indexOf('- name: Prepare release notes'),
      WORKFLOW.indexOf('- name: Collect release assets'),
    )
    expect(notes).toContain('scripts/app-release-notes.ts write')
    expect(notes).not.toContain('if:')
    expect(WORKFLOW).not.toContain('generate_release_notes')
    expect(WORKFLOW).toContain("body_path: ${{ format('{0}/release-notes.md', runner.temp) }}")
  })

  it('verifies that both DMGs are signed, notarized and stapled, not only the apps', () => {
    const verify = WORKFLOW.slice(
      WORKFLOW.indexOf('name: Verify macOS signing and notarization'),
      WORKFLOW.indexOf('name: Prepare macOS update channels'),
    )
    expect(verify).toContain('dmgs=(dist/*.dmg)')
    expect(verify).toContain('[ "${#dmgs[@]}" -eq 2 ]')
    expect(verify).toContain('codesign --verify --strict --verbose=2 "$dmg"')
    expect(verify).toContain('xcrun stapler validate "$dmg"')
    expect(verify).toContain(
      'spctl --assess --type open --context context:primary-signature --verbose "$dmg"',
    )
  })

  it('refuses an unsigned release candidate or Stable before its tag is pushed', () => {
    const versionJob = WORKFLOW.slice(
      WORKFLOW.indexOf('  version:'),
      WORKFLOW.indexOf('  build-macos:'),
    )
    const precheck = versionJob.indexOf('if [[ "$VERSION" == *-rc.* || "$VERSION" != *-* ]]; then')
    expect(precheck).toBeGreaterThan(0)
    expect(precheck).toBeLessThan(versionJob.indexOf('RELEASE_BRANCH="app-release-v${VERSION}"'))
    expect(precheck).toBeLessThan(versionJob.indexOf('git push origin "refs/tags/${TAG}"'))
    expect(versionJob).toContain(
      "MACOS_SIGNING_CONFIGURED: ${{ secrets.MACOS_CERTIFICATE_P12_BASE64 != '' && secrets.MACOS_CERTIFICATE_PASSWORD != '' }}",
    )
    expect(versionJob).toContain(
      "MACOS_NOTARIZATION_CONFIGURED: ${{ secrets.APPLE_ID != '' && secrets.APPLE_APP_SPECIFIC_PASSWORD != '' && secrets.APPLE_TEAM_ID != '' }}",
    )
    expect(versionJob.slice(precheck)).toMatch(
      /^[^\n]+\n\s+if \[ "\$MACOS_SIGNING_CONFIGURED" != "true" \] \|\| \[ "\$MACOS_NOTARIZATION_CONFIGURED" != "true" \]; then\n[^\n]+\n\s+exit 1/u,
    )
  })

  it('checks macOS signing again before building release candidate or Stable artifacts', () => {
    const guard = WORKFLOW.indexOf('name: Require macOS signing for release candidates and Stable')
    const build = WORKFLOW.indexOf('name: Build macOS artifacts (arm64 + x64)')
    expect(guard).toBeGreaterThan(WORKFLOW.indexOf('  build-macos:'))
    expect(guard).toBeLessThan(build)
    expect(WORKFLOW).toMatch(
      /rc\|stable\)\n\s+if \[ "\$MACOS_SIGNING_CONFIGURED" != "true" \] \|\| \[ "\$MACOS_NOTARIZATION_CONFIGURED" != "true" \]; then/u,
    )
  })

  it('builds, smokes, attests, and publishes standalone Linux Host tarballs and Sigstore bundles', () => {
    const buildHost = WORKFLOW.slice(
      WORKFLOW.indexOf('\n  build-host-linux:\n'),
      WORKFLOW.indexOf('\n  attest-host:\n'),
    )
    expect(buildHost).toContain(
      'bun scripts/build-standalone-host.ts --arch ${{ matrix.arch }} --out dist',
    )
    expect(buildHost).toContain('bun scripts/check-native-platform-floor.ts')
    expect(buildHost).toContain(
      'bun scripts/standalone-tarball-smoke.ts dist/openwaggle-host-*.tar.gz --expect-channel "$OPENWAGGLE_RELEASE_CHANNEL"',
    )
    expect(buildHost).toContain('name: host-linux-${{ matrix.arch }}-artifacts')

    const attestHost = WORKFLOW.slice(
      WORKFLOW.indexOf('\n  attest-host:\n'),
      WORKFLOW.indexOf('\n  verify-installers:\n'),
    )
    expect(attestHost).toContain('needs: [version, build-host-linux]')
    expect(attestHost).not.toContain('environment:')
    expect(attestHost).toContain('id-token: write')
    expect(attestHost).toContain('attestations: write')
    const ciAttestAction = CI_WORKFLOW.match(
      /actions\/attest-build-provenance@[0-9a-f]{40} # v\d+/u,
    )?.[0]
    expect(ciAttestAction).toBeDefined()
    expect(attestHost).toContain(ciAttestAction ?? '')
    expect(attestHost).toContain('name: host-attestations-artifacts')
    expect(attestHost).toContain('linux-x64.tar.gz.sigstore.json')
    expect(attestHost).toContain('linux-arm64.tar.gz.sigstore.json')

    const verifyInstallers = WORKFLOW.slice(
      WORKFLOW.indexOf('\n  verify-installers:\n'),
      WORKFLOW.indexOf('\n  release:\n'),
    )
    expect(verifyInstallers).toContain('name: host-linux-x64-artifacts')
    expect(verifyInstallers).toContain(
      'scripts/standalone-tarball-smoke.ts "$HOST_TARBALL_PATH" --expect-channel "$channel"',
    )
    // Every smoke of the Host tarball names the channel it expects; none skips the check.
    const smokes = WORKFLOW.match(/standalone-tarball-smoke\.ts [^\n]*/gu) ?? []
    expect(smokes.length).toBeGreaterThan(1)
    for (const smoke of smokes) expect(smoke).toContain('--expect-channel')

    const releaseJob = WORKFLOW.slice(
      WORKFLOW.indexOf('\n  release:\n'),
      WORKFLOW.indexOf('\n  announce:\n'),
    )
    expect(releaseJob).toContain('needs: [version, verify-installers, attest-host]')
    expect(releaseJob).toContain(
      "-o -name 'openwaggle-host-*-linux-*.tar.gz' -o -name 'openwaggle-host-*-linux-*.tar.gz.sigstore.json'",
    )
  })
})
