import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: {
    modulePreload: false,
    // Keep the bell and wordmark available on file:// origins.
    assetsInlineLimit: 1024 * 1024,
    rollupOptions: { output: { format: 'iife', inlineDynamicImports: true } },
  },
  plugins: [{
    name: 'local-file-entry',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        // Vite emits module and CORS attributes even for a classic IIFE bundle.
        return html.replace(/<script\b[^>]*\bsrc="[^"]+"[^>]*>|<link\b[^>]*\brel="stylesheet"[^>]*>/g,
          tag => tag.replace(/\s+type="module"/, ' defer').replace(/\s+crossorigin(?:="[^"]*")?/, ''))
      },
    },
  }],
})
