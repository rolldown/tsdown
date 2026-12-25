## async-4452ef8d.mjs

```mjs
export {};

```

## index.mjs

```mjs
import { shared } from "./shared-385c37a5.mjs";
// index.ts
const load = () => import("./async-4452ef8d.mjs");
export { load, shared };

```

## other.mjs

```mjs
export { shared } from "./shared-385c37a5.mjs";

```

## shared-385c37a5.mjs

```mjs
// shared.ts
const shared = 1;
export { shared };

```

## style.css

```css
.shared {
  color: green;
}
.index {
  color: red;
}
.async {
  color: #00f;
}

```
