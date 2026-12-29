import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { PASSES, passLights } from '../src/render/refine';

const light = { sky: 0.2, ground: 0.3, above: 0.9 };
const sun = new Vector3(-0.35, 1.3, 0.45);
const lights = passLights(sun, light);
const average = (normal: Vector3) =>
    lights.reduce((sum, { direction, strength }) => sum + strength * Math.max(0, normal.dot(direction)), 0) / PASSES;

describe('passLights', () => {
    it('has one light per pass', () => {
        expect(lights).toHaveLength(PASSES);
        expect(new Set(lights).size).toBe(PASSES);
        lights.forEach(({ direction }) => expect(direction.length()).toBeCloseTo(1));
    });

    it('is as bright as the light it replaces, on any side', () => {
        const middle = sun.clone().normalize();
        for (const normal of [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [1, 1, 1], [-1, -1, 1]]) {
            const n = new Vector3(...normal).normalize();
            const hemisphere = light.ground + (light.sky - light.ground) * (n.y + 1) / 2;
            const expected = hemisphere + light.above * Math.max(0, n.dot(middle));
            expect(Math.abs(average(n) - expected)).toBeLessThan(0.03);
        }
    });
});
