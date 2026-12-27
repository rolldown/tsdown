import { transformWithLightningCSS } from './lightningcss.ts'
import { defaultCssBundleName, type ResolvedCssOptions } from './options.ts'
import { removePureCssChunks } from './pure-chunk.ts'
import { hoistImports, joinCss, toCssFileName } from './utils.ts'
import type { Plugin } from 'rolldown'

export type CssStyles = Map<string, string>

export interface ComposedCssModules {
  /** Own compiled CSS of each composed CSS module file (keyed by resolved file path). */
  styles: Map<string, string>
  /** Ordered composed dependency file paths for a module id or composed file path. */
  deps: Map<string, string[]>
  /** Module ids in `styles` that were compiled as CSS modules (for deduplicating direct imports). */
  moduleIds: Set<string>
}

export function hasComposedCss(
  id: string,
  composed: ComposedCssModules,
  visited: Set<string> = new Set(),
): boolean {
  if (visited.has(id)) return false
  visited.add(id)
  for (const depPath of composed.deps.get(id) ?? []) {
    if (composed.styles.get(depPath)) return true
    if (hasComposedCss(depPath, composed, visited)) return true
  }
  return false
}

export function CssPostPlugin(
  config: Pick<
    ResolvedCssOptions,
    'splitting' | 'fileName' | 'minify' | 'target' | 'lightningcss'
  >,
  styles: CssStyles,
  composed?: ComposedCssModules,
): Plugin {
  let entryNames: string[] = []

  const collectComposed = (
    id: string,
    emitted: Set<string>,
    emittedComposed: Set<string>,
    codes: string[],
    pending?: Set<string>,
    skipIds?: Set<string>,
    skipComposedIds?: Set<string>,
  ) => {
    if (!composed) return
    const visitDep = (depPath: string) => {
      const isDirectModule = composed.moduleIds.has(depPath)
      if (isDirectModule) {
        if (emitted.has(depPath) || skipIds?.has(depPath)) return
        emitted.add(depPath)
        pending?.delete(depPath)
      } else {
        if (emittedComposed.has(depPath) || skipComposedIds?.has(depPath))
          return
        emittedComposed.add(depPath)
      }

      for (const nested of composed.deps.get(depPath) ?? []) {
        visitDep(nested)
      }

      const code = isDirectModule
        ? (styles.get(depPath) ?? composed.styles.get(depPath))
        : composed.styles.get(depPath)
      if (code) codes.push(code)
    }

    for (const depPath of composed.deps.get(id) ?? []) {
      visitDep(depPath)
    }
  }

  async function finalizeCss(css: string): Promise<string> {
    css = hoistImports(css)
    if (!config.minify) return css
    const result = await transformWithLightningCSS(css, defaultCssBundleName, {
      target: config.target,
      lightningcss: config.lightningcss,
      minify: true,
    })
    let code = result.code
    if (code.length && !code.endsWith('\n')) {
      code += '\n'
    }
    return code
  }

  return {
    name: 'tsdown:css-post',

    // Rolldown doesn't keep the entry order in the options passed to later
    // hooks, nor in `bundle`.
    options({ input }) {
      entryNames =
        typeof input === 'object' && !Array.isArray(input)
          ? Object.keys(input)
          : []
    },

    // The CSS file is named after its chunk, whose code does not contain the
    // CSS. Without this, a content hash stays the same when only CSS changes.
    augmentChunkHash(chunk) {
      if (!config.splitting) return
      const parts: string[] = []
      const emitted = new Set<string>()
      const emittedComposed = new Set<string>()
      for (const id of chunk.moduleIds) {
        if (emitted.has(id)) continue
        emitted.add(id)
        collectComposed(id, emitted, emittedComposed, parts)
        const code = styles.get(id)
        if (code) parts.push(code)
      }
      return parts.join('')
    },

    async generateBundle(outputOptions, bundle) {
      if (config.splitting) {
        const chunksByFile = new Map(
          Object.values(bundle)
            .filter((item) => item.type === 'chunk')
            .map((chunk) => [chunk.fileName, chunk]),
        )

        const collectImportedIds = (
          chunkFileName: string,
          skipIds: Set<string>,
          skipComposedIds: Set<string>,
          seenChunks: Set<string> = new Set(),
        ) => {
          const chunk = chunksByFile.get(chunkFileName)
          if (!chunk) return
          for (const imp of chunk.imports) {
            if (seenChunks.has(imp)) continue
            seenChunks.add(imp)
            const importedChunk = chunksByFile.get(imp)
            if (!importedChunk) continue
            for (const modId of importedChunk.moduleIds) {
              skipIds.add(modId)
              if (composed) {
                const walkComposed = (depId: string) => {
                  for (const depPath of composed.deps.get(depId) ?? []) {
                    if (composed.moduleIds.has(depPath)) {
                      if (!skipIds.has(depPath)) {
                        skipIds.add(depPath)
                        walkComposed(depPath)
                      }
                    } else if (!skipComposedIds.has(depPath)) {
                      skipComposedIds.add(depPath)
                      walkComposed(depPath)
                    }
                  }
                }
                walkComposed(modId)
              }
            }
            collectImportedIds(imp, skipIds, skipComposedIds, seenChunks)
          }
        }

        // Emit CSS assets in generateBundle where chunk fileNames are resolved
        for (const chunk of chunksByFile.values()) {
          const skipIds = new Set<string>()
          const skipComposedIds = new Set<string>()
          if (composed?.deps.size) {
            collectImportedIds(chunk.fileName, skipIds, skipComposedIds)
          }
          const emitted = new Set<string>()
          const emittedComposed = new Set<string>()
          const codes: string[] = []

          for (const id of chunk.moduleIds) {
            if (emitted.has(id)) continue
            emitted.add(id)
            collectComposed(
              id,
              emitted,
              emittedComposed,
              codes,
              undefined,
              skipIds,
              skipComposedIds,
            )
            const code = styles.get(id)
            if (code) codes.push(code)
          }
          if (!codes.length) continue

          const chunkCSS = await finalizeCss(joinCss(codes))

          const cssAssetFileName = toCssFileName(chunk.fileName)
          this.emitFile({
            type: 'asset',
            fileName: cssAssetFileName,
            source: chunkCSS,
          })
        }
      } else if (styles.size > 0) {
        const chunks = Object.values(bundle).filter(
          (chunk) => chunk.type === 'chunk',
        )
        // Modules in the output whose CSS is not merged yet
        const pending = new Set(chunks.flatMap((chunk) => chunk.moduleIds))
        const visited = new Set<string>()
        const emitted = new Set<string>()
        const emittedComposed = new Set<string>()
        const dynamicImports = new Set<string>()
        const codes: string[] = []

        const addCss = (id: string) => {
          if (!pending.delete(id) || emitted.has(id)) return
          emitted.add(id)
          collectComposed(id, emitted, emittedComposed, codes, pending)
          const code = styles.get(id)
          if (code) codes.push(code)
        }

        // Merge in module import order: static imports come before the module
        // itself. An explicit stack, as import chains can be arbitrarily deep.
        const walk = (entryId: string) => {
          const stack = [entryId]
          while (stack.length) {
            const id = stack.at(-1)!
            const info = this.getModuleInfo(id)
            if (visited.has(id)) {
              // All static imports are done
              stack.pop()
              addCss(id)
              for (const imp of info?.dynamicallyImportedIds ?? [])
                dynamicImports.add(imp)
            } else {
              visited.add(id)
              const imports = info?.importedIds ?? []
              stack.push(
                ...imports.filter((imp) => !visited.has(imp)).toReversed(),
              )
            }
          }
        }

        const entryChunks = chunks.filter((chunk) => chunk.isEntry)
        // Follow the configured entry order; entries not listed there (e.g.
        // chunks emitted by plugins) come after.
        for (const chunk of [
          ...entryNames.map((name) => entryChunks.find((c) => c.name === name)),
          ...entryChunks,
        ]) {
          if (chunk?.facadeModuleId) walk(chunk.facadeModuleId)
        }
        // The set grows while iterating, so nested dynamic imports are included
        for (const id of dynamicImports) walk(id)
        // Don't lose the CSS of modules the walk didn't reach
        for (const id of pending) addCss(id)

        if (codes.length) {
          const allCSS = await finalizeCss(joinCss(codes))
          this.emitFile({
            type: 'asset',
            fileName: config.fileName,
            source: allCSS,
            originalFileName: defaultCssBundleName,
          })
        }
      }

      removePureCssChunks(bundle, styles, outputOptions.format)
    },
  }
}
