## foo.css

```css
.foo {
  color: red;
}

```

## index.mjs

```mjs
import "./static.mjs";

// index.ts
const load = () => Promise.resolve({    });
const loadAll = () => Promise.all([Promise.resolve({    }), Promise.resolve({           })]);

export { load, loadAll };
```

## nested/bar.css

```css
.bar {
  color: #00f;
}

```

## static.mjs

```mjs
/* empty css                */

export {  };
```
