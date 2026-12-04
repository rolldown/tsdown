## async-a-EJSW7nsR.css

```css
.a {
  color: #00f;
}

```

## async-a-EJSW7nsR.mjs

```mjs
import "./async-a-EJSW7nsR.css";
import "./shared-OFw3pe1o.css";
// async-a.ts
const a = 1;
export { a };

```

## async-b-cW3_xbLa.mjs

```mjs
import "./shared-OFw3pe1o.css";
// async-b.ts
const b = 2;
export { b };

```

## index.mjs

```mjs
// index.ts
const loadA = () => import("./async-a-EJSW7nsR.mjs");
const loadB = () => import("./async-b-cW3_xbLa.mjs");
export { loadA, loadB };

```

## shared-OFw3pe1o.css

```css
.shared {
  color: red;
}

```
