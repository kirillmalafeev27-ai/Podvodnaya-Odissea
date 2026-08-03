import * as THREE from "three";

const EXTERIOR_FOG = new THREE.Color(0x063c49);
const INTERIOR_FOG = new THREE.Color(0x071a20);
const EXTERIOR_DENSITY = 0.0049;
const INTERIOR_DENSITY = 0.023;
const SURFACE_CANOPY_Y = 42.15;
const TAU = Math.PI * 2;
const FISH_FILES = [
  "fish_blue.png",
  "fish_grey_long_a.png",
  "fish_green.png",
  "fish_orange.png",
  "fish_pink.png",
  "fish_grey_long_b.png",
];

function randomFactory(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function loadTexture(loader, url, configure) {
  return loader.loadAsync(url).then((texture) => {
    configure?.(texture);
    return texture;
  }).catch((error) => {
    console.warn(`Ocean texture was not loaded: ${url}`, error);
    return null;
  });
}

function makeSurfaceGeometry(size = 420, segments = 32) {
  const positions = new Float32Array((segments + 1) ** 2 * 3);
  const uvs = new Float32Array((segments + 1) ** 2 * 2);
  const indices = new Uint32Array(segments * segments * 6);
  let vertex = 0;
  for (let z = 0; z <= segments; z += 1) {
    for (let x = 0; x <= segments; x += 1) {
      const u = x / segments;
      const v = z / segments;
      positions[vertex * 3] = (u - 0.5) * size;
      positions[vertex * 3 + 2] = (v - 0.5) * size;
      uvs[vertex * 2] = u;
      uvs[vertex * 2 + 1] = v;
      vertex += 1;
    }
  }
  let index = 0;
  for (let z = 0; z < segments; z += 1) {
    for (let x = 0; x < segments; x += 1) {
      const a = z * (segments + 1) + x;
      const b = a + 1;
      const c = a + segments + 1;
      const d = c + 1;
      indices[index++] = a;
      indices[index++] = c;
      indices[index++] = b;
      indices[index++] = b;
      indices[index++] = c;
      indices[index++] = d;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}

function makeSurface(timeUniform, causticsTexture) {
  const material = new THREE.ShaderMaterial({
    name: "OCEAN_VFX__SURFACE_MATERIAL",
    uniforms: {
      uTime: timeUniform,
      uCaustics: { value: causticsTexture },
    },
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying float vWave;
      varying vec3 vWorldPosition;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec3 p = position;
        vec3 worldBase = (modelMatrix * vec4(p, 1.0)).xyz;
        float phaseA = worldBase.x * 0.036 + uTime * 0.42;
        float phaseB = worldBase.z * 0.051 - uTime * 0.31;
        float phaseC = (worldBase.x + worldBase.z) * 0.12 + uTime * 0.76;
        float a = sin(phaseA) * 0.58;
        float b = sin(phaseB) * 0.36;
        float c = sin(phaseC) * 0.12;
        p.y += a + b + c;
        vWave = a + b;
        float dydx = cos(phaseA) * 0.02088 + cos(phaseC) * 0.0144;
        float dydz = cos(phaseB) * 0.01836 + cos(phaseC) * 0.0144;
        vec3 localNormal = normalize(vec3(-dydx, 1.0, -dydz));
        vWorldPosition = (modelMatrix * vec4(p, 1.0)).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform sampler2D uCaustics;
      varying vec2 vUv;
      varying float vWave;
      varying vec3 vWorldPosition;
      varying vec3 vWorldNormal;
      float surfaceCausticFrame(vec2 p, float frame) {
        vec2 cell = vec2(mod(frame, 4.0), floor(frame * 0.25));
        vec2 safeUv = fract(p) * 0.235 + vec2(0.0075);
        return texture2D(uCaustics, safeUv + cell * 0.25).r;
      }
      float surfaceCausticPattern(vec2 p) {
        float sequence = mod(uTime * 5.5, 16.0);
        float a = floor(sequence);
        float b = mod(a + 1.0, 16.0);
        float blend = smoothstep(0.0, 1.0, fract(sequence));
        return mix(surfaceCausticFrame(p, a), surfaceCausticFrame(p, b), blend);
      }
      void main() {
        vec2 edgeUv = abs(vUv * 2.0 - 1.0);
        float edge = 1.0 - smoothstep(0.64, 0.99, max(edgeUv.x, edgeUv.y));
        float ripple = 0.5 + 0.5 * sin(
          vWorldPosition.x * 0.365 + vWorldPosition.z * 0.268 + uTime * 0.68 + vWave
        );
        float glint = smoothstep(0.82, 1.0, ripple);
        vec2 causticUvA = vWorldPosition.xz * 0.037 + vec2(uTime * 0.006, -uTime * 0.004);
        vec2 causticUvB = mat2(0.866, -0.5, 0.5, 0.866)
          * (vWorldPosition.xz * 0.052) - vec2(uTime * 0.003, uTime * 0.006);
        float caustic = surfaceCausticPattern(causticUvA) * 0.68
          + surfaceCausticPattern(causticUvB) * 0.36;
        float causticFilament = pow(
          0.5 + 0.5 * sin(
            vWorldPosition.x * 0.091
            - vWorldPosition.z * 0.073
            + sin(vWorldPosition.z * 0.041 + uTime * 0.19) * 2.3
            + uTime * 0.24
          ),
          7.0
        );
        float causticSoft = smoothstep(0.24, 0.78, caustic);
        float causticCore = smoothstep(0.52, 0.91, caustic);
        float causticContrast = min(
          1.34,
          causticSoft * 0.38 + causticCore * 1.04 + causticFilament * 0.18
        );
        vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
        vec3 surfaceNormal = normalize(vWorldNormal);
        float viewCosine = clamp(-dot(surfaceNormal, viewDirection), 0.0, 1.0);
        float underside = smoothstep(0.02, 0.64, viewCosine);
        float undersideGlow = pow(viewCosine, 0.65) * underside;
        float fresnel = 0.02 + 0.98 * pow(1.0 - viewCosine, 5.0);
        float surfaceDistance = distance(cameraPosition, vWorldPosition);
        float fogTransmission = exp(-0.00002401 * surfaceDistance * surfaceDistance);
        float distanceFade = smoothstep(0.11, 0.96, fogTransmission);
        float ceilingLight = causticContrast * underside * distanceFade * edge;
        float overheadGlow = pow(max(0.0, 1.0 - length(vUv - 0.5) * 1.34), 1.7)
          * underside * distanceFade;
        vec3 water = mix(
          vec3(0.016, 0.12, 0.17),
          vec3(0.08, 0.36, 0.42),
          glint * 0.22
        );
        water += vec3(0.24, 0.76, 0.78) * ceilingLight * 1.05;
        water += vec3(0.055, 0.25, 0.30) * undersideGlow * distanceFade * 0.38;
        water += vec3(0.05, 0.34, 0.43) * overheadGlow * 0.32;
        water += vec3(0.09, 0.34, 0.40) * fresnel * edge * 0.30;
        water = min(water, vec3(0.72, 0.92, 0.92));
        float alpha = (
          0.105
          + glint * 0.035
          + ceilingLight * 0.24
          + overheadGlow * 0.045
          + undersideGlow * 0.035
          + fresnel * 0.08
        ) * edge;
        alpha = min(alpha, 0.56);
        gl_FragColor = vec4(water, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: true,
  });
  const mesh = new THREE.Mesh(makeSurfaceGeometry(), material);
  mesh.name = "OCEAN_VFX__SURFACE_CANOPY";
  mesh.position.y = SURFACE_CANOPY_Y;
  mesh.frustumCulled = false;
  mesh.renderOrder = -20;
  mesh.userData.runtimeInternal = true;
  return mesh;
}

function makeShaftGeometry(count = 22) {
  const random = randomFactory(0x0cea5eed);
  const positions = [];
  const uvs = [];
  const phases = [];
  const strengths = [];
  const indices = [];
  const quad = (cx, cz, bottom, top, lower, upper, axis, phase, strength) => {
    const base = positions.length / 3;
    const dx = axis === 0 ? 1 : 0;
    const dz = axis === 0 ? 0 : 1;
    positions.push(
      cx - dx * upper, top, cz - dz * upper,
      cx + dx * upper, top, cz + dz * upper,
      cx - dx * lower, bottom, cz - dz * lower,
      cx + dx * lower, bottom, cz + dz * lower,
    );
    uvs.push(0, 1, 1, 1, 0, 0, 1, 0);
    phases.push(phase, phase, phase, phase);
    strengths.push(strength, strength, strength, strength);
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  };
  for (let i = 0; i < count; i += 1) {
    const angle = random() * TAU;
    const radius = 14 + Math.pow(random(), 0.78) * 118;
    const cx = Math.cos(angle) * radius;
    const cz = Math.sin(angle) * radius;
    const top = 45 + random() * 2;
    const bottom = -18 + random() * 24;
    const upper = 0.24 + random() * 0.78;
    const lower = 2.8 + random() * 7.8;
    const phase = random() * TAU;
    const strength = 0.52 + random() * 0.62;
    quad(cx, cz, bottom, top, lower, upper, 0, phase, strength);
    quad(cx, cz, bottom, top, lower, upper, 1, phase, strength);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("aPhase", new THREE.Float32BufferAttribute(phases, 1));
  geometry.setAttribute("aStrength", new THREE.Float32BufferAttribute(strengths, 1));
  geometry.setIndex(indices);
  return geometry;
}

function makeShafts(timeUniform, count = 22) {
  const material = new THREE.ShaderMaterial({
    name: "OCEAN_VFX__LIGHT_SHAFTS_MATERIAL",
    uniforms: { uTime: timeUniform },
    vertexShader: `
      uniform float uTime;
      attribute float aPhase;
      attribute float aStrength;
      varying vec2 vUv;
      varying float vPulse;
      varying float vPhase;
      varying float vViewDepth;
      void main() {
        vUv = uv;
        vPhase = aPhase;
        vPulse = aStrength * (0.80 + 0.20 * sin(uTime * 0.27 + aPhase));
        vec3 p = position;
        p.x += sin(uTime * 0.105 + aPhase + p.y * 0.025) * (1.0 - uv.y) * 1.15;
        p.z += cos(uTime * 0.087 + aPhase + p.y * 0.021) * (1.0 - uv.y) * 1.15;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vViewDepth = max(0.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying float vPulse;
      varying float vPhase;
      varying float vViewDepth;
      void main() {
        float center = pow(max(0.0, 1.0 - abs(vUv.x * 2.0 - 1.0)), 2.1);
        float capFade = smoothstep(0.0, 0.12, vUv.y)
          * (1.0 - smoothstep(0.94, 1.0, vUv.y));
        float downwardLoss = 0.24 + 0.76 * pow(vUv.y, 1.25);
        float waterNoise = 0.82 + 0.18 * sin(vUv.y * 19.0 + vPhase * 1.7 - uTime * 0.22);
        float distanceTransmission = exp(-0.000035 * vViewDepth * vViewDepth);
        float alpha = center * capFade * downwardLoss * waterNoise
          * distanceTransmission * vPulse * 0.066;
        gl_FragColor = vec4(0.28, 0.81, 0.90, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: true,
  });
  const mesh = new THREE.Mesh(makeShaftGeometry(count), material);
  mesh.name = "OCEAN_VFX__VOLUMETRIC_SHAFTS";
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.userData.runtimeInternal = true;
  return mesh;
}

function makePointField({ count, seed, radius, height, attributes = {} }) {
  const random = randomFactory(seed);
  const positions = new Float32Array(count * 3);
  const result = Object.fromEntries(Object.keys(attributes).map((name) => [name, new Float32Array(count)]));
  for (let i = 0; i < count; i += 1) {
    const angle = random() * TAU;
    const distance = Math.pow(random(), 0.62) * radius;
    positions[i * 3] = Math.cos(angle) * distance;
    positions[i * 3 + 1] = (random() - 0.5) * height;
    positions[i * 3 + 2] = Math.sin(angle) * distance;
    for (const [name, range] of Object.entries(attributes)) {
      result[name][i] = range[0] + random() * (range[1] - range[0]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  for (const [name, values] of Object.entries(result)) {
    geometry.setAttribute(name, new THREE.BufferAttribute(values, 1));
  }
  return geometry;
}

function makeBubbleField(texture, uniforms, count = 230) {
  const geometry = makePointField({
    count,
    seed: 0xbabb1e5,
    radius: 86,
    height: 58,
    attributes: { aRise: [0.12, 0.74], aScale: [0.055, 0.43], aPhase: [0, TAU] },
  });
  const material = new THREE.ShaderMaterial({
    name: "OCEAN_VFX__BUBBLE_MATERIAL",
    uniforms: {
      uTime: uniforms.time,
      uMap: { value: texture },
      uViewportScale: uniforms.viewportScale,
      uFogColor: { value: EXTERIOR_FOG.clone() },
      uFogDensity: { value: EXTERIOR_DENSITY },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uViewportScale;
      attribute float aRise;
      attribute float aScale;
      attribute float aPhase;
      varying float vFade;
      varying float vDepth;
      void main() {
        vec3 p = position;
        p.y = mod(p.y + 29.0 + uTime * aRise, 58.0) - 29.0;
        p.x += sin(uTime * 0.45 + aPhase + p.y * 0.10) * 0.42;
        p.z += cos(uTime * 0.34 + aPhase + p.y * 0.08) * 0.31;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aScale * uViewportScale / max(1.0, -mv.z), 1.2, 23.0);
        vFade = smoothstep(0.0, 5.0, 29.0 - abs(p.y));
        vDepth = max(0.0, -mv.z);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying float vFade;
      varying float vDepth;
      void main() {
        vec4 texel = texture2D(uMap, gl_PointCoord);
        if (texel.a < 0.025) discard;
        float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
        float rim = smoothstep(0.16, 0.72, texel.r);
        vec3 color = mix(uFogColor, vec3(0.64, 0.94, 1.0), rim);
        float alpha = texel.a * vFade * (1.0 - fog * 0.76) * 0.43;
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: true,
  });
  const points = new THREE.Points(geometry, material);
  points.name = "OCEAN_VFX__BUBBLE_FIELD";
  points.frustumCulled = false;
  points.renderOrder = 4;
  points.userData.runtimeInternal = true;
  return points;
}

function makeMarineSnow(uniforms, count = 960) {
  const geometry = makePointField({
    count,
    seed: 0x5ea5a17,
    radius: 96,
    height: 62,
    attributes: {
      aScale: [0.012, 0.112],
      aPhase: [0, TAU],
      aKind: [0, 1],
      aBrightness: [0.58, 1],
    },
  });
  const material = new THREE.ShaderMaterial({
    name: "OCEAN_VFX__MARINE_SNOW_MATERIAL",
    uniforms: { uTime: uniforms.time, uViewportScale: uniforms.viewportScale },
    vertexShader: `
      uniform float uTime;
      uniform float uViewportScale;
      attribute float aScale;
      attribute float aPhase;
      attribute float aKind;
      attribute float aBrightness;
      varying float vAlpha;
      varying float vKind;
      varying float vTwinkle;
      void main() {
        vec3 p = position;
        float plankton = smoothstep(0.68, 0.94, aKind);
        float driftRate = mix(0.022 + aScale * 0.18, -0.010, plankton);
        p.y = mod(p.y + 31.0 - uTime * driftRate, 62.0) - 31.0;
        p.x += sin(uTime * mix(0.105, 0.17, plankton) + aPhase + p.y * 0.055) * mix(0.88, 1.34, plankton);
        p.z += cos(uTime * 0.083 + aPhase * 1.13 + p.x * 0.035) * mix(0.42, 0.74, plankton);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float sizeBoost = mix(0.74, 1.72, plankton);
        gl_PointSize = clamp(aScale * sizeBoost * uViewportScale / max(1.0, -mv.z), 0.72, 5.8);
        float depthFade = 1.0 - smoothstep(38.0, 106.0, max(0.0, -mv.z));
        vAlpha = aBrightness * depthFade * mix(0.24, 0.39, plankton);
        vKind = plankton;
        vTwinkle = 0.72 + 0.28 * sin(uTime * (0.65 + aKind * 1.1) + aPhase);
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      varying float vKind;
      varying float vTwinkle;
      void main() {
        float radial = length(gl_PointCoord - 0.5);
        float halo = smoothstep(0.50, 0.08, radial);
        float core = smoothstep(0.20, 0.0, radial);
        vec3 snowColor = vec3(0.54, 0.79, 0.82);
        vec3 planktonColor = mix(vec3(0.18, 0.72, 0.78), vec3(0.48, 0.92, 0.72), vTwinkle);
        vec3 color = mix(snowColor, planktonColor, vKind);
        float alpha = (halo + core * vKind * 0.38) * vAlpha * mix(1.0, vTwinkle, vKind);
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: true,
  });
  const points = new THREE.Points(geometry, material);
  points.name = "OCEAN_VFX__MARINE_SNOW";
  points.frustumCulled = false;
  points.renderOrder = 3;
  points.userData.runtimeInternal = true;
  return points;
}

function makeFishSchool(texture, index, uniforms) {
  const random = randomFactory(0xf150000 + index * 7919);
  const distanceBand = index / Math.max(1, FISH_FILES.length - 1);
  const count = 9 + Math.floor(random() * 6) + Math.floor(distanceBand * 8);
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const phases = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    // A soft, irregular ellipsoid reads as a living school from every view.
    // The old symmetric V formation collapsed into long intersecting lines in
    // perspective, which made the point sprites look like large black crosses.
    const longitudinal = (random() + random() + random() - 1.5)
      * (7.8 + distanceBand * 5.2);
    const vertical = (random() + random() - 1)
      * (2.4 + distanceBand * 1.8);
    const lateral = (random() + random() - 1)
      * (4.2 + distanceBand * 3.2);
    positions[i * 3] = longitudinal;
    positions[i * 3 + 1] = vertical + Math.sin(longitudinal * 0.73) * 0.22;
    positions[i * 3 + 2] = lateral;
    scales[i] = (0.62 + random() * 0.64) * (1.0 - distanceBand * 0.22);
    phases[i] = random() * TAU;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aScale", new THREE.BufferAttribute(scales, 1));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  const direction = index % 2 === 0 ? 1 : -1;
  const material = new THREE.ShaderMaterial({
    name: `OCEAN_VFX__FISH_SCHOOL_${index}_MATERIAL`,
    uniforms: {
      uTime: uniforms.time,
      uMap: { value: texture },
      uViewportScale: uniforms.viewportScale,
      uFlip: { value: direction < 0 ? 1 : 0 },
      uOpacity: { value: 0.62 - Math.min(index, 5) * 0.047 },
      uFogColor: { value: EXTERIOR_FOG.clone() },
      uFogDensity: { value: EXTERIOR_DENSITY },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uViewportScale;
      attribute float aScale;
      attribute float aPhase;
      varying float vDepth;
      varying float vPulse;
      void main() {
        vec3 p = position;
        p.y += sin(uTime * 0.92 + aPhase + p.x * 0.17) * 0.17;
        p.z += cos(uTime * 0.61 + aPhase) * 0.16;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aScale * uViewportScale / max(1.0, -mv.z), 2.0, 72.0);
        vDepth = max(0.0, -mv.z);
        vPulse = 0.88 + 0.12 * sin(uTime * 0.83 + aPhase);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uFlip;
      uniform float uOpacity;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying float vDepth;
      varying float vPulse;
      void main() {
        vec2 fishUv = gl_PointCoord;
        if (uFlip > 0.5) fishUv.x = 1.0 - fishUv.x;
        vec4 texel = texture2D(uMap, fishUv);
        if (texel.a < 0.08) discard;
        float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
        float distanceVisibility = 1.0 - smoothstep(58.0, 112.0, vDepth);
        float colorCoverage = smoothstep(
          0.018,
          0.105,
          dot(texel.rgb, vec3(0.2126, 0.7152, 0.0722))
        );
        float redAbsorption = exp(-vDepth * 0.009);
        vec3 spectralTint = vec3(0.62 + redAbsorption * 0.38, 0.94, 0.98);
        vec3 foggedWater = max(uFogColor, vec3(0.032, 0.18, 0.22));
        vec3 color = mix(texel.rgb * spectralTint * vPulse, foggedWater, fog * 0.36);
        float alpha = texel.a * colorCoverage * uOpacity
          * distanceVisibility * (1.0 - fog * 0.62);
        if (alpha < 0.012) discard;
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: true,
  });
  const points = new THREE.Points(geometry, material);
  points.name = `OCEAN_VFX__FISH_SCHOOL_${index + 1}`;
  points.frustumCulled = false;
  points.renderOrder = 2;
  points.userData.runtimeInternal = true;
  const originAngle = index / Math.max(1, FISH_FILES.length) * TAU
    + (random() - 0.5) * 0.48;
  const originRadius = 24 + (index % 3) * 27 + random() * 19;
  points.userData.oceanSchool = {
    direction,
    originX: Math.cos(originAngle) * originRadius,
    originY: -1 + random() * 20,
    originZ: Math.sin(originAngle) * originRadius,
    routeRadius: 13 + random() * 18,
    routeDepth: 5 + random() * 10,
    routeSpeed: 0.026 + random() * 0.022,
    routePhase: random() * TAU,
    verticalSway: 0.8 + random() * 2.2,
  };
  return points;
}

function disposeTree(root) {
  root.traverse((object) => {
    object.geometry?.dispose?.();
    if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose?.());
    else object.material?.dispose?.();
  });
  root.removeFromParent();
}

export class OceanEnvironment {
  constructor({ scene, camera, renderer, quality = 1, anisotropyCap = 4 }) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.quality = THREE.MathUtils.clamp(Number(quality) || 1, 0.35, 1);
    this.anisotropyCap = Math.max(1, Number(anisotropyCap) || 4);
    this.loader = new THREE.TextureLoader();
    this.root = new THREE.Group();
    this.root.name = "OCEAN_VFX__ROOT";
    this.root.userData.runtimeInternal = true;
    this.root.visible = false;
    this.scene.add(this.root);
    this.uniforms = {
      time: { value: 0 },
      viewportScale: { value: Math.max(360, renderer.domElement.height * 0.48) },
    };
    this.fishTextures = [];
    this.schools = [];
    this.causticPatches = [];
    this.hiddenAuthoredSurfaces = new Map();
    this.loaded = false;
    this.exterior = false;
    this.disposed = false;
    this.lastViewportHeight = 0;
    this.builtQuality = this.quality;
  }

  async load() {
    if (this.loaded || this.disposed) return;
    const anisotropy = Math.min(this.anisotropyCap, this.renderer.capabilities.getMaxAnisotropy());
    const shaftCount = Math.round(9 + this.quality * 13);
    const bubbleCount = Math.round(60 + this.quality * 170);
    const snowCount = Math.round(300 + this.quality * 660);
    const fishFileCount = this.quality < 0.55 ? 2 : this.quality < 0.86 ? 4 : FISH_FILES.length;
    const linear = (texture, colorSpace = THREE.SRGBColorSpace) => {
      texture.colorSpace = colorSpace;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = anisotropy;
    };
    const [background, caustics, bubbles, ...fish] = await Promise.all([
      loadTexture(this.loader, "./assets/runtime/ocean/ocean_skybox_4k.webp", (texture) => {
        linear(texture);
        texture.mapping = THREE.EquirectangularReflectionMapping;
      }),
      loadTexture(this.loader, "./assets/runtime/ocean/caustics_atlas_16f.png", (texture) => {
        linear(texture, THREE.NoColorSpace);
        texture.wrapS = THREE.ClampToEdgeWrapping;
        texture.wrapT = THREE.ClampToEdgeWrapping;
      }),
      loadTexture(this.loader, "./assets/runtime/ocean/bubble_particle.png", linear),
      ...FISH_FILES.slice(0, fishFileCount).map((file) => loadTexture(
        this.loader,
        `./assets/runtime/ocean/${file}`,
        linear,
      )),
    ]);
    if (this.disposed) {
      [background, caustics, bubbles, ...fish].filter(Boolean).forEach((texture) => texture.dispose());
      return;
    }
    this.backgroundTexture = background;
    this.causticsTexture = caustics;
    this.bubbleTexture = bubbles;
    this.fishTextures = fish.filter(Boolean);
    this.surface = makeSurface(this.uniforms.time, this.causticsTexture);
    this.shafts = makeShafts(this.uniforms.time, shaftCount);
    this.snow = makeMarineSnow(this.uniforms, snowCount);
    this.root.add(this.surface, this.shafts, this.snow);
    if (bubbles) {
      this.bubbles = makeBubbleField(bubbles, this.uniforms, bubbleCount);
      this.root.add(this.bubbles);
    }
    this.schools = this.fishTextures.map((texture, index) => makeFishSchool(texture, index, this.uniforms));
    this.schools.forEach((school) => this.root.add(school));
    this.loaded = true;
    this.builtQuality = this.quality;
    this.setQuality(this.quality);
    this.root.visible = this.exterior;
    this.applyAtmosphere();
  }

  setQuality(quality) {
    this.quality = THREE.MathUtils.clamp(Number(quality) || 1, 0.35, 1);
    if (!this.loaded) return;
    const ratio = THREE.MathUtils.clamp(this.quality / Math.max(0.35, this.builtQuality), 0.2, 1);
    const setPointBudget = (points) => {
      const count = points?.geometry?.getAttribute?.("position")?.count ?? 0;
      if (count) points.geometry.setDrawRange(0, Math.max(1, Math.floor(count * ratio)));
    };
    setPointBudget(this.snow);
    setPointBudget(this.bubbles);
    const shaftIndices = this.shafts?.geometry?.index?.count ?? 0;
    if (shaftIndices) {
      const count = Math.max(12, Math.floor((shaftIndices * ratio) / 12) * 12);
      this.shafts.geometry.setDrawRange(0, count);
    }
    const schoolLimit = this.quality < 0.55 ? 2 : this.quality < 0.86 ? 4 : this.schools.length;
    this.schools.forEach((school, index) => { school.visible = index < schoolLimit; });
  }

  switchLevel({ exterior, root = null } = {}) {
    if (this.disposed) return;
    this.clearCaustics();
    this.exterior = Boolean(exterior);
    this.root.visible = this.exterior && this.loaded;
    if (this.exterior && root) {
      this.hideAuthoredSurfaces(root);
      if (this.causticsTexture) this.patchCaustics(root);
    }
    this.applyAtmosphere();
  }

  hideAuthoredSurfaces(root) {
    root.traverse((object) => {
      const semantic = String(object.userData?.semantic ?? "").trim().toLowerCase();
      if (object.name !== "OCEAN__WATER_SURFACE" && semantic !== "ocean_surface") return;
      if (!this.hiddenAuthoredSurfaces.has(object)) {
        this.hiddenAuthoredSurfaces.set(object, object.visible);
      }
      object.visible = false;
    });
  }

  restoreAuthoredSurfaces() {
    for (const [object, visible] of this.hiddenAuthoredSurfaces) object.visible = visible;
    this.hiddenAuthoredSurfaces.clear();
  }

  applyAtmosphere() {
    if (this.disposed) return;
    const color = this.exterior ? EXTERIOR_FOG : INTERIOR_FOG;
    const density = this.exterior ? EXTERIOR_DENSITY : INTERIOR_DENSITY;
    this.scene.fog ??= new THREE.FogExp2(color, density);
    this.scene.fog.color.copy(color);
    this.scene.fog.density = density;
    this.scene.environment = this.exterior && this.backgroundTexture ? this.backgroundTexture : null;
    this.scene.environmentIntensity = this.exterior && this.backgroundTexture ? 0.56 : 1;
    this.scene.background = this.exterior && this.backgroundTexture ? this.backgroundTexture : color;
    this.scene.backgroundIntensity = this.exterior && this.backgroundTexture ? 0.72 : 1;
    this.scene.backgroundBlurriness = this.exterior && this.backgroundTexture ? 0.045 : 0;
  }

  patchCaustics(root) {
    const materials = new Set();
    root.traverse((object) => {
      if (!object.isMesh) return;
      const candidates = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of candidates) {
        if (!material || materials.has(material)) continue;
        if (!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial) continue;
        if (material.transparent && material.opacity < 0.88) continue;
        materials.add(material);
      }
    });

    for (const material of materials) {
      const originalCompile = material.onBeforeCompile;
      const originalCacheKey = material.customProgramCacheKey;
      material.onBeforeCompile = (shader, renderer) => {
        originalCompile?.call(material, shader, renderer);
        shader.uniforms.uOceanTime = this.uniforms.time;
        shader.uniforms.uOceanCaustics = { value: this.causticsTexture };
        shader.uniforms.uOceanFogColor = { value: EXTERIOR_FOG };
        shader.uniforms.uOceanSurfaceY = { value: SURFACE_CANOPY_Y };
        shader.vertexShader = shader.vertexShader.replace(
          "#include <common>",
          `#include <common>
          varying vec3 vOceanWorldPosition;
          varying vec3 vOceanWorldNormal;`,
        ).replace(
          "#include <defaultnormal_vertex>",
          `#include <defaultnormal_vertex>
          vOceanWorldNormal = normalize(inverseTransformDirection(transformedNormal, viewMatrix));`,
        ).replace(
          "#include <project_vertex>",
          `#include <project_vertex>
          vOceanWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
        );
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <common>",
          `#include <common>
          uniform float uOceanTime;
          uniform sampler2D uOceanCaustics;
          uniform vec3 uOceanFogColor;
          uniform float uOceanSurfaceY;
          varying vec3 vOceanWorldPosition;
          varying vec3 vOceanWorldNormal;
          float oceanFrame(vec2 p, float frame) {
            vec2 cell = vec2(mod(frame, 4.0), floor(frame * 0.25));
            vec2 safeUv = fract(p) * 0.235 + vec2(0.0075);
            return texture2D(uOceanCaustics, safeUv + cell * 0.25).r;
          }
          float oceanPattern(vec2 p) {
            float sequence = mod(uOceanTime * 5.5, 16.0);
            float a = floor(sequence);
            float b = mod(a + 1.0, 16.0);
            return mix(oceanFrame(p, a), oceanFrame(p, b), smoothstep(0.0, 1.0, fract(sequence)));
          }`,
        ).replace(
          "#include <opaque_fragment>",
          `vec3 oceanNormal = normalize(vOceanWorldNormal);
          float oceanPathLength = distance(cameraPosition, vOceanWorldPosition);
          float oceanWaterDepth = max(0.0, uOceanSurfaceY - vOceanWorldPosition.y);
          vec3 oceanSpectralTransmission = exp(
            -vec3(0.0090, 0.0026, 0.00135) * min(oceanPathLength, 150.0)
          );
          float oceanDepthWeight = smoothstep(4.0, 58.0, oceanWaterDepth);
          outgoingLight *= mix(
            vec3(1.0),
            oceanSpectralTransmission,
            0.38 + oceanDepthWeight * 0.16
          );
          float oceanDistanceHaze = 1.0 - exp(-oceanPathLength * 0.0062);
          outgoingLight = mix(
            outgoingLight,
            uOceanFogColor * vec3(0.88, 1.10, 1.16),
            oceanDistanceHaze * (0.055 + oceanDepthWeight * 0.055)
          );
          if (oceanNormal.y >= -0.24) {
            float oceanGroundFacing = mix(
              0.30,
              1.0,
              smoothstep(-0.18, 0.86, oceanNormal.y)
            );
            vec2 oceanUvA = vOceanWorldPosition.xz * 0.048 + vec2(uOceanTime * 0.009, -uOceanTime * 0.006);
            vec2 oceanUvB = mat2(0.8, -0.6, 0.6, 0.8)
              * (vOceanWorldPosition.xz * 0.073) - vec2(uOceanTime * 0.004, uOceanTime * 0.008);
            float oceanGroundLight = oceanPattern(oceanUvA) * 0.72 + oceanPattern(oceanUvB) * 0.38;
            float oceanFilament = pow(
              0.5 + 0.5 * sin(
                vOceanWorldPosition.x * 0.112
                + vOceanWorldPosition.z * 0.083
                + sin(vOceanWorldPosition.z * 0.041 + uOceanTime * 0.20) * 2.15
                + uOceanTime * 0.27
              ),
              7.0
            );
            float oceanGroundSoft = smoothstep(0.34, 0.82, oceanGroundLight) * 0.22;
            float oceanGroundCore = smoothstep(0.52, 0.93, oceanGroundLight);
            oceanGroundLight = (
              oceanGroundSoft + oceanGroundCore + oceanFilament * 0.24
            ) * oceanGroundFacing;
            float oceanDepthTransmission = exp(-oceanWaterDepth * 0.0082);
            float oceanRangeFade = 1.0 - smoothstep(62.0, 148.0, oceanPathLength);
            outgoingLight += vec3(0.22, 0.72, 0.75)
              * oceanGroundLight * oceanDepthTransmission * oceanRangeFade * 0.64;
          } else {
            float oceanCeilingFacing = smoothstep(0.18, 0.88, -oceanNormal.y);
            if (oceanCeilingFacing > 0.001) {
              vec2 oceanCeilingUvA = mat2(0.94, 0.342, -0.342, 0.94)
                * (vOceanWorldPosition.xz * 0.022) + vec2(uOceanTime * 0.0035, uOceanTime * 0.0022);
              vec2 oceanCeilingUvB = mat2(0.643, -0.766, 0.766, 0.643)
                * (vOceanWorldPosition.xz * 0.034) - vec2(uOceanTime * 0.0022, uOceanTime * 0.0038);
              float oceanCeilingLight = oceanPattern(oceanCeilingUvA) * 0.66
                + oceanPattern(oceanCeilingUvB) * 0.30;
              oceanCeilingLight = smoothstep(0.34, 0.92, oceanCeilingLight) * oceanCeilingFacing;
              float oceanBounceFade = 1.0 - smoothstep(18.0, 48.0, vOceanWorldPosition.y);
              float oceanRangeFade = 1.0 - smoothstep(48.0, 126.0, oceanPathLength);
              outgoingLight += vec3(0.11, 0.39, 0.43)
                * oceanCeilingLight * oceanBounceFade * oceanRangeFade * 0.21;
            }
          }
          #include <opaque_fragment>`,
        );
      };
      material.customProgramCacheKey = () => `${originalCacheKey?.call(material) ?? ""}|ocean-caustics-v6-fine-spectral-volume`;
      material.needsUpdate = true;
      this.causticPatches.push({ material, originalCompile, originalCacheKey });
    }
  }

  clearCaustics() {
    for (const patch of this.causticPatches) {
      patch.material.onBeforeCompile = patch.originalCompile;
      patch.material.customProgramCacheKey = patch.originalCacheKey;
      patch.material.needsUpdate = true;
    }
    this.causticPatches.length = 0;
    this.restoreAuthoredSurfaces();
  }

  update(timeSeconds, _dt, cameraPosition = this.camera.position) {
    if (!this.loaded || !this.exterior || this.disposed) return;
    this.uniforms.time.value = timeSeconds;
    const viewportHeight = this.renderer.domElement.height;
    if (viewportHeight !== this.lastViewportHeight) {
      this.lastViewportHeight = viewportHeight;
      this.uniforms.viewportScale.value = Math.max(360, viewportHeight * 0.48);
    }
    this.surface.position.x = cameraPosition.x;
    this.surface.position.z = cameraPosition.z;
    this.shafts.position.x = cameraPosition.x + Math.sin(timeSeconds * 0.035) * 4.2;
    this.shafts.position.z = cameraPosition.z + Math.cos(timeSeconds * 0.029) * 3.6;
    this.snow.position.set(
      cameraPosition.x + Math.sin(timeSeconds * 0.052) * 1.8,
      cameraPosition.y + Math.sin(timeSeconds * 0.031) * 0.38,
      cameraPosition.z + Math.cos(timeSeconds * 0.047) * 1.4,
    );
    this.bubbles?.position.set(
      cameraPosition.x + Math.sin(timeSeconds * 0.077) * 2.6,
      cameraPosition.y - 1.5,
      cameraPosition.z + Math.cos(timeSeconds * 0.064) * 2.1,
    );
    // Fish are world-space wildlife. They must not inherit cameraPosition:
    // camera-relative schools keep the exact player's speed and screen-space
    // distance, so their formations look like artifacts attached to the view.
    for (const school of this.schools) {
      const data = school.userData.oceanSchool;
      const routePhase = timeSeconds * data.routeSpeed + data.routePhase;
      const heading = Math.cos(routePhase) * data.direction;
      school.position.set(
        data.originX + Math.sin(routePhase) * data.routeRadius * data.direction,
        data.originY + Math.sin(routePhase * 1.37 + data.routePhase) * data.verticalSway,
        data.originZ + Math.cos(routePhase * 0.81) * data.routeDepth,
      );
      school.material.uniforms.uFlip.value = heading < 0 ? 1 : 0;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearCaustics();
    disposeTree(this.root);
    const textures = [this.backgroundTexture, this.causticsTexture, this.bubbleTexture, ...this.fishTextures];
    new Set(textures.filter(Boolean)).forEach((texture) => texture.dispose());
    this.scene.background = INTERIOR_FOG;
    this.scene.environment = null;
  }
}
