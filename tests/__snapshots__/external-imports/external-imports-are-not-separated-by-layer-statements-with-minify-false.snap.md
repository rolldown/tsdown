## index.mjs

```mjs
export {};

```

## style.css

```css
@layer a;
@layer reset, b;
@import "my-lib/a.css" layer(a);

@import "my-lib/b.css" layer(b);

.a {
  color: red;
}
.b {
  color: red;
}

```
