import { transformWithLightningCSS } from './lightningcss.ts'
import { defaultCssBundleName, type ResolvedCssOptions } from './options.ts'
import { removePureCssChunks } from './pure-chunk.ts'
import { joinCss, toCssFileName } from './utils.ts'
import type { Plugin } from 'rolldown'

export type CssStyles = Map<string, string>

export function CssPostPlugin(
  config: Pick<
    ResolvedCssOptions,
    'splitting' | 'fileName' | 'minify' | 'target' | 'lightningcss'
  >,
  styles: CssStyles,
): Plugin {
  const collectedCSS: string[] = []

  async function finalizeCss(css: string): Promise<string> {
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

    renderChunk(_code, chunk) {
      if (styles.size === 0) return
      if (config.splitting) return

      const codes: string[] = []
      for (const id of Object.keys(chunk.modules)) {
        const code = styles.get(id)
        if (code) {
          codes.push(code)
        }
      }
      let chunkCSS = joinCss(codes)
      if (!chunkCSS) return

      if (chunkCSS.length > 0 && !chunkCSS.endsWith('\n')) {
        chunkCSS += '\n'
      }

      collectedCSS.push(chunkCSS)
    },

    async generateBundle(outputOptions, bundle) {
      if (config.splitting) {
        // Emit CSS assets in generateBundle where chunk fileNames are resolved
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue

          const codes: string[] = []
          for (const id of chunk.moduleIds) {
            const code = styles.get(id)
            if (code) {
              codes.push(code)
            }
          }
          let chunkCSS = joinCss(codes)
          if (!chunkCSS) continue

          if (!chunkCSS.endsWith('\n')) {
            chunkCSS += '\n'
          }

          chunkCSS = await finalizeCss(chunkCSS)

          const cssAssetFileName = toCssFileName(chunk.fileName)
          this.emitFile({
            type: 'asset',
            fileName: cssAssetFileName,
            source: chunkCSS,
          })
        }
      } else if (collectedCSS.length > 0) {
        let allCSS = joinCss(collectedCSS)
        if (allCSS) {
          allCSS = await finalizeCss(allCSS)
          this.emitFile({
            type: 'asset',
            fileName: config.fileName,
            source: allCSS,
            originalFileName: defaultCssBundleName,
          })
        }
        collectedCSS.length = 0
      }

      removePureCssChunks(bundle, styles, outputOptions.format)
    },
  }
}
