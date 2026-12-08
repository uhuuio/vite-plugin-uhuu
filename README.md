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

## Build stamp

Since `1.2.0`, every build writes `uhuu-build.json` beside `index.html` (and so
inside `uhuu.zip`), and adds `<meta name="uhuu-build" content="<commit>">` to
`index.html`:

```json
{
  "schema": "uhuu.build.v1",
  "commit": "b5ba4fe4b5c19ddee029c31151e02a91b30c6f71",
  "repository": "owner/name",
  "directory": "templates/go-company-profile",
  "ref": "main",
  "dirty": false,
  "builder": "cloudflare-workers",
  "builtAt": "2026-12-08T19:05:34.191Z"
}
```

A template deployed by a pipeline is served from a URL that shows a different
build after every deploy; the stamp lets the page itself say which commit it
was built from.

- `commit` comes from the pipeline (`VERCEL_GIT_COMMIT_SHA`, `CF_PAGES_COMMIT_SHA`,
  `WORKERS_CI_COMMIT_SHA`, `GITHUB_SHA`, `CI_COMMIT_SHA`), otherwise from
  `git rev-parse HEAD`.
- `repository` is `owner/name` only. A remote URL is never written, since a CI
  remote can carry a token.
- `directory` is the Vite root relative to the repository root.
- `dirty` is true when the template folder has uncommitted changes, so the build
  is not exactly `commit`.
- Anything that cannot be determined is `null`. The stamp never fails a build.

The stamp says which commit a page is; it is not proof of who built it. Pass
`stamp: false` to turn it off.

## Changelog

### 1.2.0

- Write the build stamp (`uhuu-build.json` and `<meta name="uhuu-build">`); add
  the `stamp` option.

### 1.1.0

- Exclude dot-entries from the package by default; add the `exclude` and
  `fileName` options.
- Resolve `build.outDir` against the Vite root instead of the plugin's own
  location in `node_modules`, so a project without `envDir` set no longer looks
  for its output inside `node_modules/vite-plugin-uhuu/`.
- `closeBundle` now awaits the archive write, so the build cannot finish before
  `uhuu.zip` exists.
