import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test, type TestContext } from 'vitest'
import { testBuild } from './utils.ts'
import type { InlineConfig } from '../src/config/index.ts'

const moduleExports = { js: 'module.exports = foo', dts: 'export = foo' }
const namedExports = {
  js: 'exports.default = foo',
  dts: 'export default function foo',
}

describe('CJS default export', () => {
  test('uses `module.exports` by default', async (context) => {
    await expectOutput(context, {}, moduleExports)
  })

  test('can be overridden', async (context) => {
    await expectOutput(
      context,
      { outputOptions: { exports: 'named' }, dts: { cjsDefault: false } },
      namedExports,
    )
  })

  test('deprecated `cjsDefault: true`', async (context) => {
    await expectOutput(context, { cjsDefault: true }, moduleExports)
    expect('`cjsDefault` is deprecated. Remove it').toHaveBeenWarned()
  })

  test('deprecated `cjsDefault: false`', async (context) => {
    await expectOutput(context, { cjsDefault: false }, namedExports)
    expect('`cjsDefault` is deprecated. Use').toHaveBeenWarned()
  })
})

async function expectOutput(
  context: TestContext,
  options: InlineConfig,
  expected: { js: string; dts: string },
) {
  const { outputDir } = await testBuild({
    context,
    files: {
      'index.ts': `export default function foo(): number { return 1 }`,
    },
    options: {
      format: 'cjs',
      dts: true,
      logLevel: 'warn',
      suppressWarnings: /recommend using the ESM format/,
      ...options,
    },
    snapshot: false,
  })
  const read = (file: string) => readFile(path.join(outputDir, file), 'utf8')
  expect(await read('index.cjs')).toContain(expected.js)
  expect(await read('index.d.cts')).toContain(expected.dts)
}
