// ===========================================================================
// atmosphere.js —— 视觉氛围引擎
//
// 对应清单里的第 82-101 项。分成三件事：
//   1. 时段判定（84）：晨曦 / 正午 / 黄昏 / 深夜，按系统时钟自动切
//   2. 粒子层（83、86、87、88）：水墨漂移、樱吹雪、落叶、细雨，canvas 单层渲染
//   3. 线香（96-98）：由 main.js 按倒计时进度驱动，这里只提供绘制函数
//
// 性能上的三条硬约束，写在这里以免以后被改坏：
//   · 页面不可见（document.hidden）时立刻停 RAF，不是空转
//   · 粒子数按窗口面积算，且封顶。4K 屏不会堆出 300 个粒子
//   · 贴图预渲染成离屏 canvas，每帧只做 drawImage + globalAlpha，
//     不每帧 createRadialGradient（那是 60fps 下最贵的操作之一）
// ===========================================================================

(function (global) {
    'use strict';

    // -----------------------------------------------------------------------
    // 时段
    // -----------------------------------------------------------------------
    const PHASES = [
        { key: 'dawn', label: '晨曦', from: 5, to: 8, poem: '东方既白' },
        { key: 'noon', label: '正午', from: 8, to: 17, poem: '日正当中' },
        { key: 'dusk', label: '黄昏', from: 17, to: 20, poem: '夕照入窗' },
        { key: 'night', label: '深夜', from: 20, to: 5, poem: '一灯如豆' },
    ];

    /**
     * 判断某个小时属于哪个时段。
     * 23 点、0 点、3 点都算深夜——跨零点的区间单独判，不能用 from < h < to。
     */
    function phaseOf(hour) {
        for (const p of PHASES) {
            if (p.from < p.to) {
                if (hour >= p.from && hour < p.to) return p;
            } else {
                if (hour >= p.from || hour < p.to) return p;
            }
        }
        return PHASES[1];
    }

    function currentPhase() {
        return phaseOf(new Date().getHours());
    }

    // -----------------------------------------------------------------------
    // 粒子贴图（预渲染一次，全局复用）
    // -----------------------------------------------------------------------
    const sprites = {};

    function makeCanvas(size) {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        return c;
    }

    /** 水墨：径向渐变的一团墨，边缘完全透明 */
    function spriteInk() {
        if (sprites.ink) return sprites.ink;
        const s = 160;
        const c = makeCanvas(s);
        const g = c.getContext('2d');
        const r = s / 2;
        const rg = g.createRadialGradient(r, r, 0, r, r, r);
        rg.addColorStop(0.00, 'rgba(62,52,44,0.90)');
        rg.addColorStop(0.32, 'rgba(62,52,44,0.44)');
        rg.addColorStop(0.62, 'rgba(62,52,44,0.14)');
        rg.addColorStop(1.00, 'rgba(62,52,44,0)');
        g.fillStyle = rg;
        g.fillRect(0, 0, s, s);
        // 加一点不规则：在边缘补两小块，避免每颗都是完美圆形
        g.globalAlpha = 0.18;
        g.beginPath();
        g.arc(r + 26, r - 18, 14, 0, Math.PI * 2);
        g.arc(r - 24, r + 20, 10, 0, Math.PI * 2);
        g.fill();
        sprites.ink = c;
        return c;
    }

    /** 樱花瓣：五瓣里的一片，带顶部缺口 */
    function spritePetal() {
        if (sprites.petal) return sprites.petal;
        const s = 64;
        const c = makeCanvas(s);
        const g = c.getContext('2d');
        const h = s / 2;
        g.translate(h, h);

        const lg = g.createLinearGradient(0, -h, 0, h);
        lg.addColorStop(0, 'rgba(255, 214, 224, 0.95)');
        lg.addColorStop(0.55, 'rgba(248, 180, 200, 0.88)');
        lg.addColorStop(1, 'rgba(232, 150, 175, 0.80)');
        g.fillStyle = lg;

        g.beginPath();
        g.moveTo(0, h * 0.86);
        g.bezierCurveTo(-h * 0.95, h * 0.20, -h * 0.66, -h * 0.92, 0, -h * 0.84);
        g.bezierCurveTo(h * 0.66, -h * 0.92, h * 0.95, h * 0.20, 0, h * 0.86);
        g.closePath();
        g.fill();

        // 顶部那个小缺口，用擦除做，比再画一层背景色干净
        g.globalCompositeOperation = 'destination-out';
        g.beginPath();
        g.arc(0, -h * 0.92, h * 0.20, 0, Math.PI * 2);
        g.fill();
        g.globalCompositeOperation = 'source-over';

        sprites.petal = c;
        return c;
    }

    /** 落叶：椭圆叶片 + 一条中脉 */
    function spriteLeaf() {
        if (sprites.leaf) return sprites.leaf;
        const s = 64;
        const c = makeCanvas(s);
        const g = c.getContext('2d');
        const h = s / 2;
        g.translate(h, h);

        const lg = g.createLinearGradient(0, -h, 0, h);
        lg.addColorStop(0, 'rgba(214, 152, 66, 0.92)');
        lg.addColorStop(0.6, 'rgba(198, 128, 52, 0.88)');
        lg.addColorStop(1, 'rgba(166, 100, 38, 0.82)');
        g.fillStyle = lg;

        g.beginPath();
        g.ellipse(0, 0, h * 0.40, h * 0.86, 0, 0, Math.PI * 2);
        g.fill();

        g.strokeStyle = 'rgba(120, 72, 26, 0.55)';
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(0, -h * 0.80);
        g.lineTo(0, h * 0.80);
        g.stroke();

        sprites.leaf = c;
        return c;
    }

    /** 雨丝：一条上淡下浓的竖线 */
    function spriteRain() {
        if (sprites.rain) return sprites.rain;
        const w = 8, h = 96;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        const lg = g.createLinearGradient(0, 0, 0, h);
        lg.addColorStop(0, 'rgba(120, 140, 160, 0)');
        lg.addColorStop(0.4, 'rgba(120, 140, 160, 0.42)');
        lg.addColorStop(1, 'rgba(90, 110, 130, 0.62)');
        g.fillStyle = lg;
        g.fillRect(w / 2 - 1, 0, 2, h);
        sprites.rain = c;
        return c;
    }

    // 雪 / 星 / 流萤都要出两版：深色底上一版（发光的、白的），
    // 浅色纸上一版（深一点的）。原因很直接——在米色纸面上画白点，
    // 什么都看不见；画成浅灰又像桌上的灰。一套颜色不可能同时成立
    let darkNow = false;

    /** 雪：一团边缘发虚的白，中心稍亮。硬边圆点在深色底上像白噪点 */
    function spriteSnow(dark) {
        const key = dark ? 'snow:d' : 'snow:l';
        if (sprites[key]) return sprites[key];
        const s = 48;
        const c = makeCanvas(s);
        const g = c.getContext('2d');
        const r = s / 2;
        const rg = g.createRadialGradient(r, r, 0, r, r, r);
        if (dark) {
            rg.addColorStop(0.00, 'rgba(255, 255, 255, 0.95)');
            rg.addColorStop(0.45, 'rgba(240, 246, 255, 0.62)');
            rg.addColorStop(1.00, 'rgba(220, 232, 250, 0)');
        } else {
            // 纸面上的雪：偏冷灰，压得比白更实一点才看得见
            rg.addColorStop(0.00, 'rgba(126, 140, 162, 0.85)');
            rg.addColorStop(0.45, 'rgba(140, 154, 176, 0.42)');
            rg.addColorStop(1.00, 'rgba(150, 164, 186, 0)');
        }
        g.fillStyle = rg;
        g.fillRect(0, 0, s, s);
        sprites[key] = c;
        return c;
    }

    /** 星：一个亮点带十字星芒。纯圆点在 4K 屏上只是一个像素，看不出是星星 */
    function spriteStar(dark) {
        const key = dark ? 'star:d' : 'star:l';
        if (sprites[key]) return sprites[key];
        const s = 64;
        const c = makeCanvas(s);
        const g = c.getContext('2d');
        const r = s / 2;
        const core = dark ? '255, 250, 232' : '150, 118, 62';
        const rg = g.createRadialGradient(r, r, 0, r, r, r);
        rg.addColorStop(0.00, `rgba(${core}, 0.95)`);
        rg.addColorStop(0.16, `rgba(${core}, 0.45)`);
        rg.addColorStop(0.44, `rgba(${core}, 0.10)`);
        rg.addColorStop(1.00, `rgba(${core}, 0)`);
        g.fillStyle = rg;
        g.fillRect(0, 0, s, s);
        // 星芒：一横一竖两条极细的渐变线
        const lg = g.createLinearGradient(0, r, s, r);
        lg.addColorStop(0, `rgba(${core}, 0)`);
        lg.addColorStop(0.5, `rgba(${core}, 0.55)`);
        lg.addColorStop(1, `rgba(${core}, 0)`);
        g.fillStyle = lg;
        g.fillRect(0, r - 0.6, s, 1.2);
        g.fillRect(r - 0.6, 0, 1.2, s);
        sprites[key] = c;
        return c;
    }

    /** 流萤：暖黄的一团光，边缘化得很开，像虫子在暗处一亮一暗 */
    function spriteFirefly(dark) {
        const key = dark ? 'firefly:d' : 'firefly:l';
        if (sprites[key]) return sprites[key];
        const s = 64;
        const c = makeCanvas(s);
        const g = c.getContext('2d');
        const r = s / 2;
        const core = dark ? '246, 232, 150' : '186, 132, 34';
        const rg = g.createRadialGradient(r, r, 0, r, r, r);
        rg.addColorStop(0.00, `rgba(${core}, 0.92)`);
        rg.addColorStop(0.18, `rgba(${core}, 0.52)`);
        rg.addColorStop(0.52, `rgba(${core}, 0.14)`);
        rg.addColorStop(1.00, `rgba(${core}, 0)`);
        g.fillStyle = rg;
        g.fillRect(0, 0, s, s);
        sprites[key] = c;
        return c;
    }

    /**
     * 浮尘：一束光里飘的细灰。
     *
     * 比雪还小、比雪还淡：这个场景的全部意义是「空气在动」，不是「有东西在掉」。
     * 只要有一颗粒子让人看清楚轮廓，它就从氛围变成了干扰。
     */
    function spriteDust(dark) {
        const key = dark ? 'dust:d' : 'dust:l';
        if (sprites[key]) return sprites[key];
        const s = 24;
        const c = makeCanvas(s);
        const g = c.getContext('2d');
        const r = s / 2;
        // 深色底：暖白的一点微光；浅色纸：偏暖的褐，白点在米色纸上等于没有
        const core = dark ? '255, 244, 214' : '150, 122, 82';
        const rg = g.createRadialGradient(r, r, 0, r, r, r);
        rg.addColorStop(0.00, `rgba(${core}, 0.95)`);
        rg.addColorStop(0.40, `rgba(${core}, 0.32)`);
        rg.addColorStop(1.00, `rgba(${core}, 0)`);
        g.fillStyle = rg;
        g.fillRect(0, 0, s, s);
        sprites[key] = c;
        return c;
    }

    // -----------------------------------------------------------------------
    // 粒子
    // -----------------------------------------------------------------------
    class Particle {
        constructor(kind, w, h, seeded) {
            this.kind = kind;
            this.respawn(w, h, seeded);
        }

        /** seeded=true 时散布整个屏幕；否则从屏幕外某一侧重新进场 */
        respawn(w, h, seeded) {
            const rnd = Math.random;
            if (this.kind === 'rain') {
                this.x = rnd() * (w + 240) - 120;
                this.y = seeded ? rnd() * h : -120;
                this.vy = 520 + rnd() * 420;
                this.vx = -60 - rnd() * 40;     // 斜着落，不是垂直的，垂直看着像假
                this.scale = 0.55 + rnd() * 0.55;
                // 雨丝只需要被"感觉到"，看得清就成了划痕
                this.alpha = 0.14 + rnd() * 0.18;
                this.rot = 0;
                this.vr = 0;
                this.wobble = 0;
                return;
            }

            if (this.kind === 'ink') {
                this.x = rnd() * w;
                this.y = seeded ? rnd() * h : h + 120;
                this.vy = -(6 + rnd() * 14);    // 水墨向上飘，向下飘像灰尘
                this.vx = (rnd() - 0.5) * 8;
                // 墨团太大就成了"屏幕上的污渍"。0.35-1.1 对应 56-176px，
                // 配合 0.03-0.09 的透明度，只在眼角余光里有一点水汽感
                this.scale = 0.35 + rnd() * 0.75;
                this.alpha = 0.03 + rnd() * 0.06;
                this.rot = rnd() * Math.PI * 2;
                this.vr = (rnd() - 0.5) * 0.08;
                this.wobble = rnd() * Math.PI * 2;
                return;
            }

            // sakura / leaf / snow / firefly
            this.x = rnd() * w;
            this.y = seeded ? rnd() * h : -80;

            if (this.kind === 'star') {
                // 星星不移动。留一点极慢的横向漂移会让人一直盯着找破绽，
                // 它只需要在原地一亮一暗
                this.vy = 0;
                this.vx = 0;
                this.scale = 0.13 + rnd() * 0.16;
                this.alpha = 0.40 + rnd() * 0.45;
                this.rot = 0;
                this.vr = 0;
                this.wobble = rnd() * Math.PI * 2;   // 当作闪烁的相位
                this.blink = 0.6 + rnd() * 1.6;
                return;
            }

            if (this.kind === 'snow') {
                this.vy = 16 + rnd() * 26;      // 比落叶慢得多，雪是飘下来的
                this.vx = (rnd() - 0.5) * 14;
                this.scale = 0.16 + rnd() * 0.22;
                this.alpha = 0.30 + rnd() * 0.35;
                this.rot = rnd() * Math.PI * 2;
                this.vr = (rnd() - 0.5) * 0.6;
                this.wobble = rnd() * Math.PI * 2;
                return;
            }

            if (this.kind === 'firefly') {
                this.vy = (rnd() - 0.5) * 12;   // 上下漂，不是掉下来
                this.vx = (rnd() - 0.5) * 16;
                this.scale = 0.28 + rnd() * 0.26;
                this.alpha = 0.35 + rnd() * 0.4;
                this.rot = 0;
                this.vr = 0;
                this.wobble = rnd() * Math.PI * 2;
                this.blink = 0.35 + rnd() * 0.9;
                return;
            }

            if (this.kind === 'dust') {
                // 浮尘不走「从上方飘下来」那一套：它悬在空气里，只随气流挪一点。
                // 初速给到 ±7，屏幕宽 1200 时横穿要将近三分钟，几乎看不出在动
                this.x = rnd() * w;
                this.y = rnd() * h;
                this.vy = (rnd() - 0.5) * 7;
                this.vx = (rnd() - 0.5) * 5;
                this.scale = 0.35 + rnd() * 0.95;
                this.alpha = 0.14 + rnd() * 0.26;
                this.rot = 0;
                this.vr = 0;
                this.wobble = rnd() * Math.PI * 2;
                return;
            }

            if (this.kind === 'ripple') {
                // 涟漪：位置不动，靠 rot 当「扩散到第几成」的进度条。
                // 每圈寿命 5-9 秒，扩散半径 90-180，稀疏到平均一屏七八圈——
                // 密了就成了雨点打在水面上，不是纸上的一点回声
                this.x = rnd() * w;
                this.y = rnd() * h;
                this.vy = 0;
                this.vx = 0;
                this.rot = seeded ? rnd() * 0.7 : 0;
                this.vr = 0;
                this.life = 5 + rnd() * 4;
                this.scale = 90 + rnd() * 90;
                this.alpha = 0.10 + rnd() * 0.10;
                this.wobble = 0;
                return;
            }

            this.vy = 26 + rnd() * 44;
            this.vx = (rnd() - 0.5) * 26;
            // 片子要小。0.5 以上就有一枚硬币那么大，飘过去会在字上盖一块
            this.scale = 0.24 + rnd() * 0.28;
            // 透明度压到 0.6 以下，不然浅色背景上像贴纸，深色背景上像反光
            this.alpha = 0.28 + rnd() * 0.26;
            this.rot = rnd() * Math.PI * 2;
            this.vr = (rnd() - 0.5) * 2.0;
            this.wobble = rnd() * Math.PI * 2;
        }

        step(dt, w, h) {
            const t = dt / 1000;
            this.wobble += t * 1.6;

            if (this.kind === 'rain') {
                this.x += this.vx * t;
                this.y += this.vy * t;
                if (this.y > h + 130 || this.x < -160) this.respawn(w, h, false);
                return;
            }

            if (this.kind === 'ink') {
                this.y += this.vy * t;
                // 横向用正弦摆，墨团才像在水中散开，而不是匀速平移
                this.x += (this.vx + Math.sin(this.wobble) * 9) * t;
                this.rot += this.vr * t;
                if (this.y < -160) this.respawn(w, h, false);
                return;
            }

            if (this.kind === 'star') {
                // 位置不动，只有闪烁。窗口变窄时把越界的星星收回来看得见的范围
                if (this.x > w + 40 || this.y > h + 40) this.respawn(w, h, true);
                return;
            }

            if (this.kind === 'firefly') {
                // 两轴都走正弦，轨迹是缓慢的闭合环，不会像直线漂移那样"穿堂而过"
                this.x += (this.vx + Math.sin(this.wobble * 0.7) * 14) * t;
                this.y += (this.vy + Math.cos(this.wobble * 0.9) * 12) * t;
                // 撞到边上就折返，别让它跑出屏幕再也不回来
                if (this.x < -40) this.x = -40;
                if (this.x > w + 40) this.x = w + 40;
                if (this.y < -40) this.y = -40;
                if (this.y > h + 40) this.y = h + 40;
                return;
            }

            if (this.kind === 'dust') {
                // 两个不同频率的正弦叠加，轨迹就不是标准圆或正弦线。
                // 只用一条 sin 的话，盯久了能看出粒子在走波浪，很像程序
                this.x += (this.vx + Math.sin(this.wobble * 0.6) * 6) * t;
                this.y += (this.vy + Math.cos(this.wobble * 0.43) * 5) * t;
                // 出界就从另一边补回来。尘埃不该有「飘走」这件事——屏幕外
                // 也是同一间屋子，粒子数掉了会更明显
                if (this.x < -30) this.x = w + 30;
                else if (this.x > w + 30) this.x = -30;
                if (this.y < -30) this.y = h + 30;
                else if (this.y > h + 30) this.y = -30;
                return;
            }

            if (this.kind === 'ripple') {
                this.rot += t / this.life;
                if (this.rot >= 1) this.respawn(w, h, false);
                return;
            }

            this.y += this.vy * t;
            this.x += (this.vx + Math.sin(this.wobble) * 22) * t;
            this.rot += this.vr * t;
            if (this.y > h + 90 || this.x < -110 || this.x > w + 110) this.respawn(w, h, false);
        }

        draw(ctx) {
            // 涟漪不是贴图，是两条弧：先单独画完，不走下面那套「取图-旋转-缩放」
            if (this.kind === 'ripple') {
                const p = Math.max(0, Math.min(1, this.rot));
                const r = this.scale * p;
                // sin(πp) 让它在出生和消失两端都是全透明，不会出现一个硬边圆
                // 突然出现或突然断掉
                const fade = Math.sin(Math.PI * p);
                ctx.globalAlpha = this.alpha * fade;
                ctx.strokeStyle = darkNow ? 'rgba(224, 236, 248, 1)' : 'rgba(118, 130, 146, 1)';
                ctx.lineWidth = 1.1;
                ctx.beginPath();
                ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
                ctx.stroke();
                // 第二圈小一号、淡一半：单圈看着像选中框，双圈才像水面
                ctx.globalAlpha *= 0.45;
                ctx.beginPath();
                ctx.arc(this.x, this.y, r * 0.7, 0, Math.PI * 2);
                ctx.stroke();
                return;
            }

            const img = this.kind === 'rain' ? spriteRain()
                : this.kind === 'ink' ? spriteInk()
                    : this.kind === 'sakura' ? spritePetal()
                        : this.kind === 'snow' ? spriteSnow(darkNow)
                            : this.kind === 'star' ? spriteStar(darkNow)
                                : this.kind === 'firefly' ? spriteFirefly(darkNow)
                                    : this.kind === 'dust' ? spriteDust(darkNow)
                                        : spriteLeaf();

            // 星星和流萤的亮暗要自己算：一个闪、一个呼吸。
            // 用 sin 而不是随机，随机跳变看着像灯泡接触不良
            if (this.kind === 'star') {
                ctx.globalAlpha = this.alpha * (0.55 + 0.45 * (0.5 + 0.5 * Math.sin(this.wobble * this.blink)));
            } else if (this.kind === 'firefly') {
                ctx.globalAlpha = this.alpha * (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(this.wobble * this.blink)));
            } else {
                ctx.globalAlpha = this.alpha;
            }

            if (this.kind === 'ink') {
                // 墨团不旋转，只按 scale 缩放，旋转会让径向渐变露馅
                const size = img.width * this.scale;
                ctx.drawImage(img, this.x - size / 2, this.y - size / 2, size, size);
                return;
            }

            ctx.save();
            ctx.translate(this.x, this.y);
            ctx.rotate(this.rot);
            const sw = img.width * this.scale;
            const sh = img.height * this.scale;
            ctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);
            ctx.restore();
        }
    }

    // -----------------------------------------------------------------------
    // 主控
    // -----------------------------------------------------------------------
    const ATM = {
        phase: currentPhase(),
        kind: 'ink',
        enabled: true,
        quality: 'full',
        autoPhase: true,
        _canvas: null,
        _ctx: null,
        _particles: [],
        _raf: 0,
        _last: 0,
        _w: 0,
        _h: 0,
        _onPhaseChange: null,

        /**
         * @param {HTMLCanvasElement} canvas
         * @param {{kind?:string, enabled?:boolean, quality?:string, onPhaseChange?:Function}} opt
         */
        init(canvas, opt) {
            if (!canvas) return;
            opt = opt || {};
            this._canvas = canvas;
            this._ctx = canvas.getContext('2d', { alpha: true });

            this.kind = opt.kind || this.kind;
            this.enabled = opt.enabled !== false;
            this.quality = opt.quality || this.quality;
            this._onPhaseChange = opt.onPhaseChange || null;

            this.resize();
            this._bindResize();
            this._bindVisibility();
            this._watchPhase();

            this.applyPhase(document.body, true);
            this.rebuild();
            if (this.enabled) this.start();
        },

        _bindResize() {
            let timer = 0;
            window.addEventListener('resize', () => {
                clearTimeout(timer);
                timer = setTimeout(() => {
                    this.resize();
                    this.rebuild();
                }, 180);
            });
        },

        _bindVisibility() {
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) this.stop();
                else if (this.enabled) this.start();
            });
            // 窗口最小化时 visibilitychange 不一定触发，补一刀
            window.addEventListener('blur', () => { if (this.enabled) this.stop(); });
            window.addEventListener('focus', () => { if (this.enabled) this.start(); });
        },

        /** 每分钟看一次时钟，跨过时段边界时切主题。不用 setInterval 精确到秒，没必要 */
        _watchPhase() {
            setInterval(() => {
                // 用户关了"按时段自动切换"就锁在当前时段，不再跟时钟走
                if (!this.autoPhase) return;
                const p = currentPhase();
                if (p.key !== this.phase.key) {
                    this.phase = p;
                    this.applyPhase(document.body, false);
                }
            }, 60 * 1000);
        },

        /**
         * 把时段写进 body[data-phase]，CSS 那一侧靠这个选择器换配色。
         * @param {HTMLElement} el
         * @param {boolean} silent 初始化时静默，不触发回调
         */
        applyPhase(el, silent) {
            if (!el) return;
            el.setAttribute('data-phase', this.phase.key);
            const badge = document.getElementById('phase-badge');
            if (badge) {
                // 分片写，不写成一句 "深夜 · 一灯如豆"：
                // 整句进字典要维护 4×4 种组合，分片只要 8 条，
                // 而且切语言时 apply 能按 data-i18n 逐片重翻
                const T = (x) => (window.I18N ? I18N.t(x) : x);
                badge.innerHTML = `<span data-i18n="${this.phase.label}">${T(this.phase.label)}</span>`
                    + ' · '
                    + `<span data-i18n="${this.phase.poem}">${T(this.phase.poem)}</span>`;
            }
            if (!silent && this._onPhaseChange) this._onPhaseChange(this.phase);
        },

        resize() {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = window.innerWidth;
            const h = window.innerHeight;
            this._w = w;
            this._h = h;
            this._canvas.width = Math.round(w * dpr);
            this._canvas.height = Math.round(h * dpr);
            this._canvas.style.width = w + 'px';
            this._canvas.style.height = h + 'px';
            // 用 setTransform 而不是逐帧 scale，省掉每帧一次矩阵乘法
            this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        },

        /** 粒子数按面积算。面积大就多，但封顶，否则 4K 屏会拖慢 */
        _count() {
            if (!this.enabled || this.kind === 'none') return 0;
            const area = this._w * this._h;
            let n = Math.round(area / 82000);
            if (this.kind === 'rain') n = Math.round(n * 1.6);
            if (this.kind === 'ink') n = Math.round(n * 0.8);
            // 雪和星本来就该密：雪稀了像坏点，星星只有几颗不像星空
            if (this.kind === 'snow') n = Math.round(n * 2.0);
            if (this.kind === 'star') n = Math.round(n * 2.6);
            // 流萤是几只虫，多了就成了烟花
            if (this.kind === 'firefly') n = Math.round(n * 0.9);
            // 浮尘是「空气里的灰」，稀了会让人怀疑屏幕脏了，得密一点
            if (this.kind === 'dust') n = Math.round(n * 2.2);
            // 涟漪相反：一圈圈水面波纹，密了像下雨
            if (this.kind === 'ripple') n = Math.round(n * 0.4);

            const cap = this.kind === 'rain' ? 34
                : this.kind === 'snow' ? 40
                    : this.kind === 'star' ? 46
                        : this.kind === 'firefly' ? 12
                            : this.kind === 'dust' ? 44
                                : this.kind === 'ripple' ? 7
                                    : 16;
            n = Math.max(4, Math.min(n, cap));
            if (this.quality === 'lite') n = Math.round(n * 0.5);
            return n;
        },

        rebuild() {
            const n = this._count();
            this._particles = [];
            if (!n) return;
            for (let i = 0; i < n; i++) {
                this._particles.push(new Particle(this.kind, this._w, this._h, true));
            }
        },

        start() {
            if (this._raf || !this.enabled || !this._particles.length) return;
            this._last = performance.now();
            const loop = (now) => {
                // 单帧超过 100ms 视为卡顿/刚从后台回来，直接丢弃这一帧，
                // 否则 dt 过大会让所有粒子瞬移到屏幕外，看起来像"闪了一下"
                const dt = Math.min(now - this._last, 100);
                this._last = now;
                this._tick(dt);
                this._raf = requestAnimationFrame(loop);
            };
            this._raf = requestAnimationFrame(loop);
        },

        stop() {
            if (this._raf) cancelAnimationFrame(this._raf);
            this._raf = 0;
        },

        _tick(dt) {
            const ctx = this._ctx;
            // 每帧读一次就够了。雪/星/萤有两版贴图，深色底用发光的那版，
            // 浅色纸用深一点的那版；换主题时不用重建粒子
            darkNow = document.body.classList.contains('night-mode');
            if (!ctx) return;
            ctx.clearRect(0, 0, this._w, this._h);
            for (const p of this._particles) {
                p.step(dt, this._w, this._h);
                p.draw(ctx);
            }
            ctx.globalAlpha = 1;
        },

        /** 换天气：ink / sakura / leaf / rain / snow / star / firefly / dust / ripple / none */
        setKind(kind) {
            this.kind = kind;
            if (kind === 'none' || !this.enabled) {
                this.stop();
                this._particles = [];
                if (this._ctx) this._ctx.clearRect(0, 0, this._w, this._h);
                return;
            }
            this.rebuild();
            if (this.enabled) this.start();
        },

        setEnabled(on) {
            this.enabled = !!on;
            if (!this.enabled) {
                this.stop();
                this._particles = [];
                if (this._ctx) this._ctx.clearRect(0, 0, this._w, this._h);
            } else {
                this.rebuild();
                this.start();
            }
        },

        /** 'full' | 'lite'。lite 减半粒子，给低配机和控制台调试用 */
        setQuality(q) {
            this.quality = q === 'lite' ? 'lite' : 'full';
            this.rebuild();
            if (this.enabled) this.start();
        },
    };

    // -----------------------------------------------------------------------
    // 线香（第 96-98 项）
    // 由 main.js 的倒计时每 250ms 调一次 updateIncense(0~1)
    // -----------------------------------------------------------------------
    const INCENSE_GEOM = { top: 36, bottom: 108 };

    function updateIncense(progress) {
        const el = document.getElementById('incense');
        if (!el) return;
        const p = Math.max(0, Math.min(1, progress || 0));
        const y = INCENSE_GEOM.top + (INCENSE_GEOM.bottom - INCENSE_GEOM.top) * p;

        const body = el.querySelector('.incense-body');
        const ember = el.querySelector('.incense-ember');
        const smoke = el.querySelector('.incense-smoke-group');

        if (body) {
            body.setAttribute('y', y.toFixed(1));
            body.setAttribute('height', Math.max(0, INCENSE_GEOM.bottom - y).toFixed(1));
        }
        if (ember) {
            ember.setAttribute('cy', y.toFixed(1));
            // 快燃尽时火点变小，不然它会一直亮着像是没烧
            ember.setAttribute('r', (2.6 * (1 - p * 0.55)).toFixed(2));
        }
        // 烟必须从火点上方升起。不加这一句，烧到一半时烟还飘在香顶原来的位置，
        // 看上去像"烟和香头脱节了"
        if (smoke) smoke.setAttribute('transform', `translate(0 ${(y - INCENSE_GEOM.top).toFixed(1)})`);
    }

    function setIncenseLit(lit) {
        const el = document.getElementById('incense');
        if (!el) return;
        el.classList.toggle('is-lit', !!lit);
        if (!lit) updateIncense(0);
    }

    global.Atmosphere = ATM;
    global.Incense = { update: updateIncense, lit: setIncenseLit };
    global.phaseOf = phaseOf;
    global.currentPhase = currentPhase;
    global.ATMO_PHASES = PHASES;

})(window);
