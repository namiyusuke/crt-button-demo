import * as THREE from 'three'
import './style.css'
import vertexShader from './shaders/vertex.glsl'
import fragmentShader from './shaders/fragment.glsl'

/* =====================================================================
   ブラウン管ボタン — 3カラムのカード版
   ---------------------------------------------------------------------
   仕組みの概要:
   1. 各カードの画面はフルスクリーン板ポリ + フラグメントシェーダーの
      CRT パイプライン(バレル歪曲 → 開口エンベロープ → コンテンツ合成 →
      走査線 → RGB アパーチャグリル → ビネット → ガラス反射)
   2. hover = 電源。点灯は「輝点 → 水平線 → 垂直展開」、
      消灯は「垂直圧縮 → 線 → 残光ドット」を uniform のエンベロープで再現
   3. 通電後のタイムライン: 砂嵐 → 垂直同期のずれたカラーバー →
      チャンネルが合って本文(色収差+ゴースト付き)
   4. クリックで消磁(デガウス): 画面が波打ち色が虹色に滲んで復帰
   ===================================================================== */

// ── カード定義(ここを増減すればカードが増減する) ─────────────────
const CARDS = [
  { ch: 'CH 1', main: '詳しくはこちら', sub: 'VIEW MORE', cat: 'About',   title: '私たちについて', desc: 'チームの理念と歩みをご紹介します。' },
  { ch: 'CH 3', main: '実績を見る',     sub: 'OUR WORKS', cat: 'Works',   title: '制作事例',       desc: 'これまで手がけた案件の一覧です。' },
  { ch: 'CH 8', main: 'お問い合わせ',   sub: 'CONTACT',   cat: 'Contact', title: 'ご相談はこちら', desc: 'お仕事のご依頼はこちらから。' },
]

// ── ラベルテクスチャ(点いた後に映る放送内容) ───────────────────────
function makeLabelTexture(cfg) {
  const c = document.createElement('canvas')
  c.width = 512; c.height = 384
  const x = c.getContext('2d')
  // 背景: 深い青緑のグラデーション(いかにもテロップの下地)
  const g = x.createLinearGradient(0, 0, 0, 384)
  g.addColorStop(0, '#0b2733')
  g.addColorStop(1, '#071219')
  x.fillStyle = g
  x.fillRect(0, 0, 512, 384)
  // メインテロップ
  x.fillStyle = '#f2f7f8'
  x.textAlign = 'center'; x.textBaseline = 'middle'
  x.font = '800 62px "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif'
  x.fillText(cfg.main, 256, 178)
  // 下線(テロップ帯)
  x.fillStyle = 'rgba(242,247,248,0.85)'
  x.fillRect(96, 226, 320, 5)
  x.font = '600 22px "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif'
  x.fillStyle = 'rgba(242,247,248,0.6)'
  x.fillText(cfg.sub.split('').join(' '), 256, 266)
  // 画面隅の表示
  x.textAlign = 'left'
  x.font = '700 26px ui-monospace, Consolas, monospace'
  x.fillStyle = '#7fe08f'
  x.fillText(cfg.ch, 30, 42)
  x.textAlign = 'right'
  x.font = '700 20px ui-monospace, Consolas, monospace'
  x.fillStyle = 'rgba(127,224,143,0.7)'
  x.fillText('AV', 482, 352)
  return new THREE.CanvasTexture(c)
}

// ── イージング ─────────────────────────────────────────────────────
const clamp01 = (x) => Math.min(Math.max(x, 0), 1)
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3)
const easeIn  = (x) => Math.pow(clamp01(x), 2)
const smooth  = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t) }

// ── 共有カメラ(全カードで使い回す正射影) ────────────────────────────
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10)
camera.position.z = 1

// ── 1枚のカード = 1台のブラウン管を組み立てる ───────────────────────
function createCRT(cfg) {
  // DOM を生成
  const card = document.createElement('article')
  card.className = 'card'
  card.innerHTML = `
    <div class="monitor">
      <div class="crt-frame">
        <canvas class="screen" width="840" height="630"></canvas>
      </div>
    </div>
    <div class="card-body">
      <p class="card-cat">${cfg.cat}</p>
      <h2 class="card-title">${cfg.title}</h2>
      <p class="card-desc">${cfg.desc}</p>
    </div>`

  const canvas = card.querySelector('.screen')
  const led = card.querySelector('.led')

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))

  const scene = new THREE.Scene()
  const uniforms = {
    uRes:      { value: new THREE.Vector2(840, 630) },
    uTime:     { value: 0 },
    uOpenX:    { value: 0 },
    uOpenY:    { value: 0 },
    uGlow:     { value: 0 },
    uSnow:     { value: 0 },
    uBars:     { value: 0 },
    uLabel:    { value: 0 },
    uRoll:     { value: 0 },
    uJit:      { value: 0 },
    uDot:      { value: 0 },
    uDotShape: { value: 1 },
    uDegauss:  { value: 0 },
    uMouse:    { value: new THREE.Vector2(0.5, 0.5) },
    uMouseOn:  { value: 0 },
    uLabelTex: { value: makeLabelTexture(cfg) },
  }
  scene.add(new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true })
  ))

  const state = { on: false, tSwitch: 0, rollPos: 0, degauss: 0 }

  function setPower(on) {
    if (state.on === on) return
    state.on = on
    state.tSwitch = performance.now() / 1000
    led.classList.toggle('on', on)
    if (on) state.rollPos = Math.random()
  }

  // hover = 電源スイッチ
  canvas.addEventListener('pointerenter', () => setPower(true))
  canvas.addEventListener('pointerleave', () => setPower(false))
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect()
    uniforms.uMouse.value.set(
      (e.clientX - r.left) / r.width,
      1 - (e.clientY - r.top) / r.height
    )
  })
  // クリック = 消磁(デガウス)
  canvas.addEventListener('pointerdown', () => {
    if (state.on) state.degauss = 1
  })

  function resize() {
    const r = canvas.getBoundingClientRect()
    if (r.width === 0) return
    renderer.setSize(r.width, r.height, false)
    uniforms.uRes.value.set(r.width, r.height)
  }

  // 毎フレーム: エンベロープ計算 → uniform 反映 → 描画
  function update(now, dt) {
    const e = now - state.tSwitch   // 切り替えからの経過秒

    let openX = 0, openY = 0, glow = 0, snow = 0, bars = 0, label = 0
    let jit = 0, dot = 0, dotShape = 1

    if (state.on) {
      // ── 点灯: 輝点 → 水平線 → 垂直展開 ──
      openX = easeOut(e / 0.14)
      openY = 0.02 + easeOut((e - 0.10) / 0.38) * 0.98
      glow  = Math.exp(-e * 3.2) * 1.5

      // コンテンツのタイムライン
      snow  = (1.0 - smooth(0.9, 1.5, e)) + 0.05          // 砂嵐 → 微弱ノイズ
      bars  = smooth(0.9, 1.25, e) * (1.0 - smooth(2.2, 2.9, e))
      label = smooth(2.4, 3.1, e)
      jit   = Math.exp(-e * 1.4) + 0.06

      // 垂直同期: 最初は流れて、だんだんロックする
      const rollSpeed = 1.7 * Math.exp(-e * 1.6) * (1.0 - label)
      state.rollPos = (state.rollPos + rollSpeed * dt) % 1
      if (rollSpeed < 0.02) state.rollPos *= Math.pow(0.02, dt)  // ゆっくり 0 へ吸着
    } else {
      // ── 消灯: 垂直圧縮(白飛び) → 水平線 → 残光ドット ──
      openY = 0.02 + (1 - easeIn(e / 0.10)) * 0.98
      openX = e < 0.09 ? 1 : 1 - easeIn((e - 0.09) / 0.12)
      if (e < 0.2) glow = 1.2 * (1 - e / 0.2)
      if (e > 0.14) {
        dot = 1.6 * Math.exp(-(e - 0.14) * 2.0)           // 残光がじわっと消える
        dotShape = smooth(0.14, 0.32, e)                  // 線 → 点
      }
      if (e > 0.20) { openX = 0; openY = 0 }
    }

    uniforms.uTime.value = now
    uniforms.uOpenX.value = clamp01(openX)
    uniforms.uOpenY.value = clamp01(openY)
    uniforms.uGlow.value = glow
    uniforms.uSnow.value = state.on ? snow : 0
    uniforms.uBars.value = state.on ? bars : 0
    uniforms.uLabel.value = state.on ? label : 0
    uniforms.uRoll.value = state.rollPos
    uniforms.uJit.value = state.on ? jit : 0
    uniforms.uDot.value = dot
    uniforms.uDotShape.value = dotShape
    uniforms.uMouseOn.value += ((state.on ? 1 : 0) - uniforms.uMouseOn.value) * Math.min(dt * 6, 1)

    // 消磁は指数減衰
    state.degauss *= Math.pow(0.05, dt)
    uniforms.uDegauss.value = state.degauss

    renderer.render(scene, camera)
  }

  return { card, resize, update }
}

// ── 生成 & マウント ─────────────────────────────────────────────────
const grid = document.getElementById('grid')
const crts = CARDS.map(createCRT)
crts.forEach((crt) => grid.appendChild(crt.card))

function resizeAll() { crts.forEach((c) => c.resize()) }
window.addEventListener('resize', resizeAll)
resizeAll()

// ── メインループ: 全カードを更新し、サウンドの持続系を追従 ──────────
let prevT = performance.now() / 1000

function tick() {
  const now = performance.now() / 1000
  const dt = Math.min(now - prevT, 0.05)
  prevT = now

  for (const crt of crts) crt.update(now, dt)

  requestAnimationFrame(tick)
}
tick()
