import dedent from 'dedent'
import { describe, expect, test } from 'vitest'
import { transformTsupConfig } from '../helpers/tsup-config.ts'

function transform(code: string, filename: string, warningCount = 0) {
  const result = transformTsupConfig(dedent(code), filename)
  expect(result.code).matchSnapshot('code')
  if (warningCount > 0) {
    expect(result.warnings).toMatchSnapshot('warnings')
  }
  expect(result.warnings).lengthOf(warningCount)
  return result
}

describe('config imports', () => {
  test('adds the type modifier to Options', () => {
    const input = `
      import { defineConfig, Options } from 'tsup'

      export default defineConfig(options => {
        const common: Partial<Options> = { entry: ['index.ts'], ...options }
        return common
      })
    `
    // Warns about the config object stored in a variable
    const { code } = transform(input, 'tsup.config.ts', 1)
    expect(code).toContain(
      "import { defineConfig, type Options } from 'tsdown'",
    )
    expect(code).toContain('Partial<Options>')
  })

  test('preserves aliases and existing type modifiers', () => {
    const input = `
      import type { Options as Config } from 'tsup'
      import { type Options as Inline } from 'tsup'
      import { Options as Alias } from 'tsup'
      import { Options as Other } from 'other'

      export default {}
    `
    const { code } = transform(input, 'tsup.config.mts')
    expect(code).toContain("import type { Options as Config } from 'tsdown'")
    expect(code).toContain("import { type Options as Inline } from 'tsdown'")
    expect(code).toContain("import { type Options as Alias } from 'tsdown'")
    expect(code).toContain("import { Options as Other } from 'other'")
  })
})

describe('plugin migrations', () => {
  test('unplugin-*/esbuild should transform to unplugin-*/rolldown', () => {
    const input = `
      import icons from 'unplugin-icons/esbuild'
      import vue from 'unplugin-vue/esbuild'

      export default {
        esbuildPlugins: [icons(), vue()],
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('unplugin-icons/rolldown')
    expect(code).toContain('unplugin-vue/rolldown')
    expect(code).not.toContain('unplugin-icons/esbuild')
    expect(code).not.toContain('unplugin-vue/esbuild')
  })

  test('esbuildPlugins should transform to plugins', () => {
    const input = `
      export default {
        esbuildPlugins: [somePlugin()],
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('plugins:')
    expect(code).not.toContain('esbuildPlugins')
  })

  test('plugins option should emit warning (experimental in tsup)', () => {
    const input = `
      export default {
        plugins: [somePlugin()],
      }
    `
    const { warnings } = transform(input, 'tsup.config.ts', 1)
    expect(warnings).toContainEqual(expect.stringContaining('plugins'))
  })
})

describe('option transformations', () => {
  test.each([
    ['multiple configs', 'export default [{ clean: LIST }, { clean: [] }]'],
    [
      'config callback',
      'export default defineConfig(() => ({ "clean": LIST }))',
    ],
    ...[
      '"entry": []',
      "format: 'cjs'",
      "outDir: 'dist'",
      'dts',
      'get entry() { return [] }',
    ].map((key) => [
      `shared options with ${key}`,
      `const base = { clean: LIST, ${key} }; export default { ...base }`,
    ]),
  ])('disables literal clean lists in %s', (_, config) => {
    const list = '["**/*", "!styles.css"]'
    const { code, warnings } = transformTsupConfig(
      config.replace('LIST', list),
      'tsup.config.ts',
    )
    expect(code).toMatch(/clean"?\s*:\s*false/)
    expect(code).not.toContain(list)
    expect(code).not.toContain('clean: []')
    expect(warnings).toContainEqual(expect.stringContaining(list))
    if (config.includes('{ clean: [] }')) {
      expect(code).toContain('clean: true')
      expect(warnings).not.toContainEqual(
        expect.stringContaining('`clean: []`'),
      )
    }
  })

  test.each([
    ['["dist/*.js"]', true],
    ['[]', true],
    ['["**/*", "!styles.css"]', false],
    ['["../types"]', false],
    ['["dist", 123]', false],
    ['["dist", , "nested"]', false],
    [String.raw`["\u0021styles.css"]`, false],
    [String.raw`["dist\\nested"]`, false],
  ])('migrates clean list %s to %s', (list, expected) => {
    const { code, warnings } = transformTsupConfig(
      `export default { clean: ${list} }`,
      'tsup.config.ts',
    )
    expect(code).toContain(`clean: ${expected}`)
    if (expected) expect(warnings).toEqual([])
    else expect(warnings).toContainEqual(expect.stringContaining(list))
  })

  test('entryPoints should transform to entry', () => {
    const input = `
      export default {
        entryPoints: ['src/index.ts'],
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('entry:')
    expect(code).not.toContain('entryPoints')
  })

  test('splitting should emit warning', () => {
    const input = `
      export default {
        splitting: true,
      }
    `
    const { warnings } = transform(input, 'tsup.config.ts', 1)
    expect(warnings).toContainEqual(expect.stringContaining('splitting'))
  })

  test('bundle: true should be removed', () => {
    const input = `
      export default {
        bundle: true,
        entry: ['src/index.ts'],
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).not.toContain('bundle')
    expect(code).toContain('entry')
  })

  test('bundle: false should transform to unbundle: true', () => {
    const input = `
      export default {
        bundle: false,
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('unbundle: true')
    expect(code).not.toContain('bundle: false')
  })

  test('publicDir should transform to copy', () => {
    const input = `
      export default {
        publicDir: 'public',
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('copy:')
    expect(code).not.toContain('publicDir')
  })

  test('outExtension property should transform to outExtensions', () => {
    const input = `
      export default {
        format: 'esm',
        outExtension: () => ({ js: '.mjs' }),
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('outExtensions:')
    expect(code).toContain("js: '.mjs'")
    expect(code).not.toContain('outExtension:')
  })

  test('outExtension method should transform to outExtensions', () => {
    const input = `
      export default {
        format: 'esm',
        outExtension() {
          return { js: '.mjs' }
        },
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('outExtensions()')
    expect(code).toContain("js: '.mjs'")
    expect(code).not.toContain('outExtension()')
  })

  test.each([
    [
      'comparison',
      `outExtension: ({ format }) => ({ js: format === 'esm' ? '.mjs' : '.cjs' })`,
      `format === 'es' ?`,
    ],
    [
      'switch case',
      `outExtension({ format }) { switch (format) { case "esm": return { js: '.mjs' } } }`,
      `case "es":`,
    ],
  ])(
    'outExtension should check the es format in a %s',
    (_shape, option, expected) => {
      const { code } = transformTsupConfig(
        `export default { format: ['esm', 'cjs'], ${option} }`,
        'tsup.config.ts',
      )
      expect(code).toContain(expected)
      expect(code).toContain("format: ['esm', 'cjs']")
    },
  )

  test('removeNodeProtocol should transform to nodeProtocol: "strip"', () => {
    const input = `
      export default {
        removeNodeProtocol: true,
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain("nodeProtocol: 'strip'")
    expect(code).not.toContain('removeNodeProtocol')
  })
})

describe('deps namespace migrations', () => {
  test('external should move to deps.neverBundle', () => {
    const input = `
      export default {
        external: ['foo', 'bar'],
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('deps:')
    expect(code).toContain('neverBundle:')
    expect(code).not.toContain('external:')
  })

  test('noExternal should move to deps.alwaysBundle', () => {
    const input = `
      export default {
        noExternal: ['foo'],
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('deps:')
    expect(code).toContain('alwaysBundle:')
    expect(code).not.toContain('noExternal:')
  })

  test('multiple deps options should merge into single deps object', () => {
    const input = `
      export default {
        external: ['foo'],
        noExternal: ['bar'],
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('deps:')
    expect(code).toContain('neverBundle:')
    expect(code).toContain('alwaysBundle:')
    expect(code).not.toContain('external:')
    expect(code).not.toContain('noExternal:')
  })

  test('skipNodeModulesBundle should move to deps.neverBundle: true', () => {
    const input = `
      export default {
        skipNodeModulesBundle: true,
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('deps:')
    expect(code).toContain('neverBundle: true')
    expect(code).not.toContain('skipNodeModulesBundle')
  })

  test('skipNodeModulesBundle should subsume external patterns', () => {
    const input = `
      export default {
        external: ['foo'],
        skipNodeModulesBundle: true,
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain('neverBundle: true')
    expect(code).not.toContain("neverBundle: ['foo']")
    expect(code).not.toContain('skipNodeModulesBundle')
  })

  test('skipNodeModulesBundle: false should be removed', () => {
    const input = `
      export default {
        skipNodeModulesBundle: false,
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).not.toContain('skipNodeModulesBundle')
    expect(code).not.toContain('neverBundle')
  })

  test('moves dependency options in literal array items and warns about a variable', () => {
    const input = `
      import { defineConfig } from 'tsup'

      const noExternal = ['second']
      const settings = { external: ['unrelated'], clean: true }

      export default defineConfig([
        { entry: 'first.ts', 'external': ['first'], skipNodeModulesBundle: false },
        {
          entry: 'second.ts',
          noExternal,
          skipNodeModulesBundle: true,
          format: ['esm', 'cjs'],
          fixedExtension: true,
        },
        settings,
      ])
    `
    transform(input, 'tsup.config.ts', 1)
  })

  test.each([
    ['arrow result', 'export default () => ({ external: ["one"] })'],
    [
      'final return',
      'export default defineConfig(() => { prep(); return [{ external: ["one"] }] })',
    ],
    [
      'config with satisfies',
      'export default defineConfig({ external: ["one"] } satisfies Options)',
    ],
  ])('moves external and adds defaults in %s', (_shape, input) => {
    const { code } = transformTsupConfig(input, 'tsup.config.ts')
    expect(code).toContain('neverBundle: ["one"]')
    expect(code).toContain('fixedExtension: false')
    expect(code).not.toContain('external:')
  })

  test('inserts the comma before a trailing method comment', () => {
    const input = dedent`
      export default defineConfig(() => ({
        outExtension() {
          return { js: '.cjs' }
        } // keep in sync with package.json
      }))
    `
    const { code } = transformTsupConfig(input, 'tsup.config.ts')
    expect(code).toContain(
      "}, // keep in sync with package.json\n  format: 'cjs',",
    )
  })

  test('preserves dependency options in a returned variable', () => {
    const input =
      'export default defineConfig(() => { const config = { external: [], noExternal: [] }; return config })'
    const { code, warnings } = transformTsupConfig(input, 'tsup.config.ts')
    expect(code).toBe(input)
    expect(warnings).toEqual([expect.stringContaining('fixedExtension: false')])
    expect(warnings[0]).toContain('tsdown.dev/guide/migrate-from-tsup')
  })

  test.each([
    { shared: {}, format: 'cjs' },
    { shared: { format: 'esm' }, format: 'esm' },
  ])(
    'preserves $format output with shared options',
    async ({ shared, format }) => {
      const input = dedent`
        let shared = ${JSON.stringify(shared)}
        export default { dts: true, ...shared, external: [], noExternal: [] }
      `
      const { code, warnings } = transformTsupConfig(input, 'tsup.config.js')
      expect(code).toContain('export default { ...Object.freeze({')
      const { default: config } = await import(
        `data:text/javascript,${encodeURIComponent(code)}`
      )
      expect(config).toEqual({
        format,
        clean: false,
        dts: true,
        target: false,
        fixedExtension: false,
        external: [],
        noExternal: [],
      })
      expect(code).not.toContain('dts: false')
      expect(warnings).toEqual([
        expect.stringContaining('fixedExtension: false'),
      ])
    },
  )

  test('writes typed defaults before a multiline spread', () => {
    const input = dedent`
      import { defineConfig } from 'tsup'
      const common = { entry: ['src/index.ts'] }
      export default defineConfig({
        ...common,
        dts: true,
      })
    `
    const { code } = transformTsupConfig(input, 'tsup.config.ts')
    expect(code).toContain(dedent`
      export default defineConfig({
        ...({ format: 'cjs', clean: false, target: false, fixedExtension: false } as const),
        ...common,
        dts: true,
      })
    `)
  })

  test('writes defaults on a new line after the opening brace', () => {
    const input = dedent`
      export default { // Shared defaults
        // @ts-expect-error
        ...common,
      }
    `.replaceAll('\n', '\r\n')
    const { code } = transformTsupConfig(input, 'tsup.config.ts')
    const expected = dedent`
      export default {
        ...({ format: 'cjs', clean: false, dts: false, target: false, fixedExtension: false } as const), // Shared defaults
        // @ts-expect-error
        ...common,
      }
    `.replaceAll('\n', '\r\n')
    expect(code).toBe(expected)
  })
})

describe('warning options', () => {
  test('metafile should emit warning (use Vite DevTools)', () => {
    const input = `
      export default {
        metafile: true,
      }
    `
    const { warnings } = transform(input, 'tsup.config.ts', 1)
    expect(warnings).toContainEqual(expect.stringContaining('metafile'))
  })

  test('injectStyle: true should be transformed to css: { inject: true }', () => {
    const input = `
      export default {
        injectStyle: true,
      }
    `
    const { warnings } = transform(input, 'tsup.config.ts')
    expect(warnings).not.toContainEqual(expect.stringContaining('injectStyle'))
  })

  test('injectStyle: false should be removed', () => {
    const input = `
      export default {
        injectStyle: false,
      }
    `
    const { warnings } = transform(input, 'tsup.config.ts')
    expect(warnings).not.toContainEqual(expect.stringContaining('injectStyle'))
  })

  test('cjsInterop should be removed', () => {
    const input = `
      export default {
        cjsInterop: true,
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).not.toContain('cjsDefault')
    expect(code).not.toContain('cjsInterop')
  })

  test('swc should emit warning (use oxc)', () => {
    const input = `
      export default {
        swc: true,
      }
    `
    const { warnings } = transform(input, 'tsup.config.ts', 1)
    expect(warnings).toContainEqual(expect.stringContaining('swc'))
  })

  test('experimentalDts should emit warning', () => {
    const input = `
      export default {
        experimentalDts: true,
      }
    `
    const { warnings } = transform(input, 'tsup.config.ts', 1)
    expect(warnings).toContainEqual(expect.stringContaining('experimentalDts'))
  })

  test('legacyOutput should emit warning', () => {
    const input = `
      export default {
        legacyOutput: true,
      }
    `
    const { warnings } = transform(input, 'tsup.config.ts', 1)
    expect(warnings).toContainEqual(expect.stringContaining('legacyOutput'))
  })
})

describe('default values', () => {
  test('should add missing tsup defaults', () => {
    const input = `
      export default {
        entry: ['src/index.ts'],
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).toContain("format: 'cjs'")
    expect(code).toContain('clean: false')
    expect(code).toContain('dts: false')
    expect(code).toContain('target: false')
    expect(code).toContain('fixedExtension: false')
  })

  test('should keep explicit format and fixedExtension', () => {
    const input = `
      export default {
        format: ['esm', 'cjs'],
        fixedExtension: true,
      }
    `
    const { code } = transform(input, 'tsup.config.ts')
    expect(code).contains("format: ['esm', 'cjs']")
    expect(code).not.toContain("format: 'cjs'")
    expect(code).toContain('fixedExtension: true')
    expect(code).not.toContain('fixedExtension: false')
  })

  test('adds defaults after the last property and its line comment', () => {
    const input =
      "export default {\r\n  outDir: 'lib' // keep this directory\r\n}\r\n"
    const { code } = transformTsupConfig(input, 'tsup.config.ts')
    expect(code).toContain("outDir: 'lib', // keep this directory\r\n")
    expect(code).toContain("  format: 'cjs',\r\n")
    expect(code).not.toMatch(/(?<!\r)\n/)
  })
})

describe('comprehensive transformation', () => {
  test('should transform complex tsup config', () => {
    const input = `
      import { defineConfig } from 'tsup'
      import icons from 'unplugin-icons/esbuild'

      export default defineConfig({
        entry: ['src/index.ts'],
        format: ['esm', 'cjs'],
        esbuildPlugins: [icons()],
        bundle: false,
        publicDir: 'public',
        splitting: true,
        metafile: true,
      })
    `
    const { code, warnings } = transform(input, 'tsup.config.ts', 2)

    // Verify transformations
    expect(code).toContain('unplugin-icons/rolldown')
    expect(code).toContain('plugins:')
    expect(code).toContain('unbundle: true')
    expect(code).toContain('copy:')
    expect(code).toContain('clean: false')
    expect(code).toContain('dts: false')
    expect(code).toContain('target: false')
    expect(code).not.toContain('esbuildPlugins')
    expect(code).not.toContain('bundle: false')
    expect(code).not.toContain('publicDir')

    // Verify warnings
    expect(warnings).toContainEqual(expect.stringContaining('splitting'))
    expect(warnings).toContainEqual(expect.stringContaining('metafile'))
  })
})
