// Fetches what the playground compares against, at pinned commits, and builds test payloads.
// Only the colours are the library's current ones: ldbi stops drawing at a colour it does not know.
// Nothing fetched here is committed: it all lands in .reference/ and playground/public/.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const REFERENCE = join(ROOT, '.reference');
const PUBLIC = join(ROOT, 'playground/public');

const REPOS = {
    library: ['https://github.com/ldraw-org/ldraworg-library', 'd7bdb2b0dc5818353d6df9aaf72ebf0f7cb082c9'],
    ldbi: ['https://github.com/LasseD/buildinginstructions.js', '3f86a6843380db5815e83df2878c8d3f0bf072df'],
};

// type: which /webgl route the library would serve it from
const FIXTURES = [
    { type: 'part', file: '3001.dat', label: 'Brick 2x4' },
    { type: 'part', file: '3960p0b.dat', label: 'Dish with texmap and fallback' },
    { type: 'part', file: '4592c01.dat', label: 'Shortcut with coloured parts' },
    { type: 'omr', file: 'trans.ldr', label: 'Transparent colours' },
    { type: 'omr', file: 'chrome.ldr', label: 'Chrome' },
    { type: 'omr', file: 'inline_texmap.mpd', label: 'Embedded !DATA texture' },
    { type: 'omr', file: 'textest3.mpd', label: 'Planar, spherical and cylindrical texmaps' },
    { type: 'omr', file: 'omr_1_ok.mpd', label: 'Small OMR model' },
    { type: 'omr', file: 'pyramid20.ldr', label: 'Pyramid, 2,870 bricks' },
];

function checkout(name, [url, commit]) {
    const dir = join(REFERENCE, name);
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
    if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
        git('init', '-q');
    }
    let head = '';
    try {
        head = execFileSync('git', ['-C', dir, 'rev-parse', '-q', '--verify', 'HEAD'], { stdio: 'pipe' }).toString().trim();
    } catch { /* Nothing checked out yet */ }
    if (head !== commit) {
        console.log(`Fetching ${url}`);
        git('fetch', '-q', '--depth', '1', url, commit);
        git('checkout', '-q', commit);
    }
    return dir;
}

const library = checkout('library', REPOS.library);
const ldbi = checkout('ldbi', REPOS.ldbi);

rmSync(PUBLIC, { recursive: true, force: true });
mkdirSync(PUBLIC, { recursive: true });

// The current viewer, exactly as the library serves it
cpSync(join(library, 'public/assets'), join(PUBLIC, 'assets'), { recursive: true });

// The page's own viewer code, so the playground tests what production runs, not a copy that drifts
const component = join(library, 'resources/views/components/3d-viewer');
const blade = readFileSync(join(component, 'index.blade.php'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(blade)?.[1];
if (!script) {
    throw new Error('No inline <script> in index.blade.php any more: update scripts/setup.mjs');
}
const page = script.replace(/\{\{\s*Js::from\(\$(\w+)\)\s*\}\}/g, 'window.bladeProps.$1');
if (page.includes('{{')) {
    throw new Error('index.blade.php has Blade syntax the playground does not handle');
}
writeFileSync(join(PUBLIC, 'blade-viewer.js'), page);

const stack = [...readFileSync(join(component, 'ldbi-scripts.blade.php'), 'utf8').matchAll(/version\('([^']+)'\)/g)];
writeFileSync(join(PUBLIC, 'legacy-scripts.json'), JSON.stringify(stack.map((match) => '/' + match[1])));

// Payloads shaped like LDrawModelMaker::webGl()
const dirs = [ldbi + '/models', ldbi + '/ldraw_parts', ldbi + '/ldraw_unofficial', ldbi + '/textures'];
const index = new Map();
for (const dir of dirs) {
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) {
            const path = join(entry.parentPath, entry.name);
            const name = path.slice(dir.length + 1).toLowerCase();
            if (!index.has(name)) {
                index.set(name, path);
            }
        }
    }
}

const base64 = (path) => readFileSync(path).toString('base64');
const colors = await fetch('https://library.ldraw.org/library/official/LDConfig.ldr');
if (!colors.ok) {
    throw new Error(`Could not fetch LDConfig.ldr: HTTP ${colors.status}`);
}
const ldconfig = Buffer.from(await colors.arrayBuffer()).toString('base64');
const manifest = [];
for (const { type, file, label } of FIXTURES) {
    const payload = {};
    const absent = new Set();
    const queue = [file];
    while (queue.length > 0) {
        const name = queue.pop();
        const path = index.get(name.toLowerCase());
        if (name in payload || absent.has(name)) {
            continue;
        }
        if (!path) {
            absent.add(name);
            continue;
        }
        if (name.endsWith('.png')) {
            payload[name] = 'data:img/png;base64,' + base64(path); // Sic: what the library sends
            continue;
        }
        payload[name] = 'data:text/plain;base64,' + base64(path);
        const text = readFileSync(path, 'utf8');
        const embedded = new Set([...text.matchAll(/^0\s+(?:FILE|!DATA)\s+(.+?)\s*$/gim)].map((match) => match[1].toLowerCase()));
        const refs = [
            ...[...text.matchAll(/^\s*(?:0\s+!:\s*)?1(?:\s+\S+){13}\s+(.+?)\s*$/gm)].map((match) => match[1]),
            ...[...text.matchAll(/^0\s+!TEXMAP\s.*?(\S+\.png)/gim)].map((match) => match[1]),
        ];
        queue.push(...refs.map((ref) => ref.replaceAll('\\', '/').toLowerCase()).filter((ref) => !embedded.has(ref)));
    }
    payload['ldconfig.ldr'] = 'data:text/plain;base64,' + ldconfig;

    const id = basename(file).replace(/\W/g, '-');
    mkdirSync(join(PUBLIC, 'webgl', type), { recursive: true });
    writeFileSync(join(PUBLIC, 'webgl', type, id), JSON.stringify(payload));
    manifest.push({ type, id, main: file, label });
    console.log(`${file}: ${Object.keys(payload).length} files`
        + (absent.size > 0 ? `, ${absent.size} left for the live library (${[...absent].slice(0, 4).join(', ')})` : ''));
}
writeFileSync(join(PUBLIC, 'fixtures.json'), JSON.stringify(manifest, null, 2));
