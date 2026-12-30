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

describe('camera controls', () => {
    it.each([0, 300])('zoom towards the middle between two fingers, with the page scrolled by %i pixels', (scroll) => {
        const { zoom, x, y } = pinch(scroll);
        expect(zoom).toBeCloseTo(2);
        expect(x).toBeCloseTo(0.5);
        expect(y).toBeCloseTo(-0.5);
    });
});
