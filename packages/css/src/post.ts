import { transformWithLightningCSS } from './lightningcss.ts'
import { defaultCssBundleName, type ResolvedCssOptions } from './options.ts'
import { removePureCssChunks } from './pure-chunk.ts'
import { hoistImports, joinCss, toCssFileName } from './utils.ts'
import type { Plugin } from 'rolldown'

export type CssStyles = Map<string, string>

export function CssPostPlugin(
  config: Pick<
    ResolvedCssOptions,
    'splitting' | 'fileName' | 'minify' | 'target' | 'lightningcss'
  >,
  styles: CssStyles,
): Plugin {
  let entryNames: string[] = []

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
      return chunk.moduleIds.map((id) => styles.get(id) ?? '').join('')
    },

    async generateBundle(outputOptions, bundle) {
      if (config.splitting) {
        // Emit CSS assets in generateBundle where chunk fileNames are resolved
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue

          const codes = chunk.moduleIds
            .map((id) => styles.get(id))
            .filter((code) => code != null)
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
        const dynamicImports = new Set<string>()
        const codes: string[] = []

        const addCss = (id: string) => {
          const code = pending.delete(id) && styles.get(id)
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
