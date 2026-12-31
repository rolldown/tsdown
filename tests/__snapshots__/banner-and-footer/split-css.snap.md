## async.css

```css
/* es async.css */
.b {
  color: red;
}
/* css footer */

```

## async.mjs

```mjs
// async.ts
const a = 1;
export { a };

/* js footer */
```

## index.css

```css
/* es index.css */
.a {
  color: red;
}
/* css footer */

```

## index.mjs

```mjs
// index.ts
const load = () => import("./async.mjs");
export { load };

/* js footer */
```
