## async-a-109496ee.css

```css
.a {
  color: #00f;
}

```

## async-a-109496ee.mjs

```mjs
import "./async-a-109496ee.css";
import "./shared-385c37a5.css";
// async-a.ts
const a = 1;
export { a };

```

## async-b-716dffc5.mjs

```mjs
import "./shared-385c37a5.css";
// async-b.ts
const b = 2;
export { b };

```

## index.mjs

```mjs
// index.ts
const loadA = () => import("./async-a-109496ee.mjs");
const loadB = () => import("./async-b-716dffc5.mjs");
export { loadA, loadB };

```

## shared-385c37a5.css

```css
.shared {
  color: red;
}

```
