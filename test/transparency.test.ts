import { FrontSide } from 'three';
import { describe, expect, it } from 'vitest';
import { parseColors } from '../src/ldraw/colors';
import { Materials, type Shading } from '../src/render/materials';
import { isClear } from '../src/render/transparency';

const materials = new Materials(parseColors([
    '0 !COLOUR Red CODE 4 VALUE #B40000 EDGE #333333',
    '0 !COLOUR Trans_Clear CODE 47 VALUE #FCFCFC EDGE #C3C3C3 ALPHA 128',
    '0 !COLOUR Milky_White CODE 79 VALUE #EEEEEE EDGE #B4B4B4 ALPHA 240',
].join('\n')), () => {});
const clear = (code: number, shading: Shading, clearer: boolean) =>
    isClear(materials.surface({ code, edge: false }, shading, FrontSide, null, clearer));

describe('clearer transparency', () => {
    it('is for see-through colours in photo mode', () => {
        expect(clear(47, 'photo', true)).toBe(true);
        expect(clear(47, 'photo', false)).toBe(false);
        expect(clear(47, 'standard', true)).toBe(false);
    });

    it('leaves opaque and milky colours alone', () => {
        expect(clear(4, 'photo', true)).toBe(false);
        expect(clear(79, 'photo', true)).toBe(false);
    });
});
