import { describe, expect, test } from 'vitest'
import {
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

describe('hoistImports layer order', () => {
  const theme = '@import "pkg/css" layer(theme);\n'

  test.each([
    [
      'a named block',
      ['@layer base { .box { color: red } }\n', theme],
      `@layer base, theme;\n${theme}@layer base { .box { color: red } }\n`,
    ],
    [
      'a block before an import without a layer',
      ['@layer base {}\n', '@import "pkg/css";\n', '@layer app {}\n'],
      '@layer base;\n@import "pkg/css";\n@layer base {}\n@layer app {}\n',
    ],
    [
      'a layer list',
      ['.a {}\n@layer a, b;\n.b {}\n', theme],
      `@layer a, b, theme;\n${theme}.a {}\n@layer a, b;\n.b {}\n`,
    ],
    [
      'nested layers',
      [
        '.a {}\n@layer app.forms, a.b;\n@layer app { @layer base, forms }\n',
        theme,
      ],
      `@layer app.forms, a.b, app, app.base, theme;\n${theme}.a {}\n@layer app.forms, a.b;\n@layer app { @layer base, forms }\n`,
    ],
    [
      'layers in style rules',
      ['.a { @layer base { color: red } }\n', theme],
      `@layer base, theme;\n${theme}.a { @layer base { color: red } }\n`,
    ],
    [
      'layers next to apparent ones in strings and comments',
      [
        '/* @layer a; */\n.a { content: "@layer b;" }\n@layer /* c, */ d {}\n',
        theme,
      ],
      `@layer d, theme;\n${theme}/* @layer a; */\n.a { content: "@layer b;" }\n@layer /* c, */ d {}\n`,
    ],
    [
      'layers below `@charset`',
      ['@charset "utf-8";\n@layer base {}\n', theme],
      `@charset "utf-8";\n@layer base, theme;\n${theme}@layer base {}\n`,
    ],
    [
      'layers with those of the imports before',
      [
        '@layer reset;\n@import "a.css" layer(a);\n@layer base {}\n',
        '@import url("b.css") layer(a);\n.b {}\n',
        '@IMPORT url(c;{.css)LAYER(c);@layer/**/app{}',
        theme,
      ],
      `@layer reset;\n@layer a, base, c, app, theme;\n@import "a.css" layer(a);\n@import url("b.css") layer(a);\n@IMPORT url(c;{.css)LAYER(c);${theme}@layer base {}\n.b {}\n@layer/**/app{}\n`,
    ],
    [
      'layers after an import in a block',
      ['.a { @import "a.css"; }\n@layer base {}\n', theme],
      `@layer base, theme;\n${theme}.a { @import "a.css"; }\n@layer base {}\n`,
    ],
    [
      'layers before an anonymous layer',
      ['@layer base {}\n@layer {}\n@layer app {}\n', theme],
      `@layer base;\n${theme}@layer base {}\n@layer {}\n@layer app {}\n`,
    ],
    [
      'layers before an import without a layer',
      ['@layer a {}\n', '@import "a.css";\n@layer b {}\n', theme],
      `@layer a;\n@import "a.css";\n${theme}@layer a {}\n@layer b {}\n`,
    ],
    [
      'sublayers of a layer declared before its import',
      ['@layer base, theme;\n@layer theme.a {}\n', theme],
      `@layer base, theme;\n@layer theme.a;\n${theme}@layer theme.a {}\n`,
    ],
    [
      'layers above layer statements with another order',
      ['@layer base {}\n', `@layer theme, base;\n${theme}`],
      `@layer base, theme;\n@layer theme, base;\n${theme}@layer base {}\n`,
    ],
  ])('declares %s', (_, codes, expected) => {
    expect(hoistImports(joinCss(codes))).toBe(expected)
  })

  test.each([
    [
      'the layer order declared at the top',
      [
        '@layer base, theme;\n@layer base { @layer a {} }\n@layer app {}\n',
        theme,
      ],
      `@layer base, theme;\n${theme}@layer base { @layer a {} }\n@layer app {}\n`,
    ],
    [
      'the layer order declared before the import',
      ['@layer base { @layer a {} }\n', `@layer base, theme;\n${theme}`],
      `@layer base, theme;\n${theme}@layer base { @layer a {} }\n`,
    ],
    [
      'layers after an anonymous layer',
      ['@layer { @layer a {} }\n@layer base {}\n', theme],
      `${theme}@layer { @layer a {} }\n@layer base {}\n`,
    ],
    [
      'layers in and after conditional rules',
      ['@media print { @layer print {} }\n@layer base {}\n', theme],
      `${theme}@media print { @layer print {} }\n@layer base {}\n`,
    ],
    [
      'layers with escapes',
      ['@layer a\\,b {}\n', theme],
      `${theme}@layer a\\,b {}\n`,
    ],
    [
      'layers after an import without a layer',
      ['@import "a.css";\n@layer base {}\n', theme],
      `@import "a.css";\n${theme}@layer base {}\n`,
    ],
    [
      'layers after an import with an anonymous layer',
      ['@import "a.css" layer;\n@layer base {}\n', theme],
      `@import "a.css" layer;\n${theme}@layer base {}\n`,
    ],
    [
      'layers after an import with conditions',
      ['@import "a.css" layer(a) screen;\n@layer base {}\n', theme],
      `@import "a.css" layer(a) screen;\n${theme}@layer base {}\n`,
    ],
    [
      'sublayers of an imported layer',
      ['@import "a.css" layer(base);\n@layer base { @layer a {} }\n', theme],
      `@import "a.css" layer(base);\n${theme}@layer base { @layer a {} }\n`,
    ],
  ])('keeps %s', (_, codes, expected) => {
    expect(hoistImports(joinCss(codes))).toBe(expected)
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
