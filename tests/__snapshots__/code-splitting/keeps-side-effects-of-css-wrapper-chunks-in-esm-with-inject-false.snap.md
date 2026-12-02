## a.mjs

```mjs
import "./shared-D6TcfI7r.mjs";
// a.ts
const a = 1;
export { a };

```

## b.mjs

```mjs
import "./shared-D6TcfI7r.mjs";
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

## shared-D6TcfI7r.mjs

```mjs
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
