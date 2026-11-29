import path from 'node:path'
import { escapeRegex } from './utils.ts'
import type { CssStyles } from './post.ts'
import type { InternalModuleFormat, OutputAsset, OutputChunk } from 'rolldown'

/**
 * Find "pure CSS chunks" — JS chunks that exist only because they imported
 * CSS files. Following Vite's implementation.
 */
export function findPureCssChunks(
  bundle: Record<string, OutputChunk | OutputAsset>,
  styles: CssStyles,
): Set<string> {
  const chunks = Object.values(bundle).filter(
    (chunk) => chunk.type === 'chunk' && !chunk.exports.length,
  ) as OutputChunk[]
  const pureCssChunks = new Set<string>()

  // Strict: all modules in the chunk are CSS
  for (const chunk of chunks) {
    if (
      chunk.moduleIds.length &&
      chunk.moduleIds.every((id) => styles.has(id))
    ) {
      pureCssChunks.add(chunk.fileName)
    }
  }

  // Relaxed: a non-entry wrapper around CSS (e.g. a JS file whose only
  // purpose is `import './foo.css'`). Its JS modules render no code, and it
  // only imports pure CSS chunks; anything else may be a side effect.
  // Repeat until stable to catch wrappers of wrappers.
  let changed = true
  while (changed) {
    changed = false
    for (const chunk of chunks) {
      if (
        pureCssChunks.has(chunk.fileName) ||
        chunk.isEntry ||
        chunk.isDynamicEntry
      )
        continue
      if (
        (chunk.imports.length ||
          chunk.moduleIds.some((id) => styles.has(id))) &&
        chunk.imports.every((file) => pureCssChunks.has(file)) &&
        Object.values(chunk.modules).every((mod) => !mod.renderedLength)
      ) {
        pureCssChunks.add(chunk.fileName)
        changed = true
      }
    }
  }

  return pureCssChunks
}

function toRelativeImport(fromChunk: string, targetChunk: string): string {
  const relativePath = path.posix.relative(
    path.posix.dirname(fromChunk.replaceAll('\\', '/')),
    targetChunk.replaceAll('\\', '/'),
  )
  return relativePath.startsWith('./') || relativePath.startsWith('../')
    ? relativePath
    : `./${relativePath}`
}

function padEmptyCssComment(length: number, prefix = ''): string {
  const minLen = prefix.length + 15 // `${prefix}/* empty css */`
  if (length >= minLen) {
    return `${prefix}/* empty css ${''.padEnd(length - minLen)}*/`
  }
  const shortMinLen = prefix.length + 4 // `${prefix}/**/`
  if (length >= shortMinLen) {
    return `${prefix}/*${''.padEnd(length - shortMinLen)}*/`
  }
  return prefix.padEnd(length)
}

/**
 * Remove pure CSS chunks and their imports from other chunks.
 */
export function removePureCssChunks(
  bundle: Record<string, OutputChunk | OutputAsset>,
  styles: CssStyles,
  outputFormat: InternalModuleFormat,
): void {
  const pureCssChunks = findPureCssChunks(bundle, styles)

  if (!pureCssChunks.size) return

  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk') continue

    const removedImports: string[] = []
    chunk.imports = chunk.imports.filter((importFile) => {
      if (pureCssChunks.has(importFile)) {
        removedImports.push(toRelativeImport(chunk.fileName, importFile))
        return false
      }
      return true
    })

    if (removedImports.length > 0) {
      chunk.code = getEmptyChunkReplacer(
        removedImports,
        outputFormat,
      )(chunk.code)
    }
  }

  for (const fileName of pureCssChunks) {
    delete bundle[fileName]
    delete bundle[`${fileName}.map`]
  }
}

/**
 * Create a replacer function that replaces import statements (ESM) or require
 * calls (CJS) for exact relative pure CSS chunk specifiers while preserving
 * character length and valid JavaScript syntax for source map offsets.
 */
export function getEmptyChunkReplacer(
  pureCssImports: string[],
  outputFormat: InternalModuleFormat,
): (code: string) => string {
  const escapedImports = pureCssImports
    .map((specifier) => escapeRegex(specifier))
    .join('|')

  const emptyChunkRE = new RegExp(
    outputFormat === 'es'
      ? String.raw`(?<![.$\w])import\s*["'](?:${escapedImports})["'];?`
      : String.raw`(?<![.$\w])require\(\s*["'\`](?:${escapedImports})["'\`]\s*\)`,
    'g',
  )

  const prefix = outputFormat === 'es' ? '' : '0'
  return (code: string) =>
    code.replace(emptyChunkRE, (m) => padEmptyCssComment(m.length, prefix))
}
