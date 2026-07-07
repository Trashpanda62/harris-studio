// The develop fragment shader — the Light-panel pipeline (S4), the Color
// panel (S5), and the cheap single-pass part of the Effects panel (S6:
// vignette + grain), in this exact order:
//   (a) exposure + contrast                          [S4]
//   (b) highlights + shadows + whites + blacks        [S4]
//   (c) Color panel: temp/tint -> vibrance ->          [S5, see colorShader.ts
//       saturation -> 8-band HSL -> split-tone -> B&W   for the full pipeline
//       (B&W last)                                      + per-uniform math]
//   (d) tone curve (256x1 LUT texture)                [S4]
//   (e) vignette + grain                              [S6, see effectsShader.ts]
// Crop/rotate are NOT here (S7, sprite/container transform instead).
// Clarity/texture + sharpen are explicitly NOT here — that's a genuine 2-PASS
// technique (blur -> composite) run as its OWN PixiJS Filter after this one
// in the sprite's filter chain (see claritySharpenFilter.ts), not crammed
// into this single-pass shader.
//
// Note on ordering vs the plan's eventual EXPORT bake order (tone -> color ->
// detail -> vignette/grain -> crop/rotate -> B&W-last): the LIVE PREVIEW
// shader here runs Light -> Color -> tone-curve -> vignette/grain. B&W is the
// last operation INSIDE applyColorPanel (before the LUT stage), matching the
// plan's "final desaturation step before grain/vignette" ordering exactly.
// Detail (clarity/texture/sharpen) runs as a separate filter pass AFTER this
// shader's output, which sits ahead of vignette/grain in the plan's bake
// order — acceptable for live preview (visual difference is negligible at
// preview resolution) and revisited only if S9's export bake order needs the
// filters reordered; the export bake function will be the one place that
// enforces the exact tone->color->detail->vignette/grain->crop->B&W sequence.
//
// Every uniform's formula is documented immediately above its usage below (or
// in colorShader.ts / effectsShader.ts for the Color/Effects-panel blocks) so
// the math can be hand-verified without running a browser (no real WebGL in
// this environment's test runner).

import { COLOR_FUNCTIONS_SRC } from './colorShader'
import { EFFECTS_FUNCTIONS_SRC } from './effectsShader'

export const DEVELOP_VERTEX_SRC = `
  in vec2 aPosition;
  out vec2 vTextureCoord;

  uniform vec4 uInputSize;
  uniform vec4 uOutputFrame;
  uniform vec4 uOutputTexture;

  vec4 filterVertexPosition(void)
  {
      vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;

      position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
      position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;

      return vec4(position, 0.0, 1.0);
  }

  vec2 filterTextureCoord(void)
  {
      return aPosition * (uOutputFrame.zw * uInputSize.zw);
  }

  void main(void)
  {
      gl_Position = filterVertexPosition();
      vTextureCoord = filterTextureCoord();
  }
`

// This fragment shader is written in plain GLSL ES 1.0 style (no `in`/`out`)
// because GlProgram.from() auto-upgrades it for the target context the same
// way the vertex shader above is written in the "filter template" style used
// throughout PixiJS's own bundled filters (see BlendModeFilter for the same
// aPosition/uInputSize/uOutputFrame/uOutputTexture convention).
export const DEVELOP_FRAGMENT_SRC = `
  in vec2 vTextureCoord;
  out vec4 fragColor;

  uniform sampler2D uTexture;
  uniform sampler2D uToneCurveLut;

  uniform float uExposure;    // -100..100
  uniform float uContrast;    // -100..100
  uniform float uHighlights;  // -100..100
  uniform float uShadows;     // -100..100
  uniform float uWhites;      // -100..100
  uniform float uBlacks;      // -100..100

  // ---- S5 Color-panel uniforms (see colorShader.ts for full doc) ----
  uniform float uTemp;             // -100..100
  uniform float uTint;             // -100..100
  uniform float uVibrance;         // -100..100
  uniform float uSaturation;       // -100..100
  uniform float uHslBandCenters[8]; // degrees, fixed per band (0,45,...,315)
  uniform float uHslHue[8];         // -100..100 per band
  uniform float uHslSat[8];         // -100..100 per band
  uniform float uHslLum[8];         // -100..100 per band
  uniform float uSplitShadowHue;    // 0..360
  uniform float uSplitShadowSat;    // 0..100
  uniform float uSplitHighlightHue; // 0..360
  uniform float uSplitHighlightSat; // 0..100
  uniform float uSplitBalance;      // -100..100
  uniform float uBlackAndWhite;     // 0.0 or 1.0
  uniform float uMixR;              // channel-mix weight, default ~0.333
  uniform float uMixG;
  uniform float uMixB;

  // ---- S6 Effects-panel uniforms (vignette + grain; see effectsShader.ts) --
  uniform float uAspect;            // image width/height, for vignette shape
  uniform float uVignetteAmount;    // -100..100
  uniform float uVignetteMidpoint;  // 0..100
  uniform float uVignetteFeather;   // 0..100
  uniform float uVignetteRoundness; // 0..100
  uniform float uGrainAmount;       // 0..100
  uniform float uGrainSize;         // 1..100
  uniform float uGrainRoughness;    // 0..100
  uniform float uGrainSeed;         // arbitrary float, one draw per photo/session

  // Rec. 709 luma weights — standard perceptual luminance approximation,
  // used to weight the highlights/shadows curves below.
  float luminance(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
  }

  ${COLOR_FUNCTIONS_SRC}
  ${EFFECTS_FUNCTIONS_SRC}

  void main(void) {
    vec4 texColor = texture(uTexture, vTextureCoord);
    vec3 color = texColor.rgb;

    // (a) EXPOSURE — simple multiplicative gain:
    //   color *= (1.0 + exposure/100.0)
    // exposure=100  -> color *= 2.0   (one stop brighter, doubled)
    // exposure=-100 -> color *= 0.0   (black)
    // exposure=0    -> color *= 1.0   (no-op)
    color = color * (1.0 + uExposure / 100.0);

    // (a) CONTRAST — pivot around mid-gray (0.5):
    //   color = (color - 0.5) * (1.0 + contrast/100.0) + 0.5
    // contrast=100  -> factor 2.0  (steeper S, mid-gray fixed)
    // contrast=-100 -> factor 0.0  (flattens everything to mid-gray)
    // contrast=0    -> factor 1.0  (no-op)
    float contrastFactor = 1.0 + uContrast / 100.0;
    color = (color - 0.5) * contrastFactor + 0.5;

    // (b) HIGHLIGHTS / SHADOWS — luminance-weighted additive lift/cut.
    // Weight highlights by how far the pixel's luminance sits above
    // mid-gray (0 at L<=0.5, ramping to 1 at L=1.0); weight shadows by how
    // far it sits below mid-gray (0 at L>=0.5, ramping to 1 at L=0.0).
    // Both weights use smoothstep so the transition is soft, not a hard
    // cutoff at exactly L=0.5.
    //   highlightWeight = smoothstep(0.5, 1.0, L)
    //   shadowWeight    = smoothstep(0.5, 0.0, L)
    //   color += highlights/100 * highlightWeight
    //   color += shadows/100    * shadowWeight
    // highlights=100 at a pure-white pixel (L=1.0) -> color += 1.0 (full lift)
    // shadows=100 at a pure-black pixel (L=0.0)    -> color += 1.0 (full lift)
    // Negative values pull the respective range down instead.
    float L = luminance(color);
    float highlightWeight = smoothstep(0.5, 1.0, L);
    float shadowWeight = smoothstep(0.5, 0.0, L);
    color += (uHighlights / 100.0) * highlightWeight;
    color += (uShadows / 100.0) * shadowWeight;

    // (b) WHITES / BLACKS — clip-point (black-point/white-point) remap.
    // whites/blacks sliders move the white-point/black-point of the input
    // range; the whole channel is then rescaled so the new [blackPoint,
    // whitePoint] range maps back to [0, 1]:
    //   blackPoint = blacks / 200.0   (blacks=100 -> blackPoint=0.5, blacks=-100 -> -0.5)
    //   whitePoint = 1.0 + whites / 200.0 (whites=100 -> whitePoint=1.5, whites=-100 -> 0.5)
    //   color = (color - blackPoint) / (whitePoint - blackPoint)
    // whites=100 (raise white point) stretches highlights brighter;
    // blacks=100 (raise black point) crushes shadows toward black.
    float blackPoint = uBlacks / 200.0;
    float whitePoint = 1.0 + uWhites / 200.0;
    color = (color - blackPoint) / max(whitePoint - blackPoint, 0.0001);

    color = clamp(color, 0.0, 1.0);

    // (c) COLOR PANEL (S5) — temp/tint -> vibrance -> saturation -> 8-band
    // HSL -> split-tone -> B&W (last). See colorShader.ts for the full
    // per-uniform math writeup.
    color = applyColorPanel(color);

    // (d) TONE CURVE — sample the 256x1 LUT texture, identically per
    // RGB channel (per-channel curves are an optional S4 extension the plan
    // allows skipping; not built here — see PhotoEditor.tsx doc comment).
    //   output.r = lut(color.r), output.g = lut(color.g), output.b = lut(color.b)
    // The LUT's u-coordinate is the input value itself (0..1 maps across
    // the 256 texels); v is irrelevant for a 1-row texture (sampled at 0.5).
    float r = texture(uToneCurveLut, vec2(color.r, 0.5)).r;
    float g = texture(uToneCurveLut, vec2(color.g, 0.5)).r;
    float b = texture(uToneCurveLut, vec2(color.b, 0.5)).r;
    color = vec3(r, g, b);

    // (e) EFFECTS PANEL (S6) — vignette then grain, both cheap/single-pass.
    // See effectsShader.ts for the full per-uniform math writeup. Both are
    // no-ops (return color unchanged) when their amount is exactly 0.
    color = applyVignette(color, vTextureCoord, uAspect, uVignetteAmount, uVignetteMidpoint, uVignetteFeather, uVignetteRoundness);
    color = applyGrain(color, vTextureCoord, uGrainAmount, uGrainSize, uGrainRoughness, uGrainSeed);
    color = clamp(color, 0.0, 1.0);

    fragColor = vec4(color, texColor.a);
  }
`
