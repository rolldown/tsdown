import { describe, expect, test } from 'vitest'
import {
  cssChunkImportRE,
  getCleanId,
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
