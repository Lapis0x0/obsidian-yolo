// Text sources the build inlines into entry.js (see `visualEngineTextPlugin`
// in scripts/build-runtime-components.mjs).

declare module 'virtual:visual-engine/kit-css' {
  const source: string
  export default source
}

declare module 'virtual:visual-engine/host-css' {
  const source: string
  export default source
}

declare module 'virtual:visual-engine/kit-runtime' {
  const source: string
  export default source
}

declare module 'virtual:visual-engine/d3' {
  const source: string
  export default source
}

declare module 'virtual:visual-engine/floating-ui-core' {
  const source: string
  export default source
}

declare module 'virtual:visual-engine/floating-ui-dom' {
  const source: string
  export default source
}
