import { describe, expect, it } from 'vitest';
import { normalized, ringPoint, ringSide } from '../src/light-dial';

describe('light dial', () => {
    it('puts the light in front of the model at the bottom of the ring, and to the right on the right', () => {
        expect(ringPoint(0)[1]).toBeGreaterThan(0);
        expect(ringPoint(90)[0]).toBeGreaterThan(0);
        expect(ringPoint(-90)[0]).toBeLessThan(0);
    });

    it('finds the angle back from a point on the ring, or on the way out from there', () => {
        for (const side of [-170, -90, -38, 0, 45, 120, 180]) {
            const [x, y] = ringPoint(side);
            expect(ringSide(x, y)).toBeCloseTo(side);
            expect(ringSide(1.4 * x, 1.4 * y)).toBeCloseTo(side);
        }
    });

    it('keeps angles within half a turn', () => {
        expect([0, 180, 190, -180, -190, 725].map(normalized)).toEqual([0, 180, -170, 180, 170, 5]);
    });
});
