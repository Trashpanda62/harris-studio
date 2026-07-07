// GLSL helper source for the S5 Color panel, meant to be spliced into the
// develop fragment shader (see developShader.ts, which imports and inlines
// COLOR_FUNCTIONS_SRC + calls applyColorPanel(...) between the Light-panel
// stage and the tone-curve stage). Kept in its own file per the plan's
// "add in panel-sized groups" guidance — this is the S5 group, built after
// S4's Light panel, before S6's effects.
//
// Pipeline order within this file (matches the plan's locked order exactly):
//   1. temp/tint       — channel bias, applied BEFORE any saturation op
//   2. vibrance        — saturation boost weighted inversely by existing
//                         saturation, with a skin-tone hue-protection band
//   3. saturation      — uniform HSL saturation scale
//   4. 8-band HSL      — hue/sat/lum per band, hue-distance-weighted smoothstep
//   5. split-tone      — shadow/highlight hue+sat+balance
//   6. B&W             — luminance-weighted grayscale + channel-mix (LAST —
//                         after everything else this slice; also documented
//                         as the final step before grain/vignette once those
//                         exist in S6)
//
// The hue-distance-weighting math (steps 4) mirrors src/lib/hslBands.ts
// function-for-function (hueDistanceDeg / smoothstep / hslBandWeight) so that
// module's unit tests are a faithful proxy for this GLSL, which has no
// WebGL-context test runner available.

export const COLOR_FUNCTIONS_SRC = `
  // ---- RGB <-> HSL ----------------------------------------------------
  // Standard RGB->HSL / HSL->RGB conversion (hue in [0,1) instead of
  // degrees, to match GLSL convention; converted to/from degrees only where
  // the 8-band hue-distance math needs degrees).

  vec3 rgb2hsl(vec3 c) {
    float maxc = max(max(c.r, c.g), c.b);
    float minc = min(min(c.r, c.g), c.b);
    float l = (maxc + minc) * 0.5;
    float d = maxc - minc;
    float h = 0.0;
    float s = 0.0;
    if (d > 0.0001) {
      s = d / (1.0 - abs(2.0 * l - 1.0));
      if (maxc == c.r) {
        h = mod((c.g - c.b) / d, 6.0);
      } else if (maxc == c.g) {
        h = (c.b - c.r) / d + 2.0;
      } else {
        h = (c.r - c.g) / d + 4.0;
      }
      h = h / 6.0;
      if (h < 0.0) h += 1.0;
    }
    return vec3(h, s, l);
  }

  float hue2rgb(float p, float q, float t) {
    if (t < 0.0) t += 1.0;
    if (t > 1.0) t -= 1.0;
    if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
    if (t < 1.0 / 2.0) return q;
    if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
    return p;
  }

  vec3 hsl2rgb(vec3 hsl) {
    float h = hsl.x;
    float s = hsl.y;
    float l = hsl.z;
    if (s <= 0.0001) {
      return vec3(l, l, l);
    }
    float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
    float p = 2.0 * l - q;
    return vec3(
      hue2rgb(p, q, h + 1.0 / 3.0),
      hue2rgb(p, q, h),
      hue2rgb(p, q, h - 1.0 / 3.0)
    );
  }

  // ---- shortest-path hue distance (degrees), matches hslBands.ts ------
  float hueDistanceDeg(float a, float b) {
    float raw = mod(abs(a - b), 360.0);
    return raw > 180.0 ? 360.0 - raw : raw;
  }

  // GLSL's built-in smoothstep already matches hslBands.ts's smoothstep()
  // for edge0 != edge1 (the only case the shader calls it with), so no
  // reimplementation is needed here — using the built-in directly below.

  // ---- band weight, matches hslBands.ts::hslBandWeight ----------------
  // HALF_WIDTH_DEG = 45.0, same constant as the TS module.
  float bandWeight(float hueDeg, float centerDeg) {
    float dist = hueDistanceDeg(hueDeg, centerDeg);
    return smoothstep(45.0, 0.0, dist);
  }

  // Rec. 709 luma weights, matching developShader.ts's luminance() exactly
  // (kept duplicated here rather than shared across files since GLSL has no
  // #include; the two must stay numerically identical).
  float colorLuminance(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
  }

  /**
   * Applies the full S5 Color-panel pipeline to a linear-ish [0,1] RGB color,
   * in the locked order: temp/tint -> vibrance -> saturation -> 8-band HSL ->
   * split-tone -> B&W (last).
   *
   * uTemp/uTint: -100..100. Channel bias applied BEFORE any saturation op:
   *   temp>0 (warmer) adds to R, subtracts from B; temp<0 (cooler) is the
   *   opposite. tint>0 (magenta) adds to R+B, subtracts from G; tint<0
   *   (green) is the opposite. Scaled down (/100 * 0.3) so the full slider
   *   range is a strong-but-not-clipping push, matching the Light-panel
   *   sliders' additive-lift magnitude convention (see developShader.ts).
   *     color.r += (temp/100)*0.3 + (tint/100)*0.15
   *     color.g += -(tint/100)*0.15
   *     color.b += -(temp/100)*0.3 + (tint/100)*0.15
   *
   * uVibrance: -100..100. Saturation boost weighted INVERSELY by the pixel's
   * existing saturation (so already-saturated pixels change less than
   * near-gray ones — the classic vibrance-vs-saturation distinction), AND
   * weighted down near skin-tone hues (~15..50deg, i.e. orange/yellow) via a
   * protection band so faces don't go artificially vivid.
   *   existingSat = hsl.y
   *   inverseWeight = 1.0 - existingSat
   *   skinProtect = 1.0 - 0.7 * bandWeight(hueDeg, 30.0)   // 30deg = skin-tone center
   *   boost = (vibrance/100) * inverseWeight * skinProtect
   *   newSat = clamp(hsl.y + boost, 0.0, 1.0)
   *
   * uSaturation: -100..100. Uniform HSL saturation SCALE (not additive):
   *   newSat = clamp(hsl.y * (1.0 + saturation/100), 0.0, 1.0)
   *   saturation=100 -> double saturation; saturation=-100 -> fully desaturate.
   *
   * uHslHue/uHslSat/uHslLum (arrays of 8, one per band, in band-name order
   * red,orange,yellow,green,aqua,blue,purple,magenta): for each pixel, each
   * band contributes weight*adjustment, weights summed across all 8 bands
   * (bands are a soft partition of unity per hslBands.ts::totalBandWeight).
   *   uHslHue[i]: -100..100, treated as +/-30deg hue rotation at full weight.
   *   uHslSat[i]: -100..100, treated as +/- saturation delta (same /100 scale
   *     as uSaturation) at full weight.
   *   uHslLum[i]: -100..100, treated as +/- 0.3 luminance delta at full weight
   *     (kept modest since it stacks with Light-panel highlights/shadows).
   *
   * uSplitShadowHue/uSplitShadowSat/uSplitHighlightHue/uSplitHighlightSat
   * (0..360 hue in degrees, 0..100 sat) + uSplitBalance (-100..100): tints
   * shadows and highlights toward the given hues, weighted by how dark/light
   * the pixel already is (same smoothstep(0.5,...,L) weighting used for
   * Light-panel highlights/shadows in developShader.ts), then the balance
   * slider shifts the crossover point between the two ranges (positive
   * balance favors highlights, negative favors shadows) by biasing the 0.5
   * luminance pivot point used in the weighting.
   *
   * uBlackAndWhite (0.0 or 1.0) + uMixR/uMixG/uMixB (default ~0.33 each,
   * expected to sum to ~1.0 but not enforced): when uBlackAndWhite > 0.5,
   * replaces color with a weighted grayscale using the channel-mix weights
   * instead of the fixed Rec.709 weights, so the photographer's channel mix
   * sliders behave like a real B&W channel-mixer. This is the FINAL step —
   * called after split-tone so split-tone color survives as a tint on the
   * grayscale result (matches real B&W+split-tone photographic workflows;
   * split-tone on a B&W image is a deliberately common look).
   */
  vec3 applyColorPanel(vec3 colorIn) {
    vec3 color = colorIn;

    // 1. TEMP / TINT — channel bias, pre-saturation.
    color.r += (uTemp / 100.0) * 0.3 + (uTint / 100.0) * 0.15;
    color.g += -(uTint / 100.0) * 0.15;
    color.b += -(uTemp / 100.0) * 0.3 + (uTint / 100.0) * 0.15;
    color = clamp(color, 0.0, 1.0);

    // 2 & 3. VIBRANCE + SATURATION — both operate in HSL space.
    vec3 hsl = rgb2hsl(color);
    float hueDeg = hsl.x * 360.0;

    float existingSat = hsl.y;
    float inverseWeight = 1.0 - existingSat;
    float skinProtect = 1.0 - 0.7 * bandWeight(hueDeg, 30.0);
    float vibranceBoost = (uVibrance / 100.0) * inverseWeight * skinProtect;
    hsl.y = clamp(hsl.y + vibranceBoost, 0.0, 1.0);

    hsl.y = clamp(hsl.y * (1.0 + uSaturation / 100.0), 0.0, 1.0);

    // 4. 8-BAND HSL — accumulate weighted deltas across all 8 bands.
    float hueDeltaDeg = 0.0;
    float satDelta = 0.0;
    float lumDelta = 0.0;
    for (int i = 0; i < 8; i++) {
      float w = bandWeight(hueDeg, uHslBandCenters[i]);
      hueDeltaDeg += w * (uHslHue[i] / 100.0) * 30.0;
      satDelta += w * (uHslSat[i] / 100.0);
      lumDelta += w * (uHslLum[i] / 100.0) * 0.3;
    }
    hsl.x = fract((hueDeg + hueDeltaDeg) / 360.0 + 1.0);
    hsl.y = clamp(hsl.y + satDelta, 0.0, 1.0);
    hsl.z = clamp(hsl.z + lumDelta, 0.0, 1.0);

    color = hsl2rgb(hsl);

    // 5. SPLIT-TONE — tint shadows/highlights, weighted by luminance and
    // shifted by uSplitBalance.
    float Lst = colorLuminance(color);
    float pivot = 0.5 - (uSplitBalance / 100.0) * 0.25;
    float shadowWeight = smoothstep(pivot, pivot - 0.5, Lst);
    float highlightWeight = smoothstep(pivot, pivot + 0.5, Lst);

    vec3 shadowTint = hsl2rgb(vec3(uSplitShadowHue / 360.0, uSplitShadowSat / 100.0, 0.5));
    vec3 highlightTint = hsl2rgb(vec3(uSplitHighlightHue / 360.0, uSplitHighlightSat / 100.0, 0.5));

    color = mix(color, mix(color, shadowTint, 0.5), shadowWeight * (uSplitShadowSat / 100.0));
    color = mix(color, mix(color, highlightTint, 0.5), highlightWeight * (uSplitHighlightSat / 100.0));
    color = clamp(color, 0.0, 1.0);

    // 6. B&W — final step. Luminance-weighted grayscale via the channel-mix
    // weights (falls back to Rec.709-ish defaults when the mix sliders are
    // at their default ~0.33/0.33/0.33).
    if (uBlackAndWhite > 0.5) {
      float gray = color.r * uMixR + color.g * uMixG + color.b * uMixB;
      color = vec3(gray, gray, gray);
    }

    return clamp(color, 0.0, 1.0);
  }
`
