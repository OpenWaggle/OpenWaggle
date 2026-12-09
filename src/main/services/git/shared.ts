import path from 'node:path'
import { Schema, SchemaCheck } from '@shared/schema'

export {
  execFileAsync,
  isGitRepository,
  runGit,
  stripSurroundingQuotes,
} from '../../adapters/git/run-git'
export { streamGit } from '../../adapters/git/stream-git'

export const projectPathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(
    Schema.makeFilter(
      (projectPath) => path.isAbsolute(projectPath) || 'Project path must be absolute',
    ),
  ),
)

/** Empty string means "resolve the base automatically"; any string is otherwise valid. */
export const branchDiffBaseRefSchema = Schema.String
