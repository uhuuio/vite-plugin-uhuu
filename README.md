# vite-plugin-uhuu

Uhuu.io template builder plugin for vite. `vite build` zips the build output
into `uhuu.zip` so the template can be uploaded to the Uhuu platform.

Edit `vite.config.js`

```javascript
import uhuu from 'vite-plugin-uhuu'

// include in plugins
{
    plugins:[uhuu()]
}
```

Add it unconditionally: the plugin only runs on `vite build`, so there is no
need to switch it on per npm script.

## Develop and package

```bash
npm run dev     # vite: dev server with hot reload, nothing is packaged
npm run build   # vite build: writes dist/, the build stamp and dist/uhuu.zip
```

To work against the Uhuu Editor, connect it to the dev server URL (for example
`https://localhost:5173`; the editor requires HTTPS). The editor loads the dev
server directly, so it never needs `dist/` or a zip.

`vite build --watch` still builds, but skips the stamp and `uhuu.zip`: every
rebuild would otherwise re-run git and re-compress the whole output for a
package nobody uploads mid-edit. Run `vite build` when you want the package.

## Upgrading from 1.x

Nothing has to change for `npm run build`: a config that adds `uhuu()` only
when `npm_lifecycle_event` is `build` (or `uhuu`) keeps working, and so does
one that always adds it. The zip lands where it did before, including
`./../../public/<name>/` in lerna monorepos.

What changes is the `uhuu` script (`concurrently "vite" "vite build --watch"`).
It still runs, but its watch build no longer writes `uhuu.zip`, so it is now
just a slower `vite`. To retire it:

- Use `npm run dev` for development and `npm run build` for the package.
- If `mkcert()` is only added for the `uhuu` event, add it for the dev server
  instead (it applies to `vite` only), so the Uhuu Editor still gets HTTPS.
- Drop `concurrently` from `devDependencies`.

Coming from `1.1.0` (the last 1.x on npm), builds also start writing the
[build stamp](#build-stamp): `uhuu-build.json` in the output directory and the
zip, and a `<meta name="uhuu-build">` tag in `index.html` when the commit is
known. Pass `stamp: false` to keep the output as it was.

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

Since `2.0.0`, every build writes `uhuu-build.json` beside `index.html` (and so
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
- `builder` is `vercel`, `cloudflare-pages`, `cloudflare-workers`,
  `github-actions`, `aws-lambda`, `ci` or `local`.
- `dirty` is true when the template folder has uncommitted changes, so the build
  is not exactly `commit`.
- Anything that cannot be determined is `null`. The stamp never fails a build.

The stamp says which commit a page is; it is not proof of who built it. Pass
`stamp: false` to turn it off.

## Changelog

### 2.0.0

- Only `vite build` packages. `vite build --watch` no longer writes the build
  stamp or `uhuu.zip` on every rebuild; run `vite build` for the package.
  Replace a `concurrently "vite" "vite build --watch"` script with `vite`.
- The plugin applies to `vite build` only. A dev server started with a mode
  containing `build` (`vite --mode build-x`) no longer loads it.
- `build.outDir` resolves against the Vite root. It used to resolve against
  `envDir`, so a project whose `envDir` pointed elsewhere zipped the wrong folder.
- A build that fails after Vite started writing no longer stamps and zips the
  previous build's output left in the output directory.
- The stamp's `builder` is `aws-lambda` for builds inside AWS Lambda (the Uhuu
  build worker), instead of `local`.
- Removed the unused `index.js` wrapper; only `plugin.js` is published.
- Added tests (`npm test`).

### 1.2.0 (not published to npm; first released as part of 2.0.0)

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
