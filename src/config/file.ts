import { readFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { depsStore, init, isSupported } from 'import-without-cache'
import { createDebug } from 'obug'
import { createConfigCoreLoader } from 'unconfig-core'
import { fsStat } from '../utils/fs.ts'
import { importWithError, toArray } from '../utils/general.ts'
import { globalLogger } from '../utils/logger.ts'
import { styleText } from '../utils/style.ts'
import type {
  InlineConfig,
  UserConfig,
  UserConfigExport,
  UserConfigFnContext,
} from './types.ts'
import type {
  ConfigEnv,
  UserConfig as ViteUserConfig,
  UserConfigExport as ViteUserConfigExport,
} from 'vite'

const debug = createDebug('tsdown:config:file')

export async function loadViteConfig(
  prefix: string,
  cwd: string,
  configLoader: InlineConfig['configLoader'],
): Promise<{ config: ViteUserConfig; deps?: Set<string> } | undefined> {
  const { loader, parser } = createParser(configLoader)
  debug('Loading Vite config via loader: ', loader)
  const [result] = await createConfigCoreLoader<
    [exported: ViteUserConfigExport, deps: Set<string>]
  >({
    sources: [
      {
        files: [`${prefix}.config`],
        extensions: ['js', 'mjs', 'ts', 'cjs', 'mts', 'cts'],
        parser,
      },
    ],
    cwd,
  }).load(true)
  if (!result) return

  let {
    config: [exported, deps],
    source,
  } = result
  globalLogger.info(`Using Vite config: ${styleText.underline(source)}`)

  exported = await exported
  if (typeof exported === 'function') {
    exported = await exported({
      command: 'build',
      mode: 'production',
    } satisfies ConfigEnv)
  }

  return {
    config: exported,
    deps,
  }
}

const configPrefix = 'tsdown.config'

export interface LoadedConfigFile {
  configs: UserConfig[]
  deps?: Set<string>
  file?: string
  /** The raw export, before a config function is called. */
  exported?: UserConfigExport
}

/**
 * `workspace` is the package directory when loading a workspace package.
 * `root` is reused instead of loading the same config file again.
 */
export async function loadConfigFile(
  inlineConfig: InlineConfig,
  context: UserConfigFnContext,
  workspace?: string,
  root?: Pick<LoadedConfigFile, 'file' | 'exported'>,
): Promise<LoadedConfigFile> {
  let cwd = inlineConfig.cwd || process.cwd()

  let { config: filePath } = inlineConfig
  if (filePath === false) return { configs: [{}] }

  let overrideConfig = false
  if (typeof filePath === 'string') {
    const stats = await fsStat(filePath)
    if (stats) {
      const resolved = path.resolve(filePath)
      if (stats.isFile()) {
        overrideConfig = true
        filePath = resolved
        cwd = path.dirname(filePath)
      } else if (stats.isDirectory()) {
        cwd = resolved
      }
    }
  }

  const { loader, parser } = createParser(inlineConfig.configLoader)
  debug('Using config loader:', loader)

  const sources = overrideConfig
    ? [
        {
          files: [filePath as string],
          extensions: [],
          parser,
        },
      ]
    : [
        {
          files: [configPrefix],
          extensions: ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs', 'json'],
          parser,
        },
        { files: ['package.json'], parser },
      ]

  const configLoader = createConfigCoreLoader<
    [exported: UserConfigExport, deps: Set<string>]
  >({
    sources,
    cwd,
    stopAt: workspace && path.dirname(workspace),
  })
  const [found] = await configLoader.findConfigs()

  let exported: UserConfigExport = []
  let file: string | undefined
  let deps: Set<string> | undefined
  if (found && root?.file && path.resolve(found) === path.resolve(root.file)) {
    // A static root config is already the base config; a config function
    // runs again with the package context.
    debug('reuse the root config file %s', found)
    if (typeof root.exported !== 'function') return { configs: [{}] }
    exported = root.exported
  } else {
    const [result] = await configLoader.load()
    if (result) {
      ;({
        config: [exported, deps],
        source: file,
      } = result)

      globalLogger.info(
        `config file: ${styleText.underline(file)}`,
        loader === 'native' ? '' : `(${loader})`,
      )

      exported = await exported
    }
  }

  const raw = exported
  if (typeof exported === 'function') {
    exported = await exported(inlineConfig, context)
  }

  exported = toArray(exported)
  if (exported.length === 0) {
    exported.push({})
  }

  if (exported.some((config) => typeof config === 'function')) {
    throw new Error(
      'Function should not be nested within multiple tsdown configurations. It must be at the top level.\nExample: export default defineConfig(() => [...])',
    )
  }

  // In a workspace, configs default to the package directory, even when
  // `workspace.config` points to a shared file elsewhere.
  const baseDir = workspace || cwd
  return {
    configs: exported.map((config) => ({
      ...config,
      cwd: config.cwd ? path.resolve(baseDir, config.cwd) : baseDir,
    })),
    deps,
    file,
    exported: raw,
  }
}

type Parser = 'native' | 'tsx' | 'unrun'

const isBun = !!process.versions.bun
const nativeTS = process.features.typescript || process.versions.deno
const autoLoader: Parser =
  isBun || (nativeTS && isSupported) ? 'native' : 'unrun'

function createParser(configLoader: InlineConfig['configLoader'] = 'auto') {
  const isAuto = configLoader === 'auto'
  const loader: Parser = isAuto ? autoLoader : configLoader

  const parser = async (filepath: string) => {
    const basename = path.basename(filepath)
    const isPkgJson = basename === 'package.json'
    const isJSON =
      basename === configPrefix || isPkgJson || basename.endsWith('.json')
    if (isJSON) {
      const contents = await readFile(filepath, 'utf8')
      const parsed = JSON.parse(contents)
      const config = isPkgJson ? parsed?.tsdown : parsed
      return [config, new Set([filepath])]
    }

    switch (loader) {
      case 'native':
        return nativeImport(filepath)
      case 'tsx':
        return tsxImport(filepath)
      case 'unrun':
        return unrunImport(filepath, isAuto)
      default:
        throw new Error(`Unknown config loader: ${loader}`)
    }
  }
  return { loader, parser }
}

async function nativeImport(
  id: string,
): Promise<[module: unknown, deps: Set<string>]> {
  const deps = new Set<string>([id])

  const url = pathToFileURL(id)
  const importAttributes: Record<string, string> = Object.create(null)
  if (isSupported) {
    importAttributes.cache = 'no'
    init({ skipNodeModules: true })
  } else if (!isBun) {
    url.searchParams.set('no-cache', crypto.randomUUID())
  }

  const mod = await depsStore.run(deps, () =>
    import(url.href, {
      with: importAttributes,
    }).catch((error) => {
      const cannotFindModule = error?.message?.includes?.('Cannot find module')
      if (cannotFindModule) {
        const configError = new Error(
          `Failed to load the config file. Try setting the --config-loader CLI flag to \`tsx\` or \`unrun\`.\n\n${error.message}`,
          { cause: error },
        )
        throw configError
      }

      if (String(error).includes('not supported in strip-only mode')) {
        const configError = new Error(
          `Failed to load the config file because it contains TypeScript-specific syntax that Node.js cannot execute directly. Please set the --config-loader CLI flag to \`tsx\` or \`unrun\`.\n\n${error.message}`,
          { cause: error },
        )
        throw configError
      }

      const nodeInternalBug =
        typeof error?.stack === 'string' &&
        error.stack.includes('node:internal/modules/esm/translators')
      if (nodeInternalBug) {
        const configError = new Error(
          `Failed to load the config file due to a known Node.js bug. Try setting the --config-loader CLI flag to \`tsx\` or \`unrun\`, or upgrading Node.js to v24.11.1 or later.\n\n${error.message}`,
          { cause: error },
        )
        throw configError
      }

      throw error
    }),
  )

  const config = mod?.default || mod
  return [config, deps]
}

async function tsxImport(
  id: string,
): Promise<[module: unknown, deps: Set<string>]> {
  const { tsImport } =
    await importWithError<typeof import('tsx/esm/api')>('tsx/esm/api')
  const module = await tsImport(pathToFileURL(id).href, import.meta.url)
  return [module?.default || module, new Set([id])]
}

async function unrunImport(
  id: string,
  isAuto: boolean,
): Promise<[module: unknown, deps: Set<string>]> {
  const { unrun } = await importWithError<typeof import('unrun')>(
    'unrun',
  ).catch((error) => {
    // Only explain the fallback when the auto loader picked unrun because the
    // runtime lacks native TypeScript support; an explicit choice needs no hint.
    if (!isAuto || isBun || nativeTS) throw error
    throw new Error(
      `Failed to import module "unrun". The current runtime does not support TypeScript natively, so tsdown loads the config file with \`unrun\` by default. Please install \`unrun\`, or set the --config-loader CLI flag to another installed loader, such as \`tsx\`.`,
      { cause: error },
    )
  })
  const { module, dependencies } = await unrun({
    path: pathToFileURL(id).href,
  })

  return [module, new Set(dependencies)]
}
