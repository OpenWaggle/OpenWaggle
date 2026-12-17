import { platformPath } from '../../platform/platform-services'
import { Schema, SchemaCheck } from '@shared/schema'

export { isGitRepository, runGit, stripSurroundingQuotes } from '../../adapters/git/run-git'

export const projectPathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(
    Schema.makeFilter(
      (projectPath) => platformPath().isAbsolute(projectPath) || 'Project path must be absolute',
    ),
  ),
)

/** Empty string means "resolve the base automatically"; any string is otherwise valid. */
export const branchDiffBaseRefSchema = Schema.String
