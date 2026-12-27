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

`package.json` 中的 `sideEffects` 字段用来告诉使用者的打包工具：哪些文件即使没有任何导出被用到，也必须保留；其他文件在未被使用时可以移除。

如果您的源文件都没有副作用，可以将 `exports.sideEffects` 设为 `false`；否则，列出包含副作用的源文件：

```ts
export default defineConfig({
  entry: ['src/index.ts', 'src/register.ts'],
  exports: {
    sideEffects: ['src/install.ts'],
  },
})
```

如果 `src/register.ts` 导入了 `src/install.ts`，`tsdown` 会生成：

```json [package.json]
{
  "sideEffects": ["./dist/register.mjs"]
}
```

| 值           | 行为                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------ |
| _（未设置）_ | 不修改 `sideEffects` 字段，也不影响构建行为。                                                    |
| `false`      | 表示所有源文件都没有副作用。                                                                     |
| `string[]`   | 有副作用的源文件或 glob 模式（相对于 `cwd`），不必是入口文件。若某个模式没有匹配项，会发出警告。 |

### 哪些文件需要列出

只有导入后会改变模块外部状态的文件才算有副作用，例如设置全局变量或注册插件。仅在模块内部使用的状态（例如缓存或 logger）不算副作用。

- **只需列出本身有副作用的文件。** `tsdown` 会自动将其转换为对应的 ESM 和 CJS 产物：凡是含有该源文件或静态导入它的输出文件（包括带哈希值的共享 chunk）都会加入列表。
- **无需列出 CSS 文件。** 输出的 CSS 文件在构建时会始终保留，并自动写入 `sideEffects` 字段，即使该选项设为 `false`。

### 对构建的影响

`exports.sideEffects` 同样作用于 `tsdown` 自身的构建。未列出的源文件会被视为无副作用，从而移除输出文件之间多余的导入（如 `import './chunk.mjs'`）。依赖包不受影响。

> [!WARNING]
> 如果某个文件只是为了执行副作用而被导入（如 `import './install'`），但您没有将其列入 `exports.sideEffects`，它的代码会从构建产物中移除。通过 `import()` 动态导入的文件以及 CSS 文件会被保留。

### 与其他选项的配合

- **`treeshake.moduleSideEffects`**：如果设置为除 `true`（默认值）以外的值，构建时以此选项为准，`exports.sideEffects` 仅用于生成 `package.json` 字段。
- **`css.inject`**：如果使用者的打包工具跳过了唯一导入该 CSS 的文件（例如仅做重新导出的入口文件），该 CSS 仍可能被移除。如需保留，请列出导入该 CSS 的源文件，例如 `src/index.ts`。
- **`exports.devExports`**：源文件也会一并写入 `sideEffects` 字段，因为 `publishConfig` 无法覆盖 `sideEffects`。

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
