import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { build } from '../src/build.ts'
import { loadConfigFile } from '../src/config/file.ts'
import {
  resolveConfig as _resolveConfig,
  type InlineConfig,
} from '../src/config/index.ts'
import { resolveWorkspace } from '../src/config/workspace.ts'
import { flattenPlugins } from '../src/features/plugin.ts'
import { slash } from '../src/utils/general.ts'
import { testBuild, writeFixtures } from './utils.ts'

const watch = {
  restart: () => Promise.reject(),
  close: () => Promise.reject(),
}
const resolveConfig = (config: InlineConfig) => _resolveConfig(config, watch)

describe('workspace', () => {
  test('basic', async (context) => {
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
    await testBuild({
      context,
      files,
      options: { workspace: true, entry: ['src/index.ts'] },
      expectDir: '..',
      expectPattern: '**/dist',
    })
  })

  test('package with an entry for one format', async (context) => {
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

  test('includes the root package', async (context) => {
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
    expect(fileMap['dist/index.mjs']).toContain('"original-suffix"')
    expect(fileMap['packages/foo/dist/index.mjs']).toContain(
      '"original-suffix"',
    )
  })

  test('root package with its own config file', async (context) => {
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

  test('packages share the root config function', async (context) => {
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
        export default (_, { rootConfig }) =>
          rootConfig
            ? { entry: ['src/main.ts'], plugins: [packageName] }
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
      // vitest caches natively imported modules; `unrun` loads the file
      // again for each package, as the native loader does outside vitest.
      options: { config: true, configLoader: 'unrun', entry: undefined },
      expectDir: '..',
      expectPattern: '**/dist',
    })
    expect(outputFiles).toEqual([
      'packages/bar/dist/main.mjs',
      'packages/foo/dist/main.mjs',
    ])
    expect(fileMap['packages/bar/dist/main.mjs']).toContain('"original-bar"')
    expect(fileMap['packages/foo/dist/main.mjs']).toContain('"original-foo"')
  })

  test('shared config file builds in the package directory', async (context) => {
    const files = {
      'package.json': JSON.stringify({ name: 'workspace-root' }),
      'configs/shared.config.ts': `
        export default {
          entry: ['src/index.ts'],
        }
      `,
      'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
      'packages/foo/src/index.ts': `export default 'foo'`,
      'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
      'packages/bar/src/index.ts': `export default 'bar'`,
    }
    const { outputFiles } = await testBuild({
      context,
      files,
      options: {
        workspace: {
          include: ['packages/*'],
          config: 'configs/shared.config.ts',
        },
        entry: undefined,
      },
      expectDir: '..',
      expectPattern: '**/dist',
    })
    expect(outputFiles).toEqual([
      'packages/bar/dist/index.mjs',
      'packages/foo/dist/index.mjs',
    ])
  })

  test('root package from the root config function', async (context) => {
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
    expect(fileMap['dist/main.mjs']).toContain('"original-suffix"')
    expect(fileMap['packages/foo/dist/main.mjs']).toContain('"original-suffix"')
  })

  test('a plugin pushed for one package does not reach others', async (context) => {
    const files = {
      'package.json': JSON.stringify({ name: 'workspace-root' }),
      'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
      'packages/foo/src/main.ts': `export default 'original'`,
      'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
      'packages/bar/src/main.ts': `export default 'original'`,
    }
    const { fileMap } = await testBuild({
      context,
      files,
      options: {
        workspace: ['packages/*'],
        entry: ['src/main.ts'],
        plugins: [
          {
            name: 'push',
            tsdownConfig(config) {
              if (!config.cwd?.endsWith('foo')) return
              ;(config.plugins as any[]).push({
                name: 'suffix',
                transform: (code: string) =>
                  code.replace('original', 'original-foo'),
              })
            },
          },
        ],
      },
      expectDir: '..',
      expectPattern: '**/dist',
    })
    expect(fileMap['packages/foo/dist/main.mjs']).toContain('"original-foo"')
    expect(fileMap['packages/bar/dist/main.mjs']).toContain('"original"')
  })

  test('config: false', async (context) => {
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

  test('resolveWorkspace reuses the root config file', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'package.json': JSON.stringify({ name: 'workspace-root' }),
      'tsdown.config.ts': `
        export default {
          workspace: ['.'],
          entry: ['src/index.ts'],
          plugins: [{ name: 'root' }],
        }
      `,
    })
    // `unrun` imports the file again, so a second load would create new
    // plugin objects instead of hitting the vitest module cache.
    const inlineConfig: InlineConfig = { cwd: testDir, configLoader: 'unrun' }
    const ctx = { ci: false, watch }
    const root = await loadConfigFile(inlineConfig, ctx)
    const { configs } = await resolveWorkspace(
      root.configs[0],
      inlineConfig,
      ctx,
      { deps: root.deps, configFile: root },
    )

    expect(configs).toHaveLength(1)
    const plugins = await flattenPlugins(configs[0].plugins)
    expect(plugins.map(({ name }) => name)).toEqual(['root'])
  })

  test('package plugins dedup against the merged root plugins', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'package.json': JSON.stringify({ name: 'workspace' }),
      'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
      'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
    })
    const a = { name: 'a' }
    const b = { name: 'b' }
    const { configs } = await resolveWorkspace(
      {
        cwd: testDir,
        entry: ['index.ts'],
        workspace: ['packages/*'],
        plugins: [a, Promise.resolve(b)],
      },
      {},
      { ci: false, watch },
      {
        loadConfig(inlineConfig, { rootConfig }) {
          // removing `b` from the root must not drop it from the package
          if (inlineConfig.cwd!.endsWith('foo')) {
            ;(rootConfig!.plugins as unknown[]).pop()
          }
          return { configs: [{ plugins: [Promise.resolve(a), b] }] }
        },
      },
    )

    const names = await Promise.all(
      configs.map(async (config) =>
        (await flattenPlugins(config.plugins)).map(({ name }) => name),
      ),
    )
    expect(names.toSorted()).toEqual([
      ['a', 'b'],
      ['a', 'b'],
    ])
  })

  test('custom package config loader', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'package.json': JSON.stringify({ name: 'workspace' }),
      'packages/foo/package.json': JSON.stringify({ name: 'foo' }),
      'packages/foo/tsdown.config.ts': `
        export default {
          entry: ['src/ignored.ts'],
        }
      `,
      'packages/bar/package.json': JSON.stringify({ name: 'bar' }),
      'packages/baz/package.json': JSON.stringify({ name: 'baz' }),
    })
    const relative = (cwd = '') => slash(path.relative(testDir, cwd))

    const loaded: string[] = []
    const { configs, deps } = await resolveWorkspace(
      { cwd: testDir, workspace: ['.', 'packages/*'] },
      {},
      { ci: false, watch },
      {
        deps: new Set(['root.config.ts']),
        loadConfig(inlineConfig) {
          const cwd = relative(inlineConfig.cwd)
          loaded.push(cwd)
          if (cwd === '') return { configs: [{ entry: ['src/index.ts'] }] }
          if (cwd === 'packages/bar') return { configs: [] }
          // skipped, no entry
          if (cwd === 'packages/baz') return { configs: [{}] }
          return {
            configs: [{ entry: ['src/main.ts'] }],
            deps: new Set([`${cwd}/package.config.ts`]),
          }
        },
      },
    )

    expect(loaded.toSorted()).toEqual([
      '',
      'packages/bar',
      'packages/baz',
      'packages/foo',
    ])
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

  // #880
  test('rebuilds dependents in watch mode', async (context) => {
    const tsconfig = JSON.stringify({
      compilerOptions: { module: 'esnext', moduleResolution: 'bundler' },
    })
    const { testDir } = await writeFixtures(context, {
      'packages/bundled/src/index.ts': `export { value } from 'lib'`,
      'packages/bundled/tsconfig.json': tsconfig,
      'packages/bundled/package.json': JSON.stringify({
        name: 'bundled',
        devDependencies: { lib: 'workspace:*' },
      }),
      'packages/external/src/index.ts': `import { value } from 'lib'\nexport const copy = value`,
      'packages/external/tsconfig.json': tsconfig,
      'packages/external/package.json': JSON.stringify({
        name: 'external',
        dependencies: { lib: 'workspace:*' },
      }),
      'packages/lib/src/index.ts': `export const value = 'foo'`,
      'packages/lib/tsconfig.json': tsconfig,
      'packages/lib/package.json': JSON.stringify({
        name: 'lib',
        exports: { types: './dist/index.d.mts', default: './dist/index.mjs' },
      }),
    })
    const resolve = (file: string) => path.resolve(testDir, 'packages', file)
    for (const pkg of ['bundled', 'external']) {
      await mkdir(resolve(`${pkg}/node_modules`))
      await symlink(
        resolve('lib'),
        resolve(`${pkg}/node_modules/lib`),
        'junction',
      )
    }

    const handle = await build({
      cwd: testDir,
      config: false,
      workspace: true,
      entry: 'src/index.ts',
      dts: true,
      logLevel: 'silent',
      watch: true,
    })
    const expectOutputs = (value: string) =>
      vi.waitFor(
        async () => {
          expect(
            await readFile(resolve('bundled/dist/index.mjs'), 'utf8'),
          ).toContain(`const value = "${value}"`)
          expect(
            await readFile(resolve('external/dist/index.d.mts'), 'utf8'),
          ).toContain(`const copy = "${value}"`)
        },
        { timeout: 10_000 },
      )

    try {
      await expectOutputs('foo')
      await writeFile(resolve('lib/src/index.ts'), `export const value = 'bar'`)
      await expectOutputs('bar')
    } finally {
      await handle.watch.close()
    }
  }, 30_000)
})
