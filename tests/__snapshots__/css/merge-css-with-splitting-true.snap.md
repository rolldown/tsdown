## async-4452ef8d.css

```css
.async {
  color: #00f;
}

```

## async-4452ef8d.mjs

```mjs
export {};

```

## index.css

```css
body {
  color: red;
}

```

## index.mjs

```mjs
// index.ts
const loadAsync = () => import("./async-4452ef8d.mjs");
export { loadAsync };

```
