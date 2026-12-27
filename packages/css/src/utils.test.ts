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
    const head = '@charset "utf-8";@layer a,b;'
    const nested = '@layer b,c;'
    const imports = ['@import "first";', '@import "second" layer(c);']
    const rules = '@layer a{.a{color:red}}'
    expect(
      hoistImports(
        `${head}${imports[0]}${rules}${nested}${imports[1]}.b{}@import "third";`,
      ),
    ).toBe(`${head}${nested}${imports.join('')}@import "third";${rules}.b{}`)
  })

  test('ignores apparent rule boundaries in strings and comments', () => {
    const css = `@import "first";.a{content:"}@import 'text';"}/*! }@import "comment"; */`
    expect(hoistImports(css)).toBe(css)
  })

  test.each([
    ['@import "x" layer(a);', 'a'],
    [`@import 'x' layer(a);`, 'a'],
    ['@import url(x) layer(a);', 'a'],
    ['@import url( "x" ) layer( a );', 'a'],
    [`@import url('x')layer(a);`, 'a'],
    ['@IMPORT URL(x) LAYER(A);', 'A'],
    ['@import "x" layer(a.b) supports(display: grid) print;', 'a.b'],
    [String.raw`@import "x" layer(a\));`, String.raw`a\)`],
    ['/* @import "y" layer(b); */ @import "x" layer(a);', 'a'],
    ['@import/* ) */"x"/* layer(b) */layer(/* ) */a/* b */)/* c */;', 'a'],
    ['@import "layer(b)" layer(a);', 'a'],
    [String.raw`@import url(x?layer\(b\)) layer(a);`, 'a'],
  ])('declares the layer of %s', (rule, layer) => {
    expect(hoistImports(`${rule}@layer z;@import "last";`)).toBe(
      `@layer ${layer};\n@layer z;${rule}@import "last";`,
    )
  })

  test.each([
    '@import "x";',
    '@import "x" layer;',
    '@import "x" layer print;',
    '@import "x" layer( );',
    '@import "x layer(b)";',
    `@import 'x" layer(b)';`,
    '@import url("x layer(b)");',
    String.raw`@import url(layer\(b\));`,
    '@import "x" /* layer(b) */;',
    '/* "x" layer(b) */ @import "x";',
    '@import "x" supports(selector(layer(b)));',
  ])('declares no layer for %s', (rule) => {
    expect(hoistImports(`${rule}@layer z;@import "last";`)).toBe(
      `@layer z;${rule}@import "last";`,
    )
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
      'imports above the `@layer` statements between them',
      [
        '@import "a.css" layer(a);\n.a {}\n',
        '@layer reset, b;\n@import "b.css" layer(b);\n.b {}\n',
      ],
      '@layer a;\n@layer reset, b;\n@import "a.css" layer(a);\n@import "b.css" layer(b);\n.a {}\n.b {}\n',
    ],
    [
      'multiple `@layer` statements in the order of the layers',
      [
        '@import "a.css" layer(a);\n@import "b.css" layer(b);\n@import "a2.css" layer(a);\n',
        '@layer c;\n@layer d;\n@import "e.css" layer(e);\n',
        '@layer f;\n@import "g.css" layer(g);\n',
      ],
      '@layer a, b;\n@layer c;\n@layer d;\n@layer e;\n@layer f;\n@import "a.css" layer(a);\n@import "b.css" layer(b);\n@import "a2.css" layer(a);\n@import "e.css" layer(e);\n@import "g.css" layer(g);\n',
    ],
    [
      'imports but not the `@layer` statements after the last one',
      [
        '@import "a.css" layer(a);\n@layer b;\n.a {}\n',
        '@import "c.css" layer(b);\n@layer d;\n.b {}\n@layer e;\n',
      ],
      '@layer a;\n@layer b;\n@import "a.css" layer(a);\n@import "c.css" layer(b);\n@layer d;\n.a {}\n.b {}\n@layer e;\n',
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
    expect(hoistImports(expected)).toBe(expected)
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
