import process from 'node:process'
import { cac, type CAC } from 'cac'
import { VERSION as rolldownVersion } from 'rolldown'
import { x } from 'tinyexec'
import pkg from '../package.json' with { type: 'json' }
import { enableDebug } from './features/debug.ts'
import { camelizeFlags } from './utils/flags.ts'
import { globalLogger } from './utils/logger.ts'
import { styleText } from './utils/style.ts'
import type { UserConfig } from './config.ts'

const RE_SOURCEMAP = /^(?:inline|hidden)$/

const cli = cac('tsdown')
cli.help().version(pkg.version)

cli
  .command('[...files]', 'Bundle files', {
    ignoreOptionDefaultValue: true,
    allowUnknownOptions: true,
  })
  .option('-c, --config <filename>', 'Use a custom config file')
  .option(
    '--config-loader <loader>',
    'Config loader to use: auto, native, tsx, unrun',
    { default: 'auto' },
  )
  .option('--no-config', 'Disable config file')
  .option('-f, --format <format>', 'Bundle format: esm, cjs, iife, umd', {
    default: 'esm',
  })
  .option('--clean', 'Clean output directory, --no-clean to disable')
  .option('--deps.never-bundle <module>', 'Mark dependencies as external')
  .option('--minify', 'Minify output')
  .option('--devtools', 'Enable devtools integration')
  .option('--debug [feat]', 'Show debug logs')
  .option('--target <target>', 'Bundle target, e.g "es2015", "esnext"')
  .option('-l, --logLevel <level>', 'Set log level: info, warn, error, silent')
  .option('--fail-on-warn', 'Fail on warnings')
  .option(
    '--no-write',
    'Disable writing files to disk, incompatible with watch mode',
  )
  .option('-d, --out-dir <dir>', 'Output directory', { default: 'dist' })
  .option('--treeshake', 'Tree-shake bundle', { default: true })
  .option('--sourcemap [mode]', 'Generate source map: true, inline, hidden', {
    default: false,
  })
  .option('--shims', 'Enable cjs and esm shims ', { default: false })
  .option('--platform <platform>', 'Target platform', {
    default: 'node',
  })
  .option('--dts', 'Generate dts files')
  .option('--publint', 'Enable publint', { default: false })
  .option('--attw', 'Enable Are the types wrong integration', {
    default: false,
  })
  .option('--unused', 'Enable unused dependencies check', { default: false })
  .option('-w, --watch [path]', 'Watch mode')
  .option('--ignore-watch <path>', 'Ignore custom paths in watch mode')
  .option('--from-vite [vitest]', 'Reuse config from Vite or Vitest')
  .option('--report', 'Size report', { default: true })
  .option('--env.* <value>', 'Define compile-time env variables')
  .option(
    '--env-file <file>',
    'Load environment variables from a file, can be repeated',
  )
  .option(
    '--env-prefix <prefix>',
    'Prefix for env variables to inject into the bundle',
    { default: 'TSDOWN_' },
  )
  .option('--on-success <command>', 'Command to run on success')
  .option('--copy <dir>', 'Copy files to output dir')
  .option('--tsconfig <tsconfig>', 'Set tsconfig path')
  .option('--unbundle', 'Unbundle mode')
  .option('--root <dir>', 'Root directory of input files')
  .option('--exe', 'Bundle as executable')
  .option('-W, --workspace [dir]', 'Enable workspace mode')
  .option(
    '--concurrency <count>',
    'Maximum number of Rolldown builds to run in parallel',
  )
  .option(
    '-F, --filter <pattern>',
    'Filter configs (cwd or name), e.g. /pkg-name$/ or pkg-name',
  )
  .option('--exports', 'Generate package exports for package.json')
  .action(async (input: string[], flags: UserConfig) => {
    globalLogger.level = flags.logLevel || 'info'
    globalLogger.info(
      `${styleText.blue(`tsdown v${pkg.version}`)} powered by ${styleText[
        '#ff7e17,yellow'
      ](`rolldown v${rolldownVersion}`)}`,
    )
    const { build } = await import('./build.ts')
    // `--sourcemap [mode]` also swallows a following entry file
    if (
      typeof flags.sourcemap === 'string' &&
      !RE_SOURCEMAP.test(flags.sourcemap)
    ) {
      input.push(flags.sourcemap)
      flags.sourcemap = true
    }
    if (input.length > 0) flags.entry = input
    await build(flags)
  })

cli
  .command(
    'create',
    '[deprecated] Create a tsdown project. Use "npx create-tsdown" instead.',
    { allowUnknownOptions: true },
  )
  .action(async () => {
    globalLogger.warn(
      `"tsdown create" is deprecated. Please use "npx create-tsdown" instead.`,
    )
    const { exitCode } = await x(
      'npx',
      ['-y', 'create-tsdown@latest', ...process.argv.slice(3)],
      { nodeOptions: { stdio: 'inherit' } },
    )
    process.exitCode = exitCode
  })

cli
  .command(
    'migrate',
    '[deprecated] Migrate from tsup to tsdown. Use "npx tsdown-migrate" instead.',
    { allowUnknownOptions: true },
  )
  .action(async () => {
    globalLogger.warn(
      `"tsdown migrate" is deprecated. Please use "npx tsdown-migrate" instead.`,
    )
    const { exitCode } = await x(
      'npx',
      ['-y', 'tsdown-migrate@latest', ...process.argv.slice(3)],
      { nodeOptions: { stdio: 'inherit' } },
    )
    process.exitCode = exitCode
  })

export function parseCLI(argv: string[]): ReturnType<CAC['parse']> {
  const parsed = cli.parse(argv, { run: false })
  camelizeFlags(parsed.options)
  return parsed
}

export async function runCLI(): Promise<void> {
  const { options } = parseCLI(process.argv)

  enableDebug(options.debug)

  try {
    await cli.runMatchedCommand()
  } catch (error: any) {
    globalLogger.error(String(error.stack || error.message))
    process.exit(1)
  }
}
