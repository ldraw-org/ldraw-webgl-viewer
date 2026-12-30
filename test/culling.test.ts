import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildModel } from '../src/ldraw/build';
import { lookupColor, parseColors } from '../src/ldraw/colors';
import { Library } from '../src/ldraw/library';
import { payloadSource } from '../src/payload';
import { Materials, type Shading } from '../src/render/materials';
import { createModelObject, GeometryCache } from '../src/render/scene';

const dataUrl = (text: string) => 'data:text/plain;base64,' + Buffer.from(text).toString('base64');
const PRINTED = '0 BFC CERTIFY CCW\n3 16 0 0 0 0 0 1 1 0 0\n3 0 0 1 0 0 1 1 1 1 0';
const COLORS = parseColors('0 !COLOUR Clear CODE 47 VALUE #FCFCFC EDGE #C3C3C3 ALPHA 128\n0 !COLOUR Red CODE 4 VALUE #B40000 EDGE #333333');

/** The sides drawn of a part and the print on it. */
async function sides(color: number, bfc = false, shading: Shading = 'standard') {
    const library = new Library(await payloadSource({ 'a.dat': dataUrl(PRINTED), 'ldconfig.ldr': dataUrl('') }, 'a.dat'));
    await library.load('a.dat');
    const batches = buildModel(library, 'a.dat', { color, isTransparent: (code) => lookupColor(COLORS, code).alpha < 255 });
    const model = createModelObject(batches, new Materials(COLORS, () => {}), new GeometryCache(), {
        bfc, shading, coloredLines: false, clearer: false, textureUrl: () => null,
    });
    const found: THREE.Side[] = [];
    model.traverse((object) => object instanceof THREE.Mesh && found.push((object.material as THREE.Material).side));
    return found;
}

describe('culling', () => {
    it('hides the back of opaque parts', async () => expect(await sides(4)).toEqual([THREE.FrontSide, THREE.FrontSide]));
    it('shows both sides of transparent parts and the print on them', async () =>
        expect(await sides(47)).toEqual([THREE.DoubleSide, THREE.DoubleSide]));
    it('shows both sides of only the print in photo mode', async () =>
        expect(await sides(47, false, 'photo')).toEqual([THREE.FrontSide, THREE.DoubleSide]));
    it('does not change the BFC view', async () => expect(await sides(47, true)).toEqual(await sides(4, true)));
});
