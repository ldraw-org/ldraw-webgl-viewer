import { describe, expect, it } from 'vitest';
import { buildModel } from '../src/ldraw/build';
import { ALIKE, findNeighbours, findPieces, harlequinColors, pickColors, randomFrom } from '../src/ldraw/harlequin';
import { Library } from '../src/ldraw/library';
import { payloadSource } from '../src/payload';

const dataUrl = (text: string) => 'data:text/plain;base64,' + Buffer.from(text).toString('base64');
async function load(main: string, files: Record<string, string>) {
    const payload = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, dataUrl(text)]));
    const library = new Library(await payloadSource({ ...payload, 'ldconfig.ldr': dataUrl('') }, main));
    await library.load(main);
    return { library, file: library.get(main)! };
}

const BOX = '4 16 0 0 0 1 0 0 1 1 1 0 1 1';
/** A wall of n x n boxes. */
const wall = (n: number) => Array.from({ length: n * n }, (_, i) =>
    `1 4 ${i % n} ${Math.floor(i / n)} 0 1 0 0 0 1 0 0 0 1 box.dat`).join('\n');

describe('harlequin', () => {
    it('gives touching parts of a model different colours, whatever the seed', async () => {
        const { library, file } = await load('a.ldr', { 'a.ldr': wall(12), 'box.dat': BOX });
        const neighbours = findNeighbours(library, file, findPieces(library, 'a.ldr', file), false);
        for (let seed = 0; seed < 20; seed++) {
            const colors = harlequinColors(library, 'a.ldr', file, seed);
            neighbours.forEach((near, index) => near.forEach((_, other) => expect(colors[index]).not.toBe(colors[other])));
        }
    });

    it('gives other colours for another seed and the same for the same', async () => {
        const { library, file } = await load('a.ldr', { 'a.ldr': wall(5), 'box.dat': BOX });
        expect(harlequinColors(library, 'a.ldr', file, 1)).toEqual(harlequinColors(library, 'a.ldr', file, 1));
        expect(harlequinColors(library, 'a.ldr', file, 1)).not.toEqual(harlequinColors(library, 'a.ldr', file, 2));
    });

    it('knows that surfaces sharing an edge matter most, also inside other files', async () => {
        const { library, file } = await load('a.dat', {
            'a.dat': '3 16 0 0 0 9 0 0 0 0 9\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 b.dat\n3 16 50 0 0 59 0 0 50 0 9\n2 24 0 0 0 9 0 0',
            'b.dat': '3 16 0 0 0 9 0 0 0 9 0',
        });
        const neighbours = findNeighbours(library, file, findPieces(library, 'a.dat', file), true);
        expect(neighbours[0].get(1)).toBeGreaterThanOrEqual(100);
        expect(neighbours[2].size).toBe(0);
    });

    it('colours the parts in submodels, whatever their own colour, and compares them with those outside', async () => {
        const at = (x: number) => `${x} 0 0 1 0 0 0 1 0 0 0 1`;
        const { library } = await load('a.ldr', {
            'a.ldr': `1 4 ${at(0)} box.dat\n1 16 ${at(1)} sub.ldr\n1 16 ${at(3)} sub.ldr\n2 24 0 0 0 1 0 0`,
            'sub.ldr': `1 71 ${at(0)} box.dat\n1 71 ${at(1)} box.dat`,
            'box.dat': BOX,
        });
        for (let harlequin = 0; harlequin < 30; harlequin++) {
            const [{ instances }] = buildModel(library, 'a.ldr', { harlequin });
            const colors = instances.sort((a, b) => a.matrix[0] - b.matrix[0]).map(({ color }) => color.code);
            expect(colors).toHaveLength(5);
            colors.slice(1).forEach((color, i) => expect(color).not.toBe(colors[i]));
        }
    });

    it('gives a hose of loose surfaces one colour, but every use of it another', async () => {
        const at = (x: number) => `${x} 0 0 1 0 0 0 1 0 0 0 1`;
        const { library } = await load('a.ldr', {
            'a.ldr': `1 0 ${at(0)} hose.ldr\n1 0 ${at(2)} hose.ldr\n1 4 ${at(2)} box.dat`,
            'hose.ldr': `4 72 0 0 0 1 0 0 1 1 0 0 1 0\n1 4 ${at(0)} box.dat\n4 72 1 0 0 2 0 0 2 1 0 1 1 0`,
            'box.dat': BOX,
        });
        const faces = buildModel(library, 'a.ldr', { harlequin: 1 }).find(({ name }) => name === 'a.ldr')!.geometry.faces;
        expect(faces.map(({ positions }) => positions.length / 9)).toEqual([4, 4]);
        expect(faces[0].color.code).not.toBe(faces[1].color.code);
    });

    it('keeps similar colours apart too', async () => {
        const { library, file } = await load('a.ldr', { 'a.ldr': wall(12), 'box.dat': BOX });
        const neighbours = findNeighbours(library, file, findPieces(library, 'a.ldr', file), false);
        for (let seed = 0; seed < 20; seed++) {
            const colors = harlequinColors(library, 'a.ldr', file, seed);
            neighbours.forEach((near, index) => near.forEach((_, other) => {
                expect(ALIKE.some((pair) => pair.includes(colors[index]) && pair.includes(colors[other]) && colors[index] !== colors[other])).toBe(false);
            }));
        }
    });

    it('repeats a colour where it matters least when there are too few', () => {
        // Everything touches everything, but the first two share an edge
        const neighbours = Array.from({ length: 25 }, (_, a) => new Map(
            Array.from({ length: 25 }, (_, b) => [b, a + b === 1 ? 100 : 1] as const).filter(([b]) => b !== a)));
        const colors = pickColors(neighbours, randomFrom(3));
        expect(colors[0]).not.toBe(colors[1]);
        expect(new Set(colors).size).toBe(19);
    });
});
