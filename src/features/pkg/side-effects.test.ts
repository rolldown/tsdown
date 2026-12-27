import path from 'node:path'
import { describe, expect, test, vi, type TestContext } from 'vitest'
import { writeFixtures } from '../../../tests/utils.ts'
import { createLogger } from '../../utils/logger.ts'
import {
  createOwnFileFilter,
  createSideEffects,
  generateSideEffects,
} from './side-effects.ts'
import type { RolldownChunk } from '../../utils/chunks.ts'
import type { ExportsOptions } from './exports.ts'

async function setup(context: TestContext) {
  const { testDir } = await writeFixtures(context, {
    'src/index.ts': '',
    'src/install.ts': '',
    'src/register.ts': '',
    'src/unused.ts': '',
  })
  const src = (file: string) => path.join(testDir, 'src', file)

  function genChunk(
    fileName: string,
    modules: string[],
    imports: string[] = [],
    outDir = 'dist',
  ) {
    return {
      type: 'chunk',
      fileName,
      moduleIds: modules.map(src),
      imports,
      dynamicImports: [],
      outDir: path.join(testDir, outDir),
    } as unknown as RolldownChunk
  }
  function genAsset(fileName: string) {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return {
      type: 'asset',
      fileName,
      outDir: path.join(testDir, 'dist'),
    } as RolldownChunk
  }

  const warn = vi.fn()
  const logger = { ...createLogger('silent'), warn }
  const run = (
    exports: ExportsOptions,
    chunks: Parameters<typeof generateSideEffects>[1],
    sources: string[] = [],
  ) => {
    const { sideEffects } = exports
    const state =
      sideEffects === undefined
        ? undefined
        : createSideEffects(sideEffects, testDir, logger)
    for (const source of sources) state?.sources.add(source)
    return generateSideEffects(
      { packageJsonPath: path.join(testDir, 'package.json') },
      chunks,
      { exports },
      state,
    )
  }
  return { src, genChunk, genAsset, warn, run }
}

describe('generateSideEffects', () => {
  test('unset, false and empty', async (context) => {
    const { genChunk, run } = await setup(context)
    const chunks = { es: [genChunk('index.mjs', ['index.ts'])] }
    expect(await run({}, chunks)).toBe(undefined)
    expect(await run({ sideEffects: false }, chunks)).toBe(false)
    expect(await run({ sideEffects: [] }, chunks)).toBe(false)
  })

  test('chunks with listed modules and their static importers', async (context) => {
    const { genChunk, warn, run } = await setup(context)
    const lazy = genChunk('lazy.mjs', ['lazy.ts'])
    ;(lazy as any).dynamicImports = ['install-abc.mjs']
    const result = await run(
      { sideEffects: ['./src/install.ts', 'src/inst*.ts'], exclude: ['all'] },
      {
        es: [
          genChunk('register.mjs', ['register.ts'], ['install-abc.mjs']),
          genChunk('install-abc.mjs', ['install.ts'], ['index.mjs']),
          genChunk('index.mjs', ['index.ts']),
          genChunk('all.mjs', ['all.ts'], ['register.mjs', 'index.mjs']),
          genChunk('install.d.mts', ['install.ts']),
          lazy,
        ],
        cjs: [genChunk('all.cjs', ['all.ts', 'install.ts'])],
        iife: [genChunk('all.iife.js', ['install.ts'])],
      },
    )
    expect(result).toEqual([
      './dist/all.cjs',
      './dist/all.mjs',
      './dist/install-abc.mjs',
      './dist/register.mjs',
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  test('does not mix up files of different output directories', async (context) => {
    const { genChunk, run } = await setup(context)
    const result = await run(
      { sideEffects: ['src/install.ts'] },
      {
        es: [
          genChunk('shared.mjs', ['install.ts'], [], 'out/a'),
          genChunk('index.mjs', ['index.ts'], ['shared.mjs'], 'out/a'),
          genChunk('shared.mjs', ['index.ts'], [], 'out/b'),
          genChunk('index.mjs', ['index.ts'], ['shared.mjs'], 'out/b'),
        ],
      },
    )
    expect(result).toEqual(['./out/a/index.mjs', './out/a/shared.mjs'])
  })

  test('always lists CSS files', async (context) => {
    const { genChunk, genAsset, run } = await setup(context)
    const chunks = {
      es: [
        genChunk('index.mjs', ['index.ts']),
        genAsset('index.css'),
        genAsset('index.css.map'),
      ],
      cjs: [genAsset('index.css')],
    }
    expect(await run({ sideEffects: false }, chunks)).toEqual([
      './dist/index.css',
    ])
  })

  test('negated patterns', async (context) => {
    const { genChunk, warn, run } = await setup(context)
    const result = await run(
      { sideEffects: ['src/*.ts', '!src/index.ts'] },
      {
        es: [
          genChunk('index.mjs', ['index.ts']),
          genChunk('register.mjs', ['register.ts']),
        ],
      },
    )
    expect(result).toEqual(['./dist/register.mjs'])
    expect(warn).not.toHaveBeenCalled()
  })

  test('warns once per pattern without a match', async (context) => {
    const { genChunk, warn, run } = await setup(context)
    const chunks = [genChunk('index.mjs', ['index.ts'])]
    const result = await run(
      { sideEffects: ['src/missing.ts', 'src/unused.ts'] },
      { es: chunks, cjs: chunks },
    )
    expect(result).toBe(false)
    expect(warn.mock.calls).toEqual([
      ['Could not find files for side effects pattern "src/missing.ts"'],
      ['Could not find output chunk for side effects pattern "src/unused.ts"'],
    ])
  })

  test('devExports adds the sources', async (context) => {
    const { src, genChunk, run } = await setup(context)
    const chunks = { es: [genChunk('all.mjs', ['install.ts', 'all.ts'])] }
    const sources = [src('install.ts'), src('all.ts')]
    const sideEffects = ['src/install.ts']
    expect(await run({ sideEffects }, chunks, sources)).toEqual([
      './dist/all.mjs',
    ])
    for (const devExports of [true, 'dev']) {
      expect(await run({ sideEffects, devExports }, chunks, sources)).toEqual([
        './dist/all.mjs',
        './src/all.ts',
        './src/install.ts',
      ])
    }
  })
})

test('createOwnFileFilter', async (context) => {
  const { testDir } = await writeFixtures(context, {
    'package.json': '{}',
    'src/index.ts': '',
    'src/my_node_modules/a.ts': '',
    'node_modules/no-pkg/index.js': '',
    'packages/foo/package.json': '{}',
    'packages/foo/index.ts': '',
  })
  const isOwnFile = createOwnFileFilter(path.join(testDir, 'package.json'))
  const isOwn = (file: string) => isOwnFile(path.join(testDir, file))

  expect(await isOwn('src/index.ts')).toBe(true)
  expect(await isOwn('src/my_node_modules/a.ts')).toBe(true)
  expect(await isOwn('src/missing.ts')).toBe(false)
  expect(await isOwn('node_modules/no-pkg/index.js')).toBe(false)
  expect(await isOwn('packages/foo/index.ts')).toBe(false)
  expect(await isOwn('../../setup.ts')).toBe(false)
  expect(await isOwnFile('\0virtual')).toBe(false)
  expect(await isOwnFile('virtual:foo')).toBe(false)
})
