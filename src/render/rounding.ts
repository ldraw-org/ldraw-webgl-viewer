import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Real parts have slightly rounded edges, which catch the light. Modelling them would take many times more
 * triangles, so only the direction of the surface is rounded, as seen on screen: every pixel gets the average
 * direction of the same part around it. The logo on a stud is too small for that: it keeps its shape, and the
 * stud is rounded as if it were not there. (As in Kinebrick Studio, but worked out once for all passes of Refiner.)
 */

/** In LDraw units, 0.4 mm each. */
const RADIUS = 0.5;
/** In pixels. An edge finer than that still catches the light. */
const SMALLEST = 1.25;
const SAMPLES = 64;

/** How far to look around a pixel, in pixels and in LDraw units. */
export function roundingRadius(pixelsPerUnit: number): { pixels: number; units: number } {
    const pixels = Math.max(SMALLEST, RADIUS * pixelsPerUnit);
    return { pixels, units: pixels / pixelsPerUnit };
}

export interface RoundingUniforms {
    /** Direction in view space, and 1 where it is not the surface's own. */
    rounded: { value: THREE.Texture | null };
    rounding: { value: boolean };
}

export const roundingUniforms = (): RoundingUniforms => ({ rounded: { value: null }, rounding: { value: false } });

/** For after <normal_fragment_maps>. At the outline of a part, the pixel can belong to the one behind it. */
export const APPLY_ROUNDING = /* glsl */`
if (rounding) {
    vec4 around = texelFetch(rounded, ivec2(gl_FragCoord.xy), 0);
    if (around.a > 0.5 && dot(around.xyz, normal) > 0.0) normal = around.xyz;
}
`;

export class Rounding {
    private readonly size = new THREE.Vector2();
    private target: THREE.WebGLRenderTarget | null = null;
    private surfaces: THREE.WebGLRenderTarget | null = null;
    private readonly surfaceMaterials = new Map<string, THREE.Material>();
    private readonly quad = new FullScreenQuad(new THREE.ShaderMaterial({
        uniforms: { surfaces: { value: null }, radius: { value: 0 }, reach: { value: 0 }, unitsPerPixel: { value: 0 } },
        defines: { SAMPLES },
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: ROUND,
        depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
    }));

    constructor(private readonly renderer: THREE.WebGLRenderer) {}

    get supported(): boolean {
        return this.renderer.extensions.has('EXT_color_buffer_float');
    }

    /**
     * Work out the directions for what the camera sees of the opaque parts.
     * @param again whether this happens for every picture, so that it is worth keeping the memory
     */
    find(scene: THREE.Scene, camera: THREE.OrthographicCamera, model: THREE.Object3D, again: boolean): THREE.Texture {
        const { renderer, quad } = this;
        const { x, y } = renderer.getDrawingBufferSize(this.size);
        if (this.target?.width !== x || this.target.height !== y) {
            this.free();
            this.target = new THREE.WebGLRenderTarget(x, y, { type: THREE.HalfFloatType, depthBuffer: false });
        }
        const surfaces = this.surfaces ??= new THREE.WebGLRenderTarget(x, y, {
            type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        });
        const replaced: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
        model.traverse((object) => {
            if (object instanceof THREE.Mesh && object.layers.test(camera.layers)) {
                replaced.push([object, object.material]);
                object.material = this.surfaceMaterial((object.material as THREE.Material).side, object.userData.fine);
            }
        });
        const { background } = scene;
        scene.background = NOTHING;
        renderer.setRenderTarget(surfaces);
        renderer.render(scene, camera);
        scene.background = background;
        replaced.forEach(([mesh, material]) => mesh.material = material);

        const pixelsPerUnit = camera.zoom * renderer.getPixelRatio();
        const { pixels, units } = roundingRadius(pixelsPerUnit);
        const { uniforms } = quad.material as THREE.ShaderMaterial;
        uniforms.surfaces.value = surfaces.texture;
        uniforms.radius.value = pixels;
        uniforms.reach.value = 1.6 * units;
        uniforms.unitsPerPixel.value = 1 / pixelsPerUnit;
        renderer.setRenderTarget(this.target);
        quad.render(renderer);
        renderer.setRenderTarget(null);
        if (!again) {
            this.freeSurfaces(); // Large, so only there while it is needed
        }
        return this.target.texture;
    }

    free(): void {
        this.target?.dispose();
        this.target = null;
        this.freeSurfaces();
    }

    private freeSurfaces(): void {
        this.surfaces?.dispose();
        this.surfaces = null;
    }

    dispose(): void {
        this.free();
        this.quad.material.dispose();
        this.surfaceMaterials.forEach((material) => material.dispose());
        this.surfaceMaterials.clear();
    }

    private surfaceMaterial(side: THREE.Side, fine: boolean): THREE.Material {
        const key = `${side}|${fine}`;
        let material = this.surfaceMaterials.get(key);
        if (!material) {
            material = new THREE.ShaderMaterial({
                side, uniforms: { fine: { value: fine } }, blending: THREE.NoBlending,
                vertexShader: SURFACE_VERTEX, fragmentShader: SURFACE_FRAGMENT,
            });
            this.surfaceMaterials.set(key, material);
        }
        return material;
    }
}

const NOTHING = new THREE.Color(0);

// Direction (folded into two numbers), part (negative for its logos) and depth
const SURFACE_VERTEX = /* glsl */`
#include <normal_pars_vertex>
uniform bool fine;
flat varying float part;
varying float depth;
void main() {
    #include <beginnormal_vertex>
    #include <defaultnormal_vertex>
    #include <normal_vertex>
    #include <begin_vertex>
    #include <project_vertex>
    depth = -mvPosition.z;
    // All pieces of a part are placed by the same matrix
    uint hash = 2166136261u;
    #ifdef USE_INSTANCING
    for (int i = 0; i < 4; i++) {
        uvec3 bits = floatBitsToUint(instanceMatrix[i].xyz);
        hash = (hash ^ bits.x) * 16777619u;
        hash = (hash ^ bits.y) * 16777619u;
        hash = (hash ^ bits.z) * 16777619u;
        hash ^= hash >> 15;
    }
    #endif
    part = float(1u + (hash & 0xFFFFFu)); // 0 is the background
    if (fine) part = -part;
}`;

const SURFACE_FRAGMENT = /* glsl */`
#include <normal_pars_fragment>
flat varying float part;
varying float depth;
void main() {
    #include <normal_fragment_begin>
    vec2 folded = normal.xy / (abs(normal.x) + abs(normal.y) + abs(normal.z));
    if (normal.z < 0.0) folded = (1.0 - abs(folded.yx)) * vec2(folded.x < 0.0 ? -1.0 : 1.0, folded.y < 0.0 ? -1.0 : 1.0);
    gl_FragColor = vec4(folded, part, depth);
}`;

const ROUND = /* glsl */`
uniform highp sampler2D surfaces;
uniform float radius;
uniform float reach;
uniform float unitsPerPixel;
vec3 unfold(vec2 folded) {
    vec3 n = vec3(folded, 1.0 - abs(folded.x) - abs(folded.y));
    float under = max(-n.z, 0.0);
    n.xy -= vec2(n.x < 0.0 ? -under : under, n.y < 0.0 ? -under : under);
    return normalize(n);
}
void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy), last = textureSize(surfaces, 0) - 1;
    vec4 here = texelFetch(surfaces, pixel, 0);
    gl_FragColor = vec4(0.0);
    if (here.z <= 0.0) return;
    vec3 own = unfold(here.xy), sum = own;
    for (int i = 0; i < SAMPLES; i++) {
        float angle = float(i) * 2.39996323;
        ivec2 offset = ivec2(round(radius * sqrt((float(i) + 0.5) / float(SAMPLES)) * vec2(cos(angle), sin(angle))));
        vec4 there = texelFetch(surfaces, clamp(pixel + offset, ivec2(0), last), 0);
        if (there.z == here.z && length(vec3(vec2(offset) * unitsPerPixel, there.w - here.w)) <= reach) {
            sum += unfold(there.xy);
        } else if (there.z == -here.z) {
            sum += own;
        }
    }
    vec3 around = normalize(sum);
    gl_FragColor = vec4(around, dot(around, own) < 0.9999 ? 1.0 : 0.0);
}`;
