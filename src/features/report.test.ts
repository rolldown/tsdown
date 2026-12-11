import { describe, expect, test, vi } from 'vitest'
import { createLogger } from '../utils/logger.ts'
import type { ResolvedConfig } from '../config/types.ts'
import type { ReportOptions } from './report.ts'
import type { OutputAsset, OutputChunk } from 'rolldown'

const { gzipSpy, brotliSpy } = vi.hoisted(() => ({
  gzipSpy: vi.fn(),
  brotliSpy: vi.fn(),
}))

vi.mock('node:zlib', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:zlib')>()
  return {
    ...actual,
    gzip: vi.fn((...args: Parameters<typeof actual.gzip>) => {
      gzipSpy(...args)
      return actual.gzip(...args)
    }),
    brotliCompress: vi.fn(
      (...args: Parameters<typeof actual.brotliCompress>) => {
        brotliSpy(...args)
        return actual.brotliCompress(...args)
      },
    ),
  }
})

vi.resetModules()
const { outputReport } = await import('./report.ts')

function chunk(fileName: string, code: string): OutputChunk {
  return {
    type: 'chunk',
    fileName,
    code,
    isEntry: true,
  } as unknown as OutputChunk
}

async function report(
  reportOptions: ReportOptions,
  chunks: Array<OutputAsset | OutputChunk> = [
    chunk('a.js', 'a'),
    chunk('b.js', 'bb'),
  ],
) {
  const info = vi.fn()
  const config = {
    cwd: '/cwd',
    format: 'es',
    nameLabel: undefined,
    report: reportOptions,
    logger: { ...createLogger(), info },
  } as unknown as ResolvedConfig

  await outputReport(config, chunks, '/cwd/dist')
  return info
}

describe('outputReport', () => {
  test('logs each file plus the total by default', async () => {
    const info = await report({ gzip: false })
    expect(info).toHaveBeenCalledTimes(3)
    expect(info.mock.calls.at(-1)!.join(' ')).toContain('2 files, total:')
  })

  test('logs only the total when summary is enabled', async () => {
    const info = await report({ gzip: false, summary: true })
    expect(info).toHaveBeenCalledTimes(1)
    expect(info.mock.calls[0].join(' ')).toContain('2 files, total:')
  })

  test('skips gzip and brotli compression in summary mode', async () => {
    gzipSpy.mockClear()
    brotliSpy.mockClear()

    const info = await report({ gzip: true, brotli: true, summary: true })
    expect(info).toHaveBeenCalledTimes(1)
    expect(info.mock.calls[0].join(' ')).toContain('2 files, total:')
    expect(gzipSpy).not.toHaveBeenCalled()
    expect(brotliSpy).not.toHaveBeenCalled()
  })

  test('handles empty chunk lists in summary and full modes', async () => {
    const summaryInfo = await report({ gzip: true, summary: true }, [])
    expect(summaryInfo).toHaveBeenCalledTimes(1)
    expect(summaryInfo.mock.calls[0].join(' ')).toContain('0 files, total:')

    const fullInfo = await report({ gzip: true, summary: false }, [])
    expect(fullInfo).toHaveBeenCalledTimes(1)
    expect(fullInfo.mock.calls[0].join(' ')).toContain('0 files, total:')
  })

  test('computes compressed sizes concurrently across many chunks', async () => {
    gzipSpy.mockClear()
    const manyChunks = Array.from({ length: 30 }, (_, i) =>
      chunk(`mod_${i}.js`, `export const x${i} = ${i}\n`),
    )
    const info = await report({ gzip: true, summary: false }, manyChunks)
    expect(info).toHaveBeenCalledTimes(31)
    expect(info.mock.calls.at(-1)!.join(' ')).toContain('30 files, total:')
    expect(gzipSpy).toHaveBeenCalledTimes(30)
  })
})
