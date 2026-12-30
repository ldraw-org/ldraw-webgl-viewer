import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { parseLDraw } from '../src/ldraw/parse';
import { cssTurn } from '../src/view-cube';
import { turnOf } from '../src/viewer';

const preview = (line: string) => parseLDraw(`0 A part\n0 !PREVIEW ${line}\n3 16 0 0 0 1 0 0 0 0 1`, 'x.dat').files[0].preview;
/** Where a direction in the part ends up, in LDraw coordinates. */
const turned = (line: string, [x, y, z]: number[]) => {
    const to = new Vector3(x, -y, -z).applyQuaternion(turnOf(preview(line)));
    return [to.x, -to.y, -to.z].map((v) => Math.round(v) + 0);
};

it('reads the colour and matrix, and skips a broken line', () => {
    expect(preview('4 1 2 3 1 0 0 0 1 0 0 0 1')).toEqual({ color: 4, matrix: [1, 2, 3, 1, 0, 0, 0, 1, 0, 0, 0, 1] });
    expect(preview('16 0 0 0 1 0 0 0 1 0 0 0')).toBeUndefined();
    expect(preview('16 0 0 0 1 0 0 0 1 0 0 0 x')).toBeUndefined();
});

it('turns a part as a line of type 1 does', () => {
    expect(turned('16 0 0 0 1 0 0 0 -1 0 0 0 -1', [1, 2, 3])).toEqual([1, -2, -3]);
    expect(turned('16 0 0 0 -1 0 0 0 1 0 0 0 -1', [1, 2, 3])).toEqual([-1, 2, -3]);
    expect(turned('16 0 0 0 0 0 1 0 1 0 -1 0 0', [1, 2, 3])).toEqual([3, 2, -1]);
    expect(turned('16 0 0 0 1 0 0 0 0 -1 0 1 0', [1, 2, 3])).toEqual([1, -3, 2]);
});

it('leaves the part as it is without the line, or when it would mirror or stretch it', () => {
    expect(turnOf(undefined).toArray()).toEqual([0, 0, 0, 1]);
    expect(turned('16 0 0 0 -1 0 0 0 1 0 0 0 1', [1, 2, 3])).toEqual([1, 2, 3]);
    expect(turned('16 0 0 0 2 0 0 0 2 0 0 0 2', [1, 2, 3])).toEqual([1, 2, 3]);
});

it('turns the cube along, with y down in CSS', () => {
    // A quarter turn around x in three.js, from y to z: in CSS from -y to z
    const { x, y, z, w } = turnOf(preview('16 0 0 0 1 0 0 0 0 -1 0 1 0'));
    const css = cssTurn(turnOf(preview('16 0 0 0 1 0 0 0 0 -1 0 1 0'))).match(/-?[\d.]+(?=[,)])/g)!.map(Number);
    const up = new Vector3(0, 1, 0).applyQuaternion({ x, y, z, w } as never);
    expect([-css[4], css[5], -css[6]].map((v) => v + 0)).toEqual([up.x, up.y, up.z].map((v) => Math.round(v) + 0));
});
