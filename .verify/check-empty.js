// 空课表占位 + 每日一句句子池 的验收。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-empty.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const out = [];
const log = (s) => { out.push(s); };
let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
    if (cond) { pass += 1; log(`PASS  ${name}${extra ? '  ' + extra : ''}`); }
    else { fail += 1; log(`FAIL  ${name}${extra ? '  ' + extra : ''}`); }
};

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-empty-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,            // 隐藏窗口默认不重绘，不开这个截图会拿到旧帧
            backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (code) => win.webContents.executeJavaScript(code);

    // 干净的一份 store：没有课
    await js(`localStorage.removeItem('luojiaStoreV2'); 'ok'`);
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1200));

    // 隐藏窗口不产生帧，CSS 过渡永远停在起始值（量颜色会量到旧色）。
    // 这里只量排版和配色，把过渡停掉。
    const killMotion = `(function(){
        const s = document.createElement('style');
        s.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
        document.head.appendChild(s);
        return true;
    })()`;
    await js(killMotion);

    // 切到课程表
    await js(`(function(){
        const b = [...document.querySelectorAll('.nav-btn')].find(x => x.textContent.includes('课程表'));
        if (b) b.click();
        return !!b;
    })()`);
    await new Promise((r) => setTimeout(r, 500));

    // ---------------- 1. 空状态排版 ----------------
    const layout = await js(`(function(){
        const grid = document.getElementById('tt-grid');
        const tip = grid.querySelector('.empty-tip');
        if (!tip) return { found: false };
        const gr = grid.getBoundingClientRect();
        const tr = tip.getBoundingClientRect();
        const cs = getComputedStyle(tip);
        const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
        return {
            found: true,
            isEmpty: grid.classList.contains('is-empty'),
            display: getComputedStyle(grid).display,
            gridW: Math.round(gr.width),
            gridH: Math.round(gr.height),
            tipW: Math.round(tr.width),
            tipH: Math.round(tr.height),
            lines: Math.round(tr.height / lineH),
            cols: getComputedStyle(grid).gridTemplateColumns,
            scrollX: grid.scrollWidth - grid.clientWidth,
        };
    })()`);

    log('---- 空课表占位 ----');
    log(JSON.stringify(layout));
    ok('空状态元素存在', layout.found === true);
    ok('grid 切到 is-empty 布局', layout.isEmpty === true && layout.display === 'flex', layout.display);
    ok('占位文本宽度 > 200px（不再被挤成竖排）', layout.tipW > 200, layout.tipW + 'px');
    ok('占位文本不超过 3 行', layout.lines <= 3, layout.lines + ' 行');
    ok('空状态容器有高度', layout.gridH >= 120, layout.gridH + 'px');
    ok('没有横向溢出', layout.scrollX <= 1, layout.scrollX + 'px');

    // 截图留档
    await new Promise((r) => setTimeout(r, 300));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(__dirname, '09-timetable-empty.png'), img.toPNG());

    // ---------------- 2. 有课后恢复网格 ----------------
    await js(`(function(){
        Store.replaceCourses([{ name:'高等数学', weekday:1, from:1, to:2, place:'教三201', weeks:'1-16' }]);
        renderTimetable();
        return 'ok';
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    const after = await js(`(function(){
        const grid = document.getElementById('tt-grid');
        const cs = getComputedStyle(grid);
        return {
            isEmpty: grid.classList.contains('is-empty'),
            display: cs.display,
            cols: cs.gridTemplateColumns.split(' ').length,
            courses: grid.querySelectorAll('.tt-course').length,
            rows: grid.style.gridTemplateRows,
        };
    })()`);
    log('---- 有课后 ----');
    log(JSON.stringify(after));
    ok('有课后退出 is-empty', after.isEmpty === false && after.display === 'grid');
    ok('列数回到 8 列（节次 + 7 天）', after.cols === 8, after.cols + ' 列');
    ok('课程块渲染出来', after.courses === 1, after.courses + ' 个');
    ok('行高模板重新设置', /repeat\(\d+, 54px\)/.test(after.rows), after.rows);

    // ---------------- 3. 清空后回到空状态 ----------------
    await js(`(function(){ Store.replaceCourses([]); renderTimetable(); return 'ok'; })()`);
    await new Promise((r) => setTimeout(r, 300));
    const back = await js(`(function(){
        const grid = document.getElementById('tt-grid');
        const tip = grid.querySelector('.empty-tip');
        const tr = tip ? tip.getBoundingClientRect() : null;
        return { isEmpty: grid.classList.contains('is-empty'), rows: grid.style.gridTemplateRows, tipW: tr ? Math.round(tr.width) : 0 };
    })()`);
    log('---- 清空后 ----');
    log(JSON.stringify(back));
    ok('清空后回到空状态', back.isEmpty === true && back.tipW > 200, back.tipW + 'px');
    ok('清空后行模板已重置', back.rows === '' || back.rows == null, String(back.rows));

    // ---------------- 4. 每日一句句子池 ----------------
    const quotes = await js(`(function(){
        const box = document.getElementById('quote-box');
        return {
            // 2026-12-02 起 QUOTES 是 { zh, en } 配对表，不再是一串字符串
            total: QUOTES.length,
            uniq: new Set(QUOTES.map(q => q.zh)).size,
            empty: QUOTES.filter(q => !q || !q.zh || !q.zh.trim() || !q.en || !q.en.trim()).length,
            longest: Math.max(...QUOTES.map(q => q.zh.length)),
            today: box ? box.innerText.trim() : null,
            inPool: box ? QUOTES.some(q => q.zh === box.innerText.trim() || q.en === box.innerText.trim()) : false,
            // 第 20 轮：语录只留跟专注相关的，立志/功名类不该再混进来
            offTopic: QUOTES.filter(q => /功名|誓不还|少年侠气|一诺千金|壮气|青云之志/.test(q.zh)),
        };
    })()`);
    log('---- 每日一句 ----');
    log(JSON.stringify(quotes));
    ok('句子池 >= 45 条（收窄之后仍要够一个多月不重样）', quotes.total >= 45, quotes.total + ' 条');
    ok('无重复', quotes.uniq === quotes.total, quotes.uniq + '/' + quotes.total);
    ok('无空句', quotes.empty === 0);
    ok('最长不超过 48 字（卡片放得下）', quotes.longest <= 48, quotes.longest + ' 字');
    ok('今日一句来自句子池', quotes.inPool === true, quotes.today);
    ok('不再留立志/功名类的句子（和下面那行周数据不在一个话语体系）',
        quotes.offTopic.length === 0, quotes.offTopic.join(' / '));

    // 连续 50 天不重复（池子 51 条，取句公式按天 +1 递进）
    const seq = await js(`(function(){
        const seen = new Set();
        const base = new Date();
        for (let i = 0; i < 50; i++) {
            const d = new Date(base.getTime() + i * 86400000);
            const idx = (d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate()) % QUOTES.length;
            seen.add(QUOTES[idx].zh);
        }
        return { days: 50, distinct: seen.size };
    })()`);
    ok('连续 50 天不重复', seq.distinct === 50, seq.distinct + '/50');

    // 长句在卡片里不溢出（先切到放着这句的那一页，否则量到的是 display:none）
    const wrap = await js(`(async function(){
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const box = document.getElementById('quote-box');
        const pane = box.closest('.tab-pane');
        const btn = [...document.querySelectorAll('.nav-btn')]
            .find(b => (b.getAttribute('onclick') || '').includes(pane.id));
        if (btn) btn.click();
        await wait(200);

        const parseRGB = (s) => (s.match(/[\\d.]+/g) || []).map(Number);
        const effBg = (el) => {
            let n = el;
            while (n && n !== document.documentElement) {
                const c = parseRGB(getComputedStyle(n).backgroundColor);
                if (c.length >= 3 && (c[3] === undefined || c[3] > 0.55)) return c.slice(0, 3);
                n = n.parentElement;
            }
            return [255, 255, 255];
        };
        const lum = (c) => {
            const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
            return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
        };
        const contrast = (el) => {
            const a = lum(parseRGB(getComputedStyle(el).color));
            const b = lum(effBg(el));
            const hi = Math.max(a, b); const lo = Math.min(a, b);
            return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
        };

        const long = QUOTES.reduce((a, b) => a.zh.length > b.zh.length ? a : b).zh;
        const old = box.innerText;
        box.innerText = long;
        const r = box.getBoundingClientRect();

        // 走真实入口切主题：浅纸色 / 深纸色各量一次
        // 卡片有 0.5s 背景过渡，切完必须等，否则 getComputedStyle 拿到的是旧色
        const measure = (label) => ({ label, contrast: contrast(box), color: getComputedStyle(box).color, bg: effBg(box).join(',') });
        const now = measure('当前');
        applyCustomTheme('#f5f1e6', '#c84b31');
        await wait(800);
        const light = measure('浅纸色');
        applyCustomTheme('#1b1e24', '#e0705a');
        await wait(800);
        const dark = measure('深纸色');

        const res = {
            w: Math.round(r.width), h: Math.round(r.height),
            overflow: box.scrollWidth - box.clientWidth,
            now, light, dark, pane: pane.id,
        };
        box.innerText = old;
        return res;
    })()`);
    log('---- 最长句排版 ----');
    log(JSON.stringify(wrap));
    ok('最长句所在页已显示', wrap.w > 100, wrap.w + 'px');
    ok('最长句不横向溢出', wrap.overflow <= 1, wrap.overflow + 'px');
    ok('长句高度合理（<= 7 行）', wrap.h <= 16 * 2 * 7, wrap.h + 'px');
    ok('浅色主题下对比度 >= 4.5', wrap.light.contrast >= 4.5, wrap.light.contrast + ' ' + wrap.light.color + ' on ' + wrap.light.bg);
    ok('深色主题下对比度 >= 4.5', wrap.dark.contrast >= 4.5, wrap.dark.contrast + ' ' + wrap.dark.color + ' on ' + wrap.dark.bg);

    log('');
    log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    fs.writeFileSync(path.join(__dirname, 'check-empty.log'), out.join('\n'), 'utf8');
    app.exit(fail ? 1 : 0);
}).catch((e) => {
    fs.writeFileSync(path.join(__dirname, 'check-empty.log'), out.join('\n') + '\nCRASH ' + (e && e.stack), 'utf8');
    app.exit(2);
});
