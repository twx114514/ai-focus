// 第 21 轮验收：设置独立成栏 / 改完即存 / 五维口径写清楚 / 背景与氛围
//
// 每条断言对应一个用户真会做的动作：
//   改一个数字、填个越界值、点一个新场景、问「这分数怎么算的」
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-settings.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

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

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-set-' + Date.now());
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
    await win.loadFile(path.join(ROOT, 'index.html'));

    const js = (code) => win.webContents.executeJavaScript(code);

    // 两件完成的任务、其中一件复习过；6 次分心落在一小时里
    const seed = {
        version: 2,
        sessions: [
            { id: 's1', task: '高数', plannedMin: 25, minutes: 25, distractions: 2, aborted: false, day: day(0), startedAt: at(0, 9, 0), endedAt: at(0, 9, 25) },
            { id: 's2', task: '电路', plannedMin: 25, minutes: 25, distractions: 3, aborted: false, day: day(0), startedAt: at(0, 14, 0), endedAt: at(0, 14, 25) },
            { id: 's3', task: '英语', plannedMin: 20, minutes: 20, distractions: 1, aborted: false, day: day(1), startedAt: at(1, 20, 0), endedAt: at(1, 20, 20) },
        ],
        tasks: [
            { id: 't1', title: '复习电路', parentId: null, estMin: 25, subject: 'science', status: 'done', createdAt: at(1, 9, 0), doneAt: at(1, 10, 0) },
            { id: 't2', title: '写实验报告', parentId: null, estMin: 30, subject: 'science', status: 'done', createdAt: at(1, 9, 0), doneAt: at(1, 11, 0) },
            { id: 't3', title: '背单词', parentId: null, estMin: 15, subject: 'liberal', status: 'todo', createdAt: at(1, 9, 0), doneAt: null },
        ],
        distractions: [
            { id: 'd1', sessionId: 's1', at: at(0, 9, 5), kind: 'browser', app: 'Edge', title: 'bilibili.com' },
            { id: 'd2', sessionId: 's1', at: at(0, 9, 15), kind: 'browser', app: 'Edge', title: 'bilibili.com' },
            { id: 'd3', sessionId: 's2', at: at(0, 14, 3), kind: 'app', app: 'QQ', title: '聊天' },
            { id: 'd4', sessionId: 's2', at: at(0, 14, 9), kind: 'app', app: 'QQ', title: '聊天' },
            { id: 'd5', sessionId: 's2', at: at(0, 14, 15), kind: 'app', app: 'QQ', title: '聊天' },
            { id: 'd6', sessionId: 's3', at: at(1, 20, 10), kind: 'browser', app: 'Edge', title: 'zhihu.com' },
        ],
        commitments: [], notes: [],
        reviews: [{ id: 'r1', taskId: 't1', dueAt: at(0, 9, 0), done: true }],
        todayPlan: { day: '', ids: [] },
        timetable: { slots: [], courses: [] },
        settings: {
            focusMin: 25, breakMin: 5, longBreakMin: 15, longBreakEvery: 4, dailyGoalMin: 120,
            weeklyGoalMin: 750, lightDistractSec: 15, heavyDistractSec: 60, mode: 'normal',
            ttsWarn: false, notifyDesktop: true, notifyFlash: true, notifySound: true,
            nightMode: false, highContrast: false, blueLightAfter: 23,
            sceneKind: 'ink', particles: true, autoPhase: true, glass: true, fullMotion: false,
            quality: 'full', promptStyle: 'builtin:coach', dayNight: 'day', photoDim: 55,
            sedentaryWarn: true, sedentaryMin: 60,
        },
        streak: { lastDay: day(0), days: 2, cards: 1 },
        badges: [],
    };
    await js(`localStorage.setItem('luojiaStoreV2', ${JSON.stringify(JSON.stringify(seed))}); 'ok'`);
    await win.webContents.reload();
    await new Promise((r) => setTimeout(r, 1400));

    // ------------------------------------------------------------------
    // 1. 设置搬成独立一栏
    // ------------------------------------------------------------------
    const nav = await js(`(function(){
        const btns = [...document.querySelectorAll('.nav-btn')];
        const gear = document.querySelector('.nav-btn-gear');
        const quit = document.querySelector('.nav-btn-quit');
        return {
            count: btns.length,
            gearText: gear ? gear.innerText.replace(/\\s+/g, '') : '',
            // 2026-12-01 起侧栏那个常驻的「退出应用」撤了（改由点 × 时询问），
            // 设置重新变成最后一个。这条断言跟着改回「设置之后没有别的项」
            gearAt: gear ? btns.indexOf(gear) : -1,
            afterGear: gear ? btns.slice(btns.indexOf(gear) + 1)
                .map((b) => b.innerText.replace(/\\s+/g, '')) : [],
            quitText: quit ? quit.innerText.replace(/\\s+/g, '') : '',
            sepBefore: !!(gear && gear.previousElementSibling && gear.previousElementSibling.classList.contains('nav-sep')),
            moduleTitles: btns.filter((b) => !b.classList.contains('nav-btn-gear')
                && !b.classList.contains('nav-btn-quit')).map((b) => b.innerText.trim()),
        };
    })()`);
    ok('侧栏有「设置」入口，且它是最后一个（退出改由点 × 询问）',
        /设置/.test(nav.gearText) && nav.afterGear.length === 0,
        nav.gearText + ' → ' + nav.afterGear.join(','));
    ok('设置和五个模块之间有一条分隔线', nav.sepBefore);
    ok('五个模块的编号没被打乱', nav.moduleTitles.length === 5
        && nav.moduleTitles[4].indexOf('课程表') >= 0, nav.moduleTitles.join(' | '));

    const moved = await js(`(function(){
        switchTab('tab-settings', document.querySelector('.nav-btn-gear'));
        return {
            active: document.getElementById('tab-settings').classList.contains('active'),
            goalHere: !!document.querySelector('#tab-settings #set-goal'),
            goalInOld: !!document.querySelector('#tab-module5 #set-goal'),
            daynightHere: !!document.querySelector('#tab-settings #set-daynight'),
            scenesHere: document.querySelectorAll('#tab-settings #scene-picker .scene-chip').length,
            hasSaveBtn: !!document.querySelector('[onclick*="saveSettings"]'),
            styleCardGone: !/AI 回答风格/.test(document.body.innerText),
        };
    })()`);
    ok('点齿轮能切到设置页', moved.active);
    ok('目标、休息这些设置项都在新页里', moved.goalHere && moved.daynightHere);
    ok('旧的「自我管理」页里不再留设置项', moved.goalInOld === false);
    ok('外观与氛围也在设置页里', moved.scenesHere >= 8, moved.scenesHere + ' 个场景');
    ok('「保存设置」按钮已删除', moved.hasSaveBtn === false);
    ok('「AI 回答风格」那张指路卡已删掉', moved.styleCardGone === true);

    // ------------------------------------------------------------------
    // 2. 改完即存
    // ------------------------------------------------------------------
    const auto = await js(`(function(){
        const el = document.getElementById('set-goal');
        const bar = document.getElementById('settings-saved');
        el.value = '200';
        el.dispatchEvent(new Event('change', { bubbles: true }));
        const stored = Store.settings.dailyGoalMin;
        const afterGood = bar.textContent;

        // 越界：不该存进去，要退回旧值并说明原因
        el.value = '9999';
        el.dispatchEvent(new Event('change', { bubbles: true }));
        const bad = {
            field: el.value,
            stored: Store.settings.dailyGoalMin,
            text: document.getElementById('settings-saved').textContent,
            red: document.querySelector('.settings-bar').classList.contains('is-bad'),
        };

        // 勾选框也一样即时
        const sit = document.getElementById('set-sedentary');
        sit.checked = false;
        sit.dispatchEvent(new Event('change', { bubbles: true }));
        const sitStored = Store.settings.sedentaryWarn;
        sit.checked = true;
        sit.dispatchEvent(new Event('change', { bubbles: true }));

        // 复原
        el.value = '120';
        el.dispatchEvent(new Event('change', { bubbles: true }));

        return { stored, afterGood, bad, sitStored, restored: Store.settings.dailyGoalMin };
    })()`);
    ok('改数字不用点保存就落盘', auto.stored === 200, '存成 ' + auto.stored);
    ok('页头给出保存回执（带时间）', /已保存 · \d{2}:\d{2}/.test(auto.afterGood), auto.afterGood);
    ok('填越界的值不会污染存档', auto.bad.stored === 200, '存的是 ' + auto.bad.stored);
    ok('越界的输入框会退回上一次的值', auto.bad.field === '200', '框里剩 ' + auto.bad.field);
    ok('越界时回执变红并说明原因', auto.bad.red && /改回/.test(auto.bad.text), auto.bad.text);
    ok('勾选框也是即时生效', auto.sitStored === false, String(auto.sitStored));
    ok('改回原值也能存回去', auto.restored === 120, String(auto.restored));

    // ------------------------------------------------------------------
    // 3. 五维画像的口径
    // ------------------------------------------------------------------
    const radar = await js(`(function(){
        switchTab('tab-module4', document.querySelectorAll('.nav-btn')[2]);
        const rows = [...document.querySelectorAll('#radar-explain .radar-row')];
        const detail = Charts.radarDetail();
        const chart = Charts.inst['chart-radar']
            ? Charts.inst['chart-radar'].getOption().series[0].data[0].value : null;
        const rules = rows.map((r) => r.querySelector('.radar-row-rule').textContent.trim());
        const calcs = rows.map((r) => r.querySelector('.radar-row-calc').textContent.trim());
        const scores = rows.map((r) => Number(r.querySelector('.radar-row-score').textContent.trim()));
        return {
            rows: rows.length,
            names: detail.map((d) => d.name),
            scores,
            detail: detail.map((d) => d.v),
            chart,
            rules,
            calcs,
            windows: detail.map((d) => d.window),
            head: (document.querySelector('#radar-explain .radar-explain-head') || {}).textContent || '',
            notes: document.querySelectorAll('#radar-explain .radar-explain-note').length,
        };
    })()`);
    ok('五维下面写出了五行算式', radar.rows === 5, radar.rows + ' 行');
    ok('五行顺序和图上一致', radar.names.join(',') === '持续力,抗扰力,规律性,达成率,复盘率', radar.names.join(','));
    ok('页面上的分数、图上的分数、算法给的分数三者相同',
        JSON.stringify(radar.scores) === JSON.stringify(radar.chart)
        && JSON.stringify(radar.detail) === JSON.stringify(radar.chart),
        `页面 ${radar.scores} / 图 ${radar.chart} / 算法 ${radar.detail}`);
    ok('每一行都写了怎么算', radar.rules.every((r) => r.length >= 8), radar.rules.join(' | '));
    ok('每一行都代入了真实数字', radar.calcs.every((c) => /\d/.test(c)), radar.calcs.join(' | '));
    // 第 22 轮：五个维度统一到近 7 天。原来是一张图上混着「全期 / 近 7 天 / 今天」，
    // 形状被读成「综合水平」时没有意义——早上达成率 0、晚上 100，图跟着抖
    ok('五个维度用同一个统计窗口',
        radar.windows.every((w) => /^近 \d+ 天/.test(String(w))), radar.windows.join(','));
    ok('不满 7 天时按实际天数算，标题里写出实际天数',
        radar.windows[0] === '近 2 天' && /都看近 2 天/.test(radar.head), radar.windows[0] + ' / ' + radar.head);
    ok('不满 7 天只提示一次，不往每行末尾塞',
        radar.notes === 1, String(radar.notes));
    // 窗口文字曾被套成「（近 3 天（数据不足 7 天））」两层括号——
    // 算式和窗口各带一层，拼起来就叠了
    ok('每行说明没有嵌套括号',
        radar.calcs.every((c) => !/（[^）]*（/.test(c)), radar.calcs.join(' | '));

    // 窗口真的切掉了旧数据：塞一场 8 天前的 200 分钟进去，持续力不该动
    // （原来它看全部记录，一场旧账会永久抬着分数）
    const oldSession = await js(`(function(){
        const before = Charts.radarDetail();
        const p = (n) => String(n).padStart(2, '0');
        const d = new Date(); d.setDate(d.getDate() - 8);
        const oldDay = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
        Store.data.sessions.push({ id: 'sOld', task: '旧账', plannedMin: 200, minutes: 200,
            distractions: 0, aborted: false, day: oldDay,
            startedAt: d.toISOString(), endedAt: d.toISOString() });
        const after = Charts.radarDetail();
        Store.data.sessions = Store.data.sessions.filter((s) => s.id !== 'sOld');
        return { bSustain: before[0].v, aSustain: after[0].v,
            bCalc: before[0].calc, aCalc: after[0].calc,
            bRegular: before[2].v, aRegular: after[2].v };
    })()`);
    ok('8 天前那场 200 分钟不算进持续力（窗口外的账不认）',
        oldSession.aSustain === oldSession.bSustain && /^3 场/.test(oldSession.aCalc),
        `${oldSession.bCalc} → ${oldSession.aCalc}`);
    ok('但它把「应用存在了几天」推到 7 天，规律性的分母跟着走',
        oldSession.bRegular === 100 && oldSession.aRegular === 29,
        `规律性 ${oldSession.bRegular} → ${oldSession.aRegular}`);

    // 持续力：3 场共 70 分钟，平均 23.3 → 23.3/45 = 52
    const pitch = await js(`(function(){
        const d = Charts.radarDetail();
        return { sustain: d[0].v, resist: d[1].v, regular: d[2].v,
            achieve: d[3].v, review: d[4].v, achieveCalc: d[3].calc };
    })()`);
    ok('持续力按「平均单场 ÷ 45」算（70/3=23.3 → 52）', pitch.sustain === 52, String(pitch.sustain));
    ok('抗扰力按「每小时的打断次数」扣分（6 次 / 1.17 小时 → 36）',
        pitch.resist === 36, String(pitch.resist));
    // 分母是「应用存在了几天」（夹具里是 2 天），不是死除 7，也不是只除有做事的天
    ok('规律性 = 有记录的天数 ÷ 存在天数（2/2 → 100）', pitch.regular === 100, String(pitch.regular));
    // 达成率按天求平均：70 分钟摊到 2 天 = 日均 35，35/120 = 29
    ok('达成率按天平均，不是「总量 ÷ 7」也不是只看今天',
        pitch.achieve === 29, String(pitch.achieve) + ' / ' + pitch.achieveCalc);

    // 复盘率最容易算错：同一个任务复习五轮，不能算成五件
    const reviewMath = await js(`(function(){
        const before = Charts.radarDetail()[4].v;
        for (let i = 0; i < 5; i++) {
            Store.data.reviews.push({ id: 'rx' + i, taskId: 't1', dueAt: new Date().toISOString(), done: true });
        }
        const after = Charts.radarDetail()[4].v;
        Store.data.reviews = Store.data.reviews.filter((r) => !/^rx/.test(r.id));
        return { before, after };
    })()`);
    ok('复盘率按「任务」数算，同一件事复习五轮不会变成 500%',
        reviewMath.before === 50 && reviewMath.after === 50,
        `复习前 ${reviewMath.before} / 多复习五轮后 ${reviewMath.after}`);

    // ------------------------------------------------------------------
    // 4. 背景与氛围：八个场景 + 自定义图片
    // ------------------------------------------------------------------
    const scenes = await js(`(function(){
        switchTab('tab-settings', document.querySelector('.nav-btn-gear'));
        const chips = [...document.querySelectorAll('#scene-picker .scene-chip')].map((c) => c.getAttribute('data-kind'));
        const out = {};
        for (const k of ['snow', 'star', 'firefly']) {
            pickScene(k, document.querySelector('#scene-picker [data-kind="' + k + '"]'));
            out[k] = { kind: Atmosphere.kind, n: Atmosphere._particles.length };
        }
        pickScene('ink', document.querySelector('#scene-picker [data-kind="ink"]'));
        return { chips, out, saved: Store.settings.sceneKind };
    })()`);
    ok('场景从 5 个加到 10 个', scenes.chips.length === 10, scenes.chips.join(','));
    ok('新加的落雪 / 星空 / 流萤都在', ['snow', 'star', 'firefly'].every((k) => scenes.chips.indexOf(k) >= 0), scenes.chips.join(','));
    ok('再加的浮尘 / 涟漪也在', ['dust', 'ripple'].every((k) => scenes.chips.indexOf(k) >= 0), scenes.chips.join(','));
    ok('点落雪真的有粒子在跑', scenes.out.snow.kind === 'snow' && scenes.out.snow.n > 0, JSON.stringify(scenes.out.snow));
    ok('点星空真的有粒子在跑', scenes.out.star.kind === 'star' && scenes.out.star.n > 0, JSON.stringify(scenes.out.star));
    ok('点流萤真的有粒子在跑', scenes.out.firefly.kind === 'firefly' && scenes.out.firefly.n > 0, JSON.stringify(scenes.out.firefly));
    ok('换场景会记进设置', scenes.saved === 'ink', scenes.saved);

    // 深色底用发光的那版贴图（不然白点画在纸上等于没画）
    const spriteTone = await js(`(function(){
        const light = (function(){ document.body.classList.remove('night-mode');
            pickScene('snow', null); Atmosphere._tick(16); return true; })();
        return { light, hasDarkMap: typeof document !== 'undefined' };
    })()`);
    ok('浅色主题下切雪场景不报错', spriteTone.light === true);

    const photo = await js(`(function(){
        const hasApi = !!(window.host && window.host.getWallpaper && window.host.pickWallpaper && window.host.clearWallpaper);
        const slider = document.getElementById('set-photo-dim');
        const before = Store.settings.photoDim;
        slider.value = '20';
        onPhotoDimChange();
        const dimVar = document.body.style.getPropertyValue('--photo-dim');
        return { hasApi, before, slider: slider.value, dimVar, label: document.getElementById('bg-dim-val').textContent };
    })()`);
    ok('主进程提供了选图 / 读图 / 删图三个接口', photo.hasApi === true);
    ok('拖动压暗滑块会写到 body 的 --photo-dim', /20%/.test(photo.dimVar), photo.dimVar);
    ok('滑块旁边的数字跟着变', photo.label === '20', photo.label);

    // 存到 localStorage 的只有压暗比例，没有图片本身
    const storeSize = await js(`(function(){
        const raw = localStorage.getItem('luojiaStoreV2') || '';
        return { kb: Math.round(raw.length / 1024), hasDataUrl: raw.indexOf('data:image') >= 0 };
    })()`);
    ok('图片不进 localStorage（只有压暗比例）',
        storeSize.hasDataUrl === false && storeSize.kb < 200, storeSize.kb + ' KB');

    // ------------------------------------------------------------------
    // 5. AI 判站的文案不再点名厂商
    // ------------------------------------------------------------------
    const src = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
    ok('AI 判站文案不再写死「由智谱判断」', src.indexOf('由 ${st.provider} 判断') < 0);
    ok('文案改成「用你自己填的 Key 判断」', src.indexOf('用你自己填的 Key 判断') >= 0);
    // 这句现在走 T() 插值：译文里是 {provider} 占位符，中文原文里是 ${st.provider}。
    // 只要还有把这个字段塞进提示语的写法就算过，不再依赖某一种拼接形态
    ok('文案仍会告诉用户当前用的是哪个模型',
        /当前：\{provider\}/.test(src) || /当前：\$\{st\.provider\}/.test(src),
        src.indexOf('{provider}') > 0 ? 'ok' : 'missing');

    // ------------------------------------------------------------------
    // 6. 久坐提醒的判定（第 22 轮：合盖后不再误报，收进托盘也能提醒到）
    // ------------------------------------------------------------------
    const sit = await js(`(function(){
        const t0 = Date.now();
        const wasWarn = Store.settings.sedentaryWarn;
        const out = {};
        const set = (startAgo, tickAgo) => {
            sitStart = t0 - startAgo;
            sitLastTick = t0 - tickAgo;
        };
        const barId = !!document.getElementById('sit-bar');

        Store.settings.sedentaryWarn = true;
        set(70 * 60000, 60000);            // 坐了 70 分钟，正常一轮检查
        out.tip = sitTick(t0);

        set(10 * 60000, 60000);            // 才坐 10 分钟
        out.wait = sitTick(t0);

        set(200 * 60000, 60000);           // 专注中
        isFocusing = true;
        out.focus = sitTick(t0);
        isFocusing = false;

        const bk = document.createElement('div'); bk.id = 'break-bar';
        document.body.appendChild(bk);
        set(200 * 60000, 60000);           // 休息中
        out.break = sitTick(t0);
        bk.remove();

        // 合盖 8 小时再打开：tick 间隔 8 小时。不能算成「坐了 480 分钟」
        set(8 * 3600000, 8 * 3600000);
        out.slept = sitTick(t0);
        out.sleptReset = Math.abs(sitStart - t0) < 2000;

        // 开关关着
        Store.settings.sedentaryWarn = false;
        set(200 * 60000, 60000);
        out.off = sitTick(t0);

        Store.settings.sedentaryWarn = wasWarn;
        resetSitTimer();
        sitLastTick = Date.now();

        // 判定本身不该碰 DOM（弹不弹是调用方的事）
        out.tipTouchedDom = !barId && !!document.getElementById('sit-bar');
        // 窗口不可见时走系统通知——源里得真有这个分支
        out.hiddenBranch = /visibilityState === 'hidden'/.test(showSitTip.toString());
        return out;
    })()`);
    ok('坐满设定时长会判定为「该起来了」', sit.tip && sit.tip.state === 'tip', JSON.stringify(sit.tip));
    ok('没到点不提醒', sit.wait && sit.wait.state === 'wait', JSON.stringify(sit.wait));
    ok('专注期间不计时（一场坐三小时也不会响）', sit.focus && sit.focus.state === 'focus');
    ok('休息期间不计时', sit.break && sit.break.state === 'break');
    ok('开关关着不计时', sit.off && sit.off.state === 'off');
    ok('合盖/休眠之后第一次检查判为「睡过」，不算久坐',
        sit.slept && sit.slept.state === 'slept', JSON.stringify(sit.slept));
    ok('睡醒后计时从 0 重算，不是接着算 8 小时', sit.sleptReset === true);
    ok('判定函数不产生界面副作用（弹不弹由调用方决定）', sit.tipTouchedDom === false);
    ok('窗口收进托盘时改发系统通知（底部条插在隐藏窗口里看不见）', sit.hiddenBranch === true);

    // ------------------------------------------------------------------
    const pass = results.filter((r) => r.pass).length;
    results.forEach((r) => {
        console.log((r.pass ? '  ok  ' : ' FAIL ') + r.name + (r.extra ? '   [' + r.extra + ']' : ''));
    });
    console.log(`\nTOTAL ${results.length}  PASS ${pass}  FAIL ${results.length - pass}`);
    app.exit(pass === results.length ? 0 : 1);
}).catch((e) => {
    console.log('CRASH', e && e.stack || e);
    app.exit(2);
});
