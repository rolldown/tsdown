## foo.css

```css
.foo {
  color: red;
}

```

## index.mjs

```mjs
// index.ts
const load = () => Promise.resolve({    });
const loadAll = () => Promise.all([Promise.resolve({    }), Promise.resolve({           })]);
const loadComment = () => Promise.resolve({                                      });
const text = "😀 import(\"./foo.css.mjs\")";

export { load, loadAll, loadComment, text };
```

## nested/bar.css

```css
.bar {
  color: #00f;
}

```
