import { describe, expect, it } from 'vitest';
import { buildModel, modelBounds, studLogoFiles, type BuildOptions } from '../src/ldraw/build';
import { payloadSource } from '../src/payload';
import { Library } from '../src/ldraw/library';

const dataUrl = (text: string) => 'data:text/plain;base64,' + Buffer.from(text).toString('base64');
const TRIANGLE = '3 16 0 0 0 0 0 1 1 0 0'; // Counter-clockwise seen from +y

async function load(main: string, files: Record<string, string>) {
    const payload = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, dataUrl(text)]));
    const library = new Library(await payloadSource({ ...payload, 'ldconfig.ldr': dataUrl('') }, main));
    await library.load(main);
    return library;
}

async function build(main: string, files: Record<string, string>, options?: BuildOptions) {
    return buildModel(await load(main, files), main, options);
}

/** y component of the first triangle's normal: its winding seen from above. */
function facing(p: number[]): number {
    const [ax, az, bx, bz] = [p[3] - p[0], p[5] - p[2], p[6] - p[0], p[8] - p[2]];
    return Math.sign(az * bx - ax * bz);
}

describe('buildModel', () => {
    it('instances a part once per use and keeps its own colours', async () => {
        const [batch, ...rest] = await build('Set.ldr', {
            'Set.ldr': '1 4 0 0 0 1 0 0 0 1 0 0 0 1 P.DAT\n1 1 9 0 0 1 0 0 0 1 0 0 0 1 p.dat',
            'p.dat': `${TRIANGLE}\n3 15 0 0 0 1 0 0 0 0 1\n2 24 0 0 0 1 0 0`,
        });
        expect(rest).toEqual([]);
        expect(batch.instances.map(({ color }) => color.code)).toEqual([4, 1]);
        expect(batch.geometry.faces.map(({ color }) => color.code)).toEqual([16, 15]);
        expect(batch.geometry.edges[0].color).toEqual({ code: 16, edge: true });
    });

    it.each([
        ['CCW', '1 0 0 0 1 0 0 0 1', '', 1],
        ['CW', '1 0 0 0 1 0 0 0 1', '', -1],
        ['CCW', '-1 0 0 0 1 0 0 0 1', '', 1], // Mirrored: the points move, the outside does not
        ['CCW', '1 0 0 0 1 0 0 0 1', '0 BFC INVERTNEXT\n', -1],
    ])('winds %s, matrix %s, "%s" outwards', async (winding, matrix, before, expected) => {
        const [batch] = await build('a.dat', {
            'a.dat': `0 BFC CERTIFY CCW\n${before}1 16 0 0 0 ${matrix} b.dat`,
            'b.dat': `0 BFC CERTIFY ${winding}\n${TRIANGLE}`,
        });
        expect(batch.geometry.faces[0].certified).toBe(true);
        expect(facing(batch.geometry.faces[0].positions)).toBe(expected);
    });

    it('does not certify geometry under an uncertified file', async () => {
        const [batch] = await build('a.dat', {
            'a.dat': '1 16 0 0 0 1 0 0 0 1 0 0 0 1 b.dat',
            'b.dat': `0 BFC CERTIFY CCW\n${TRIANGLE}`,
        });
        expect(batch.geometry.faces[0].certified).toBe(false);
    });

    it('does not cull a subfile after NOCLIP', async () => {
        const [batch] = await build('a.dat', {
            'a.dat': '0 BFC CERTIFY CCW\n0 BFC NOCLIP\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 b.dat\n0 BFC CLIP\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 b.dat',
            'b.dat': `0 BFC CERTIFY CCW\n${TRIANGLE}`,
        });
        expect(batch.geometry.faces).toMatchObject([{ color: { code: 4 }, certified: false }, { color: { code: 1 }, certified: true }]);
    });

    it('knows what is inside something transparent', async () => {
        const [batch] = await build('a.dat', {
            'a.dat': '0 BFC CERTIFY CCW\n1 47 0 0 0 1 0 0 0 1 0 0 0 1 b.dat\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 b.dat',
            'b.dat': '0 BFC CERTIFY CCW\n1 0 0 0 0 1 0 0 0 1 0 0 0 1 c.dat',
            'c.dat': `0 BFC CERTIFY CCW\n${TRIANGLE}`,
        }, { isTransparent: (code) => code === 47 });
        expect(batch.geometry.faces).toMatchObject([{ seeThrough: true, certified: true }, { seeThrough: false, certified: true }]);
    });

    it('passes a texmap down to subfiles, or shows the fallback', async () => {
        const files = {
            'a.dat': '0 !TEXMAP START PLANAR 0 0 0 10 0 0 0 0 10 t.png\n0 !: 1 16 5 0 0 1 0 0 0 1 0 0 0 1 b.dat\n'
                + `0 !TEXMAP FALLBACK\n3 4 0 0 0 1 0 0 0 0 1\n0 !TEXMAP END`,
            'b.dat': TRIANGLE,
        };
        const [textured] = await build('a.dat', files);
        expect(textured.geometry.faces).toMatchObject([{ texmap: { file: 't.png' }, color: { code: 16 } }]);
        expect(textured.geometry.faces[0].texturePositions.slice(0, 3)).toEqual([5, 0, 0]);
        const [fallback] = await build('a.dat', files, { texmapFallback: true });
        expect(fallback.geometry.faces).toMatchObject([{ texmap: null, color: { code: 4 } }]);
    });

    it('keeps a texture in place on the part when the part is moved', async () => {
        const [batch] = await build('a.dat', {
            'a.dat': '1 16 50 0 0 0 0 1 0 1 0 -1 0 0 b.dat',
            'b.dat': `0 !TEXMAP START PLANAR 0 0 0 10 0 0 0 0 10 t.png\n${TRIANGLE}\n0 !TEXMAP END`,
        });
        expect(batch.geometry.faces[0].texturePositions).toEqual([0, 0, 0, 0, 0, 1, 1, 0, 0]);
    });

    it('gives each line of the main file its own colour in harlequin mode', async () => {
        const [batch] = await build('a.dat', { 'a.dat': `${TRIANGLE}\n${TRIANGLE}\n2 24 0 0 0 1 0 0` }, { harlequin: 1 });
        expect(new Set(batch.geometry.faces.map(({ color }) => color.code)).size).toBe(2);
        expect(batch.geometry.edges[0].color).toEqual({ code: 16, edge: true });
    });

    it('survives files that refer to themselves and reports missing ones', async () => {
        const self = '1 16 0 0 0 1 0 0 0 1 0 0 0 1 a.dat\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 gone.dat\n' + TRIANGLE;
        const library = await load('a.dat', { 'a.dat': self });
        expect([...library.missing]).toEqual(['gone.dat']);
        expect(buildModel(library, 'a.dat')[0].geometry.faces[0].positions).toHaveLength(9);
    });

    it('keeps the lines and surfaces of stud logos apart, also in files the logo is made of', async () => {
        const at = '0 0 0 1 0 0 0 1 0 0 0 1';
        const [{ geometry }] = await build('a.dat', {
            'a.dat': `1 16 ${at} stud-logo4.dat`,
            'stud-logo4.dat': `2 24 0 0 0 1 0 0\n3 16 0 0 0 1 0 0 0 0 1\n1 16 ${at} logo4.dat`,
            'logo4.dat': `2 24 0 0 0 2 0 0\n4 16 0 0 0 1 0 0 1 0 1 0 0 1\n1 16 ${at} edge.dat`,
            'edge.dat': '2 24 0 0 0 3 0 0',
        });
        expect(geometry.edges.map(({ fine, positions }) => [fine, positions.length / 6])).toEqual([[false, 1], [true, 2]]);
        expect(geometry.faces.map(({ fine, positions }) => [fine, positions.length / 9])).toEqual([[false, 1], [true, 2]]);
    });

    it('draws stud logos as lines, or raised when asked', async () => {
        const library = await load('a.dat', {
            'a.dat': '1 16 0 0 0 1 0 0 0 1 0 0 0 1 stud.dat',
            'stud.dat': TRIANGLE,
            'stud-logo.dat': `${TRIANGLE}\n2 24 0 0 0 1 0 0`,
            'stud-logo4.dat': '4 16 0 0 0 1 0 0 1 0 1 0 0 1',
        });
        expect(studLogoFiles(library, false)).toEqual(['stud-logo.dat']);
        expect(studLogoFiles(library, true)).toEqual(['stud-logo4.dat']);
        const shape = (options: BuildOptions) => {
            const { faces, edges } = buildModel(library, 'a.dat', options)[0].geometry;
            return [faces.reduce((sum, { positions }) => sum + positions.length / 9, 0), edges.length];
        };
        expect(shape({ studLogos: true })).toEqual([1, 0]); // Not loaded yet: the plain stud
        await Promise.all(['stud-logo.dat', 'stud-logo4.dat'].map((name) => library.load(name)));
        expect(shape({})).toEqual([1, 0]);
        expect(shape({ studLogos: true })).toEqual([1, 1]);
        expect(shape({ studLogos: true, raisedLogos: true })).toEqual([2, 0]);
    });

    it('measures the model', async () => {
        const batches = await build('a.ldr', {
            'a.ldr': '1 4 10 0 0 1 0 0 0 1 0 0 0 1 b.dat', 'b.dat': TRIANGLE,
        });
        expect(modelBounds(batches)).toEqual({ min: [10, 0, 0], max: [11, 0, 1] });
    });
});
