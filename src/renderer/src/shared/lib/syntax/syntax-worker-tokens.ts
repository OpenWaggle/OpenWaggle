interface ShikiToken {
  readonly content: string
  // Shiki 4.7 types these fields with an explicit undefined (exactOptionalPropertyTypes).
  readonly color?: string | undefined
  // Shiki 4.7 types these fields with an explicit undefined (exactOptionalPropertyTypes).
  readonly bgColor?: string | undefined
  // Shiki 4.7 types these fields with an explicit undefined (exactOptionalPropertyTypes).
  readonly fontStyle?: number | undefined
}

export function syntaxTokens(lines: readonly (readonly ShikiToken[])[]) {
  return lines.map((line) =>
    line.map((token) => ({
      content: token.content,
      ...(token.color ? { color: token.color } : {}),
      ...(token.bgColor ? { backgroundColor: token.bgColor } : {}),
      ...(token.fontStyle === undefined ? {} : { fontStyle: token.fontStyle }),
    })),
  )
}
