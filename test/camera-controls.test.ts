import { OrthographicCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraControls } from '../src/camera-controls';

/** Pinch out around a spot of the screen with the page scrolled, and see where what was there ends up. */
function pinch(scroll: number) {
    const camera = new OrthographicCamera(-100, 100, 100, -100, 0.1, 1000);
    camera.position.set(0, 0, 100);
    const controls = new CameraControls(camera, null);
    controls.domElement = { clientWidth: 200, clientHeight: 200, getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) } as unknown as HTMLElement;
    const finger = (pointerId: number, clientX: number, clientY: number) => ({ pointerId, clientX, clientY, pageX: clientX, pageY: clientY + scroll });
    const internals = controls as unknown as Record<string, (event: unknown) => void>;
    const spot = new Vector3(0.5, -0.5, 0).unproject(camera); // 150, 150 on the screen
    for (const event of [finger(1, 140, 150), finger(2, 160, 150)]) {
        internals._addPointer(event);
        internals._trackPointer(event);
    }
    internals._handleTouchStartDollyPan(finger(2, 160, 150));
    for (const event of [finger(1, 130, 150), finger(2, 170, 150)]) {
        internals._trackPointer(event);
        internals._handleTouchMoveDollyPan(event);
        controls.update();
    }
    camera.updateMatrixWorld();
    const { x, y } = spot.project(camera);
    return { zoom: camera.zoom, x, y };
}

/** Drag with the mouse, with something to turn around. Where it was and is on the screen, and how far away the model is. */
function turn(pivot: Vector3 | null) {
    const camera = new OrthographicCamera(-100, 100, 100, -100, 0, 1000);
    camera.position.set(100, 200, 300);
    camera.lookAt(0, 0, 0);
    const controls = new CameraControls(camera, null);
    controls.domElement = { clientWidth: 200, clientHeight: 200 } as unknown as HTMLElement;
    controls.pivotAt = () => pivot;
    const seen = (point: Vector3) => {
        camera.updateMatrixWorld();
        return point.clone().project(camera);
    };
    const spot = pivot ?? new Vector3(), before = seen(spot), distance = seen(new Vector3()).z, heard: Vector3[] = [];
    controls.addEventListener('change', () => heard.push(seen(spot)));
    const internals = controls as unknown as Record<string, (event: unknown) => void>;
    controls.state = 0; // Turning
    internals._handleMouseDownRotate({ clientX: 0, clientY: 0 });
    for (let i = 1; i <= 10; i++) {
        internals._handleMouseMoveRotate({ clientX: 7 * i, clientY: -4 * i });
    }
    return { before, heard, moved: seen(new Vector3()).z - distance, target: controls.target };
}

describe('camera controls', () => {
    it.each([0, 300])('zoom towards the middle between two fingers, with the page scrolled by %i pixels', (scroll) => {
        const { zoom, x, y } = pinch(scroll);
        expect(zoom).toBeCloseTo(2);
        expect(x).toBeCloseTo(0.5);
        expect(y).toBeCloseTo(-0.5);
    });

    it('keep the grabbed point where it is on the screen while turning, and the model as far away', () => {
        const { before, heard, moved, target } = turn(new Vector3(30, 40, -20));
        expect(heard).toHaveLength(10);
        for (const { x, y } of heard) {
            expect(x).toBeCloseTo(before.x);
            expect(y).toBeCloseTo(before.y);
        }
        expect(moved).toBeCloseTo(0);
        expect(target.length()).toBeGreaterThan(1);
    });

    it('turn around the middle of the canvas without a point to turn around', () => {
        const { heard, target } = turn(null);
        expect(heard).toHaveLength(10);
        expect(target.length()).toBeCloseTo(0);
    });
});
