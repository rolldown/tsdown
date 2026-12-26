## foo-db2b8e32.css

```css
body {
  color: red;
}

```

## index.mjs

```mjs
// index.ts
const load = () => import(
	/* webpackChunkName: "foo" */
	"./foo-db2b8e32.css"
);
export { load };

```
