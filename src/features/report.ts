import { Buffer } from 'node:buffer'
import { availableParallelism } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, gzip } from 'node:zlib'
import { createDebug } from 'obug'
import { RE_DTS } from 'rolldown-plugin-dts/internal'
import { formatBytes } from '../utils/format.ts'
import { createConcurrencyExecutor, noop } from '../utils/general.ts'
import { prettyFormat } from '../utils/logger.ts'
import { styleText } from '../utils/style.ts'
import type { ResolvedConfig } from '../config/types.ts'
import type { OutputAsset, OutputChunk, Plugin } from 'rolldown'

const debug = createDebug('tsdown:report')
const brotliCompressAsync = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

interface SizeInfo {
  filename: string
  dts: boolean
  isEntry: boolean
  raw: number
  gzip: number
  brotli: number
  rawText: string
  gzipText?: string
  brotliText?: string
}

export interface ReportOptions {
  /**
   * Enable/disable gzip-compressed size reporting.
   * Compressing large output files can be slow, so disabling this may increase build performance for large projects.
   *
   * @default true
   */
  gzip?: boolean

  /**
   * Enable/disable brotli-compressed size reporting.
   * Compressing large output files can be slow, so disabling this may increase build performance for large projects.
   *
   * @default false
   */
  brotli?: boolean

  /**
   * Skip reporting compressed size for files larger than this size.
   * @default 1_000_000 // 1 MB
   */
  maxCompressSize?: number

  /**
   * Only report the total size, skipping the per-file breakdown.
   * Useful for libraries that emit many files in unbundle mode.
   *
   * @default false
   */
  summary?: boolean
}

const defaultOptions = {
  gzip: true,
  brotli: false,
  maxCompressSize: 1_000_000,
  summary: false,
} as const satisfies Required<ReportOptions>

export function ReportPlugin(
  config: ResolvedConfig,
  cjsDts?: boolean,
  isDualFormat?: boolean,
): Plugin {
  return {
    name: 'tsdown:report',
    async writeBundle(outputOptions, bundle) {
      const outDir = outputOptions.file
        ? path.resolve(config.cwd, outputOptions.file, '..')
        : path.resolve(config.cwd, outputOptions.dir!)

      await outputReport(
        config,
        Object.values(bundle),
        outDir,
        cjsDts,
        isDualFormat,
      )
    },
  }
}

export async function outputReport(
  config: ResolvedConfig,
  chunks: Array<OutputAsset | OutputChunk>,
  outDir: string,
  cjsDts?: boolean,
  isDualFormat?: boolean,
): Promise<void> {
  outDir = path.relative(config.cwd, outDir)

  const options = { ...defaultOptions, ...config.report }
  const formatLabel =
    isDualFormat && prettyFormat(cjsDts ? 'cjs' : config.format)

  // Summary mode only prints the file count and total raw size, so skip
  // per-file compression, sorting, and formatting work.
  if (options.summary) {
    let totalRaw = 0
    for (const chunk of chunks) {
      const content = chunk.type === 'chunk' ? chunk.code : chunk.source
      totalRaw += Buffer.byteLength(content, 'utf8')
    }
    config.logger.info(
      config.nameLabel,
      formatLabel,
      `${chunks.length} files, total: ${formatBytes(totalRaw)}`,
    )
    return
  }

  // Bound concurrent zlib tasks to avoid queuing thousands of buffers at once
  // while keeping the libuv threadpool saturated.
  const run = createConcurrencyExecutor(Math.max(4, availableParallelism()))
  const sizes = await Promise.all(
    chunks.map((chunk) => run(() => calcSize(options, chunk))),
  )

  let filenameLength = 0
  let rawTextLength = 0
  let gzipTextLength = 0
  let brotliTextLength = 0
  let totalRaw = 0
  for (const size of sizes) {
    if (size.filename.length > filenameLength)
      filenameLength = size.filename.length
    if (size.rawText.length > rawTextLength) rawTextLength = size.rawText.length
    if (size.gzipText && size.gzipText.length > gzipTextLength)
      gzipTextLength = size.gzipText.length
    if (size.brotliText && size.brotliText.length > brotliTextLength)
      brotliTextLength = size.brotliText.length
    totalRaw += size.raw
  }

  // padding rawText, gzipText, brotliText to the same length
  for (const size of sizes) {
    size.rawText = size.rawText.padStart(rawTextLength)
    size.gzipText = size.gzipText?.padStart(gzipTextLength)
    size.brotliText = size.brotliText?.padStart(brotliTextLength)
  }

  // sort
  sizes.sort((a, b) => {
    // dts last
    if (a.dts !== b.dts) return a.dts ? 1 : -1
    // entry first
    if (a.isEntry !== b.isEntry) return a.isEntry ? -1 : 1
    // otherwise, sort by raw size descending
    return b.raw - a.raw
  })

  for (const size of sizes) {
    const filenameColor = size.dts ? styleText.green : noop
    const filename = path.normalize(size.filename)

    config.logger.info(
      config.nameLabel,
      formatLabel,
      styleText.dim(outDir + path.sep) +
        filenameColor(size.isEntry ? styleText.bold(filename) : filename),
      ` `.repeat(filenameLength - size.filename.length),
      styleText.dim(size.rawText),
      options.gzip &&
        size.gzipText &&
        styleText.dim(`│ gzip: ${size.gzipText}`),
      options.brotli &&
        size.brotliText &&
        styleText.dim(`│ brotli: ${size.brotliText}`),
    )
  }

  const totalSizeText = formatBytes(totalRaw)
  config.logger.info(
    config.nameLabel,
    formatLabel,
    `${sizes.length} files, total: ${totalSizeText}`,
  )
}

async function calcSize(
  options: Required<ReportOptions>,
  chunk: OutputAsset | OutputChunk,
): Promise<SizeInfo> {
  debug(`Calculating size for`, chunk.fileName)

  const content = chunk.type === 'chunk' ? chunk.code : chunk.source

  const raw = Buffer.byteLength(content, 'utf8')
  debug('[size]', chunk.fileName, raw)

  let gzip: number = Infinity
  let brotli: number = Infinity
  if (raw > options.maxCompressSize) {
    debug(chunk.fileName, 'file size exceeds limit, skip gzip/brotli')
  } else {
    if (options.gzip) {
      gzip = (await gzipAsync(content)).length
      debug('[gzip]', chunk.fileName, gzip)
    }
    if (options.brotli) {
      brotli = (await brotliCompressAsync(content)).length
      debug('[brotli]', chunk.fileName, brotli)
    }
  }

  return {
    filename: chunk.fileName,
    dts: RE_DTS.test(chunk.fileName),
    isEntry: chunk.type === 'chunk' && chunk.isEntry,
    raw,
    rawText: formatBytes(raw)!,
    gzip,
    gzipText: formatBytes(gzip),
    brotli,
    brotliText: formatBytes(brotli),
  }
}
