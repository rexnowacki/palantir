declare const __APP_VERSION__: string

declare module '*.svg?raw' {
  const markup: string
  export default markup
}

declare module '*.wav' {
  const url: string
  export default url
}
