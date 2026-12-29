import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { APPLY_ROUNDING, roundingUniforms, type RoundingUniforms } from './rounding';

/**
 * Photo mode while nothing moves: the average of many pictures, each with its only shadow-casting light
 * somewhere else. Lights spread over the sun make the edges of its shadows softer the farther they fall,
 * and lights all around the model stand in for the even light, so that less of it gets between parts.
 * (The same idea as the Rendered view of Kinebrick Studio.)
 */

const SUN_PASSES = 12;
const SKY_PASSES = 10;
const GROUND_PASSES = 10;
export const PASSES = SUN_PASSES + SKY_PASSES + GROUND_PASSES;
/** Radius of the sun, seen from the model, in radians. Much larger than the real one, like a lamp in a studio. */
const SUN_SIZE = 0.1;
/** A single pass has too much light for the canvas, so it is drawn this much darker. */
const DIM = 0.3;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export interface PassLight {
    /** Towards the light. Y is up. */
    direction: THREE.Vector3;
    /** How much of a surface's own colour it shows when it shines straight on it. */
    strength: number;
}

/** One light per pass. On average they give the same light as a sun and a hemisphere light without shadows. */
export function passLights(sun: THREE.Vector3, { sky, ground, above }: { sky: number; ground: number; above: number }): PassLight[] {
    const lights: PassLight[] = [];
    const middle = sun.clone().normalize();
    const right = new THREE.Vector3(0, 0, 1).cross(middle).normalize();
    const up = middle.clone().cross(right);
    for (let i = 0; i < SUN_PASSES; i++) {
        const distance = SUN_SIZE * Math.sqrt((i + 0.5) / SUN_PASSES), angle = i * GOLDEN_ANGLE;
        lights.push({
            direction: middle.clone().addScaledVector(right, distance * Math.cos(angle)).addScaledVector(up, distance * Math.sin(angle)).normalize(),
            strength: above * PASSES / SUN_PASSES,
        });
    }
    for (const [side, count, share] of [[1, SKY_PASSES, sky], [-1, GROUND_PASSES, ground]]) {
        for (let i = 0; i < count; i++) {
            // Turned from each other so that together they are as even as possible
            const y = (i + 0.5) / count, angle = i * GOLDEN_ANGLE + (side < 0 ? 7 / 8 * Math.PI : 0), r = Math.sqrt(1 - y * y);
            // Twice, as a surface gets half the light of a whole hemisphere of lamps
            lights.push({ direction: new THREE.Vector3(r * Math.cos(angle), side * y, r * Math.sin(angle)), strength: 2 * share * PASSES / count });
        }
    }
    return lights.map((_, i) => lights[i * 13 % PASSES]); // All kinds from the start
}

const SOFT_SHADOWS = THREE.ShaderChunk.shadowmap_pars_fragment
    .replaceAll('interleavedGradientNoise( gl_FragCoord.xy )', 'interleavedGradientNoise( gl_FragCoord.xy + noiseShift )');

/** What differs between the passes and an ordinary picture. */
export interface PassUniforms extends RoundingUniforms {
    dim: { value: number };
    /** Moves the noise that softens shadows, in pixels, so that it evens out. */
    noiseShift: { value: number };
}

export const passUniforms = (): PassUniforms => ({ dim: { value: 1 }, noiseShift: { value: 0 }, ...roundingUniforms() });

/** Let a material be drawn in the passes. */
export function refinable(material: THREE.Material, uniforms: PassUniforms): void {
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
        before.call(material, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.fragmentShader = 'uniform float dim;\nuniform float noiseShift;\nuniform bool rounding;\nuniform highp sampler2D rounded;\n' + shader.fragmentShader
            .replace('#include <shadowmap_pars_fragment>', SOFT_SHADOWS)
            .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${APPLY_ROUNDING}`)
            .replace('#include <colorspace_fragment>', 'gl_FragColor.rgb *= dim;\n#include <colorspace_fragment>');
    };
    material.customProgramCacheKey = () => `${key}|refinable`;
}

/** Adds up what is on the canvas. */
export class Refiner {
    /** Passes added so far. */
    passes = 0;
    private readonly size = new THREE.Vector2();
    private first: THREE.FramebufferTexture | null = null;
    private latest: THREE.FramebufferTexture | null = null;
    /**
     * How the average differs from the first picture. That comes in little by little, so nothing jumps, and is
     * zero where nothing changes, while whole colours would get darker by all the rounding.
     */
    private sum: THREE.WebGLRenderTarget | null = null;
    private readonly add = new FullScreenQuad(quadMaterial(/* glsl */`
        uniform sampler2D first;
        uniform sampler2D latest;
        uniform float dim;
        void main() {
            ivec2 pixel = ivec2(gl_FragCoord.xy);
            vec3 color = sRGBTransferEOTF(texelFetch(latest, pixel, 0)).rgb / dim;
            gl_FragColor = vec4((color - sRGBTransferEOTF(texelFetch(first, pixel, 0)).rgb) / float(PASSES), 1.0);
        }`,
        { first: { value: null }, latest: { value: null }, dim: { value: 1 } }, THREE.AdditiveBlending));
    private readonly show = new FullScreenQuad(quadMaterial(/* glsl */`
        uniform sampler2D first;
        uniform sampler2D sum;
        void main() {
            ivec2 pixel = ivec2(gl_FragCoord.xy);
            vec3 color = sRGBTransferEOTF(texelFetch(first, pixel, 0)).rgb + texelFetch(sum, pixel, 0).rgb;
            gl_FragColor = vec4(sRGBTransferOETF(vec4(clamp(color, 0.0, 1.0), 1.0)).rgb, 1.0);
        }`,
        { first: { value: null }, sum: { value: null } }, THREE.NoBlending));

    constructor(private readonly renderer: THREE.WebGLRenderer) {}

    get supported(): boolean {
        const { extensions } = this.renderer;
        return extensions.has('EXT_color_buffer_float') || extensions.has('EXT_color_buffer_half_float');
    }

    /** Start from the picture on the canvas, which must have no transparent parts yet. */
    start(): void {
        const { renderer } = this;
        this.resize();
        this.passes = 0;
        renderer.copyFramebufferToTexture(this.first!);
    }

    /** How much darker the next pass must be drawn. Varies, so that rounding to 256 levels evens out. */
    get dim(): number {
        return DIM * (1 + 0.03 * this.passes / PASSES);
    }

    /** Replace the pass on the canvas by the picture so far, keeping its depth. */
    addPass(): void {
        const { renderer, add, show, sum } = this;
        const { autoClear } = renderer;
        renderer.autoClear = false;
        renderer.copyFramebufferToTexture(this.latest!);
        const adding = (add.material as THREE.ShaderMaterial).uniforms;
        adding.first.value = this.first;
        adding.latest.value = this.latest;
        adding.dim.value = this.dim;
        add.material.blending = this.passes === 0 ? THREE.NoBlending : THREE.AdditiveBlending; // The first one replaces the old sum
        renderer.setRenderTarget(sum);
        add.render(renderer);
        renderer.setRenderTarget(null);
        this.passes++;

        const showing = (show.material as THREE.ShaderMaterial).uniforms;
        showing.first.value = this.first;
        showing.sum.value = sum!.texture;
        show.render(renderer);
        renderer.autoClear = autoClear;
    }

    free(): void {
        this.first?.dispose();
        this.latest?.dispose();
        this.sum?.dispose();
        this.first = this.latest = this.sum = null;
    }

    dispose(): void {
        this.free();
        for (const quad of [this.add, this.show]) {
            quad.material.dispose();
        }
    }

    private resize(): void {
        const { x, y } = this.renderer.getDrawingBufferSize(this.size);
        if (this.sum?.width === x && this.sum.height === y) {
            return;
        }
        this.free();
        this.first = new THREE.FramebufferTexture(x, y);
        this.latest = new THREE.FramebufferTexture(x, y);
        this.sum = new THREE.WebGLRenderTarget(x, y, { type: THREE.HalfFloatType, depthBuffer: false });
    }
}

function quadMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
        uniforms, fragmentShader, blending,
        defines: { PASSES },
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        depthTest: false, depthWrite: false, toneMapped: false, transparent: blending !== THREE.NoBlending,
    });
}
