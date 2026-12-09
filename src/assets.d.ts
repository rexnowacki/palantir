declare module '*.svg?raw' {
  const markup: string
  export default markup
}

declare module '*.wav' {
  const url: string
  export default url
}
