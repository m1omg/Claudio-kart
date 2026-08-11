import * as THREE from 'three';

/* Gradient sky dome + sun disc + optional starfield.
   One shader, no cubemap downloads, and it reads far better than a flat
   background colour because the horizon glow matches the scene fog. */

const VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */`
uniform vec3 uTop, uHorizon, uGround, uSunColor, uSunDir;
uniform float uSunSize, uSunIntensity, uStars, uTime;
varying vec3 vDir;

float hash(vec3 p){ p = fract(p*0.3183099+vec3(0.1,0.2,0.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }

void main(){
  vec3 d = normalize(vDir);
  float h = d.y;

  // Sky body: ground haze -> horizon glow -> zenith.
  float up = smoothstep(-0.02, 0.42, h);
  vec3 col = mix(uHorizon, uTop, pow(up, 0.72));
  col = mix(uGround, col, smoothstep(-0.14, 0.015, h));

  // Horizon bloom band.
  float band = exp(-abs(h) * 11.0);
  col += uHorizon * band * 0.28;

  // Sun disc + halo.
  float ca = dot(d, normalize(uSunDir));
  float disc = smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.45, ca);
  float halo = pow(max(ca, 0.0), 180.0) * 0.55 + pow(max(ca, 0.0), 12.0) * 0.14;
  col += uSunColor * (disc * uSunIntensity + halo * uSunIntensity);

  // Stars (night themes only).
  if (uStars > 0.5 && h > -0.05) {
    vec3 g = floor(d * 260.0);
    float s = hash(g);
    float star = smoothstep(0.9975, 1.0, s);
    float tw = 0.65 + 0.35 * sin(uTime * 2.4 + s * 90.0);
    col += vec3(0.85, 0.92, 1.0) * star * tw * smoothstep(0.0, 0.25, h);
  }

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function makeSky(theme, sunDir) {
  const geo = new THREE.SphereGeometry(1, 48, 32);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(theme.sky.top) },
      uHorizon: { value: new THREE.Color(theme.sky.horizon) },
      uGround: { value: new THREE.Color(theme.sky.ground) },
      uSunColor: { value: new THREE.Color(theme.sky.sunColor) },
      uSunDir: { value: sunDir.clone() },
      uSunSize: { value: theme.night ? 0.004 : 0.010 },
      uSunIntensity: { value: theme.night ? 0.7 : 1.6 },
      uStars: { value: theme.stars || theme.night ? 1 : 0 },
      uTime: { value: 0 },
    },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(500);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();            // matrixAutoUpdate is off, so bake it once
  mesh.userData.isSky = true;
  return mesh;
}
