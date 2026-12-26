import { describe, expect, test } from 'vitest'
import {
  cssChunkImportRE,
  getCleanId,
  hoistImports,
  joinCss,
  shouldSkipTransform,
  toCssFileName,
} from './utils.ts'

describe('toCssFileName', () => {
  test.each([
    ['index.mjs', 'index.css'],
    ['foo/bar.cjs', 'foo/bar.css'],
    ['card.module.cjs', 'card.css'],
    // Chunks of preserved modules keep non-JS extensions in `[name]`
    ['card.css.cjs', 'card.css'],
    ['card.scss.mjs', 'card.css'],
    ['card.module.css.js', 'card.css'],
  ])('%s -> %s', (input, expected) => {
    expect(toCssFileName(input)).toBe(expected)
  })
})

describe('cssChunkImportRE', () => {
  const rewrite = (
    code: string,
    format: Parameters<typeof cssChunkImportRE>[1],
  ) =>
    code.replace(
      cssChunkImportRE('shared-a.b.cjs', format),
      '$1./shared-a.b.css$2',
    )

  test.each([
    ['import "./shared-a.b.cjs";', 'es', 'import "./shared-a.b.css";'],
    ['require("./shared-a.b.cjs");', 'cjs', 'require("./shared-a.b.css");'],
    ["require('./shared-a.b.cjs'),", 'cjs', "require('./shared-a.b.css'),"],
    ['require(`./shared-a.b.cjs`);', 'cjs', 'require(`./shared-a.b.css`);'],
    ['require("./shared-a.b.cjs");', 'umd', 'require("./shared-a.b.css");'],
    // ESM output only matches import statements, and vice versa
    ['require("./shared-a.b.cjs");', 'es', 'require("./shared-a.b.cjs");'],
    ['import "./shared-a.b.cjs";', 'cjs', 'import "./shared-a.b.cjs";'],
    // Only matches the whole file name
    [
      'require("./my-shared-a.b.cjs");',
      'cjs',
      'require("./my-shared-a.b.cjs");',
    ],
    // `.` in the file name is escaped
    ['require("./shared-aXb.cjs");', 'cjs', 'require("./shared-aXb.cjs");'],
  ] as const)('%s (%s)', (code, format, expected) => {
    expect(rewrite(code, format)).toBe(expected)
  })
})

describe('hoistImports', () => {
  test('keeps the order of imports and layer statements across blocks', () => {
    const head = '@charset "utf-8";@layer a,b;@import "first";'
    const nested = '@layer b,c;@import "second" layer(c);'
    const rules = '@layer a{.a{color:red}}'
    expect(hoistImports(`${head}${rules}${nested}.b{}@import "third";`)).toBe(
      `${head}${nested}@import "third";${rules}.b{}`,
    )
  })

  test('ignores apparent rule boundaries in strings and comments', () => {
    const css = `@import "first";.a{content:"}@import 'text';"}/*! }@import "comment"; */`
    expect(hoistImports(css)).toBe(css)
  })
})

describe('hoistImports with joinCss', () => {
  test.each([
    [
      'imports above the rules of the files before',
      ['.a {}\n', '@import "a.css";\n.b {}\n'],
      '@import "a.css";\n.a {}\n.b {}\n',
    ],
    [
      'imports below the imports of the files before',
      ['@import "a.css";\n.a {}\n', '@import "b.css" print;\n.b {}\n'],
      '@import "a.css";\n@import "b.css" print;\n.a {}\n.b {}\n',
    ],
    [
      'imports below `@charset`',
      ['@charset "utf-8";\n.a {}\n', '@import "a.css";\n.b {}\n'],
      '@charset "utf-8";\n@import "a.css";\n.a {}\n.b {}\n',
    ],
    [
      'imports with the `@layer` statements before them',
      ['.a {}\n', '@layer a, b;\n@import "a.css" layer(b);\n.b {}\n'],
      '@layer a, b;\n@import "a.css" layer(b);\n.a {}\n.b {}\n',
    ],
    [
      'imports with semicolons in quotes and `url()`',
      ['.a {}\n', '@import url(a\\);b);\n@import "a;b";\n.b {}\n'],
      '@import url(a\\);b);\n@import "a;b";\n.a {}\n.b {}\n',
    ],
    [
      'imports with delimiters in comments',
      [
        '.a {}\n',
        '@import "a.css" /* a; */;\n@import url(b/c) /* { */;\n.b {}\n',
      ],
      '@import "a.css" /* a; */;\n@import url(b/c) /* { */;\n.a {}\n.b {}\n',
    ],
    [
      'imports without a final semicolon',
      ['.a {}\n', '@import "a.css"', '@import "b.css"\n', '.b {}\n'],
      '@import "a.css";\n@import "b.css";\n.a {}\n.b {}\n',
    ],
  ])('hoists %s', (_, codes, expected) => {
    expect(hoistImports(joinCss(codes))).toBe(expected)
  })

  test.each([
    ['files without imports', ['.a {}\n', '@layer b, a;\n.b {}\n']],
    [
      'commented imports',
      ['.a {}\n', '/* @import "a.css"; */\n@layer b, a;\n.b {}\n'],
    ],
    ['imports in strings', ['.a {}\n', '.b { content: "; @import \'a\';" }\n']],
  ])('keeps %s', (_, codes) => {
    expect(hoistImports(joinCss(codes))).toBe(codes.join(''))
  })
})

describe('shouldSkipTransform', () => {
  test.each([
    '/a/foo.css',
    '/a/foo.css?inline',
    '/a/foo.scss?inline',
    '/a/Comp.vue?vue&type=style&index=0&lang.css',
    '/a/Comp.vue?vue&type=style&index=0&lang.scss',
    '/a/Button.css?vue&type=style&index=0&src=abc&scoped=abc&lang.css',
    '/a/Button.scss?vue&type=style&index=0&src=true&lang.scss',
    '/a/B.module.css?vue&type=style&index=0&src=true&lang.module.css',
  ])('processes %s', (id) => {
    expect(shouldSkipTransform(id, getCleanId(id))).toBe(false)
  })

  test.each([
    '/a/foo.css?raw',
    '/a/foo.css?url',
    '/a/foo.css?bytes',
    '/a/foo.css?worker',
    '/a/foo.css?v=123',
    '/a/foo.css?raw&lang.css',
  ])('skips %s', (id) => {
    expect(shouldSkipTransform(id, getCleanId(id))).toBe(true)
  })
})
