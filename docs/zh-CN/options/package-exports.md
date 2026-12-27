# 自动生成包导出

`tsdown` 可以自动推断并生成 `package.json` 中的 `exports` 字段。这有助于确保您的包导出始终与构建输出保持同步且正确。

顶层的 `main`、`module` 和 `types` 字段由 `exports.legacy` 选项控制：仅构建 ESM 输出时默认为 `false`，其他情况下默认为 `true`。

## 启用自动导出

您可以在 `tsdown` 配置文件中设置 `exports: true` 来启用此功能：

```ts [tsdown.config.ts]
import { defineConfig } from 'tsdown'

export default defineConfig({
  exports: true,
})
```

这将自动分析您的入口文件和输出文件，并相应地更新 `package.json` 中的 `exports` 字段。

> [!WARNING]
> 请在发布包之前仔细检查自动生成的导出，或开启 publint 以进行验证。

## 导出所有文件

默认情况下，仅导出入口文件。如果您希望导出所有文件（包括未列为入口的文件），可以启用 `exports.all` 选项：

```ts
export default defineConfig({
  exports: {
    all: true,
  },
})
```

这样会将所有相关文件包含在生成的 `exports` 字段中。

## 传统包字段

`exports.legacy` 选项控制是否同时为旧工具生成顶层的 `main`、`module` 和 `types` 字段。仅构建 ESM 输出时默认为 `false`，包含其他格式（如 CJS）时默认为 `true`。可以显式设置来覆盖默认值：

```ts
export default defineConfig({
  exports: {
    legacy: true,
  },
})
```

## 开发时源码链接

### 开发导出（Dev Exports） {#dev-exports}

在开发过程中，您可能希望 `exports` 字段直接指向源码文件，以便更好地调试和获得编辑器支持。可以通过设置 `exports.devExports` 为 `true` 来启用：

```ts
export default defineConfig({
  exports: {
    devExports: true,
  },
})
```

启用后，`package.json` 中生成的 `exports` 字段会链接到您的源码。构建产物的导出信息会写入 `publishConfig` 字段，在使用 `yarn` 或 `pnpm` 的 `pack`/`publish` 命令时会覆盖顶层的 `exports` 字段（注意：**npm 不支持此特性**）。

### 条件开发导出（Conditional Dev Exports）

您还可以将 `exports.devExports` 设置为字符串，仅在特定[条件](https://nodejs.org/api/packages.html#conditional-exports)下链接到源码：

```ts
export default defineConfig({
  exports: {
    devExports: '@my-org/source',
  },
})
```

这在结合 TypeScript 的 [`customConditions`](https://www.typescriptlang.org/tsconfig/#customConditions) 选项时尤其有用，可以灵活控制哪些条件下使用源码。

## CSS 导出

当 `css.splitting` 为 `false` 时，打包后的 CSS 文件会自动添加到 `exports` 中：

```ts
export default defineConfig({
  css: {
    splitting: false,
  },
  exports: true,
})
```

CSS 文件名默认为 `style.css`，可通过 `css.fileName` 自定义。

## 副作用

`package.json` 的 `sideEffects` 字段告诉打包工具：哪些文件即使没有任何导出被使用，也必须保留。其他文件在未被使用时可以被移除。手写这个列表很容易出错，因为输出文件名、格式或共享 chunk 变化后，列表就会失效。您可以通过 `exports.sideEffects` 让 `tsdown` 自动生成：

```ts
export default defineConfig({
  entry: ['src/index.ts', 'src/register.ts'],
  exports: {
    sideEffects: ['src/install.ts'],
  },
})
```

如果 `src/register.ts` 导入了 `src/install.ts`，则会生成：

```json [package.json]
{
  "sideEffects": ["./dist/register.mjs"]
}
```

- `string[]`：源文件或 glob 模式，相对于 `cwd`，不必是入口文件。请列出包含副作用代码的文件；导入它的文件会自动处理。
- `false`：没有文件具有副作用。
- 未设置：该字段和构建行为都保持不变。

如果导入一个文件会改变该文件之外的内容，例如设置全局变量或注册插件，它就具有副作用。仅由模块自身使用的状态（例如缓存或 logger）不算副作用。

该选项也作用于 `tsdown` 自身的构建，用于移除输出文件之间多余的导入。未列出的源文件会被视为没有副作用。

> [!WARNING]
> 如果一个文件只是为了副作用而被导入（`import './install'`），而您没有列出它，它的代码就会从产物中移除。通过 `import()` 加载的文件会保留。

如果将 `treeshake.moduleSideEffects` 设为 `true`（默认值）以外的值，构建时将以它为准，`exports.sideEffects` 只用于生成该字段。

CSS 不需要列出：构建时会保留 CSS，并且所有生成的 CSS 文件都会写入该字段，即使设置为 `false`。但启用 `css.inject` 时，如果使用方的打包工具跳过了唯一导入某个 CSS 文件的文件（例如只重新导出其他文件的入口），该 CSS 仍会被移除。如需保留，请列出导入该 CSS 的源文件，例如 `src/index.ts`。

启用 `exports.devExports` 时，源文件也会被列出，因为 `publishConfig` 无法覆盖 `sideEffects`。

## 自定义导出

如果您需要对生成的导出字段进行更细致的控制，可以通过 `exports.customExports` 提供一个对象或自定义函数：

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
