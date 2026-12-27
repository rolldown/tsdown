import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { formatWithOptions, inspect, type Inspectable } from 'node:util'
import { createDebug } from 'obug'
import {
  VERSION as rolldownVersion,
  type BuildOptions,
  type ExternalOption,
  type ExternalOptionFunction,
  type InputOptions,
  type LogLevelOption,
  type OutputOptions,
  type Plugin,
  type RolldownPluginOption,
  type TransformOptions,
} from 'rolldown'
import { RE_DTS } from 'rolldown-plugin-dts/internal'
import { importGlobPlugin } from 'rolldown/experimental'
import pkg from '../../package.json' with { type: 'json' }
import { mergeUserOptions } from '../config/options.ts'
import { importWithError, pkgExists, toArray } from '../utils/general.ts'
import { createSuppressWarnings, LogLevels } from '../utils/logger.ts'
import { warnCjsPlatform } from './cjs.ts'
import { DepsPlugin } from './deps.ts'
import { NodeProtocolPlugin } from './node-protocol.ts'
import { resolveChunkAddon, resolveChunkFilename } from './output.ts'
import { getSideEffects, SideEffectsPlugin } from './pkg/side-effects.ts'
import { ReportPlugin } from './report.ts'
import { ShebangPlugin } from './shebang.ts'
import { ShimsPlugin } from './shims.ts'
import { WatchPlugin } from './watch.ts'
import type {
  DtsOptions,
  NormalizedFormat,
  ResolvedConfig,
  TsdownBundle,
} from '../config/types.ts'

const debug = createDebug('tsdown:rolldown')

const RE_CSS_LANGS = /\.(?:css|less|sass|scss|styl|stylus)$/

export async function getBuildOptions(
  config: ResolvedConfig,
  format: NormalizedFormat,
  configDeps: Set<string>,
  bundle: TsdownBundle,
  cjsDts: boolean = false,
  isDualFormat?: boolean,
): Promise<BuildOptions> {
  const inputOptions = await resolveInputOptions(
    config,
    format,
    configDeps,
    bundle,
    cjsDts,
    isDualFormat,
  )
  if (!cjsDts) warnCjsPlatform(config, inputOptions)

  const outputOptions: OutputOptions = await resolveOutputOptions(
    inputOptions,
    config,
    format,
    cjsDts,
  )

  const rolldownConfig: BuildOptions = {
    ...inputOptions,
    output: outputOptions,
    write: config.write,
  }
  debug(
    'rolldown config with format "%s" %O',
    cjsDts ? 'cjs dts' : format,
    rolldownConfig,
  )

  return rolldownConfig
}

async function resolveInputOptions(
  config: ResolvedConfig,
  format: NormalizedFormat,
  configDeps: Set<string>,
  bundle: TsdownBundle,
  cjsDts: boolean,
  isDualFormat?: boolean,
): Promise<InputOptions> {
  /// keep-sorted
  const {
    alias,
    checks: { legacyCjs, ...checks } = {},
    cjsDefault,
    cwd,
    deps,
    devtools,
    dts,
    entry,
    env,
    globImport,
    loader,
    logger,
    nameLabel,
    nodeProtocol,
    platform,
    plugins: userPlugins,
    report,
    target,
    treeshake,
    tsconfig,
    unused,
    watch,
  } = config
  const loggerLevelIndex = LogLevels[logger.level]
  const isSuppressed = createSuppressWarnings(logger.options?.suppressWarnings)

  const plugins: RolldownPluginOption = []

  if (nodeProtocol) {
    plugins.push(NodeProtocolPlugin(nodeProtocol))
  }

  if (
    config.pkg ||
    config.deps.neverBundle === true ||
    config.deps.dts.neverBundle === true
  ) {
    plugins.push(DepsPlugin(config, bundle))
  }

  if (dts) {
    const { dts: dtsPlugin } = await import('rolldown-plugin-dts')
    const options: DtsOptions = {
      cwd,
      tsconfig,
      logger,
      ...dts,
    }

    if (format === 'es') {
      plugins.push(dtsPlugin(options))
    } else if (cjsDts) {
      // `dtsOnly` cannot be combined with `entry`, so the entry filter is
      // applied to `input` below instead.
      const { entry: _, ...rest } = options
      plugins.push(
        dtsPlugin({
          ...rest,
          dtsOnly: true,
          cjsDefault: rest.cjsDefault ?? cjsDefault,
        }),
      )
    }
  }
  let cssPostPlugins: Plugin[] | undefined
  if (!cjsDts) {
    if (unused) {
      const { Unused } =
        await importWithError<typeof import('unplugin-unused')>(
          'unplugin-unused',
        )
      plugins.push(
        Unused.rolldown({
          root: cwd,
          ...unused,
        }),
      )
    }

    if (config.css !== false) {
      if (pkgExists('@tsdown/css')) {
        const { CssPlugin } = await import('@tsdown/css')
        const cssPlugins = CssPlugin(config, { logger, format })
        plugins.push(...cssPlugins.pre)
        cssPostPlugins = cssPlugins.post
      } else {
        plugins.push(CssGuardPlugin())
      }
    }

    plugins.push(ShebangPlugin(logger, cwd, nameLabel, isDualFormat))
    if (globImport) {
      plugins.push(importGlobPlugin({ root: cwd }))
    }
  }

  if (report && loggerLevelIndex >= 3 /* info */) {
    plugins.push(ReportPlugin(config, cjsDts, isDualFormat))
  }

  if (!cjsDts) {
    plugins.push(userPlugins)
  }

  // CSS post plugins must run AFTER user plugins so that user transforms
  // (e.g. Vue scoped CSS) are applied before CSS is collected and emitted.
  if (cssPostPlugins) {
    plugins.push(...cssPostPlugins)
  }

  // Watch plugin must run last so it only tracks chunks that are actually written.
  if (watch) {
    plugins.push(WatchPlugin(configDeps, bundle))
  }

  const define: TransformOptions['define'] = {
    ...config.define,
    ...Object.keys(env).reduce((acc, key) => {
      const value = JSON.stringify(env[key])
      acc[`process.env.${key}`] = value
      acc[`import.meta.env.${key}`] = value
      return acc
    }, Object.create(null)),
  }

  if (!cjsDts) {
    plugins.push(ShimsPlugin(config, format))
  }

  // `neverBundle: true` is handled by DepsPlugin instead of rolldown's
  // `external` option, as it requires resolving `#` subpath imports.
  const jsNeverBundle = deps.neverBundle === true ? undefined : deps.neverBundle
  const dtsNeverBundle =
    deps.dts.neverBundle === true ? undefined : deps.dts.neverBundle
  const dtsExternal = dtsNeverBundle
    ? functionifyExternal(dtsNeverBundle)
    : undefined
  let external: ExternalOption | undefined
  if (jsNeverBundle && dtsExternal) {
    const jsExternal = functionifyExternal(jsNeverBundle)
    external = (id, importer, ...args) => {
      const isDts = importer ? RE_DTS.test(importer) : false
      return (isDts ? dtsExternal : jsExternal)(id, importer, ...args)
    }
  } else if (dtsExternal) {
    external = (id, importer, ...args) => {
      const isDts = importer ? RE_DTS.test(importer) : false
      return isDts ? dtsExternal(id, importer, ...args) : undefined
    }
  } else {
    external = jsNeverBundle
  }

  const logLevel: LogLevelOption =
    // When failOnWarn is enabled, ensure rolldown's log level is at least
    // 'warn' so its defaultHandler can escalate warnings to build errors.
    logger.options?.failOnWarn && loggerLevelIndex < 2 /* warn */
      ? 'warn'
      : logger.level === 'error'
        ? 'silent'
        : logger.level

  const inputOptions = await mergeUserOptions(
    {
      input: cjsDts && dts ? filterDtsEntry(entry, cwd, dts) : entry,
      cwd,
      external,
      resolve: {
        alias,
      },
      tsconfig: tsconfig ?? undefined,
      treeshake,
      platform: cjsDts || format === 'cjs' ? 'node' : platform,
      transform: {
        target,
        define,
      },
      plugins,
      moduleTypes: {
        '.node': 'copy',
        ...loader,
      },
      logLevel,
      onLog(level, log, defaultHandler) {
        // suppress mixed export warnings if cjsDefault is enabled
        if (cjsDefault && log.code === 'MIXED_EXPORTS') return
        // suppress warnings matching the user's `suppressWarnings` patterns,
        // before `failOnWarn` can escalate them to build errors
        if (level === 'warn' && isSuppressed(log.message)) return
        if (
          logger.options?.failOnWarn &&
          level === 'warn' &&
          log.code !== 'PLUGIN_TIMINGS'
        )
          defaultHandler('error', log)
        defaultHandler(level, log)
      },
      devtools: devtools || undefined,
      checks,
    },
    config.inputOptions,
    [format, { cjsDts, config }],
  )

  const sideEffects = getSideEffects(config)
  if (sideEffects && config.pkg && !cjsDts) {
    // Checked after merging, as the user's `inputOptions` can set it too.
    // `true` is Rolldown's default, which reads the generated field.
    const { treeshake } = inputOptions
    const { moduleSideEffects = true } =
      typeof treeshake === 'object' ? treeshake : {}
    // Runs first, so that other plugins can still change the values
    inputOptions.plugins = [
      SideEffectsPlugin(config, sideEffects, moduleSideEffects === true),
      inputOptions.plugins,
    ]
  }

  return inputOptions
}

/**
 * Applies `dts.entry` to the entries of a declaration-only build, matching
 * the way rolldown-plugin-dts filters entries in a regular build.
 */
function filterDtsEntry(
  entry: Record<string, string>,
  cwd: string,
  { entry: patterns, cwd: dtsCwd = cwd }: DtsOptions,
): Record<string, string> {
  if (patterns === undefined) return entry

  const includes: string[] = []
  const ignores: string[] = []
  for (const pattern of toArray(patterns)) {
    if (pattern[0] === '!') ignores.push(pattern.slice(1))
    else includes.push(pattern)
  }

  return Object.fromEntries(
    Object.entries(entry).filter(([, file]) => {
      const id = path.relative(dtsCwd, path.resolve(cwd, file))
      return (
        includes.some((p) => path.matchesGlob(id, p)) &&
        ignores.every((p) => !path.matchesGlob(id, p))
      )
    }),
  )
}

async function resolveOutputOptions(
  inputOptions: InputOptions,
  config: ResolvedConfig,
  format: NormalizedFormat,
  cjsDts: boolean,
): Promise<OutputOptions> {
  /// keep-sorted
  const { banner, cjsDefault, footer, minify, outDir, sourcemap, unbundle } =
    config

  let outputOptions: OutputOptions | undefined
  const [entryFileNames, chunkFileNames] = resolveChunkFilename(
    config,
    inputOptions,
    format,
    cjsDts,
    () => outputOptions?.hashCharacters,
  )
  outputOptions = await mergeUserOptions(
    {
      format: cjsDts ? 'es' : format,
      name: config.globalName,
      sourcemap,
      dir: outDir,
      exports: cjsDefault ? 'auto' : 'named',
      minify: !cjsDts && minify,
      entryFileNames,
      chunkFileNames,
      preserveModules: unbundle,
      preserveModulesRoot: unbundle ? config.root : undefined,
      postBanner: resolveChunkAddon(banner, format),
      postFooter: resolveChunkAddon(footer, format),
      // Lowercase only, safe on case-insensitive file systems.
      hashCharacters: 'hex',
      codeSplitting: config.exe ? false : undefined,
      minifyInternalExports: false,
    },
    config.outputOptions,
    [format, { cjsDts, config }],
  )
  return outputOptions
}

export async function getDebugRolldownDir(): Promise<string | undefined> {
  if (debug.enabled) {
    return await mkdtemp(path.join(tmpdir(), 'tsdown-config-'))
  }
}

export async function debugBuildOptions(
  dir: string,
  name: string | undefined,
  format: NormalizedFormat,
  buildOptions: BuildOptions,
): Promise<void> {
  const outFile = path.join(dir, `rolldown.config.${format}.js`)

  handlePluginInspect(buildOptions.plugins)
  const serialized = formatWithOptions(
    {
      depth: null,
      maxArrayLength: null,
      maxStringLength: null,
    },
    buildOptions,
  )
  const code = `/*
Auto-generated rolldown config for tsdown debug purposes
tsdown v${pkg.version}, rolldown v${rolldownVersion}
Generated on ${new Date().toISOString()}
Package name: ${name || 'not specified'}
*/

export default ${serialized}\n`
  await writeFile(outFile, code)
  debug(
    'Wrote debug rolldown config for "%s" (%s) -> %s',
    name || 'default name',
    format,
    outFile,
  )
}

function handlePluginInspect(plugins: RolldownPluginOption) {
  if (Array.isArray(plugins)) {
    for (const plugin of plugins) {
      handlePluginInspect(plugin)
    }
  } else if (
    typeof plugins === 'object' &&
    plugins !== null &&
    'name' in plugins
  ) {
    ;(plugins as any as Inspectable)[inspect.custom] = function (
      depth,
      options,
      inspect,
    ) {
      if ('_options' in plugins) {
        return inspect(
          { name: plugins.name, options: (plugins as any)._options },
          options,
        )
      } else {
        return `"rolldown plugin: ${plugins.name}"`
      }
    }
  }
}

export function CssGuardPlugin(): Plugin {
  return {
    name: 'tsdown:css-guard',
    transform: {
      order: 'post',
      filter: { id: RE_CSS_LANGS },
      handler(_code, id) {
        throw new Error(
          `CSS file "${id}" was encountered but \`@tsdown/css\` is not installed. ` +
            `Please install it: \`npm install @tsdown/css\``,
        )
      },
    },
  }
}

function functionifyExternal(external: ExternalOption): ExternalOptionFunction {
  if (typeof external === 'function') {
    return external
  }
  external = toArray(external)
  return (id) => {
    return external.some((item) =>
      item instanceof RegExp ? item.test(id) : item === id,
    )
  }
}
