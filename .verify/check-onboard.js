// 第 24 轮验收：上手三步 / 非专注时置灰 / 分心补原因 / 白皮书存图 / 版本与数据目录
//
// 每条断言对应一个真会发生的动作：
//   新装打开看到什么、装完扩展清单会不会自己勾上、没在计时时点「记一次分心」、
//   标一次原因之后汇总有没有出来、白皮书存出来的图是不是 750×1334
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-onboard.js
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

process.on('unhandledRejection', (e) => {
    console.error('UNHANDLED: ' + ((e && e.stack) || e));
    app.exit(3);
});

const day = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const at = (n, h, m) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
};

// Key 状态由这个变量控制，用来验「配了之后清单自己勾上」
let hasKey = false;
const tmp = path.join(__dirname, '.udata-onboard-' + Date.now());

app.whenReady().then(async () => {
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    ipcMain.handle('ai:status', () => ({
        mode: 'byok', providerId: 'zhipu', model: 'glm-4-flash', hasKey, source: hasKey ? 'user' : 'none',
    }));
    ipcMain.handle('ai:providers', () => []);
    ipcMain.handle('web:recent', () => []);
    ipcMain.handle('web:status', () => ({ ok: true, port: 47823, message: '已监听' }));
    ipcMain.handle('system:idle', () => 0);
    ipcMain.handle('host:shortcut-status', () => ({ focus: true, break: true }));
    ipcMain.handle('host:system-theme', () => ({ dark: false }));
    ipcMain.handle('host:autostart-status', () => ({ ok: true, enabled: false }));
    ipcMain.handle('host:wallpaper-get', () => ({ dataUrl: null }));
    ipcMain.handle('host:about', () => ({
        version: '1.0.0', userData: tmp, electron: '45.2.1', packaged: true,
    }));
    ipcMain.handle('host:open-data-dir', () => ({ ok: true }));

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
        console.error('页面日志 → ' + logs.slice(-6).join(' || '));
        throw e;
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    await win.loadFile(path.join(ROOT, 'index.html'));
    await wait(1500);

    // =====================================================================
    // A. 新装：清单出现、默认展开、三项都说清「不配也能用」
    // =====================================================================
    const fresh = await js(`(function(){
        const card = document.getElementById('setup-card');
        const items = [...document.querySelectorAll('#setup-list .setup-item')];
        return {
            shown: card && card.style.display !== 'none',
            open: card ? card.open : null,
            count: document.getElementById('setup-count').textContent.trim(),
            sub: document.getElementById('setup-sub').textContent,
            titles: items.map((li) => li.querySelector('b').textContent),
            btns: items.map((li) => (li.querySelector('button') || {}).textContent || ''),
            texts: items.map((li) => li.querySelector('p').textContent),
            inModule1: !!document.querySelector('#tab-module1 #setup-card'),
            beforeBrief: card && card.compareDocumentPosition(document.getElementById('daily-brief'))
                & Node.DOCUMENT_POSITION_FOLLOWING ? true : false,
        };
    })()`);

    ok('新装打开就看见「上手三步」', fresh.shown === true);
    ok('清单摆在模块一最上面（今日诊断之前）', fresh.inModule1 === true && fresh.beforeBrief === true);
    ok('没有历史记录时默认展开', fresh.open === true);
    ok('三项都列出来了', fresh.titles.length === 3, fresh.titles.join(' / '));
    ok('计数从 0 / 3 开始', /^0\s*\/\s*3$/.test(fresh.count), fresh.count);
    ok('每项都有可直接点的按钮', fresh.btns.every((t) => t.length > 0), fresh.btns.join(' / '));
    ok('三项各有一个按钮，不是同一个', new Set(fresh.btns).size === 3, fresh.btns.join(' / '));
    ok('说清 Key 不填也能用（不是吓唬人）',
        fresh.texts[0].indexOf('不填也能用') >= 0, fresh.texts[0].slice(0, 40));
    ok('扩展标明是可选、且不装也能认出常见站',
        fresh.titles[1].indexOf('可选') >= 0 && fresh.texts[1].indexOf('不装扩展也认得出来') >= 0,
        fresh.titles[1] + '｜' + fresh.texts[1].slice(0, 30));
    ok('课表说明不填不影响计时', fresh.texts[2].indexOf('不影响') >= 0, fresh.texts[2].slice(0, 30));

    // =====================================================================
    // B. 状态真检测：装完扩展、填完课表，勾自己打上
    // =====================================================================
    const step1 = await js(`(function(){
        Store.settings.extSeen = true;
        Store.addCourse({ name: '高等数学', weekday: 1, from: 1, to: 2, place: 'A101', teacher: '张' });
        Store.save();
        renderSetup();
        return {
            count: document.getElementById('setup-count').textContent.trim(),
            doneTags: document.querySelectorAll('#setup-list .setup-done-tag').length,
            sub: document.getElementById('setup-sub').textContent,
        };
    })()`);
    ok('扩展上报过、课表有课 → 计数变 2 / 3', /^2\s*\/\s*3$/.test(step1.count), step1.count);
    ok('做完的两项打上「已完成」', step1.doneTags === 2, String(step1.doneTags) + ' 个');
    ok('顶部直接说还差哪一项', step1.sub.indexOf('Key') >= 0, step1.sub);

    // 配了 Key 之后（主进程回 true），清单要自己勾上并整体消失
    hasKey = true;
    await js(`refreshSetupAi(true)`);
    await wait(400);
    const allDone = await js(`(function(){
        renderSetup();
        return {
            display: document.getElementById('setup-card').style.display,
            state: setupState(),
        };
    })()`);
    ok('三项齐了，清单自己消失（不用手动关）', allDone.display === 'none', 'display=' + allDone.display);
    ok('三个勾是当场检测出来的（不是「点过按钮」记的）',
        Object.values(allDone.state).every(Boolean), JSON.stringify(allDone.state));

    // =====================================================================
    // C. 收起要记住：下次打开别又弹出来
    // =====================================================================
    const collapse = await js(`(function(){
        // 回到「没配 Key」的状态，让清单重新出现
        renderSetup();
        const card = document.getElementById('setup-card');
        card.open = false;
        card.dispatchEvent(new Event('toggle'));
        const saved = Store.settings.setupCollapsed === true;
        // 有历史记录的会话之后，默认应该是收起的
        Store.data.sessions.push({ id: 'x1', task: '旧记录', minutes: 25, aborted: false, day: ${JSON.stringify(day(1))}, startedAt: new Date().toISOString() });
        renderSetup();
        return { saved, openAfter: card.open };
    })()`);
    ok('手动收起后写进设置', collapse.saved === true);

    // =====================================================================
    // D. 「记一次分心」：没在计时时置灰，计时中可点
    // =====================================================================
    const distract = await js(`(function(){
        const btns = () => [...document.querySelectorAll('.js-distract')];
        const before = btns().map((b) => b.disabled);
        const hint = document.getElementById('distract-hint');
        const hintShown = hint && hint.style.display !== 'none';
        const title = btns()[0].title;

        isFocusing = true;
        syncDistractButtons();
        const during = btns().map((b) => b.disabled);
        const hintHidden = document.getElementById('distract-hint').style.display === 'none';

        isFocusing = false;
        syncDistractButtons();
        return {
            count: btns().length, before, during, hintShown, hintHidden, title,
            guard: (function(){
                // 置灰之后按钮点不动，但函数还得自己挡一道（快捷键/脚本路径）
                logDistractionManually();
                return document.getElementById('global-modal').style.display;
            })(),
        };
    })()`);
    ok('两处「记一次分心」都被管到（模块一 + 模块二）', distract.count === 2, String(distract.count));
    ok('没在专注时置灰', distract.before.every((d) => d === true), JSON.stringify(distract.before));
    ok('专注中可以点', distract.during.every((d) => d === false), JSON.stringify(distract.during));
    ok('置灰旁边写了为什么灰', /专注中才能记/.test(distract.title), distract.title);
    ok('没在专注时那行小字在，专注时收起',
        distract.hintShown === true && distract.hintHidden === true);
    ok('绕过按钮直接调也不会写脏数据', distract.guard === 'flex');

    // =====================================================================
    // D2. 记一次分心之后立刻问原因
    //
    // 用户 2026-12-03：「记一次分心不会让你填原因啊」。
    // 原来只落一条记录，原因要自己滚到列表里再点「补原因」——
    // 十几条记录长得一样，事后分不清哪条是哪次。
    // =====================================================================
    const manualWhy = await js(`(function(){
        Store.data.distractions.length = 0;
        Monitor.stop();
        Monitor._setDeps({
            idle: function(){ return 3; },
            sample: { app: 'winword', title: '章节', at: Date.now() },
            web: function(){ return null; },
        });
        Monitor.start('sess-manual', { onEvent: function(){}, manual: true });
        isFocusing = true;

        logDistractionManually();
        const modal = document.getElementById('global-modal').style.display;
        const title = document.getElementById('modal-title').textContent;
        const opts = [...document.querySelectorAll('#modal-body .btn-group button')].map((b) => b.textContent);

        const first = document.querySelector('#modal-body .btn-group button');
        if (first) first.click();
        const rec = Store.data.distractions[Store.data.distractions.length - 1];
        const afterPick = document.getElementById('global-modal').style.display;

        Monitor.stop();
        isFocusing = false;
        syncDistractButtons();
        return { modal, title, opts, why: rec && rec.why, afterPick, n: Store.data.distractions.length };
    })()`);
    ok('记一次分心后当场弹出原因选择',
        manualWhy.modal === 'flex' && /为什么走了神/.test(manualWhy.title || ''), manualWhy.title);
    ok('选项就是那五条', manualWhy.opts.length === 5, JSON.stringify(manualWhy.opts));
    ok('只落了一条记录', manualWhy.n === 1, String(manualWhy.n));
    ok('选完原因写进同一条记录',
        manualWhy.why === manualWhy.opts[0], manualWhy.why);
    ok('选完弹窗关掉', manualWhy.afterPick === 'none', manualWhy.afterPick);

    // 手动记的一条不该再打扰：不响、不闪、不弹「快回来」
    const quiet = await js(`(function(){
        const bars = () => document.querySelectorAll('#comeback-bar').length;
        const before = bars();
        onFocusDistraction({ id: 'm1', kind: 'manual', counted: true, level: 'light', seconds: 0 });
        const afterManual = bars();
        onFocusDistraction({ id: 's1', kind: 'switch', counted: true, level: 'heavy', seconds: 70, app: 'msedge' });
        const afterSwitch = bars();
        const bar = document.getElementById('comeback-bar');
        if (bar) bar.remove();
        return { before, afterManual, afterSwitch };
    })()`);
    ok('手动记的分心不弹「快回来」',
        quiet.afterManual === quiet.before, JSON.stringify(quiet));
    ok('真实走神照旧弹「快回来」',
        quiet.afterSwitch > quiet.afterManual, JSON.stringify(quiet));

    // =====================================================================
    // E. 补原因：能标、能改、能清，标完有汇总
    // =====================================================================
    const whyFlow = await js(`(function(){
        Store.data.distractions.length = 0;
        const ev = Store.addDistraction({ kind: 'switch', detail: '切到 B站', seconds: 120, app: 'msedge', category: 'fun' });
        renderDistractionLog();

        const rowBtn = document.querySelector('#distraction-log .log-why');
        const beforeTag = rowBtn ? rowBtn.textContent : '';
        rowBtn.click();
        const modalOpen = document.getElementById('global-modal').style.display;
        // 只数 .btn-group 里的——弹窗底下后来多了「记下」（自己写一句）那个按钮
        const opts = [...document.querySelectorAll('#modal-body .btn-group button')].map((b) => b.textContent);

        // 真点一下「想歇一下」，和用户的操作一样
        const pick = [...document.querySelectorAll('#modal-body .btn-group button')].find((b) => b.textContent === '想歇一下');
        pick.click();

        const afterBtn = document.querySelector('#distraction-log .log-why');
        const summary = document.getElementById('why-summary').textContent;
        return {
            id: ev.id,
            beforeTag,
            modalOpen,
            opts,
            afterTag: afterBtn ? afterBtn.textContent : '',
            afterSet: afterBtn ? afterBtn.classList.contains('is-set') : false,
            summary,
            stored: Store.data.distractions.find((d) => d.id === ev.id).why,
            modalClosed: document.getElementById('global-modal').style.display,
        };
    })()`);
    ok('没标过的记录右边是「补原因」', /补原因/.test(whyFlow.beforeTag), whyFlow.beforeTag);
    ok('点开是一个选项弹窗', whyFlow.modalOpen === 'flex');
    ok('五个原因都在（含「说不清」）',
        whyFlow.opts.length === 5 && whyFlow.opts.indexOf('说不清') >= 0, whyFlow.opts.join(' / '));
    ok('选完落到数据里', whyFlow.stored === '想歇一下', whyFlow.stored);
    ok('标签显示在那一行上，且可再点开改', whyFlow.afterSet === true && whyFlow.afterTag === '想歇一下');
    ok('选完自动关弹窗', whyFlow.modalClosed === 'none');
    ok('汇总行出现「标了 1 次」', /标了 1 次/.test(whyFlow.summary), whyFlow.summary);
    ok('全部标完就不再提「没标」', /今天 1 次走神/.test(whyFlow.summary)
        && !/没标/.test(whyFlow.summary), whyFlow.summary);

    const whyMore = await js(`(function(){
        Store.addDistraction({ kind: 'switch', detail: '切到知乎', seconds: 60, app: 'msedge', category: 'fun' });
        renderDistractionLog();
        const noTag = document.getElementById('why-summary').textContent;
        // 改一次：标过的再点，能把标签清掉
        const btn = [...document.querySelectorAll('#distraction-log .log-why')].find((b) => b.classList.contains('is-set'));
        btn.click();
        const clearBtn = [...document.querySelectorAll('#modal-body button')].find((b) => /清掉/.test(b.textContent));   // 这个只在标过之后才有，不会撞上「记下」
        const hasClear = !!clearBtn;
        if (clearBtn) clearBtn.click();
        return { noTag, hasClear, left: Store.data.distractions.filter((d) => d.why).length };
    })()`);
    ok('有没标的就提示「还有 1 条没标」', /还有 1 条没标/.test(whyMore.noTag), whyMore.noTag);
    ok('标过之后再点能清掉标签', whyMore.hasClear === true && whyMore.left === 0, String(whyMore.left));

    // 自己写一句：五个选项覆盖不了「室友一直在说话」这种具体的事。
    // 用户 2026-12-04：「补原因应当允许自行输入」。
    const customWhy = await js(`(function(){
        Store.data.distractions.length = 0;
        const ev = Store.addDistraction({ kind: 'switch', detail: '切到 B站', seconds: 90, app: 'msedge' });
        renderDistractionLog();
        askDistractionWhy(ev.id);
        const inp = document.getElementById('why-custom');
        const hasInput = !!inp;
        const hasSave = [...document.querySelectorAll('#modal-body button')].some((b) => b.textContent === '记下');

        inp.value = '室友一直在说话';
        pickCustomWhy(ev.id);
        // 取字符串而不是对象引用——后面还会改这条记录，引用会跟着变
        const whyAfter = Store.data.distractions.find((x) => x.id === ev.id).why;
        const tag = document.querySelector('#distraction-log .log-why');

        // 空着点「记下」不该把已有标签写空，弹窗也不该关
        askDistractionWhy(ev.id);
        const inp2 = document.getElementById('why-custom');
        inp2.value = '   ';
        pickCustomWhy(ev.id);
        const still = Store.data.distractions.find((x) => x.id === ev.id).why;
        const modalStill = document.getElementById('global-modal').style.display;
        closeModal();

        // 太长的截断到 12 字，否则汇总那行会被撑破
        Store.setDistractionWhy(ev.id, '这是一句超过十二个字很多很多很多的原因');
        const cut = Store.data.distractions.find((x) => x.id === ev.id).why;

        return { hasInput, hasSave, why: whyAfter, tag: tag ? tag.textContent : '',
                 still, modalStill, cut, cutLen: cut.length };
    })()`);
    ok('弹窗里有「自己写一句」的输入框和「记下」按钮',
        customWhy.hasInput === true && customWhy.hasSave === true, JSON.stringify(customWhy));
    ok('自己写的原因能存下来', customWhy.why === '室友一直在说话', customWhy.why);
    ok('列表里显示的就是自己写的那句', /室友一直在说话/.test(customWhy.tag || ''), customWhy.tag);
    ok('空着点「记下」不清掉已有标签、也不关窗',
        customWhy.still === '室友一直在说话' && customWhy.modalStill === 'flex', customWhy.still);
    ok('太长截到 12 字', customWhy.cutLen === 12, customWhy.cut + ' (' + customWhy.cutLen + ')');

    // =====================================================================
    // F. 白皮书存成图片：750 × 1334，和页面同源
    // =====================================================================
    const annual = await js(`(function(){
        Store.data.sessions.length = 0;
        Store.data.sessions.push(
            { id: 'a1', task: '高数', minutes: 25, aborted: false, day: ${JSON.stringify(day(0))}, startedAt: ${JSON.stringify(at(0, 9, 0))}, endedAt: ${JSON.stringify(at(0, 9, 25))} },
            { id: 'a2', task: '电路', minutes: 50, aborted: false, day: ${JSON.stringify(day(1))}, startedAt: ${JSON.stringify(at(1, 14, 0))}, endedAt: ${JSON.stringify(at(1, 14, 50))} },
        );
        Store.save();
        renderAll();
        const st = annualStats();
        return {
            cells: st ? st.cells.length : 0,
            labels: st ? st.cells.map((c) => c.label) : [],
            dom: document.querySelectorAll('#annual-body .annual-item').length,
            hasAvg: st ? st.cells.some((c) => c.label === '平均每场') : false,
            avgOk: st ? (function(){
                const avg = st.cells.find((c) => c.label === '平均每场').value;
                const total = st.cells.find((c) => c.label === '累计专注').value;
                const n = st.cells.find((c) => c.label === '完成场次').value;
                return avg === Math.round(total / n);
            })() : false,
            hasBtn: !!document.querySelector('#annual-card button[onclick*="saveAnnualImage"]'),
        };
    })()`);
    ok('白皮书里 12 格（长图两列六行刚好排满）', annual.cells === 12 && annual.dom === 12,
        `数据 ${annual.cells} / 页面 ${annual.dom}`);
    ok('新增的「平均每场」能由总数验算', annual.hasAvg === true && annual.avgOk === true);
    ok('卡片上有「存成图片」按钮', annual.hasBtn === true);

    await js(`saveAnnualImage()`);
    await wait(700);
    const img = await js(`(function(){
        const m = document.getElementById('poster-modal');
        const i = document.getElementById('poster-preview');
        return {
            open: m.style.display,
            title: document.getElementById('poster-title').textContent,
            sub: document.getElementById('poster-sub').textContent,
            w: i.naturalWidth, h: i.naturalHeight,
            src: (i.src || '').slice(0, 5),
        };
    })()`);
    ok('点「存成图片」打开预览', img.open === 'flex');
    ok('预览标题是「修习白皮书」', img.title === '修习白皮书', img.title);
    ok('存出来是 750 × 1334 的竖版长图', img.w === 750 && img.h === 1334, `${img.w}×${img.h}`);
    ok('预览用的是内存图片，不落临时文件', img.src === 'blob:', img.src);

    const fileName = await js(`(function(){
        closePoster();
        saveAnnualImage();
        return new Promise((r) => setTimeout(() => r(posterFileName), 600));
    })()`);
    ok('文件名和海报区分开（不会被盖掉）', /白皮书/.test(fileName), fileName);

    // =====================================================================
    // G. 版本与数据目录
    // =====================================================================
    const about = await js(`(function(){
        loadAbout();
        return new Promise((r) => setTimeout(() => r({
            text: document.getElementById('about-line').textContent,
            hasBtn: !!document.querySelector('#tab-settings button[onclick*="openDataDir"]'),
        }), 400));
    })()`);
    ok('设置里写出版本号与数据目录', /版本 1\.0\.0/.test(about.text) && about.text.indexOf(tmp) >= 0, about.text.slice(0, 60));
    ok('打包版不标「开发版」', about.text.indexOf('开发版') < 0, about.text.slice(0, 30));
    ok('有「打开数据目录」按钮', about.hasBtn === true);

    // =====================================================================
    // H. 无脚本错误
    // =====================================================================
    const errs = logs.filter((l) => /Uncaught|TypeError|ReferenceError|is not defined/i.test(l));
    ok('无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-onboard.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
});
