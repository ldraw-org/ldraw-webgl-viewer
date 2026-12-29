import { describe, expect, it } from 'vitest';
import { buildModel, type BuildOptions } from '../src/ldraw/build';
import { Library } from '../src/ldraw/library';
import { apply, IDENTITY, invert, multiply } from '../src/ldraw/matrix';
import { pickInstance } from '../src/ldraw/pick';
import { fetchSource, libraryFiles, textSource } from '../src/sources';

const dataUrl = (text: string, type = 'text/plain') => `data:${type};base64,` + Buffer.from(text).toString('base64');
// 10 x 10 square at y = 0
const SQUARE = '4 16 -5 0 -5 5 0 -5 5 0 5 -5 0 5';
const at = (color: number, x: number, y: number, z: number, file: string) => `1 ${color} ${x} ${y} ${z} 1 0 0 0 1 0 0 0 1 ${file}`;
const MODEL = [
    '0 FILE main.ldr', at(4, 0, 0, 0, 'a.dat'), at(1, 100, 0, 0, 'sub.ldr'), at(2, 0, -8, 0, 'a.dat'), at(7, 0, 0, 0, 'gone.dat'),
    '0 FILE sub.ldr', at(16, 0, 0, 0, 'b.dat'), at(14, 20, 0, 0, 'a.dat'), SQUARE,
    '0 FILE a.dat', '0 Part A', SQUARE, '0 FILE b.dat', SQUARE,
].join('\n');

async function build(options?: BuildOptions) {
    const source = textSource(MODEL, 'main.ldr', { ldconfig: '' });
    const library = new Library(source);
    await library.load(source.main);
    return buildModel(library, source.main, options);
}
const byId = (batches: Awaited<ReturnType<typeof build>>) =>
    batches.flatMap(({ name, instances }) => instances.map((instance) => ({ name, ...instance }))).sort((a, b) => a.id - b.id);

describe('part ids', () => {
    it('follow the model, with the colour and place of each part', async () => {
        expect(byId(await build()).map(({ id, name, own, submodel }) => [id, name, own.code, submodel])).toEqual([
            [0, 'main.ldr', 16, 'main.ldr'], [1, 'a.dat', 4, 'main.ldr'], [2, 'b.dat', 1, 'sub.ldr'], [3, 'a.dat', 14, 'sub.ldr'], [4, 'a.dat', 2, 'main.ldr'],
        ]);
    });

    it('and own colours are the same in harlequin mode', async () => {
        const strip = (batches: Awaited<ReturnType<typeof build>>) => byId(batches).map(({ id, name, own, matrix }) => ({ id, name, own, matrix }));
        expect(strip(await build({ harlequin: 3 }))).toEqual(strip(await build()));
    });
});

describe('pickInstance', () => {
    it('finds the nearest part, and the one behind it when that is hidden', async () => {
        const batches = await build();
        expect(pickInstance(batches, [1, -50, 1], [0, 1, 0])).toEqual({ id: 4, point: [1, -8, 1] });
        expect(pickInstance(batches, [1, -50, 1], [0, 1, 0], (id) => id === 4)).toEqual({ id: 1, point: [1, 0, 1] });
        expect(pickInstance(batches, [121, -50, 1], [0, 1, 0])?.id).toBe(3);
        expect(pickInstance(batches, [50, -50, 1], [0, 1, 0])).toBeNull();
    });

    it('works for turned, scaled and mirrored parts', async () => {
        const [batch] = await build();
        const matrix = [10, 20, 30, 0, -3, 0, 2, 0, 0, 0, 0, -1];
        const instances = [{ ...batch.instances[0], id: 9, matrix }];
        const middle = apply(matrix, [2, 0, 2]);
        const hit = pickInstance([{ ...batch, instances }], [middle[0] - 40, middle[1], middle[2]], [1, 0, 0]);
        expect(hit?.id).toBe(9);
        hit!.point.forEach((value, i) => expect(value).toBeCloseTo(middle[i]));
    });
});

it('invert undoes a matrix, and gives up on a flat one', () => {
    const matrix = [10, 20, 30, 0, -3, 1, 2, 0, 0, 0, 4, -1];
    multiply(invert(matrix)!, matrix).forEach((value, i) => expect(value).toBeCloseTo(IDENTITY[i]));
    expect(invert([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1])).toBeNull();
});

describe('sources', () => {
    it('look in the right library folders', () => {
        const { resolveFile, resolveTexture } = libraryFiles('/official/', '/unofficial');
        expect(resolveFile('S\\3001s01.dat')).toEqual(['/official/parts/s/3001s01.dat', '/unofficial/parts/s/3001s01.dat']);
        expect(resolveFile('48/4-4edge.dat')).toEqual(['/official/p/48/4-4edge.dat', '/unofficial/p/48/4-4edge.dat']);
        expect(resolveFile('3001.dat')).toHaveLength(4);
        expect(resolveTexture('a.png')).toBe('/official/parts/textures/a.png');
    });

    it('read a payload, and find its only model', async () => {
        const payload = { 'Set 1.mpd': dataUrl(MODEL), 'ldconfig.ldr': dataUrl('0 !COLOUR'), 'x.png': 'data:,' };
        const source = await fetchSource(dataUrl(JSON.stringify(payload), 'application/json'));
        expect([source.main, source.ldconfig]).toEqual(['Set 1.mpd', '0 !COLOUR']);
        const two = dataUrl(JSON.stringify({ ...payload, 'other.dat': dataUrl('') }));
        await expect(fetchSource(two)).rejects.toThrow('main=');
        expect((await fetchSource(two, { main: 'other.dat' })).main).toBe('other.dat');
    });

    it('read an LDraw file, which needs colours from elsewhere', async () => {
        const source = await fetchSource(dataUrl(MODEL), { main: 'main.ldr', ldconfig: dataUrl('0 !COLOUR') });
        expect(source.ldconfig).toBe('0 !COLOUR');
        await expect(fetchSource(dataUrl(MODEL), { main: 'main.ldr' })).rejects.toThrow('LDConfig.ldr');
    });
});
