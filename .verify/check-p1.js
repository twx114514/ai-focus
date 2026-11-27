// P1 四项的验收（2026-11-25）。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-p1.js
//
// 覆盖：
//   P1-1 熬夜提醒挂进 30 秒心跳、跨过 23:00 会弹、一天只弹一次、跨天重置
//   P1-3 中断不足 1 分钟不写「0 分钟」；严苛口径归零时也不写「0 分钟」
//   P1-4 补签卡入口：能补才给按钮，空窗 ≥2 天说明补不了，并真的补不回来
//   P1-5 死函数 bindSetting 已删除
//
// 注意：脚本自己造窗口，主进程的 host:* 通道不存在，preload 里那些 invoke
// 会 reject。代码里都带了 catch，属预期噪音。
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
    const tmp = path.join(__dirname, '.udata-p1-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));
    const js = (code) => win.webContents.executeJavaScript(code);

    await js(`localStorage.removeItem('luojiaStoreV2'); 'ok'`);
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1500));

    // =====================================================================
    // P1-5 死函数
    // =====================================================================
    const src = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
    ok('main.js 里不再定义 bindSetting', !/function\s+bindSetting\b/.test(src));
    ok('main.js 里不再调用 bindSetting', !/[^.\w]bindSetting\s*\(/.test(src));
    const bs = await js(`typeof bindSetting`);
    ok('页面上没有 bindSetting 这个全局名', bs === 'undefined', bs);

    // 第 21 轮：改成自动保存，按钮删掉了。「删入口不能顺手删功能」这条
    // 现在要验的是「改一下真的存进去了」，不是「按钮还在不在」。
    // 设置项是按 id 认的，不是 data-key——页面上根本没有 data-key
    const savePath = await js(`(function(){
        const el = document.getElementById('set-goal');
        if (!el) return { hasGoal: false };
        const before = Store.settings.dailyGoalMin;
        el.value = '200';
        el.dispatchEvent(new Event('change', { bubbles: true }));
        const stored = Store.settings.dailyGoalMin;
        el.value = String(before);
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return {
            hasGoal: true,
            stored,
            before,
            restored: Store.settings.dailyGoalMin,
            hasSaveBtn: !!document.querySelector('[onclick*="saveSettings"]'),
            inSettingsTab: !!document.querySelector('#tab-settings #set-goal'),
        };
    })()`);
    ok('设置项仍在（set-goal）', savePath.hasGoal === true);
    ok('设置项搬到了独立一栏（#tab-settings）', savePath.inSettingsTab === true);
    ok('「保存设置」按钮已删除（改成改完即存）', savePath.hasSaveBtn === false);
    ok('改一个数字不用点保存就落盘', savePath.stored === 200, '存成 ' + savePath.stored);
    ok('把值改回去也真的存回去了（自动保存不是只认第一次）',
        savePath.restored === savePath.before && savePath.restored !== 200,
        '改回 ' + savePath.restored + '，原来 ' + savePath.before);

    // =====================================================================
    // P1-1 熬夜提醒
    // =====================================================================
    const hours = await js(`[0, 3, 4, 12, 22, 23].map((h) => [h, stayUpWindow(h)])`);
    const hm = Object.fromEntries(hours);
    ok('时间窗：0 点在窗内', hm['0'] === true);
    ok('时间窗：3 点在窗内', hm['3'] === true);
    ok('时间窗：4 点已出窗', hm['4'] === false);
    ok('时间窗：22 点还没到', hm['22'] === false, '22:59 不该弹');
    ok('时间窗：23 点到点', hm['23'] === true);

    // 跨点：22 点不弹 → 23 点弹 → 关掉后同一个 23 点不再弹 → 第二天再弹
    const cross = await js(`(function(){
        const m = document.getElementById('stayup-modal');
        const old = Date.prototype.getHours;
        Store.settings.stayupDay = null;
        m.style.display = 'none';

        Date.prototype.getHours = () => 22;
        checkStayUpLate();
        const at22 = m.style.display;

        Date.prototype.getHours = () => 23;
        checkStayUpLate();
        const at23 = m.style.display;
        const marked = Store.settings.stayupDay === Store.todayKey();

        // 用户点了「这就去睡」
        m.style.display = 'none';
        checkStayUpLate();
        const afterClose = m.style.display;

        // 第二天 23 点（把标记改成昨天，模拟跨天）
        const y = new Date(); y.setDate(y.getDate() - 1);
        Store.settings.stayupDay = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
        checkStayUpLate();
        const nextDay = m.style.display;
        m.style.display = 'none';

        Date.prototype.getHours = old;
        return { at22, at23, marked, afterClose, nextDay };
    })()`);
    ok('22 点不弹', cross.at22 !== 'flex', cross.at22);
    ok('跨到 23 点弹出来', cross.at23 === 'flex', cross.at23);
    ok('弹过之后记下今天', cross.marked === true);
    ok('同一个晚上不再弹第二次', cross.afterClose === 'none', cross.afterClose);
    ok('跨天之后重新能弹', cross.nextDay === 'flex', cross.nextDay);

    // 心跳真的在调它：包一层数次数，等 32 秒（心跳 30 秒一次）
    await js(`(function(){
        window.__stayCalls = 0;
        const real = window.checkStayUpLate;
        window.checkStayUpLate = function(){ window.__stayCalls += 1; return real.apply(this, arguments); };
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 32000));
    const calls = await js(`window.__stayCalls`);
    ok('30 秒心跳真的会调熬夜检查', calls >= 1, `32 秒内调了 ${calls} 次`);

    // =====================================================================
    // P1-3 中断文案
    // =====================================================================
    const brief = await js(`(function(){
        Store.settings.mode = 'normal';
        reallyStart(25, '测试中断', null);
        // 只走了 30 秒
        focusState.totalMs = 25 * 60000;
        focusState.paused = false;
        focusState.deadline = Date.now() + 25 * 60000 - 30000;
        finishPomodoro(true);
        const body = document.getElementById('modal-body').innerText;
        const s = Store.data.sessions[Store.data.sessions.length - 1];
        closeModal();
        return { body, minutes: s.minutes };
    })()`);
    // 「20 分钟」里也含「0 分钟」，所以要求 0 前面不是数字
    const zeroMin = (s) => /(^|[^0-9])0\s*分钟/.test(s);
    ok('30 秒中断：说「不到 1 分钟」', /不到\s*1\s*分钟/.test(brief.body), brief.body.slice(0, 40));
    ok('30 秒中断：不出现「0 分钟」', !zeroMin(brief.body), brief.body.slice(0, 40));
    ok('30 秒中断：记录是 0 分钟（数据照实记）', brief.minutes === 0, String(brief.minutes));

    // 严苛口径：真走了 20 分钟也被归零，文案不能写「记 0 分钟」
    const strict = await js(`(function(){
        Store.settings.mode = 'strict';
        reallyStart(25, '测试中断严苛', null);
        focusState.totalMs = 25 * 60000;
        focusState.paused = false;
        focusState.deadline = Date.now() + 25 * 60000 - 20 * 60000;
        finishPomodoro(true);
        const body = document.getElementById('modal-body').innerText;
        const s = Store.data.sessions[Store.data.sessions.length - 1];
        closeModal();
        Store.settings.mode = 'normal';
        return { body, minutes: s.minutes };
    })()`);
    ok('严苛归零：说清走了多少分钟', /走了\s*20\s*分钟/.test(strict.body), strict.body.slice(0, 50));
    ok('严苛归零：不出现「0 分钟」', !zeroMin(strict.body), strict.body.slice(0, 50));
    ok('严苛归零：数据仍记 0', strict.minutes === 0, String(strict.minutes));

    // =====================================================================
    // P1-4 补签卡入口
    // =====================================================================
    const uiGapTooLong = await js(`(function(){
        const y = new Date(); y.setDate(y.getDate() - 3);
        const key = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
        Store.data.streak = { lastDay: key, days: 5, cards: 2 };
        renderGrowth();
        const row = document.getElementById('streak-card-row');
        return { text: row.innerText, hasBtn: !!row.querySelector('button') };
    })()`);
    ok('空窗 2 天不给按钮', uiGapTooLong.hasBtn === false);
    ok('空窗 2 天说明补不了', /断了\s*2\s*天/.test(uiGapTooLong.text), uiGapTooLong.text.slice(0, 60));

    const uiCanUse = await js(`(function(){
        const y = new Date(); y.setDate(y.getDate() - 2);
        const key = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
        Store.data.streak = { lastDay: key, days: 5, cards: 2 };
        renderGrowth();
        const row = document.getElementById('streak-card-row');
        const btn = row.querySelector('button');
        const before = { text: row.innerText, cards: Store.data.streak.cards };
        if (btn) btn.click();
        const after = { cards: Store.data.streak.cards, days: Store.data.streak.days, modal: document.getElementById('modal-body').innerText };
        closeModal();
        renderGrowth();
        return { before, after, rowAfter: document.getElementById('streak-card-row').innerText, hasBtnAfter: !!document.querySelector('#streak-card-row button') };
    })()`);
    ok('空窗 1 天给出补签按钮', /补上昨天/.test(uiCanUse.before.text), uiCanUse.before.text.slice(0, 50));
    ok('点一下扣一张', uiCanUse.after.cards === 1, String(uiCanUse.after.cards));
    ok('点一下连续天数接上', uiCanUse.after.days === 6, String(uiCanUse.after.days));
    ok('弹窗报出接回几天、还剩几张', /6/.test(uiCanUse.after.modal) && /还剩/.test(uiCanUse.after.modal), uiCanUse.after.modal.slice(0, 60));
    ok('补完当天不再给按钮', uiCanUse.hasBtnAfter === false, uiCanUse.rowAfter.slice(0, 40));

    // 没断的时候不许白扣
    const uiNoGap = await js(`(function(){
        const y = new Date(); y.setDate(y.getDate() - 1);
        const key = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
        Store.data.streak = { lastDay: key, days: 6, cards: 2 };
        const st = Store.streakCardState();
        renderGrowth();
        return { why: st.why, hasBtn: !!document.querySelector('#streak-card-row button') };
    })()`);
    ok('没断时不给按钮', uiNoGap.hasBtn === false && uiNoGap.why === 'no-gap', uiNoGap.why);

    // 收尾
    log('');
    log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    fs.writeFileSync(path.join(__dirname, 'check-p1.log'), out.join('\n'), 'utf8');
    console.log(out.join('\n'));
    app.exit(fail === 0 ? 0 : 1);
});
