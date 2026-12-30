import { describe, expect, it } from 'vitest';
import { linesAt, normalized } from '../src/light-dial';

const start = (angle: number) => linesAt(angle).find(({ kind }) => kind === 'start');

describe('light strip', () => {
    it('has the start in the middle, and moves it to the right as the light turns', () => {
        expect(start(0)!.x).toBeCloseTo(0);
        expect(start(10)!.x).toBeGreaterThan(0);
        expect(start(-10)!.x).toBeLessThan(0);
        expect(start(180)).toBeUndefined(); // Round the back
    });

    it('has no ends: it looks the same after a whole turn, and is full everywhere', () => {
        for (const angle of [0, 47, 179, 181, 300]) {
            const lines = linesAt(angle), again = linesAt(angle - 360);
            expect(again.map(({ kind }) => kind)).toEqual(lines.map(({ kind }) => kind));
            again.forEach(({ x }, i) => expect(x).toBeCloseTo(lines[i].x));
            expect(lines.length).toBeGreaterThanOrEqual(32);
        }
    });

    it('keeps angles within half a turn', () => {
        expect([0, 180, 190, -180, -190, 725].map(normalized)).toEqual([0, 180, -170, 180, 170, 5]);
    });
});
