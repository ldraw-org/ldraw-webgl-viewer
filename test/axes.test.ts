import { expect, it } from 'vitest';
import { axisWidth } from '../src/render/axes';

it('makes the origin thicker when zooming in, within limits', () => {
    expect(axisWidth(0.1)).toBe(1.5);
    expect(axisWidth(4)).toBe(4);
    expect(axisWidth(2)).toBeLessThan(axisWidth(4));
    expect(axisWidth(100)).toBe(6);
});
