# Auto-Generating Package Exports

`tsdown` can automatically infer and generate the `exports` field in your `package.json`. This helps ensure your package exports are always up-to-date and correctly reflect your build outputs.

Top-level `main`, `module`, and `types` fields are controlled by the `exports.legacy` option, which defaults to `false` for ESM-only builds and `true` otherwise.

## Enabling Auto Exports

You can enable this feature by setting the `exports: true` option in your `tsdown` configuration file:

```ts [tsdown.config.ts]
import { defineConfig } from 'tsdown'

export default defineConfig({
  exports: true,
})
```

This will automatically analyze your entry points and output files, and update the `exports` field in your `package.json` accordingly.

> [!WARNING]
> Please review the generated exports before publishing your package, or enable publint for validation.

## Exporting All Files

By default, only entry files are exported. If you want to export all files (including those not listed as entry points), you can enable the `exports.all` option:

```ts
export default defineConfig({
  exports: {
    all: true,
  },
})
```

This will include all relevant files in the generated `exports` field.

## Legacy Package Fields

The `exports.legacy` option controls whether top-level `main`, `module`, and `types` fields are also generated for older tools. It defaults to `false` when only ESM output is built, and `true` when other formats (such as CJS) are included. Set it explicitly to override:

```ts
export default defineConfig({
  exports: {
    legacy: true,
  },
})
```

## Dev-Time Source Linking

### Dev Exports {#dev-exports}

During development, you may want your `exports` to point directly to your source files for better debugging and editor support. You can enable this by setting `exports.devExports` to `true`:

```ts
export default defineConfig({
  exports: {
    devExports: true,
  },
})
```

With this setting, the generated `exports` in your `package.json` will link to your source code. The exports for the built output will be written to `publishConfig`, which will override the top-level `exports` field when using `yarn` or `pnpm`'s `pack`/`publish` commands (note: this is **not supported by npm**).

### Conditional Dev Exports

You can also set `exports.devExports` to a string to only link to source code under a specific [condition](https://nodejs.org/api/packages.html#conditional-exports):

```ts
export default defineConfig({
  exports: {
    devExports: '@my-org/source',
  },
})
```

This is especially useful when combined with TypeScript's [`customConditions`](https://www.typescriptlang.org/tsconfig/#customConditions) option, allowing you to control which conditions use the source code.

## CSS Exports

When `css.splitting` is `false`, the bundled CSS file is automatically added to `exports`:

```ts
export default defineConfig({
  css: {
    splitting: false,
  },
  exports: true,
})
```

The CSS filename defaults to `style.css` and can be customized via `css.fileName`.

## Side Effects

The `sideEffects` field in `package.json` tells consumers' bundlers which files they must keep even if none of their exports are used. All other files can be dropped when unused.

Set `exports.sideEffects` to `false` if no source file has side effects, or list the source files that do:

```ts
export default defineConfig({
  entry: ['src/index.ts', 'src/register.ts'],
  exports: {
    sideEffects: ['src/install.ts'],
  },
})
```

If `src/register.ts` imports `src/install.ts`, `tsdown` generates:

```json [package.json]
{
  "sideEffects": ["./dist/register.mjs"]
}
```

| Value       | Behavior                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| _(not set)_ | Leaves the `sideEffects` field and the build unchanged.                                                                 |
| `false`     | No source file has side effects.                                                                                        |
| `string[]`  | Source files or glob patterns relative to `cwd` (they do not need to be entry points). Warns if a pattern has no match. |

### What to List

A file has side effects if importing it changes something outside the file, such as setting a global or registering a plugin. State used only by the module itself, such as a cache or a logger, does not count.

- **List only the file with the side effect.** `tsdown` converts it to the matching ESM and CJS output files: any file that contains a listed source file or statically imports one (including shared chunks with a hash in the name).
- **Do not list CSS files.** Emitted CSS files are always kept in the build and included in `sideEffects`, even with `false`.

### Effect on the Build

`exports.sideEffects` also applies to `tsdown`'s own build. Unlisted source files are treated as free of side effects, which removes unneeded imports such as `import './chunk.mjs'` between output files. Dependencies are not affected.

> [!WARNING]
> If a file is only imported for its side effects (`import './install'`) and is not listed, its code is removed from the output. Files loaded with `import()` and CSS files are kept.

### Interaction with Other Options

- **`treeshake.moduleSideEffects`**: If set to anything other than `true` (the default), it takes precedence in the build, and `exports.sideEffects` only generates the `package.json` field.
- **`css.inject`**: A consumer's bundler can still drop a CSS file if it skips the only file that imports it, such as an entry that only re-exports from other files. To keep it, list the source file that imports the CSS, such as `src/index.ts`.
- **`exports.devExports`**: Source files are listed in `sideEffects` too, because `publishConfig` cannot override `sideEffects`.

## Customizing Exports

If you need more control over the generated exports, you can provide an object or a custom function via `exports.customExports`:

```ts
export default defineConfig({
  exports: {
    customExports: {
      './foo': './foo.js',
    },
  },
})
```

```ts
export default defineConfig({
  exports: {
    customExports(exports, context) {
      exports['./foo'] = './foo.js'
      return exports
    },
  },
})
```
