/* ==========================================================================
   ui.js —— 界面胶水层（原 effects.js + bits-boot.js 合并，去掉已被组件取代的代码）
     ① 光斑 / 光标框 / 便当折线     ② uiverse 原文组件挂载
     ③ React Bits 数据桥接           ④ 事件适配（AI 拆解 → ThoughtLine）
   ========================================================================== */
(function () {
    'use strict';

    const doc = document;
    const $ = (s, r) => (r || doc).querySelector(s);
    const $$ = (s, r) => Array.from((r || doc).querySelectorAll(s));
    const raf = window.requestAnimationFrame.bind(window);

    // ---------------------------------------------------------------------
    // ① 质感
    // ---------------------------------------------------------------------
    function initAura() {
        if ($('.glass-aura')) return;
        const box = doc.createElement('div');
        box.className = 'glass-aura';
        box.setAttribute('aria-hidden', 'true');
        box.innerHTML = '<i></i><i></i><i></i>';
        doc.body.insertBefore(box, doc.body.firstChild);
    }

    function initCursorFrame() {
        if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return;
        if ($('#cursor-frame')) return;
        const box = doc.createElement('div');
        box.id = 'cursor-frame';
        box.setAttribute('aria-hidden', 'true');
        box.innerHTML = '<i></i><i></i><i></i><i></i>';
        doc.body.appendChild(box);

        let tx = -200, ty = -200, x = -200, y = -200, visible = false;
        doc.addEventListener('pointermove', (e) => {
            tx = e.clientX;
            ty = e.clientY;
            if (!visible) {
                visible = true;
                box.classList.add('is-on');
            }
            box.classList.toggle('is-over-input', !!e.target.closest('input, textarea, select, [contenteditable="true"]'));
        }, { passive: true });
        doc.addEventListener('pointerleave', () => {
            box.classList.remove('is-on');
            visible = false;
        });
        (function loop() {
            x += (tx - x) * 0.18;
            y += (ty - y) * 0.18;
            box.style.transform = 'translate3d(' + x.toFixed(2) + 'px, ' + y.toFixed(2) + 'px, 0)';
            raf(loop);
        })();
    }

    function initBentoSpark() {
        let canvas = $('canvas.bento-spark');
        if (!canvas) {
            const host = $('.bento .data-item') || $('.bento');
            if (!host) return;
            canvas = doc.createElement('canvas');
            canvas.className = 'bento-spark';
            host.appendChild(canvas);
        }
        if (canvas.dataset.drawn) return;
        canvas.dataset.drawn = '1';
        drawSpark(canvas);
    }

    function drawSpark(canvas) {
        const ctx = canvas.getContext('2d');
        let t = 0;
        function draw() {
            const dpr = window.devicePixelRatio || 1;
            const w = canvas.clientWidth || 260;
            const h = canvas.clientHeight || 40;
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, h);
            const n = 48;
            const pts = [];
            for (let i = 0; i <= n; i++) {
                const phase = (i / n) * Math.PI * 2 + t;
                pts.push([(i / n) * w, h - (0.4 + 0.28 * Math.sin(phase) + 0.1 * Math.sin(phase * 2.7 + 1.4)) * h * 0.9 - 2]);
            }
            const grad = ctx.createLinearGradient(0, 0, 0, h);
            grad.addColorStop(0, 'rgba(200,81,47,0.20)');
            grad.addColorStop(1, 'rgba(200,81,47,0)');
            ctx.beginPath();
            ctx.moveTo(0, h);
            pts.forEach((p) => ctx.lineTo(p[0], p[1]));
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fillStyle = grad;
            ctx.fill();
            ctx.beginPath();
            pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
            ctx.strokeStyle = 'rgba(200,81,47,0.7)';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            const last = pts[pts.length - 1];
            ctx.beginPath();
            ctx.arc(last[0] - 2, last[1], 2.6, 0, Math.PI * 2);
            ctx.fillStyle = 'rgb(200,81,47)';
            ctx.fill();
            t += 0.012;
            canvas._raf = raf(draw);
        }
        draw();
    }

    // ---------------------------------------------------------------------
    // ② uiverse 原文组件
    // ---------------------------------------------------------------------
    function mountNightSwitch() {
        const mount = $('#uiverse-night');
        if (!mount || !window.UNIVERSE || mount.dataset.mounted) return;
        mount.dataset.mounted = '1';
        mount.innerHTML = window.UNIVERSE.night.html;

        const input = $('.theme-switch__checkbox', mount);
        if (!input) return;
        const sync = () => {
            input.checked = doc.body.classList.contains('night-mode');
        };
        sync();
        input.addEventListener('change', () => {
            try {
                if (typeof onDayNightChange === 'function') {
                    onDayNightChange({ value: input.checked ? 'night' : 'day' });
                }
            } catch (e) {
                doc.body.classList.toggle('night-mode', input.checked);
            }
        });
        new MutationObserver(sync).observe(doc.body, { attributes: true, attributeFilter: ['class'] });
    }

    function iframeDoc(html, css) {
        return '<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body style="margin:0;display:grid;place-items:center;height:100%;background:transparent">' + html + '</body></html>';
    }

    function mountDialDeco() {
        const host = $('#dial-deco');
        if (!host || !window.UNIVERSE || host.dataset.mounted) return;
        host.dataset.mounted = '1';
        [['deco-a', 'z4drus'], ['deco-b', 'elijah']].forEach(([cls, key]) => {
            const frame = doc.createElement('iframe');
            frame.className = cls;
            frame.setAttribute('scrolling', 'no');
            frame.setAttribute('title', 'decoration');
            frame.srcdoc = iframeDoc(window.UNIVERSE[key].html, window.UNIVERSE[key].css);
            host.appendChild(frame);
        });
    }

    // 把几个显眼的原生复选框换成 uiverse 的 checkbox 原文结构
    const CHECKBOX_IDS = ['paper-mode', 'web-ai-toggle', 'set-glass'];
    function upgradeCheckboxes() {
        if (!window.UNIVERSE) return;
        CHECKBOX_IDS.forEach((id) => {
            const input = doc.getElementById(id);
            if (!input || input.closest('.checkbox-wrapper')) return;
            const parent = input.parentNode;
            const wrap = doc.createElement('span');
            wrap.className = 'checkbox-wrapper';
            // 保留原 id 不改名：main.js 里 getElementById('paper-mode') 这类调用
            // 一旦找不到元素，纸面模式 / 网页 AI / 玻璃效果会静默失效
            const uivId = id;
            // 先把 wrapper 放进原位置，再把 input 挪进去（反过来会 appendChild 到自己里）
            parent.insertBefore(wrap, input);
            wrap.appendChild(input);
            const label = doc.createElement('label');
            label.setAttribute('for', uivId);
            label.innerHTML = '<div class="tick_mark"></div>';
            wrap.appendChild(label);
        });
    }

    // ---------------------------------------------------------------------
    // ②' 圆盘拖动与"点圆盘开始"打架
    //
    // CometDial 用 pointer capture 处理拖动，松手后浏览器照样会补一个 click，
    // 这个 click 冒泡到 .focus-wrapper 就当成"点圆盘开始"——
    // 于是每次调完时长手一松，一场专注就自己开始了。
    // 这里在 capture 阶段截住那次 click。阈值和组件自己的 Qv(8px) 对齐。
    // ---------------------------------------------------------------------
    function guardDialDrag() {
        const wrap = doc.querySelector('.focus-wrapper');
        if (!wrap) return;
        let downAt = null;
        let dragged = false;
        wrap.addEventListener('pointerdown', (e) => {
            if (!e.target.closest('.comet-dial__ring')) return;
            downAt = [e.clientX, e.clientY];
            dragged = false;
        }, true);
        wrap.addEventListener('pointermove', (e) => {
            if (!downAt) return;
            if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 8) dragged = true;
        }, true);
        wrap.addEventListener('click', (e) => {
            if (!dragged) return;
            dragged = false;
            downAt = null;
            e.stopPropagation();
            e.preventDefault();
        }, true);
        wrap.addEventListener('pointerup', () => { downAt = null; }, true);
    }

    // ---------------------------------------------------------------------
    // ③ React Bits 桥接
    // ---------------------------------------------------------------------
    function initBits() {
        if (!window.Bits) {
            console.warn('[bits] React Bits 包没加载');
            return;
        }
        doc.body.classList.add('has-bits');
        window.Bits.mountAll();
        $$('.nav-btn[data-idx]').forEach((el) => { el.style.display = 'none'; });

        const stats = { minutes: 0, count: 0, pct: 0, goal: 120 };
        const num = (id) => {
            const el = doc.getElementById(id);
            const m = el && String(el.textContent).match(/\d+/);
            return m ? Number(m[0]) : 0;
        };
        function readStats() {
            const next = { minutes: num('today-focus-time'), count: num('today-focus-count'), pct: num('goal-progress-text') };
            if (next.minutes !== stats.minutes || next.count !== stats.count || next.pct !== stats.pct) {
                Object.assign(stats, next);
                window.Bits.setStats(stats);
            }
        }
        new MutationObserver(readStats).observe(doc.body, { subtree: true, childList: true, characterData: true });
        readStats();

        // 专注中把圆盘换成倒计时
        let last = -1;
        setInterval(() => {
            if (typeof isFocusing !== 'undefined' && isFocusing && typeof focusState !== 'undefined') {
                const left = focusState.paused ? focusState.remainMs : Math.max(0, focusState.deadline - Date.now());
                const mins = Math.max(0, Math.ceil(left / 60000));
                if (mins !== last) {
                    last = mins;
                    window.Bits.setDial(mins, true);
                }
            } else {
                let v = 25;
                try {
                    v = Number((window.Store && window.Store.settings && window.Store.settings.lastFocusMin) || 25);
                } catch (e) { v = 25; }
                if (v !== last) {
                    last = v;
                    window.Bits.setDial(v, false);
                }
            }
        }, 1000);
    }

    // ---------------------------------------------------------------------
    // ④ 事件适配
    // ---------------------------------------------------------------------
    window.traceBreakdown = async function (btn) {
        if (!window.Bits) {
            if (typeof aiBreakdown === 'function') return aiBreakdown(btn);
            return;
        }
        const t0 = performance.now();
        window.Bits.setThought([], true, 0);
        const timer = setInterval(() => window.Bits.setThought([], true, performance.now() - t0), 100);
        try {
            if (typeof aiBreakdown === 'function') await aiBreakdown(btn);
        } catch (e) { /* aiBreakdown 自己会提示 */ }
        clearInterval(timer);
        const result = doc.getElementById('ai-result-box');
        const text = result ? result.innerText : '';
        let steps = text.split('\n').map((s) => s.trim()).filter(Boolean)
            .map((s) => s.replace(/^(\d+[.、)]|[-·•])\s*/, ''))
            .filter((s) => s.length > 1 && s.length < 120).slice(0, 6);
        if (!steps.length) steps = ['没有解析出步骤，可以再拆一次'];
        window.Bits.setThought(steps, false, performance.now() - t0);
    };

    // ---------------------------------------------------------------------
    // sidebar icon: stacked squares (uiverse vikas7754/evil-mule-52 structure)
    function mountNavIcons() {
        document.querySelectorAll('.line-sidebar__item').forEach((item) => {
            if (item.querySelector('.nav-ico')) return;
            const ico = doc.createElement('span');
            ico.className = 'nav-ico';
            ico.innerHTML = '<span class="layer"><span></span><span></span><span></span><span></span><span class="glyph">&#10022;</span></span>';
            item.insertBefore(ico, item.firstChild);
        });
    }

    // holo cursor: use qingyang.css .holo-wrap + 4 corner-accent (original CSS)
    function initHoloCursor() {
        if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return;
        if (document.querySelector('.holo-wrap')) return;
        const wrap = document.createElement('div');
        wrap.className = 'holo-wrap';
        wrap.setAttribute('aria-hidden', 'true');
        wrap.innerHTML = '<div class="corner-accent"></div><div class="corner-accent"></div><div class="corner-accent"></div><div class="corner-accent"></div>';
        document.body.appendChild(wrap);
        let tx = -400, ty = -400, x = -400, y = -400;
        document.addEventListener('pointermove', (e) => { tx = e.clientX; ty = e.clientY; }, { passive: true });
        (function loop() {
            x += (tx - x) * 0.22; y += (ty - y) * 0.22;
            wrap.style.transform = 'translate3d(' + (x - 24) + 'px,' + (y - 14) + 'px,0)';
            requestAnimationFrame(loop);
        })();
    }

    // 侧栏原来有个「☀ 日间 / ☾ 夜间」胶囊按钮。设置页「外观与氛围」里
    // 已经有「日夜外观」三档下拉（跟随时间 / 始终日间 / 始终夜间），
    // 两个入口写的是同一件事，而胶囊只有两态、切完会覆盖掉"跟随时间"。
    // 留设置页那个，侧栏这个删掉。

    function boot() {
        initAura();
        initHoloCursor();
        mountDialDeco();
        guardDialDrag();
        upgradeCheckboxes();
        initBits();
        mountNavIcons();
        setTimeout(mountNavIcons, 700);
        setTimeout(mountNavIcons, 1800);
        initBentoSpark();
    }

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
