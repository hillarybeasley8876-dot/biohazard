// src/effects/post-fx.js
// round-13 (art redo): two extra post-processing passes:
//
//   1. Vignette — darkens the edges of the screen
//      (center 1.0 → edge 0.55). Pure ShaderMaterial post-pass.
//
//   2. Low-HP blood overlay — a red alpha tint that pulses at
//      1.5 Hz. Driven by `setLowHP(0..1)`; 0 = no overlay, 1 = full
//      red (HP=0). Threshold of 30 HP → mapped to 1.0 at HP<=30.
//
// We expose TWO ShaderPasses because they need different uniforms
// and a clean separation is easier to wire into scene.js's
// EffectComposer. The vignette is a static visual effect (set
// once); the low-HP overlay is updated per-frame.

import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// ----- Vignette shader ------------------------------------------------------
// Darken the periphery, leave the center untouched. Cost: one extra
// pass with a few texture reads + a smoothstep.
// round-14: intensity reduced 0.45 → 0.25 (per spec). We drive the
// pass via a uniform so the value can be tuned at runtime from
// scene.js.
const VignetteShader = {
  uniforms: {
    tDiffuse:     { value: null },
    uIntensity:   { value: 0.25 },     // round-14: 0.45 → 0.25 (lighter vignette)
    uSmoothness:  { value: 0.55 },
    uOffset:      { value: 1.0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uIntensity;
    uniform float uSmoothness;
    uniform float uOffset;
    varying vec2 vUv;

    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // distance from center, normalized to [0..~1.0]
      vec2 d = vUv - 0.5;
      float r = length(d) * 1.41421356;
      // smoothstep: center (r<0.4) → 1.0 brightness, edge (r>1.0) → 0.55 brightness
      float vig = smoothstep(uOffset, uOffset - uSmoothness, r);
      // round-14: darken range scales with uIntensity (0=no darken,
      // 1=full 0.55..1.0 mix). At uIntensity=0.25, range becomes
      // 0.8875..1.0 — a much subtler vignette.
      float lo = mix(1.0, 0.55, uIntensity);
      float darken = mix(lo, 1.0, vig);
      gl_FragColor = vec4(c.rgb * darken, c.a);
    }
  `,
};

// ----- Color grade (round-14) ---------------------------------------------
// Hue-rotate +0.05 (warm bio-lab) and saturation +0.1. Implemented
// in HSL for clarity. Cost: one extra fragment pass.
const ColorGradeShader = {
  uniforms: {
    tDiffuse:        { value: null },
    uHueShift:       { value: 0.05 },    // 0..1 fraction of a full hue rotation
    uSatBoost:       { value: 0.1 },     // 0..1 additional saturation
    uWarmth:         { value: 0.06 },    // extra R, less B for the bio-lab amber tint
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uHueShift;
    uniform float uSatBoost;
    uniform float uWarmth;
    varying vec2 vUv;

    // RGB <-> HSL helpers (standard, with hue in [0,1])
    vec3 rgb2hsl(vec3 c) {
      float maxC = max(max(c.r, c.g), c.b);
      float minC = min(min(c.r, c.g), c.b);
      float l = (maxC + minC) * 0.5;
      float h = 0.0, s = 0.0;
      float d = maxC - minC;
      if (d > 0.00001) {
        s = l > 0.5 ? d / (2.0 - maxC - minC) : d / (maxC + minC);
        if (maxC == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
        else if (maxC == c.g) h = (c.b - c.r) / d + 2.0;
        else h = (c.r - c.g) / d + 4.0;
        h /= 6.0;
      }
      return vec3(h, s, l);
    }

    float hue2rgb(float p, float q, float t) {
      if (t < 0.0) t += 1.0;
      if (t > 1.0) t -= 1.0;
      if (t < 1.0/6.0) return p + (q - p) * 6.0 * t;
      if (t < 1.0/2.0) return q;
      if (t < 2.0/3.0) return p + (q - p) * (2.0/3.0 - t) * 6.0;
      return p;
    }

    vec3 hsl2rgb(vec3 hsl) {
      float h = hsl.x, s = hsl.y, l = hsl.z;
      if (s < 0.00001) return vec3(l);
      float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
      float p = 2.0 * l - q;
      return vec3(
        hue2rgb(p, q, h + 1.0/3.0),
        hue2rgb(p, q, h),
        hue2rgb(p, q, h - 1.0/3.0)
      );
    }

    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 hsl = rgb2hsl(c.rgb);
      hsl.x = fract(hsl.x + uHueShift);
      hsl.y = clamp(hsl.y + uSatBoost, 0.0, 1.0);
      vec3 graded = hsl2rgb(hsl);
      // warmth: pull red up, blue down
      graded.r = clamp(graded.r + uWarmth, 0.0, 1.0);
      graded.b = clamp(graded.b - uWarmth * 0.6, 0.0, 1.0);
      gl_FragColor = vec4(graded, c.a);
    }
  `,
};

// ----- Low-HP blood overlay shader -----------------------------------------
// A red alpha wash that pulses at 1.5 Hz. Driven by uLowHP (0..1) —
// 0 = invisible, 1 = full red (player at 0 HP). The pulse is
// 0.5 + 0.5 * sin(time * 9.42) so the alpha goes 0..maxAlpha
// twice per second (1.5 Hz × 2 cycles).
const LowHPOverlayShader = {
  uniforms: {
    tDiffuse:   { value: null },
    uLowHP:     { value: 0.0 },     // 0..1 (1 = player at 0 HP)
    uTime:      { value: 0.0 },     // seconds
    uPulseHz:   { value: 1.5 },
    uMaxAlpha:  { value: 0.45 },    // ceiling for the overlay
    uColor:     { value: new THREE.Color(0.55, 0.05, 0.05) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uLowHP;
    uniform float uTime;
    uniform float uPulseHz;
    uniform float uMaxAlpha;
    uniform vec3  uColor;
    varying vec2 vUv;

    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // Pulse: 0..1..0..1 at uPulseHz; the +1 offset makes 0..1..0 oscillate.
      float pulse = 0.5 + 0.5 * sin(uTime * 6.2831853 * uPulseHz);
      // Edge bleeding: overlay is strongest at the screen edges, fading
      // toward the center. radial ramp 0.3 (center) → 1.0 (corner).
      vec2 d = vUv - 0.5;
      float r = length(d) * 1.41421356;
      float edge = smoothstep(0.30, 1.0, r);
      // Final alpha combines pulse + edge + low-HP amount
      float alpha = uMaxAlpha * pulse * (0.4 + 0.6 * edge) * uLowHP;
      // Mix in red. c.rgb * (1-alpha) + color * alpha.
      gl_FragColor = vec4(mix(c.rgb, uColor, alpha), c.a);
    }
  `,
};

/**
 * Build a vignette pass. Call once during scene init and add the
 * result to the EffectComposer.
 */
export function createVignettePass() {
  return new ShaderPass(VignetteShader);
}

/**
 * round-14: build a color-grade pass. Hue-rotate + saturation boost
 * + warmth tint. Use AFTER bloom and vignette so the final image is
 * graded to the bio-lab look.
 */
export function createColorGradePass() {
  return new ShaderPass(ColorGradeShader);
}

/**
 * Build a low-HP overlay pass. Exposes a `setLowHP(0..1)` method
 * on the returned pass object so the render loop can drive it.
 */
export function createLowHPOverlayPass() {
  const pass = new ShaderPass(LowHPOverlayShader);
  pass.setLowHP = function (v) {
    pass.uniforms.uLowHP.value = Math.max(0, Math.min(1, v));
  };
  pass.tickTime = function (dt) {
    pass.uniforms.uTime.value += dt;
  };
  return pass;
}

/**
 * Compute the low-HP 0..1 factor from the player's HP and maxHP.
 * Returns 0 if HP > 30, ramps linearly to 1.0 at HP=0. (The
 * threshold of 30 is the round-13 spec; we expose it as a param
 * for future tuning.)
 *
 * @param {number} hp
 * @param {number} maxHp
 * @param {number} [threshold=30]
 * @returns {number} 0..1
 */
export function lowHPFactor(hp, maxHp, threshold = 30) {
  if (hp == null || maxHp == null || maxHp <= 0) return 0;
  if (hp >= threshold) return 0;
  // Linear ramp: hp=threshold → 0, hp=0 → 1
  return Math.max(0, Math.min(1, 1 - (hp / threshold)));
}
