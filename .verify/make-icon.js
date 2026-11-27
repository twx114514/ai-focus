// 生成应用图标：
//   build/icon.png  256×256（窗口图标、文档用）
//   build/icon.ico  多尺寸（16/24/32/48/64/128/256），打包进 exe
//   .verify/icon-preview.png  各尺寸实拍（16/24/32/48/64/256 + 4 倍放大）
//
// 不用外部素材，canvas 直接画；ICO 用 Node 手工拼容器（PNG 负载，
// Windows Vista 以上原生支持，rcedit 也能直接写进 exe 资源）。
//
// 设计说明（2026-11-21 重画）：
//   上一版「朱砂圆环 + 深色点 + 一圈细内环」有三个问题：
//     1. 红环留大缺口，在任务栏里像加载中的转圈，不像应用；
//     2. 细内环在 32px 以下糊成灰边，纯噪音；
//     3. 环等宽，没有起笔收笔，像 SVG 描边而不像笔。
//   这一版：
//     · 墨色一笔圆相，起笔重、收笔轻、只在接缝处留 10° 细缝——
//       既保住"手写"的手感，又不会在小尺寸被读成字母 C；
//     · 朱砂点居中，是全图唯一的暖色；
//     · 去掉内圈，32px 以下只剩"一个圈 + 一个点"，形状干净。
//   16/24/32px 走简化分支：等宽描边 + 更小的缺口。
//   线宽按比例收到 0.3px 会直接消失，圆环会断成几段——这是图标最常见
//   的翻车点，所以小尺寸必须单独画，不能靠缩放。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const OUT_DIR = path.join(__dirname, '..', 'build');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

const DRAW = (S) => `
(function (S) {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const k = S / 512;
  const tiny = S < 40;          // 16 / 24 / 32：走简化分支

  // ---- 底：宣纸圆角方 ----
  const R = 104 * k;
  g.beginPath();
  g.moveTo(R, 0);
  g.arcTo(S, 0, S, S, R);
  g.arcTo(S, S, 0, S, R);
  g.arcTo(0, S, 0, 0, R);
  g.arcTo(0, 0, S, 0, R);
  g.closePath();
  const bg = g.createLinearGradient(0, 0, S * 0.3, S);
  bg.addColorStop(0, '#fdfaf3');
  bg.addColorStop(0.55, '#f6f1e4');
  bg.addColorStop(1, '#e9e1cf');
  g.fillStyle = bg;
  g.fill();

  // 极淡的纸纹：横向的细噪点。只在能看见的尺寸加，16px 会变成脏点
  if (S >= 96) {
    g.save();
    g.globalAlpha = 0.05;
    for (let i = 0; i < 140; i++) {
      const y = Math.random() * S;
      const x = Math.random() * S;
      g.fillStyle = Math.random() > 0.5 ? '#8a7f6d' : '#ffffff';
      g.fillRect(x, y, Math.random() * 6 * k + 1, 1);
    }
    g.restore();
  }

  const INK = '#332e28';
  const cx = S / 2;
  const cy = S / 2;
  const r = tiny ? S * 0.30 : 148 * k;

  // 缺口：1 点到 2 点之间（-62° ~ -34°）。
  // 放正上方像"加载中"，放正右像"电源"，斜右上才像"表盘少走了一格"
  const gapFrom = -1.08;
  const gapTo = -0.60;
  const start = gapTo;                        // 从这里起笔
  const end = gapFrom + Math.PI * 2;          // 绕过一圈回到缺口另一侧

  const w = tiny ? Math.max(1.5, S * 0.075) : 27 * k;

  // 墨的影子：笔画压在纸上会有一点洇
  if (!tiny) {
    g.save();
    g.shadowColor = 'rgba(40,34,28,0.20)';
    g.shadowBlur = 10 * k;
    g.beginPath();
    g.lineWidth = w;
    g.strokeStyle = 'rgba(51,46,40,0.001)';
    g.arc(cx, cy, r, start, end);
    g.stroke();
    g.restore();
  }

  if (tiny) {
    g.lineCap = 'butt';
    g.lineWidth = w;
    g.strokeStyle = INK;
    g.beginPath();
    g.arc(cx, cy, r, start, end);
    g.stroke();
  } else {
    // 行笔：34k 收到 23k。只收三分之一——再收就成了螺旋，
    // 这正是上一版"看着像 6"的原因
    g.lineCap = 'round';
    g.strokeStyle = INK;
    const steps = 220;
    const total = end - start;
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps;
      const t1 = Math.min(1, (i + 1.6) / steps);
      g.beginPath();
      g.lineWidth = (34 - 11 * t0) * k;
      g.arc(cx, cy, r, start + total * t0, start + total * t1);
      g.stroke();
    }
  }

  // 起笔处补一个圆头：落笔比行笔重，这是毛笔的唯一破绽，也是"手写"的来源。
  // 只在 48px 以上做——小尺寸下它会变成环上的一个鼓包
  if (S >= 48) {
    g.beginPath();
    g.arc(cx + Math.cos(start) * r, cy + Math.sin(start) * r, w * 0.78, 0, Math.PI * 2);
    g.fillStyle = INK;
    g.fill();
  }

  // ---- 朱砂点 ----
  const dotR = tiny ? S * 0.098 : 29 * k;
  const dg = g.createRadialGradient(cx - dotR * 0.4, cy - dotR * 0.4, dotR * 0.12, cx, cy, dotR);
  dg.addColorStop(0, '#d4664b');
  dg.addColorStop(0.62, '#bb4a30');
  dg.addColorStop(1, '#9c3520');
  g.beginPath();
  g.arc(cx, cy, dotR, 0, Math.PI * 2);
  g.fillStyle = dg;
  g.fill();

  return c.toDataURL('image/png');
})(${S})
`;

/** 把若干 PNG 拼成一个 ICO 文件 */
function buildIco(pngs) {
    const count = pngs.length;
    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(count, 4);

    const dir = Buffer.alloc(16 * count);
    let offset = 6 + 16 * count;

    pngs.forEach((p, i) => {
        const base = i * 16;
        const size = p.size >= 256 ? 0 : p.size;   // 0 表示 256
        dir.writeUInt8(size, base);
        dir.writeUInt8(size, base + 1);
        dir.writeUInt8(0, base + 2);        // 调色板数
        dir.writeUInt8(0, base + 3);        // 保留
        dir.writeUInt16LE(1, base + 4);     // 色彩平面
        dir.writeUInt16LE(32, base + 6);    // 位深
        dir.writeUInt32LE(p.buf.length, base + 8);
        dir.writeUInt32LE(offset, base + 12);
        offset += p.buf.length;
    });

    return Buffer.concat([header, dir, ...pngs.map((p) => p.buf)]);
}

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 900, height: 620, show: false,
        webPreferences: { offscreen: true },
    });
    await win.loadURL('data:text/html,<html><body></body></html>');

    const grab = async (size) => {
        const dataUrl = await win.webContents.executeJavaScript(DRAW(size));
        return Buffer.from(String(dataUrl).split(',')[1], 'base64');
    };

    const pngs = [];
    for (const size of SIZES) pngs.push({ size, buf: await grab(size) });

    if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

    const big = pngs[pngs.length - 1].buf;   // 256 足够当窗口图标
    fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), big);
    fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), buildIco(pngs));

    // ---- 实拍对照：实际大小 / 4 倍放大 / 大图 ----
    const small = [16, 24, 32, 48, 64];
    const bufs = {};
    for (const s of small.concat([128, 256])) bufs[s] = await grab(s);

    const img = (s, cls, w) => `<img class="${cls || ''}" src="data:image/png;base64,${bufs[s].toString('base64')}" width="${w || s}">`;
    const cell = (s) => `<div class="cell"><div class="box">${img(s)}</div><span>${s}px</span></div>`;
    const zoom = (s) => `<div class="cell"><div class="box">${img(s, 'zoom')}</div><span>${s}px ×4</span></div>`;

    const html = `<html><head><meta charset="utf-8"><style>
      html,body { margin:0; }
      body { background:#faf7f0; font-family:"Microsoft YaHei",sans-serif; }
      .wrap { padding:20px 26px; }
      h4 { margin:0 0 8px; font-size:12px; font-weight:400; color:#9a9187; letter-spacing:1px; }
      .row { display:flex; align-items:flex-end; gap:22px; margin-bottom:14px; }
      .cell { display:flex; flex-direction:column; align-items:center; gap:6px; }
      .box { display:flex; align-items:center; justify-content:center; min-width:64px; min-height:64px; }
      .cell span { font-size:11px; color:#9a9187; }
      .zoom { image-rendering:pixelated; }
      .big { display:flex; gap:26px; align-items:flex-end; }
      .big .box { min-width:0; min-height:0; }
    </style></head><body><div class="wrap">
      <h4>实际大小（任务栏 / 标题栏 / 桌面）</h4>
      <div class="row">${small.map(cell).join('')}</div>
      <h4>4 倍放大（看边缘与轮廓）</h4>
      <div class="row">${small.map(zoom).join('')}</div>
      <h4>大图（窗口图标 / 宣传物料）</h4>
      <div class="row big">${img(128)}${img(256)}</div>
    </div></body></html>`;

    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise((r) => setTimeout(r, 400));
    const shot = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, 'icon-preview.png'), shot.toPNG());

    console.log('icon.png', big.length, 'bytes');
    console.log('icon.ico', fs.statSync(path.join(OUT_DIR, 'icon.ico')).size, 'bytes');
    console.log('preview ok');
    app.exit(0);
});
