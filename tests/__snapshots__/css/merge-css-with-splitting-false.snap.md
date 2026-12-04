## async-4452ef8d.mjs

```mjs
export {};

```

## index.css

```css
body {
  color: red;
}
.async {
  color: #00f;
}

```

## index.mjs

```mjs
// index.ts
const loadAsync = () => import("./async-4452ef8d.mjs");
export { loadAsync };

```
