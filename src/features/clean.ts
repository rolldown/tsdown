import path from 'node:path'
import { createDebug } from 'obug'
import { glob } from 'tinyglobby'
import { fsRemove } from '../utils/fs.ts'
import { slash } from '../utils/general.ts'
import { globalLogger } from '../utils/logger.ts'
import type { ResolvedConfig, UserConfig } from '../config/index.ts'
import type { OutputAsset, OutputChunk } from 'rolldown'

const debug = createDebug('tsdown:clean')

const RE_LAST_SLASH = /[/\\]$/

export async function cleanOutDir(configs: ResolvedConfig[]): Promise<void> {
  const removes = new Set<string>()

  for (const config of configs) {
    if (config.devtools && (config.devtools.clean ?? true)) {
      config.clean.push('node_modules/.rolldown')
    }

    if (config.exe) {
      const exeOutDir = path.resolve(config.cwd, config.exe.outDir || 'build')
      config.clean.push(exeOutDir)
    }

    if (!config.clean.length) continue
    const files = await glob(config.clean, {
      cwd: config.cwd,
      absolute: true,
      onlyFiles: false,
      dot: true,
    })

    const normalizedOutDir = config.outDir.replace(RE_LAST_SLASH, '')
    const manifest = config.pkg && `${slash(config.pkg.packageJsonPath)}/`
    for (const file of files) {
      const normalizedFile = file.replace(RE_LAST_SLASH, '')
      if (normalizedFile !== normalizedOutDir) {
        if (manifest?.startsWith(`${normalizedFile}/`)) {
          throw new Error(
            `Cannot clean "${normalizedFile}": this would delete the project's package.json. Clean patterns are matched from the project root: "dist/**/*" matches the files in dist, "**/*" the whole project.`,
          )
        }
        removes.add(file)
      }
    }
  }
  if (!removes.size) return

  globalLogger.info(`Cleaning ${removes.size} files`)
  await Promise.all(
    [...removes].map(async (file) => {
      debug('Removing', file)
      await fsRemove(file)
    }),
  )
  debug('Removed %d files', removes.size)
}

export function resolveClean(
  clean: UserConfig['clean'],
  outDir: string,
  cwd: string,
): string[] {
  if (clean === true) {
    clean = [slash(outDir)]
  } else if (!clean) {
    clean = []
  }

  if (clean.some((item) => path.resolve(item) === cwd)) {
    throw new Error(
      'Cannot clean the current working directory. Please specify a different path to clean option.',
    )
  }

  return clean
}

export async function cleanChunks(
  outDir: string,
  chunks: Array<OutputAsset | OutputChunk>,
): Promise<void> {
  await Promise.all(
    chunks.map(async (chunk) => {
      const filePath = path.resolve(outDir, chunk.fileName)
      debug('Removing chunk file', filePath)
      await fsRemove(filePath)
    }),
  )
}
