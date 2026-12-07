import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { RE_NODE_MODULES } from 'rolldown-plugin-dts/internal'
import { describe, expect, test, vi } from 'vitest'
import {
  resolveConfig as _resolveConfig,
  type InlineConfig,
  type UserConfig,
} from '../src/config/index.ts'
import { resolveWorkspace } from '../src/index.ts'
import { slash } from '../src/utils/general.ts'
import { createLogger, globalLogger } from '../src/utils/logger.ts'
import { chdir, testBuild, writeFixtures } from './utils.ts'
import type { Plugin } from 'rolldown'

const watch = {
  restart: () => Promise.reject(),
  close: () => Promise.reject(),
}
const resolveConfig = (config: InlineConfig) => _resolveConfig(config, watch)

const pluginMockDepCode: Plugin = {
  name: 'mock-dep-code',
  load: {
    filter: { id: RE_NODE_MODULES },
    handler(id) {
      const name = slash(id).split('/node_modules/').at(-1)!.split('/', 1)[0]
      return `export const ${name} = 42`
    },
  },
}

test('basic', async (context) => {
  const content = `console.log("Hello, world!")`
  const { snapshot } = await testBuild({
    context,
    files: {
      'index.ts': content,
    },
  })
  expect(snapshot).contain(content)
})

{
  const files = {
    'index.ts': "export { foo } from './foo'",
    'foo.ts': 'export const foo = 1',
  }
  test('esm import', async (context) => {
    await testBuild({ context, files })
  })

  test('cjs import', async (context) => {
    await testBuild({
      context,
      files,
      options: {
        format: 'cjs',
      },
    })
  })
}

test('entry structure', async (context) => {
  const files = {
    'src/index.ts': '',
    'src/utils/index.ts': '',
  }
  await testBuild({
    context,
    files,
    options: {
      entry: Object.keys(files),
    },
  })
})

test('bundle dts', async (context) => {
  const files = {
    'src/index.ts': `
      export { str } from './utils/types';
      export { shared } from './utils/shared';
      `,
    'src/utils/types.ts': 'export let str = "hello"',
    'src/utils/shared.ts': 'export let shared = 10',
  }
  await testBuild({
    context,
    files,
    options: {
      entry: ['src/index.ts'],
      dts: true,
    },
  })
})

test('cjs default', async (context) => {
  const files = {
    'index.ts': `export default function hello(): void {
      console.log('Hello!')
    }`,
  }
  await testBuild({
    context,
    files,
    options: {
      format: ['esm', 'cjs'],
      dts: true,
    },
  })
})

test('dts entry filter applies to cjs declarations', async (context) => {
  const files = {
    'index.ts': `export const index = 1`,
    'internal.ts': `export const internal = 1`,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      entry: ['index.ts', 'internal.ts'],
      format: ['esm', 'cjs'],
      dts: { entry: ['*.ts', '!internal.ts'] },
    },
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "index.cjs",
      "index.d.cts",
      "index.d.mts",
      "index.mjs",
      "internal.cjs",
      "internal.mjs",
    ]
  `)
})

test('dts entry filter is relative to cwd option', async (context) => {
  const files = {
    'pkg/index.ts': `export const index = 1`,
    'pkg/internal.ts': `export const internal = 1`,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: (cwd) => ({
      cwd: path.join(cwd, 'pkg'),
      entry: ['index.ts', 'internal.ts'],
      format: ['esm', 'cjs'],
      dts: { entry: ['*.ts', '!internal.ts'] },
    }),
    expectDir: '../pkg/dist',
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "index.cjs",
      "index.d.cts",
      "index.d.mts",
      "index.mjs",
      "internal.cjs",
      "internal.mjs",
    ]
  `)
})

test('fixed extension', async (context) => {
  const files = {
    'index.ts': `export default 10`,
  }
  await testBuild({
    context,
    files,
    options: {
      format: ['esm', 'cjs'],
      fixedExtension: true,
      dts: true,
    },
  })
})

test('custom extension', async (context) => {
  const files = {
    'index.ts': `export default 10`,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      dts: true,
      outExtensions: () => ({ js: '.some.mjs', dts: '.some.d.mts' }),
    },
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "index.some.d.mts",
      "index.some.mjs",
    ]
  `)
})

test('custom dts extension with dtsOnly', async (context) => {
  const files = {
    'index.ts': `export { foo } from './foo'`,
    'other.ts': `export { foo } from './foo'`,
    'foo.ts': `export const foo: string = 'bar'`,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      entry: ['index.ts', 'other.ts'],
      dts: { dtsOnly: true },
      outExtensions: () => ({ dts: '.d.ts' }),
    },
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "foo-ab370683.d.ts",
      "index.d.ts",
      "other.d.ts",
    ]
  `)
})

test('custom dts extension with cjs dts', async (context) => {
  const files = {
    'index.ts': `export default 10`,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      format: 'cjs',
      dts: true,
      outExtensions: () => ({ js: '.cjs', dts: '.d.ts' }),
    },
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "index.cjs",
      "index.d.ts",
    ]
  `)
})

test('custom dts extension with dtsOnly and cjs format', async (context) => {
  const files = {
    'index.ts': `export default 10`,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      format: ['esm', 'cjs', 'iife'],
      dts: { dtsOnly: true },
      outExtensions: ({ format }) => ({
        js: format === 'cjs' ? '.cjs' : '.js',
        dts: format === 'cjs' ? '.d.cts' : '.d.ts',
      }),
    },
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "index.cjs",
      "index.d.cts",
      "index.d.ts",
      "index.iife.js",
    ]
  `)
})

test('custom extension with empty string', async (context) => {
  const files = {
    'index.ts': `export default 10`,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      outExtensions: () => ({ js: '', dts: '' }),
    },
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "index",
    ]
  `)
})

describe('deps', () => {
  describe('alwaysBundle', () => {
    test('should bundle dependencies listed in alwaysBundle', async (context) => {
      const files = {
        'index.ts': `export * from 'cac'`,
      }
      await testBuild({
        context,
        files,
        options: {
          deps: { alwaysBundle: ['cac'] },
          plugins: [
            {
              name: 'remove-code',
              load(id) {
                if (id.replaceAll('\\', '/').includes('/node_modules/cac')) {
                  return 'export const cac = "[CAC CODE]"'
                }
              },
            },
          ],
          inputOptions: {
            experimental: {
              attachDebugInfo: 'none',
            },
          },
        },
      })
    })
  })

  describe('onlyBundle', () => {
    test('should allow whitelisted dependencies to be bundled', async (context) => {
      const files = {
        'index.ts': `export * from 'cac'; export * from 'bumpp'`,
      }
      await testBuild({
        context,
        files,
        options: {
          deps: {
            alwaysBundle: ['cac'],
            onlyBundle: ['cac', 'bumpp'],
          },
          plugins: [pluginMockDepCode],
          inputOptions: {
            experimental: {
              attachDebugInfo: 'none',
            },
          },
        },
      })
    })

    test('should throw error for unlisted dependencies', async (context) => {
      const files = {
        'index.ts': `export * from 'bumpp'`,
      }
      await expect(() =>
        testBuild({
          context,
          files,
          options: {
            deps: { onlyBundle: [] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).rejects.toThrow(
        'declare it as a production or peer dependency in your package.json',
      )
    })

    test('should warn for unused patterns', async (context) => {
      const info = vi.fn()
      await testBuild({
        context,
        files: {
          'index.ts': `export * from 'cac'`,
        },
        options: {
          deps: {
            alwaysBundle: ['cac'],
            onlyBundle: ['cac', 'unused-dep'],
          },
          plugins: [pluginMockDepCode],
          customLogger: { ...createLogger('silent'), info },
          inputOptions: {
            experimental: { attachDebugInfo: 'none' },
          },
        },
      })
      const message = info.mock.calls?.find(
        ([, arg]) =>
          typeof arg === 'string' &&
          arg.includes(
            'Consider removing them to keep your configuration clean.',
          ),
      )?.[1]

      expect(message).toContain('not used in the bundle')
      expect(message).toContain('unused-dep')
    })
  })

  describe('onlyImport', () => {
    test('should allow whitelisted dependencies to be imported', async (context) => {
      const files = {
        'index.ts': `export * from 'cac'`,
      }
      await expect(
        testBuild({
          context,
          files,
          options: {
            deps: { onlyImport: ['cac'] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).resolves.not.toThrow()
    })

    test('should throw error for unlisted dependencies', async (context) => {
      const files = {
        'index.ts': `export * from 'cac'`,
      }
      await expect(() =>
        testBuild({
          context,
          files,
          options: {
            deps: { onlyImport: [] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).rejects.toThrow('but is not included in')
    })

    test('should throw error for unlisted dynamic imports', async (context) => {
      const files = {
        'index.ts': `export const load = (): Promise<unknown> => import('cac')`,
      }
      await expect(() =>
        testBuild({
          context,
          files,
          options: {
            deps: { onlyImport: [] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).rejects.toThrow('but is not included in')
    })

    test('should always allow node builtin modules when platform is node', async (context) => {
      const files = {
        'index.ts': `import path from 'node:path'
          export const sep: string = path.sep
          export * from 'cac'`,
      }
      await expect(
        testBuild({
          context,
          files,
          options: {
            platform: 'node',
            deps: { onlyImport: ['cac'] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).resolves.not.toThrow()
    })

    test('should check node builtin modules when platform is not node', async (context) => {
      const files = {
        'index.ts': `import path from 'node:path'
          export const sep: string = path.sep`,
      }
      await expect(() =>
        testBuild({
          context,
          files,
          options: {
            platform: 'neutral',
            deps: { onlyImport: [] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).rejects.toThrow('but is not included in')
    })

    test('should allow relative imports between chunks emitted by code splitting', async (context) => {
      const files = {
        'a.ts': `export * from 'cac'
          export { shared } from './shared.ts'`,
        'b.ts': `export { shared } from './shared.ts'`,
        'shared.ts': `export const shared = 1`,
      }
      await expect(
        testBuild({
          context,
          files,
          options: {
            entry: ['a.ts', 'b.ts'],
            hash: false,
            deps: { onlyImport: ['cac'] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).resolves.not.toThrow()
    })

    test('should allow subpath imports of whitelisted dependencies', async (context) => {
      const files = {
        'index.ts': `export * from 'cac/deno'`,
      }
      await expect(
        testBuild({
          context,
          files,
          options: {
            deps: { onlyImport: ['cac'] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).resolves.not.toThrow()
    })

    test('should report all unlisted dependencies at once', async (context) => {
      const files = {
        'index.ts': `export * from 'cac'
          export * from 'ansis'`,
      }
      const promise = testBuild({
        context,
        files,
        options: {
          deps: { onlyImport: [] },
          plugins: [pluginMockDepCode],
        },
      })
      await expect(promise).rejects.toThrow('cac')
      await expect(promise).rejects.toThrow('ansis')
    })

    test('should check type-only imports in dts output', async (context) => {
      const files = {
        'index.ts': `export type { CAC } from 'cac'
          export const foo: number = 1`,
      }
      await expect(() =>
        testBuild({
          context,
          files,
          options: {
            dts: true,
            deps: { onlyImport: [] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).rejects.toThrow('but is not included in')
    })

    test('should not check CJS output', async (context) => {
      const files = {
        'index.ts': `export * from 'cac'`,
      }
      await expect(
        testBuild({
          context,
          files,
          options: {
            format: 'cjs',
            deps: { onlyImport: [] },
            plugins: [pluginMockDepCode],
          },
        }),
      ).resolves.not.toThrow()
    })

    test('should report onlyImport and onlyBundle violations together', async (context) => {
      const files = {
        'index.ts': `export * from 'cac'
          export * from 'bumpp'`,
      }
      const promise = testBuild({
        context,
        files,
        options: {
          deps: { onlyImport: [], onlyBundle: [] },
          plugins: [pluginMockDepCode],
        },
      })
      await expect(promise).rejects.toThrow('deps.onlyImport')
      await expect(promise).rejects.toThrow('deps.onlyBundle')
    })
  })

  describe('inlinedDependencies', () => {
    const node_modules = {
      'node_modules/my-lib/index.js': `export const lib = "my-lib"`,
      'node_modules/my-lib/package.json': JSON.stringify({
        name: 'my-lib',
        version: '1.2.3',
        main: 'index.js',
      }),
    }

    test('should populate inlinedDependencies in package.json', async (context) => {
      const { testDir } = await testBuild({
        context,
        files: {
          ...node_modules,
          'index.ts': `export { lib } from 'my-lib'`,
          'package.json': JSON.stringify({
            name: 'test-pkg',
            version: '1.0.0',
          }),
        },
        options: {
          exports: true,
          inputOptions: {
            experimental: { attachDebugInfo: 'none' },
          },
        },
        snapshot: false,
      })

      const pkg = JSON.parse(
        await readFile(path.join(testDir, 'package.json'), 'utf8'),
      )
      expect(pkg.inlinedDependencies).toEqual({ 'my-lib': '1.2.3' })
    })

    test('should not emit when exports.inlinedDependencies is false', async (context) => {
      const { testDir } = await testBuild({
        context,
        files: {
          ...node_modules,
          'index.ts': `export { lib } from 'my-lib'`,
          'package.json': JSON.stringify({
            name: 'test-pkg',
            version: '1.0.0',
          }),
        },
        options: {
          exports: { inlinedDependencies: false },
          inputOptions: { experimental: { attachDebugInfo: 'none' } },
        },
        snapshot: false,
      })

      const pkg = JSON.parse(
        await readFile(path.join(testDir, 'package.json'), 'utf8'),
      )
      expect(pkg.inlinedDependencies).toBeUndefined()
    })

    test('should not emit when no deps are inlined', async (context) => {
      const { testDir } = await testBuild({
        context,
        files: {
          'index.ts': `export const foo = 42`,
          'package.json': JSON.stringify({
            name: 'test-pkg',
            version: '1.0.0',
          }),
        },
        options: {
          exports: true,
          inputOptions: { experimental: { attachDebugInfo: 'none' } },
        },
        snapshot: false,
      })

      const pkg = JSON.parse(
        await readFile(path.join(testDir, 'package.json'), 'utf8'),
      )
      expect(pkg.inlinedDependencies).toBeUndefined()
    })

    test('should not include inlined deps from configs without exports', async (context) => {
      const { testDir } = await testBuild({
        context,
        files: {
          ...node_modules,
          'index.ts': `export { lib } from 'my-lib'`,
          'standalone.ts': `import { lib } from 'my-lib'\nconsole.log(lib)`,
          'package.json': JSON.stringify({
            name: 'test-pkg',
            version: '1.0.0',
            dependencies: { 'my-lib': '1.2.3' },
          }),
          'tsdown.config.ts': `export default [
          { entry: ['index.ts'], format: ['esm'], exports: true, dts: false },
          {
            entry: ['standalone.ts'],
            format: ['cjs'],
            outDir: 'dist/standalone',
            dts: false,
            deps: { alwaysBundle: [/.*/] },
          },
        ]`,
        },
        options: {
          entry: undefined,
          config: 'tsdown.config.ts',
          dts: false,
        },
        snapshot: false,
      })

      const pkg = JSON.parse(
        await readFile(path.join(testDir, 'package.json'), 'utf8'),
      )
      expect(pkg.inlinedDependencies).toBeUndefined()
    })
  })
})

test('fromVite', async (context) => {
  const files = {
    'index.ts': `export default 10`,
    'tsdown.config.ts': `
    import { resolve } from 'node:path'
    export default {
      entry: "index.ts",
      fromVite: true,
    }`,
    'vite.config.ts': `
    export default {
      resolve: { alias: { '~': '/' } },
      plugins: [{ name: 'expected' }],
    }
    `,
  }
  const { testDir } = await writeFixtures(context, files)
  const restoreCwd = chdir(testDir)
  const options = await resolveConfig({
    config: testDir,
    logLevel: 'silent',
  })
  expect(options.configs).toMatchObject([
    {
      fromVite: true,
      alias: {
        '~': '/',
      },
      plugins: [
        [
          {
            name: 'expected',
          },
        ],
        [],
      ],
    },
  ])
  restoreCwd()
})

test('external dependency for dts', async (context) => {
  const files = {
    'index.ts': `export type * from 'unconfig-core'`,
  }
  const { snapshot } = await testBuild({
    context,
    files,
    options: {
      dts: true,
      inputOptions: {
        experimental: {
          attachDebugInfo: 'none',
        },
      },
    },
  })
  expect(snapshot).contain(`export type * from "unconfig-core"`)
})

test('deps.dts.neverBundle should not externalize runtime bundle', async (context) => {
  const { fileMap } = await testBuild({
    context,
    files: {
      'index.ts': `
        export { value } from 'my-dep'
        export type { MyType } from 'my-dep'
      `,
      'node_modules/my-dep/package.json': JSON.stringify({
        name: 'my-dep',
        version: '1.0.0',
        main: 'index.js',
        types: 'index.d.ts',
      }),
      'node_modules/my-dep/index.js': `
        export const value = 'bundled-my-dep'
      `,
      'node_modules/my-dep/index.d.ts': `
        export declare const value: string
        export interface MyType {
          value: string
        }
      `,
    },
    options: {
      dts: true,
      deps: {
        dts: {
          neverBundle: ['my-dep'],
        },
      },
      inputOptions: {
        experimental: {
          attachDebugInfo: 'none',
        },
      },
    },
  })

  expect(fileMap['index.mjs']).toContain('bundled-my-dep')
  expect(fileMap['index.d.mts']).toContain('from "my-dep"')
})

test('resolve paths in tsconfig', async (context) => {
  const files = {
    'index.ts': `export * from '@/mod'`,
    'mod.ts': `export const mod = 42`,
    '../tsconfig.build.json': JSON.stringify({
      compilerOptions: {
        paths: { '@/*': ['./resolve-paths-in-tsconfig/*'] },
      },
    }),
  }
  await testBuild({
    context,
    files,
    options: {
      dts: { generator: 'oxc' },
      tsconfig: 'tsconfig.build.json',
    },
  })
})

test('hooks', async (context) => {
  const fn = vi.fn()
  const files = {
    'index.ts': `export default 10`,
  }
  await testBuild({
    context,
    files,
    options: {
      hooks: {
        'build:prepare': fn,
        'build:before': fn,
        'build:done': fn,
      },
    },
  })
  expect(fn).toBeCalledTimes(3)
})

test('env flag', async (context) => {
  const files = {
    'index.ts': `export const env = process.env.NODE_ENV
    export const meta = import.meta.env.NODE_ENV
    export const custom = import.meta.env.CUSTOM
    export const debug = import.meta.env.DEBUG
    `,
  }
  const { snapshot } = await testBuild({
    context,
    files,
    options: {
      env: {
        NODE_ENV: 'production',
        CUSTOM: 'tsdown',
        DEBUG: true,
      },
    },
  })
  expect(snapshot).contains('const env = "production"')
  expect(snapshot).contains('const meta = "production"')
  expect(snapshot).contains('const custom = "tsdown"')
  expect(snapshot).contains('const debug = true')
})

test('env-file flag', async (context) => {
  const files = {
    'index.ts': `export const foo = import.meta.env.TSDOWN_FOO
    export const bar = import.meta.env.TSDOWN_BAR
    export const custom = import.meta.env.CUSTOM
    export const debug = process.env.DEBUG
    `,
    '.env': `TSDOWN_FOO=bar
    TSDOWN_BAR=baz`,
  }
  const { snapshot } = await testBuild({
    context,
    files,
    options: {
      env: {
        CUSTOM: 'tsdown',
        DEBUG: true,
        TSDOWN_BAR: 'override',
      },
      envFile: '.env',
    },
  })
  expect(snapshot).contains('const foo = "bar"')
  expect(snapshot).contains(
    'const bar = "override"',
    'Env var from --env should override .env file',
  )
  expect(snapshot).contains('const custom = "tsdown"')
  expect(snapshot).contains('const debug = true')
})

test('multiple env files', async (context) => {
  const files = {
    'index.ts': `export const foo = import.meta.env.TSDOWN_FOO
    export const bar = import.meta.env.TSDOWN_BAR
    `,
    '.env': `TSDOWN_FOO=foo
    TSDOWN_BAR=bar`,
    '.env.local': `TSDOWN_BAR=local`,
  }
  const { snapshot } = await testBuild({
    context,
    files,
    options: {
      envFile: ['.env', '.env.missing', '.env.local'],
    },
  })
  expect(snapshot).contains('const foo = "foo"')
  expect(snapshot).contains(
    'const bar = "local"',
    'Later env files should override earlier ones',
  )
})

test('empty env file path is ignored', async (context) => {
  const { snapshot } = await testBuild({
    context,
    files: { 'index.ts': `export const foo = import.meta.env.TSDOWN_FOO` },
    options: {
      env: { TSDOWN_FOO: 'foo' },
      envFile: '',
    },
  })
  expect(snapshot).contains('const foo = "foo"')
})

test('env-prefix flag', async (context) => {
  const files = {
    'index.ts': `export const foo = import.meta.env.MYAPP_FOO
    export const bar = import.meta.env.TSDOWN_BAR
    export const custom = import.meta.env.CUSTOM
    `,
    '.env': `MYAPP_FOO=foo
    TSDOWN_BAR=bar
    `,
  }
  const { snapshot } = await testBuild({
    context,
    files,
    options: {
      env: {
        MYAPP_FOO: 'foo',
        TSDOWN_BAR: 'bar',
      },
      envFile: '.env',
      envPrefix: ['MYAPP_', 'TSDOWN_'],
    },
  })
  expect(snapshot).contains('const foo = "foo"')
  expect(snapshot).contains('const bar = "bar"')
  expect(snapshot).contains(
    'const custom = import.meta.env.CUSTOM',
    'Unmatched prefix env var should not be replaced',
  )
})

test('minify', async (context) => {
  const files = { 'index.ts': `export const foo = true` }
  const { snapshot } = await testBuild({
    context,
    files,
    options: {
      minify: {
        mangle: true,
        compress: true,
      },
    },
  })
  expect(snapshot).contains('!0')
  expect(snapshot).not.contains('true')
})

test('iife and umd', async (context) => {
  const files = { 'index.ts': `export const foo = true` }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      format: ['iife', 'umd'],
      globalName: 'Lib',
    },
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "index.iife.js",
      "index.umd.js",
    ]
  `)
})

test('without hash and filename conflict', async (context) => {
  const files = {
    'index.ts': `
      import { foo as utilsFoo } from './utils/foo.ts'
      export * from './foo.ts'
      export { utilsFoo }
    `,
    'run.ts': `
      import { foo } from "./foo";
      import { foo as utilsFoo } from "./utils/foo";

      foo("hello world");
      utilsFoo("hello world");
    `,
    'foo.ts': `
      export const foo = (a: string) => {
        console.log("foo:" + a)
      }
    `,
    'utils/foo.ts': `
      export const foo = (a: string) => {
        console.log("utils/foo:" + a)
      }
    `,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      entry: ['index.ts', 'run.ts'],
      hash: false,
    },
  })
  expect(outputFiles).toMatchInlineSnapshot(`
    [
      "foo.mjs",
      "index.mjs",
      "run.mjs",
    ]
  `)
})

test('cwd option', async (context) => {
  const files = {
    'test/index.ts': `export default 10`,
  }
  await testBuild({
    context,
    files,
    options: (cwd) => ({ cwd: path.join(cwd, 'test') }),
    expectDir: '../test/dist',
  })
})

test('loader option', async (context) => {
  const files = {
    'index.ts': `
      export { default as a } from './a.a';
      export { default as b } from './b.b';
      export { default as c } from './c.c';
      export { default as d } from './d.d';
    `,
    'a.a': `hello-world`,
    'b.b': `hello-world`,
    'c.c': `hello-world`,
    'd.d': `hello-world`,
  }
  await testBuild({
    context,
    files,
    options: {
      loader: {
        '.a': 'dataurl',
        '.b': 'base64',
        '.c': 'text',
        '.d': 'binary',
      },
    },
  })
})

test('workspace package with an entry for one format', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace' }),
    'packages/foo/src/main.ts': `export default 10`,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/foo/tsdown.config.ts': `
      export default {
        format: { esm: { entry: ['src/main.ts'] } },
      }
    `,
    'packages/bar/index.ts': `export default 12`,
    'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
    'packages/bar/tsdown.config.ts': `
      export default {
        entry: ['index.ts'],
      }
    `,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: { workspace: true, entry: undefined },
    expectDir: '..',
    expectPattern: '**/dist',
  })
  expect(outputFiles).toEqual([
    'packages/bar/dist/index.mjs',
    'packages/foo/dist/main.mjs',
  ])
})

test('workspace option', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace' }),
    'packages/foo/src/index.ts': `export default 10`,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/bar/index.ts': `export default 12`,
    'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
    'packages/bar/tsdown.config.ts': `
      export default {
        entry: ['index.ts'],
      }
    `,
  }
  const options: UserConfig = {
    workspace: true,
    entry: ['src/index.ts'],
  }
  await testBuild({
    context,
    files,
    options,
    expectDir: '..',
    expectPattern: '**/dist',
  })
})

test('workspace includes the root package', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace-root' }),
    'src/index.ts': `export default 'original'`,
    'tsdown.config.ts': `
      export default {
        workspace: ['.', 'packages/*'],
        entry: ['src/index.ts'],
        plugins: [
          {
            name: 'suffix',
            transform: (code) => code.replace('original', 'original-suffix'),
          },
        ],
      }
    `,
    'packages/foo/src/index.ts': `export default 'original'`,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
  }
  const { fileMap } = await testBuild({
    context,
    files,
    options: { config: true, entry: undefined },
    expectDir: '..',
    expectPattern: '**/dist',
  })
  // The root config is the base of every package config, so the root package
  // must not load it a second time and run its plugins twice.
  expect(fileMap['dist/index.mjs']).toContain('"original-suffix"')
  expect(fileMap['packages/foo/dist/index.mjs']).toContain('"original-suffix"')
})

test('workspace root package with its own config file', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace-root' }),
    'src/main.ts': `export default 'root'`,
    'tsdown.workspace.ts': `
      export default {
        workspace: ['.', 'packages/*'],
      }
    `,
    'tsdown.config.ts': `
      export default {
        entry: ['src/main.ts'],
      }
    `,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/foo/src/main.ts': `export default 'foo'`,
    'packages/foo/tsdown.config.ts': `
      export default {
        entry: ['src/main.ts'],
      }
    `,
  }
  const { testDir, outputFiles } = await testBuild({
    context,
    files,
    options: { config: 'tsdown.workspace.ts', entry: undefined },
    expectDir: '..',
    expectPattern: '**/dist',
  })
  expect(outputFiles).toEqual(['dist/main.mjs', 'packages/foo/dist/main.mjs'])

  const { deps } = await resolveConfig({
    config: path.join(testDir, 'tsdown.workspace.ts'),
    logLevel: 'silent',
  })
  const relativeDeps = [...deps].map((dep) =>
    slash(path.relative(testDir, dep)),
  )
  expect(relativeDeps).toEqual(
    expect.arrayContaining([
      'tsdown.workspace.ts',
      'tsdown.config.ts',
      'packages/foo/tsdown.config.ts',
    ]),
  )
})

test('workspace packages share the root config function', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace-root' }),
    'tsdown.config.ts': `
      let name
      const packageName = {
        name: 'package-name',
        tsdownConfigResolved(config) {
          name = config.name
        },
        transform: (code) => code.replace('original', 'original-' + name),
      }
      export default ({ cwd }, { rootConfig }) =>
        rootConfig
          ? { cwd, entry: ['src/main.ts'], plugins: [packageName] }
          : {
              workspace: {
                include: ['packages/*'],
                config: './tsdown.config.ts',
              },
            }
    `,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/foo/src/main.ts': `export default 'original'`,
    'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
    'packages/bar/src/main.ts': `export default 'original'`,
  }
  const { outputFiles, fileMap } = await testBuild({
    context,
    files,
    // vitest caches modules that the native loader imports, so a native
    // loader would give both packages one module. `unrun` loads the file
    // again, as the native loader does outside vitest.
    options: { config: true, configLoader: 'unrun', entry: undefined },
    expectDir: '..',
    expectPattern: '**/dist',
  })
  expect(outputFiles).toEqual([
    'packages/bar/dist/main.mjs',
    'packages/foo/dist/main.mjs',
  ])
  // Each package loads the config file again, so each package has its own
  // plugin state.
  expect(fileMap['packages/bar/dist/main.mjs']).toContain('"original-bar"')
  expect(fileMap['packages/foo/dist/main.mjs']).toContain('"original-foo"')
})

test('workspace root package from the root config function', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace-root' }),
    'src/main.ts': `export default 'original'`,
    'tsdown.config.ts': `
      const suffix = {
        name: 'suffix',
        transform: (code) => code.replace('original', 'original-suffix'),
      }
      export default (_, { rootConfig }) => ({
        plugins: [suffix],
        ...(rootConfig
          ? { entry: ['src/main.ts'] }
          : { workspace: ['.', 'packages/*'] }),
      })
    `,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/foo/src/main.ts': `export default 'original'`,
    'packages/foo/tsdown.config.ts': `
      export default {
        entry: ['src/main.ts'],
      }
    `,
  }
  const { outputFiles, fileMap } = await testBuild({
    context,
    files,
    options: { config: true, entry: undefined },
    expectDir: '..',
    expectPattern: '**/dist',
  })
  expect(outputFiles).toEqual(['dist/main.mjs', 'packages/foo/dist/main.mjs'])
  // The root package calls the config function again and gets the same
  // plugin, which must not run twice.
  expect(fileMap['dist/main.mjs']).toContain('"original-suffix"')
  expect(fileMap['packages/foo/dist/main.mjs']).toContain('"original-suffix"')
})

test('workspace root plugin adds a plugin to one package', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace-root' }),
    'src/main.ts': `export default 'original'`,
    'tsdown.config.ts': `
      export default {
        workspace: ['.', 'packages/*'],
        entry: ['src/main.ts'],
        plugins: [
          {
            name: 'root-only',
            tsdownConfig(config) {
              if (config.cwd.endsWith('foo')) return
              config.plugins.push({
                name: 'suffix',
                transform: (code) => code.replace('original', 'original-root'),
              })
            },
          },
        ],
      }
    `,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/foo/src/main.ts': `export default 'original'`,
  }
  const { outputFiles, fileMap } = await testBuild({
    context,
    files,
    options: { config: true, entry: undefined },
    expectDir: '..',
    expectPattern: '**/dist',
  })
  expect(outputFiles).toEqual(['dist/main.mjs', 'packages/foo/dist/main.mjs'])
  // Each package has its own plugins array, so the plugin that the hook
  // pushes for the root package does not reach `foo`.
  expect(fileMap['dist/main.mjs']).toContain('"original-root"')
  expect(fileMap['packages/foo/dist/main.mjs']).toContain('"original"')
})

test('workspace option with `config: false`', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace' }),
    'packages/foo/src/index.ts': `export default 10`,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/bar/src/index.ts': `export default 12`,
    'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
    'packages/bar/tsdown.config.ts': `
      export default {
        entry: ['src/missing.ts'],
      }
    `,
  }
  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      workspace: { include: ['packages/*'], config: false },
      entry: ['src/index.ts'],
    },
    expectDir: '..',
    expectPattern: '**/dist',
  })
  expect(outputFiles).toEqual([
    'packages/bar/dist/index.mjs',
    'packages/foo/dist/index.mjs',
  ])
})

test('workspace with a custom package config loader', async (context) => {
  const { testDir } = await writeFixtures(context, {
    'package.json': JSON.stringify({ name: 'workspace' }),
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/foo/tsdown.config.ts': `
      export default {
        entry: ['src/ignored.ts'],
      }
    `,
    'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
  })
  const relative = (cwd = '') => slash(path.relative(testDir, cwd))

  const loaded: string[] = []
  const { configs, deps } = await resolveWorkspace(
    {
      cwd: testDir,
      entry: ['src/index.ts'],
      workspace: ['.', 'packages/*'],
    },
    {},
    { ci: false, watch },
    {
      deps: new Set(['root.config.ts']),
      loadConfig(inlineConfig) {
        const cwd = relative(inlineConfig.cwd)
        loaded.push(cwd)
        // The root directory has no config of its own: use the root config.
        if (cwd === '') return { configs: [{}] }
        if (cwd === 'packages/bar') return { configs: [] }
        return {
          configs: [{ entry: ['src/main.ts'] }],
          deps: new Set([`${cwd}/package.config.ts`]),
        }
      },
    },
  )

  expect(loaded.toSorted()).toEqual(['', 'packages/bar', 'packages/foo'])
  const resolved = configs
    .map((config) => [relative(config.cwd), config.entry])
    .toSorted()
  expect(resolved).toEqual([
    ['', ['src/index.ts']],
    ['packages/foo', ['src/main.ts']],
  ])
  expect(deps).toEqual(
    new Set(['root.config.ts', 'packages/foo/package.config.ts']),
  )
})

test('inline concurrency limits Rolldown builds', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'workspace-concurrency' }),
    'packages/foo/src/index.ts': `export default 10`,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/bar/src/index.ts': `export default 12`,
    'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
  }
  let preparing = 0
  let maxPreparing = 0
  let building = 0
  let maxBuilding = 0

  await testBuild({
    context,
    files,
    options: {
      workspace: true,
      concurrency: 1,
      entry: ['src/index.ts'],
      format: ['esm', 'cjs'],
      hooks: {
        'build:prepare': async () => {
          preparing++
          maxPreparing = Math.max(maxPreparing, preparing)
          await new Promise((resolve) => setTimeout(resolve, 10))
          preparing--
        },
      },
      plugins: [
        {
          name: 'test-inline-concurrency-limit',
          async buildStart() {
            building++
            maxBuilding = Math.max(maxBuilding, building)
            await new Promise((resolve) => setTimeout(resolve, 10))
            building--
          },
        },
      ],
    },
    snapshot: false,
  })

  expect(maxPreparing).toBeGreaterThan(1)
  expect(maxBuilding).toBe(1)
})

test('inline concurrency supports parallel Rolldown builds', async (context) => {
  const files = {
    'package.json': JSON.stringify({ name: 'inline-concurrency' }),
    'packages/foo/src/index.ts': `export default 10`,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
    'packages/bar/src/index.ts': `export default 12`,
    'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
    'packages/baz/src/index.ts': `export default 14`,
    'packages/baz/package.json': JSON.stringify({ name: 'baz' }),
  }
  let building = 0
  let maxBuilding = 0

  await testBuild({
    context,
    files,
    options: {
      workspace: true,
      concurrency: 2,
      entry: ['src/index.ts'],
      plugins: [
        {
          name: 'test-inline-concurrency',
          async buildStart() {
            building++
            maxBuilding = Math.max(maxBuilding, building)
            await new Promise((resolve) => setTimeout(resolve, 10))
            building--
          },
        },
      ],
    },
    snapshot: false,
  })

  expect(maxBuilding).toBe(2)
})

test('concurrency must be a positive integer', async (context) => {
  const { testDir } = await writeFixtures(context, {
    'package.json': JSON.stringify({ name: 'invalid-concurrency' }),
    'packages/foo/src/index.ts': `export default 10`,
    'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
  })
  const options: InlineConfig = {
    cwd: testDir,
    config: false,
    entry: ['src/index.ts'],
  }

  await expect(resolveConfig({ ...options, concurrency: 0 })).rejects.toThrow(
    '`--concurrency` must be a positive integer',
  )
})

test('concurrency warns in watch mode', async (context) => {
  const { testDir } = await writeFixtures(context, {
    'index.ts': `export default 10`,
  })
  const warn = vi.spyOn(globalLogger, 'warn').mockImplementation(() => {})

  try {
    await resolveConfig({
      cwd: testDir,
      config: false,
      concurrency: 1,
      entry: ['index.ts'],
      watch: true,
    })

    expect(warn).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith(
      '`--concurrency` is not supported in watch mode and will be ignored.',
    )
  } finally {
    warn.mockRestore()
  }
})

test('banner and footer option', async (context) => {
  const content = `export const foo: number = 42`
  const { fileMap } = await testBuild({
    context,
    files: {
      'index.ts': content,
    },
    options: {
      dts: true,
      banner: {
        js: '// js banner',
        dts: '// dts banner',
      },
      footer: {
        js: '// js footer',
        dts: '// dts footer',
      },
    },
  })

  expect(fileMap['index.mjs']).toContain('// js banner')
  expect(fileMap['index.mjs']).toContain('// js footer')

  expect(fileMap['index.d.mts']).toContain('// dts banner')
  expect(fileMap['index.d.mts']).toContain('// dts footer')
})

test('banner and footer function run per chunk', async (context) => {
  const { fileMap } = await testBuild({
    context,
    files: {
      'a.ts': `export const a = 1`,
      'b.ts': `export const b = 2`,
    },
    options: {
      entry: ['a.ts', 'b.ts'],
      banner: ({ fileName }) => `// banner:${fileName}`,
      footer: ({ fileName }) => `// footer:${fileName}`,
    },
  })

  expect(fileMap['a.mjs']).toContain('// banner:a.mjs')
  expect(fileMap['a.mjs']).toContain('// footer:a.mjs')
  expect(fileMap['b.mjs']).toContain('// banner:b.mjs')
  expect(fileMap['b.mjs']).toContain('// footer:b.mjs')
})

test('dts enabled when exports.types exists', async (context) => {
  const files = {
    'index.ts': `export const hello = "world"`,
    'package.json': JSON.stringify({
      name: 'test-pkg',
      // Note: no "types" field, only exports.types
      exports: {
        types: './dist/index.d.ts',
        import: './dist/index.js',
      },
    }),
  }

  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      dts: undefined, // Allow auto-detection
    },
  })

  expect(outputFiles).toContain('index.d.mts')
})

test('dts enabled when exports["."].types exists', async (context) => {
  const files = {
    'index.ts': `export const hello = "world"`,
    'package.json': JSON.stringify({
      name: 'test-pkg',
      // Note: no "types" field, only exports["."].types
      exports: {
        '.': {
          types: './dist/index.d.ts',
          import: './dist/index.js',
        },
      },
    }),
  }

  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      dts: undefined, // Allow auto-detection
    },
  })

  expect(outputFiles).toContain('index.d.mts')
})

test('dts not enabled when no types field and no exports.types', async (context) => {
  const files = {
    'index.ts': `export const hello = "world"`,
    'package.json': JSON.stringify({
      name: 'test-pkg',
      // Note: no "types" field and no exports.types
      exports: {
        import: './dist/index.js',
      },
    }),
  }

  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      dts: undefined, // Allow auto-detection
    },
  })

  expect(outputFiles).not.toContain('index.d.mts')
  expect(outputFiles).toContain('index.mjs')
})

test('dts not enabled when exports["."] is string instead of object', async (context) => {
  const files = {
    'index.ts': `export const hello = "world"`,
    'package.json': JSON.stringify({
      name: 'test-pkg',
      // Note: exports["."] is a string, not an object
      exports: {
        '.': './dist/index.js',
      },
    }),
  }

  const { outputFiles } = await testBuild({
    context,
    files,
    options: {
      dts: undefined, // Allow auto-detection
    },
  })

  expect(outputFiles).not.toContain('index.d.mts')
  expect(outputFiles).toContain('index.mjs')
})

test('incorrect config', async (context) => {
  const files = {
    'tsdown.config.ts': `export default [() => ({})]`,
  }
  const { testDir } = await writeFixtures(context, files)
  const restoreCwd = chdir(testDir)
  await expect(
    resolveConfig({
      config: testDir,
      logLevel: 'silent',
    }),
  ).rejects.toMatchInlineSnapshot(`
    [Error: Function should not be nested within multiple tsdown configurations. It must be at the top level.
    Example: export default defineConfig(() => [...])]
  `)
  restoreCwd()
})

describe('import.meta.glob', () => {
  test('async', async (context) => {
    const files = {
      'index.ts': `
      export const modules = import.meta.glob('./modules/*.ts');
    `,
      'modules/a.ts': `export const a = 1;`,
      'modules/b.ts': `export const b = 2;`,
    }
    const { outputFiles } = await testBuild({
      context,
      files,
    })
    expect(outputFiles.length).toBe(3)
  })

  test('eager', async (context) => {
    const files = {
      'index.ts': `
      export const modules = import.meta.glob('./modules/*.ts', { eager: true });
    `,
      'modules/a.ts': `export const a = 1;`,
      'modules/b.ts': `export const b = 2;`,
    }
    const { outputFiles } = await testBuild({
      context,
      files,
    })
    expect(outputFiles.length).toBe(1)
  })
})

test('externalize @types/foo', async (context) => {
  const node_modules = {
    'node_modules/foo/index.js': `export const version = "1.0.0"`,
    'node_modules/foo/package.json': JSON.stringify({
      name: 'foo',
      version: '1.0.0',
      main: 'index.js',
    }),

    'node_modules/@types/foo/index.d.ts': `export const version: string`,
    'node_modules/@types/foo/package.json': JSON.stringify({
      name: '@types/foo',
      version: '1.0.0',
      types: 'index.d.ts',
    }),
  }

  const { fileMap } = await testBuild({
    context,
    files: {
      ...node_modules,
      'index.ts': `export { version } from 'foo'`,
      'package.json': JSON.stringify({
        name: 'test-pkg',
        version: '1.0.0',
        dependencies: {
          '@types/foo': '^1.0.0',
        },
      }),
    },
    options: { dts: true },
  })

  expect(fileMap['index.mjs']).toContain('1.0.0')
  expect(fileMap['index.d.mts']).toContain('from "foo"')
})

test('externalize deep imports covered by @types/foo', async (context) => {
  const node_modules = {
    'node_modules/foo/index.js': `export default function foo() {}`,
    'node_modules/foo/lib/token.mjs': `export default class Token {}`,
    'node_modules/foo/package.json': JSON.stringify({
      name: 'foo',
      version: '1.0.0',
      main: 'index.js',
    }),

    'node_modules/bar/index.js': `export default function bar() {}`,
    'node_modules/bar/types/index.d.ts': `
      import { default as Token } from 'foo/lib/token.mjs'

      export interface AnchorOptions {
        getTokensText?(tokens: Token[]): string
      }

      declare function bar(): void

      export default bar
    `,
    'node_modules/bar/package.json': JSON.stringify({
      name: 'bar',
      version: '1.0.0',
      main: 'index.js',
      types: 'types/index.d.ts',
    }),

    'node_modules/@types/foo/index.d.ts': `export default interface Foo {}`,
    'node_modules/@types/foo/lib/token.d.ts': `
      export default class Token {
        tag: string
      }
    `,
    'node_modules/@types/foo/package.json': JSON.stringify({
      name: '@types/foo',
      version: '1.0.0',
      types: 'index.d.ts',
    }),
  }

  const { fileMap } = await testBuild({
    context,
    files: {
      ...node_modules,
      'index.ts': `export type { AnchorOptions } from 'bar'`,
      'package.json': JSON.stringify({
        name: 'test-pkg',
        version: '1.0.0',
        dependencies: {
          '@types/foo': '^1.0.0',
        },
      }),
    },
    options: { dts: true },
  })

  expect(fileMap['index.d.mts']).toContain('from "foo/lib/token.mjs"')
  expect(fileMap['index.d.mts']).not.toContain('class Token')
})

test('failOnWarn', async (context) => {
  const files = {
    'index.ts': `import 'unresolved'`,
  }

  await expect(
    testBuild({
      context,
      files,
      options: {
        failOnWarn: true,
      },
    }),
  ).rejects.toThrow('Module not found')
})

describe('resolve dep subpath without exports field', () => {
  test('dep/file should resolve to dep/file.js', async (context) => {
    const node_modules = {
      'node_modules/my-dep/package.json': JSON.stringify({
        name: 'my-dep',
        version: '1.0.0',
        main: 'index.js',
      }),
      'node_modules/my-dep/index.js': `export const main = 1`,
      'node_modules/my-dep/functions/lt.js': `export const lt = () => {}`,
    }

    const { fileMap } = await testBuild({
      context,
      files: {
        ...node_modules,
        'index.ts': `export { lt } from 'my-dep/functions/lt'`,
        'package.json': JSON.stringify({
          name: 'test-pkg',
          version: '1.0.0',
          dependencies: { 'my-dep': '^1.0.0' },
        }),
      },
      options: {
        deps: { resolveDepSubpath: true },
      },
    })

    expect(fileMap['index.mjs']).toContain('my-dep/functions/lt.js')
  })

  test('resolveDepSubpath: false should preserve dep/file', async (context) => {
    const node_modules = {
      'node_modules/my-dep/package.json': JSON.stringify({
        name: 'my-dep',
        version: '1.0.0',
        main: 'index.js',
      }),
      'node_modules/my-dep/index.js': `export const main = 1`,
      'node_modules/my-dep/functions/lt.js': `export const lt = () => {}`,
    }

    const { fileMap } = await testBuild({
      context,
      files: {
        ...node_modules,
        'index.ts': `export { lt } from 'my-dep/functions/lt'`,
        'package.json': JSON.stringify({
          name: 'test-pkg',
          version: '1.0.0',
          dependencies: { 'my-dep': '^1.0.0' },
        }),
      },
      options: {
        deps: { resolveDepSubpath: false },
      },
    })

    expect(fileMap['index.mjs']).toMatch(/from ["']my-dep\/functions\/lt["']/)
    expect(fileMap['index.mjs']).not.toContain('my-dep/functions/lt.js')
  })

  test('dep/folder should resolve to dep/folder/index.js', async (context) => {
    const node_modules = {
      'node_modules/my-dep/package.json': JSON.stringify({
        name: 'my-dep',
        version: '1.0.0',
        main: 'index.js',
      }),
      'node_modules/my-dep/index.js': `export const main = 1`,
      'node_modules/my-dep/folder/index.js': `export const folder = 42`,
    }

    const { fileMap } = await testBuild({
      context,
      files: {
        ...node_modules,
        'index.ts': `export { folder } from 'my-dep/folder'`,
        'package.json': JSON.stringify({
          name: 'test-pkg',
          version: '1.0.0',
          dependencies: { 'my-dep': '^1.0.0' },
        }),
      },
      options: {
        deps: { resolveDepSubpath: true },
      },
    })

    expect(fileMap['index.mjs']).toContain('my-dep/folder/index.js')
  })

  test('each package is checked for exports separately', async (context) => {
    await testBuild({
      context,
      files: {
        'node_modules/my-dep/package.json': JSON.stringify({
          name: 'my-dep',
          main: 'index.js',
        }),
        'node_modules/my-dep/functions/lt.js': `export const lt = () => {}`,
        'node_modules/my-dep/functions/gt.js': `export const gt = () => {}`,
        'node_modules/with-exports/package.json': JSON.stringify({
          name: 'with-exports',
          exports: { './*': './dist/*.js' },
        }),
        'node_modules/with-exports/dist/a.js': `export const a = 1`,
        'node_modules/with-exports/dist/b.js': `export const b = 2`,
        'index.ts': `export * from './one'
export * from './two'`,
        'one.ts': `export { lt } from 'my-dep/functions/lt'
export { a } from 'with-exports/a'`,
        'two.ts': `export { gt } from 'my-dep/functions/gt'
export { b } from 'with-exports/b'`,
        'package.json': JSON.stringify({
          name: 'test-pkg',
          dependencies: { 'my-dep': '^1.0.0', 'with-exports': '^1.0.0' },
        }),
      },
      options: {
        deps: { resolveDepSubpath: true },
      },
    })
  })
})

describe('neverBundle: true', () => {
  const node_modules = {
    'node_modules/my-dep/package.json': JSON.stringify({
      name: 'my-dep',
      version: '1.0.0',
      main: 'index.js',
    }),
    'node_modules/my-dep/index.js': `export const main = 1`,
    'node_modules/my-dep/functions/lt.js': `export const lt = () => {}`,
  }

  test('externalizes all non-relative imports as written', async (context) => {
    const { fileMap } = await testBuild({
      context,
      files: {
        ...node_modules,
        'index.ts': `export { main } from 'my-dep'
export { lt } from 'my-dep/functions/lt'
export { local } from './local'`,
        'local.ts': `export const local = 1`,
      },
      options: {
        deps: { neverBundle: true },
      },
    })

    expect(fileMap['index.mjs']).toMatch(/from ["']my-dep["']/)
    // subpaths are not resolved, so they are preserved as written
    expect(fileMap['index.mjs']).toMatch(/from ["']my-dep\/functions\/lt["']/)
    expect(fileMap['index.mjs']).toContain('local = 1')
  })

  test('resolveDepSubpath resolves subpaths', async (context) => {
    const { fileMap } = await testBuild({
      context,
      files: {
        ...node_modules,
        'index.ts': `export { lt } from 'my-dep/functions/lt'`,
      },
      options: {
        deps: { neverBundle: true, resolveDepSubpath: true },
      },
    })

    expect(fileMap['index.mjs']).toContain('my-dep/functions/lt.js')
  })

  test('# subpath imports are resolved', async (context) => {
    const { fileMap } = await testBuild({
      context,
      files: {
        ...node_modules,
        'index.ts': `export { local } from '#local'
export { main } from '#dep'`,
        'local.ts': `export const local = 1`,
        'package.json': JSON.stringify({
          name: 'test-pkg',
          version: '1.0.0',
          imports: {
            '#local': './local.ts',
            '#dep': 'my-dep',
          },
        }),
      },
      options: {
        deps: { neverBundle: true },
      },
    })

    // maps to a local file → bundled
    expect(fileMap['index.mjs']).toContain('local = 1')
    // maps into node_modules → externalized with the original specifier
    expect(fileMap['index.mjs']).toMatch(/from ["']#dep["']/)
  })

  test('alwaysBundle opts dependencies back into the bundle', async (context) => {
    const { fileMap } = await testBuild({
      context,
      files: {
        ...node_modules,
        'index.ts': `export { main } from 'my-dep'
export { lt } from 'my-dep/functions/lt'`,
      },
      options: {
        deps: { neverBundle: true, alwaysBundle: ['my-dep'] },
      },
    })

    expect(fileMap['index.mjs']).toContain('main = 1')
    expect(fileMap['index.mjs']).toMatch(/from ["']my-dep\/functions\/lt["']/)
  })

  test('path aliases are resolved and bundled', async (context) => {
    const { fileMap } = await testBuild({
      context,
      files: {
        ...node_modules,
        'index.ts': `export { main } from 'my-dep'
export { foo } from '~/foo'`,
        'src/foo.ts': `export const foo = 1`,
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            paths: { '~/*': ['src/*'] },
          },
        }),
      },
      options: {
        tsconfig: 'tsconfig.json',
        deps: { neverBundle: true },
      },
    })

    expect(fileMap['index.mjs']).toContain('foo = 1')
    expect(fileMap['index.mjs']).toMatch(/from ["']my-dep["']/)
  })
})

test('.node file bundle', async (context) => {
  const files = {
    'index.ts': `
      const native = require('./binding.node')
      export { native }
    `,
    'binding.node': 'fake-native-addon-binary-content',
  }
  await testBuild({
    context,
    files,
  })
})
