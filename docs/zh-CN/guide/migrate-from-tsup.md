# 从 tsup 迁移

[tsup](https://tsup.egoist.dev/) 是一个功能强大且广泛使用的打包器，与 `tsdown` 有许多相似之处。虽然 `tsup` 基于 [esbuild](https://esbuild.github.io/) 构建，`tsdown` 则利用了 [Rolldown](https://rolldown.rs/) 的强大能力，带来更**快速**、更**强大**的打包体验。

## 迁移指南

如果您当前正在使用 `tsup` 并希望迁移到 `tsdown`，迁移过程非常简单，只需使用专门的 `migrate` 命令：

```bash
npx tsdown-migrate
```

对于 monorepo 项目，您可以通过通配符模式指定目录：

```bash
npx tsdown-migrate packages/*
```

或者显式指定多个目录：

```bash
npx tsdown-migrate packages/foo packages/bar
```

> [!WARNING]
> 在迁移之前，请保存您的更改。迁移过程可能会修改您的配置文件，因此请确保所有更改已提交或备份。

> [!TIP]
> 迁移工具会在迁移后自动安装依赖。请确保在项目目录下运行该命令。

> [!IMPORTANT]
> 迁移是一个**两阶段**过程。迁移工具会安装 **tsdown v0.22.14**——这是最后一个仍接受已弃用的 tsup 兼容选项（并发出警告）的版本。更新的 tsdown 版本已完全移除这些选项——它们会导致类型检查失败，并在运行时被静默忽略。
>
> 1. 先在 v0.22.14 上运行构建，解决**每一个**弃用警告——零警告即表示配置已完全迁移。
> 2. 之后再将 `tsdown` 升级到最新版本（`^0.23.0` 或更高）。

### 迁移选项

`migrate` 命令支持以下选项，用于自定义迁移过程：

- `[...dirs]`：指定要迁移的目录。支持通配符模式（如 `packages/*`）。如果未指定，默认为当前目录。
- `--dry-run`（或 `-d`）：执行预览迁移（dry run），不会进行任何实际更改。
- `--yes`（或 `-y`）：跳过迁移确认提示。在非交互环境中必须使用此选项。
- `--package-manager <name>`：覆盖依赖安装所使用的包管理器自动检测结果。
- `--no-install`：跳过依赖安装，例如由其他迁移工具在后续统一安装依赖时使用。

在非交互环境中，请显式确认迁移：

```bash
npx tsdown-migrate --yes --no-install
```

启用依赖安装时，迁移工具会从项目的 `packageManager` 字段或锁文件中检测包管理器。如果在非交互环境中检测失败，请传入 `--package-manager <name>` 或 `--no-install`。

通过这些选项，您可以轻松调整迁移过程以适应您的特定项目结构。

## 与 tsup 的区别

虽然 `tsdown` 旨在与 `tsup` 高度兼容，但仍有一些差异需要注意：

### 默认值

| 选项             | tsup                                                   | tsdown                                                                                                                        |
| ---------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `format`         | `'cjs'`                                                | `'esm'`                                                                                                                       |
| `clean`          | `false`                                                | `true`（每次构建前清理 `outDir`）                                                                                             |
| `dts`            | `false`                                                | 如果 `package.json` 中包含 `types` 或 `typings` 字段则自动启用                                                                |
| `target`         | _（无）_                                               | 自动读取 `package.json` 中的 `engines.node` 字段                                                                              |
| `fixedExtension` | _（无）_，扩展名取决于 `package.json` 中的 `type` 字段 | `platform` 为 `'node'`（默认值）时为 `true`：ESM 和 CJS 文件一律以 `.mjs` 和 `.cjs` 结尾。设为 `false` 可保留 tsup 的扩展名。 |

### 选项重命名

部分选项已重命名以提高清晰度：

| tsup                       | tsdown                        | 说明                          |
| -------------------------- | ----------------------------- | ----------------------------- |
| `entryPoints`              | `entry`                       | 在 tsup 中也已弃用            |
| `cjsInterop`               | _（移除）_                    | tsdown 的默认行为             |
| `esbuildPlugins`           | `plugins`                     | 现使用 Rolldown/Unplugin 插件 |
| `outExtension`             | `outExtensions`               | 自定义输出扩展名              |
| `skipNodeModulesBundle`    | `deps: { neverBundle: true }` | 外部化所有依赖                |
| `publicDir`                | `copy`                        | 复制静态文件到输出目录        |
| `bundle: false`            | `unbundle: true`              | 转换为正向表达                |
| `removeNodeProtocol: true` | `nodeProtocol: 'strip'`       | 更灵活，支持多种模式          |
| `injectStyle: true`        | `css: { inject: true }`       | 移入 CSS 命名空间             |

以上旧名称在最新版 tsdown 中均不可用——它们会导致类型检查失败，并在运行时被静默忽略。其中曾发出弃用警告的选项（`entryPoints`、`outExtension`、`skipNodeModulesBundle`、`publicDir`、`bundle`、`removeNodeProtocol`、`injectStyle`）在 tsdown v0.22.14 及之前的版本中仍可使用——如果您的配置仍在使用它们，请先在 v0.22.14 上完成迁移。

### 已弃用但兼容的选项

以下 tsup 选项在 tsdown 中仍然可用（向后兼容），但会发出弃用警告，**未来版本将会移除**。请立即迁移到推荐的替代方案。

| tsup（已弃用）      | tsdown（推荐）                  | 说明               |
| ------------------- | ------------------------------- | ------------------ |
| `external: [...]`   | `deps: { neverBundle: [...] }`  | 移入 deps 命名空间 |
| `noExternal: [...]` | `deps: { alwaysBundle: [...] }` | 移入 deps 命名空间 |

tsdown 还新增了 `deps.onlyBundle`，用于白名单指定允许打包的依赖。

### 输出文件名差异

`outExtensions` 收到的 ESM `format` 是 `'es'`，而不是 `'esm'`，请相应修改比较条件。

对于 IIFE 构建，`tsdown` 会输出类似 `[name].iife.js` 的文件名，而 `tsup` 常见输出是 `[name].global.js`。`outExtensions` 用于自定义输出扩展名或后缀，但不会移除内置的 `.iife` 或 `.umd` 片段。如果需要保留旧的完整文件名模式，请使用 Rolldown 的输出选项：

```ts
export default {
  format: 'iife',
  outputOptions: {
    entryFileNames: '[name].global.js',
  },
}
```

### 插件系统

tsdown 使用 [Rolldown](https://rolldown.rs/) 插件代替 esbuild 插件。如果您使用 [unplugin](https://github.com/unjs/unplugin) 插件，需更新导入路径：

```ts
// 迁移前 (tsup)
import plugin from 'unplugin-example/esbuild'
// 迁移后 (tsdown)
import plugin from 'unplugin-example/rolldown'
```

### 不支持的选项

以下 tsup 选项在 tsdown 中不可用：

| 选项                     | 状态     | 替代方案                                              |
| ------------------------ | -------- | ----------------------------------------------------- |
| `splitting: false`       | 始终启用 | 代码分割无法禁用                                      |
| `metafile`               | 不可用   | 使用 `devtools: true` 通过 Vite DevTools 分析打包产物 |
| `swc`                    | 不支持   | tsdown 内置使用 oxc 进行转换                          |
| `experimentalDts`        | 已取代   | 请使用 `dts` 选项                                     |
| `legacyOutput`           | 不支持   | 无替代方案                                            |
| `plugins`（tsup 实验性） | 不兼容   | 请迁移到 Rolldown 插件                                |

如果您发现缺少某些您需要的选项，请[提交 issue](https://github.com/rolldown/tsdown/issues) 告诉我们您的需求。

### tsdown 新增特性

`tsdown` 引入了许多 `tsup` 不具备的新特性：

- **`nodeProtocol`**：控制 Node.js 内置模块导入的处理方式：
  - `true`：为内置模块添加 `node:` 前缀（如 `fs` → `node:fs`）
  - `'strip'`：移除导入中的 `node:` 前缀（如 `node:fs` → `fs`）
  - `false`：保持导入不变（默认）
- **`workspace`**：通过 `workspace: 'packages/*'` 在 monorepo 中构建多个包
- **`exports`**：通过 `exports: true` 自动生成 `package.json` 中的 `exports` 字段
- **`publint`** / **`attw`**：验证包的常见问题和类型正确性
- **`exe`**：通过 `exe: true` 打包为 Node.js 独立可执行文件（SEA）
- **`devtools`**：通过 `devtools: true` 集成 Vite DevTools 进行打包分析
- **`hooks`**：生命周期钩子（`build:prepare`、`build:before`、`build:done`）用于自定义构建逻辑
- **`css`**：完整的 CSS 处理管线，支持预处理器、Lightning CSS、PostCSS、CSS Modules 和代码分割
- **`globImport`**：支持 `import.meta.glob`（Vite 风格的 glob 导入）

迁移后，请仔细检查您的配置，确保其符合您的预期。

> [!TIP]
> 可安装 AI skill 获取迁移引导：`npx skills add rolldown/tsdown --skill tsdown-migrate`

## 致谢

`tsdown` 的诞生离不开开源社区的启发和贡献。我们衷心感谢以下项目和个人：

- **[tsup](https://tsup.egoist.dev/)**：`tsdown` 深受 `tsup` 的启发，甚至部分代码直接来源于 `tsup`。`tsup` 的简洁性和高效性在 `tsdown` 的开发过程中起到了重要的指导作用。
- **[@egoist](https://github.com/egoist)**：`tsup` 的作者，其工作对 JavaScript 和 TypeScript 工具生态系统产生了深远的影响。感谢您对社区的奉献和贡献！
