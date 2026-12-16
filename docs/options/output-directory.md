# Output Directory

By default, `tsdown` bundles your code into the `dist` directory located in the current working folder.

If you want to customize the output directory, you can use the `--out-dir` (or `-d`) option:

```bash
tsdown -d ./custom-output
```

### Example

```bash
# Default behavior: outputs to ./dist
tsdown

# Custom output directory: outputs to ./build
tsdown -d ./build
```

> [!NOTE]
> The specified output directory will be created if it does not already exist. Ensure the directory path aligns with your project structure to avoid overwriting unintended files.

## Chunk File Names

Entry files are named after their entry, e.g. `dist/index.mjs`. Shared chunks created by code splitting (and their `.d.mts` declarations) get a hash in their file names, e.g. `dist/utils-3f9a1c0e.mjs`. The `hash` option controls this hash:

- `true` (default): The hash is based on the paths of the modules in the chunk, relative to the project's `cwd`. Editing the code of those modules keeps the file name, so imports between output files stay the same and diffs of your published `dist` stay small. The file name changes when a module is added to or removed from the chunk. A chunk with Rolldown's runtime uses the content hash, since the runtime's code depends on the platform and format.
- `'content'`: The hash is based on the content of the chunk. Any code change renames the chunk and changes the import paths in the files that import it.
- `false`: No hash. Chunks with conflicting names get a number suffix, such as `utils2.mjs`.

```ts [tsdown.config.ts]
import { defineConfig } from 'tsdown'

export default defineConfig({
  hash: 'content',
})
```

Hashes, including those in asset file names such as CSS, are 8 lowercase hex characters (`0-9a-f`) by default, so they are safe on case-insensitive file systems. Change the character set with [`outputOptions.hashCharacters`](https://rolldown.rs/reference/OutputOptions.hashCharacters). If you set `outputOptions.chunkFileNames`, it takes precedence and `hash` is ignored.
