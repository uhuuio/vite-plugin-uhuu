const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const uhuu = require('../plugin');

const COMMIT = 'a'.repeat(40);

const fixture = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-uhuu-'));
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html><head><title>t</title></head><body><script type="module" src="./main.js"></script></body></html>');
    fs.writeFileSync(path.join(root, 'main.js'), 'document.body.dataset.ok = "1";\n');
    fs.mkdirSync(path.join(root, 'public', '.artifacts'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', '.artifacts', 'diff.png'), 'not a template file');
    fs.writeFileSync(path.join(root, 'public', 'logo.txt'), 'logo');
    return root;
};

const config = (root, extra = {}) => ({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [uhuu()],
    ...extra,
});

const zipEntries = async (file) => Object.keys((await JSZip.loadAsync(fs.readFileSync(file))).files).sort();

const withCommit = async (fn) => {
    const previous = process.env.GITHUB_SHA;
    process.env.GITHUB_SHA = COMMIT;
    try {
        return await fn();
    } finally {
        if (previous === undefined) delete process.env.GITHUB_SHA;
        else process.env.GITHUB_SHA = previous;
    }
};

test('vite build writes the stamp and uhuu.zip, without dot-entries', async () => {
    const { build } = await import('vite');
    const root = fixture();
    await withCommit(() => build(config(root)));

    const dist = path.join(root, 'dist');
    const entries = await zipEntries(path.join(dist, 'uhuu.zip'));
    assert.ok(entries.includes('index.html'));
    assert.ok(entries.includes('uhuu-build.json'));
    assert.ok(entries.includes('logo.txt'));
    assert.ok(!entries.some((entry) => entry.startsWith('.artifacts')), `dot-entry zipped: ${entries}`);
    assert.ok(!entries.includes('uhuu.zip'));

    const stamp = JSON.parse(fs.readFileSync(path.join(dist, 'uhuu-build.json'), 'utf8'));
    assert.equal(stamp.schema, 'uhuu.build.v1');
    assert.equal(stamp.commit, COMMIT);
    assert.match(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), new RegExp(`<meta name="uhuu-build" content="${COMMIT}">`));
});

test('outDir resolves against the Vite root, not envDir', async () => {
    const { build } = await import('vite');
    const root = fixture();
    const envDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-uhuu-env-'));
    await build(config(root, { envDir, build: { outDir: 'out' } }));

    assert.ok(fs.existsSync(path.join(root, 'out', 'uhuu.zip')));
    assert.ok(!fs.existsSync(path.join(envDir, 'out')));
});

test('vite build --watch builds but does not stamp or zip', async () => {
    const { build } = await import('vite');
    const root = fixture();
    const watcher = await build(config(root, { build: { watch: {} } }));
    try {
        await new Promise((resolve, reject) => {
            watcher.on('event', (event) => {
                if (event.code === 'END') resolve();
                if (event.code === 'ERROR') reject(event.error);
            });
        });
    } finally {
        await watcher.close();
    }

    const dist = path.join(root, 'dist');
    assert.ok(fs.existsSync(path.join(dist, 'index.html')), 'watch build did not run');
    assert.ok(!fs.existsSync(path.join(dist, 'uhuu.zip')));
    assert.ok(!fs.existsSync(path.join(dist, 'uhuu-build.json')));
});

test('the dev server does not load the plugin', async () => {
    const { createServer } = await import('vite');
    const server = await createServer(config(fixture(), { server: { port: 0, watch: null } }));
    try {
        assert.ok(!server.config.plugins.some((plugin) => plugin.name === 'vite-plugin-uhuu'));
    } finally {
        await server.close();
    }
});

test('a failed build does not package the previous output', async () => {
    const { build } = await import('vite');
    const root = fixture();
    await build(config(root));
    const dist = path.join(root, 'dist');
    fs.unlinkSync(path.join(dist, 'uhuu.zip'));
    fs.unlinkSync(path.join(dist, 'uhuu-build.json'));

    const failing = { name: 'fail', generateBundle() { this.error('boom'); } };
    await assert.rejects(build(config(root, { plugins: [uhuu(), failing] })));

    assert.ok(!fs.existsSync(path.join(dist, 'uhuu.zip')), 'stale output was zipped');
    assert.ok(!fs.existsSync(path.join(dist, 'uhuu-build.json')), 'stale output was stamped');
});

test('a build inside AWS Lambda says so in the stamp', () => {
    const keys = ['AWS_LAMBDA_FUNCTION_NAME', 'VERCEL', 'CF_PAGES', 'WORKERS_CI', 'GITHUB_ACTIONS', 'CI'];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    keys.forEach((key) => delete process.env[key]);
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'uhuu-builder-cicd-worker';
    try {
        assert.equal(uhuu.buildStamp(fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-uhuu-'))).builder, 'aws-lambda');
    } finally {
        keys.forEach((key) => {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        });
    }
});

test('the stamp option turns the stamp off but still zips', async () => {
    const { build } = await import('vite');
    const root = fixture();
    await build(config(root, { plugins: [uhuu({ stamp: false })] }));

    const dist = path.join(root, 'dist');
    assert.ok(fs.existsSync(path.join(dist, 'uhuu.zip')));
    assert.ok(!fs.existsSync(path.join(dist, 'uhuu-build.json')));
});
