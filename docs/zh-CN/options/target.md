# 构建目标（Target）

`target` 设置决定了哪些 JavaScript 和 CSS 特性会被降级（转换为旧语法），哪些会在输出中保持原样。这使您可以控制打包代码与特定环境或 JavaScript 版本的兼容性。

例如，如果目标为 `es2015`，逻辑赋值表达式 `a ||= b` 会被转换为等效的 `a || (a = b)` 表达式。

> [!WARNING] 仅限语法降级
> `target` 选项仅影响语法转换。它不会为目标环境中可能不存在的 API 提供运行时 polyfill 或 shim。例如，如果您的代码使用了 `Promise`，但目标环境不支持原生 `Promise`，则不会自动添加 polyfill。

## 默认目标行为

默认情况下，`tsdown` 会读取您的 `package.json` 中的 `engines.node` 字段，并自动将目标设置为所声明的最低兼容 Node.js 版本。这可以确保您的输出与您为包声明的运行环境兼容。

例如，如果您的 `package.json` 包含：

```json
{
  "engines": {
    "node": ">=18.0.0"
  }
}
```

那么 `tsdown` 会自动将目标设置为 `node18.0.0`。

如果您希望覆盖此行为，可以通过 CLI 或配置文件显式指定目标。

## 禁用目标转换

您可以通过将目标设置为 `false` 来禁用所有语法转换。这将在输出中保留现代 JavaScript 和 CSS 语法，无论您的 `package.json` 中指定的环境如何。

```json
{
  "target": false
}
```

当 `target` 设置为 `false` 时：

- 不会进行 JavaScript 语法降级（现代特性如可选链 `?.`、空值合并 `??` 等会被保留）
- 不会应用 CSS 语法转换（现代 CSS 特性如嵌套会被保留）
- 不会加载运行时辅助插件
- 输出将使用源代码中的确切语法

这在以下情况下特别有用：

- 您的目标是支持最新 JavaScript/CSS 特性的现代环境
- 您希望在不同的构建步骤中处理语法转换
- 您正在构建一个将由使用应用程序进一步处理的库

> [!NOTE] 无目标解析
> 如果您没有指定 `target` 且您的 `package.json` 没有 `engines.node` 字段，`tsdown` 将表现得就像设置了 `target: false` 一样，保留所有现代语法。

## 自定义目标

您可以使用 `--target` 选项指定目标：

```bash
tsdown --target <target>
```

### 支持的目标

tsdown（Rolldown）使用 [Oxc](https://oxc.rs/docs/guide/usage/transformer/lowering#target) 进行语法降级。支持以下环境名称（可附带版本号，例如 `chrome100`、`node18`、`es2020`）：

- ECMAScript 版本：`es2015`、`es2016`、...、`es2025`、`esnext`
- 浏览器：`chrome`、`edge`、`firefox`、`ie`、`ios`、`opera`、`safari`、`samsung`
- 运行时：`node`、`deno`、`hermes`、`rhino`

此外，还支持特殊目标 `baseline-widely-available`。它会展开为 [Baseline Widely available](https://web.dev/baseline) 覆盖的浏览器版本（例如 `chrome111`、`edge111`、`firefox114`、`safari16.4`、`ios16.4`）。

### 示例

```bash
tsdown --target es2020
```

您还可以传递多个目标，以确保兼容多个环境：

```bash
tsdown --target chrome100 --target node20.18
```

### 装饰器支持

目前在 JavaScript 生态中有两种主要的装饰器实现：

- **Stage 2（旧版）装饰器**：较早的实验性实现，通常被称为「legacy decorators」。
- **Stage 3 装饰器**：最新的官方提案，与旧版实现有显著区别。

如果您使用的是**Stage 2（旧版）装饰器**，请确保在 `tsconfig.json` 中启用 `experimentalDecorators` 选项：

```json
{
  "compilerOptions": {
    "experimentalDecorators": true
  }
}
```

**Stage 3 装饰器**和 `accessor` 字段无需额外配置即可使用，前提是没有启用 `experimentalDecorators`。当 `target` 是具体版本（例如 `es2022` 或 `node22`）时会被编译，当 `target` 为 `esnext` 或 `false` 时保持原样。如需自行指定，请设置 `transform.decorator.lower`：

```ts [tsdown.config.ts]
import { defineConfig } from 'tsdown'

export default defineConfig({
  inputOptions: {
    transform: {
      decorator: { lower: false },
    },
  },
})
```

> **注意：**
> 两种装饰器实现差异很大，请确保您使用了正确的配置和语法以匹配所选的装饰器版本。

## CSS 目标

`tsdown` 也可以将 CSS 特性降级以匹配您指定的浏览器目标。默认使用顶层的 `target` 进行 CSS 降级，但你可以通过 `css.target` 单独覆盖，或设置 `css.target: false` 独立禁用 CSS 降级。

关于 CSS 语法降级、压缩和 Lightning CSS 选项的完整说明，请参阅 [CSS 文档](/zh-CN/options/css.md#css-目标)。
