import { readFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { exec } from 'tinyexec'
import { describe, expect, test } from 'vitest'
import { getTestDir, testBuild } from './utils.ts'

describe('issues', () => {
  test('#61', async (context) => {
    await testBuild({
      context,
      files: {
        'index.ts': `
      export * as debug from "debug"
      export * as foo from "~/foo"
      export * as bar from './bar'`,
        'src/foo.ts': `export const foo = 1`,
        'bar.ts': `export const bar = 2`,
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            paths: { '~/*': ['src/*'] },
          },
        }),
      },
      options: {
        deps: { neverBundle: true },
        target: 'es2022',
        platform: 'node',
        tsconfig: 'tsconfig.json',
      },
    })
  })

  test('#206', async (context) => {
    const { outputFiles } = await testBuild({
      context,
      fixture: 'issue-206',
      cwd: 'packages/pkg2',
      options: {
        entry: 'src/index.ts',
        outDir: 'dist',
        dts: true,
      },
      beforeBuild: async () => {
        await exec('pnpm', ['install', '--prefer-offline'], {
          nodeOptions: {
            stdio: ['ignore', 'ignore', 'inherit'],
          },
        })
      },
    })
    expect(outputFiles.toSorted()).toEqual(['index.d.mts', 'index.mjs'])
  })

  test('#221', async (context) => {
    await testBuild({
      context,
      files: {
        'index.ts': `export { versions } from 'node:process';`,
      },
      options: {
        nodeProtocol: 'strip',
        deps: { neverBundle: true },
      },
    })
  })

  test('#286', async (context) => {
    await testBuild({
      context,
      files: {
        'src/dom/dom.ts': `export const dom = 1`,
        'src/node/node.ts': `export const node = 2`,
        'tsconfig.json': JSON.stringify({
          references: [
            { path: './tsconfig.node.json' },
            { path: './tsconfig.dom.json' },
          ],
          include: [],
        }),
        'tsconfig.node.json': JSON.stringify({
          compilerOptions: {
            outDir: 'temp/tsc/node',
            composite: true,
          },
          include: ['src/node/**/*.ts'],
        }),
        'tsconfig.dom.json': JSON.stringify({
          compilerOptions: {
            outDir: 'temp/tsc/dom',
            composite: true,
          },
          include: ['src/dom/**/*.ts'],
        }),
      },
      options: {
        entry: ['src/dom/dom.ts', 'src/node/node.ts'],
        tsconfig: 'tsconfig.json',
        dts: {
          tsc: { build: true },
        },
      },
    })
  })

  test('#566', async (context) => {
    const { testDir } = await testBuild({
      context,
      files: {
        'src/index.browser.ts': `export const platform = 'browser'`,
        'src/index.node.ts': `export const platform = 'node'`,
        'tsdown.config.ts': `
          export default [
            {
              entry: './src/index.browser.ts',
              format: 'es',
              exports: true,
              hash: false,
              platform: 'browser',
            },
            {
              entry: './src/index.node.ts',
              format: 'cjs',
              exports: true,
              hash: false,
              platform: 'node',
            },
          ]
        `,
        'package.json': JSON.stringify({
          name: 'issue-566',
          version: '1.0.0',
        }),
        'tsconfig.json': JSON.stringify({
          compilerOptions: { moduleResolution: 'bundler' },
        }),
      },
      options: {
        entry: undefined,
        config: 'tsdown.config.ts',
        dts: false,
      },
      expectPattern: '**/*.{js,cjs,d.mts}',
    })

    const pkg = JSON.parse(
      await readFile(path.join(testDir, 'package.json'), 'utf8'),
    )
    expect(pkg.main).toBe('./dist/index.node.cjs')
    expect(pkg.module).toBe('./dist/index.browser.mjs')
    expect(pkg.exports).toEqual({
      '.': {
        import: './dist/index.browser.mjs',
        require: './dist/index.node.cjs',
      },
      './package.json': './package.json',
    })
  })

  test.fails('#668', async (context) => {
    const { outputFiles, fileMap } = await testBuild({
      context,
      files: {
        'shared.css': `.class-shared { color: red; }`,
        'entry1.css': `@import './shared.css'; .class-entry1 { color: red; }`,
        'entry2.css': `@import './shared.css'; .class-entry2 { color: red; }`,
      },
      options: {
        entry: ['entry1.css', 'entry2.css'],
      },
      snapshot: false,
    })
    expect(outputFiles).toContain('entry1.css')
    expect(outputFiles).toContain('entry2.css')
    expect(fileMap['entry1.css']).toContain('class-entry1')
    expect(fileMap['entry2.css']).toContain('class-entry2')
    expect(fileMap['entry1.css']).toContain('class-shared')
    expect(fileMap['entry2.css']).toContain('class-shared')
  })

  test('#800', async (context) => {
    const Vue = (await import('unplugin-vue/rolldown')).default
    const { outputFiles, fileMap } = await testBuild({
      context,
      files: {
        'index.ts': `export { default as MyButton } from './MyButton.vue'`,
        'MyButton.vue': `<template><button class="btn">Click</button></template>\n<style>\n.btn { color: red; }\n</style>`,
      },
      options: {
        plugins: [Vue({ isProduction: true })],
        deps: { neverBundle: true },
      },
    })
    expect(outputFiles).toContain('index.mjs')
    expect(outputFiles).toContain('style.css')
    expect(fileMap['style.css']).toContain('.btn')
  })

  test('#848', async (context) => {
    const Vue = (await import('unplugin-vue/rolldown')).default
    const { outputFiles, fileMap } = await testBuild({
      context,
      files: {
        'index.ts': `export { default as App } from './App.vue'`,
        'App.vue': `<template><button>Click</button></template>
<style lang="scss">
@mixin mybtn {
  padding: 10px 20px;
  border: 1px solid #ccc;
  border-radius: 5px;
}
button {
  @include mybtn;
  font-size: 1.2em;
}
</style>`,
      },
      options: {
        plugins: [Vue({ isProduction: true })],
        deps: { neverBundle: true },
      },
    })
    expect(outputFiles).toContain('style.css')
    const css = fileMap['style.css']
    expect(css).toContain('padding')
    expect(css).toContain('border-radius')
    expect(css).not.toContain('@mixin')
    expect(css).not.toContain('@include')
  })

  test('#837', async (context) => {
    const Vue = (await import('unplugin-vue/rolldown')).default
    const { outputFiles, fileMap } = await testBuild({
      context,
      files: {
        'index.ts': `export { default as MyButton } from './MyButton.vue'`,
        'MyButton.vue': `<template><button class="btn">Click</button></template>
<style scoped>
.btn { color: red; }
</style>`,
      },
      options: {
        plugins: [Vue({ isProduction: true })],
        deps: { neverBundle: true },
      },
    })
    expect(outputFiles).toContain('index.mjs')
    expect(outputFiles).toContain('style.css')
    const css = fileMap['style.css']
    expect(css).toContain('.btn')
    expect(css).toMatch(/\[data-v-[\da-f]+\]/)
  })

  test('#916', async (context) => {
    const Vue = (await import('unplugin-vue/rolldown')).default
    const { outputFiles, fileMap } = await testBuild({
      context,
      files: {
        'index.ts': `export { default as MyButton } from './MyButton.vue'`,
        'MyButton.vue': `<template><button :class="$style.btn">Click</button></template>
<style module>
.btn { color: red; }
</style>`,
      },
      options: {
        plugins: [Vue({ isProduction: true })],
        deps: { neverBundle: true },
        css: { modules: { generateScopedName: 'mod_[local]' } },
      },
    })
    expect(outputFiles).toContain('index.mjs')
    expect(outputFiles).toContain('style.css')
    expect(fileMap['style.css']).toContain('.mod_btn')
    expect(fileMap['index.mjs']).toContain('mod_btn')
  })

  test('#942 keeps split entries independent', async (context) => {
    const { outputDir } = await testBuild({
      context,
      files: {
        'a.ts': `
          import adapter from './adapter.cjs'
          export { load } from './shared'
          console.log(adapter)
        `,
        'adapter.cjs': `module.exports = 'entry a loaded'`,
        'b.ts': `export { load } from './shared'`,
        'shared.ts': `export const load = () => import('./content')`,
        'content.ts': `export const value = 'content'`,
        'c.ts': `import { value } from './content'; console.log(value)`,
      },
      options: {
        entry: ['a.ts', 'b.ts', 'c.ts'],
        platform: 'neutral',
        fixedExtension: true,
      },
      snapshot: false,
    })
    const { stdout } = await exec(
      process.execPath,
      [path.join(outputDir, 'c.mjs')],
      {
        throwOnError: true,
      },
    )
    expect(stdout.trim()).toBe('content')
  })

  test('#1133 composes CSS modules from Vue single-file components', async (context) => {
    const Vue = (await import('unplugin-vue/rolldown')).default
    const { outputDir } = await testBuild({
      context,
      snapshot: false,
      files: {
        'index.ts': `export { default as MyButton } from './components/MyButton.vue'`,
        'components/MyButton.vue': `<template><button :class="$style.btn">Click</button></template>
<style module>
.btn { composes: reset from "../styles/reset.module.css"; color: red; }
</style>`,
        'styles/reset.module.css': `.reset { border: 0; }`,
      },
      options: {
        plugins: [Vue({ isProduction: true })],
        deps: { neverBundle: true },
        css: { modules: { generateScopedName: 'mod_[local]' } },
      },
    })
    const js = await readFile(path.join(outputDir, 'index.mjs'), 'utf8')
    const css = await readFile(path.join(outputDir, 'style.css'), 'utf8')
    expect(js).toContain('mod_btn mod_reset')
    expect(css).toMatch(/\.mod_reset\s*\{\s*border: 0;/)
  })

  test('#1133 composes CSS modules from Sass modules', async (context) => {
    const Vue = (await import('unplugin-vue/rolldown')).default
    const { outputDir } = await testBuild({
      context,
      snapshot: false,
      files: {
        'index.ts': `export { default as MyButton } from './MyButton.vue'
export { default as plain } from './plain.module.sass'`,
        'MyButton.vue': `<template><button :class="$style.btn">Click</button></template>
<style module lang="scss">
$color: red;
.btn { composes: reset from "./reset.module.css"; color: $color; }
</style>`,
        'plain.module.sass': `$color: blue
.plain
  composes: reset from "./reset.module.css"
  color: $color
`,
        'reset.module.css': `.reset { border: 0; }`,
      },
      options: {
        plugins: [Vue({ isProduction: true })],
        deps: { neverBundle: true },
        css: { modules: { generateScopedName: 'mod_[local]' } },
      },
    })
    const js = await readFile(path.join(outputDir, 'index.mjs'), 'utf8')
    const css = await readFile(path.join(outputDir, 'style.css'), 'utf8')
    expect(js).toContain('mod_btn mod_reset')
    expect(js).toContain('mod_plain mod_reset')
    expect(css).toMatch(/\.mod_reset\s*\{\s*border: 0;/)
  })

  test.for(['lightningcss', 'postcss'] as const)(
    '#1095 (%s)',
    async (transformer, context) => {
      const Vue = (await import('unplugin-vue/rolldown')).default
      // A relative `src` gets an empty scope id in unplugin-vue 8.0.0 (unplugin/unplugin-vue#202)
      const btn = path.join(getTestDir(context.task), 'Button.css')
      const { outputDir } = await testBuild({
        context,
        files: {
          'index.ts': `export { default as MyButton } from './Button.vue'`,
          'Button.vue': `<template><button class="btn">Click</button></template>\n<style src="${btn}" scoped />`,
          'Button.css': `@import './base.css';\n.btn { color: red; }`,
          'base.css': `.base { margin: 0; }`,
        },
        options: {
          plugins: [Vue({ isProduction: true })],
          deps: { neverBundle: true },
          css: { transformer, inject: true, splitting: true },
        },
        snapshot: false,
      })
      const js = await readFile(path.join(outputDir, 'index.mjs'), 'utf8')
      const css = await readFile(path.join(outputDir, 'index.css'), 'utf8')
      const scopeId = /__scopeId", "(data-v-[\da-f]+)/.exec(js)?.[1]
      expect(scopeId).toBeDefined()
      expect(css).toContain(`.btn[${scopeId}]`)
      // `@import` is inlined before Vue's scoped transform, so imported rules are scoped too
      expect(css).toContain(`.base[${scopeId}]`)
      expect(css).not.toContain('@import')
      expect(js).toContain(`import "./index.css"`)
    },
  )

  test('#772', async (context) => {
    const { fileMap, outputFiles } = await testBuild({
      context,
      files: {
        'index.ts': `import { randomUUID } from 'node:crypto'\nimport { resolve } from 'node:path'\nexport const id = randomUUID()\nexport const dir = resolve('.')`,
        'crypto-polyfill.ts': `export function randomUUID() { return 'polyfill-uuid' }`,
        'path-polyfill.ts': `export function resolve(...args: string[]) { return args.join('/') }`,
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            paths: { crypto: ['./crypto-polyfill'] },
          },
        }),
      },
      options: {
        nodeProtocol: 'strip',
        alias: { path: './path-polyfill' },
        tsconfig: 'tsconfig.json',
      },
    })
    expect(outputFiles).toContain('index.mjs')
    expect(fileMap['index.mjs']).toContain('args.join')
    expect(fileMap['index.mjs']).not.toMatch(/from ['"]path['"]/)
    expect(fileMap['index.mjs']).toContain('polyfill-uuid')
    expect(fileMap['index.mjs']).not.toMatch(/from ['"]crypto['"]/)
  })
})
