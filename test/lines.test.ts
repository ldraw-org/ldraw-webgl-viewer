import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { parseColors } from '../src/ldraw/colors';
import { fineLineStrength, lineStrength, Materials } from '../src/render/materials';

const materials = new Materials(parseColors([
    '0 !COLOUR Black CODE 0 VALUE #1B2A34 EDGE #808080',
    '0 !COLOUR Red CODE 4 VALUE #B40000 EDGE #333333',
    '0 !COLOUR Dark_Blue CODE 272 VALUE #19325A EDGE #333333',
].join('\n')), () => {});
const color = (code: number, edge: boolean, colored: boolean) =>
    ((materials.line({ code, edge }, { conditional: false, colored, fine: false }) as THREE.ShaderMaterial).uniforms.color.value as THREE.Color).getHex();

describe('edge lines', () => {
    it('are black', () => {
        expect(color(4, true, false)).toBe(0x000000);
        expect(color(272, true, false)).toBe(0x000000);
    });
    it('stay visible on black parts', () => expect(color(0, true, false)).toBe(0x808080));
    it('can have their LDraw colours', () => expect(color(4, true, true)).toBe(0x333333));
    it('keep a colour that the part itself gives them', () => expect(color(4, false, false)).toBe(0xB40000));
    it('get thinner when the model is small on screen, but never disappear', () => {
        expect(lineStrength(10, 1)).toBe(1);
        expect(lineStrength(0.6, 2)).toBe(1);
        expect(lineStrength(0.01, 2)).toBe(0.1);
    });
    it('get thinner faster than the model gets smaller', () =>
        expect(lineStrength(0.3, 2)).toBeLessThan(lineStrength(0.6, 2) / 2));
    it('of stud logos stay weaker until the logo can be read', () => {
        expect(fineLineStrength(0.5, 2)).toBeLessThan(0.1);
        expect(fineLineStrength(1, 2)).toBeLessThan(lineStrength(1, 2) / 4);
        expect(fineLineStrength(4, 2)).toBe(1);
    });
    it('are equally wide on screens with small and large pixels', () =>
        expect(lineStrength(0.4, 2) / 2).toBeCloseTo(lineStrength(0.4, 1)));
});
