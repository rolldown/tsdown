import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import oxfmtConfig from '@sxzz/eslint-config/oxfmt'
import { format } from 'oxfmt'
import { Application, type TypeDocOptions } from 'typedoc'

const LANGUAGES = ['zh-CN']
const tsconfig = '../tsconfig.json'

console.log('📚 Generating reference...')

// Generate API documentation
await runTypedoc(tsconfig)
console.log('✅ Reference generated successfully!')
console.log('📚 Beautifying reference structure...')

await rm('reference/api/index.md', { force: true })
await rm('reference/api/_media', { recursive: true, force: true })
await formatMarkdown('reference/api')

for (const language of LANGUAGES) {
  await rm(`${language}/reference/api`, { recursive: true, force: true })
  await cp(`reference/api`, `${language}/reference/api`, {
    recursive: true,
    force: true,
  })
}

/** Format the generated code blocks, which TypeDoc leaves unformatted. */
async function formatMarkdown(dir: string): Promise<void> {
  const { ignorePatterns: _, ...options } = oxfmtConfig
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.md')) continue
    const filePath = path.join(dir, file)
    const { code, errors } = await format(
      filePath,
      await readFile(filePath, 'utf8'),
      options,
    )
    if (errors.length) {
      throw new Error(`Failed to format ${filePath}: ${errors[0].message}`)
    }
    await writeFile(filePath, code)
  }
}

/**
 * Run TypeDoc with the specified tsconfig
 */
async function runTypedoc(tsconfig: string): Promise<void> {
  const options: TypeDocOptions &
    import('typedoc-plugin-markdown').PluginOptions = {
    tsconfig,
    plugin: ['typedoc-plugin-markdown', 'typedoc-vitepress-theme'],
    out: './reference/api',
    entryPoints: ['../src/index.ts'],
    excludeInternal: true,
    includeVersion: true,

    hideBreadcrumbs: true,
    useCodeBlocks: true,
    flattenOutputFiles: true,

    // @ts-expect-error VitePress config
    docsRoot: './reference',
  }
  const app = await Application.bootstrapWithPlugins(options)

  // May be undefined if errors are encountered.
  const project = await app.convert()

  if (project) {
    // Generate configured outputs
    await app.generateOutputs(project)
  } else {
    throw new Error('Failed to generate TypeDoc output')
  }
}
