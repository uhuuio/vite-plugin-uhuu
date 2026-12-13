const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const JSZip = require('jszip');

// Build tooling routinely writes artifacts into a project's `public/` folder,
// and Vite copies `public/` into the output directory verbatim -- dotfiles
// included. Zipping the output directory blindly therefore ships those
// artifacts inside the template package: one real case shipped ~53MB of
// screenshot diffs alongside a 340KB template.
//
// Dot-entries are excluded by default for that reason. Pass `exclude` to change
// the rule, or `exclude: []` to restore the previous zip-everything behaviour.
const DEFAULT_EXCLUDE = [/^\./];

const matches = (patterns, name, relativePath) =>
    patterns.some((pattern) => {
        if (typeof pattern === 'function') return pattern(name, relativePath);
        if (pattern instanceof RegExp) return pattern.test(name) || pattern.test(relativePath);
        return pattern === name || pattern === relativePath;
    });

// ─── Build stamp ────────────────────────────────────────────────────────────
//
// A template deployed by a pipeline (Vercel, Cloudflare, CI) is served from a
// URL that shows a different build after every deploy. The stamp lets the
// built template itself say which commit it was built from, so a tool that
// receives feedback on a page, or follows a release, can tell which version it
// is looking at. It is written as `uhuu-build.json` beside `index.html` (no
// leading dot: dot-entries are excluded from the package by default) and as a
// `<meta name="uhuu-build">` tag.
//
// It never fails a build. Whatever cannot be determined is null, never guessed.

const STAMP_FILE = 'uhuu-build.json';

const firstEnv = (...names) => {
    for (const name of names) {
        const value = process.env[name];
        if (value && value.trim()) return value.trim();
    }
    return null;
};

const git = (cwd, args) => {
    try {
        return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim() || null;
    } catch {
        return null;
    }
};

// owner/name only. A CI remote can carry a token (`https://x-access-token:…@github.com/…`),
// so the URL itself is never kept.
const repositoryFromRemote = (remote) => {
    const match = remote && remote.match(/github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
    return match ? `${match[1]}/${match[2]}` : null;
};

const detectBuilder = () => {
    if (process.env.VERCEL) return 'vercel';
    if (process.env.CF_PAGES) return 'cloudflare-pages';
    if (process.env.WORKERS_CI) return 'cloudflare-workers';
    if (process.env.GITHUB_ACTIONS) return 'github-actions';
    // The Uhuu build worker runs `npm run build` inside AWS Lambda.
    if (process.env.AWS_LAMBDA_FUNCTION_NAME) return 'aws-lambda';
    if (process.env.CI) return 'ci';
    return 'local';
};

const SHA = /^[0-9a-f]{40}$/i;

const buildStamp = (root) => {
    const topLevel = git(root, ['rev-parse', '--show-toplevel']);
    const envCommit = firstEnv('VERCEL_GIT_COMMIT_SHA', 'CF_PAGES_COMMIT_SHA', 'WORKERS_CI_COMMIT_SHA', 'GITHUB_SHA', 'CI_COMMIT_SHA');
    const commit = [envCommit, topLevel && git(root, ['rev-parse', 'HEAD'])].find((value) => value && SHA.test(value)) || null;
    const vercelRepository = process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
        ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`
        : null;
    const repository = vercelRepository || firstEnv('GITHUB_REPOSITORY') ||
        (topLevel ? repositoryFromRemote(git(root, ['remote', 'get-url', 'origin'])) : null);
    const directory = topLevel ? path.relative(topLevel, root).split(path.sep).join('/') : null;
    const ref = firstEnv('VERCEL_GIT_COMMIT_REF', 'CF_PAGES_BRANCH', 'WORKERS_CI_BRANCH', 'GITHUB_HEAD_REF', 'GITHUB_REF_NAME') ||
        (topLevel ? git(root, ['branch', '--show-current']) : null);
    // Uncommitted changes inside the template folder mean the build is not that commit.
    // Unknown (no git) stays null rather than claiming a clean build.
    const status = topLevel ? git(root, ['status', '--porcelain', '--untracked-files=no', '--', '.']) : undefined;
    const dirty = topLevel ? Boolean(status) : null;
    return {
        schema: 'uhuu.build.v1',
        commit,
        repository,
        directory: directory === '' ? '.' : directory,
        ref,
        dirty,
        builder: detectBuilder(),
        builtAt: new Date().toISOString(),
    };
};

const escapeAttribute = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const writeStamp = (outputDir, root) => {
    try {
        const stamp = buildStamp(root);
        fs.writeFileSync(path.join(outputDir, STAMP_FILE), `${JSON.stringify(stamp, null, 2)}\n`);
        const indexPath = path.join(outputDir, 'index.html');
        if (stamp.commit && fs.existsSync(indexPath)) {
            const html = fs.readFileSync(indexPath, 'utf8').replace(/\s*<meta name="uhuu-build"[^>]*>/i, '');
            const tag = `<meta name="uhuu-build" content="${escapeAttribute(stamp.commit)}">`;
            const next = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `  ${tag}\n  </head>`) : `${tag}\n${html}`;
            fs.writeFileSync(indexPath, next);
        }
        return stamp;
    } catch (error) {
        console.warn(`[vite-plugin-uhuu] could not write ${STAMP_FILE}: ${error && error.message ? error.message : error}`);
        return null;
    }
};

const plugin = function (options = {}) {
    const exclude = options.exclude ?? DEFAULT_EXCLUDE;
    const zipName = options.fileName ?? 'uhuu.zip';
    const stamp = options.stamp ?? true;

    const makeZip = function (outputDir, fileName) {
        const zip = new JSZip();
        const distPath = path.resolve(outputDir);
        const skipped = [];

        const readDir = function (folder, dirPath, prefix) {
            fs.readdirSync(dirPath).forEach((entry) => {
                const relativePath = prefix ? `${prefix}/${entry}` : entry;

                // Never zip the archive into itself.
                if (relativePath === fileName) return;

                if (matches(exclude, entry, relativePath)) {
                    skipped.push(relativePath);
                    return;
                }

                const fullPath = path.join(dirPath, entry);
                if (fs.statSync(fullPath).isDirectory()) {
                    readDir(folder.folder(entry), fullPath, relativePath);
                } else {
                    folder.file(entry, fs.readFileSync(fullPath));
                }
            });
        };

        const dest = path.join(distPath, fileName);
        if (fs.existsSync(dest)) fs.unlinkSync(dest);

        readDir(zip, distPath, '');

        if (skipped.length) {
            console.log(`[vite-plugin-uhuu] excluded from ${fileName}: ${skipped.join(', ')}`);
        }

        return zip
            .generateAsync({
                type: 'nodebuffer',
                compression: 'DEFLATE',
                compressionOptions: { level: 9 }
            })
            .then((content) => {
                fs.writeFileSync(dest, content);
            });
    };

    let outputDir = null;
    let projectRoot = process.cwd();
    let watching = false;
    let written = false;

    return {
        name: 'vite-plugin-uhuu',
        // `vite` (the dev server) never packages anything: only `vite build` does.
        apply: 'build',
        configResolved(resolvedConfig) {
            // `build.outDir` is relative to the Vite root.
            projectRoot = resolvedConfig.root;
            outputDir = path.resolve(projectRoot, resolvedConfig.build.outDir || 'dist');
            watching = Boolean(resolvedConfig.build.watch);
            if (watching) {
                console.log(`[vite-plugin-uhuu] watch mode: not writing ${zipName} or the build stamp. Run \`vite build\` to package the template.`);
            }
        },
        buildStart() {
            written = false;
        },
        writeBundle() {
            written = true;
        },
        // Awaited, so the build cannot finish before the archive is written.
        async closeBundle() {
            // Every rebuild in watch mode would otherwise re-run git and re-zip
            // the whole output, for a package nobody uploads mid-edit.
            if (watching || !outputDir || !fs.existsSync(outputDir)) return;
            // Vite still closes the bundle when a build fails after it started
            // writing; the output folder then holds the previous build, which
            // must not be stamped and shipped as this one.
            if (!written) return;
            // Before the archive, so the package carries the stamp too.
            if (stamp) writeStamp(outputDir, projectRoot);
            await makeZip(outputDir, zipName);
        }
    };
};

module.exports = plugin;
module.exports.buildStamp = buildStamp;
