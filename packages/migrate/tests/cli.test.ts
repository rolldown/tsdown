import { spawnSync } from 'node:child_process'
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, test } from 'vitest'

const cliPath = path.resolve(import.meta.dirname, '../src/run.ts')
const tsdownPath = path.resolve(import.meta.dirname, '../../../src/run.ts')
const fixturesPath = path.resolve(import.meta.dirname, 'fixtures/monorepo')
const temporaryDirectories: string[] = []

async function createFixture(relativePath: string): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'tsdown-migrate-'))
  temporaryDirectories.push(directory)
  await cp(path.join(fixturesPath, relativePath), directory, {
    recursive: true,
  })
  return directory
}

function runMigration(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 5_000,
  })
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true })),
  )
})

describe('non-interactive CLI', () => {
  test('requires explicit confirmation before changing files', async () => {
    const directory = await createFixture('packages/pkg1')
    const packageJsonPath = path.join(directory, 'package.json')
    const packageJson = await readFile(packageJsonPath, 'utf8')

    const result = runMigration(directory, [])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      'Non-interactive migration requires explicit confirmation. Re-run with --yes.',
    )
    expect(result.stderr).not.toContain('TTY initialization failed')
    expect(await readFile(packageJsonPath, 'utf8')).toBe(packageJson)
    await expect(
      access(path.join(directory, 'tsdown.config.ts')),
    ).rejects.toThrow()
  })

  test('migrates without prompts when installation is skipped', async () => {
    const directory = await createFixture('packages/pkg1')

    const result = runMigration(directory, ['--yes', '--no-install'])

    expect(result.status).toBe(0)

    const packageJson = JSON.parse(
      await readFile(path.join(directory, 'package.json'), 'utf8'),
    )
    expect(packageJson.devDependencies).toHaveProperty('tsdown')
    expect(packageJson.devDependencies).not.toHaveProperty('tsup')
    await expect(
      access(path.join(directory, 'tsdown.config.ts')),
    ).resolves.toBeUndefined()
    await expect(
      access(path.join(directory, 'tsup.config.ts')),
    ).rejects.toThrow()
  })

  test('preserves project files when building a migrated clean list', async () => {
    const directory = await createFixture('packages/pkg1')
    const manifest = path.join(directory, 'package.json')
    const source = path.join(directory, 'src/index.ts')
    const git = path.join(directory, '.git')
    const head = path.join(git, 'HEAD')
    const styles = path.join(directory, 'dist/styles.css')
    const list = '["**/*", "!styles.css"]'
    await writeFile(
      manifest,
      '{"type":"module","devDependencies":{"tsup":"8.5.1"}}',
    )
    await writeFile(source, 'export const value = 1')
    await mkdir(git)
    await writeFile(head, 'ref: refs/heads/main\n')
    await mkdir(path.dirname(styles))
    await writeFile(styles, 'body { color: red }\n')
    await writeFile(
      path.join(directory, 'tsup.config.ts'),
      `const defaults = { entry: ['src/index.ts'], clean: ${list} }; export default { ...defaults }`,
    )

    const migration = runMigration(directory, ['--yes', '--no-install'])
    const build = spawnSync(process.execPath, ['-C', 'dev', tsdownPath], {
      cwd: directory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
    })

    expect(migration.status).toBe(0)
    await expect(readFile(source, 'utf8')).resolves.toBe(
      'export const value = 1',
    )
    await expect(access(manifest)).resolves.toBeUndefined()
    await expect(readFile(head, 'utf8')).resolves.toBe('ref: refs/heads/main\n')
    await expect(readFile(styles, 'utf8')).resolves.toBe(
      'body { color: red }\n',
    )
    expect(build.status).toBe(0)
    expect(migration.stderr).toContain(list)
    await expect(
      access(path.join(directory, 'dist/index.cjs')),
    ).resolves.toBeUndefined()
  })

  test.each(['object', 'array'])(
    'disables literal clean lists from the package.json tsup %s',
    async (kind) => {
      const directory = await createFixture('packages/pkg1')
      const manifest = path.join(directory, 'package.json')
      const config = { entry: ['src/index.ts'], clean: ['**/*', '!styles.css'] }
      await writeFile(
        manifest,
        JSON.stringify({
          type: 'module',
          devDependencies: { tsup: '8.5.1' },
          tsup: kind === 'object' ? config : [config, { clean: true }],
        }),
      )

      const migration = runMigration(directory, ['--yes', '--no-install'])
      const pkg = JSON.parse(await readFile(manifest, 'utf8'))
      const expected = { ...config, clean: false }
      expect(migration.status).toBe(0)
      expect(migration.stderr).toContain(JSON.stringify(config.clean))
      expect(pkg.tsdown).toEqual(
        kind === 'object' ? expected : [expected, { clean: true }],
      )
    },
  )

  test('preserves whole-output cleanup in package.json tsup lists', async () => {
    const directory = await createFixture('packages/pkg1')
    const manifest = path.join(directory, 'package.json')
    await writeFile(
      manifest,
      JSON.stringify({
        devDependencies: { tsup: '8.5.1' },
        tsup: [
          { clean: ['dist/*.js'] },
          { clean: [] },
          { clean: ['../types'] },
          { clean: [123] },
        ],
      }),
    )
    const migration = runMigration(directory, ['--yes', '--no-install'])
    expect(migration.status).toBe(0)
    expect(JSON.parse(await readFile(manifest, 'utf8')).tsdown).toEqual([
      { clean: true },
      { clean: true },
      { clean: false },
      { clean: false },
    ])
    expect(migration.stderr).toContain('["../types"]')
    expect(migration.stderr).toContain('[123]')
    expect(migration.stderr).not.toContain('["dist/*.js"]')
    expect(migration.stderr).not.toContain('Replaced `clean: []`')
  })

  test('reports a replacement only when the migrated tsup field supplies the config', async () => {
    const directory = await createFixture('packages/pkg1')
    const manifest = path.join(directory, 'package.json')
    const tsdown = { clean: ['keep-in-existing-config.txt'] }
    await writeFile(
      manifest,
      JSON.stringify({
        devDependencies: { tsup: '8.5.1' },
        tsup: { clean: ['tsup-out-dir.txt'] },
        tsdown,
      }),
    )
    const result = runMigration(directory, ['--yes', '--no-install'])
    expect(result.status).toBe(0)
    expect(JSON.parse(await readFile(manifest, 'utf8')).tsdown).toEqual(tsdown)
    expect(result.stderr).not.toContain('Replaced `clean:')
  })

  test.each([
    [
      'const files = ["**/*"]; export default { clean: files }',
      'clean: files',
      true,
    ],
    [
      'export default { clean: process.env.CI ? ["**/*"] : false }',
      'clean: process.env.CI ? ["**/*"] : false',
      true,
    ],
    [
      'const list = ["**/*"]; export default { clean: false || list }',
      'clean: false || list',
      true,
    ],
    [
      'export default { clean: !false ? ["**/*"] : false }',
      'clean: !false ? ["**/*"] : false',
      true,
    ],
    [
      'const list = ["**/*"]; export default { clean: !true || list }',
      'clean: !true || list',
      true,
    ],
    [
      'const presets = { main: { clean: ["**/*"] } }; export default presets.main',
      'clean: ["**/*"]',
      true,
    ],
    [
      'const opts = {}; opts.clean = ["**/*"]; export default opts',
      'opts.clean = ["**/*"]',
      true,
    ],
    ['const clean = ["**/*"]; export default { clean }', '{ clean,', true],
    [
      'export default { clean: ["**/*"] as string[] }',
      'clean: ["**/*"] as string[]',
      true,
    ],
    [
      'const base = { clean: ["**/*"] }; export default { ...base }',
      'clean: ["**/*"]',
      true,
    ],
    [
      'const settings = { clean: ["foo"], nested: { entry: [] } }; export default { plugins: [plugin(settings)] }',
      'clean: ["foo"]',
      true,
    ],
    [
      'export default () => { const settings = { clean: ["foo"] }; return { plugins: [plugin(settings)] } }',
      'const settings = { clean: ["foo"] }',
      true,
    ],
    [
      'export default { clean: true, plugins: [{ clean: ["foo"] }, { clean: [] }] }',
      'plugins: [{ clean: ["foo"] }, { clean: [] }]',
      true,
    ],
    [
      'export default [{ "clean": false }, { clean: !enabled }, { clean: true }]',
      '"clean": false',
      false,
    ],
  ])(
    'warns once if a clean value may still be a list: %s',
    async (input, original, warn) => {
      const directory = await createFixture('packages/pkg1')
      await writeFile(path.join(directory, 'tsup.config.ts'), input)

      const migration = runMigration(directory, ['--yes', '--no-install'])
      expect(migration.status).toBe(0)
      expect(
        await readFile(path.join(directory, 'tsdown.config.ts'), 'utf8'),
      ).toContain(original)
      expect(
        migration.stderr.split('If `clean` can be a list').length - 1,
      ).toBe(warn ? 1 : 0)
    },
  )

  test('fails before changing files when no package manager is detected', async () => {
    const directory = await createFixture('packages/pkg1')
    const packageJsonPath = path.join(directory, 'package.json')
    const packageJson = await readFile(packageJsonPath, 'utf8')

    const result = runMigration(directory, ['--yes'])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      'Unable to detect a package manager in a non-interactive environment.',
    )
    expect(await readFile(packageJsonPath, 'utf8')).toBe(packageJson)
    await expect(
      access(path.join(directory, 'tsdown.config.ts')),
    ).rejects.toThrow()
  })

  test('uses an explicitly selected package manager', async () => {
    const directory = await createFixture('packages/pkg1')

    const result = runMigration(directory, [
      '--dry-run',
      '--package-manager',
      'pnpm',
    ])
    const output = `${result.stdout}${result.stderr}`

    expect(result.status).toBe(0)
    expect(output).not.toContain('Choose the agent')
    expect(output).not.toContain('TTY initialization failed')
  })

  test('auto-detects the package manager', async () => {
    const directory = await createFixture('apps/pkg3')

    const result = runMigration(directory, ['--dry-run'])
    const output = `${result.stdout}${result.stderr}`

    expect(result.status).toBe(0)
    expect(output).not.toContain('Choose the agent')
    expect(output).not.toContain('TTY initialization failed')
  })

  test('rejects an unsupported package manager', async () => {
    const directory = await createFixture('packages/pkg1')

    const result = runMigration(directory, [
      '--dry-run',
      '--package-manager',
      'invalid',
    ])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Unsupported package manager "invalid".')
  })
})
