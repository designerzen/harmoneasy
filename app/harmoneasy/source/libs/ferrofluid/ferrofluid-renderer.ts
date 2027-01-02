/**
 * Physically-based WebGL2 raymarched ferrofluid renderer with Canvas2D fallback.
 *
 * Raymarches the 16-bit packed ferrohydrodynamic heightfield inside a 3D circular
 * borosilicate glass chamber with GGX liquid-metal specular reflections, thin-film
 * surfactant iridescence, valley ambient occlusion, backlit vessel lighting matched
 * to each commercial ferrofluid unit, and multi-touch pointer rings.
 */

import type { CommercialMode, PointerContact } from "./ferrofluid-physics"

export interface FerrofluidRenderState {
	readonly size: number
	readonly packedTexture: Uint8Array
	readonly surface: Float32Array
	readonly mode: CommercialMode
	readonly time: number
	readonly energy: number
	readonly transient: number
	readonly centroid: number
	readonly bands: readonly number[]
	readonly cameraTilt: number // 0.15 (top-down) .. 0.85 (dramatic 3/4 view)
	readonly backlight: number // 0.2 .. 1.6
	readonly iridescence: number // 0.0 .. 1.0
	readonly pointers: readonly PointerContact[]
}

export interface FerrofluidRenderer {
	readonly backend: "WebGL2" | "Canvas2D"
	render(state: FerrofluidRenderState): void
	resize(width: number, height: number): void
	destroy(): void
}

const MODE_INDEX: Record<CommercialMode, number> = {
	venom: 0,
	vanderwaals: 1,
	ferroflow: 2,
	"spectral-ring": 3
}

const TOOL_INDEX = {
	poke: 0,
	magnet: 1,
	repel: 2
} as const

interface CameraBasis {
	ro: [number, number, number]
	forward: [number, number, number]
	right: [number, number, number]
	up: [number, number, number]
	focal: number
}

function normalize3(x: number, y: number, z: number): [number, number, number] {
	const len = Math.hypot(x, y, z) || 1
	return [x / len, y / len, z / len]
}

function cross3(
	a: readonly [number, number, number],
	b: readonly [number, number, number]
): [number, number, number] {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/** Shared camera geometry between the GLSL raymarcher and pointer unprojection. */
export function computeCameraBasis(tilt: number): CameraBasis {
	const clampedTilt = Math.max(0.12, Math.min(0.88, tilt))
	const angle = clampedTilt * 1.08 // radians from vertical (0 = straight down)
	const dist = 2.65
	// Camera sits at -Y looking toward +Y and -Z so +X is screen right, +Y is back/up, and +Z spikes jut upward.
	const ro: [number, number, number] = [0, -Math.sin(angle) * dist, Math.cos(angle) * dist]
	const target: [number, number, number] = [0, 0.02, 0.1]
	const forward = normalize3(target[0] - ro[0], target[1] - ro[1], target[2] - ro[2])
	const worldUp: [number, number, number] = [0, 1, 0]
	const right = normalize3(...cross3(forward, worldUp))
	const up = cross3(right, forward)
	return { ro, forward, right, up, focal: 2.05 }
}

/**
 * Unproject normalized canvas coordinates (u, v in [0, 1] from top-left) onto
 * the ferrofluid vessel plane z = 0.14 in [-1, 1] x [-1, 1].
 */
export function unprojectCanvasToVessel(
	u: number,
	v: number,
	width: number,
	height: number,
	cameraTilt: number
): { x: number; y: number } {
	const safeW = Math.max(1, width)
	const safeH = Math.max(1, height)
	const minDim = Math.min(safeW, safeH)
	const sx = ((u - 0.5) * 2 * safeW) / minDim
	const sy = ((0.5 - v) * 2 * safeH) / minDim
	const cam = computeCameraBasis(cameraTilt)
	const rd = normalize3(
		cam.forward[0] * cam.focal + cam.right[0] * sx + cam.up[0] * sy,
		cam.forward[1] * cam.focal + cam.right[1] * sx + cam.up[1] * sy,
		cam.forward[2] * cam.focal + cam.right[2] * sx + cam.up[2] * sy
	)
	const planeZ = 0.14
	const t = (planeZ - cam.ro[2]) / (Math.abs(rd[2]) > 1e-4 ? rd[2] : -1e-4)
	const hx = cam.ro[0] + rd[0] * t
	const hy = cam.ro[1] + rd[1] * t
	const r = Math.hypot(hx, hy)
	if (r > 0.98) {
		return { x: (hx / r) * 0.98, y: (hy / r) * 0.98 }
	}
	return { x: hx, y: hy }
}

const VERTEX_SHADER = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
	vec2(-1.0, -1.0),
	vec2(3.0, -1.0),
	vec2(-1.0, 3.0)
);
out vec2 vUv;
void main() {
	vec2 p = POS[gl_VertexID];
	vUv = p * 0.5 + 0.5;
	gl_Position = vec4(p, 0.0, 1.0);
}
`

const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D uField;
uniform float uGridSize;
uniform vec2 uResolution;
uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uCamFocal;
uniform int uMode;
uniform float uTime;
uniform float uEnergy;
uniform float uTransient;
uniform float uCentroid;
uniform float uBacklight;
uniform float uIridescence;
uniform float uBands[8];
uniform int uPointerCount;
uniform vec4 uPointers[8]; // xy = vessel pos, z = strength, w = tool (0 poke, 1 magnet, 2 repel)

in vec2 vUv;
out vec4 fragColor;

const float MAX_H = 0.62;
const float VESSEL_R = 1.0;

// Glitch-free 16-bit height + mask + field decode via manual smoothstep-bilinear sampling.
vec3 sampleField(vec2 p) {
	vec2 uv = p * 0.5 + 0.5;
	if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
		return vec3(0.0);
	}
	vec2 coord = uv * (uGridSize - 1.0);
	ivec2 i0 = ivec2(floor(coord));
	ivec2 iMax = ivec2(int(uGridSize) - 1);
	ivec2 i1 = min(i0 + ivec2(1), iMax);
	i0 = clamp(i0, ivec2(0), iMax);
	vec2 f = fract(coord);
	// Smooth cubic Hermite weights remove Cartesian grid facets while staying sharp.
	vec2 w = f * f * (3.0 - 2.0 * f);

	vec4 t00 = texelFetch(uField, i0, 0);
	vec4 t10 = texelFetch(uField, ivec2(i1.x, i0.y), 0);
	vec4 t01 = texelFetch(uField, ivec2(i0.x, i1.y), 0);
	vec4 t11 = texelFetch(uField, i1, 0);

	float h00 = (t00.r * 255.0 + t00.g) / 256.0;
	float h10 = (t10.r * 255.0 + t10.g) / 256.0;
	float h01 = (t01.r * 255.0 + t01.g) / 256.0;
	float h11 = (t11.r * 255.0 + t11.g) / 256.0;

	float h = mix(mix(h00, h10, w.x), mix(h01, h11, w.x), w.y);
	float m = mix(mix(t00.b, t10.b, w.x), mix(t01.b, t11.b, w.x), w.y);
	float b = mix(mix(t00.a, t10.a, w.x), mix(t01.a, t11.a, w.x), w.y);
	return vec3(h * MAX_H, m, b);
}

vec3 calcNormal(vec2 p) {
	float eps = 2.0 / uGridSize;
	float hL = sampleField(p - vec2(eps, 0.0)).x;
	float hR = sampleField(p + vec2(eps, 0.0)).x;
	float hD = sampleField(p - vec2(0.0, eps)).x;
	float hU = sampleField(p + vec2(0.0, eps)).x;
	return normalize(vec3(hL - hR, hD - hU, 2.0 * eps));
}

// Spectral-centroid accent color for rim lighting and reflections.
vec3 spectralAccent(float centroidVal, int mode) {
	if (mode == 1) {
		// Van der Waals: crisp gallery daylight white with subtle cool studio tint.
		return mix(vec3(0.95, 0.97, 1.0), vec3(1.0, 0.96, 0.91), centroidVal);
	}
	if (mode == 2) {
		// Ferroflow: warm champagne amber to rose-gold gallery glow.
		return mix(vec3(0.95, 0.62, 0.3), vec3(1.0, 0.84, 0.62), centroidVal);
	}
	if (mode == 3) {
		// Spectral Ring: laboratory cobalt to electric cyan-mint.
		return mix(vec3(0.22, 0.58, 1.0), vec3(0.32, 0.96, 0.88), centroidVal);
	}
	// Venom Symbiote: deep ultraviolet -> electric cyan -> molten violet-white on bright peaks.
	vec3 bassCol = vec3(0.16, 0.72, 1.0);
	vec3 midCol = vec3(0.55, 0.28, 1.0);
	vec3 highCol = vec3(1.0, 0.38, 0.62);
	return centroidVal < 0.5
		? mix(bassCol, midCol, centroidVal * 2.0)
		: mix(midCol, highCol, (centroidVal - 0.5) * 2.0);
}

// Procedural studio softbox + backlit chamber environment map.
vec3 sampleEnvironment(vec3 dir, vec3 accent, int mode) {
	float up = clamp(dir.z, 0.0, 1.0);
	float az = atan(dir.y, dir.x);

	// Overhead curved studio softbox strips (gives classic wet liquid-metal specular streaks).
	float strip1 = smoothstep(0.52, 0.96, dot(dir, normalize(vec3(-0.35, -0.45, 0.82))));
	float strip2 = smoothstep(0.68, 0.98, dot(dir, normalize(vec3(0.58, 0.28, 0.76))));
	float ringLight = exp(-pow((dir.z - 0.24) * 5.2, 2.0)) * (0.45 + 0.55 * abs(sin(az * 2.0 + 0.5)));

	if (mode == 1) {
		// Van der Waals bright white studio dome: crisp dark obsidian contrast against bright reflections.
		vec3 dome = mix(vec3(0.86, 0.88, 0.91), vec3(1.0, 1.0, 1.0), pow(up, 0.55));
		dome += vec3(0.45) * strip1 + vec3(0.32) * strip2 + vec3(0.28) * ringLight;
		return dome * (0.78 + 0.28 * uBacklight);
	}

	vec3 base = mode == 2
		? mix(vec3(0.05, 0.035, 0.025), vec3(0.22, 0.16, 0.11), pow(up, 0.7))
		: mix(vec3(0.02, 0.03, 0.05), vec3(0.11, 0.15, 0.22), pow(up, 0.65));

	vec3 studioWhite = vec3(0.95, 0.97, 1.0);
	base += studioWhite * (strip1 * 1.15 + strip2 * 0.75);
	base += accent * (ringLight * (0.75 + uEnergy * 0.65) + pow(1.0 - up, 3.0) * 0.45);
	return base * (0.65 + 0.45 * uBacklight);
}

// Thin-film surfactant oil interference color at grazing angle.
vec3 thinFilmIridescence(float ndotv, float magField) {
	float phase = (1.0 - ndotv) * 6.2 + magField * 2.4;
	return 0.5 + 0.5 * cos(phase + vec3(0.0, 2.094, 4.188));
}

// Render subtle vessel floor (backlit chamber + contact shadow + spectral coils + pointer rings).
vec3 shadeFloor(vec2 p, vec3 accent, int mode) {
	float r = length(p);
	float vignette = smoothstep(1.02, 0.12, r);
	vec3 floorCol;

	if (mode == 1) {
		// Van der Waals luminous white backlit studio floor.
		floorCol = mix(vec3(0.74, 0.77, 0.81), vec3(0.97, 0.98, 0.99), vignette);
		floorCol *= 0.72 + 0.35 * uBacklight;
	} else if (mode == 2) {
		// Ferroflow warm slate & amber backlit vessel.
		floorCol = mix(vec3(0.04, 0.03, 0.025), vec3(0.16, 0.11, 0.07), vignette);
		floorCol += accent * (0.09 + 0.12 * uEnergy) * vignette * uBacklight;
	} else if (mode == 3) {
		// Spectral Ring laboratory chamber with 8 backlit frequency coils around the perimeter.
		floorCol = mix(vec3(0.02, 0.035, 0.06), vec3(0.07, 0.12, 0.19), vignette);
		for (int k = 0; k < 8; k++) {
			float angle = (float(k) / 8.0) * 6.2831853 - 1.5707963;
			vec2 cp = vec2(cos(angle), sin(angle)) * 0.72;
			float d = length(p - cp);
			float glow = exp(-d * d * 42.0) * (0.14 + uBands[k] * 0.95);
			vec3 coilHue = mix(vec3(0.18, 0.55, 1.0), vec3(0.45, 1.0, 0.86), float(k) / 7.0);
			floorCol += coilHue * glow * uBacklight;
		}
	} else {
		// Venom Symbiote: moody obsidian cylinder with glowing backlit core halo.
		floorCol = mix(vec3(0.018, 0.022, 0.032), vec3(0.06, 0.08, 0.12), vignette);
		float halo = exp(-r * r * 2.2) * (0.24 + uEnergy * 0.42 + uTransient * 0.35);
		floorCol += accent * halo * uBacklight;
	}

	// Soft contact shadow under fluid mounds & spikes.
	vec3 f = sampleField(p);
	float shadow = smoothstep(0.0, 0.25, f.x + f.y * 0.15);
	floorCol *= mix(1.0, mode == 1 ? 0.42 : 0.32, shadow * 0.75);

	// Interactive pointer/touch glass rings.
	for (int i = 0; i < 8; i++) {
		if (i >= uPointerCount) {
			break;
		}
		vec4 ptr = uPointers[i];
		float d = length(p - ptr.xy);
		float ringR = ptr.w > 0.5 && ptr.w < 1.5 ? 0.13 : 0.16;
		float ring = exp(-pow((d - ringR) * 34.0, 2.0)) * ptr.z;
		vec3 ringCol = ptr.w < 0.5
			? vec3(0.92, 0.97, 1.0)
			: (ptr.w < 1.5 ? vec3(0.35, 0.85, 1.0) : vec3(1.0, 0.52, 0.32));
		floorCol += ringCol * ring * (mode == 1 ? 0.45 : 0.65);
	}

	return floorCol;
}

void main() {
	float minDim = min(uResolution.x, uResolution.y);
	vec2 screen = ((vUv - 0.5) * 2.0 * uResolution) / max(1.0, minDim);
	vec3 rd = normalize(uCamForward * uCamFocal + uCamRight * screen.x + uCamUp * screen.y);
	vec3 ro = uCamPos;

	vec3 accent = spectralAccent(uCentroid, uMode);

	// Studio backdrop outside the circular glass vessel.
	float bgRad = length(screen);
	vec3 bgCol = uMode == 1
		? mix(vec3(0.92, 0.93, 0.95), vec3(0.8, 0.83, 0.87), clamp(bgRad * 0.7, 0.0, 1.0))
		: mix(vec3(0.03, 0.038, 0.052), vec3(0.008, 0.01, 0.016), clamp(bgRad * 0.85, 0.0, 1.0));
	if (uMode != 1) {
		bgCol += accent * exp(-bgRad * bgRad * 1.4) * (0.06 + uEnergy * 0.07) * uBacklight;
	}

	// Intersect camera ray with the heightfield bounding slab z in [0, MAX_H].
	float tTop = (MAX_H - ro.z) / min(-1e-4, rd.z);
	float tFloor = (0.0 - ro.z) / min(-1e-4, rd.z);
	if (tFloor <= 0.0) {
		fragColor = vec4(bgCol, 1.0);
		return;
	}

	float tStart = max(0.0, tTop);
	vec2 floorP = ro.xy + rd.xy * tFloor;
	float floorR = length(floorP);

	// Raymarch heightfield with binary refinement for crisp 3D spike silhouettes.
	const int STEPS = 44;
	float dt = (tFloor - tStart) / float(STEPS);
	float tPrev = tStart;
	float tHit = -1.0;
	vec3 hitField = vec3(0.0);

	for (int s = 0; s <= STEPS; s++) {
		float t = tStart + float(s) * dt;
		vec3 pos = ro + rd * t;
		if (dot(pos.xy, pos.xy) <= VESSEL_R * VESSEL_R) {
			vec3 f = sampleField(pos.xy);
			if (f.y > 0.04 && pos.z <= f.x) {
				// Binary search refinement between tPrev and t.
				float lo = tPrev;
				float hi = t;
				for (int b = 0; b < 6; b++) {
					float mid = 0.5 * (lo + hi);
					vec3 mp = ro + rd * mid;
					vec3 mf = sampleField(mp.xy);
					if (mf.y > 0.04 && mp.z <= mf.x) {
						hi = mid;
						hitField = mf;
					} else {
						lo = mid;
					}
				}
				tHit = hi;
				break;
			}
		}
		tPrev = t;
	}

	vec3 color = bgCol;

	// Glass vessel interior floor and cylinder wall.
	float glassMask = smoothstep(VESSEL_R + 0.035, VESSEL_R - 0.015, floorR);
	if (glassMask > 0.001) {
		vec3 floorCol = shadeFloor(floorP, accent, uMode);
		color = mix(color, floorCol, glassMask);
	}

	if (tHit > 0.0) {
		vec3 hitPos = ro + rd * tHit;
		vec3 n = calcNormal(hitPos.xy);
		vec3 v = -rd;
		float ndotv = max(0.001, dot(n, v));

		// Multi-tap heightfield ambient occlusion darkens spike valleys realistically.
		float ao = 1.0;
		float aoStep = 0.055;
		float h0 = hitField.x;
		ao -= max(0.0, sampleField(hitPos.xy + vec2(aoStep, 0.0)).x - h0) * 1.4;
		ao -= max(0.0, sampleField(hitPos.xy - vec2(aoStep, 0.0)).x - h0) * 1.4;
		ao -= max(0.0, sampleField(hitPos.xy + vec2(0.0, aoStep)).x - h0) * 1.4;
		ao -= max(0.0, sampleField(hitPos.xy - vec2(0.0, aoStep)).x - h0) * 1.4;
		ao = clamp(ao, 0.18, 1.0);

		// Mirror reflection + Schlick Fresnel for wet liquid-metal magnetite.
		vec3 reflDir = reflect(-v, n);
		vec3 envRefl = sampleEnvironment(reflDir, accent, uMode);
		float f0 = uMode == 1 ? 0.14 : 0.11;
		float fresnel = f0 + (1.0 - f0) * pow(1.0 - ndotv, 4.4);

		// Dual-lobe glossy specular highlights (key studio lamp + rim fill).
		vec3 keyDir = normalize(vec3(-0.42, -0.52, 0.74));
		vec3 fillDir = normalize(vec3(0.56, 0.36, 0.74));
		vec3 hKey = normalize(keyDir + v);
		vec3 hFill = normalize(fillDir + v);
		float specTight = pow(max(0.0, dot(n, hKey)), 180.0) * 1.65;
		float specBroad = pow(max(0.0, dot(n, hKey)), 28.0) * 0.24;
		float specFill = pow(max(0.0, dot(n, hFill)), 95.0) * 0.85;

		// Obsidian-black magnetite ferrofluid albedo.
		vec3 baseAlbedo = uMode == 1 ? vec3(0.01, 0.011, 0.014) : vec3(0.012, 0.015, 0.02);
		vec3 fluidCol = baseAlbedo * ao;

		// Reflection contribution scaled by Fresnel and valley AO.
		fluidCol += envRefl * fresnel * (0.45 + 0.55 * ao);

		// Crisp specular highlights.
		vec3 specTint = uMode == 1 ? vec3(1.0) : mix(vec3(0.96, 0.98, 1.0), accent, 0.22);
		fluidCol += specTint * (specTight + specBroad) * (0.55 + 0.45 * ao);
		fluidCol += mix(vec3(0.9, 0.95, 1.0), accent, 0.48) * specFill * ao;

		// Subtle oily surfactant thin-film iridescence on magnetized spike flanks.
		if (uIridescence > 0.01) {
			vec3 oil = thinFilmIridescence(ndotv, hitField.z);
			float oilMask = pow(1.0 - ndotv, 2.2) * (0.3 + 0.7 * hitField.z) * uIridescence;
			fluidCol += oil * oilMask * (uMode == 1 ? 0.16 : 0.26) * ao;
		}

		// Subtle luminous rim glow on high-flux spike tips in dark backlit modes.
		if (uMode != 1) {
			float tipGlow = smoothstep(0.16, 0.52, hitField.x) * pow(1.0 - ndotv, 2.5) * hitField.z;
			fluidCol += accent * tipGlow * (0.35 + uTransient * 0.5) * uBacklight;
		}

		// Soft meniscus blend right at the thin edge of the ferrofluid puddle.
		float edgeAlpha = smoothstep(0.04, 0.24, hitField.y);
		color = mix(color, fluidCol, edgeAlpha);
	}

	// Borosilicate glass cylinder rim reflection & subtle bevel around r = 1.0.
	float rimDist = abs(floorR - VESSEL_R);
	float rimLine = exp(-pow(rimDist * 46.0, 2.0));
	float rimGloss = 0.55 + 0.45 * pow(max(0.0, dot(normalize(floorP + vec2(1e-5)), normalize(vec2(-0.5, -0.7)))), 3.0);
	vec3 rimColor = uMode == 1
		? vec3(0.55, 0.59, 0.65)
		: mix(vec3(0.45, 0.55, 0.68), accent, 0.45);
	color += rimColor * rimLine * rimGloss * (uMode == 1 ? 0.35 : 0.55);

	// Soft outer glass housing shadow.
	float outerRing = smoothstep(VESSEL_R + 0.01, VESSEL_R + 0.055, floorR) *
		smoothstep(VESSEL_R + 0.14, VESSEL_R + 0.04, floorR);
	color *= 1.0 - outerRing * (uMode == 1 ? 0.14 : 0.35);

	// Filmic ACES-like tone mapping + sRGB gamma.
	color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
	color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
	fragColor = vec4(color, 1.0);
}
`

function compileShader(
	gl: WebGL2RenderingContext,
	type: number,
	source: string
): WebGLShader | null {
	const shader = gl.createShader(type)
	if (!shader) {
		return null
	}
	gl.shaderSource(shader, source)
	gl.compileShader(shader)
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		gl.deleteShader(shader)
		return null
	}
	return shader
}

class WebGL2FerrofluidRenderer implements FerrofluidRenderer {
	readonly backend = "WebGL2" as const
	private readonly gl: WebGL2RenderingContext
	private readonly program: WebGLProgram
	private readonly texture: WebGLTexture
	private readonly vao: WebGLVertexArrayObject | null
	private readonly uniforms: Record<string, WebGLUniformLocation | null>
	private readonly pointerBuf = new Float32Array(8 * 4)
	private readonly bandBuf = new Float32Array(8)
	private texSize = 0

	constructor(gl: WebGL2RenderingContext) {
		const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
		const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
		if (!vs || !fs) {
			if (vs) {
				gl.deleteShader(vs)
			}
			if (fs) {
				gl.deleteShader(fs)
			}
			throw new Error("Ferrofluid WebGL2 shader compilation failed")
		}
		const program = gl.createProgram()
		if (!program) {
			gl.deleteShader(vs)
			gl.deleteShader(fs)
			throw new Error("Ferrofluid WebGL2 program allocation failed")
		}
		gl.attachShader(program, vs)
		gl.attachShader(program, fs)
		gl.linkProgram(program)
		gl.deleteShader(vs)
		gl.deleteShader(fs)
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			gl.deleteProgram(program)
			throw new Error("Ferrofluid WebGL2 program link failed")
		}
		const texture = gl.createTexture()
		if (!texture) {
			gl.deleteProgram(program)
			throw new Error("Ferrofluid WebGL2 texture allocation failed")
		}

		this.gl = gl
		this.program = program
		this.texture = texture
		this.vao = gl.createVertexArray()

		gl.bindTexture(gl.TEXTURE_2D, texture)
		// NEAREST avoids high/low byte wrap interpolation artifacts; shader performs smooth 16-bit interpolation.
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

		const names = [
			"uField",
			"uGridSize",
			"uResolution",
			"uCamPos",
			"uCamForward",
			"uCamRight",
			"uCamUp",
			"uCamFocal",
			"uMode",
			"uTime",
			"uEnergy",
			"uTransient",
			"uCentroid",
			"uBacklight",
			"uIridescence",
			"uBands",
			"uPointerCount",
			"uPointers"
		]
		this.uniforms = Object.fromEntries(
			names.map((name) => [name, gl.getUniformLocation(program, name)])
		)
	}

	resize(width: number, height: number): void {
		this.gl.viewport(0, 0, Math.max(1, width), Math.max(1, height))
	}

	render(state: FerrofluidRenderState): void {
		const gl = this.gl
		const w = Math.max(1, gl.drawingBufferWidth)
		const h = Math.max(1, gl.drawingBufferHeight)
		gl.viewport(0, 0, w, h)

		gl.activeTexture(gl.TEXTURE0)
		gl.bindTexture(gl.TEXTURE_2D, this.texture)
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
		if (this.texSize !== state.size) {
			this.texSize = state.size
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.RGBA,
				state.size,
				state.size,
				0,
				gl.RGBA,
				gl.UNSIGNED_BYTE,
				state.packedTexture
			)
		} else {
			gl.texSubImage2D(
				gl.TEXTURE_2D,
				0,
				0,
				0,
				state.size,
				state.size,
				gl.RGBA,
				gl.UNSIGNED_BYTE,
				state.packedTexture
			)
		}

		const cam = computeCameraBasis(state.cameraTilt)
		const count = Math.min(8, state.pointers.length)
		for (let i = 0; i < count; i++) {
			const p = state.pointers[i]
			const base = i * 4
			this.pointerBuf[base] = p.x
			this.pointerBuf[base + 1] = p.y
			this.pointerBuf[base + 2] = p.active ? 0.55 + p.pressure * 0.45 : 0.25
			this.pointerBuf[base + 3] = TOOL_INDEX[p.tool]
		}
		for (let b = 0; b < 8; b++) {
			this.bandBuf[b] = state.bands[b] ?? 0
		}

		gl.useProgram(this.program)
		if (this.vao) {
			gl.bindVertexArray(this.vao)
		}
		gl.uniform1i(this.uniforms.uField, 0)
		gl.uniform1f(this.uniforms.uGridSize, state.size)
		gl.uniform2f(this.uniforms.uResolution, w, h)
		gl.uniform3fv(this.uniforms.uCamPos, cam.ro)
		gl.uniform3fv(this.uniforms.uCamForward, cam.forward)
		gl.uniform3fv(this.uniforms.uCamRight, cam.right)
		gl.uniform3fv(this.uniforms.uCamUp, cam.up)
		gl.uniform1f(this.uniforms.uCamFocal, cam.focal)
		gl.uniform1i(this.uniforms.uMode, MODE_INDEX[state.mode])
		gl.uniform1f(this.uniforms.uTime, state.time)
		gl.uniform1f(this.uniforms.uEnergy, state.energy)
		gl.uniform1f(this.uniforms.uTransient, state.transient)
		gl.uniform1f(this.uniforms.uCentroid, state.centroid)
		gl.uniform1f(this.uniforms.uBacklight, state.backlight)
		gl.uniform1f(this.uniforms.uIridescence, state.iridescence)
		gl.uniform1fv(this.uniforms.uBands, this.bandBuf)
		gl.uniform1i(this.uniforms.uPointerCount, count)
		gl.uniform4fv(this.uniforms.uPointers, this.pointerBuf)

		gl.drawArrays(gl.TRIANGLES, 0, 3)
	}

	destroy(): void {
		const gl = this.gl
		if (this.vao) {
			gl.deleteVertexArray(this.vao)
		}
		gl.deleteTexture(this.texture)
		gl.deleteProgram(this.program)
	}
}

class Canvas2DFerrofluidRenderer implements FerrofluidRenderer {
	readonly backend = "Canvas2D" as const
	private readonly ctx: CanvasRenderingContext2D
	private readonly bufferCanvas: HTMLCanvasElement
	private readonly bufferCtx: CanvasRenderingContext2D | null
	private imageData: ImageData | null = null

	constructor(
		private readonly canvas: HTMLCanvasElement,
		ctx: CanvasRenderingContext2D
	) {
		this.ctx = ctx
		this.bufferCanvas = document.createElement("canvas")
		this.bufferCtx = this.bufferCanvas.getContext("2d")
	}

	resize(): void {
		// Canvas dimensions are managed by the host output.
	}

	render(state: FerrofluidRenderState): void {
		const ctx = this.ctx
		const w = Math.max(1, this.canvas.width)
		const h = Math.max(1, this.canvas.height)
		const isLight = state.mode === "vanderwaals"

		ctx.fillStyle = isLight ? "#e7ebf0" : "#070b12"
		ctx.fillRect(0, 0, w, h)

		const n = state.size
		const cx = w * 0.5
		const cy = h * 0.5
		const radius = Math.min(w, h) * 0.44

		// Circular glass vessel floor.
		const floorGrad = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, radius)
		if (isLight) {
			floorGrad.addColorStop(0, "#ffffff")
			floorGrad.addColorStop(1, "#c9d0da")
		} else if (state.mode === "ferroflow") {
			floorGrad.addColorStop(0, "#312014")
			floorGrad.addColorStop(1, "#0d0a08")
		} else {
			floorGrad.addColorStop(0, "#102033")
			floorGrad.addColorStop(1, "#070b11")
		}
		ctx.beginPath()
		ctx.arc(cx, cy, radius, 0, Math.PI * 2)
		ctx.fillStyle = floorGrad
		ctx.fill()

		// Shade heightfield into an offscreen pixel buffer and composite onto the vessel.
		if (this.bufferCtx) {
			if (this.bufferCanvas.width !== n || this.bufferCanvas.height !== n) {
				this.bufferCanvas.width = n
				this.bufferCanvas.height = n
				this.imageData = this.bufferCtx.createImageData(n, n)
			}
			const img = this.imageData
			if (img) {
				const out = img.data
				const surf = state.surface
				const packed = state.packedTexture
				for (let j = 1; j < n - 1; j++) {
					for (let i = 1; i < n - 1; i++) {
						const idx = (n - 1 - j) * n + i
						const p = (j * n + i) * 4
						const fluidMask = packed[idx * 4 + 2] / 255
						if (fluidMask < 0.05) {
							out[p + 3] = 0
							continue
						}
						const gx = (surf[idx + 1] - surf[idx - 1]) * 18
						const gy = (surf[idx + n] - surf[idx - n]) * 18
						const invLen = 1 / Math.hypot(gx, gy, 1)
						const nx = -gx * invLen
						const ny = -gy * invLen
						const nz = invLen
						// Studio overhead + rim specular approximation.
						const ndoth = Math.max(0, nx * -0.35 + ny * -0.45 + nz * 0.82)
						const spec = Math.pow(ndoth, 28) * 235
						const fresnel = Math.pow(1 - nz, 3) * (isLight ? 140 : 110)
						const shade = Math.min(255, 10 + spec + fresnel)
						out[p] = Math.round(shade * (state.mode === "ferroflow" ? 1.0 : 0.86))
						out[p + 1] = Math.round(shade * (state.mode === "ferroflow" ? 0.85 : 0.94))
						out[p + 2] = Math.round(shade)
						out[p + 3] = Math.round(Math.min(1, fluidMask * 1.4) * 255)
					}
				}
				this.bufferCtx.putImageData(img, 0, 0)
				ctx.save()
				ctx.beginPath()
				ctx.arc(cx, cy, radius * 0.98, 0, Math.PI * 2)
				ctx.clip()
				ctx.drawImage(this.bufferCanvas, cx - radius, cy - radius, radius * 2, radius * 2)
				ctx.restore()
			}
		}

		// Glass vessel rim.
		ctx.beginPath()
		ctx.arc(cx, cy, radius, 0, Math.PI * 2)
		ctx.strokeStyle = isLight ? "rgba(110,122,138,0.55)" : "rgba(110,185,255,0.45)"
		ctx.lineWidth = Math.max(1.5, radius * 0.015)
		ctx.stroke()

		// Pointer contact rings.
		for (const ptr of state.pointers) {
			const px = cx + ptr.x * radius
			const py = cy - ptr.y * radius
			ctx.beginPath()
			ctx.arc(px, py, radius * 0.14, 0, Math.PI * 2)
			ctx.strokeStyle =
				ptr.tool === "magnet"
					? "rgba(88,215,255,0.8)"
					: ptr.tool === "repel"
						? "rgba(255,132,82,0.8)"
						: "rgba(235,245,255,0.75)"
			ctx.lineWidth = 2
			ctx.stroke()
		}
	}

	destroy(): void {
		this.imageData = null
	}
}

export function createFerrofluidRenderer(
	canvas: HTMLCanvasElement,
	preferCanvas2D = false
): FerrofluidRenderer {
	if (!preferCanvas2D) {
		try {
			const gl = canvas.getContext("webgl2", {
				alpha: false,
				antialias: true,
				depth: false,
				stencil: false,
				preserveDrawingBuffer: false,
				powerPreference: "high-performance"
			})
			if (gl) {
				return new WebGL2FerrofluidRenderer(gl)
			}
		} catch {
			// Fall back to Canvas2D if WebGL2 fails to initialize.
		}
	}
	const ctx = canvas.getContext("2d")
	if (!ctx) {
		throw new Error("Ferrofluid renderer requires WebGL2 or Canvas2D")
	}
	return new Canvas2DFerrofluidRenderer(canvas, ctx)
}