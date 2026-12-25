# 输出目录

默认情况下，`tsdown` 会将打包后的代码输出到当前工作目录下的 `dist` 文件夹中。

如果您想自定义输出目录，可以使用 `--out-dir`（或 `-d`）选项：

```bash
tsdown -d ./custom-output
```

### 示例

```bash
# 默认行为：输出到 ./dist
tsdown

# 自定义输出目录：输出到 ./build
tsdown -d ./build
```

> [!NOTE]
> 如果指定的输出目录不存在，将会自动创建。请确保目录路径与您的项目结构一致，以避免意外覆盖其他文件。

## Chunk 文件名

入口文件以入口名命名，例如 `dist/index.mjs`。代码分割产生的共享 chunk（以及对应的 `.d.mts` 声明文件）会在文件名中带上 hash，例如 `dist/utils-3f9a1c0e.mjs`。`hash` 选项控制这个 hash：

- `true`（默认）：hash 根据 chunk 中各模块相对于项目 `cwd` 的路径计算。修改这些模块的代码不会改变文件名，因此输出文件之间的导入路径保持不变，发布的 `dist` 的 diff 也更小。当 chunk 中增加或移除模块时，文件名才会改变。包含 Rolldown runtime 的 chunk 使用内容 hash，因为 runtime 的代码取决于 platform 和 format。
- `'content'`：hash 根据 chunk 的内容计算。任何代码改动都会让 chunk 改名，并改变导入它的文件中的导入路径。
- `false`：不加 hash。名称冲突的 chunk 会加上数字后缀，例如 `utils2.mjs`。

```ts [tsdown.config.ts]
import { defineConfig } from 'tsdown'

export default defineConfig({
  hash: 'content',
})
```

hash（包括 CSS 等资源文件名中的 hash）默认为 8 位小写十六进制字符（`0-9a-f`），在大小写不敏感的文件系统上也不会冲突。可以通过 [`outputOptions.hashCharacters`](https://rolldown.rs/reference/OutputOptions.hashCharacters) 修改字符集。如果设置了 `outputOptions.chunkFileNames`，则以它为准，`hash` 选项将被忽略。
