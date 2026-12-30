import { Matrix4, Vector3, type Quaternion } from 'three';
import type { CameraView } from './viewer';

type Triple = [number, number, number];

/** What the cube does with the camera of the viewer. */
export interface CameraAccess {
    get(): CameraView;
    set(camera: CameraView): void;
    /** Where the camera starts, without going there. */
    home(): CameraView;
    /** How the model is turned, so that the cube names its own sides. */
    turned(): Quaternion;
}

/** Named as in LDraw, where the front is -Z and the top -Y. The camera has Y up and the front at +Z. */
const SIDES: { name: string; axis: string; from: Triple; turn: string }[] = [
    { name: 'Front', axis: '\u2212Z', from: [0, 0, 1], turn: '' },
    { name: 'Back', axis: '+Z', from: [0, 0, -1], turn: 'rotateY(180deg)' },
    { name: 'Right', axis: '+X', from: [1, 0, 0], turn: 'rotateY(90deg)' },
    { name: 'Left', axis: '\u2212X', from: [-1, 0, 0], turn: 'rotateY(-90deg)' },
    { name: 'Top', axis: '\u2212Y', from: [0, 1, 0], turn: 'rotateX(90deg)' },
    { name: 'Bottom', axis: '+Y', from: [0, -1, 0], turn: 'rotateX(-90deg)' },
];
const STEEPEST = Math.PI / 2 - 0.001; // Straight down, the camera would not know which way is up
/** In milliseconds, CSS pixels, and radians per CSS pixel. */
const TURN_TIME = 200, DRAG_START = 4, DRAG_SPEED = 0.02;

// In a shadow root, so that the styles of the page do not reach it. The box itself they do reach, unless it says !important
const STYLE = `
:host { all: initial !important; position: absolute !important; top: 4px !important; right: 8px !important; width: 88px !important; height: 84px !important; color-scheme: light !important; user-select: none !important; -webkit-user-select: none !important; }
:host([hidden]) { display: none !important; }
button { box-sizing: border-box; margin: 0; padding: 0; font: 600 10px/1 system-ui, sans-serif; color: #374151; cursor: pointer; }
button:hover { background: #dbeafe; color: #1e3a8a; }
button:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
.space { position: absolute; left: 14px; top: 10px; width: 74px; height: 74px; display: grid; place-items: center; cursor: grab; touch-action: none; }
.space:active { cursor: grabbing; }
.cube { position: relative; width: 42px; height: 42px; transform-style: preserve-3d; }
.cube button { position: absolute; inset: 0; border: 1px solid #9ca3af; background: #f9fafb; backface-visibility: hidden; -webkit-backface-visibility: hidden; }
.cube button:hover { background: #dbeafe; }
/* As grey as the edges of the cube, and at least 8 pixels from it however it is turned */
.home { position: absolute; left: 0; top: 0; width: 24px; height: 24px; display: grid; place-items: center; border: 0; border-radius: 6px; background: none; color: #9ca3af; }
svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linejoin: round; }`;
const HOUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8 8 2.5 14.5 8M3.5 6.5v7h3.3v-4h2.4v4h3.3v-7"/></svg>';

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The same turn in CSS, where y points down. */
export function cssTurn(turn: Quaternion): string {
    const down = new Matrix4().makeScale(1, -1, 1);
    const { elements } = new Matrix4().makeRotationFromQuaternion(turn).premultiply(down).multiply(down);
    return `matrix3d(${elements.map((v) => +v.toFixed(6)).join()})`;
}

export interface Angles { yaw: number; pitch: number }

export function anglesOf([x, y, z]: Triple): Angles {
    return { yaw: Math.atan2(x, z), pitch: clamp(Math.asin(clamp(y, 1)), STEEPEST) };
}

export function directionOf({ yaw, pitch }: Angles): Triple {
    return [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
}

/** Part of the way from one camera to another, turning the short way round. */
export function between(start: CameraView, goal: CameraView, part: number): CameraView {
    if (part >= 1) {
        return goal;
    }
    const from = anglesOf(start.direction), to = anglesOf(goal.direction);
    const across = Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw));
    return {
        direction: directionOf({ yaw: from.yaw + across * part, pitch: from.pitch + (to.pitch - from.pitch) * part }),
        target: start.target.map((v, i) => v + (goal.target[i] - v) * part) as Triple,
        zoom: start.zoom * (goal.zoom / start.zoom) ** part,
    };
}

/** A cube that turns with the model: click a side to look from there, or drag it. The house goes back to the start. */
export class ViewCube {
    private readonly host = document.createElement('div');
    private readonly cube = document.createElement('div');
    private readonly sides: { from: Triple; button: HTMLButtonElement }[];
    private readonly listening = new AbortController();
    private frame = 0;
    private last: [number, number] | null = null;
    private moved = 0;

    constructor(container: HTMLElement, private readonly camera: CameraAccess) {
        const root = this.host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = STYLE;
        const space = document.createElement('div');
        space.className = 'space';
        this.cube.className = 'cube';
        this.sides = SIDES.map(({ name, axis, from, turn }) => {
            const button = this.button(name, `Look from the ${name.toLowerCase()} (${axis})`);
            button.style.transform = `${turn} translateZ(21px)`;
            button.addEventListener('click', (event) => {
                if (this.moved < DRAG_START || event.detail === 0) { // Not the end of a drag; 0 is the keyboard
                    this.lookFrom(this.turned(from));
                }
            });
            return { from, button };
        });
        this.cube.append(...this.sides.map(({ button }) => button));
        space.append(this.cube);
        const home = this.button('', 'Reset camera: turn and zoom back to the start');
        home.className = 'home';
        home.innerHTML = HOUSE;
        home.setAttribute('aria-label', 'Reset camera');
        home.addEventListener('click', () => this.turn(this.camera.home()));
        root.append(style, space, home);

        this.host.className = 'ldraw-view-cube';
        this.host.setAttribute('role', 'group');
        this.host.setAttribute('aria-label', 'Camera');
        this.host.hidden = true;
        if (getComputedStyle(container).position === 'static') {
            container.style.position = 'relative'; // The cube is placed in its corner
        }
        container.append(this.host);
        this.watchPointer(space);
    }

    set visible(visible: boolean) {
        this.host.hidden = !visible;
        if (!visible) {
            this.stop();
        }
    }

    /** Turn the cube as the camera sees the model. */
    draw(): void {
        const { direction } = this.camera.get(), { yaw, pitch } = anglesOf(direction);
        this.cube.style.transform = `rotateX(${-pitch}rad) rotateY(${-yaw}rad) ${cssTurn(this.camera.turned())}`;
        for (const { from, button } of this.sides) {
            button.tabIndex = dot(this.turned(from), direction) > 0.01 ? 0 : -1; // Only the sides that show
        }
    }

    /** Where a side is, with the model turned. */
    private turned(side: Triple): Triple {
        return new Vector3(...side).applyQuaternion(this.camera.turned()).toArray();
    }

    /** Leave the camera where it is now. */
    stop(): void {
        cancelAnimationFrame(this.frame);
    }

    dispose(): void {
        this.stop();
        this.listening.abort();
        this.host.remove();
    }

    private button(text: string, title: string): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.title = title;
        return button;
    }

    /** With the model in the middle. From there already, look from the opposite side. */
    private lookFrom(side: Triple): void {
        const { direction, zoom } = this.camera.get();
        const from = dot(side, direction) > 0.999 ? side.map((v) => -v) as Triple : side;
        this.turn({ direction: directionOf(anglesOf(from)), target: [0, 0, 0], zoom });
    }

    private turn(goal: CameraView): void {
        this.stop();
        const start = this.camera.get(), began = performance.now();
        const time = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : TURN_TIME;
        const step = () => {
            const part = time ? Math.min(1, (performance.now() - began) / time) : 1;
            this.camera.set(between(start, goal, part * part * (3 - 2 * part)));
            if (part < 1) {
                this.frame = requestAnimationFrame(step);
            }
        };
        step();
    }

    private watchPointer(space: HTMLElement): void {
        const { signal } = this.listening;
        space.addEventListener('pointerdown', ({ button, clientX, clientY }) => {
            if (button === 0) {
                this.last = [clientX, clientY];
                this.moved = 0;
            }
        });
        // On the window: a drag goes on outside the cube
        window.addEventListener('pointermove', ({ buttons, clientX, clientY }) => {
            if (!this.last || !buttons) {
                this.last = null;
                return;
            }
            const x = clientX - this.last[0], y = clientY - this.last[1];
            if (this.moved < DRAG_START && (this.moved = Math.hypot(x, y)) < DRAG_START) {
                return;
            }
            this.last = [clientX, clientY];
            this.stop();
            const camera = this.camera.get(), { yaw, pitch } = anglesOf(camera.direction);
            this.camera.set({ ...camera, direction: directionOf({ yaw: yaw - x * DRAG_SPEED, pitch: clamp(pitch + y * DRAG_SPEED, STEEPEST) }) });
        }, { signal });
        for (const type of ['pointerup', 'pointercancel']) {
            window.addEventListener(type, () => { this.last = null; }, { signal });
        }
    }
}
