# CJS Default Export

When a CommonJS (CJS) entry module has only a default export, `tsdown` exports it as `module.exports`, so `require('your-module')` returns it directly.

> [!WARNING]
> The `cjsDefault` option is deprecated. See [Migrate from `cjsDefault`](#migrate-from-cjsdefault).

## How It Works

When an explicit entry module has **only a single default export** and the output format is set to CJS, `tsdown` will automatically transform:

- `export default ...`
  into
  `module.exports = ...` in the generated JavaScript file.

For TypeScript declaration files (`.d.ts`), it will transform:

- `export default ...`
  into
  `export = ...`

This ensures that consumers using CommonJS require syntax (`require('your-module')`) will receive the default export directly, improving interoperability with tools and environments that expect this behavior.

> [!NOTE]
> This only applies to explicit entry modules. In [unbundle mode](./unbundle.md), imported modules that are emitted as non-entry chunks keep named CJS exports such as `exports.default`. CJS is considered legacy and is supported in maintenance-only mode, so this behavior will not be extended to non-entry chunks.

If every source module is intended to be consumed independently, include all of them as entries:

```ts
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/**/*.ts'],
  root: 'src',
  format: 'cjs',
  unbundle: true,
})
```

## Example

**Source Module:**

```ts
// src/index.ts
export default function greet() {
  console.log('Hello, world!')
}
```

**Generated CJS Output:**

```js
// dist/index.cjs
function greet() {
  console.log('Hello, world!')
}
module.exports = greet
```

**Generated Declaration File:**

```ts
// dist/index.d.cts
declare function greet(): void
export = greet
```

## Migrate from `cjsDefault`

- `cjsDefault: true`: remove it, this is the default behavior.
- `cjsDefault: false`: use Rolldown's `exports` option, and turn off `export =` in the declaration files:

```ts
import { defineConfig } from 'tsdown'

export default defineConfig({
  format: 'cjs',
  outputOptions: { exports: 'named' },
  dts: { cjsDefault: false },
})
```

## ESM-Only Packages

For new libraries, we recommend publishing ESM only, with named exports. Node.js 20.19+ and 22.12+ can `require()` ES modules, and named exports work the same way in both:

```ts
import { greet } from 'your-module'
const { greet } = require('your-module')
```

If `require('your-module')` must return the default export directly, for example when you move an existing CJS package to ESM only, also export it as `module.exports`:

```ts
export default function greet() {
  console.log('Hello, world!')
}
export { greet as 'module.exports' }
```

- `require()` no longer returns the other named exports.
- TypeScript users who `require()` the package need TypeScript 5.9+ with `module` set to `node20` or `nodenext`. TypeScript 5.5 and older cannot parse the declaration file.
- Do not use it together with the `cjs` format. In CJS output it is a normal property, so `require()` returns an object.
