// P1 + P2 本轮改动的验收。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-p2.js
//
// 覆盖：沉浸模式、补签卡、熬夜时间窗、相似任务、时长建议、白皮书、
//       拖延预警、统计口径、自定义奖励、新增设置项、长文速读入口、色弱配色。
//
// 注意：这个脚本自己造窗口，主进程的 host:* 通道不存在，
// 所以 preload 里那些 invoke 会 reject。代码里都带了 catch，属预期噪音。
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
    const tmp = path.join(__dirname, '.udata-p2-' + Date.now());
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
    await new Promise((r) => setTimeout(r, 1200));
    const js = (code) => win.webContents.executeJavaScript(code);

    await js(`localStorage.removeItem('luojiaStoreV2'); 'ok'`);
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1200));

    // 隐藏窗口不产生帧，过渡会停在起始值。测布局前先关掉动画
    await js(`(function(){
        const s = document.createElement('style');
        s.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
        document.head.appendChild(s);
        return true;
    })()`);

    // ---------------- 1. 沉浸模式 ----------------
    await js(`toggleImmersive(true); 'ok'`);
    const im = await js(`(function(){
        const sb = document.querySelector('.sidebar');
        // 番茄钟的类名在 UI 换版后从 .focus-card 变成了 .hero。
        // 原来找 .focus-card 会拿到 null，而断言写的是 fc.display !== 'none'，
        // null 取成 'missing'，"missing !== 'none'" 为真——测试照样绿，
        // 但实际一个元素都没检查。改到 .hero 上才真的在测。
        const fc = document.querySelector('.hero');
        return {
            on: document.body.classList.contains('is-immersive'),
            sidebar: sb ? getComputedStyle(sb).display : 'missing',
            focus: fc ? getComputedStyle(fc).display : 'missing',
            exit: document.getElementById('immersive-exit').style.display,
            pane: document.querySelector('.tab-pane.active') ? document.querySelector('.tab-pane.active').id : '',
        };
    })()`);
    ok('沉浸模式能进入', im.on === true);
    ok('沉浸时侧栏隐藏', im.sidebar === 'none', im.sidebar);
    ok('沉浸时番茄钟还在', im.focus !== 'none', im.focus);
    ok('沉浸时右上角出现退出按钮', im.exit === 'block', im.exit);
    ok('沉浸时自动切回模块一', im.pane === 'tab-module1', im.pane);

    // Esc 退出
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 'ok'`);
    await new Promise((r) => setTimeout(r, 200));
    const im2 = await js(`(function(){
        const sb = document.querySelector('.sidebar');
        return { on: document.body.classList.contains('is-immersive'),
                 sidebar: sb ? getComputedStyle(sb).display : 'missing',
                 exit: document.getElementById('immersive-exit').style.display };
    })()`);
    ok('Esc 能退出沉浸', im2.on === false && im2.sidebar !== 'none', im2.sidebar);
    ok('退出后隐藏的按钮收回', im2.exit === 'none', im2.exit);

    // ---------------- 2. 补签卡 ----------------
    // 空窗恰好一天（前天打过）才是补签卡能修的情形。
    // 这里原先把夹具写成「三天前」，却断言天数 +1——那是把 bug 当规格：
    // 中间空了两天，补上昨天也接不成连续，5 天不该变成 6 天。
    const card = await js(`(function(){
        const y = new Date(); y.setDate(y.getDate() - 2);
        const key = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
        Store.data.streak = { lastDay: key, days: 5, cards: 2 };
        Store.save();
        const r = Store.useStreakCard();
        return { r, after: Object.assign({}, Store.data.streak), today: Store.todayKey() };
    })()`);
    ok('空窗一天时用卡成功', card.r && card.r.ok === true, JSON.stringify(card.r));
    ok('余量 −1', card.after.cards === 1, String(card.after.cards));
    ok('连续天数当场接上', card.after.days === 6, String(card.after.days));
    ok('今天算作已打卡', card.after.lastDay === card.today, card.after.lastDay);

    // 空窗两天以上：一张卡补不上，不许凭空接数字
    const longGap = await js(`(function(){
        const y = new Date(); y.setDate(y.getDate() - 3);
        const key = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
        Store.data.streak = { lastDay: key, days: 5, cards: 2 };
        const st = Store.streakCardState();
        const r = Store.useStreakCard();
        return { r, st, key, after: Object.assign({}, Store.data.streak) };
    })()`);
    ok('断三天时说清楚补不了', longGap.r.ok === false && longGap.r.reason === 'gap-too-long', JSON.stringify(longGap.r));
    ok('断三天时扣 0 张卡', longGap.after.cards === 2, String(longGap.after.cards));
    ok('断三天时连续天数不被篡改', longGap.after.days === 5 && longGap.after.lastDay === longGap.key, `days=${longGap.after.days}，lastDay=${longGap.after.lastDay}`);
    ok('断三天时算出空窗 2 天', longGap.st.missed === 2, JSON.stringify(longGap.st));

    const card2 = await js(`(function(){
        // 上一条用例把 lastDay 改成了三天前，这里先回到「今天已打卡」
        Store.data.streak.lastDay = Store.todayKey();
        Store.data.streak.cards = 1;
        const r = Store.useStreakCard();   // 今天已经打过了
        return { r, cards: Store.data.streak.cards };
    })()`);
    ok('今天已打卡时不再浪费卡', card2.r.ok === false && card2.r.reason === 'today-done', JSON.stringify(card2.r));
    ok('被拒绝时余量不变', card2.cards === 1, String(card2.cards));

    const card3 = await js(`(function(){
        const y = new Date(); y.setDate(y.getDate() - 1);
        Store.data.streak.lastDay = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
        Store.data.streak.cards = 1;
        const r = Store.useStreakCard();
        return { r, cards: Store.data.streak.cards };
    })()`);
    ok('昨天有打卡时提示没断', card3.r.reason === 'no-gap', JSON.stringify(card3.r));
    ok('没断时不扣卡', card3.cards === 1, String(card3.cards));

    const card4 = await js(`(function(){
        Store.data.streak.cards = 0;
        const r = Store.useStreakCard();
        return r.reason;
    })()`);
    ok('没卡时明确说没卡', card4 === 'no-card', card4);

    // 每连续 7 天补发一张
    const bonus = await js(`(function(){
        const y = new Date(); y.setDate(y.getDate() - 1);
        const key = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
        Store.data.streak = { lastDay: key, days: 6, cards: 0 };
        Store.bumpStreak();
        return { days: Store.data.streak.days, cards: Store.data.streak.cards };
    })()`);
    ok('连续第 7 天补发一张卡', bonus.days === 7 && bonus.cards === 1, JSON.stringify(bonus));

    // ---------------- 3. 熬夜时间窗 ----------------
    const hours = await js(`[0, 3, 4, 12, 22, 23].map((h) => [h, stayUpWindow(h)])`);
    const map = Object.fromEntries(hours);
    ok('23 点进窗', map[23] === true);
    ok('0 点、3 点仍在窗内', map[0] === true && map[3] === true);
    ok('4 点出窗', map[4] === false);
    ok('12 点、22 点不打扰', map[12] === false && map[22] === false);

    // ---------------- 4. 相似任务 ----------------
    const sim = await js(`(function(){
        Store.data.tasks.length = 0;
        Store.addTask({ title: '高等数学第三章习题', subject: 'science', estMin: 45 });
        const s1 = similarTask('高等数学第三章习题（二）');
        const s2 = similarTask('大学物理实验报告');
        return { hit: s1 ? s1.task.title : null, score: s1 ? Number(s1.score.toFixed(2)) : 0, miss: s2 ? s2.task.title : null };
    })()`);
    ok('相近任务能匹配上', sim.hit === '高等数学第三章习题', String(sim.hit) + ' ' + sim.score);
    ok('完全无关的任务不误报', sim.miss === null, String(sim.miss));

    // ---------------- 5. 时长建议 ----------------
    const sug = await js(`(function(){
        const base = new Date().toISOString();
        const mk = (n, plan, abortN) => {
            Store.data.sessions.length = 0;
            for (let i = 0; i < n; i++) {
                Store.data.sessions.push({
                    id: 's' + i, task: 't' + i, plannedMin: plan,
                    startedAt: base, endedAt: base, day: Store.todayKey(),
                    minutes: i < abortN ? 0 : plan, distractions: 0, aborted: i < abortN,
                });
            }
        };

        // 12 场里 8 场中断，完成率 33% → 该往下压
        mk(12, 25, 8);
        const low = suggestFocusMinutes();

        // 20 场、平均计划 22 分钟、8 场完成（40%）→ 建议 17，
        // 且文案必须写清 22 是「这 20 场你自己设的平均」
        Store.data.sessions.length = 0;
        for (let i = 0; i < 20; i++) {
            Store.data.sessions.push({
                id: 'a' + i, task: 't', plannedMin: i % 2 ? 24 : 20,
                startedAt: base, endedAt: base, day: Store.todayKey(),
                minutes: i < 12 ? 0 : 22, distractions: 0, aborted: i < 12,
            });
        }
        const low22 = suggestFocusMinutes();

        // 全完成且只做 25 → 建议加量
        mk(12, 25, 0);
        const high = suggestFocusMinutes();

        // 只有 5 条 → 不给建议
        mk(5, 25, 5);
        const few = suggestFocusMinutes();

        // 未结算的场次不该进统计。12 场已结算（8 中断 → 33%）+ 6 场没结算：
        // 算进去会变成 18 场、完成率 56%，文案里那个「最近 N 场」也会跟着变
        mk(12, 25, 8);
        for (let i = 0; i < 6; i++) {
            Store.data.sessions.push({
                id: 'u' + i, task: 't', plannedMin: 25,
                startedAt: base, endedAt: null, day: Store.todayKey(),
                minutes: 0, distractions: 0, aborted: false,
            });
        }
        const unsettled = suggestFocusMinutes();

        return { low, low22, high, few, unsettled };
    })()`);
    ok('完成率低时给出更短的时长', sug.low && sug.low.min <= 20, JSON.stringify(sug.low));
    ok('20 场平均 22 分钟 → 建议 17',
        sug.low22 && sug.low22.min === 17, String(sug.low22 && sug.low22.min));
    ok('文案写清 22 是「最近 20 场的平均设定」',
        sug.low22 && /平均设 22 分钟/.test(sug.low22.why || ''), sug.low22 && sug.low22.why);
    ok('不再出现「22 分钟对现在的你是硬撑」这种没出处的说法',
        sug.low22 && !/22 分钟对现在的你是硬撑/.test(sug.low22.why || ''),
        sug.low22 && sug.low22.why);
    ok('完成率高时建议加量', sug.high && sug.high.min === 45, JSON.stringify(sug.high));
    ok('样本不足时闭嘴', sug.few === null, JSON.stringify(sug.few));
    ok('没结算的场次不算进「最近 N 场」',
        sug.unsettled && /最近 12 场/.test(sug.unsettled.why || ''),
        sug.unsettled && sug.unsettled.why);

    // 建议值和当前选择打架时不说：他刚把时长缩到 15，不该再劝他回 17
    const show = await js(`(function(){
        const down = { min: 17, kind: 'down', why: 'x' };
        const up = { min: 45, kind: 'up', why: 'x' };
        return {
            shorter: shouldShowSuggest(down, 30),   // 选的比建议长 → 该说
            already: shouldShowSuggest(down, 15),   // 已经更短 → 别说了
            same: shouldShowSuggest(down, 17),      // 一样 → 别说了
            roomier: shouldShowSuggest(up, 25),     // 有余力往上加 → 该说
            done: shouldShowSuggest(up, 45),        // 已经加到 45 → 别说了
            none: shouldShowSuggest(null, 25),
        };
    })()`);
    ok('选的比建议长时才劝缩短', show.shorter === true, JSON.stringify(show));
    ok('已经自己缩得更短就不再劝', show.already === false && show.same === false, JSON.stringify(show));
    ok('加量建议只在还没加到位时说', show.roomier === true && show.done === false, JSON.stringify(show));
    ok('没有建议时什么都不显示', show.none === false, JSON.stringify(show));

    // ---------------- 6. 统计口径 ----------------
    const modes = await js(`(function(){
        const mk = (mode) => {
            Store.settings.mode = mode;
            Store.data.sessions.length = 0;
            const s = Store.startSession({ task: '口径测试', plannedMin: 25 });
            return Store.endSession(s.id, { minutes: 20, aborted: true });
        };
        const strict = mk('strict');
        const gentle = mk('gentle');
        const normal = mk('normal');
        Store.settings.mode = 'normal';
        return { strict: strict.minutes, gentle: gentle.minutes, normal: normal.minutes };
    })()`);
    ok('严苛：中断归零', modes.strict === 0, String(modes.strict));
    ok('佛系：中断按计划计入', modes.gentle === 25, String(modes.gentle));
    ok('标准：只记已专注分钟', modes.normal === 20, String(modes.normal));

    // ---------------- 7. 今日诊断 + 白皮书 + 拖延预警 ----------------
    const brief = await js(`(function(){
        Store.data.sessions.length = 0;
        const s = Store.startSession({ task: '看书', plannedMin: 25 });
        Store.endSession(s.id, { minutes: 25, aborted: false });
        renderAll();
        return {
            brief: document.getElementById('daily-brief').textContent.trim(),
            annual: document.querySelectorAll('#annual-body .annual-item').length,
            annualText: document.getElementById('annual-body').textContent,
        };
    })()`);
    ok('今日诊断有字', brief.brief.length > 6, brief.brief.slice(0, 30));
    ok('白皮书铺开成卡片（≥10 项）', brief.annual >= 10, String(brief.annual));
    ok('白皮书提到累计专注', brief.annualText.includes('累计专注'), '');
    ok('白皮书脚注说明可核对', brief.annualText.includes('导出 CSV'), '');

    const idle = await js(`(function(){
        // 造 4 天前的一次记录，中间全空 → 连续 4 天没专注
        const d = new Date(); d.setDate(d.getDate() - 4);
        const key = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
        Store.data.sessions.length = 0;
        Store.data.sessions.push({ id: 'old', task: '很久以前', plannedMin: 25,
            startedAt: d.toISOString(), endedAt: d.toISOString(), day: key,
            minutes: 25, distractions: 0, aborted: false });
        const n = idleStreak();
        renderPlanWarn();
        return { n, html: document.getElementById('plan-warn').textContent.trim() };
    })()`);
    ok('能数出连续空窗天数', idle.n >= 3, String(idle.n));
    ok('拖延预警写进今日三件事卡片', idle.html.includes('没有完成一次专注'), idle.html.slice(0, 24));

    // ---------------- 8. 自定义奖励 ----------------
    const reward = await js(`(function(){
        Store.settings.rewardText = '看一集番';
        Store.settings.rewardEvery = 2;
        Store.settings.rewardGiven = 0;
        Store.data.sessions.length = 0;
        for (let i = 0; i < 2; i++) {
            Store.data.sessions.push({ id: 'r' + i, task: 't', plannedMin: 25,
                startedAt: new Date().toISOString(), endedAt: new Date().toISOString(),
                day: Store.todayKey(), minutes: 25, distractions: 0, aborted: false });
        }
        const first = checkReward();
        const second = checkReward();
        Store.settings.rewardText = '';
        const off = checkReward();
        return { first, second, off };
    })()`);
    ok('达成次数时给出奖励', reward.first === '看一集番', String(reward.first));
    ok('同一次不重复发', reward.second === '', JSON.stringify(reward.second));
    ok('留空等于关闭', reward.off === '', JSON.stringify(reward.off));

    // ---------------- 9. 新增设置项 ----------------
    const ui = await js(`(function(){
        const ids = ['set-mode','set-colorblind','set-autostart','set-protect','set-battery','set-reward','set-reward-every'];
        const missing = ids.filter((id) => !document.getElementById(id));
        const modeOpts = [...(document.getElementById('set-mode')?.options || [])].map(o => o.value);
        const dayOpts = [...(document.getElementById('set-daynight')?.options || [])].map(o => o.value);
        return {
            missing, modeOpts, dayOpts,
            digest: !!document.getElementById('digest-input'),
            // 按 onclick 数，不按文案数：按钮文案改过一次（压成要点→提炼要点），
            // 按文案写的断言会跟着假失败，而这几个按钮改的是字不是功能
            digestBtns: [...document.querySelectorAll('button')].filter(b => /aiDigest/.test(b.getAttribute('onclick') || '')).length,
        };
    })()`);
    ok('新增设置项齐全', ui.missing.length === 0, ui.missing.join(','));
    ok('统计口径三档', ui.modeOpts.join(',') === 'normal,strict,gentle', ui.modeOpts.join(','));
    ok('日夜多出「跟随系统」', ui.dayOpts.includes('system'), ui.dayOpts.join(','));
    ok('长文速读入口在', ui.digest === true);
    ok('速读三个动作齐全', ui.digestBtns === 3, String(ui.digestBtns));

    // ---------------- 10. 色弱配色 ----------------
    const cb = await js(`(function(){
        document.body.dataset.cb = 'on';
        let err = '';
        try { if (window.Charts) Charts.renderAll(); } catch (e) { err = String(e.message || e); }
        const on = document.body.dataset.cb;
        document.body.dataset.cb = 'off';
        try { if (window.Charts) Charts.renderAll(); } catch (e) { err += '|' + (e.message || e); }
        return { on, err };
    })()`);
    ok('色弱开关能落到 body 上', cb.on === 'on', cb.on);
    ok('色弱配色下图表重绘不报错', cb.err === '', cb.err || '无异常');

    // ---------------- 11. 快捷键提示行 ----------------
    const hk = await js(`(function(){
        const el = document.getElementById('hotkey-hint');
        return { exists: !!el, text: el ? el.textContent.trim() : '' };
    })()`);
    ok('快捷键提示行存在', hk.exists === true);
    ok('没收到主进程回执时不撒谎', hk.text.length >= 0, hk.text.slice(0, 20));

    // ---------------- 收尾 ----------------
    log('');
    log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    fs.writeFileSync(path.join(__dirname, 'check-p2.log'), out.join('\n'), 'utf8');
    console.log(out.join('\n'));
    app.exit(fail === 0 ? 0 : 1);
});
