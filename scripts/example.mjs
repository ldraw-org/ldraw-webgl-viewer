// Makes example/public/house.json: a small model as /webgl/omr/{id} sends it, one MPD with every part in it.
// node scripts/example.mjs <LDraw folder, with parts, p and LDConfig.ldr in it>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ldraw = process.argv[2];
if (!ldraw) {
    throw new Error('Give the path of an LDraw folder');
}
const read = (name) => {
    const path = ['parts', 'p'].map((folder) => join(ldraw, folder, name)).find((file) => existsSync(file));
    if (!path) {
        throw new Error(`No ${name} in ${ldraw}`);
    }
    // Geometry, plus who made it and under which licence
    return readFileSync(path, 'utf8').split(/\r\n|\r|\n/).map((line) => line.trim().replace(/\s+/g, ' '))
        .filter((line, i) => i === 0 || /^[1-5] /.test(line) || /^0 (Name:|Author:|!LDRAW_ORG|BFC|!LICENSE)/i.test(line)).join('\n');
};

const STRAIGHT = '1 0 0 0 1 0 0 0 1', QUARTER = '0 0 1 0 1 0 -1 0 0', HALF = '-1 0 0 0 1 0 0 0 -1';
const put = (file, color, x, y, z, turn = STRAIGHT) => `1 ${color} ${x} ${y} ${z} ${turn} ${file}`;
const WALL = 15, ROOF = 4, GLASS = 41, DOOR = 1, STONE = 72, GRASS = 10;

const walls = [0, 1, 2, 3].flatMap((course) => {
    const y = -24 * (course + 1), window = course === 1 || course === 2;
    return [
        ...(course === 3 ? [put('3008.dat', WALL, -20, y, -30)] : [
            put('3622.dat', WALL, -70, y, -30),
            put('3005.dat', WALL, 10, y, -30), put('3005.dat', window ? GLASS : WALL, 30, y, -30), put('3005.dat', WALL, 50, y, -30),
        ]),
        put('3008.dat', WALL, -20, y, 30),
        put('3004.dat', WALL, -90, y, 0, QUARTER),
        put(window ? '3065.dat' : '3004.dat', window ? GLASS : WALL, 50, y, 0, QUARTER),
    ];
});
const files = {
    'house.ldr': ['0 Small house', put('3028.dat', GRASS, 0, 0, 0), put('walls.ldr', 16, 0, 0, 0), put('door.ldr', DOOR, -20, 0, -30), put('roof.ldr', ROOF, -20, -120, 0), put('tree.ldr', 16, 90, 0, 10)],
    'tree.ldr': ['0 Tree', put('3062b.dat', 6, 0, -24, 0), put('3062b.dat', 6, 0, -48, 0), put('3942c.dat', 2, 10, -96, 10)],
    'walls.ldr': ['0 Walls', ...walls],
    'door.ldr': ['0 Door', ...[1, 2, 3].map((course) => put('3004.dat', 16, 0, -24 * course, 0))],
    'roof.ldr': ['0 Roof', ...[-40, 40].flatMap((x) => [put('3037.dat', 16, x, 0, -10), put('3037.dat', 16, x, 0, 10, HALF)]),
        put('3005.dat', STONE, 50, -24, 10), put('3005.dat', STONE, 50, -48, 10)],
};

const used = new Set();
const collect = (text) => {
    for (const [, name] of text.matchAll(/^\s*1(?:\s+\S+){13}\s+(.+?)\s*$/gm)) {
        const key = name.toLowerCase().replaceAll('\\', '/');
        if (!files[key] && !used.has(key)) {
            used.add(key);
            collect(read(key));
        }
    }
};
const own = Object.entries(files).map(([name, lines]) => `0 FILE ${name}\n${lines.join('\n')}\n`).join('');
collect(own);
['stud-logo4.dat', 'stud2-logo4.dat'].forEach((logo) => { // For the stud logos
    used.add(logo);
    collect(read(logo));
});
const mpd = own + [...used].map((name) => `0 FILE ${name}\n${read(name).replace(/^0 FILE.*\n/i, '')}\n`).join('');
const url = (text) => 'data:text/plain;base64,' + Buffer.from(text).toString('base64');
const ldconfig = readFileSync(join(ldraw, 'LDConfig.ldr'), 'utf8');
writeFileSync('example/public/house.json', JSON.stringify({ 'house.mpd': url(mpd), 'ldconfig.ldr': url(ldconfig) }));
console.log(`${used.size} part files, ${Math.round(mpd.length / 1024)} KB`);
