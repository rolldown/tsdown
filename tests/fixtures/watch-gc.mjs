import assert from 'node:assert/strict'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { build } from '../../src/build.ts'
import { replaceFile } from '../watch-utils.ts'

const builds = {
  initial: Promise.withResolvers(),
  middle: Promise.withResolvers(),
  current: Promise.withResolvers(),
}
const handle = await build({
  entry: 'index.ts',
  watch: true,
  tsconfig: false,
  hooks: {
    'build:done': ({ options, chunks }) => {
      const dir = path.basename(options.outDir)
      builds[dir].resolve(new WeakRef(chunks[0]))
    },
  },
})

try {
  await builds.initial.promise
  for (const outDir of ['middle', 'current']) {
    await replaceFile('tsdown.config.json', JSON.stringify({ outDir }))
    await builds[outDir].promise
  }

  // WeakRef targets stay alive until the current job finishes.
  const middle = await builds.middle.promise
  for (let i = 0; i < 5; i++) {
    await setImmediate()
    globalThis.gc()
  }
  assert.ok(!middle.deref(), 'the original handle retained the middle build')
} finally {
  await handle.watch.close()
}
