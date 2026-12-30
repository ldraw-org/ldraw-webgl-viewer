import { anglesOf } from './view-cube';

/** What the dial does with the viewer. */
export interface LightAccess {
    /** ViewState.lightAngle, in degrees. */
    get(): number;
    set(angle: number): void;
    /** Towards the camera. */
    direction(): [number, number, number];
}

const TURN = 360;
/** Half the size of the ring, in CSS pixels. Flat, like a circle on the ground around the model. */
const WIDE = 50, FLAT = 15;
/** Degrees per press of an arrow key. */
const STEP = 5;

/** The same angle, over -180 up to 180. */
export const normalized = (angle: number) => {
    const turned = ((angle % TURN) + TURN) % TURN;
    return turned > TURN / 2 ? turned - TURN : turned;
};

/** Where the light is on the ring. `side` is how many degrees it is to the right of the camera. */
export const ringPoint = (side: number): [number, number] => {
    const angle = side * Math.PI / 180;
    return [WIDE * Math.sin(angle), FLAT * Math.cos(angle)]; // The near side of the ring is lower on the screen
};
/** The other way round, from any point around the middle of the ring. */
export const ringSide = (x: number, y: number): number => Math.atan2(x / WIDE, y / FLAT) * 180 / Math.PI;

// In a shadow root, like the cube
const STYLE = `
:host { all: initial !important; position: absolute !important; bottom: 6px !important; left: 50% !important; width: 128px !important; height: 58px !important; margin-left: -64px !important; color-scheme: light !important; user-select: none !important; -webkit-user-select: none !important; }
:host([hidden]) { display: none !important; }
.dial { width: 128px; height: 58px; cursor: grab; touch-action: none; outline: none; border-radius: 12px; }
.dial:active { cursor: grabbing; }
.dial:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
svg { display: block; overflow: visible; }
.ring { fill: rgb(255 255 255 / .85); stroke: #6b7280; stroke-width: 1.5; }
.ray { stroke: #6b7280; stroke-width: 1.5; stroke-dasharray: 2 3; }
.brick { fill: #6b7280; }
.sun { fill: #fbbf24; stroke: #b45309; stroke-width: 1.5; stroke-linecap: round; }
.dial:hover .sun { fill: #f59e0b; }`;
const RAYS = [0, 45, 90, 135, 180, 225, 270, 315].map((angle) => `<path d="M0-8.5V-11" transform="rotate(${angle})"/>`).join('');
const PICTURE = `<svg viewBox="-64 -29 128 58" width="128" height="58" aria-hidden="true">
<ellipse class="ring" rx="${WIDE}" ry="${FLAT}"/><line class="ray"/><ellipse class="brick" rx="5" ry="2.5"/>
<g class="sun"><circle r="6"/>${RAYS}</g></svg>`;

/** A ring on the ground around the model with a sun on it, which shows where the light comes from: drag it to turn the light. */
export class LightDial {
    private readonly host = document.createElement('div');
    private readonly dial = document.createElement('div');
    private readonly sun: SVGElement;
    private readonly ray: SVGElement;

    /** @param start how many degrees the light is to the right of the front when its angle is 0 */
    constructor(container: HTMLElement, private readonly start: number, private readonly light: LightAccess) {
        const root = this.host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = STYLE;
        const { dial, host } = this;
        dial.className = 'dial';
        dial.title = 'Drag to turn the light around the model';
        dial.tabIndex = 0;
        dial.setAttribute('role', 'slider');
        dial.setAttribute('aria-label', 'Direction of the light');
        dial.setAttribute('aria-valuemin', '-180');
        dial.setAttribute('aria-valuemax', '180');
        dial.innerHTML = PICTURE;
        this.sun = dial.querySelector('.sun')!;
        this.ray = dial.querySelector('.ray')!;
        root.append(style, dial);
        host.className = 'ldraw-light-dial';
        host.hidden = true;
        container.append(host);

        dial.addEventListener('pointerdown', (event) => {
            if (event.button === 0) {
                dial.setPointerCapture(event.pointerId);
                this.follow(event);
            }
        });
        dial.addEventListener('pointermove', (event) => {
            if (dial.hasPointerCapture(event.pointerId)) {
                this.follow(event);
            }
        });
        dial.addEventListener('keydown', (event) => {
            const by = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP }[event.key];
            if (by || event.key === 'Home') {
                event.preventDefault();
                this.light.set(by ? normalized(this.light.get() + by) : 0);
            }
        });
    }

    set visible(visible: boolean) {
        this.host.hidden = !visible;
    }

    /** Put the sun where the light is, as the camera sees it. */
    draw(): void {
        if (this.host.hidden) {
            return;
        }
        const angle = this.light.get(), [x, y] = ringPoint(angle + this.start - this.cameraSide());
        const size = 0.92 + 0.12 * y / FLAT; // Farther away is smaller
        this.sun.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${size.toFixed(3)})`);
        this.ray.setAttribute('x2', x.toFixed(2));
        this.ray.setAttribute('y2', y.toFixed(2));
        const value = Math.round(normalized(angle));
        this.dial.setAttribute('aria-valuenow', `${value}`);
        this.dial.setAttribute('aria-valuetext', `${value}°`);
    }

    dispose(): void {
        this.host.remove();
    }

    private cameraSide(): number {
        return anglesOf(this.light.direction()).yaw * 180 / Math.PI;
    }

    private follow({ clientX, clientY }: PointerEvent): void {
        const { left, top, width, height } = this.dial.getBoundingClientRect();
        const x = clientX - left - width / 2, y = clientY - top - height / 2;
        if (Math.hypot(x / WIDE, y / FLAT) > 0.2) { // In the middle, a pixel would turn it a lot
            this.light.set(Math.round(normalized(ringSide(x, y) + this.cameraSide() - this.start)));
        }
    }
}
