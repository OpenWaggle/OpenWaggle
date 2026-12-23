# Licensing

The split license, the CLA, the trademark notice, and the `main` merge gate (ADR 0067, November
2026): what is MIT, what is GPL-3.0, how a pull request merges, and which actions need the Project
Owner.
Load before changing `package.json` license fields, publishing packages, accepting code PRs,
adding a new package, answering licensing questions from users or companies, or editing `main`'s
ruleset and `.github/CODEOWNERS`.

## The split (ADR 0067)

- `packages/` — the four `@openwaggle/*` npm packages (`extension-sdk`, `extension-react`,
  `waggle-core`, `pi-waggle`) are **MIT**, each with its own `LICENSE` file. Those files predate
  ADR 0067 but were attributed to `Copyright (c) 2026 OpenWaggle`, a project name that is not a
  legal person; ADR 0067 re-attributed them to the Project Owner, Diego Garcia Brisa. Do not add
  copyleft to these: the extension ecosystem builds on them (ADR 0066) and
  third-party extensions keep any license they choose because the GPL app's copyleft stops at
  the MIT boundary.
- `@openwaggle/web-access` (ADR 0077) is not in this repository. It is the fork
  `OpenWaggle/web-access`, MIT as a whole: upstream's `LICENSE`, with OpenWaggle's changes on the
  `openwaggle` branch published under it. The app bundles it, and `THIRD_PARTY_NOTICES.md`
  reproduces its notice. CLA Assistant on that repository is a maintainer setting that the change
  adding the fork (#580) did not touch.
- Everything else in the repository — the app, tooling, website — is **GPL-3.0-only** (root
  `LICENSE`, root `package.json` `license` field). The GPL text is verbatim FSF canonical; do not
  edit it.
- The decision order was rights over adoption: a proprietary fork of the app needs a commercial
  exception only the Project Owner (Diego Garcia Brisa and that person's successors and assigns)
  can grant. MPL-2.0 was rejected as too weak a moat; source-available (FSL/BSL) was rejected
  because it is not OSI, which would have closed the free SignPath Foundation signing path. That
  path did not pay off: the Foundation declined the application in November 2026, so the split
  license now rests on the rights argument alone (ADR 0069).

## The CLA

[CLA.md](../../CLA.md) at the root. Contributors keep copyright and grant the Project Owner a
perpetual, irrevocable license including relicensing and commercial terms; submitting a
Contribution means accepting it, no signature beyond that act. Code PRs are open
(ADR 0067); [CLA Assistant](https://cla-assistant.io/) enforces the CLA with a merge-blocking
status check — one "I agree" through its PR comment (GitHub sign-in) covers a contributor
forever. The App connection is a maintainer action in GitHub settings, not a repo file: point it
at `CLA.md`. The PR-template-checkbox approach was rejected as the DCO idiom, not the CLA
idiom (research: VS Code, Angular, Zulip all use one-time signature + status-check bot).
Every pre-CLA external commit is Diego's except `7ee5fc373` (a `.fallowrc.jsonc` trim),
recorded as de minimis in the ADR.

## The main merge gate

One `main` ruleset, `OpenWaggle main protections`: deletion, non-fast-forward, a required pull
request, and ten required status checks — Commit Policy, Typecheck & Lint, Unit Tests, Integration
& Component Tests, Integration Tests (2/2), Node Integration Tests (1/2) and (2/2), MCP
Conformance, Package Release Gate, and `license/cla`
(CLA Assistant's commit status; it reports through the status API, not check runs). It carries one
pre-existing bypass: `RepositoryRole` id `5`, the repository-admin role. That is what keeps an
emergency default-branch change or a force push possible, since the ruleset otherwise blocks both;
its cost is that the sole admin can also bypass a required check. Everyone else — including a future
Maintain — faces every check.

**No ruleset requires an approving review, on purpose.** A second ruleset once required one
approval plus a code-owner review, and it locked the Project Owner out of their own pull requests:
GitHub never counts an author's own approval, so with a single write-capable account the
requirement is unsatisfiable, and the ruleset's bypass actor did not clear it. Only the Project
Owner holds write access, which is what already enforces the intent — an outside contributor
cannot merge at all, so every pull request lands through the Project Owner's review or not at all.
Re-add a review rule when a **second** person holds write access: then a maintainer can approve the
Project Owner's pull requests and the requirement becomes both meaningful and satisfiable.

`.github/CODEOWNERS` (`* @DiegoGBrisa`) stays: with no review rule attached it still routes a review
request to them on a pull request from anyone else. Granting someone the **Maintain** role is what
would add the merge button for them, under every rule above. Changing a ruleset is a GitHub settings
action, but the protections ruleset's required checks and its pull request parameters are also
defined in the repository (`REQUIRED_CHECK_CONTEXTS` in `scripts/package-release-bootstrap-model.ts`,
`pullRequestParametersSchema` in `scripts/package-release-bootstrap-policy.ts`), so
change them together or the bootstrap reports the deployed ruleset as a conflict. Note that
`pullRequestParametersSchema` pins `require_code_owner_review` to `false` and
`required_approving_review_count` to `0`, so re-adding a review rule means updating that schema too. These rules are enforced only while the
ruleset is `active` and the CLA App is installed.

**Because `license/cla` is now required, the bot must be allowlisted.** GitHub's release
machinery authors its pull requests as `github-actions[bot]`, which cannot click "I agree", so
CLA Assistant holds `license/cla` at `pending` on every Release Please pull request and blocks it.
The allowlist lives in the CLA Assistant dashboard (import `github-actions[bot]` alongside
`dependabot[bot]`); making the check required without that entry blocks every release PR, exactly
as #475 and #476 were blocked.

## The trademark

[TRADEMARKS.md](../../TRADEMARKS.md) at the root: the names "OpenWaggle"/"Waggle", the
`build/branding/` logos, the per-channel icons, and the visual identity are the Project Owner's
trademarks, unlicensed by MIT or GPL-3.0. Forks must rename; "based on OpenWaggle" is fine.
Neither license conveys trademark rights (MPL-2.0 excludes them explicitly; GPL-3.0 does not
grant them), but the notice removes the assumption.

## Watch for

- New packages under `packages/` default to MIT with their own `LICENSE` file; keep the
  `package/LICENSE` artifact-contract entry satisfied.
- `package.json` `license` fields: `MIT` for the four packages, `GPL-3.0-only` for the root.
- Do not add per-file license headers; the repo deliberately uses LICENSE files + package
  fields only (recorded in ADR 0067).

## Bundled dependencies need a GPL-compatible license (December 2026)

The app is GPL-3.0-only, so code bundled into it (the renderer chunks included) must carry a
license the GPL can absorb. No check catches this: read the `license` field of every package a new
dependency pulls in. The chat's Mermaid diagrams (PR #722) use `beautiful-mermaid` (MIT), whose
`elkjs@^0.11.0` range resolves `0.11.1`, EPL-2.0 with no Secondary License designation, which the
GPL cannot absorb. From `0.12.0` elkjs is `EPL-2.0 OR GPL-3.0-or-later`, so a root `overrides`
entry pins `elkjs@0.12.2` under `beautiful-mermaid` (`DEPENDENCIES.md`). Do not drop it while
`beautiful-mermaid` still asks for `^0.11`.

