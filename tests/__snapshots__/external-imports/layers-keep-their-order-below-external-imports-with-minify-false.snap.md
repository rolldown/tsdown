## index.mjs

```mjs
export {};

```

## style.css

```css
@layer base, theme;
@import "my-lib/css" layer(theme);

@layer base {
  .box {
    color: red;
  }
}
.b {
  color: #00f;
}

```
