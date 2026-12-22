import * as THREE from 'three';

export interface BuiltCloudDome {
  readonly mesh: THREE.Mesh;
  update: (dt: number, cameraPos: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * High-altitude Procedural Swiss Cumulus Cloud Dome rendered cleanly below `THREE.Sky`:
 * Soft sunlit white cloud wisps high overhead (`y > 1,100m`) that fade to 0 alpha near
 * the mountain horizon so they never clip or wash out distant snow peaks.
 */
export function createAlpineCloudDome(): BuiltCloudDome {
  const geo = new THREE.SphereGeometry(4100, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.46);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.42).normalize() },
      uSunColor: { value: new THREE.Color(0xfff5e4) },
      uTwilightFactor: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uTwilightFactor;
      varying vec3 vDir;

      float hash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm(vec2 p) {
        float s = 0.0;
        float a = 0.52;
        for (int i = 0; i < 5; i++) {
          s += a * noise(p);
          p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.06 + vec2(3.1, 1.7);
          a *= 0.5;
        }
        return s;
      }

      void main() {
        float elev = clamp(vDir.y, 0.0, 1.0);
        if (elev <= 0.06) discard;

        // Project onto overhead cloud plane with gentle wind drift
        vec2 uv = vDir.xz / (elev + 0.24) * 1.65 + vec2(uTime * 0.0035, uTime * 0.0018);
        float base = fbm(uv);
        float detail = fbm(uv * 2.6 - vec2(uTime * 0.002));
        float density = smoothstep(0.50, 0.78, base * 0.78 + detail * 0.28);

        // Fade softly near horizon so clouds sit crisply in the upper blue sky above the Alps
        float horizonFade = smoothstep(0.08, 0.26, elev);
        float alpha = density * horizonFade * 0.78;
        if (alpha <= 0.01) discard;

        float sunLit = clamp(dot(normalize(vDir), normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
        vec3 dayShadow = vec3(0.48, 0.62, 0.82);
        vec3 twilightShadow = vec3(0.08, 0.11, 0.24);
        vec3 shadowCol = mix(dayShadow, twilightShadow, uTwilightFactor);
        vec3 brightCol = mix(vec3(0.92, 0.94, 0.98), uSunColor, 0.52) * mix(1.0, 0.42, uTwilightFactor);
        vec3 cloudCol = mix(shadowCol, brightCol, smoothstep(0.25, 0.88, detail + sunLit * 0.35));

        gl_FragColor = vec4(cloudCol, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'SwissAlpineCloudDome';
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;

  return {
    mesh,
    update: (dt: number, cameraPos: THREE.Vector3) => {
      mat.uniforms.uTime.value += dt;
      mesh.position.set(cameraPos.x, 0, cameraPos.z);
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
