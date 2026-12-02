# 输出格式

默认情况下，`tsdown` 会生成 [ESM](https://nodejs.org/api/esm.html)（ECMAScript 模块）格式的 JavaScript 代码。不过，您可以通过 `--format` 选项指定所需的输出格式：

```bash
tsdown --format esm # 默认
```

## 可用格式

- [`esm`](https://nodejs.org/api/esm.html)：ECMAScript 模块格式，适用于包括浏览器和 Node.js 在内的现代 JavaScript 环境。
- [`cjs`](https://nodejs.org/api/modules.html)：CommonJS 格式，常用于 Node.js 项目。
- [`iife`](https://developer.mozilla.org/zh-CN/docs/Glossary/IIFE)：立即调用函数表达式，适合嵌入 `<script>` 标签或独立的浏览器使用场景。
- [`umd`](https://github.com/umdjs/umd)：通用模块定义（Universal Module Definition），一种兼容 AMD、CommonJS 以及全局变量的模块格式。

### 示例

```bash
# 生成 ESM 格式输出（默认）
tsdown --format esm

# 同时生成 ESM 和 CJS 格式输出
tsdown --format esm --format cjs

# 生成适用于浏览器的 IIFE 格式输出
tsdown --format iife
```

> [!TIP]
> 您可以在单个命令中指定多个格式，以生成适用于不同环境的输出。例如，结合使用 `esm` 和 `cjs` 格式可以确保同时兼容现代和传统系统。

> [!NOTE]
> **CJS 处于仅维护模式。** 由于生态系统正在向 ESM 迁移，且 Node.js 已支持 `require(esm)`，`tsdown` 中 CJS 专属的功能（例如 [`cjsDefault`](./cjs-default.md)）仅保留以确保兼容性，不会再进一步增强或优化。建议新库直接发布为 ESM-only。

> [!NOTE]
> IIFE 和 UMD 输出默认会在文件名中包含格式片段，例如 `index.iife.js` 和 `index.umd.js`。如果需要自定义完整文件名模式，请设置 `outputOptions.entryFileNames`。

## 按格式覆盖配置

您可以在配置文件中将 `format` 设置为对象，从而为每种输出格式单独覆盖特定配置选项。这允许您为每个格式分别定制如 `target` 等设置。

```ts
export default defineConfig({
  entry: ['./src/index.js'],
  format: {
    esm: {
      target: ['es2015'],
    },
    cjs: {
      target: ['node20'],
    },
  },
})
```

在此示例中，ESM 输出将以 ES2015 为目标，CJS 输出将以 Node.js 20 为目标。通过这种方式，您可以对不同模块格式的构建过程进行精细化控制。

每种格式都会像单独的配置一样构建。格式下的选项属于用户选项：它们会在配置解析**之前**与其余配置进行深度合并（以该格式的值为准；数组会被替换，`plugins` 除外，它会被拼接）。因此，依赖其他选项的选项会跟随各格式的值。例如，默认的 [`clean`](./cleaning.md) 会清理每种格式各自的 `outDir`：

```ts
export default defineConfig({
  entry: ['./src/index.ts'],
  clean: true,
  format: {
    esm: { outDir: 'dist/esm' },
    cjs: { outDir: 'dist/cjs' },
  },
})
```

> [!NOTE]
> 在顶层设置的 `copy` 和 `onSuccess` 只会在第一个格式中执行，以避免重复。如果某个格式自行设置了 `copy` 或 `onSuccess`，则会执行它自己的配置。
