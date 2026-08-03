import * as THREE from "three";

const EXTERIOR_FOG = new THREE.Color(0x063c49);
const INTERIOR_FOG = new THREE.Color(0x071a20);
const EXTERIOR_DENSITY = 0.0049;
const INTERIOR_DENSITY = 0.023;
const SURFACE_CANOPY_Y = 42.15;
const TAU = Math.PI * 2;
const FAUNA_CLUSTER_COUNT = 36;
const FAUNA_PALETTE = Object.freeze([
  [0.08, 0.55, 0.72],
  [0.16, 0.69, 0.55],
  [0.75, 0.38, 0.18],
  [0.52, 0.31, 0.70],
  [0.16, 0.38, 0.54],
  [0.70, 0.67, 0.38],
]);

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

function makeProceduralBubbleField(uniforms, count = 690) {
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
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying float vFade;
      varying float vDepth;
      void main() {
        float radius = length(gl_PointCoord - 0.5);
        if (radius > 0.5) discard;
        float ring = smoothstep(0.49, 0.34, radius) - smoothstep(0.34, 0.21, radius);
        float highlight = smoothstep(0.17, 0.02, distance(gl_PointCoord, vec2(0.35, 0.34)));
        float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
        vec3 color = mix(uFogColor, vec3(0.64, 0.94, 1.0), ring + highlight);
        float alpha = (ring * 0.34 + highlight * 0.30) * vFade * (1.0 - fog * 0.76);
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

function makeMarineMicrofauna(uniforms, count = 2880) {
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
    name: "OCEAN_VFX__MICROFAUNA_MATERIAL",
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
  points.name = "OCEAN_VFX__MICROFAUNA_FIELD";
  points.frustumCulled = false;
  points.renderOrder = 3;
  points.userData.runtimeInternal = true;
  return points;
}

function makeFishBodyGeometry() {
  const positions = [
    1.10, 0, 0,
    0.34, 0.34, 0, 0.34, 0, 0.22, 0.34, -0.34, 0, 0.34, 0, -0.22,
    -0.45, 0.23, 0, -0.45, 0, 0.15, -0.45, -0.23, 0, -0.45, 0, -0.15,
    -0.72, 0, 0,
    -1.06, 0.43, 0, -1.06, -0.43, 0, -1.02, 0, 0.30, -1.02, 0, -0.30,
    -0.08, 0.59, 0, -0.05, -0.39, 0, -0.03, -0.03, 0.49, -0.03, -0.03, -0.49,
  ];
  const indices = [
    0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1,
    1, 5, 2, 2, 5, 6, 2, 6, 3, 3, 6, 7, 3, 7, 4, 4, 7, 8, 4, 8, 1, 1, 8, 5,
    5, 9, 6, 6, 9, 7, 7, 9, 8, 8, 9, 5,
    9, 10, 11, 9, 12, 13,
    1, 5, 14, 3, 15, 7, 2, 16, 6, 4, 8, 17,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeFaunaClusters(random) {
  const depthProfiles = [
    { y: -5, spread: 4.5 },
    { y: 8, spread: 6.5 },
    { y: 23, spread: 5.2 },
  ];
  const habitatHubs = [
    [0, 54],
    [-132, -104], [-58, -92], [18, -118], [96, -86], [148, -126],
    [-151, -8], [-76, 14], [2, -8], [73, 19], [146, 34],
    [-124, 104], [-42, 88], [28, 122], [102, 94], [157, 142],
  ];
  return Array.from({ length: FAUNA_CLUSTER_COUNT }, (_, index) => {
    // Every major habitat receives schools, while jitter, density and unequal
    // school volume keep the map from reading as an even placement grid.
    const hub = habitatHubs[index % habitatHubs.length];
    const depthIndex = index % 7 === 0 ? 2 : index % 3 === 0 ? 1 : 0;
    const depth = depthProfiles[depthIndex];
    return {
      x: hub[0] + (random() - 0.5) * 34,
      y: depth.y + (random() - 0.5) * depth.spread,
      z: hub[1] + (random() - 0.5) * 30,
      radius: 5 + random() * 13,
      routeDepth: 3 + random() * 10,
      speed: 0.045 + random() * 0.052,
      direction: index % 2 === 0 ? 1 : -1,
      verticalSway: 0.5 + random() * 2.4,
      density: 0.55 + Math.pow(random(), 0.55) * 1.45,
    };
  });
}

function makeBatchedFishFauna(uniforms, count = 600) {
  const random = randomFactory(0xfa0a2026);
  const base = makeFishBodyGeometry();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute("position", base.getAttribute("position"));
  geometry.setAttribute("normal", base.getAttribute("normal"));
  const clusters = makeFaunaClusters(random);
  const origins = new Float32Array(count * 3);
  const offsets = new Float32Array(count * 3);
  const routes = new Float32Array(count * 4);
  const profiles = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const phases = new Float32Array(count);

  for (let index = 0; index < count; index += 1) {
    const cluster = clusters[index % clusters.length];
    const palette = FAUNA_PALETTE[(index + Math.floor(random() * 3)) % FAUNA_PALETTE.length];
    const profileKind = index % 9 < 4 ? 0 : index % 9 < 7 ? 1 : 2;
    const longitudinal = (random() + random() + random() - 1.5) * (7.2 * cluster.density);
    const vertical = (random() + random() - 1) * (2.1 * cluster.density);
    const lateral = (random() + random() - 1) * (4.4 * cluster.density);
    origins.set([cluster.x, cluster.y, cluster.z], index * 3);
    offsets.set([longitudinal, vertical, lateral], index * 3);
    routes.set([cluster.radius, cluster.routeDepth, cluster.speed, cluster.direction], index * 4);
    profiles.set(
      profileKind === 0 ? [1.00, 1.00, 1.00]
        : profileKind === 1 ? [1.38, 0.67, 0.70]
          : [0.78, 1.18, 1.06],
      index * 3,
    );
    colors.set(palette.map((value) => value * (0.82 + random() * 0.28)), index * 3);
    scales[index] = 0.34 + Math.pow(random(), 0.72) * 0.78;
    phases[index] = random() * TAU;
  }

  geometry.setAttribute("aSchoolOrigin", new THREE.InstancedBufferAttribute(origins, 3));
  geometry.setAttribute("aSchoolOffset", new THREE.InstancedBufferAttribute(offsets, 3));
  geometry.setAttribute("aRoute", new THREE.InstancedBufferAttribute(routes, 4));
  geometry.setAttribute("aProfile", new THREE.InstancedBufferAttribute(profiles, 3));
  geometry.setAttribute("aTint", new THREE.InstancedBufferAttribute(colors, 3));
  geometry.setAttribute("aScale", new THREE.InstancedBufferAttribute(scales, 1));
  geometry.setAttribute("aPhase", new THREE.InstancedBufferAttribute(phases, 1));
  geometry.instanceCount = count;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), 285);
  base.dispose();

  const material = new THREE.ShaderMaterial({
    name: "OCEAN_FAUNA__BATCHED_FISH_MATERIAL",
    uniforms: {
      uTime: uniforms.time,
      uFogColor: { value: EXTERIOR_FOG.clone() },
      uFogDensity: { value: EXTERIOR_DENSITY },
    },
    vertexShader: `
      uniform float uTime;
      attribute vec3 aSchoolOrigin;
      attribute vec3 aSchoolOffset;
      attribute vec4 aRoute;
      attribute vec3 aProfile;
      attribute vec3 aTint;
      attribute float aScale;
      attribute float aPhase;
      varying vec3 vTint;
      varying vec3 vNormal;
      varying float vDepth;
      varying float vPulse;
      void main() {
        float routePhase = aPhase * 0.17 + uTime * aRoute.z * aRoute.w;
        vec2 tangent = normalize(vec2(
          cos(routePhase) * aRoute.x * aRoute.w,
          -sin(routePhase) * aRoute.y * aRoute.w
        ));
        float schoolTurn = routePhase * 0.31;
        mat2 schoolRotation = mat2(cos(schoolTurn), -sin(schoolTurn), sin(schoolTurn), cos(schoolTurn));
        vec2 schoolingOffset = schoolRotation * aSchoolOffset.xz;
        vec3 p = position * aProfile * aScale;
        float tailMask = 1.0 - smoothstep(-1.02, -0.30, p.x / max(0.24, aScale * aProfile.x));
        p.z += sin(uTime * (2.7 + aRoute.z * 8.0) + aPhase * 3.1 + p.x * 5.0)
          * tailMask * aScale * 0.16;
        vec3 worldPosition = aSchoolOrigin + vec3(
          sin(routePhase) * aRoute.x + schoolingOffset.x,
          sin(routePhase * 1.37 + aPhase) * (0.52 + abs(aSchoolOffset.y) * 0.16) + aSchoolOffset.y,
          cos(routePhase) * aRoute.y + schoolingOffset.y
        );
        worldPosition.x += tangent.x * p.x - tangent.y * p.z;
        worldPosition.z += tangent.y * p.x + tangent.x * p.z;
        worldPosition.y += p.y;
        vec3 scaledNormal = normalize(normal / max(aProfile, vec3(0.05)));
        vNormal = normalize(vec3(
          tangent.x * scaledNormal.x - tangent.y * scaledNormal.z,
          scaledNormal.y,
          tangent.y * scaledNormal.x + tangent.x * scaledNormal.z
        ));
        vec4 mv = viewMatrix * vec4(worldPosition, 1.0);
        gl_Position = projectionMatrix * mv;
        vDepth = max(0.0, -mv.z);
        vTint = aTint;
        vPulse = 0.91 + 0.09 * sin(uTime * 1.1 + aPhase);
      }
    `,
    fragmentShader: `
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vTint;
      varying vec3 vNormal;
      varying float vDepth;
      varying float vPulse;
      float faunaHash(vec2 value) {
        return fract(sin(dot(value, vec2(12.9898, 78.233))) * 43758.5453);
      }
      void main() {
        float distanceVisibility = 1.0 - smoothstep(112.0, 164.0, vDepth);
        if (faunaHash(floor(gl_FragCoord.xy)) > distanceVisibility) discard;
        vec3 normal = normalize(vNormal);
        float diffuse = 0.38 + max(0.0, dot(normal, normalize(vec3(-0.35, 0.82, 0.44)))) * 0.62;
        float rim = pow(1.0 - abs(normal.z), 2.2) * 0.18;
        float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
        float redAbsorption = exp(-vDepth * 0.008);
        vec3 spectralTint = vec3(0.70 + redAbsorption * 0.30, 0.97, 1.0);
        vec3 color = vTint * spectralTint * (diffuse + rim) * vPulse;
        color = mix(color, max(uFogColor, vec3(0.032, 0.18, 0.22)), fog * 0.66);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: true,
  });
  const fauna = new THREE.Mesh(geometry, material);
  fauna.name = "OCEAN_FAUNA__INSTANCED_FISH";
  fauna.frustumCulled = true;
  fauna.renderOrder = 1;
  fauna.userData.runtimeInternal = true;
  fauna.userData.capacity = count;
  fauna.userData.drawCalls = 1;
  fauna.userData.clusterCount = clusters.length;
  return fauna;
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
    this.fauna = null;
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
    // Counts are deliberately at least triple the former sprite populations.
    // They remain cheap because every category is one GPU batch and fish move
    // entirely in the vertex shader rather than through per-frame JS loops.
    const bubbleCount = Math.round(180 + this.quality * 510);
    const microfaunaCount = Math.round(900 + this.quality * 1980);
    const faunaCount = Math.round(240 + this.quality * 360);
    const linear = (texture, colorSpace = THREE.SRGBColorSpace) => {
      texture.colorSpace = colorSpace;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = anisotropy;
    };
    const [background, caustics] = await Promise.all([
      loadTexture(this.loader, "./assets/runtime/ocean/ocean_skybox_4k.webp", (texture) => {
        linear(texture);
        texture.mapping = THREE.EquirectangularReflectionMapping;
      }),
      loadTexture(this.loader, "./assets/runtime/ocean/caustics_atlas_16f.png", (texture) => {
        linear(texture, THREE.NoColorSpace);
        texture.wrapS = THREE.ClampToEdgeWrapping;
        texture.wrapT = THREE.ClampToEdgeWrapping;
      }),
    ]);
    if (this.disposed) {
      [background, caustics].filter(Boolean).forEach((texture) => texture.dispose());
      return;
    }
    this.backgroundTexture = background;
    this.causticsTexture = caustics;
    this.surface = makeSurface(this.uniforms.time, this.causticsTexture);
    this.shafts = makeShafts(this.uniforms.time, shaftCount);
    this.microfauna = makeMarineMicrofauna(this.uniforms, microfaunaCount);
    this.bubbles = makeProceduralBubbleField(this.uniforms, bubbleCount);
    this.fauna = makeBatchedFishFauna(this.uniforms, faunaCount);
    this.root.add(this.surface, this.shafts, this.microfauna, this.bubbles, this.fauna);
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
    setPointBudget(this.microfauna);
    setPointBudget(this.bubbles);
    const shaftIndices = this.shafts?.geometry?.index?.count ?? 0;
    if (shaftIndices) {
      const count = Math.max(12, Math.floor((shaftIndices * ratio) / 12) * 12);
      this.shafts.geometry.setDrawRange(0, count);
    }
    const faunaCapacity = this.fauna?.userData?.capacity ?? 0;
    if (faunaCapacity) {
      this.fauna.geometry.instanceCount = Math.max(120, Math.floor(faunaCapacity * ratio));
    }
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
    this.microfauna.position.set(
      cameraPosition.x + Math.sin(timeSeconds * 0.052) * 1.8,
      cameraPosition.y + Math.sin(timeSeconds * 0.031) * 0.38,
      cameraPosition.z + Math.cos(timeSeconds * 0.047) * 1.4,
    );
    this.bubbles?.position.set(
      cameraPosition.x + Math.sin(timeSeconds * 0.077) * 2.6,
      cameraPosition.y - 1.5,
      cameraPosition.z + Math.cos(timeSeconds * 0.064) * 2.1,
    );
    // The instanced fauna stays in world space. The shared time uniform moves
    // every school on the GPU without JS object traversal or allocations.
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearCaustics();
    disposeTree(this.root);
    const textures = [this.backgroundTexture, this.causticsTexture];
    new Set(textures.filter(Boolean)).forEach((texture) => texture.dispose());
    this.scene.background = INTERIOR_FOG;
    this.scene.environment = null;
  }
}
