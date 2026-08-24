# vite-plugin-uhuu

Uhuu.io template builder plugin for vite. Zips the build output into `uhuu.zip`
so the template can be uploaded to the Uhuu platform.

Edit `vite.config.js`

```javascript
import uhuu from 'vite-plugin-uhuu'

// include in plugins
{
    plugins:[uhuu()]
}
```

## Excluding files from the package

Vite copies everything in `public/` into the build output verbatim, **including
dot-directories**. Build and QA tooling often writes artifacts there, and those
would otherwise be zipped into the template package -- in one real case ~53MB of
screenshot diffs shipped alongside a 340KB template.

Since `1.1.0`, entries whose name starts with `.` are excluded by default, and
excluded paths are logged during the build.

Override with `exclude`, which accepts strings (matched against the entry name or
its path relative to the output directory), regular expressions, or predicates:

```javascript
uhuu({
    exclude: [/^\./, 'stats.html', (name, relativePath) => relativePath.endsWith('.map')]
})
```

Pass `exclude: []` to restore the pre-1.1.0 behaviour of zipping everything.

`fileName` renames the archive (default `uhuu.zip`).

## Changelog

### 1.1.0

- Exclude dot-entries from the package by default; add the `exclude` and
  `fileName` options.
- Resolve `build.outDir` against the Vite root instead of the plugin's own
  location in `node_modules`, so a project without `envDir` set no longer looks
  for its output inside `node_modules/vite-plugin-uhuu/`.
- `closeBundle` now awaits the archive write, so the build cannot finish before
  `uhuu.zip` exists.
