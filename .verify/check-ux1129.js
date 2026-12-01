// 第 27 轮：新成就、新背景、彻底退出
//
// 三块互相独立，所以放在同一个脚本里一次开窗跑完：成就靠造数据 + 查目录，
// 背景靠切场景后数粒子，退出靠替换掉 host:quit 那个 IPC 处理器来计数
// （不替换的话，点一下就真把测试进程退了）。
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
    if (cond) { pass++; console.log('ok   ' + name); }
    else { fail++; console.log('FAIL ' + name + (extra ? '  → ' + extra : '')); }
}

let quitCalls = 0;
// 必须在 loadFile 之前把真的处理器换掉，否则一调就退出进程
ipcMain.removeHandler('host:quit');
ipcMain.handle('host:quit', () => { quitCalls++; return { ok: true }; });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-ux-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 960, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (c) => win.webContents.executeJavaScript(c);

    // 页面里抛出的任何错误都记下来，最后一起看。这一轮改了三个地方，
    // 有一个报错就说明某条路径没走到。
    //
    // 排除「No handler registered」：这个脚本只起了窗口，没起 main.js 那套
    // IPC 处理器，ai:status / wallpaper-get 之类必然报一句。那是测试环境缺的
    // 东西，不是页面写坏了——把这类过滤掉才看得见真正的 TypeError
    const envNoise = /No handler registered|Error invoking remote method/i;
    const pageErrors = [];
    win.webContents.on('console-message', (e, level, message) => {
        const lv = typeof level === 'number' ? level : (e && e.level);
        const msg = typeof message === 'string' ? message : (e && e.message);
        if (lv >= 2 && msg && !envNoise.test(String(msg))) pageErrors.push(String(msg).slice(0, 200));
    });

    // ------------------------------------------------------------------
    // 一、成就目录
    // ------------------------------------------------------------------
    const cat = await js(`(function(){
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        return Store.badgeCatalog().map(b => ({ id: b.id, name: b.name, want: b.want }));
    })()`);
    const ids = cat.map((b) => b.id);
    ok('成就总数 16 枚', cat.length === 16, String(cat.length));
    ok('新增：事了十件', ids.indexOf('task10') >= 0);
    ok('新增：一日四番', ids.indexOf('daybest4') >= 0);
    ok('新增：十场不扰', ids.indexOf('clean10') >= 0);
    ok('新增：归座', ids.indexOf('comeback') >= 0);
    ok('老徽章 id 没被改掉（early / night 仍在）',
        ids.indexOf('early') >= 0 && ids.indexOf('night') >= 0);

    // ------------------------------------------------------------------
    // 二、造数据把四枚新徽章点亮
    // ------------------------------------------------------------------
    const lit = await js(`(function(){
        const today = Store.todayKey();
        // 任务：勾掉 10 件
        for (let i = 0; i < 10; i++) {
            const t = Store.addTask({ title: '任务 ' + i });
            Store.updateTask(t.id, { status: 'done' });
        }
        // 先来一次中断（归座的前提）
        const a = Store.startSession({ task: '中断那场', plannedMin: 25 });
        Store.endSession(a.id, { minutes: 8, aborted: true, reason: '被打断' });
        // 一天 4 场，且都是 50 分钟零分心（十场不扰要 10 场，先做 10 场）
        for (let i = 0; i < 10; i++) {
            const s = Store.startSession({ task: '第' + i + '场', plannedMin: 50 });
            Store.endSession(s.id, { minutes: 50 });
        }
        const by = {};
        Store.badgeCatalog().forEach(b => { by[b.id] = b.have; });
        const fresh = Store.takeNewBadges().map(b => b.id);
        return { by: by, fresh: fresh, badges: Store.data.badges.slice() };
    })()`);

    ok('事了十件：勾了 10 件 → have=10', lit.by.task10 === 10, String(lit.by.task10));
    ok('一日四番：一天 10 场 → have≥4', lit.by.daybest4 >= 4, String(lit.by.daybest4));
    ok('十场不扰：10 场 50 分钟零分心 → have=10', lit.by.clean10 === 10, String(lit.by.clean10));
    ok('归座：中断之后又完成过 → 已解锁', lit.badges.indexOf('comeback') >= 0);
    ok('新解锁的徽章进了待通知队列', lit.fresh.indexOf('task10') >= 0
        && lit.fresh.indexOf('comeback') >= 0, lit.fresh.join(','));
    ok('待通知队列取过一次就空',
        (await js('Store.takeNewBadges().length')) === 0);

    // ------------------------------------------------------------------
    // 三、成就回执（toast）
    // ------------------------------------------------------------------
    const toast = await js(`(function(){
        // 再造一枚：单场 95 分钟，触发「长坐一场」
        const s = Store.startSession({ task: '长场', plannedMin: 95 });
        Store.endSession(s.id, { minutes: 95 });
        renderGrowth();                    // 重画成就墙
        announceNewBadges();
        const stack = document.getElementById('toast-stack');
        const box = stack && stack.querySelector('.badge-toast');
        return {
            has: !!box,
            text: box ? box.textContent : '',
            count: document.getElementById('badge-count').textContent,
        };
    })()`);
    ok('解锁后出现轻提示', toast.has === true);
    ok('提示里写了成就名', /长坐一场/.test(toast.text), toast.text);
    ok('成就计数跟着目录走（x / 16）', /\/\s*16/.test(toast.count), toast.count);

    // toast 只有 6 秒，截图必须赶在它自己消失之前。
    // 顺手切到「四 · 自我管理」，成就墙和提示条同框，比单截一个角更能说明事
    await js(`(function(){
        const btn = [...document.querySelectorAll('.nav-btn')].find(b => /自我管理/.test(b.textContent));
        if (btn) switchTab('tab-module5', btn);
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    fs.writeFileSync(path.join(__dirname, '96-badge-toast.png'), (await win.capturePage()).toPNG());

    // ------------------------------------------------------------------
    // 四、新背景
    // ------------------------------------------------------------------
    const scenes = await js(`(function(){
        return [...document.querySelectorAll('.scene-chip')].map(c => c.dataset.kind);
    })()`);
    ok('场景里有「浮尘」', scenes.indexOf('dust') >= 0, scenes.join(','));
    ok('场景里有「涟漪」', scenes.indexOf('ripple') >= 0);

    const atmo = await js(`(function(){
        const before = Store.settings.sceneKind;
        pickScene('dust', document.querySelector('.scene-chip[data-kind="dust"]'));
        const dustN = Atmosphere._particles.length;
        const dustKind = Atmosphere._particles[0] && Atmosphere._particles[0].kind;
        pickScene('ripple', document.querySelector('.scene-chip[data-kind="ripple"]'));
        const ripN = Atmosphere._particles.length;
        const ripKind = Atmosphere._particles[0] && Atmosphere._particles[0].kind;
        pickScene(before, document.querySelector('.scene-chip[data-kind="' + before + '"]'));
        return { dustN, dustKind, ripN, ripKind, before };
    })()`);
    ok('切到浮尘后有粒子，kind 是 dust', atmo.dustN > 0 && atmo.dustKind === 'dust',
        atmo.dustN + '/' + atmo.dustKind);
    ok('切到涟漪后有粒子，kind 是 ripple', atmo.ripN > 0 && atmo.ripKind === 'ripple',
        atmo.ripN + '/' + atmo.ripKind);

    // 换场景要能活过重启。场景名写进 settings，启动时 syncAtmosphere 读它——
    // 只测「点一下当场生效」的话，存盘那一句写错了也照样绿
    await js(`(function(){
        pickScene('ripple', document.querySelector('.scene-chip[data-kind="ripple"]'));
        return 1;
    })()`);
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1600));
    const back = await js(`(function(){
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        const active = document.querySelector('#scene-picker .scene-chip.active');
        return {
            kind: Store.settings.sceneKind,
            chip: active ? active.dataset.kind : '',
            n: Atmosphere._particles.length,
        };
    })()`);
    ok('换过场景，重开还是那个场景（存盘 + 启动恢复）',
        back.kind === 'ripple' && back.chip === 'ripple' && back.n > 0,
        JSON.stringify(back));

    // ------------------------------------------------------------------
    // 五、彻底退出
    // 侧栏的退出入口已撤：点 × 会问一次（后台运行 / 退出），再把「退出」常驻在
    // 侧栏等于给了一个绕过询问的快捷方式，且侧栏是高频点击区，误触代价太大。
    // ------------------------------------------------------------------
    const entry = await js(`(function(){
        const side = [...document.querySelectorAll('.nav-btn')].find(b => /退出应用/.test(b.textContent));
        const setBtn = document.querySelector('.btn-quit-app');
        return {
            side: !!side,
            setBtn: !!setBtn && setBtn.textContent.trim() === '退出应用',
            api: !!(window.host && typeof window.host.quit === 'function'),
        };
    })()`);
    ok('侧边栏不再有退出入口', entry.side === false);
    ok('设置页有「退出应用」', entry.setBtn === true);
    ok('preload 暴露了 host.quit', entry.api === true);

    const quiet = await js(`(function(){
        isFocusing = false;
        const m = document.getElementById('global-modal');
        if (m) m.style.display = 'none';
        askQuitApp();
        return { modal: m ? getComputedStyle(m).display : 'none' };
    })()`);
    ok('没在专注时不弹确认，直接请求退出', quitCalls === 1, 'quitCalls=' + quitCalls);
    ok('没在专注时也不弹窗', quiet.modal === 'none', quiet.modal);

    const busy = await js(`(function(){
        focusState.deadline = Date.now() + 10 * 60000;
        focusState.totalMs = 25 * 60000;
        focusState.paused = false;
        isFocusing = true;
        askQuitApp();
        const m = document.getElementById('global-modal');
        const btns = [...m.querySelectorAll('button')].map(b => b.textContent.trim());
        const text = m.innerText;
        // display 要在关掉之前取：先 closeModal 再读，读到的永远是 none
        const shown = getComputedStyle(m).display;
        // 收尾：把假状态撤掉，别影响后面的截图
        isFocusing = false;
        closeModal();
        return { shown: shown, btns: btns, text: text };
    })()`);
    ok('专注中点退出会拦一次', busy.shown !== 'none', busy.shown);
    ok('拦的时候给了「后台运行」和「结束并退出」两条路',
        busy.btns.indexOf('后台运行') >= 0 && busy.btns.indexOf('结束并退出') >= 0,
        busy.btns.join('|'));
    ok('拦的时候说的是已经坐了几分钟，不是模板话术',
        /已经坐了\s*15\s*分钟/.test(busy.text), busy.text.slice(0, 80));
    ok('专注中没点确认之前不会真退出', quitCalls === 1, 'quitCalls=' + quitCalls);

    // ------------------------------------------------------------------
    // 六、巡检：六个页签有没有横向溢出、场景按钮排得下排不下
    // ------------------------------------------------------------------
    const tabs = ['tab-module1', 'tab-module2', 'tab-module4', 'tab-module5', 'tab-timetable', 'tab-settings'];
    const spill = [];
    for (const t of tabs) {
        const r = await js(`(function(){
            const btn = [...document.querySelectorAll('.nav-btn')]
                .find(b => (b.getAttribute('onclick') || '').indexOf('${t}') >= 0);
            switchTab('${t}', btn);
            const page = document.documentElement;
            const bad = [];
            document.querySelectorAll('#${t} .card').forEach((c) => {
                const over = c.scrollWidth - c.clientWidth;
                if (over > 2) bad.push((c.querySelector('h3') ? c.querySelector('h3').textContent.slice(0, 10) : '?') + ':' + over);
            });
            return {
                pageOver: page.scrollWidth - page.clientWidth,
                cards: bad,
            };
        })()`);
        if (r.pageOver > 2 || r.cards.length) spill.push(t + ' 页溢 ' + r.pageOver + ' / 卡片 ' + r.cards.join(' '));
    }
    ok('六个页签都没有横向溢出', spill.length === 0, spill.join(' | '));

    const chips = await js(`(function(){
        const picker = document.getElementById('scene-picker');
        const cs = [...picker.querySelectorAll('.scene-chip')];
        const box = picker.getBoundingClientRect();
        const narrow = cs.filter(c => c.getBoundingClientRect().width < 70).length;
        const rows = new Set(cs.map(c => Math.round(c.getBoundingClientRect().top))).size;
        return { n: cs.length, narrow: narrow, rows: rows, pickerW: Math.round(box.width) };
    })()`);
    ok('十个场景每个都不窄于 70px（三字名排得下一行）', chips.narrow === 0,
        '最窄的 ' + chips.narrow + ' 个，共 ' + chips.n + ' 个');

    // ------------------------------------------------------------------
    // 七、截图（存档给人看）
    // ------------------------------------------------------------------
    const shot = async (name, setup) => {
        await js(setup);
        await new Promise((r) => setTimeout(r, 600));
        const img = await win.capturePage();
        fs.writeFileSync(path.join(__dirname, name), img.toPNG());
    };

    // 切回浅色，截图要能代表默认观感
    await js(`(function(){
        Store.settings.dayNight = 'day'; Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        return 1;
    })()`);

    // 侧边栏切到设置页，看底部退出区
    await shot('94-sidebar-quit.png', `(function(){
        const btn = [...document.querySelectorAll('.nav-btn')].find(b => /设置/.test(b.textContent));
        switchTab('tab-settings', btn);
        return 1;
    })()`);

    // 设置页的背景区 + 底部退出按钮：分成两张，一张看场景网格，一张看退出入口
    await shot('95-settings-bg.png', `(function(){
        const chip = document.querySelector('.scene-chip[data-kind="dust"]');
        if (chip) chip.scrollIntoView({ block: 'center' });
        return 1;
    })()`);

    await shot('99-settings-quit.png', `(function(){
        const b = document.querySelector('.btn-quit-app');
        if (b) b.scrollIntoView({ block: 'center' });
        return 1;
    })()`);

    // 浮尘 / 涟漪各截一张（全屏背景，切到首页更好看）
    await shot('97-scene-dust.png', `(function(){
        const btn = document.querySelectorAll('.nav-btn')[0];
        switchTab('tab-module1', btn);
        pickScene('dust', document.querySelector('.scene-chip[data-kind="dust"]'));
        document.body.classList.remove('night-mode');
        return 1;
    })()`);

    await shot('98-scene-ripple.png', `(function(){
        pickScene('ripple', document.querySelector('.scene-chip[data-kind="ripple"]'));
        return 1;
    })()`);

    ok('页面全程没有报错', pageErrors.length === 0, pageErrors.join(' | '));

    console.log('\n通过 ' + pass + ' / ' + (pass + fail) + (fail ? '，失败 ' + fail : '，全绿'));
    win.destroy();
    app.exit(fail ? 1 : 0);
}).catch((e) => {
    console.error('脚本本身出错：', e);
    app.exit(2);
});
