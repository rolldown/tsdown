import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { importWithError } from 'tsdown/internal'
import { getCssResolver, resolveWithResolver } from './resolve.ts'
import { matchSpecifier } from './utils.ts'
import type {
  CSSModulesOptions,
  PostCSSOptions,
  ResolvedCssOptions,
} from './options.ts'
import type { ComposedCssModules } from './post.ts'

interface PostCSSConfigResult {
  options: Record<string, any>
  plugins: any[]
}

interface PostCSSProcessResult {
  code: string
  deps: string[]
  map?: string
  modules?: Record<string, string>
}

export interface PostCSSCompiledDep {
  rawTokens: Record<string, string>
  deps: string[]
}

export interface PostCSSComposedContext {
  moduleId: string
  composed: ComposedCssModules
  cache: Map<string, PostCSSCompiledDep>
  ancestors: Set<string>
  preprocess?: (
    code: string,
    filePath: string,
  ) => Promise<{ code: string; deps: string[] }>
  finalizeCss?: (code: string, filePath: string) => Promise<string>
  onCycle?: () => void
  isDep?: boolean
}

export interface PostCSSModulesOptions {
  isModule: boolean
  config?: CSSModulesOptions
  composedContext?: PostCSSComposedContext
}

const RE_QUOTES = /^["']|["']$/g

const fileConfigCache = new Map<
  string,
  PostCSSConfigResult | null | Promise<PostCSSConfigResult | null>
>()

async function loadFileConfig(
  searchPath: string,
): Promise<PostCSSConfigResult | null> {
  const cached = fileConfigCache.get(searchPath)
  if (cached !== undefined) return cached

  const promise = (async (): Promise<PostCSSConfigResult | null> => {
    try {
      const postcssrc = (await import('postcss-load-config')).default
      const result = await postcssrc({}, searchPath)
      return {
        options: result.options,
        plugins: result.plugins,
      }
    } catch (error: any) {
      if (error.message?.includes('No PostCSS Config found')) {
        return null
      }
      throw error
    }
  })()

  fileConfigCache.set(searchPath, promise)
  const result = await promise
  fileConfigCache.set(searchPath, result)
  return result
}

function resolvePostCSSConfig(
  postcssOption: PostCSSOptions | undefined,
  cwd: string,
): PostCSSConfigResult | Promise<PostCSSConfigResult | null> {
  if (typeof postcssOption === 'object') {
    const { plugins, ...options } = postcssOption
    return { options, plugins: plugins || [] }
  }

  const searchPath = typeof postcssOption === 'string' ? postcssOption : cwd
  return loadFileConfig(searchPath)
}

export async function processWithPostCSS(
  code: string,
  filename: string,
  postcssOption: PostCSSOptions | undefined,
  cwd: string,
  injectImport?: boolean,
  modulesOptions?: PostCSSModulesOptions,
  sourceMap?: boolean,
  neverBundle?: ResolvedCssOptions['neverBundle'],
): Promise<PostCSSProcessResult> {
  const config = await resolvePostCSSConfig(postcssOption, cwd)

  const plugins: any[] = []

  let modules: Record<string, string> | undefined
  const directComposedDeps: string[] = []
  const transitiveWatchDeps: string[] = []

  if (modulesOptions?.isModule) {
    const postcssModules = await importWithError<{
      default: typeof import('postcss-modules')
    }>('postcss-modules')
    const rawConfig = modulesOptions.config as Record<string, any> | undefined
    const userGetJSON = modulesOptions.config?.getJSON
    const composedContext = modulesOptions.composedContext
    const useComposedLoader = composedContext != null && !rawConfig?.Loader

    const modulePluginOptions: Record<string, any> = {
      ...modulesOptions.config,
      // Composed dependencies must expose pre-convention class names so
      // `composes: foo-bar from './dep.module.css'` resolves even when
      // `localsConvention: 'camelCaseOnly'` is enabled.
      localsConvention: composedContext?.isDep
        ? undefined
        : modulesOptions.config?.localsConvention,
      getJSON(
        cssFileName: string,
        json: Record<string, string>,
        outputFileName: string,
      ) {
        modules = json
        if (!composedContext?.isDep) {
          userGetJSON?.(cssFileName, json, outputFileName)
        }
      },
    }

    if (useComposedLoader) {
      const userResolve = rawConfig?.resolve as
        | ((file: string, relativeTo: string) => string | Promise<string>)
        | undefined

      modulePluginOptions.Loader = class ComposedDepLoader {
        get finalSources(): never[] {
          return []
        }

        get finalSource(): string {
          return ''
        }

        get dependencies(): string[] {
          return [...directComposedDeps]
        }

        async fetch(
          rawFile: string,
          relativeTo: string,
        ): Promise<Record<string, string>> {
          const cleanFile = rawFile.replaceAll(RE_QUOTES, '')
          const resolvedByUser =
            typeof userResolve === 'function'
              ? await userResolve(cleanFile, relativeTo)
              : undefined
          const resolvedPath =
            resolvedByUser ||
            resolveWithResolver(getCssResolver(), cleanFile, relativeTo) ||
            path.resolve(path.dirname(relativeTo), cleanFile)

          if (!directComposedDeps.includes(resolvedPath)) {
            directComposedDeps.push(resolvedPath)
          }
          if (!transitiveWatchDeps.includes(resolvedPath)) {
            transitiveWatchDeps.push(resolvedPath)
          }

          if (composedContext.ancestors.has(resolvedPath)) {
            composedContext.onCycle?.()
            return {}
          }

          const cached = composedContext.cache.get(resolvedPath)
          if (cached) {
            for (const dep of cached.deps) {
              if (!transitiveWatchDeps.includes(dep)) {
                transitiveWatchDeps.push(dep)
              }
            }
            return cached.rawTokens
          }

          let depCode = await readFile(resolvedPath, 'utf8')
          const depWatchDeps: string[] = []
          if (composedContext.preprocess) {
            const pre = await composedContext.preprocess(depCode, resolvedPath)
            depCode = pre.code
            depWatchDeps.push(...pre.deps)
          }

          let depHitCycle = false
          const nextAncestors = new Set(composedContext.ancestors)
          nextAncestors.add(resolvedPath)

          const depResult = await processWithPostCSS(
            depCode,
            resolvedPath,
            postcssOption,
            cwd,
            depCode.includes('@import'),
            {
              isModule: true,
              config: modulesOptions.config,
              composedContext: {
                ...composedContext,
                moduleId: resolvedPath,
                ancestors: nextAncestors,
                isDep: true,
                onCycle() {
                  depHitCycle = true
                },
              },
            },
            false,
            neverBundle,
          )

          let finalDepCss = depResult.code
          if (composedContext.finalizeCss) {
            finalDepCss = await composedContext.finalizeCss(
              finalDepCss,
              resolvedPath,
            )
          }
          if (finalDepCss.length && !finalDepCss.endsWith('\n')) {
            finalDepCss += '\n'
          }
          composedContext.composed.styles.set(resolvedPath, finalDepCss)

          for (const dep of depResult.deps) {
            if (!depWatchDeps.includes(dep)) depWatchDeps.push(dep)
          }
          for (const dep of depWatchDeps) {
            if (!transitiveWatchDeps.includes(dep)) {
              transitiveWatchDeps.push(dep)
            }
          }

          const rawTokens = depResult.modules ?? {}
          if (depHitCycle) {
            composedContext.onCycle?.()
          } else {
            composedContext.cache.set(resolvedPath, {
              rawTokens,
              deps: depWatchDeps,
            })
          }

          return rawTokens
        }
      }
    }

    plugins.push(
      (postcssModules.default ?? postcssModules)(modulePluginOptions),
    )
  }

  if (injectImport) {
    const postcssImport: any = await importWithError('postcss-import')
    plugins.push(
      (postcssImport.default ?? postcssImport)({
        filter: (specifier: string) => !matchSpecifier(specifier, neverBundle),
      }),
    )
  }

  if (config) {
    plugins.push(...config.plugins)
  }

  if (!plugins.length && !config?.options.parser) {
    return { code, deps: [] }
  }

  const postcss = await importWithError<typeof import('postcss')>('postcss')
  const result = await postcss.default(plugins).process(code, {
    ...config?.options,
    from: filename,
    to: filename,
    map: sourceMap
      ? { inline: false, annotation: false, prev: false }
      : undefined,
  })

  if (modulesOptions?.composedContext && directComposedDeps.length) {
    modulesOptions.composedContext.composed.deps.set(
      modulesOptions.composedContext.moduleId,
      directComposedDeps,
    )
  }

  const deps: string[] = [...transitiveWatchDeps]
  for (const message of result.messages) {
    if (message.type === 'dependency') {
      const file = message.file as string
      if (!deps.includes(file)) deps.push(file)
    } else if (message.type === 'dir-dependency') {
      const { dir } = message
      if (typeof dir === 'string' && !deps.includes(dir)) {
        deps.push(dir)
      }
    }
  }

  return { code: result.css, deps, map: result.map?.toString(), modules }
}
