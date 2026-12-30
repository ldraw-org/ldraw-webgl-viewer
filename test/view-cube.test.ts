import { expect, it } from 'vitest';
import { anglesOf, between, directionOf } from '../src/view-cube';
import type { CameraView } from '../src/viewer';

const camera = (direction: [number, number, number], zoom = 1): CameraView => ({ direction, target: [0, 0, 0], zoom });

it('goes from a direction to angles and back', () => {
    for (const direction of [[0, 0, 1], [-1, 0, 0], [0.6, 0, -0.8], [0.48, 0.6, 0.64]] as [number, number, number][]) {
        directionOf(anglesOf(direction)).forEach((v, i) => expect(v).toBeCloseTo(direction[i], 6));
    }
});

it('stops just before straight up and down, where the camera would lose which way is up', () => {
    const [x, y, z] = directionOf(anglesOf([0, 1, 0]));
    expect(y).toBeCloseTo(1, 5);
    expect(Math.hypot(x, z)).toBeGreaterThan(0);
});

it('turns the short way round, and ends exactly at the goal', () => {
    const from = camera(directionOf({ yaw: 3, pitch: 0 }), 1), to = camera(directionOf({ yaw: -3, pitch: 0 }), 4);
    const half = between(from, to, 0.5);
    expect(half.direction[2]).toBeCloseTo(-1, 6); // Past the back, not the front
    expect(half.zoom).toBeCloseTo(2, 6);
    expect(between(from, to, 1)).toBe(to);
});
