import { readFile } from 'node:fs/promises'
import {
  RolldownMagicString,
  type InternalModuleFormat,
  type Plugin,
  type RenderedChunk,
} from 'rolldown'
import {
  bundleWithLightningCSS,
  compileCssModuleWithLightningCSS,
  transformWithLightningCSS,
  type RawLightningCssModule,
} from './lightningcss.ts'
import { applyLocalsConvention, modulesToEsm } from './modules.ts'
import {
  resolveCssOptions,
  type CSSModulesOptions,
  type ResolvedCssOptions,
} from './options.ts'
import {
  CssPostPlugin,
  hasComposedCss,
  type ComposedCssModules,
  type CssStyles,
} from './post.ts'
import {
  processWithPostCSS as runPostCSS,
  type PostCSSCompiledDep,
} from './postcss.ts'
import {
  compilePreprocessor,
  disposeSassCompiler,
  getPreprocessorLang,
  getPreprocessorLangFromId,
} from './preprocessors.ts'
import { findChunkImports, findPureCssChunks } from './pure-chunk.ts'
import {
  CSS_LANGS_RE,
  CSS_MODULE_RE,
  getCleanId,
  getRelativeImport,
  hoistImports,
  RE_CSS_INLINE,
  RE_INLINE,
  shouldSkipTransform,
  toCssFileName,
} from './utils.ts'
import type { CSSModulesConfig } from 'lightningcss'
import type { ResolvedConfig } from 'tsdown'
import type { Logger } from 'tsdown/internal'

interface CssPluginConfig {
  css: ResolvedCssOptions
  cwd: string
  target?: string[]
  sourceMap: boolean
}

interface CssPluginResult {
  /** Plugins that run BEFORE user plugins (CSS compilation) */
  pre: Plugin[]
  /** Plugins that run AFTER user plugins (CSS collection & emission) */
  post: Plugin[]
}

export function CssPlugin(
  config: ResolvedConfig,
  { logger, format }: { logger: Logger; format?: InternalModuleFormat },
): CssPluginResult {
  const cssConfig: CssPluginConfig = {
    css: resolveCssOptions(
      config.css || undefined,
      config.target,
      config.unbundle,
    ),
    cwd: config.cwd,
    target: config.target,
    sourceMap: Boolean(config.sourcemap),
  }
  const styles: CssStyles = new Map()
  const modulesMap = new Map<string, Record<string, string>>()
  const composed: ComposedCssModules = {
    styles: new Map(),
    deps: new Map(),
    moduleIds: new Set(),
  }
  const lightningCssCache = new Map<string, Promise<RawLightningCssModule>>()
  const postcssDepCache = new Map<string, PostCSSCompiledDep>()

  // Pre-user plugin: compiles CSS (preprocessors, LightningCSS/PostCSS)
  // but does NOT convert to JS — allows user plugins (e.g. Vue scoped CSS)
  // to transform the compiled CSS before collection.
  const cssCompilePlugin: Plugin = {
    name: '@tsdown/css',

    buildStart() {
      styles.clear()
      modulesMap.clear()
      composed.styles.clear()
      composed.deps.clear()
      composed.moduleIds.clear()
      lightningCssCache.clear()
      postcssDepCache.clear()
    },

    closeBundle() {
      if (!this.meta.watchMode) {
        return disposeSassCompiler()
      }
    },

    closeWatcher() {
      return disposeSassCompiler()
    },

    resolveId: {
      filter: { id: RE_CSS_INLINE },
      async handler(source, ...args) {
        const resolved = await this.resolve(source, ...args)
        if (resolved) {
          return {
            ...resolved,
            id: `${getCleanId(resolved.id)}?inline`,
          }
        }
      },
    },

    load: {
      filter: { id: RE_CSS_INLINE },
      async handler(id) {
        const cleanId = getCleanId(id)
        // Only handle real files; virtual CSS modules are loaded by their own plugins
        if (styles.has(id)) return

        const code = await readFile(cleanId, 'utf8').catch(() => null)
        if (code == null) return

        this.addWatchFile(cleanId)

        return {
          code,
          moduleType: 'js',
        }
      },
    },

    transform: {
      filter: { id: CSS_LANGS_RE },
      async handler(code, id) {
        const cleanId = getCleanId(id)
        if (shouldSkipTransform(id, cleanId)) return

        const isInline = RE_INLINE.test(id)
        const isModule =
          cssConfig.css.modules !== false && CSS_MODULE_RE.test(id)

        const deps: string[] = []
        let modules: Record<string, string> | undefined
        let map: string | undefined

        if (cssConfig.css.transformer === 'lightningcss') {
          const result = await processWithLightningCSS(
            code,
            id,
            cleanId,
            deps,
            cssConfig,
            logger,
            isModule,
            isInline,
            composed,
            lightningCssCache,
          )
          code = result.code
          modules = result.modules
          map = result.map
        } else {
          const result = await processWithPostCSS(
            code,
            id,
            cleanId,
            deps,
            cssConfig,
            isModule,
            isInline,
            composed,
            postcssDepCache,
          )
          code = result.code
          modules = result.modules
          map = result.map
        }

        for (const dep of deps) {
          this.addWatchFile(dep)
        }

        if (code.length && !code.endsWith('\n')) {
          code += '\n'
        }

        if (modules) {
          const modulesConfig =
            typeof cssConfig.css.modules === 'object'
              ? cssConfig.css.modules
              : undefined
          if (cssConfig.css.transformer === 'lightningcss') {
            if (modulesConfig?.localsConvention) {
              modules = applyLocalsConvention(
                modules,
                modulesConfig.localsConvention,
                cleanId,
              )
            }
            modulesConfig?.getJSON?.(cleanId, modules, cleanId)
          }
          modulesMap.set(id, modules)
          if (!isInline) {
            composed.moduleIds.add(id)
          }
        }

        // Return compiled CSS without converting to JS.
        // User plugins can still transform this CSS (e.g. Vue scoped styles).
        // `map` is `null` when no real map is available (e.g. no transform ran),
        // which tells Rolldown the transform has no sourcemap instead of warning.
        return { code, map: map ?? null }
      },
    },
  }

  // Post-user plugin: collects final CSS (after user plugin transforms)
  // and converts CSS modules to JS exports.
  const cssCollectPlugin: Plugin = {
    name: '@tsdown/css:collect',

    transform: {
      filter: { id: CSS_LANGS_RE },
      handler(code, id) {
        const cleanId = getCleanId(id)
        if (shouldSkipTransform(id, cleanId)) return

        const isInline = RE_INLINE.test(id)

        // CSS is rewritten into a JS module here; there is no meaningful
        // CSS-to-JS sourcemap, so return `map: null` to silence Rolldown's
        // SOURCEMAP_BROKEN warning without claiming an incorrect map.
        if (isInline) {
          return {
            code: `export default ${JSON.stringify(hoistImports(code))};`,
            map: null,
            moduleSideEffects: false,
            moduleType: 'js',
          }
        }

        if (code.length || hasComposedCss(id, composed)) {
          styles.set(id, code)
        }

        const modules = modulesMap.get(id)
        if (modules) {
          return {
            code: modulesToEsm(modules),
            map: null,
            moduleSideEffects: false,
            moduleType: 'js',
          }
        }

        return {
          code: '',
          map: null,
          moduleSideEffects: 'no-treeshake',
          moduleType: 'js',
        }
      },
    },
  }

  const postPlugins: Plugin[] = [cssCollectPlugin]

  let { inject } = cssConfig.css
  // iife/umd scripts run without a module loader, so neither `import` nor a
  // top-level `require()` works there; keep CSS as a plain asset.
  if (inject && format && format !== 'es' && format !== 'cjs') {
    logger.warn(
      `[@tsdown/css] \`css.inject\` is not supported for the \`${format}\` format and is ignored. Load the emitted CSS file manually.`,
    )
    inject = false
  }

  if (inject) {
    let outputFormat: InternalModuleFormat
    let pureCssChunks: Set<string> | undefined

    // CSS files to import instead of a pure CSS chunk, in execution order. The
    // chunk may import other pure CSS chunks, which are removed as well.
    const getCssFiles = (
      fileName: string,
      chunks: Record<string, RenderedChunk>,
      visited = new Set<string>(),
    ): string[] => {
      if (!cssConfig.css.splitting) return [cssConfig.css.fileName]
      const chunk = chunks[fileName]
      if (!chunk || visited.has(fileName)) return []
      visited.add(fileName)

      const files = chunk.imports.flatMap((imp) =>
        getCssFiles(imp, chunks, visited),
      )
      if (chunk.moduleIds.some((id) => styles.has(id))) {
        files.push(toCssFileName(fileName))
      }
      return files
    }

    const injectPlugin: Plugin = {
      name: '@tsdown/css:inject',

      renderStart({ format }) {
        outputFormat = format
        pureCssChunks = undefined
      },

      // Rolldown places `intro` after the shebang and directives (e.g.
      // `'use client'`) and keeps the sourcemap in sync.
      intro(chunk) {
        if (chunk.moduleIds.every((id) => !styles.has(id))) return ''
        const importPath = getRelativeImport(
          chunk.fileName,
          cssConfig.css.splitting
            ? toCssFileName(chunk.fileName)
            : cssConfig.css.fileName,
        )
        return outputFormat === 'es'
          ? `import '${importPath}';`
          : `require('${importPath}');`
      },

      // Rewrite imports of pure CSS chunks in-place to their CSS files, which
      // preserves import order. This must happen before minification:
      // `generateBundle` cannot update the sourcemap anymore.
      renderChunk(code, chunk, _, { chunks }) {
        pureCssChunks ??= findPureCssChunks(Object.values(chunks), styles)
        if (pureCssChunks.has(chunk.fileName)) return
        // Without splitting, all CSS lives in one file, which a chunk with
        // its own CSS already imports via `intro`.
        if (
          !cssConfig.css.splitting &&
          chunk.moduleIds.some((id) => styles.has(id))
        )
          return

        const magicString = new RolldownMagicString(code)
        const toPath = (cssFile: string) =>
          JSON.stringify(getRelativeImport(chunk.fileName, cssFile))
        const injected = new Set<string>()
        for (const { type, start, end, source, file } of findChunkImports(
          code,
          chunk,
          pureCssChunks,
        )) {
          const cssFiles = getCssFiles(file, chunks)

          if (type === 'ImportExpression' || !chunk.imports.includes(file)) {
            // Only chunks with a single CSS file are imported dynamically.
            // Keep comments such as `webpackChunkName`.
            magicString.overwrite(source.start, source.end, toPath(cssFiles[0]))
            continue
          }

          // One import of each CSS file is enough; CssPostPlugin removes the
          // remaining imports of pure CSS chunks.
          const newFiles = cssFiles.filter((cssFile) => !injected.has(cssFile))
          if (!newFiles.length) continue
          for (const cssFile of newFiles) injected.add(cssFile)
          magicString.overwrite(
            start,
            end,
            type === 'ImportDeclaration'
              ? newFiles.map((f) => `import ${toPath(f)};`).join('\n')
              : newFiles.map((f) => `require(${toPath(f)})`).join(', '),
          )
        }
        if (magicString.hasChanged()) return { code: magicString }
      },
    }
    postPlugins.push(injectPlugin)
  }

  postPlugins.push(CssPostPlugin(cssConfig.css, styles, composed))

  return {
    pre: [cssCompilePlugin],
    post: postPlugins,
  }
}

interface ProcessResult {
  code: string
  map?: string
  modules?: Record<string, string>
}

// `?inline` CSS is exported as a string, so its `@import` are always inlined
function getNeverBundle(
  id: string,
  config: CssPluginConfig,
): ResolvedCssOptions['neverBundle'] {
  return RE_INLINE.test(id) ? [] : config.css.neverBundle
}

function resolveCssModulesConfig(
  modulesOptions: CSSModulesOptions | false | undefined,
  lightningCssModules: boolean | CSSModulesConfig | undefined,
  isModule: boolean,
  logger: Logger,
): boolean | CSSModulesConfig | undefined {
  if (!isModule) return undefined

  const config = typeof modulesOptions === 'object' ? modulesOptions : undefined

  const cssModulesConfig: CSSModulesConfig =
    typeof lightningCssModules === 'object' ? { ...lightningCssModules } : {}
  if (typeof config?.generateScopedName === 'string') {
    cssModulesConfig.pattern = config.generateScopedName
  } else if (typeof config?.generateScopedName === 'function') {
    logger.warn(
      '[@tsdown/css] `generateScopedName` as a function is not supported with `transformer: "lightningcss"`. Use a string pattern or switch to `transformer: "postcss"`.',
    )
  }
  if (config?.scopeBehaviour === 'global') {
    cssModulesConfig.pattern = '[local]'
  }

  return Object.keys(cssModulesConfig).length > 0 ? cssModulesConfig : true
}

async function processWithLightningCSS(
  code: string,
  id: string,
  cleanId: string,
  deps: string[],
  config: CssPluginConfig,
  logger: Logger,
  isModule: boolean,
  isInline: boolean,
  composed: ComposedCssModules,
  cache: Map<string, Promise<RawLightningCssModule>>,
): Promise<ProcessResult> {
  const lang = getPreprocessorLangFromId(id)
  const cssModules = resolveCssModulesConfig(
    config.css.modules,
    config.css.lightningcss?.cssModules,
    isModule,
    logger,
  )

  if (lang) {
    const preResult = await compilePreprocessor(
      lang,
      code,
      cleanId,
      config.css.preprocessorOptions,
    )
    code = preResult.code
    deps.push(...preResult.deps)
  }

  const baseOptions = {
    target: config.css.target,
    lightningcss: config.css.lightningcss,
    minify: config.css.minify,
    cssModules,
    preprocessorOptions: config.css.preprocessorOptions,
    sourceMap: config.sourceMap,
    logger,
    neverBundle: getNeverBundle(id, config),
  }

  const bundleResult =
    isModule && !isInline
      ? await compileCssModuleWithLightningCSS(
          cleanId,
          { ...baseOptions, id, composed, cache },
          code,
        )
      : await bundleWithLightningCSS(cleanId, baseOptions, code)

  deps.push(...bundleResult.deps)
  return {
    code: bundleResult.code,
    map: bundleResult.map,
    modules: bundleResult.modules,
  }
}

async function processWithPostCSS(
  code: string,
  id: string,
  cleanId: string,
  deps: string[],
  config: CssPluginConfig,
  isModule: boolean,
  isInline: boolean,
  composed: ComposedCssModules,
  depCache: Map<string, PostCSSCompiledDep>,
): Promise<ProcessResult> {
  const lang = getPreprocessorLangFromId(id)

  if (lang) {
    const preResult = await compilePreprocessor(
      lang,
      code,
      cleanId,
      config.css.preprocessorOptions,
    )
    code = preResult.code
    deps.push(...preResult.deps)
  }

  const modulesConfig =
    typeof config.css.modules === 'object' ? config.css.modules : undefined

  const needInlineImport = code.includes('@import')
  const postcssResult = await runPostCSS(
    code,
    cleanId,
    config.css.postcss,
    config.cwd,
    needInlineImport,
    isModule
      ? {
          isModule: true,
          config: modulesConfig,
          composedContext: isInline
            ? undefined
            : {
                moduleId: id,
                composed,
                cache: depCache,
                ancestors: new Set([cleanId]),
                preprocess(depCode, filePath) {
                  const depLang = getPreprocessorLang(filePath)
                  if (!depLang)
                    return Promise.resolve({ code: depCode, deps: [] })
                  return compilePreprocessor(
                    depLang,
                    depCode,
                    filePath,
                    config.css.preprocessorOptions,
                  )
                },
                async finalizeCss(depCode, filePath) {
                  const res = await transformWithLightningCSS(
                    depCode,
                    filePath,
                    {
                      target: config.css.target,
                      lightningcss: config.css.lightningcss,
                      minify: config.css.minify,
                    },
                  )
                  return res.code
                },
              },
        }
      : undefined,
    config.sourceMap,
    getNeverBundle(id, config),
  )
  code = postcssResult.code
  deps.push(...postcssResult.deps)

  const transformResult = await transformWithLightningCSS(code, cleanId, {
    target: config.css.target,
    lightningcss: config.css.lightningcss,
    minify: config.css.minify,
    sourceMap: config.sourceMap,
    inputSourceMap: postcssResult.map,
  })

  // When LightningCSS skips its transform (no targets/minify), it returns no
  // map; fall back to the PostCSS map so the chain still has one.
  return {
    code: transformResult.code,
    map: transformResult.map ?? postcssResult.map,
    modules: postcssResult.modules,
  }
}
