import * as THREE from 'three';

/* One pooled Points cloud for every effect in the race: drift smoke,
   boost sparks, dust, impact debris. Single draw call, fixed budget. */

const VERT = /* glsl */`
attribute float aSize;
attribute float aLife;
attribute vec3 aColor;
varying vec3 vColor;
varying float vLife;
uniform float uScale;
void main(){
  vColor = aColor; vLife = aLife;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.6), 1.0, 110.0);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */`
varying vec3 vColor;
varying float vLife;
void main(){
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d);
  if (r > 0.25) discard;
  float a = smoothstep(0.25, 0.02, r) * vLife;
  gl_FragColor = vec4(vColor, a);
}`;

export class Particles {
  constructor(scene, budget = 320) {
    this.max = budget;
    this.count = 0;
    this.pos = new Float32Array(budget * 3);
    this.vel = new Float32Array(budget * 3);
    this.col = new Float32Array(budget * 3);
    this.size = new Float32Array(budget);
    this.life = new Float32Array(budget);
    this.maxLife = new Float32Array(budget);
    this.drag = new Float32Array(budget);
    this.grav = new Float32Array(budget);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: { uScale: { value: 600 } },
    });
    this.additive = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 600 } },
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.geo = geo;
    this.scene = scene;
  }

  dispose() {
    this.scene.remove(this.points);
    this.geo.dispose();
    this.points.material.dispose();
    this.additive.dispose();
  }

  emit(p, v, color, size, life, opts = {}) {
    let i = this.count;
    if (i >= this.max) {
      // Recycle the oldest slot rather than dropping the effect entirely.
      i = this._rr = ((this._rr || 0) + 1) % this.max;
    } else {
      this.count++;
    }
    const i3 = i * 3;
    this.pos[i3] = p.x; this.pos[i3 + 1] = p.y; this.pos[i3 + 2] = p.z;
    this.vel[i3] = v.x; this.vel[i3 + 1] = v.y; this.vel[i3 + 2] = v.z;
    this.col[i3] = color.r; this.col[i3 + 1] = color.g; this.col[i3 + 2] = color.b;
    this.size[i] = size;
    this.life[i] = 1;
    this.maxLife[i] = life;
    this.drag[i] = opts.drag ?? 1.6;
    this.grav[i] = opts.grav ?? 0.4;
  }

  setViewport(height, fovRad) {
    // World-space radius -> pixels, so particles keep their size at any
    // resolution or field of view.
    const v = height / (2 * Math.tan(fovRad * 0.5));
    this.points.material.uniforms.uScale.value = v;
    this.additive.uniforms.uScale.value = v;
  }

  update(dt) {
    const n = this.count;
    for (let i = 0; i < n; i++) {
      if (this.life[i] <= 0) continue;
      const i3 = i * 3;
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= d;
      this.vel[i3 + 1] = this.vel[i3 + 1] * d + this.grav[i] * dt;
      this.vel[i3 + 2] *= d;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      this.life[i] -= dt / this.maxLife[i];
      if (this.life[i] < 0) {
        this.life[i] = 0;
        this.pos[i3 + 1] = -10000;
      }
    }
    this.geo.setDrawRange(0, n);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
  }
}
