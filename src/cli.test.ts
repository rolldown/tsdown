import { describe, expect, it } from 'vitest'
import { parseCLI } from './cli.ts'

function parse(...args: string[]): Record<string, any> {
  return parseCLI(['node', 'tsdown', ...args]).options
}

describe('parseCLI', () => {
  it('camel-cases nested option keys', () => {
    expect(parse('--deps.never-bundle', 'leftpad').deps).toEqual({
      neverBundle: 'leftpad',
    })
    expect(parse('--deps.neverBundle', 'leftpad').deps).toEqual({
      neverBundle: 'leftpad',
    })
    expect(parse('--deps.dts.never-bundle', 'leftpad').deps).toEqual({
      dts: { neverBundle: 'leftpad' },
    })
  })

  it('keeps user-defined keys verbatim', () => {
    const options = parse(
      '--env.my-var',
      'a',
      '--define.my-flag',
      'b',
      '--alias.my-lib',
      './src/my-lib.ts',
    )
    expect(options.env).toEqual({ 'my-var': 'a' })
    expect(options.define).toEqual({ 'my-flag': 'b' })
    expect(options.alias).toEqual({ 'my-lib': './src/my-lib.ts' })
  })

  it('leaves top-level flags and entries alone', () => {
    const { args, options } = parseCLI([
      'node',
      'tsdown',
      'src/index.ts',
      '--out-dir',
      'lib',
    ])
    expect(args).toEqual(['src/index.ts'])
    expect(options.outDir).toBe('lib')
  })

  it('does not set `failOnWarn` unless the flag is passed', () => {
    expect(parse().failOnWarn).toBeUndefined()
    expect(parse('--fail-on-warn').failOnWarn).toBe(true)
    expect(parse('--no-fail-on-warn').failOnWarn).toBe(false)
  })

  it('coerces boolean string values for dotted flags', () => {
    expect(parse('--dts.bundle=false').dts).toEqual({ bundle: false })
    expect(parse('--dts.bundle', 'false').dts).toEqual({ bundle: false })
    expect(parse('--no-dts.bundle').dts).toEqual({ bundle: false })
    expect(parse('--dts.bundle=true').dts).toEqual({ bundle: true })
    expect(parse('--dts.dts-only=false').dts).toEqual({ dtsOnly: false })
    expect(parse('--dts.sourcemap=false', '--dts.generator=oxc').dts).toEqual({
      sourcemap: false,
      generator: 'oxc',
    })
    expect(parse('--dts.tsc.incremental=false').dts).toEqual({
      tsc: { incremental: false },
    })
    expect(parse('--format.esm.dts.bundle=false').format).toEqual({
      esm: { dts: { bundle: false } },
    })
    expect(parse('--report.summary=true').report).toEqual({ summary: true })
  })

  it('does not coerce boolean strings or keys in verbatim option maps', () => {
    const options = parse(
      '--env.DEBUG=false',
      '--define.FLAG=true',
      '--format.cjs.define.DEBUG=false',
      '--format.esm.env.my-var=false',
      '--input-options.transform.define.X=true',
    )
    expect(options.env).toEqual({ DEBUG: 'false' })
    expect(options.define).toEqual({ FLAG: 'true' })
    expect(options.format).toEqual({
      cjs: { define: { DEBUG: 'false' } },
      esm: { env: { 'my-var': 'false' } },
    })
    expect(options.inputOptions).toEqual({
      transform: { define: { X: 'true' } },
    })
  })
})
