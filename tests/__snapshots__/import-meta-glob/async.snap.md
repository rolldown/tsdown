## a-Ob1ihpkt.mjs

```mjs
// modules/a.ts
const a = 1;
export { a };

```

## b-0NsWn6no.mjs

```mjs
// modules/b.ts
const b = 2;
export { b };

```

## index.mjs

```mjs
// index.ts
const modules = /* #__PURE__ */ Object.assign({
	"./modules/a.ts": () => import("./a-Ob1ihpkt.mjs"),
	"./modules/b.ts": () => import("./b-0NsWn6no.mjs")
});
export { modules };

```
