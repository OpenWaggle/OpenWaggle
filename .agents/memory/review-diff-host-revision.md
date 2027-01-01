# Review diff Host revision

The unified review diff's Host channels and the Local Session revision they joined (PR #820). Load
when adding a Host UI channel to an existing revision, or touching `git:all-diff` or
`git:working-tree:mutate`.

- `v1.0.0-beta.61` shipped revision 43 (repository clone) without the review diff channels, so `git:all-diff` (read-only, admitted while draining) and `git:working-tree:mutate` live in `host-ui-revision-44.ts` (`LOCAL_SESSION_GIT_REVIEW_REVISION`, capability `host-ui:git-review-v1`). Putting them in 43 would have let a new app negotiate 43 with a beta.61 Host that has neither channel, and every All diff and Stage/Unstage/Revert call would fail there. Before editing a `host-ui-revision-NN.ts`, check with `gh release view` whether a release already shipped revision NN.
- Bumping the current revision changes the expected revision in about 35 `local-session-*-revision` unit tests, `local-session-negotiation.unit.test.ts` and `local-session-machine-host-update.integration.test.ts` (which also gains a row for the last shipped Host).
