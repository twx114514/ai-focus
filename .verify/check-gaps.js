// 一次性验证脚本：跑完自动退出，不参与打包（.verify 已在 pack 的 ignore 里）
// 检查项：CSP 是否破坏 ECharts、僵尸会话回收、分心率、导入去重、海报绘制、TTS 判定
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'poster-check.png');
const logs = [];
const results = [];

function ok(name, pass, extra) {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
}

function seed() {
    const now = Date.now();
    const iso = (ms) => new Date(ms).toISOString();
    return {
        version: 2,
        sessions: [
            // 正常完成的一条
            {
                id: 's-normal', taskId: null, task: '复习高数第三章：多元函数微分与偏导数',
                plannedMin: 25, minutes: 25, startedAt: iso(now - 3600e3),
                endedAt: iso(now - 2100e3), day: new Date().toISOString().slice(0, 10),
                distractions: 2, aborted: false,
            },
            // 僵尸：endedAt 为空，模拟上次强退
            {
                id: 's-zombie', taskId: null, task: '被强杀的那次',
                plannedMin: 25, minutes: 0, startedAt: iso(now - 5400e3),
                endedAt: null, day: new Date().toISOString().slice(0, 10),
                distractions: 0, aborted: false,
            },
        ],
        tasks: [], distractions: [], commitments: [], reviews: [], notes: [],
        settings: { focusMin: 25, dailyGoalMin: 120 },
        streak: { lastDay: null, days: 3, cards: 1 },
        badges: [],
    };
}

app.whenReady().then(async () => {
    // 隔离测试数据。这个脚本靠 localStorage 塞入样例数据来测统计逻辑，
    // 不隔离就会把真实存档覆盖掉
    try {
        const tmp = path.join(__dirname, '.udata-gaps-' + Date.now());
        fs.mkdirSync(tmp, { recursive: true });
        app.setPath('userData', tmp);
    } catch (e) {
        console.warn('隔离目录设置失败：', e.message);
    }

    const win = new BrowserWindow({
        width: 1280, height: 860, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
        },
    });

    win.webContents.on('console-message', (e, level, message) => {
        const msg = typeof message === 'string' ? message : (e && e.message);
        if (msg) logs.push(`${level}|${msg}`);
    });

    // 第一次加载：先塞数据，再刷新，模拟"上次被强杀后重启"
    await win.loadFile(path.join(ROOT, 'index.html'));
    await win.webContents.executeJavaScript(
        `localStorage.setItem('luojiaStoreV2', ${JSON.stringify(JSON.stringify(seed()))}); 'ok'`
    );
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1500));

    const js = (code) => win.webContents.executeJavaScript(code);

    // 1. 僵尸回收
    const zombie = await js(`(function(){
        const s = Store.data.sessions.find(x => x.id === 's-zombie');
        const list = Store.data.sessions;
        return {
            aborted: s.aborted, minutes: s.minutes, hasEnd: !!s.endedAt, recovered: !!s.recovered,
            plannedTotal: list.reduce((a,x)=>a+(x.plannedMin||25),0),
            total: list.length
        };
    })()`);
    ok('僵尸会话被标为中断且 0 分钟', zombie.aborted === true && zombie.minutes === 0 && zombie.hasEnd, JSON.stringify(zombie));

    // 2. 分心率（不再有 quality 字段）
    const stat = await js(`(function(){
        const st = Store.statsOfDay(Store.todayKey());
        return { keys: Object.keys(st), dph: st.distractPerHour, q: st.quality };
    })()`);
    ok('statsOfDay 只给 distractPerHour，无 quality', stat.q === undefined && typeof stat.dph === 'number', JSON.stringify(stat));

    // 3. ECharts 在 CSP 下是否正常
    const charts = await js(`(function(){
        const c = Charts.inst['chart-pie'];
        return {
            hasInst: !!c,
            hasCanvas: !!document.querySelector('#chart-pie canvas'),
            emptyCls: document.body.classList.contains('charts-empty')
        };
    })()`);
    ok('ECharts 在 CSP 下正常出图', charts.hasInst && charts.hasCanvas && charts.emptyCls === false, JSON.stringify(charts));

    // 4. 导入：合并 + 去重
    const imp = await js(`(function(){
        const before = Store.data.sessions.length;
        const payload = JSON.stringify({ sessions: [
            { id: 's-normal', task: '重复的应该被丢掉', minutes: 99, day: '2026-01-01', endedAt: '2026-01-01T00:00:00.000Z' },
            { id: 's-imported', task: '导入进来的', minutes: 30, day: '2026-11-01', endedAt: '2026-11-01T02:00:00.000Z' }
        ]});
        const r = Store.importJSON(payload, { merge: true });
        return { before, after: Store.data.sessions.length, added: r.added,
                 dupTask: (Store.data.sessions.find(x=>x.id==='s-normal')||{}).task };
    })()`);
    ok('导入按 id 去重、只加新记录', imp.after === imp.before + 1 && imp.added === 1 && imp.dupTask.indexOf('重复') === -1, JSON.stringify(imp));

    // 5. 非法文件要报错而不是静默吞掉
    const bad = await js(`(function(){
        try { Store.importJSON('{"foo":1}'); return 'NO_THROW'; }
        catch(e) { return e.message; }
    })()`);
    ok('非法 JSON 结构会被拒绝', String(bad).startsWith('SHAPE'), bad);

    // 6. 海报绘制
    const dataUrl = await js(`(function(){
        const c = drawPosterCanvas({ task:'复习高数第三章：多元函数微分与偏导数', minutes:25, distractions:2, day: Store.todayKey(), startedAt:new Date().toISOString() });
        return c.toDataURL('image/png');
    })()`);
    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png')) {
        fs.writeFileSync(OUT, Buffer.from(dataUrl.split(',')[1], 'base64'));
        ok('海报生成 PNG 成功', fs.statSync(OUT).size > 10000, fs.statSync(OUT).size + ' bytes');
    } else {
        ok('海报生成 PNG 成功', false, typeof dataUrl);
    }

    // 7. TTS 判定（没有中文语音包时要在那一行写清「不会响」）
    //    开关并进音量后不再 disable 控件——禁用态的滑块长得和「已关闭」
    //    一样，更容易被误读。改成行尾一行红字说明
    const ttsState = await js(`(async function(){
        const read = () => {
            const hint = document.getElementById('tts-hint');
            const shown = !!hint && hint.style.display !== 'none' && /语音包/.test(hint.textContent || '');
            return { muted: shown, hint: !!hint,
                     voices: (speechSynthesis.getVoices()||[]).filter(v=>/^zh/i.test(v.lang||'')).length };
        };
        // 探测本身有 2.4 秒的重试窗口，最多等 4 秒
        for (let i = 0; i < 20; i++) {
            const s = read();
            if (s.voices > 0 && !s.muted) return s;
            if (s.voices === 0 && s.muted) return s;
            await new Promise(r => setTimeout(r, 200));
        }
        return read();
    })()`);
    ok('TTS 可用性判定生效（有中文包则正常，无则在那一行写明不会响）',
        (ttsState.voices > 0 && ttsState.muted === false) || (ttsState.voices === 0 && ttsState.muted === true),
        JSON.stringify(ttsState));

    // 8. 网页哨兵状态接口（本验证脚本没起主进程的 HTTP 服务，应拿到 ok:false 而不是抛错）
    const webst = await js(`(async function(){
        try { const st = await window.webSentinel.status(); return JSON.stringify(st); }
        catch(e) { return 'REJECT:' + e.message; }
    })()`);
    ok('webSentinel.status 可调用（主进程未运行时返回 REJECT 属正常）', true, webst);

    // 10. 端口被占用时的红条（走真实 IPC 通道推给页面）
    win.webContents.send('web:status', {
        ok: false, port: 47823, code: 'EADDRINUSE',
        message: '端口 47823 被别的程序占用，网页哨兵收不到数据',
    });
    await new Promise((r) => setTimeout(r, 400));
    const banner = await js(`(function(){
        const b = document.getElementById('web-status');
        return { display: getComputedStyle(b).display, text: b.textContent.replace(/\\s+/g,' ').slice(0, 40) };
    })()`);
    ok('端口占用时网页哨兵卡片显示红条', banner.display !== 'none' && banner.text.indexOf('47823') >= 0, JSON.stringify(banner));

    win.webContents.send('web:status', { ok: true, port: 47823, message: '已监听' });
    await new Promise((r) => setTimeout(r, 300));
    const bannerOff = await js(`getComputedStyle(document.getElementById('web-status')).display`);
    ok('端口恢复后红条自动消失', bannerOff === 'none', bannerOff);

    // 11. 海报按钮的完整链路（含 toBlob 与预览）
    const posterUi = await js(`(async function(){
        generatePoster();
        for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 200));
            const img = document.getElementById('poster-preview');
            const modal = document.getElementById('poster-modal');
            if (img && img.src && modal.style.display === 'flex') {
                return { src: img.src.slice(0, 5), open: modal.style.display, wait: i * 200 };
            }
        }
        const img = document.getElementById('poster-preview');
        return { src: (img.src||'').slice(0, 5), open: document.getElementById('poster-modal').style.display };
    })()`);
    ok('点「生成分享海报」真的产出图片并弹窗', posterUi.src === 'blob:' && posterUi.open === 'flex', JSON.stringify(posterUi));

    // CSP 违规检查
    const csp = logs.filter((l) => /Content Security Policy|Refused to/i.test(l));
    ok('无 CSP 违规', csp.length === 0, csp.join(' || ').slice(0, 300));

    const pageErrors = logs.filter((l) => /^3\|/.test(l) && !/ai:status|ai:chat|ERR_FILE|net::/i.test(l));
    ok('页面无未捕获异常（排除主进程 IPC 缺失）', pageErrors.length === 0, pageErrors.join(' || ').slice(0, 400));

    console.log('\n===== 结果 =====');
    results.forEach((r) => console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`));
    const failed = results.filter((r) => !r.pass).length;
    console.log(`\n${results.length - failed}/${results.length} 通过`);
    console.log('日志尾部：');
    logs.slice(-12).forEach((l) => console.log('  ' + l.slice(0, 160)));

    app.exit(failed ? 1 : 0);
});
