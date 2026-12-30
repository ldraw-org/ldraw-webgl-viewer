// Makes the model of the example page: an MPD with every part it needs in it, and the colours next to it.
// node scripts/example.mjs <model.mpd> <LDraw folder, with parts, p and LDConfig.ldr in it>
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [model, ldraw] = process.argv.slice(2);
if (!ldraw) {
    throw new Error('Give the path of a model and of an LDraw folder');
}
const OUT = 'example/public';
const normalize = (name) => name.trim().replaceAll('\\', '/').toLowerCase();
const lines = (text) => text.split(/\r\n|\r|\n/).map((line) => line.trimEnd());

/** Geometry, plus who made it and under which licence. */
const read = (name) => {
    const path = ['parts', 'p'].map((folder) => join(ldraw, folder, name)).find((file) => existsSync(file));
    if (!path) {
        throw new Error(`No ${name} in ${ldraw}`);
    }
    return lines(readFileSync(path, 'utf8')).map((line) => line.trim().replace(/\s+/g, ' '))
        .filter((line, i) => i === 0 || /^[1-5] /.test(line) || /^0 (Name:|Author:|!LDRAW_ORG|BFC|!LICENSE|!TEXMAP|!:)/i.test(line)).join('\n');
};

const own = lines(readFileSync(model, 'utf8')).join('\n').trimEnd();
const have = new Set([...own.matchAll(/^0 FILE (.+)$/gim)].map(([, name]) => normalize(name)));
const added = [];
const collect = (text) => {
    for (const [, reference] of text.matchAll(/^\s*(?:0 !: )?1(?:\s+\S+){13}\s+(.+?)\s*$/gm)) {
        add(normalize(reference));
    }
};
const add = (name) => {
    if (!have.has(name)) {
        have.add(name);
        const text = read(name);
        added.push(`0 FILE ${name}\n${text}`);
        collect(text);
    }
};
collect(own);
['stud-logo.dat', 'stud2-logo.dat', 'stud-logo4.dat', 'stud2-logo4.dat'].forEach(add); // For the stud logos

const mpd = [own, ...added].join('\n\n') + '\n';
writeFileSync(join(OUT, 'flower-shop.mpd'), mpd);
copyFileSync(join(ldraw, 'LDConfig.ldr'), join(OUT, 'LDConfig.ldr'));
console.log(`${added.length} files added, ${(mpd.length / 1e6).toFixed(1)} MB`);
