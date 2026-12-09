import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..')
const testsDir = join(root, 'tests')
const entryPoints = readdirSync(testsDir)
  .filter(name => name.endsWith('.test.ts'))
  .sort()
  .map(name => join(testsDir, name))

if (entryPoints.length === 0) {
  console.error('No test files found in tests/.')
  process.exit(1)
}

const outDir = mkdtempSync(join(tmpdir(), 'palantir-tests-'))
try {
  await build({
    entryPoints,
    outdir: outDir,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outExtension: { '.js': '.mjs' },
  })
  const builtFiles = readdirSync(outDir)
    .filter(name => name.endsWith('.mjs'))
    .sort()
    .map(name => join(outDir, name))
  const run = spawnSync(process.execPath, ['--test', ...builtFiles], { stdio: 'inherit' })
  process.exitCode = run.status ?? 1
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
