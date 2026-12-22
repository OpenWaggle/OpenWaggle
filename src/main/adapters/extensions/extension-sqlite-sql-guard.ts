/**
 * Statements an extension's database never runs. The file is the Host's to place (ADR 0097:
 * `openwaggle.sqlite` never accepts a path), so SQL that reaches another file or moves SQLite's
 * temporary files is refused before it is prepared.
 */
const REFUSED_SQL = [
  {
    pattern: /\b(?:attach|detach)\b/iu,
    message:
      'ATTACH and DETACH are not available: an extension database is one file the Host places.',
  },
  {
    pattern: /\bvacuum\b[^;]*\binto\b/iu,
    message: 'VACUUM INTO is not available: an extension database never writes to a path.',
  },
  {
    pattern: /\bpragma\b[^;]*\b(?:temp_store_directory|data_store_directory)\b/iu,
    message: 'Changing where SQLite keeps its files is not available.',
  },
] as const

/** Comments, quoted text and quoted names, which hold no keyword the statement runs. */
const QUOTED_OR_COMMENT =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/gu

/** The reason `sql` is refused, or `null` when it may run. */
export function refusedExtensionSqliteSql(sql: string) {
  const code = sql.replaceAll(QUOTED_OR_COMMENT, ' ')
  return REFUSED_SQL.find((refused) => refused.pattern.test(code))?.message ?? null
}
