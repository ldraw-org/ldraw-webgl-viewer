import { describe, expect, it } from 'vitest';
import { roundingRadius } from '../src/render/rounding';

describe('roundingRadius', () => {
    it('is half an LDraw unit close up', () => {
        expect(roundingRadius(20)).toEqual({ pixels: 10, units: 0.5 });
    });

    it('stays wide enough to see on a small picture', () => {
        const { pixels, units } = roundingRadius(0.5);
        expect(pixels).toBe(1.25);
        expect(units).toBe(2.5);
    });
});
