const MILLISECONDS_PER_SECOND = 1000

/**
 * Who a commit OpenWaggle keeps for itself names, and when: a snapshot under refs/openwaggle that
 * reaches no branch. A person with no Git identity (user.useConfigOnly, an empty GIT_AUTHOR_NAME)
 * cannot write a commit as themselves, and a snapshot is not theirs to sign. The dates are written
 * here too, in the one form Git cannot misread, so a date in the environment has no say. They are
 * the time of the capture and no constant: a commit dated long before its parent is the clock
 * skew Git's history walks are not built for.
 */
export function openWaggleCommitIdentity(mailbox: string, now = Date.now()) {
  const email = `${mailbox}@openwaggle.invalid`
  const date = `@${Math.floor(now / MILLISECONDS_PER_SECOND)} +0000`
  return {
    GIT_AUTHOR_NAME: 'OpenWaggle',
    GIT_AUTHOR_EMAIL: email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: 'OpenWaggle',
    GIT_COMMITTER_EMAIL: email,
    GIT_COMMITTER_DATE: date,
  }
}
