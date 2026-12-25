# CJS Default Export

How default exports are handled in CommonJS output.

## Overview

When an explicit CJS entry has **only a single default export**, tsdown exports it as `module.exports`, and as `export =` in the `.d.cts` file. Consumers can use `const greet = require('your-module')` directly.

**The `cjsDefault` option is deprecated.** Do not add it to new configs.

```ts
// src/index.ts
export default function greet() {
  console.log('Hello, world!')
}
```

```js
// dist/index.cjs
function greet() {
  console.log('Hello, world!')
}
module.exports = greet
```

```ts
// dist/index.d.cts
declare function greet(): void
export = greet
```

An entry with a default export and named exports keeps `exports.default`.

## Migrate from `cjsDefault`

- `cjsDefault: true`: remove it, this is the default behavior.
- `cjsDefault: false`: use the config below. Consumers then need `require('your-module').default`.

```ts
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs'],
  outputOptions: { exports: 'named' },
  dts: { cjsDefault: false },
})
```

## ESM-Only Packages

For new libraries, recommend ESM only with **named exports**. Node.js 20.19+ and 22.12+ can `require()` ES modules, and named exports work the same way in both.

Only if `require('your-module')` must return the default export directly (e.g. moving an existing CJS package to ESM only), also export it as `module.exports`:

```ts
export default function greet() {}
export { greet as 'module.exports' }
```

- `require()` no longer returns the other named exports.
- TypeScript users who `require()` the package need TypeScript 5.9+ with `module: node20` or `nodenext`. TypeScript 5.5 and older cannot parse the declaration file.
- Do not use it together with the `cjs` format. In CJS output it is a normal property, so `require()` returns an object.

## Entry Modules Only

In [unbundle mode](option-unbundle.md), imported modules that are emitted as non-entry chunks keep named CJS exports such as `exports.default`. If every source module is intended to be consumed independently, include all of them as entries:

```ts
export default defineConfig({
  entry: ['src/**/*.ts'],
  root: 'src',
  format: 'cjs',
  unbundle: true,
})
```

## Related Options

- [Output Format](option-output-format.md) - Module formats
- [Shims](option-shims.md) - ESM/CJS compatibility
