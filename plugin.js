const path = require('path');
const fs = require('fs');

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

const plugin = function (options = {}) {
    const exclude = options.exclude ?? DEFAULT_EXCLUDE;
    const zipName = options.fileName ?? 'uhuu.zip';

    const makeZip = function (outputDir, fileName) {
        // Required lazily so a missing optional install cannot break `vite dev`,
        // which imports this config even though the plugin only applies on build.
        const JSZip = require('jszip');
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

    let outputDir = 'dist';

    return {
        name: 'vite-plugin-uhuu',
        apply(config, { command, mode }) {
            return command === 'build' || mode.includes('build');
        },
        configResolved(resolvedConfig) {
            // Resolve against the project, not this plugin's own location inside
            // node_modules -- `build.outDir` is relative to the Vite root.
            const base = resolvedConfig?.envDir || resolvedConfig?.root || process.cwd();
            outputDir = path.resolve(base, resolvedConfig?.build?.outDir || 'dist');
        },
        // Awaited, so the build cannot finish before the archive is written.
        async closeBundle() {
            if (!fs.existsSync(outputDir)) return;
            await makeZip(outputDir, zipName);
        }
    };
};

module.exports = plugin;
