import { describe, expect, it } from 'vitest';
import type { Geometry } from '../src/ldraw/build';
import { smoothNormals } from '../src/ldraw/smooth';

const COLOR = { code: 16, edge: false };
const faces = (positions: number[], code = 16) => ({
    fine: false, color: { code, edge: false }, certified: true, seeThrough: false, texmap: null, positions, texturePositions: [],
});
const line = (...positions: number[]) => [{ color: COLOR, fine: false, positions, controls: [] }];

/** Two triangles sharing the edge from (0,0,0) to (0,0,10), the second bent down by `degrees`. */
function bend(degrees: number, reversed = false): [number[], number[]] {
    const angle = degrees * Math.PI / 180;
    const x = 10 * Math.cos(angle), y = -10 * Math.sin(angle);
    return [
        [0, 0, 0, -10, 0, 0, 0, 0, 10],
        reversed ? [0, 0, 0, x, y, 0, 0, 0, 10] : [0, 0, 0, 0, 0, 10, x, y, 0],
    ];
}
const EDGE = [0, 0, 0, 0, 0, 10];

/** Angle between the two normals at the shared corner (0,0,0), in degrees. */
function step(geometry: Geometry): number {
    const all = smoothNormals(geometry).flatMap(({ normals }) => [...normals]);
    const cosine = all[0] * all[9] + all[1] * all[10] + all[2] * all[11];
    return Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
}
const geometry = (parts: number[][], edges: Geometry['edges'] = [], conditionals: Geometry['edges'] = []): Geometry =>
    ({ faces: parts.map((part, i) => faces(part, i)), edges, conditionals });

describe('smoothNormals', () => {
    it('smooths an unmarked bend, also across colours', () => {
        expect(step(geometry(bend(20)))).toBeCloseTo(0, 1);
    });

    it('keeps an unmarked corner sharper than 60 degrees', () => {
        expect(step(geometry(bend(55)))).toBeCloseTo(0, 1);
        expect(step(geometry(bend(65)))).toBeCloseTo(65, 1);
    });

    it('smooths a sharp bend marked with a conditional line', () => {
        expect(step(geometry(bend(80), [], line(...EDGE)))).toBeCloseTo(0, 1);
    });

    it('keeps even a shallow bend marked with a hard line', () => {
        expect(step(geometry(bend(20), line(...EDGE)))).toBeCloseTo(20, 1);
        expect(step(geometry(bend(20), line(...EDGE), line(...EDGE)))).toBeCloseTo(20, 1);
    });

    it.each([['longer', [0, 0, -5, 0, 0, 20]], ['shorter', [0, 0, 0, 0, 0, 4]]])(
        'recognises a hard line that is %s than the edge', (_, points) => {
            expect(step(geometry(bend(20), line(...points)))).toBeCloseTo(20, 1);
        });

    it('joins corners that differ by rounding', () => {
        const [a, b] = bend(20);
        expect(step(geometry([a, b.map((value) => value + 0.002)]))).toBeLessThan(0.5);
    });

    it('handles neighbours wound opposite ways', () => {
        expect(step(geometry(bend(20, true)))).toBeCloseTo(180, 1); // Same line, each on its own front
    });

    it('leaves flat faces exactly flat', () => {
        const [{ normals }] = smoothNormals(geometry([[...bend(0)[0], ...bend(0)[1]]]));
        for (let i = 0; i < normals.length; i += 3) {
            expect(Math.abs(normals[i + 1])).toBeCloseTo(1, 6);
        }
    });

    it('survives triangles without area', () => {
        const [{ normals }] = smoothNormals(geometry([[0, 0, 0, 0, 0, 0, 1, 0, 0]]));
        expect([...normals].every(Number.isFinite)).toBe(true);
    });
});
