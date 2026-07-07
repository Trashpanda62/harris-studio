// GLSL helper source for the S6 Effects panel's cheap, single-pass controls:
// vignette (radial falloff multiplier) and grain (procedural hash-noise, no
// texture asset). Spliced into the develop fragment shader (see
// developShader.ts, which imports and inlines EFFECTS_FUNCTIONS_SRC and
// calls applyVignette(...)/applyGrain(...) after the Color panel stage, per
// the plan's export bake order: tone -> color -> detail -> vignette/grain ->
// crop/rotate -> B&W-last (B&W is inside applyColorPanel, before this file's
// functions run).
//
// Clarity/texture + sharpen are explicitly NOT here — the plan flags those as
// a genuine 2-PASS technique (blur -> composite), architecturally different
// from this single-pass pipeline, and are implemented as their own PixiJS
// filter (see claritySharpenFilter.ts + claritySharpenShader.ts), applied as
// a second filter in the sprite's filter chain, after this develop filter.
//
// Every uniform's formula is documented immediately above its usage below,
// and mirrors the pure-TS reference implementations in vignette.ts / noise.ts
// function-for-function, so those modules' unit tests are a faithful proxy
// for this GLSL (no WebGL-context test runner available here).

export const EFFECTS_FUNCTIONS_SRC = `
  // ---- VIGNETTE ---------------------------------------------------------
  // Mirrors vignette.ts::vignetteRadialDistance + vignetteMultiplier
  // function-for-function.

  const float VIGNETTE_CORNER_RADIUS = 0.70710678; // sqrt(0.5), a square image's corner distance

  float vignetteRadialDistance(vec2 uv, float aspect, float roundness) {
    float dx = uv.x - 0.5;
    float dy = uv.y - 0.5;
    float r = clamp(roundness, 0.0, 100.0) / 100.0;
    float aspectScale = aspect > 0.0 ? 1.0 / aspect : 1.0;
    float effectiveScaleX = aspectScale + (1.0 - aspectScale) * r;
    float scaledDx = dx * effectiveScaleX;
    return sqrt(scaledDx * scaledDx + dy * dy);
  }

  float vignetteMultiplier(float dist, float amount, float midpoint, float feather) {
    float midpointRadius = (clamp(midpoint, 0.0, 100.0) / 100.0) * VIGNETTE_CORNER_RADIUS;
    float remaining = max(VIGNETTE_CORNER_RADIUS - midpointRadius, 0.0001);
    float featherWidth = max((clamp(feather, 0.0, 100.0) / 100.0) * remaining, 0.0001);
    float t = smoothstep(0.0, 1.0, (dist - midpointRadius) / featherWidth);
    return 1.0 + (amount / 100.0) * t;
  }

  vec3 applyVignette(vec3 color, vec2 uv, float aspect, float amount, float midpoint, float feather, float roundness) {
    if (amount == 0.0) return color;
    float dist = vignetteRadialDistance(uv, aspect, roundness);
    float mult = vignetteMultiplier(dist, amount, midpoint, feather);
    return color * mult;
  }

  // ---- GRAIN --------------------------------------------------------------
  // Mirrors noise.ts::hashNoise + grainCoordScale + grainDelta
  // function-for-function. Classic cheap GPU hash — no texture asset.

  float hashNoise(vec2 coord, float seed) {
    float d = coord.x * 12.9898 + coord.y * 78.233 + seed * 37.719;
    return fract(sin(d) * 43758.5453);
  }

  vec3 applyGrain(vec3 color, vec2 uv, float amount, float size, float roughness, float seed) {
    if (amount == 0.0) return color;
    float scale = 1.0 / max(1.0, size);
    float n = hashNoise(uv / scale, seed);
    float centered = n - 0.5;
    float roughnessScale = clamp(roughness, 0.0, 100.0) / 100.0;
    float delta = centered * roughnessScale * (amount / 100.0);
    return color + vec3(delta);
  }
`
