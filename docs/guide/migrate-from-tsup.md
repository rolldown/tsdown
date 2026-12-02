# Migrate from tsup

[tsup](https://tsup.egoist.dev/) is a powerful and widely-used bundler that shares many similarities with `tsdown`. While `tsup` is built on top of [esbuild](https://esbuild.github.io/), `tsdown` leverages the power of [Rolldown](https://rolldown.rs/) to deliver a **faster** and more **powerful** bundling experience.

## Migration Guide

To migrate a project from `tsup` to `tsdown`, use an AI coding agent with the `tsdown-migrate` skill. It gives the agent the full option mappings, default value differences, and `package.json` rules listed below. See [Work with AI](./skills.md#migration-skill) for details.

Install the skill:

```bash
npx skills add rolldown/tsdown --skill tsdown-migrate
```

Then ask your agent:

```
Migrate my tsup project to tsdown
```

> [!WARNING]
> Commit or back up your changes before migrating. The agent will modify your configuration files.

> [!IMPORTANT]
> Migration is a **two-stage** process. Install **tsdown v0.22.14** first: it is the last version that still accepts deprecated tsup-compatible options (with warnings). Newer versions of tsdown have removed these options entirely — they fail type checking and are silently ignored at runtime.
>
> 1. Run your build on v0.22.14 and resolve **every** deprecation warning — zero warnings means your config is fully migrated.
> 2. Only then upgrade `tsdown` to the latest version.

You can also migrate by hand using the differences below.

## Differences from tsup

While `tsdown` aims to be highly compatible with `tsup`, there are some differences to be aware of:

### Default Values

| Option           | tsup                                                    | tsdown                                                                                                                                      |
| ---------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`         | `'cjs'`                                                 | `'esm'`                                                                                                                                     |
| `clean`          | `false`                                                 | `true` (cleans `outDir` before each build)                                                                                                  |
| `dts`            | `false`                                                 | Auto-enabled if `package.json` contains `types` or `typings` field                                                                          |
| `target`         | _(none)_                                                | Auto-reads from `engines.node` in `package.json`                                                                                            |
| `fixedExtension` | _(none)_, extensions depend on `type` in `package.json` | `true` when `platform` is `'node'` (the default): ESM and CJS files always end in `.mjs` and `.cjs`. Set `false` to keep tsup's extensions. |

### Option Renames

Some options have been renamed for clarity:

| tsup                       | tsdown                          | Notes                              |
| -------------------------- | ------------------------------- | ---------------------------------- |
| `entryPoints`              | `entry`                         | Also deprecated in tsup itself     |
| `cjsInterop`               | _(remove)_                      | Default behavior in tsdown         |
| `esbuildPlugins`           | `plugins`                       | Now uses Rolldown/Unplugin plugins |
| `outExtension`             | `outExtensions`                 | Custom output extensions           |
| `skipNodeModulesBundle`    | `deps: { neverBundle: true }`   | Externalize all dependencies       |
| `publicDir`                | `copy`                          | Copy static files to output        |
| `bundle: false`            | `unbundle: true`                | Inverted to positive form          |
| `removeNodeProtocol: true` | `nodeProtocol: 'strip'`         | More flexible with multiple modes  |
| `injectStyle: true`        | `css: { inject: true }`         | Moved into CSS namespace           |
| `external: [...]`          | `deps: { neverBundle: [...] }`  | Moved to deps namespace            |
| `noExternal: [...]`        | `deps: { alwaysBundle: [...] }` | Moved to deps namespace            |

None of the old names work in the latest tsdown — they fail type checking and are silently ignored at runtime. Those that previously emitted deprecation warnings (`entryPoints`, `outExtension`, `skipNodeModulesBundle`, `publicDir`, `bundle`, `removeNodeProtocol`, `injectStyle`) were accepted up to tsdown v0.22.14 — if your config still uses any of them, migrate on v0.22.14 first. `external` and `noExternal` were accepted with deprecation warnings up to tsdown v0.23.

tsdown also adds `deps.onlyBundle` for whitelisting allowed bundled packages.

### Output Filename Differences

`outExtensions` receives `'es'` instead of `'esm'` as the ESM `format`, so update any comparison with `'esm'`.

For IIFE builds, `tsdown` emits names like `[name].iife.js`, while `tsup` commonly emitted `[name].global.js`. `outExtensions` customizes output extensions or suffixes, but it does not remove the built-in `.iife` or `.umd` segment. To preserve older full filename patterns, use Rolldown output options:

```ts
export default {
  format: 'iife',
  outputOptions: {
    entryFileNames: '[name].global.js',
  },
}
```

### Plugin System

tsdown uses [Rolldown](https://rolldown.rs/) plugins instead of esbuild plugins. If you use [unplugin](https://github.com/unjs/unplugin) plugins, update the import path:

```ts
// Before (tsup)
import plugin from 'unplugin-example/esbuild'
// After (tsdown)
import plugin from 'unplugin-example/rolldown'
```

### Unsupported Options

The following tsup options are not available in tsdown:

| Option                        | Status         | Alternative                                                |
| ----------------------------- | -------------- | ---------------------------------------------------------- |
| `splitting: false`            | Always enabled | Code splitting cannot be disabled                          |
| `metafile`                    | Not available  | Use `devtools: true` for bundle analysis via Vite DevTools |
| `swc`                         | Not supported  | tsdown uses oxc for transformation (built-in)              |
| `experimentalDts`             | Superseded     | Use the `dts` option instead                               |
| `legacyOutput`                | Not supported  | No alternative                                             |
| `plugins` (tsup experimental) | Incompatible   | Migrate to Rolldown plugins                                |

If you find an option missing that you need, please [open an issue](https://github.com/rolldown/tsdown/issues) to let us know your requirements.

### New Features in tsdown

`tsdown` introduces many features not available in `tsup`:

- **`nodeProtocol`**: Control how Node.js built-in module imports are handled:
  - `true`: Add `node:` prefix to built-in modules (e.g., `fs` → `node:fs`)
  - `'strip'`: Remove `node:` prefix from imports (e.g., `node:fs` → `fs`)
  - `false`: Keep imports as-is (default)
- **`workspace`**: Build multiple packages in a monorepo with `workspace: 'packages/*'`
- **`exports`**: Auto-generate the `exports` field in `package.json` with `exports: true`
- **`publint`** / **`attw`**: Validate your package for common issues and type correctness
- **`exe`**: Bundle as a Node.js standalone executable (SEA) with `exe: true`
- **`devtools`**: Vite DevTools integration for bundle analysis with `devtools: true`
- **`hooks`**: Lifecycle hooks (`build:prepare`, `build:before`, `build:done`) for custom build logic
- **`css`**: Full CSS pipeline with preprocessors, Lightning CSS, PostCSS, CSS modules, and code splitting
- **`globImport`**: Support for `import.meta.glob` (Vite-style glob imports)

Please review your configuration after migration to ensure it matches your expectations.

## Acknowledgements

`tsdown` would not have been possible without the inspiration and contributions of the open-source community. We would like to express our heartfelt gratitude to the following:

- **[tsup](https://tsup.egoist.dev/)**: `tsdown` was heavily inspired by `tsup`, and even incorporates parts of its codebase. The simplicity and efficiency of `tsup` served as a guiding light during the development of `tsdown`.
- **[@egoist](https://github.com/egoist)**: The creator of `tsup`, whose work has significantly influenced the JavaScript and TypeScript tooling ecosystem. Thank you for your dedication and contributions to the community.
