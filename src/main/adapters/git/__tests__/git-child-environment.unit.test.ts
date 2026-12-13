import { afterEach, describe, expect, it, vi } from 'vitest'
import { gitChildEnvironment, INHERITED_GIT_COMMAND_VARIABLES } from '../git-child-environment'

describe('the environment of a child Git command', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  // Read from `git rev-parse --local-env-vars` and from the environment Git 2.53 gives its
  // commit, checkout, rebase, reference-transaction and receive hooks.
  it.each([
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_IMPLICIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_QUARANTINE_PATH',
    'GIT_GRAFT_FILE',
    'GIT_SHALLOW_FILE',
    'GIT_REPLACE_REF_BASE',
    'GIT_NO_REPLACE_OBJECTS',
    'GIT_NAMESPACE',
    'GIT_ATTR_SOURCE',
    'GIT_CONFIG_PARAMETERS',
    'GIT_PREFIX',
    'GIT_INTERNAL_SUPER_PREFIX',
    'GIT_REFLOG_ACTION',
    'GIT_PUSH_OPTION_COUNT',
    'GIT_AUTHOR_DATE',
    'GIT_COMMITTER_DATE',
    // Set by a person, and they change how this app's own paths are read.
    'GIT_LITERAL_PATHSPECS',
    'GIT_GLOB_PATHSPECS',
    'GIT_NOGLOB_PATHSPECS',
    'GIT_ICASE_PATHSPECS',
  ])('leaves out an inherited %s', (variable) => {
    vi.stubEnv(variable, 'inherited')

    const environment = gitChildEnvironment()

    expect(environment).toBeDefined()
    expect(environment).not.toHaveProperty(variable)
  })

  it('leaves out every variable of its list and nothing else of Git', () => {
    for (const variable of INHERITED_GIT_COMMAND_VARIABLES) vi.stubEnv(variable, 'inherited')
    const kept = {
      GIT_AUTHOR_NAME: 'A Person',
      GIT_COMMITTER_EMAIL: 'person@example.invalid',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'safe.directory',
      GIT_CONFIG_VALUE_0: '*',
      GIT_EXEC_PATH: '/opt/git/libexec',
      GIT_SSH_COMMAND: 'ssh -i key',
      GIT_EDITOR: 'true',
    }
    for (const [variable, value] of Object.entries(kept)) vi.stubEnv(variable, value)

    const environment = gitChildEnvironment()

    expect(environment).toMatchObject(kept)
    expect(
      Object.keys(environment ?? {}).filter((name) =>
        INHERITED_GIT_COMMAND_VARIABLES.some((dropped) => dropped === name),
      ),
    ).toEqual([])
  })

  it('gives a command the variables it asks for, an inherited one of the list too', () => {
    vi.stubEnv('GIT_INDEX_FILE', '/inherited/index')

    const environment = gitChildEnvironment({ GIT_INDEX_FILE: '/its/own/index' })

    expect(environment).toMatchObject({ GIT_INDEX_FILE: '/its/own/index' })
  })

  /*
   * A poll's `git status` read the index, took index.lock and wrote the index back: a person's
   * `git add` meanwhile failed on index.lock, or was undone by the stale copy written after it.
   */
  it('runs every child without optional locks, whatever the parent environment says', () => {
    for (const variable of INHERITED_GIT_COMMAND_VARIABLES) vi.stubEnv(variable, undefined)
    vi.stubEnv('GIT_OPTIONAL_LOCKS', undefined)

    expect(gitChildEnvironment()).toMatchObject({ GIT_OPTIONAL_LOCKS: '0' })

    vi.stubEnv('GIT_OPTIONAL_LOCKS', '1')

    expect(gitChildEnvironment()).toMatchObject({ GIT_OPTIONAL_LOCKS: '0' })
    expect(gitChildEnvironment({ GIT_INDEX_FILE: '/its/own/index' })).toMatchObject({
      GIT_OPTIONAL_LOCKS: '0',
      GIT_INDEX_FILE: '/its/own/index',
    })
  })

  // Git reads a variable that is set to nothing as set: GIT_DIR= names a repository with no name.
  it.each(INHERITED_GIT_COMMAND_VARIABLES)(
    'leaves out %s when it is set to nothing',
    (variable) => {
      for (const other of INHERITED_GIT_COMMAND_VARIABLES) vi.stubEnv(other, undefined)
      vi.stubEnv(variable, '')

      const environment = gitChildEnvironment()

      expect(environment).toBeDefined()
      expect(environment).not.toHaveProperty(variable)
    },
  )
})
