import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test, vi, type TestContext } from 'vitest'
import { build, type InlineConfig, type UserConfig } from '../src/index.ts'
import { slash } from '../src/utils/general.ts'
import { createLogger } from '../src/utils/logger.ts'
import { writeFixtures } from './utils.ts'
import type { RolldownChunk } from '../src/utils/chunks.ts'

const files = {
  'package.json': JSON.stringify({ name: 'demo', type: 'module' }),
  'src/index.ts': `import './pure'\nexport class Foo {}`,
  'src/pure.ts': `export const pure = 1`,
  'src/install.ts': `import { Foo } from './index'\n;(globalThis as any).Foo ??= Foo`,
  'src/register.ts': `import './install'`,
  'src/all.ts': `import './install'\nexport * from './index'`,
}
const entry = ['src/index.ts', 'src/register.ts', 'src/all.ts']

async function setup(context: TestContext, extraFiles = {}) {
  const { testDir } = await writeFixtures(context, { ...files, ...extraFiles })

  const run = async (options: InlineConfig) => {
    const { bundles } = await build({
      cwd: testDir,
      entry,
      config: false,
      dts: false,
      tsconfig: false,
      logLevel: 'silent',
      ...options,
    })
    return getCode(bundles.flatMap((bundle) => bundle.chunks))
  }
  const readSideEffects = async (dir = '.') =>
    JSON.parse(await readFile(path.join(testDir, dir, 'package.json'), 'utf8'))
      .sideEffects

  return { testDir, run, readSideEffects }
}

function getCode(chunks: RolldownChunk[]) {
  return Object.fromEntries(
    chunks.map((chunk) => [
      path.join(chunk.outDir, chunk.fileName),
      chunk.type === 'chunk' ? chunk.code : String(chunk.source),
    ]),
  )
}

const RE_DTS = /\.d\.[cm]?ts$/
const RE_HASH = /-[\da-f]{8}\./
const normalizeHash = (list: string[]) =>
  list.map((file) => file.replace(RE_HASH, '-HASH.'))

const pickDts = (output: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(output).filter(([file]) => RE_DTS.test(file)),
  )

describe('exports.sideEffects', () => {
  test('lists shared chunks and importers, and rebuilds the same output', async (context) => {
    const { run, readSideEffects } = await setup(context)
    const options: InlineConfig = {
      format: ['esm', 'cjs'],
      dts: true,
      exports: { sideEffects: ['src/install.ts'] },
    }

    const baseline = await run({ ...options, exports: false })
    const first = await run(options)
    expect(pickDts(first)).not.toEqual({})
    expect(pickDts(first)).toEqual(pickDts(baseline))
    const sideEffects = await readSideEffects()
    expect(normalizeHash(sideEffects)).toEqual([
      './dist/all.cjs',
      './dist/all.mjs',
      './dist/install-HASH.cjs',
      './dist/install-HASH.mjs',
      './dist/register.cjs',
      './dist/register.mjs',
    ])

    expect(await run(options)).toEqual(first)
    expect(await readSideEffects()).toEqual(sideEffects)
  })

  test('removes imports of files that are not listed', async (context) => {
    const { testDir, run, readSideEffects } = await setup(context, {
      'src/log.ts': `export const log = (globalThis as any).createLog()`,
      'src/index.ts': `import { log } from './log'\nexport const foo = () => log('foo')`,
      'src/other.ts': `import './log'\nexport const other = 1`,
    })
    for (const unbundle of [false, true]) {
      for (const format of ['esm', 'cjs'] as const) {
        const options: InlineConfig = {
          entry: ['src/index.ts', 'src/other.ts'],
          format,
          fixedExtension: false,
          unbundle,
          clean: true,
        }
        const ext = format === 'esm' ? 'js' : 'cjs'
        const other = path.join(testDir, `dist/other.${ext}`)

        await writeFile(
          path.join(testDir, 'package.json'),
          files['package.json'],
        )
        const baseline = await run(options)
        expect(baseline[other]).toContain('./log')

        const withOption = {
          ...options,
          exports: { sideEffects: false as const },
        }
        const output = await run(withOption)
        expect(output[other]).not.toContain('log')
        expect(Object.values(output).join('')).toContain('createLog()')
        expect(await readSideEffects()).toBe(false)
        expect(await run(withOption)).toEqual(output)
      }
    }
  })

  test('keeps files that lead to a listed file', async (context) => {
    const { run, readSideEffects } = await setup(context, {
      // `register` and `cycle` import each other
      'src/register.ts': `import './cycle'\nimport './unlisted'\nexport const register = 1`,
      'src/cycle.ts': `import { register } from './register'\nimport './install'\nexport const cycle = () => register`,
      'src/unlisted.ts': `;(globalThis as any).unlisted = 1`,
      'src/all.ts': `import './register'\nexport * from './index'`,
    })
    for (const unbundle of [false, true]) {
      const options: InlineConfig = {
        entry: 'src/all.ts',
        unbundle,
        exports: { sideEffects: ['src/install.ts'] },
      }
      const first = await run(options)
      const code = Object.values(first).join('')
      expect(code).toContain('globalThis.Foo ??= Foo')
      expect(code).not.toContain('unlisted')
      expect(await readSideEffects()).toContain('./dist/all.mjs')
      expect(await run(options)).toEqual(first)
    }
  })

  test('unbundle with a custom outDir', async (context) => {
    const { run, readSideEffects } = await setup(context)
    const options: InlineConfig = {
      unbundle: true,
      outDir: 'build/lib',
      exports: { sideEffects: ['src/install.ts'], exclude: ['all'] },
    }

    const first = await run(options)
    expect(await readSideEffects()).toEqual([
      './build/lib/all.mjs',
      './build/lib/install.mjs',
      './build/lib/register.mjs',
    ])
    expect(await run(options)).toEqual(first)
  })

  test.for(
    [false, true].flatMap((inject) =>
      [false, true].flatMap((splitting) =>
        [false, true].map((unbundle) => ({ inject, splitting, unbundle })),
      ),
    ),
  )(
    'keeps CSS: inject $inject, splitting $splitting, unbundle $unbundle',
    async ({ inject, splitting, unbundle }, context) => {
      const { testDir, run, readSideEffects } = await setup(context, {
        'src/index.ts': `import './setup'\nimport './external'\nimport './unlisted'\nexport class Foo {}`,
        'src/setup.ts': `import './style.css'\nimport 'dep'`,
        'src/external.ts': `import 'external/style.css'`,
        'src/style.css': `.own { color: red }`,
        'src/unlisted.ts': `;(globalThis as any).unlisted = 1`,
        'node_modules/dep/package.json': `{ "name": "dep", "main": "index.js" }`,
        'node_modules/dep/index.js': `import './dep.css'`,
        'node_modules/dep/dep.css': `.dep { color: red }`,
      })
      const options: InlineConfig = {
        entry: 'src/index.ts',
        unbundle,
        css: { inject, splitting },
        deps: { alwaysBundle: ['dep'], neverBundle: ['external/style.css'] },
      }
      const pickCss = (output: Record<string, string>) =>
        Object.entries(output).filter(([file]) => file.endsWith('.css'))

      const baseline = await run(options)
      for (const sideEffects of [false as const, ['src/pure.ts']]) {
        const first = await run({ ...options, exports: { sideEffects } })
        expect(pickCss(first)).toEqual(pickCss(baseline))
        const code = Object.values(first).join('')
        expect(code).toContain('.own')
        expect(code).toContain('.dep')
        expect(code).toContain('external/style.css')
        expect(code).not.toContain('unlisted')
        expect(code.includes(`.css'`) || code.includes(`.css"`)).toBe(true)
        expect(await readSideEffects()).toEqual(
          pickCss(first)
            .map(([file]) => `./${slash(path.relative(testDir, file))}`)
            .toSorted(),
        )
        expect(await run({ ...options, exports: { sideEffects } })).toEqual(
          first,
        )
      }
    },
  )

  test('false without CSS', async (context) => {
    const { run, readSideEffects } = await setup(context)
    await run({ entry: 'src/index.ts', exports: { sideEffects: false } })
    expect(await readSideEffects()).toBe(false)
  })

  test('devExports lists the sources that import a listed file', async (context) => {
    const { run, readSideEffects } = await setup(context, {
      'src/all.ts': `import './register'\nimport './style.css'\nexport * from './index'`,
      'src/style.css': `.foo { color: red }`,
    })
    await run({
      dts: true,
      exports: { sideEffects: ['src/install.ts'], devExports: true },
    })
    expect(await readSideEffects()).toEqual([
      './dist/all.mjs',
      './dist/register.mjs',
      './dist/style.css',
      './src/all.ts',
      './src/install.ts',
      './src/register.ts',
      './src/style.css',
    ])
  })

  describe('several configs', () => {
    const buildConfigs = async (context: TestContext, configs: string) => {
      const { testDir, run, readSideEffects } = await setup(context, {
        'tsdown.config.ts': `export default ${configs}`,
      })
      return {
        readSideEffects,
        run: () =>
          run({
            entry: undefined,
            config: path.join(testDir, 'tsdown.config.ts'),
          }),
      }
    }

    test('share the list', async (context) => {
      const { run, readSideEffects } = await buildConfigs(
        context,
        `[
          { entry: 'src/register.ts', exports: { sideEffects: ['src/install.ts'] } },
          { entry: 'src/all.ts', format: 'cjs', exports: true },
          { entry: { cli: 'src/register.ts' } },
        ]`,
      )
      const first = await run()
      for (const code of Object.values(first)) {
        expect(code).toContain('globalThis.Foo ??= Foo')
      }
      expect(await readSideEffects()).toEqual([
        './dist/all.cjs',
        './dist/register.mjs',
      ])
      expect(await run()).toEqual(first)
    })

    test('throw if the lists differ', async (context) => {
      const { run } = await buildConfigs(
        context,
        `[
          { entry: 'src/register.ts', exports: { sideEffects: ['src/install.ts'] } },
          { entry: 'src/all.ts', exports: { enabled: false, sideEffects: false } },
        ]`,
      )
      await expect(run()).rejects.toThrow(
        'Conflicting `exports.sideEffects` options',
      )
    })
  })

  test('builds the same when exports is disabled', async (context) => {
    const { run, readSideEffects } = await setup(context)
    for (const sideEffects of [['src/install.ts'], false as const]) {
      const options: InlineConfig = { exports: { enabled: false, sideEffects } }
      const first = await run(options)
      expect(await run({ exports: { sideEffects } })).toEqual(first)
      expect(await readSideEffects()).toBeDefined()
      expect(await run(options)).toEqual(first)
    }
  })

  test('treeshake.moduleSideEffects takes precedence in the build', async (context) => {
    const { run, readSideEffects } = await setup(context)
    const exports = { sideEffects: ['src/install.ts'] }
    const treeshake: UserConfig['treeshake'] = {
      moduleSideEffects: [{ external: false, sideEffects: false }],
    }
    const getOutput = async (options: InlineConfig) =>
      Object.values(
        await run({ entry: 'src/register.ts', exports, ...options }),
      ).join('')

    expect(await getOutput({})).toContain('globalThis.Foo')
    expect(
      await getOutput({ inputOptions: { treeshake: { annotations: false } } }),
    ).toContain('globalThis.Foo')
    for (const options of [{ treeshake }, { inputOptions: { treeshake } }]) {
      expect(await getOutput(options)).not.toContain('globalThis.Foo')
    }

    const kept = await getOutput({
      treeshake: { moduleSideEffects: [{ test: /src/, sideEffects: true }] },
      exports: { sideEffects: false },
    })
    expect(kept).toContain('globalThis.Foo')
    expect(await readSideEffects()).toBe(false)
  })

  test('treeshake.moduleSideEffects: true is the default', async (context) => {
    const { run } = await setup(context)
    const exports = { sideEffects: ['src/install.ts'] }
    const treeshake = { moduleSideEffects: true }
    const first = await run({ exports })
    for (const options of [{ treeshake }, { inputOptions: { treeshake } }]) {
      expect(await run({ exports, ...options })).toEqual(first)
    }
  })

  test('keeps modules that are imported dynamically', async (context) => {
    const { testDir, run, readSideEffects } = await setup(context, {
      'src/run.ts': `await import('./main')\nexport const init = () => import('./init')`,
      'src/main.ts': `;(globalThis as any).main = 1`,
      'src/init.ts': `;(globalThis as any).init = 1`,
      // Its import is dropped, although it leads to a dynamically imported file
      'src/other.ts': `import './via'\nexport const other = 1`,
      'src/via.ts': `import './main'`,
    })
    for (const unbundle of [false, true]) {
      const options: InlineConfig = {
        entry: ['src/run.ts', 'src/other.ts'],
        unbundle,
        exports: { sideEffects: false },
      }
      const first = await run(options)
      const code = Object.values(first).join('')
      expect(code).toContain('globalThis.main = 1')
      expect(code).toContain('globalThis.init = 1')
      expect(first[path.join(testDir, 'dist/other.mjs')]).not.toContain(
        'import',
      )
      expect(await readSideEffects()).toBe(false)
      expect(await run(options)).toEqual(first)
    }
  })

  describe('warns about entries that become empty', () => {
    const getWarnings = async (
      context: TestContext,
      extraFiles: Record<string, string>,
      options: InlineConfig = {},
    ) => {
      const { run } = await setup(context, extraFiles)
      const warn = vi.fn()
      await run({
        entry: 'src/run.ts',
        format: ['esm', 'cjs'],
        exports: { sideEffects: false },
        customLogger: { ...createLogger('silent'), warn },
        ...options,
      })
      return warn.mock.calls
        .map((args) => args.join(' '))
        .filter((message) => message.includes('is empty'))
    }

    const main = `;(globalThis as any).main = 1`
    // Whether the imported file has side effects is not checked
    test.for([main, `export const main = 1`])('%s', async (code, context) => {
      const warnings = await getWarnings(context, {
        'src/run.ts': `import './main'`,
        'src/main.ts': code,
      })
      expect(warnings).toEqual([
        'Entry "src/run.ts" is empty, because it only imports files that are not listed in `exports.sideEffects`. If they have side effects, add them to the list.',
      ])
    })

    test.for<
      [name: string, files: Record<string, string>, options?: InlineConfig]
    >([
      [
        'only types',
        {
          'src/run.ts': `export type { Foo } from './types'\nexport * from './types'`,
          'src/types.ts': `import { type Bar } from 'external'\nexport interface Foo { bar: Bar }`,
        },
        { dts: true },
      ],
      [
        'types derived from a value',
        {
          'src/run.ts': `export * from './schema'`,
          'src/schema.ts': `const schema = (globalThis as any).createSchema()\nexport type Schema = typeof schema`,
        },
      ],
      ['empty', { 'src/run.ts': `// nothing\nexport {}` }],
      [
        'types and a pure dependency',
        {
          'node_modules/dep/package.json': `{ "name": "dep", "main": "index.js", "sideEffects": false }`,
          'node_modules/dep/index.js': `globalThis.dep = 1`,
          'src/run.ts': `import 'dep'\nexport * from './types'`,
          'src/types.ts': `export interface Foo {}`,
        },
      ],
      [
        'only CSS',
        {
          'src/run.ts': `import './setup'`,
          'src/setup.ts': `import './style.css'`,
          'src/style.css': `.foo { color: red }`,
        },
      ],
      [
        'own code',
        { 'src/run.ts': `import './main'\n${main}`, 'src/main.ts': main },
      ],
      [
        'only exports',
        {
          'src/run.ts': `import './main'\nexport * from './pure'`,
          'src/main.ts': main,
        },
      ],
      [
        'dynamic import',
        {
          'src/run.ts': `import './main'\nimport('./main')`,
          'src/main.ts': main,
        },
      ],
      [
        'listed',
        { 'src/run.ts': `import './main'`, 'src/main.ts': main },
        { exports: { sideEffects: ['src/main.ts'] } },
      ],
      [
        'option not set',
        { 'src/run.ts': `import './pure'` },
        { exports: true },
      ],
      [
        'user option',
        { 'src/run.ts': `import './main'`, 'src/main.ts': main },
        { treeshake: { moduleSideEffects: false } },
      ],
    ])('not for %s', async ([, files, options], context) => {
      expect(
        await getWarnings(context, files, {
          deps: { alwaysBundle: ['dep'], neverBundle: ['external'] },
          ...options,
        }),
      ).toEqual([])
    })
  })

  test("keeps modules that a plugin marked as 'no-treeshake'", async (context) => {
    const { run } = await setup(context, {
      'src/all.ts': `import './register'\nexport * from './index'`,
    })
    const output = await run({
      entry: 'src/all.ts',
      exports: { sideEffects: false },
      plugins: [
        {
          name: 'test',
          transform: {
            filter: { id: /install\.ts$/ },
            handler: () => ({ moduleSideEffects: 'no-treeshake' }),
          },
        },
      ],
    })
    expect(Object.values(output).join('')).toContain('globalThis.Foo')
  })

  test('does not change dependencies, virtual modules and nested packages', async (context) => {
    const { run } = await setup(context, {
      'src/index.ts': `import 'pure'\nimport 'impure'\nimport 'virtual:foo'\nimport '../packages/nested'\nexport class Foo {}`,
      'node_modules/pure/package.json': `{ "name": "pure", "main": "index.js", "sideEffects": false }`,
      'node_modules/pure/index.js': `globalThis.pure = 1`,
      'node_modules/impure/package.json': `{ "name": "impure", "main": "index.js" }`,
      'node_modules/impure/index.js': `globalThis.impure = 1`,
      'packages/nested/package.json': `{ "name": "nested" }`,
      'packages/nested/index.ts': `;(globalThis as any).nested = 1`,
    })
    const output = await run({
      entry: 'src/index.ts',
      deps: { alwaysBundle: ['pure', 'impure'] },
      exports: { sideEffects: false },
      plugins: [
        {
          name: 'test',
          resolveId: (id) => (id === 'virtual:foo' ? `\0${id}` : undefined),
          load: (id) =>
            id === '\0virtual:foo' ? `globalThis.virtual = 1` : undefined,
        },
      ],
    })
    const code = Object.values(output).join('')
    expect(code).toContain('globalThis.impure')
    expect(code).toContain('globalThis.virtual')
    expect(code).toContain('globalThis.nested')
    expect(code).not.toContain('globalThis.pure')
  })
})
