## a-39bd6286.mjs

```mjs
// modules/a.ts
const a = 1;
export { a };

```

## b-d0db169f.mjs

```mjs
// modules/b.ts
const b = 2;
export { b };

```

## index.mjs

```mjs
// index.ts
const modules = /* #__PURE__ */ Object.assign({
	"./modules/a.ts": () => import("./a-39bd6286.mjs"),
	"./modules/b.ts": () => import("./b-d0db169f.mjs")
});
export { modules };

```
