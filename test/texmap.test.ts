import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../src/ldraw/matrix';
import { parseTexmap, projection } from '../src/ldraw/texmap';

/** What the shader does with a projection. u from the left of the image, v from the bottom. */
function uv(line: string, p: Vec3): [number, number] {
    const texmap = parseTexmap(line)!;
    const { origin, x, y, z } = projection(texmap);
    const [dx, dy, dz] = [x, y, z].map((axis) => axis.reduce((sum, value, i) => sum + value * (p[i] - origin[i]), 0));
    switch (texmap.method) {
        case 'PLANAR': return [dx, 1 - dy];
        case 'CYLINDRICAL': return [0.5 + Math.atan2(dx, dz) / texmap.a, dy];
        case 'SPHERICAL': return [0.5 + Math.atan2(dx, dz) / texmap.a, 0.5 + Math.atan2(dy, Math.hypot(dx, dz)) / texmap.b];
    }
}

function expectUV(line: string, point: Vec3, [u, v]: [number, number]) {
    const actual = uv(line, point);
    expect(actual[0]).toBeCloseTo(u, 6);
    expect(actual[1]).toBeCloseTo(v, 6);
}

// LDraw's -y is up. The viewer stands at -z, so +x is to the right.
describe('projection', () => {
    it('PLANAR: point 1 is the top left, 2 the top right and 3 the bottom left', () => {
        const line = 'PLANAR -10 -5 0 10 -5 0 -10 5 0 a.png';
        expectUV(line, [-10, -5, 0], [0, 1]);
        expectUV(line, [10, -5, 0], [1, 1]);
        expectUV(line, [-10, 5, 0], [0, 0]);
        expectUV(line, [0, 0, 99], [0.5, 0.5]); // Projected straight through
    });

    it('CYLINDRICAL: upright towards point 2, unmirrored from outside', () => {
        const line = 'CYLINDRICAL 0 20 0 0 -20 0 0 20 -10 180 a.png';
        expectUV(line, [0, 20, -10], [0.5, 0]); // Point 3: centre bottom, as the spec says
        expectUV(line, [0, -20, -10], [0.5, 1]);
        expectUV(line, [10, 0, 0], [1, 0.5]);
        expectUV(line, [-10, 0, 0], [0, 0.5]);
    });

    it('CYLINDRICAL: accepts a point 3 above the base', () => {
        expectUV('CYLINDRICAL 0 20 0 0 -20 0 0 5 -10 180 a.png', [10, 20, 0], [1, 0]);
    });

    it('SPHERICAL: point 2 is the centre, point 3 to its right, and v follows the latitude', () => {
        const line = 'SPHERICAL 0 0 0 0 0 -10 10 0 -10 180 90 a.png';
        expectUV(line, [0, 0, -10], [0.5, 0.5]);
        expectUV(line, [10, 0, 0], [1, 0.5]);
        expectUV(line, [0, -10, -10], [0.5, 1]);
        expectUV(line, [Math.SQRT1_2 * 10, -10, -Math.SQRT1_2 * 10], [0.75, 1]);
    });
});

describe('parseTexmap', () => {
    it('reads quoted names, escapes and gloss maps', () => {
        const file = (name: string) => parseTexmap(`PLANAR 0 0 0 10 0 0 0 0 20 ${name}`)?.file;
        expect(file('a.png')).toBe('a.png');
        expect(file('"my file.png" GLOSSMAP "my gloss.png"')).toBe('my file.png');
        expect(file('a.png GLOSSMAP b.png')).toBe('a.png');
        expect(file(String.raw`"s\\a \"b\".png"`)).toBe('s\\a "b".png');
    });

    it('rejects incomplete lines', () => {
        expect(parseTexmap('PLANAR 0 0 0 a.png')).toBeNull();
    });
});
