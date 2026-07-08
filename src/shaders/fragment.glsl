precision highp float;
varying vec2 vUv;

uniform vec2  uRes;
uniform float uTime;
uniform float uOpenX;    // 水平開口 0..1
uniform float uOpenY;    // 垂直開口 0..1
uniform float uGlow;     // 点灯/消灯時の白飛びフラッシュ
uniform float uSnow;     // 砂嵐の量
uniform float uBars;     // カラーバーの量
uniform float uLabel;    // CH1 映像の量
uniform float uRoll;     // 垂直同期ずれ(縦回転オフセット)
uniform float uJit;      // 水平ジッタ量
uniform float uDot;      // 残光ドットの明るさ
uniform float uDotShape; // 0: 線状 → 1: 点状
uniform float uDegauss;  // 消磁の強さ
uniform vec2  uMouse;    // 画面上のカーソル位置(磁気滲み用)
uniform float uMouseOn;
uniform sampler2D uLabelTex;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// SMPTE 風カラーバー(下段はグレースケール階段)
vec3 barsPattern(vec2 uv) {
  float i = floor(clamp(uv.x, 0.0, 0.999) * 7.0);
  vec3 c =
    (i < 0.5) ? vec3(0.75) :
    (i < 1.5) ? vec3(0.75, 0.75, 0.0) :
    (i < 2.5) ? vec3(0.0, 0.75, 0.75) :
    (i < 3.5) ? vec3(0.0, 0.75, 0.0) :
    (i < 4.5) ? vec3(0.75, 0.0, 0.75) :
    (i < 5.5) ? vec3(0.75, 0.0, 0.0) : vec3(0.0, 0.0, 0.75);
  if (uv.y < 0.25) {
    float g = floor(clamp(uv.x, 0.0, 0.999) * 5.0) / 4.0;
    c = vec3(g * 0.8);
  }
  return c;
}

void main() {
  // ── 1. バレル歪曲(ブラウン管ガラスの湾曲) ──
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  c *= 1.0 + 0.22 * r2;
  vec2 suv = c + 0.5;

  // 画面マスク(角の丸い管面。外は筐体なので透明)
  vec2 q = abs(suv - 0.5) - vec2(0.485);
  float sd = length(max(q + 0.06, 0.0)) - 0.06;
  float mask = smoothstep(0.0, -0.006, sd);
  if (mask < 0.001) { gl_FragColor = vec4(0.0); return; }

  // ── 2. 開口エンベロープ(点灯/消灯の走査範囲) ──
  vec2 oc = (suv - 0.5) / vec2(max(uOpenX, 1e-3), max(uOpenY, 1e-3)) + 0.5;
  float inOpen = smoothstep(0.0, 0.006, oc.x) * smoothstep(1.0, 0.994, oc.x)
               * smoothstep(0.0, 0.006, oc.y) * smoothstep(1.0, 0.994, oc.y);

  // ── 3. コンテンツ座標(消磁の波打ち → 同期ずれ → 行ジッタ) ──
  vec2 cuv = oc;
  cuv += vec2(sin(cuv.y * 24.0 + uTime * 26.0),
              sin(cuv.x * 21.0 - uTime * 23.0)) * 0.018 * uDegauss;
  cuv.y = fract(cuv.y + uRoll);
  float row = floor(cuv.y * 240.0);
  cuv.x += (hash(vec2(row, floor(uTime * 90.0))) - 0.5) * 0.014 * uJit;

  // カーソル = 磁石: 近くの色が引っ張られて滲む
  vec2 md = suv - uMouse;
  float mstr = exp(-dot(md, md) * 60.0) * uMouseOn;

  // ── 4. コンテンツ合成 ──
  vec3 col = vec3(0.0);

  // 砂嵐
  if (uSnow > 0.001) {
    float n = hash(cuv * vec2(340.0, 255.0) + floor(uTime * 60.0));
    col += vec3(n) * uSnow;
  }
  // カラーバー
  if (uBars > 0.001) col += barsPattern(cuv) * uBars;
  // CH 1(色収差 + ゴースト)
  if (uLabel > 0.001) {
    vec2 ab = vec2(0.0022, 0.0) * (1.0 + uDegauss * 8.0) + md * mstr * 0.06;
    vec3 lab;
    lab.r = texture2D(uLabelTex, cuv + ab).r;
    lab.g = texture2D(uLabelTex, cuv).g;
    lab.b = texture2D(uLabelTex, cuv - ab).b;
    lab += texture2D(uLabelTex, cuv - vec2(0.018, 0.0)).rgb * 0.14;  // ゴースト
    col += lab * uLabel;
  }

  // ── 5. 走査線 & インターレースちらつき ──
  float scan = 0.76 + 0.24 * sin(cuv.y * 240.0 * 3.14159);
  scan *= 1.0 + 0.03 * sin(uTime * 60.0 + cuv.y * 240.0 * 3.14159);
  col *= scan;

  // 開口が薄いときは白熱した線に見せる
  col = mix(vec3(1.7, 1.6, 1.45), col, smoothstep(0.0, 0.28, uOpenY));
  col *= inOpen;

  // ── 6. 残光(消灯後のドット/ライン) ──
  vec2 dc = suv - 0.5;
  float ax = mix(60.0, 900.0, uDotShape);    // 線状 → 点状
  float ay = mix(5000.0, 900.0, uDotShape);
  col += vec3(1.0, 0.97, 0.88) * uDot * exp(-(dc.x * dc.x * ax + dc.y * dc.y * ay));

  // 点灯/消灯時の全面フラッシュ
  col *= 1.0 + uGlow;

  // ── 7. RGB アパーチャグリル(蛍光体の縦縞) ──
  float gx = mod(floor(gl_FragCoord.x), 3.0);
  vec3 grille = (gx < 0.5) ? vec3(1.12, 0.86, 0.86)
              : (gx < 1.5) ? vec3(0.86, 1.12, 0.86)
                           : vec3(0.86, 0.86, 1.12);
  col *= grille;

  // ── 8. 管面の素の色 + ビネット + ガラス反射 ──
  col += vec3(0.030, 0.033, 0.036);                     // 消灯時も見えるガラスの暗い面
  col *= 1.0 - 0.85 * pow(min(length(c) * 1.25, 1.0), 3.0);
  float refl = smoothstep(0.55, 0.0, distance(vUv, vec2(0.26, 0.78))) * 0.05;
  refl += smoothstep(0.06, 0.0, abs((vUv.y - 1.35 * vUv.x) - 0.12)) * 0.02;
  col += refl;

  gl_FragColor = vec4(col, mask);
}
