# WASM 支持

`tsdown` 通过两种方式支持 WebAssembly（WASM）：

- [Source phase imports](#source-phase-imports) 由 Rolldown 内置支持，不需要插件，得到的是编译好的 `WebAssembly.Module`。
- [`rolldown-plugin-wasm`](https://github.com/sxzz/rolldown-plugin-wasm) 可以直接导入 `.wasm` 文件的导出，支持同步和异步实例化，以及 `wasm-bindgen`。

## Source Phase Imports {#source-phase-imports}

[Source phase imports](https://github.com/tc39/proposal-source-phase-imports) 会得到 `.wasm` 文件编译后的 `WebAssembly.Module`，但不会实例化它：

<!-- eslint-skip -->

```ts
import source addModule from './add.wasm'

const { exports } = await WebAssembly.instantiate(addModule)
exports.add(1, 2)

// 动态形式返回一个 Promise
const lazyModule = await import.source('./lazy.wasm')
```

`.wasm` 文件会作为资源输出，加载代码取决于 [`platform`](../options/platform.md)：

- `node`：用 `node:fs` 读取文件，再用 `new WebAssembly.Module()` 编译。
- `browser`：用 `WebAssembly.compileStreaming(fetch(...))` 编译，并使用顶层 `await`。
- `neutral`：在输出中保留 `import source`，交给支持它的运行时处理。

> [!NOTE]
> 对 `import source` 做类型检查需要 TypeScript 7.1 或更高版本。

Source phase imports 可以和 `rolldown-plugin-wasm` 一起使用，同一个 `.wasm` 文件也可以。

## `rolldown-plugin-wasm`

### 最简示例

要配置 `tsdown` 支持 WASM，请在 `tsdown.config.ts` 中添加该插件：

```ts [tsdown.config.ts]
import { wasm } from 'rolldown-plugin-wasm'
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['./src/index.ts'],
  plugins: [wasm()],
})
```

安装所需依赖：

::: code-group

```sh [npm]
npm install -D rolldown-plugin-wasm
```

```sh [pnpm]
pnpm add -D rolldown-plugin-wasm
```

```sh [yarn]
yarn add -D rolldown-plugin-wasm
```

```sh [bun]
bun add -D rolldown-plugin-wasm
```

:::

### 导入 WASM 模块

您可以直接导入 WASM 模块：

```ts
import { add } from './add.wasm'

add(1, 2)
```

#### 异步初始化

使用 `?init` 查询参数获取异步初始化函数：

```ts
import init from './add.wasm?init'

const instance = await init(
  imports, // 可选
)

instance.exports.add(1, 2)
```

#### 同步初始化

使用 `?init&sync` 查询参数进行同步初始化：

```ts
import initSync from './add.wasm?init&sync'

const instance = initSync(
  imports, // 可选
)

instance.exports.add(1, 2)
```

### `wasm-bindgen` 支持

#### 目标 `bundler`（默认，推荐）

```ts
import { add } from 'some-pkg'

add(1, 2)
```

#### 目标 `web`

##### Node.js

```ts
import { readFile } from 'node:fs/promises'
import init, { add } from 'some-pkg'
import wasmUrl from 'some-pkg/add_bg.wasm?url'

await init({
  module_or_path: readFile(new URL(wasmUrl, import.meta.url)),
})

add(1, 2)
```

##### 浏览器

```ts
import init, { add } from 'some-pkg/add.js'
import wasmUrl from 'some-pkg/add_bg.wasm?url'

await init({
  module_or_path: wasmUrl,
})

add(1, 2)
```

> [!NOTE]
> 不支持其他 `wasm-bindgen` 目标，如 `nodejs` 和 `no-modules`。

### TypeScript 支持

要获得 `.wasm` 导入的类型支持，请在 `tsconfig.json` 中添加类型声明：

```jsonc [tsconfig.json]
{
  "compilerOptions": {
    "types": ["rolldown-plugin-wasm/types"],
  },
}
```

### 选项

该插件接受一个选项对象：

```ts
wasm({
  maxFileSize: 14 * 1024, // 内联的最大文件大小（默认：14KB）
  fileName: '[hash][extname]', // 输出文件名模式
  targetEnv: 'auto', // 'auto' | 'auto-inline' | 'browser' | 'node'
})
```

| 选项          | 默认值               | 说明                                                                                                                                                                                                                                                        |
| ------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxFileSize` | `14 * 1024`          | 内联的最大文件大小。超过此限制的文件将被复制到输出目录并在运行时加载。设为 `0` 表示始终复制。                                                                                                                                                               |
| `fileName`    | `'[hash][extname]'`  | 生成的 WASM 文件的命名模式。                                                                                                                                                                                                                                |
| `targetEnv`   | 根据 `platform` 推断 | 控制生成的实例化代码。默认与构建的 `platform` 对应，为 `'browser'` 或 `'node'`，其他情况为 `'auto'`。`'auto'` 在运行时检测环境；`'auto-inline'` 始终内联并根据环境解码；`'browser'` 省略 Node.js 内置模块；`'node'` 省略 `fetch`（需要 Node.js 20.16.0+）。 |
