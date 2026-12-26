## index.mjs

```mjs
// index.ts
const load = () => import(
	/* webpackChunkName: "foo" */
	"./style.css"
);
export { load };

```

## style.css

```css
body {
  color: red;
}

```
