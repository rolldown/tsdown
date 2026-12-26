import { readdir } from 'node:fs/promises'
import { describe, expect, test, type TestContext } from 'vitest'
import { testBuild } from './utils.ts'
import type { InlineConfig } from '../src/config/index.ts'

const files = {
  'a.ts': `
    import { shared, type Shared } from './shared.ts'
    export const a = (s: Shared): number => shared() + s.value
  `,
  'b.ts': `
    import { shared, type Shared } from './shared.ts'
    export const b = (s: Shared): number => shared() * s.value
  `,
  'shared.ts': `
    export interface Shared { value: number }
    export const shared = (): number => 1
  `,
}

async function buildFiles(
  context: TestContext,
  fixture: Record<string, string>,
  options?: InlineConfig,
  cwd?: string,
): Promise<string[]> {
  const { outputDir } = await testBuild({
    context,
    files: fixture,
    cwd,
    options: { entry: ['a.ts', 'b.ts'], ...options },
    snapshot: false,
  })
  return (await readdir(outputDir)).toSorted()
}

function sharedChunks(outputFiles: string[]) {
  return outputFiles.filter((file) => file.startsWith('shared-'))
}

describe('hash: true', () => {
  test('keeps chunk names when module content changes', async (context) => {
    const before = await buildFiles(context, files)
    const after = await buildFiles(context, {
      ...files,
      'shared.ts': `
        export interface Shared { value: number; extra?: string }
        export const shared = (): number => 2 + Math.random()
      `,
    })
    expect(sharedChunks(before)).toHaveLength(1)
    expect(after).toEqual(before)
  })

  test('changes chunk names when module composition changes', async (context) => {
    const before = await buildFiles(context, files)
    const after = await buildFiles(context, {
      ...files,
      'shared.ts': `
        import { other } from './other.ts'
        export interface Shared { value: number }
        export const shared = (): number => other
      `,
      'other.ts': `export const other = 1`,
    })
    expect(sharedChunks(before)).toHaveLength(1)
    expect(sharedChunks(after)).toHaveLength(1)
    expect(sharedChunks(after)).not.toEqual(sharedChunks(before))
  })

  test('same hash for ESM and CJS', async (context) => {
    const outputFiles = await buildFiles(context, files, {
      format: ['esm', 'cjs'],
    })
    const chunks = sharedChunks(outputFiles)
    expect(chunks).toHaveLength(2)
    expect(
      new Set(chunks.map((file) => file.replace(/\.[mc]js$/, ''))),
    ).toHaveLength(1)
  })

  test('same hash regardless of project location', async (context) => {
    const prefixed = (prefix: string) =>
      Object.fromEntries(
        Object.entries(files).map(([name, code]) => [
          `${prefix}/${name}`,
          code,
        ]),
      )
    const one = await buildFiles(context, prefixed('one'), undefined, 'one')
    const two = await buildFiles(
      context,
      prefixed('deep/nested/two'),
      undefined,
      'deep/nested/two',
    )
    expect(sharedChunks(one)).toHaveLength(1)
    expect(two).toEqual(one)
  })

  test('dts chunks keep their names', async (context) => {
    const options: InlineConfig = { dts: true, format: ['esm', 'cjs'] }
    const before = await buildFiles(context, files, options)
    const after = await buildFiles(
      context,
      {
        ...files,
        'shared.ts': `
          export interface Shared { value: number; renamed: boolean }
          export const shared = (): number => 3
        `,
      },
      options,
    )
    const dtsChunks = sharedChunks(before).filter((file) =>
      /\.d\.[mc]ts$/.test(file),
    )
    expect(dtsChunks).toHaveLength(2)
    expect(
      new Set(dtsChunks.map((file) => file.replace(/\.d\.[mc]ts$/, ''))),
    ).toHaveLength(1)
    expect(after).toEqual(before)
    expect(before).toEqual(
      expect.arrayContaining([
        'a.d.cts',
        'a.d.mts',
        'a.mjs',
        'a.cjs',
        'b.d.cts',
        'b.d.mts',
      ]),
    )
  })

  test('uses hex hashes by default', async (context) => {
    const outputFiles = await buildFiles(context, files)
    expect(sharedChunks(outputFiles)).toEqual([
      expect.stringMatching(/^shared-[\da-f]{8}\.mjs$/),
    ])
  })

  test('respects outputOptions.hashCharacters', async (context) => {
    const defaultChunks = sharedChunks(await buildFiles(context, files))
    for (const [hashCharacters, re] of [
      ['base36', /^shared-[\da-z]{8}\.mjs$/],
      ['base64', /^shared-[\w-]{8}\.mjs$/],
    ] as const) {
      const outputFiles = await buildFiles(context, files, {
        outputOptions: { hashCharacters },
      })
      expect(sharedChunks(outputFiles)).toEqual([expect.stringMatching(re)])
      expect(sharedChunks(outputFiles)).not.toEqual(defaultChunks)
    }
  })

  test('user chunkFileNames wins', async (context) => {
    const outputFiles = await buildFiles(context, files, {
      outputOptions: { chunkFileNames: 'chunks/[name].js' },
    })
    expect(outputFiles).toContain('chunks')
    expect(sharedChunks(outputFiles)).toEqual([])
  })
})

test("hash: 'content' renames chunks when content changes", async (context) => {
  const before = await buildFiles(context, files, { hash: 'content' })
  const after = await buildFiles(
    context,
    { ...files, 'shared.ts': `export const shared = (): number => 2` },
    { hash: 'content' },
  )
  // Rolldown's [hash] follows tsdown's default hashCharacters
  expect(sharedChunks(before)).toEqual([
    expect.stringMatching(/^shared-[\da-f]{8}\.mjs$/),
  ])
  expect(sharedChunks(after)).toHaveLength(1)
  expect(sharedChunks(after)).not.toEqual(sharedChunks(before))
})

describe('configs sharing an outDir', () => {
  // #1178: the runtime's code depends on the platform
  test('the runtime chunk uses a content hash', async (context) => {
    const { outputDir } = await testBuild({
      context,
      files: {
        'node_modules/legacy/package.json': JSON.stringify({
          name: 'legacy',
          main: 'index.js',
        }),
        'node_modules/legacy/index.js': `
          var dep = typeof require === 'function' ? require('optional-dep') : null
          module.exports = function legacy() { return !!dep }
        `,
        ...Object.fromEntries(
          ['browser', 'browser2', 'node', 'node2'].map((name) => [
            `${name}.ts`,
            `import legacy from 'legacy'\nexport const ${name} = legacy()`,
          ]),
        ),
        'tsdown.config.ts': `
          const deps = { alwaysBundle: ['legacy'] }
          const fixedExtension = true
          export default [
            { entry: ['browser.ts', 'browser2.ts'], platform: 'browser', deps, fixedExtension },
            { entry: ['node.ts', 'node2.ts'], platform: 'node', deps, fixedExtension },
          ]
        `,
      },
      options: {
        entry: undefined,
        config: 'tsdown.config.ts',
        logLevel: 'warn',
      },
      snapshot: false,
    })
    const outputFiles = await readdir(outputDir)
    const runtimeChunks = outputFiles.filter((file) =>
      file.startsWith('legacy-'),
    )
    expect(runtimeChunks).toHaveLength(2)
  })

  test('warns when configs write different content to the same file', async (context) => {
    const entries = Object.fromEntries(
      ['a', 'b', 'c', 'd'].map((name) => [
        `${name}.ts`,
        `import { shared } from './shared.ts'\nexport const ${name} = shared`,
      ]),
    )
    await testBuild({
      context,
      files: {
        ...entries,
        'shared.ts': `export function shared(): string {\n  return __VALUE__\n}`,
        'tsdown.config.ts': `
          export default [
            { entry: ['a.ts', 'b.ts'], define: { __VALUE__: '"one"' } },
            { entry: ['c.ts', 'd.ts'], define: { __VALUE__: '"two"' } },
          ]
        `,
      },
      options: {
        entry: undefined,
        config: 'tsdown.config.ts',
        logLevel: 'warn',
      },
      snapshot: false,
    })
    expect(
      "Use a separate `outDir` for each config, or set `hash: 'content'`.",
    ).toHaveBeenWarned()
  })

  test('warns when configs write different entries to the same file', async (context) => {
    await testBuild({
      context,
      files: {
        'index.ts': `export const value: string = __VALUE__`,
        'tsdown.config.ts': `
          export default [
            { entry: 'index.ts', define: { __VALUE__: '"one"' } },
            { entry: 'index.ts', define: { __VALUE__: '"two"' } },
          ]
        `,
      },
      options: {
        entry: undefined,
        config: 'tsdown.config.ts',
        logLevel: 'warn',
      },
      snapshot: false,
    })
    expect(
      'write different content to the same file:\n  - dist/index.mjs\nUse a separate `outDir` for each config.',
    ).toHaveBeenWarned()
  })

  test.for([
    ['style.css', 'css: { minify: true }', ''],
    [
      'value.mjs',
      `unbundle: true, define: { __VALUE__: '"one"' }`,
      `unbundle: true, define: { __VALUE__: '"two"' }`,
    ],
  ])(
    "doesn't suggest a content hash for %s, which has no hash",
    async ([file, first, second], context) => {
      await testBuild({
        context,
        files: {
          'index.ts': `import './style.css'\nexport * from './value.ts'`,
          'value.ts': `export const value: string = __VALUE__`,
          'style.css': `.a { color: red }`,
          'tsdown.config.ts': `
            export default [
              { entry: 'index.ts', ${first} },
              { entry: 'index.ts', ${second} },
            ]
          `,
        },
        options: {
          entry: undefined,
          config: 'tsdown.config.ts',
          logLevel: 'warn',
        },
        snapshot: false,
      })
      expect(
        `write different content to the same file:\n  - dist/${file}\nUse a separate \`outDir\` for each config.`,
      ).toHaveBeenWarned()
    },
  )
})
