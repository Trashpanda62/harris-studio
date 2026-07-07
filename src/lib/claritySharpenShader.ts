// GLSL for the S6 "clarity/texture + sharpen" 2-PASS filter — pass 2
// (composite). Pass 1 (blur) reuses PixiJS's own built-in BlurFilter
// unmodified (see claritySharpenFilter.ts for the orchestration); this file
// is ONLY the composite fragment shader that runs second, sampling BOTH the
// original (pre-blur) texture and the blurred texture to perform a genuine
// unsharp-mask-style local-contrast technique:
//
//   detail = original - blurred          (the local high-frequency detail
//                                          the blur pass removed)
//   result = original + detail * strength (push that detail back in, scaled)
//
// This is the plan's flagged "architecturally different" step — everything
// else in the pipeline is one single-pass shader (developShader.ts); this is
// deliberately kept as its own two-stage filter (see claritySharpenFilter.ts)
// rather than crammed into the single-pass develop shader, per the plan's
// explicit instruction.
//
// Clarity/texture/sharpen all share this SAME unsharp-mask math, differing
// only in blur radius and which luminance band they emphasize:
//   - clarity: large blur radius (broad, low-frequency local contrast —
//     "midtone contrast", classic Lightroom clarity), signed (-100..100:
//     negative softens local contrast, positive punches it up).
//   - texture: medium blur radius (finer local detail than clarity, coarser
//     than sharpen), signed (-100..100) same as clarity.
//   - sharpen: small blur radius (fine per-pixel detail, classic unsharp
//     mask), unsigned amount (0..100) + radius (controls blur pass strength)
//     + detail (a threshold-like softness on how much midtone-vs-edge detail
//     participates — implemented as a power curve on the detail magnitude,
//     0 = only strong edges sharpened, 100 = even subtle texture sharpened).
//
// The renderer (claritySharpenFilter.ts) runs THREE actual passes when all
// three controls are active — one blur+composite pair per radius tier
// (clarity's broad blur, texture's medium blur, sharpen's fine blur) — but
// this shader file itself only needs ONE composite formula, parameterized by
// which tier is being composited, since the math is identical.

export const CLARITY_SHARPEN_VERTEX_SRC = `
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

// `uTexture` here is the CURRENT stage's input (the sharp/original image
// going into this pass), `uBlurTexture` is that same image after the
// upstream BlurFilter pass. Both are same-size render textures (see
// claritySharpenFilter.ts).
export const CLARITY_SHARPEN_FRAGMENT_SRC = `
  in vec2 vTextureCoord;
  out vec4 fragColor;

  uniform sampler2D uTexture;
  uniform sampler2D uBlurTexture;

  uniform float uStrength; // -1.0..1.0, signed for clarity/texture, 0..1 for sharpen
  uniform float uDetailCurve; // 0..1, power-curve exponent applied to |detail| (sharpen's "detail" control; 0.5 for clarity/texture no-op passes)

  void main(void) {
    vec4 sharp = texture(uTexture, vTextureCoord);
    vec4 blurred = texture(uBlurTexture, vTextureCoord);

    vec3 detail = sharp.rgb - blurred.rgb;

    // uDetailCurve reshapes how much subtle (small-magnitude) detail
    // participates vs strong-edge (large-magnitude) detail:
    //   detailCurve=1.0 -> full detail passes through unchanged (soft/subtle
    //     texture included, matching "detail=100" letting even faint texture
    //     sharpen)
    //   detailCurve near 0 -> detail magnitude is raised to a higher power,
    //     which suppresses small values much more than large ones (only
    //     strong edges survive, matching "detail=0" = edges-only sharpening)
    // Implemented as pow(|detail|, exponent) * sign(detail), exponent in
    // [1.0, 3.0] as uDetailCurve goes 1.0 -> 0.0.
    float exponent = mix(3.0, 1.0, uDetailCurve);
    vec3 shaped = sign(detail) * pow(abs(detail), vec3(exponent));

    vec3 result = sharp.rgb + shaped * uStrength;
    fragColor = vec4(clamp(result, 0.0, 1.0), sharp.a);
  }
`
