import path from 'node:path'
import { parseSync, Visitor, type ESTree } from 'rolldown/utils'
import { escapeRegex, getRelativeImport } from './utils.ts'
import type { CssStyles } from './post.ts'
import type {
  InternalModuleFormat,
  OutputAsset,
  OutputChunk,
  RenderedChunk,
} from 'rolldown'

/**
 * Find "pure CSS chunks" — JS chunks that exist only because they imported
 * CSS files. Following Vite's implementation.
 */
export function findPureCssChunks(
  allChunks: RenderedChunk[],
  styles: CssStyles,
): Set<string> {
  const chunks = allChunks.filter((chunk) => !chunk.exports.length)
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

/**
 * Remove pure CSS chunks and their imports from other chunks.
 */
export function removePureCssChunks(
  bundle: Record<string, OutputChunk | OutputAsset>,
  styles: CssStyles,
  outputFormat: InternalModuleFormat,
): void {
  const chunks = Object.values(bundle).filter((chunk) => chunk.type === 'chunk')
  const pureCssChunks = findPureCssChunks(chunks, styles)

  if (!pureCssChunks.size) return

  for (const chunk of chunks) {
    const importedPureCssChunkNames: string[] = []
    chunk.imports = chunk.imports.filter((importFile) => {
      if (pureCssChunks.has(importFile)) {
        importedPureCssChunkNames.push(importFile)
        return false
      }
      return true
    })

    if (importedPureCssChunkNames.length) {
      chunk.code = getEmptyChunkReplacer(
        importedPureCssChunkNames,
        outputFormat,
        chunk.fileName,
      )(chunk.code)
    }

    if (outputFormat === 'es') replaceDynamicCssImports(chunk, pureCssChunks)
  }

  for (const fileName of pureCssChunks) {
    delete bundle[fileName]
    delete bundle[`${fileName}.map`]
  }
}

export interface ChunkImport {
  type: 'ImportDeclaration' | 'ImportExpression' | 'CallExpression'
  start: number
  end: number
  source: { start: number; end: number }
  /** File name of the imported chunk */
  file: string
}

/**
 * Find the `import`, `import()` and `require()` of the given chunks in the
 * code of another chunk.
 */
export function findChunkImports(
  code: string,
  {
    fileName,
    imports,
    dynamicImports,
  }: Pick<RenderedChunk, 'fileName' | 'imports' | 'dynamicImports'>,
  targets: Set<string>,
): ChunkImport[] {
  if ([...imports, ...dynamicImports].every((file) => !targets.has(file)))
    return []

  const found: ChunkImport[] = []
  const add = (
    { type, start, end }: Omit<ChunkImport, 'source' | 'file'>,
    source: ESTree.Node,
  ) => {
    // The quotes may be a template literal in minified code
    const url = code.slice(source.start + 1, source.end - 1)
    if (url[0] !== '.') return
    const file = path.posix.join(path.posix.dirname(fileName), url)
    if (targets.has(file)) found.push({ type, start, end, source, file })
  }
  new Visitor({
    ImportDeclaration: (node) => add(node, node.source),
    ImportExpression: (node) => add(node, node.source),
    CallExpression(node) {
      const { callee, arguments: args } = node
      if (
        callee.type === 'Identifier' &&
        callee.name === 'require' &&
        args.length === 1
      )
        add(node, args[0])
    },
  }).visit(parseSync(fileName, code, { lang: 'jsx' }).program)
  return found
}

/**
 * Replace dynamic imports of removed pure CSS chunks with an empty module of
 * the same length, preserving source map offsets. Following Vite's
 * implementation, only ESM output is supported.
 */
function replaceDynamicCssImports(
  chunk: OutputChunk,
  pureCssChunks: Set<string>,
): void {
  // From the end, so that the positions of the other imports stay valid
  for (const { type, start, end } of findChunkImports(
    chunk.code,
    chunk,
    pureCssChunks,
  ).toReversed()) {
    if (type !== 'ImportExpression') continue
    chunk.code = `${chunk.code.slice(0, start)}Promise.resolve({${''.padEnd(end - start - 19)}})${chunk.code.slice(end)}`
  }
}

/**
 * Create a replacer function that replaces import statements (ESM) or require
 * calls (CJS) for pure CSS chunks with block comments of the same length,
 * preserving source map offsets. Following Vite's implementation.
 */
function getEmptyChunkReplacer(
  pureCssChunkNames: string[],
  outputFormat: InternalModuleFormat,
  chunkFileName: string,
): (code: string) => string {
  const emptyChunkFiles = pureCssChunkNames
    .map((file) => escapeRegex(getRelativeImport(chunkFileName, file)))
    .join('|')

  // For CJS, a minifier may chain require calls with the comma operator. In
  // that case keep one comma if another require follows, or keep a semicolon
  // to terminate the chain.
  const emptyChunkRE = new RegExp(
    outputFormat === 'es'
      ? String.raw`\bimport\s*["'](?:${emptyChunkFiles})["'];`
      : String.raw`(\b|,\s*)require\(\s*["'\`](?:${emptyChunkFiles})["'\`]\)(;|,)`,
    'g',
  )

  return (code: string) =>
    code.replace(emptyChunkRE, (m, p1: string, p2: string) => {
      if (outputFormat === 'es') {
        return `/* empty css ${''.padEnd(m.length - 15)}*/`
      }
      if (p2 === ';') {
        // Ends with `;`: move it to the front and drop the leading `,`
        return `${p2}/* empty css ${''.padEnd(m.length - 16)}*/`
      }
      // Ends with `,`: drop it but keep the leading `,` if any
      return `${p1}/* empty css ${''.padEnd(m.length - 15 - p1.length)}*/`
    })
}
