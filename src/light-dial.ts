/** What the strip does with the viewer. */
export interface LightAccess {
    /** ViewState.lightAngle, in degrees. */
    get(): number;
    set(angle: number): void;
}

const TURN = 360;
/** CSS pixels per degree, so that the lines stay under the pointer. */
const SCALE = 2;
/** Of the whole strip, in CSS pixels. Narrower where the viewer is. */
const WIDTH = 320;
/** Degrees between the lines, and between the long ones. */
const LINES = 5, LONG = 30;
/** Degrees per press of an arrow key. */
const STEP = 5;

/** The same angle, over -180 up to 180. */
export const normalized = (angle: number) => {
    const turned = ((angle % TURN) + TURN) % TURN;
    return turned > TURN / 2 ? turned - TURN : turned;
};

export interface Line {
    /** From the middle, in CSS pixels. */
    x: number;
    kind: 'start' | 'long' | 'short';
}

/** The lines that show when the light is turned this far. */
export function linesAt(angle: number): Line[] {
    const lines: Line[] = [];
    for (let line = 0; line < TURN; line += LINES) {
        const x = normalized(line + angle) * SCALE;
        if (Math.abs(x) <= WIDTH / 2) {
            lines.push({ x, kind: line === 0 ? 'start' : line % LONG === 0 ? 'long' : 'short' });
        }
    }
    return lines;
}

// In a shadow root, like the cube
const STYLE = `
:host { all: initial !important; position: absolute !important; bottom: 12px !important; left: 0 !important; right: 0 !important; width: ${WIDTH}px !important; max-width: calc(100% - 24px) !important; height: 36px !important; margin: 0 auto !important; color-scheme: light !important; user-select: none !important; -webkit-user-select: none !important; }
:host([hidden]) { display: none !important; }
.strip { position: relative; box-sizing: border-box; height: 36px; border: 1px solid #d1d5db; border-radius: 18px; background: rgb(255 255 255 / .9); cursor: grab; touch-action: none; outline: none; }
.strip::after { content: ''; position: absolute; inset: -5px 0; } /* Easier to hit with a finger */
.strip:hover { border-color: #9ca3af; }
.strip:active { cursor: grabbing; }
.strip:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
.window { height: 34px; overflow: hidden; -webkit-mask-image: linear-gradient(90deg, transparent, #000 28%, #000 72%, transparent); mask-image: linear-gradient(90deg, transparent, #000 28%, #000 72%, transparent); }
svg { display: block; position: relative; left: 50%; margin-left: -${WIDTH / 2}px; }
path { stroke-linecap: round; }
.short { stroke: #9ca3af; }
.long { stroke: #6b7280; }
.start { stroke: #374151; stroke-width: 3; }
.middle { position: absolute; left: 50%; top: 7px; width: 2px; height: 20px; margin-left: -1px; border-radius: 1px; background: #111827; }`;
const PICTURE = `<div class="window"><svg viewBox="${-WIDTH / 2} 0 ${WIDTH} 34" width="${WIDTH}" height="34" aria-hidden="true"></svg></div><div class="middle"></div>`;
/** Half the length of the lines. */
const HALF = { start: 5, long: 6, short: 3 };

/** A strip of lines: drag it sideways, as far as you like, to turn the light around the model. */
export class LightDial {
    private readonly host = document.createElement('div');
    private readonly strip = document.createElement('div');
    private readonly lines: SVGElement;
    private last = 0;

    constructor(container: HTMLElement, private readonly light: LightAccess) {
        const root = this.host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = STYLE;
        const { strip, host } = this;
        strip.className = 'strip';
        strip.title = 'Drag to turn the light';
        strip.tabIndex = 0;
        strip.setAttribute('role', 'slider');
        strip.setAttribute('aria-label', 'Direction of the light');
        strip.setAttribute('aria-valuemin', '-180');
        strip.setAttribute('aria-valuemax', '180');
        strip.innerHTML = PICTURE;
        this.lines = strip.querySelector('svg')!;
        root.append(style, strip);
        host.className = 'ldraw-light-dial';
        host.hidden = true;
        container.append(host);

        strip.addEventListener('pointerdown', ({ button, pointerId, clientX }) => {
            if (button === 0) {
                strip.setPointerCapture(pointerId); // The drag goes on outside the strip
                this.last = clientX;
            }
        });
        strip.addEventListener('pointermove', ({ pointerId, clientX }) => {
            if (strip.hasPointerCapture(pointerId) && clientX !== this.last) {
                this.turn((clientX - this.last) / SCALE);
                this.last = clientX;
            }
        });
        strip.addEventListener('keydown', (event) => {
            const by = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP }[event.key];
            if (by || event.key === 'Home') {
                event.preventDefault();
                this.turn(by ?? -this.light.get());
            }
        });
    }

    set visible(visible: boolean) {
        this.host.hidden = !visible;
    }

    draw(): void {
        if (this.host.hidden) {
            return;
        }
        const angle = this.light.get(), value = `${Math.round(normalized(angle))}`;
        this.lines.innerHTML = linesAt(angle).map(({ x, kind }) =>
            `<path class="${kind}" d="M${x.toFixed(1)} ${17 - HALF[kind]}V${17 + HALF[kind]}"/>`).join('');
        this.strip.setAttribute('aria-valuenow', value);
        this.strip.setAttribute('aria-valuetext', `${value}°`);
    }

    dispose(): void {
        this.host.remove();
    }

    private turn(by: number): void {
        this.light.set(normalized(this.light.get() + by));
    }
}
