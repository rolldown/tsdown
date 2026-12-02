## a.mjs

```mjs
import "./shared-DuTVlEd-.mjs";
// a.ts
const a = 1;
export { a };

```

## b.mjs

```mjs
import "./shared-DuTVlEd-.mjs";
// b.ts
const b = 2;
export { b };

```

## c.mjs

```mjs
import "./register-CTzf4skp.mjs";
// c.ts
const c = 3;
export { c };

```

## register-CTzf4skp.mjs

```mjs
// register.ts
globalThis.registered = true;
export {};

```

## shared-DuTVlEd-.mjs

```mjs
import "./style.css";
import "polyfill";
import "./register-CTzf4skp.mjs";
export {};

```

## style.css

```css
.shared {
  color: red;
}

```
