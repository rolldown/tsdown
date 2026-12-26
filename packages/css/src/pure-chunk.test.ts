import { describe, expect, test } from 'vitest'
import { findChunkImports } from './pure-chunk.ts'

describe('findChunkImports', () => {
  const find = (code: string) =>
    findChunkImports(
      code,
      {
        fileName: 'nested/index.mjs',
        imports: ['nested/a.mjs'],
        dynamicImports: [],
      },
      new Set(['nested/a.mjs', 'b.mjs']),
    ).map(({ start, end, file }) => [code.slice(start, end), file])

  test.each([
    ['import "./a.mjs";', 'nested/a.mjs'],
    ["import'../b.mjs';", 'b.mjs'],
    ['import("./a.mjs")', 'nested/a.mjs'],
    ['require("./a.mjs")', 'nested/a.mjs'],
    ['require(`./a.mjs`)', 'nested/a.mjs'],
  ])('finds %s', (code, file) => {
    expect(find(`/* 😀 */${code}`)).toEqual([[code, file]])
  })

  test.each([
    ['import "./my-a.mjs";'],
    ['import "../a.mjs";'],
    ['import "a.mjs";'],
    [`const text = 'import "./a.mjs";'`],
    ['foo.require("./a.mjs")'],
  ])('ignores %s', (code) => {
    expect(find(code)).toEqual([])
  })
})
