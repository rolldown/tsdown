import assert from 'node:assert/strict'
import { rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { build } from '../../src/build.ts'

const builds = new Map(
  ['initial', 'middle', 'current'].map((dir) => [dir, Promise.withResolvers()]),
)
const handle = await build({
  entry: 'index.ts',
  watch: true,
  tsconfig: false,
  hooks: {
    'build:done': ({ options, chunks }) => {
      builds.get(path.basename(options.outDir)).resolve(new WeakRef(chunks[0]))
    },
  },
})

try {
  await builds.get('initial').promise
  for (const outDir of ['middle', 'current']) {
    await writeFile('config.tmp', JSON.stringify({ outDir }))
    await rename('config.tmp', 'tsdown.config.json')
    await builds.get(outDir).promise
  }

  // WeakRef targets stay alive until the current job finishes.
  const middle = await builds.get('middle').promise
  for (let i = 0; i < 5; i++) {
    await setImmediate()
    globalThis.gc()
  }
  assert.ok(!middle.deref(), 'the original handle retained the middle build')
} finally {
  await handle.watch.close()
}
