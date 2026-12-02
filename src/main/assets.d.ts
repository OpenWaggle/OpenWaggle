declare module '*.html?raw' {
  const content: string
  export default content
}

declare module '*.css?raw' {
  const content: string
  export default content
}

declare module '*.css?inline' {
  const content: string
  export default content
}

declare module '*.raw?raw' {
  const content: string
  export default content
}

declare module '*.js?raw' {
  const content: string
  export default content
}

/** A typed browser module, built into one script and imported as its text (frame-runtime-import.ts). */
declare module '*?frame-runtime' {
  const script: string
  export default script
}

declare module '*LICENSE?raw' {
  const content: string
  export default content
}
