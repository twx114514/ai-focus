// AI 判为娱乐的三档处置（2026-12-05）
//
// 用户的诉求：模型判出来的「娱乐」不能一律由程序决定算不算分心，
// 要能选「只标注 / 问我 / 直接计入」。
//
// 这里验五件事：
//   ① 三档只影响「算不算」，记录本身三档都写
//   ② ask 档真的会问，而且问了不答就一直按不计入算（不能偷偷扣分）
//   ③ 回答之后计数只动一次：session.distractions 加一，再点不加
//   ④ 关键词表确证的娱乐（B站、Steam）不受三档影响——那是硬事实
//   ⑤ 界面上三个入口都在：设置下拉、日志行两个按钮、底部问句
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-aifun.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-aifun-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });

    const logs = [];
    win.webContents.on('console-message', (_e, level, message) => {
        if (level >= 2) logs.push(message);
    });

    const js = (code) => win.webContents.executeJavaScript(code).catch((e) => {
        console.error('FAILED SCRIPT → ' + String(code).replace(/\s+/g, ' ').slice(0, 160));
        console.error('原因 → ' + ((e && e.message) || e));
        throw e;
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    await win.loadFile(path.join(ROOT, 'index.html'));
    await wait(1200);

    // 关掉可能挡住界面的弹窗（每日开场、久坐提醒之类）
    await js(`(function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        ['stayup-modal','restore-modal','modal-mask'].forEach(function(id){
            var el = document.getElementById(id); if (el) el.style.display = 'none';
        });
        return 1;
    })()`);

    // ---------- A. 默认值与设置项 ----------
    const def = await js(`(function(){
        var sel = document.getElementById('set-ai-fun-mode');
        return {
            mode: Store.settings.aiFunMode,
            has: !!sel,
            value: sel ? sel.value : null,
            options: sel ? [].map.call(sel.options, function(o){ return o.value; }) : [],
            hint: (document.getElementById('ai-fun-hint') || {}).textContent || '',
        };
    })()`);
    ok('默认档是「只标注」', def.mode === 'label', def.mode);
    ok('设置页有下拉框', def.has === true);
    ok('下拉框三档齐全', JSON.stringify(def.options) === '["label","ask","count"]',
        JSON.stringify(def.options));
    ok('启动时下拉框同步成存档值', def.value === 'label', def.value);
    ok('下面有一句说明，不是光一个下拉', def.hint.length > 10, def.hint.slice(0, 24));

    const switched = await js(`(function(){
        var sel = document.getElementById('set-ai-fun-mode');
        sel.value = 'ask';
        onAiFunModeChange(sel);
        return { mem: Store.settings.aiFunMode, hint: document.getElementById('ai-fun-hint').textContent };
    })()`);
    ok('切到「问我」即时生效并落盘', switched.mem === 'ask', switched.mem);
    ok('切档后说明文字跟着换', /问你|不回答/.test(switched.hint), switched.hint.slice(0, 30));

    // ---------- B. aiCount：三档的唯一分叉点 ----------
    const cnt = await js(`(function(){
        var pol = Monitor.policy('app', Store.settings);
        var funPol = Monitor.policy('fun', Store.settings);
        return {
            label: Monitor.aiCount(true, 'app', pol, 'label'),
            ask: Monitor.aiCount(true, 'app', pol, 'ask'),
            count: Monitor.aiCount(true, 'app', pol, 'count'),
            // 关键词表确证的娱乐：不是 app，三档都不该改它
            keyword: Monitor.aiCount(false, 'fun', funPol, 'label'),
            keywordAsk: Monitor.aiCount(false, 'fun', funPol, 'ask'),
            // 不是 AI 判的（aiFun=false）→ 回到 policy 的原值
            plain: Monitor.aiCount(false, 'app', pol, 'count'),
            // 学习类不该被「直接计入」影响
            study: Monitor.aiCount(true, 'study', Monitor.policy('study', Store.settings), 'count'),
        };
    })()`);
    ok('label：不计入、不挂起', cnt.label.counted === false && cnt.label.pending === false,
        JSON.stringify(cnt.label));
    ok('ask：不计入、挂起等回答', cnt.ask.counted === false && cnt.ask.pending === true,
        JSON.stringify(cnt.ask));
    ok('count：直接计入', cnt.count === true || cnt.count.counted === true,
        JSON.stringify(cnt.count));
    ok('关键词表确证的娱乐不受三档影响',
        cnt.keyword.counted === true && cnt.keywordAsk.counted === true,
        JSON.stringify([cnt.keyword, cnt.keywordAsk]));
    ok('AI 没判娱乐时，count 档也不动它', cnt.plain.counted === false, JSON.stringify(cnt.plain));
    ok('学习类不会被 count 档扣分', cnt.study.counted === false, JSON.stringify(cnt.study));

    // ---------- C. 存储层：回答只算一次 ----------
    const resolved = await js(`(function(){
        // 造一场专注 + 一条待确认记录
        var s = Store.startSession ? Store.startSession('__aifun__', 25) : null;
        var sid = (s && s.id) || (Store.data.sessions[Store.data.sessions.length - 1] || {}).id;
        var before = 0;
        var sess = Store.data.sessions.filter(function(x){ return x.id === sid; })[0];
        if (sess) before = Number(sess.distractions) || 0;

        var ev = Store.addDistraction({
            sessionId: sid, kind: 'app', counted: false, aiPending: true,
            detail: '在 星河影音 里（AI 判为娱乐）', seconds: 90,
            app: 'xinghe', category: 'other',
        });

        var r1 = Store.resolveAiFun(ev.id, true);
        var after1 = (Store.data.sessions.filter(function(x){ return x.id === sid; })[0] || {}).distractions;
        var r2 = Store.resolveAiFun(ev.id, true);   // 再点一次
        var after2 = (Store.data.sessions.filter(function(x){ return x.id === sid; })[0] || {}).distractions;

        return {
            sid: sid, before: before,
            r1Counted: r1 ? r1.counted : null,
            r1Pending: r1 ? !!r1.aiPending : null,
            after1: after1, after2: after2,
            r2: r2,
            id: ev.id,
        };
    })()`);
    ok('回答「算」→ counted 变 true', resolved.r1Counted === true, String(resolved.r1Counted));
    ok('回答后挂起标记被清掉', resolved.r1Pending === false, String(resolved.r1Pending));
    ok('会话分心次数 +1', resolved.after1 === resolved.before + 1,
        `${resolved.before} → ${resolved.after1}`);
    ok('重复回答不会再加一次（返回 null）', resolved.r2 === null, String(resolved.r2));
    ok('重复回答后次数不变', resolved.after2 === resolved.after1,
        `${resolved.after1} → ${resolved.after2}`);

    const resolvedNo = await js(`(function(){
        var sid = ${JSON.stringify(resolved.sid)};
        var sess = Store.data.sessions.filter(function(x){ return x.id === sid; })[0];
        var before = Number(sess.distractions) || 0;
        var ev = Store.addDistraction({
            sessionId: sid, kind: 'app', counted: false, aiPending: true,
            detail: '在 某工具 里（AI 判为娱乐）', seconds: 60, app: 'toolx',
        });
        var r = Store.resolveAiFun(ev.id, false);
        var after = (Store.data.sessions.filter(function(x){ return x.id === sid; })[0] || {}).distractions;
        return { counted: r ? r.counted : null, pending: r ? !!r.aiPending : null, before: before, after: after };
    })()`);
    ok('回答「不算」→ 仍是未计入', resolvedNo.counted === false, String(resolvedNo.counted));
    ok('回答「不算」不加次数', resolvedNo.after === resolvedNo.before,
        `${resolvedNo.before} → ${resolvedNo.after}`);

    // ---------- D. 界面：日志行 + 底部问句 ----------
    const ui = await js(`(function(){
        // 清掉上一段造的记录，只留一条干净的待确认
        Store.data.distractions = Store.data.distractions.filter(function(d){
            return String(d.sessionId) !== '__aifun__';
        });
        Store.settings.aiFunMode = 'ask';
        Store.save();

        var ev = Store.addDistraction({
            sessionId: null, kind: 'app', counted: false, aiPending: true,
            detail: '在 星河影音 里（AI 判为娱乐）', seconds: 120,
            app: 'xinghe', appLabel: '星河影音', category: 'other',
        });

        renderDistractionLog();
        refreshAiFunBar();

        var box = document.getElementById('distraction-log');
        var bar = document.getElementById('ai-fun-bar');
        return {
            id: ev.id,
            logText: box ? box.textContent : '',
            hasAskHeading: /等你决定/.test(box ? box.textContent : ''),
            askButtons: box ? box.querySelectorAll('.ai-ask .log-why').length : 0,
            barShown: !!bar,
            barText: bar ? bar.textContent : '',
            barButtons: bar ? bar.querySelectorAll('.ai-ask-actions .mini-btn').length : 0,
            hasClose: !!(bar && bar.querySelector('.ai-ask-x')),
            title: bar ? (bar.querySelector('.ai-ask-title') || {}).textContent : '',
        };
    })()`);
    ok('ask 档生成一条待确认记录', ui.askButtons === 2, String(ui.askButtons));
    ok('日志里单独标出「等你决定」', ui.hasAskHeading === true);
    ok('底部弹出问句', ui.barShown === true);
    ok('问句里写清了是哪个软件和多久', /星河影音/.test(ui.barText) && /2 分钟|120 秒/.test(ui.barText),
        ui.barText.slice(0, 60));
    ok('问句有两个选项', ui.barButtons === 2, String(ui.barButtons));
    ok('问句有标题，不只是正文', /等你决定/.test(ui.title || ''), ui.title);
    ok('问句带「稍后再说」的关闭键', ui.hasClose === true);

    const afterAnswer = await js(`(function(){
        answerAiFun(${JSON.stringify(ui.id)}, 1);
        var box = document.getElementById('distraction-log');
        return {
            barGone: !document.getElementById('ai-fun-bar'),
            askButtons: box.querySelectorAll('.ai-ask .log-why').length,
            inCounted: /星河影音/.test(box.textContent),
            counted: (Store.data.distractions.filter(function(d){ return d.id === ${JSON.stringify(ui.id)}; })[0] || {}).counted,
        };
    })()`);
    ok('点「算」之后问句消失', afterAnswer.barGone === true);
    ok('点「算」之后按钮不再出现', afterAnswer.askButtons === 0, String(afterAnswer.askButtons));
    ok('点「算」之后记录变成已计入', afterAnswer.counted === true, String(afterAnswer.counted));

    const labelMode = await js(`(function(){
        Store.settings.aiFunMode = 'label';
        Store.save();
        var ev = Store.addDistraction({
            sessionId: null, kind: 'app', counted: false, aiPending: true,
            detail: '在 某播放器 里（AI 判为娱乐）', seconds: 60, app: 'playerx',
        });
        renderDistractionLog();
        refreshAiFunBar();
        return { bar: !!document.getElementById('ai-fun-bar'), id: ev.id };
    })()`);
    ok('label 档不弹问句（那条记录也不该存在，是防御）', labelMode.bar === false);

    // 清理
    await js(`(function(){
        Store.data.distractions = Store.data.distractions.filter(function(d){
            return String(d.sessionId) !== '__aifun__'
                && String(d.detail || '').indexOf('（AI 判为娱乐）') < 0;
        });
        Store.settings.aiFunMode = 'label';
        Store.save();
        renderDistractionLog();
        return 1;
    })()`);

    // ---------- E. 提醒通道：提示音 + 后台通知 + 收起 ----------
    //
    // 用户的原话：「自己决定时给个弹窗加提示音啊，不然怎么看得到」。
    // 被判为娱乐时人正待在那个软件里（播放器全屏、游戏全屏），
    // 应用窗口在后台，光画个弹窗等于没提醒
    const notify = await js(`(function(){
        window.__chimes = 0;
        if (window.Sound) Sound.alert = function(){ window.__chimes++; };

        // 假装应用在后台：这条分支才是真实场景
        window.__origHasFocus = document.hasFocus;
        document.hasFocus = function(){ return false; };

        window.__notes = [];
        window.__realNotif = window.Notification;
        window.Notification = function(title, opts){
            window.__notes.push({ title: title, body: (opts && opts.body) || '' });
        };
        window.Notification.permission = 'granted';

        Store.settings.aiFunMode = 'ask';
        Store.settings.notifyDesktop = true;
        Store.settings.notifyFlash = true;
        Store.save();

        var ev = Store.addDistraction({
            sessionId: null, kind: 'app', counted: false, aiPending: true,
            detail: '在 星河影音 里（AI 判为娱乐）', seconds: 120,
            app: 'xinghe', appLabel: '星河影音', category: 'other',
        });
        onFocusDistraction(ev);

        return {
            id: ev.id,
            chimes: window.__chimes,
            notes: window.__notes,
            bar: !!document.getElementById('ai-fun-bar'),
        };
    })()`);
    ok('ask 档会响一声提示音', notify.chimes === 1, String(notify.chimes));
    ok('窗口在后台时发系统通知', notify.notes.length === 1, String(notify.notes.length));
    ok('通知里写清是哪个软件、多久', /星河影音/.test(notify.notes[0] ? notify.notes[0].body : '')
        && /2 分钟|120 秒/.test(notify.notes[0] ? notify.notes[0].body : ''),
        notify.notes[0] ? notify.notes[0].body : '—');
    ok('通知里直接给出两个选项的提示', /算/.test(notify.notes[0] ? notify.notes[0].body : ''));
    ok('通知标题说清在等什么', /等你决定/.test(notify.notes[0] ? notify.notes[0].title : ''),
        notify.notes[0] ? notify.notes[0].title : '—');
    ok('弹窗同时在（回来能看见）', notify.bar === true);

    const muted = await js(`(function(){
        dismissAiFunBar();
        var gone = !document.getElementById('ai-fun-bar');
        // 再刷一次列表，不能又冒出来
        renderDistractionLog();
        refreshAiFunBar();
        var back = !!document.getElementById('ai-fun-bar');
        var ev = Store.data.distractions.filter(function(d){ return d.id === ${JSON.stringify('__PLACEHOLDER__')}; })[0];
        var still = Store.data.distractions.filter(function(d){ return d.aiPending; }).length;
        document.hasFocus = window.__origHasFocus;
        window.Notification = window.__realNotif;
        return { gone: gone, back: back, stillPending: still };
    })()`.replace('__PLACEHOLDER__', notify.id));
    ok('点 × 能收起弹窗', muted.gone === true);
    ok('收起后刷新列表不会又弹出来', muted.back === false);
    ok('收起不等于替用户决定，记录仍然待确认', muted.stillPending >= 1, String(muted.stillPending));

    // ---------- F. 源码断言：别让注释和实现走岔 ----------
    const storeSrc = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
    const monSrc = fs.readFileSync(path.join(ROOT, 'js', 'monitor.js'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

    ok('默认值写在 store 里', /aiFunMode: 'label'/.test(storeSrc));
    ok('tick 里走 aiCount，不再就地分叉',
        /const aiDec = aiCount\(aiFun, type, pol, aiMode\)/.test(monSrc)
        && !/if \(aiFun && type === 'app'\) \{[\s\S]{0,80}counted = true/.test(monSrc));
    ok('三档都从设置里读，不写死', /cfg\.aiFunMode === 'count'/.test(monSrc)
        && /cfg\.aiFunMode === 'ask'/.test(monSrc));
    ok('ask 档的记录带 aiPending 落库', /if \(aiPending\) ev\.aiPending = true;/.test(storeSrc));
    ok('设置页三个选项都在', /value="label"/.test(htmlSrc) && /value="ask"/.test(htmlSrc)
        && /value="count"/.test(htmlSrc));
    ok('结束这一场时把问句撤掉', /clearAiFunBar\(\);/.test(mainSrc));

    // ---------- F. 无脚本错误 ----------
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-aifun.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
