import { describe, expect, it } from 'vitest';
import { parseColors, lookupColor } from '../src/ldraw/colors';
import { parseLDraw } from '../src/ldraw/parse';

describe('parseLDraw', () => {
    it('splits an MPD into files and embedded data', () => {
        const { files, data } = parseLDraw([
            '0 FILE Main Model.ldr', '0 A model', '1 4 1 2 3 1 0 0 0 1 0 0 0 1 s\\My Part.dat',
            '0 FILE s\\My Part.dat', '3 16 0 0 0 1 0 0 0 0 1',
            '0 !DATA Pic.png', '0 !: QUJD', '0 !: REVG',
        ].join('\r\n'), 'x.ldr');
        expect(files.map((file) => file.name)).toEqual(['Main Model.ldr', 's\\My Part.dat']);
        expect(files[0].description).toBe('A model');
        expect(files[0].commands[0]).toMatchObject({ type: 1, color: 4, file: 's\\My Part.dat' });
        expect(data.get('pic.png')).toBe('data:image/png;base64,QUJDREVG');
    });

    it('reads the draft form of embedded data', () => {
        const { data } = parseLDraw('0 FILE a.ldr\n0 FILE Pic.png\n0 !DATA START\n0 !:QUJD\n0 !DATA END', 'x.ldr');
        expect([...data]).toEqual([['pic.png', 'data:image/png;base64,QUJD']]);
    });

    it('tracks BFC state', () => {
        const { files: [file] } = parseLDraw([
            '0 BFC CERTIFY CW', '3 16 0 0 0 1 0 0 0 0 1',
            '0 BFC CCW', '0 BFC NOCLIP', '3 16 0 0 0 1 0 0 0 0 1',
            '0 BFC INVERTNEXT', '1 16 0 0 0 1 0 0 0 1 0 0 0 1 a.dat', '1 16 0 0 0 1 0 0 0 1 0 0 0 1 a.dat',
        ].join('\n'), 'x.dat');
        expect(file.certified).toBe(true);
        expect(file.commands).toMatchObject([
            { ccw: false, clip: true }, { ccw: true, clip: false }, { invert: true }, { invert: false },
        ]);
    });

    it('separates texture and fallback geometry', () => {
        const triangle = '3 16 0 0 0 1 0 0 0 0 1';
        const { files: [file] } = parseLDraw([
            '0 !TEXMAP START PLANAR 0 0 0 1 0 0 0 0 1 a.png', `0 !: ${triangle}`, triangle,
            '0 !TEXMAP FALLBACK', triangle, '0 !TEXMAP END', triangle, `0 !: ${triangle}`,
        ].join('\n'), 'x.dat');
        expect(file.commands.map((command) => [command.only, command.texmap?.file])).toEqual([
            ['texture', 'a.png'], [undefined, 'a.png'], ['fallback', undefined], [undefined, undefined],
        ]);
    });

    it('returns to the outer texture after a nested one', () => {
        const triangle = '3 16 0 0 0 1 0 0 0 0 1', planar = 'PLANAR 0 0 0 1 0 0 0 0 1';
        const { files: [file] } = parseLDraw([
            `0 !TEXMAP START ${planar} a.png`, `0 !TEXMAP START ${planar} b.png`, triangle, '0 !TEXMAP END', triangle,
            '0 !TEXMAP FALLBACK', `0 !TEXMAP START ${planar} c.png`, triangle, '0 !TEXMAP END', triangle,
            '0 !TEXMAP END', triangle, '0 !TEXMAP END', triangle,
        ].join('\n'), 'x.dat');
        expect(file.commands.map((command) => command.texmap?.file ?? command.only)).toEqual([
            'b.png', 'a.png', 'fallback', 'fallback', undefined, undefined,
        ]);
    });

    it('draws only the fallback of a texmap it cannot read', () => {
        const triangle = '3 16 0 0 0 1 0 0 0 0 1';
        const { files: [file] } = parseLDraw([
            '0 !TEXMAP START OTHER 1 2 3 a.png', `0 !: ${triangle}`, '0 !TEXMAP FALLBACK', triangle, '0 !TEXMAP END',
        ].join('\n'), 'x.dat');
        expect(file.commands).toHaveLength(1);
        expect(file.commands[0].only).toBeUndefined();
    });

    it('ignores TEXMAP NEXT before a meta line', () => {
        const { files: [file] } = parseLDraw([
            '0 !TEXMAP NEXT PLANAR 0 0 0 1 0 0 0 0 1 a.png', '0 // comment', '3 16 0 0 0 1 0 0 0 0 1',
        ].join('\n'), 'x.dat');
        expect(file.commands[0].texmap).toBeUndefined();
    });

    it('applies TEXMAP NEXT to a single line', () => {
        const { files: [file] } = parseLDraw([
            '0 !TEXMAP NEXT PLANAR 0 0 0 1 0 0 0 0 1 a.png', '3 16 0 0 0 1 0 0 0 0 1', '3 16 0 0 0 1 0 0 0 0 1',
        ].join('\n'), 'x.dat');
        expect(file.commands.map((command) => Boolean(command.texmap))).toEqual([true, false]);
    });
});

describe('colours', () => {
    const colors = parseColors([
        '0 // LDraw Transparent Colours',
        '0 !COLOUR Trans_Red   CODE 36 VALUE #C91A09 EDGE #880000 ALPHA 128',
        '0 // LDraw Chrome Plated Colours',
        '0 !COLOUR Chrome_Gold CODE 334 VALUE #DFC176 EDGE #C2982E CHROME',
        '0 !COLOUR Glitter CODE 114 VALUE #DF6695 EDGE #9A2A66 ALPHA 128 MATERIAL GLITTER VALUE #923978 FRACTION 0.17',
    ].join('\r\n'));

    it('reads LDConfig', () => {
        expect(colors.get(36)).toMatchObject({ name: 'Trans_Red', value: 0xC91A09, edge: 0x880000, alpha: 128, finish: null, group: 'Transparent' });
        expect(colors.get(334)).toMatchObject({ alpha: 255, finish: 'CHROME', group: 'Chrome Plated' });
        expect(colors.get(114)).toMatchObject({ value: 0xDF6695, alpha: 128 });
        expect(colors.get(114)!.finish).toMatch(/^MATERIAL GLITTER/);
    });

    it('supports direct colours', () => {
        expect(lookupColor(colors, 0x2FF8800)).toMatchObject({ value: 0xFF8800, alpha: 255 });
    });
});
