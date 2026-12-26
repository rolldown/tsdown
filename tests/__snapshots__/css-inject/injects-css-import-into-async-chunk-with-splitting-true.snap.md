## async-4452ef8d.css

```css
.async {
  color: red;
}

```

## async-4452ef8d.mjs

```mjs
import "./async-4452ef8d.css";
export {};

```

## index.mjs

```mjs
// index.ts
const main = 1;
import("./async-4452ef8d.mjs");
export { main };

```
