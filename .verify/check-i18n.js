// 第 29 轮：多语言框架（2026-12-01）
//
// 验证的是"能不能可靠地把界面换成英文"，不是"每句话翻译得好不好"。
// 翻译质量的验收靠截图看，这里管机制：
//   1. t() 取词、插值、查不到回落中文
//   2. 静态 DOM 的文本节点兜底、属性翻译、显式 data-i18n
//   3. 只做整段匹配（不做句内替换，否则会中英夹花）
//   4. 切语言时专注中被拦下、下拉回滚
//   5. 语言会落盘
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .verify/check-i18n.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-i18n-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 1000, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (code) => win.webContents.executeJavaScript(code)
        .catch((e) => ({ __err: String((e && e.message) || e) }));

    await js(`(function(){
        window.confirm = function(){ return true; };
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
        return 1;
    })()`);

    // ---- 1. 中文环境：什么都不做，原样返回 ----
    const zh = await js(`(function(){
        const before = document.querySelector('#modal-title').textContent;
        const navText = document.querySelectorAll('.nav-btn')[0].textContent;
        return {
            lang: I18N.current(),
            t: I18N.t('设置'),
            missing: I18N.t('这句字典里没有'),
            navText,
            htmlLang: document.documentElement.getAttribute('lang'),
        };
    })()`);
    ok('默认是中文', zh.lang === 'zh-CN', zh.lang);
    ok('中文环境 t() 原样返回', zh.t === '设置', zh.t);
    ok('查不到的词回落原文（不会露出键名）', zh.missing === '这句字典里没有', zh.missing);
    ok('html lang 标着 zh-CN', zh.htmlLang === 'zh-CN', zh.htmlLang);

    // ---- 2. 切英文（不 reload，免得测试上下文断掉） ----
    const en = await js(`(function(){
        I18N.setLang('en-US', { noReload: true });
        return {
            lang: I18N.current(),
            set: I18N.t('设置'),
            nav: I18N.t('入定修习'),
            htmlLang: document.documentElement.getAttribute('lang'),
            saved: Store.settings.lang,
        };
    })()`);
    ok('切到英文后 current() 变了', en.lang === 'en-US', en.lang);
    ok('「设置」查得到 Settings', en.set === 'Settings', en.set);
    ok('「入定修习」查得到 Focus session', en.nav === 'Focus session', en.nav);
    ok('html lang 跟着改', en.htmlLang === 'en-US', en.htmlLang);
    ok('语言写进了设置（重启后还是英文）', en.saved === 'en-US', en.saved);

    // ---- 3. 插值 ----
    const vars = await js(`(function(){
        return {
            a: I18N.t('{when} 提醒你。', { when: '08:00' }),
            b: I18N.t('今天还有 <b>{n}</b> 件到期。', { n: 3 }),
            c: I18N.t('没有这个占位符 {x}', { y: 1 }),
            d: I18N.t('今天还有 <b>{n}</b> 件到期。'),
        };
    })()`);
    ok('插值替换成功', vars.a === 'It will remind you 08:00.', vars.a);
    ok('插值能带 HTML 片段', /<b>3<\/b>/.test(vars.b), vars.b);
    ok('多余的变量不影响结果', vars.c === '没有这个占位符 {x}', vars.c);
    ok('漏传变量时保留占位符（看得见问题）', /\{n\}/.test(vars.d), vars.d);

    // ---- 4. 静态 DOM：导航与标题 ----
    const dom = await js(`(function(){
        I18N.apply(document.body, true);
        const nav = [...document.querySelectorAll('.nav-btn')].map((b) => b.textContent.trim());
        // 页头改版后拆成了 .page-kicker（模块几）+ h2（名字），
        // 只取 h2 就只剩名字，"Module 1" 里的编号在 kicker 上，取整块才对
        const h = document.querySelector('#tab-module1 .page-head, #tab-module1 h2, #tab-module1 .pane-title');
        return {
            nav0: nav[0],
            navSettings: nav[nav.length - 1],
            heading: h ? h.textContent.trim() : '',
            badge: document.getElementById('phase-badge').textContent,
        };
    })()`);
    ok('侧栏第一项变英文', /1 · AI Assist/.test(dom.nav0), dom.nav0);
    ok('侧栏设置变英文', /Settings/.test(dom.navSettings), dom.navSettings);
    ok('页面标题变英文', /Module 1/.test(dom.heading), dom.heading);
    ok('时段徽章变英文（label + 诗各自取词）',
        /Noon|Dawn|Dusk|Night/.test(dom.badge) && !/[\u4e00-\u9fa5]/.test(dom.badge), dom.badge);

    // ---- 5. 文本节点兜底 vs 整段匹配 ----
    const nodes = await js(`(function(){
        const box = document.createElement('div');
        box.id = 'i18n-probe';
        // 一条与字典完全一致的短句，一条拼接出来的句子（字典里没有）
        box.innerHTML = '<p class="p1">入定修习</p><p class="p2">已载入 3 首 · 点这里换一批</p>'
            + '<p class="p3" title="清空列表">x</p>'
            + '<p class="p4" data-i18n="入定修习">入定修习</p>';
        document.body.appendChild(box);
        I18N.apply(box, true);
        const out = {
            p1: box.querySelector('.p1').textContent,
            p2: box.querySelector('.p2').textContent,
            p3title: box.querySelector('.p3').getAttribute('title'),
            p4: box.querySelector('.p4').textContent,
        };
        box.remove();
        return out;
    })()`);
    ok('整段命中字典的文本节点被替换', nodes.p1 === 'Focus session', nodes.p1);
    ok('拼接句不被部分替换（否则会中英夹花）', nodes.p2 === '已载入 3 首 · 点这里换一批', nodes.p2);
    ok('title 属性也能翻', nodes.p3title === 'Clear list', nodes.p3title);
    ok('显式 data-i18n 生效', nodes.p4 === 'Focus session', nodes.p4);

    // ---- 6. 动态插入的文案会被观察器补上 ----
    const obs = await js(`(function(){
        const box = document.createElement('div');
        box.id = 'i18n-late';
        box.innerHTML = '<span>全部成就</span>';
        document.body.appendChild(box);
        return new Promise((resolve) => {
            setTimeout(() => {
                const v = box.querySelector('span').textContent;
                box.remove();
                resolve(v);
            }, 700);
        });
    })()`);
    ok('后插入的固定短句也会被翻（观察器 + 补跑，不会漏最后一批）',
        obs === 'All achievements', obs);

    // ---- 7. 语言下拉 ----
    const sel = await js(`(function(){
        const el = document.getElementById('set-lang');
        if (!el) return { has: false };
        return {
            has: true,
            opts: [...el.options].map((o) => o.value),
            value: el.value,
        };
    })()`);
    ok('设置页有语言下拉', sel.has === true);
    ok('下拉里是中文和英文两项',
        Array.isArray(sel.opts) && sel.opts.join(',') === 'zh-CN,en-US', JSON.stringify(sel.opts));
    ok('下拉当前值跟实际语言一致', sel.value === 'en-US', sel.value);

    // ---- 8. 专注中不许切语言 ----
    const guard = await js(`(function(){
        const el = document.getElementById('set-lang');
        el.value = 'zh-CN';
        reallyStart(1, 'probe', null);
        onLangChange(el);
        const shown = document.getElementById('global-modal').style.display;
        const title = document.getElementById('modal-title').textContent;
        const back = el.value;
        const stillEn = I18N.current();
        closeModal();
        if (isFocusing) quitWithRunningSession();
        return { shown, title, back, stillEn };
    })()`);
    ok('专注中切语言会弹窗拦下', guard.shown === 'flex', guard.shown);
    // 弹窗标题本身也走翻译了，英文环境下是 "Not while a session is running"。
    // 断言改成两种语言都认，否则这条会在切语言以后假红
    ok('拦截弹窗说的是这件事', /语言|session|language/i.test(guard.title), guard.title);
    ok('下拉回滚到当前语言', guard.back === 'en-US', guard.back);
    ok('语言没有被真的切走', guard.stillEn === 'en-US', guard.stillEn);

    // ---- 9. 词典质量：没有空值、没有 undefined、没有把中文当值 ----
    const dict = await js(`(function(){
        const d = window.I18N_EN || {};
        const keys = Object.keys(d);
        const empty = keys.filter((k) => !String(d[k]).trim());
        const undef = keys.filter((k) => /undefined|null/.test(String(d[k])));
        const stillZh = keys.filter((k) => /[\\u4e00-\\u9fa5]/.test(String(d[k])) && !/[a-zA-Z]/.test(String(d[k])));
        return { n: keys.length, empty: empty.slice(0, 3), undef: undef.slice(0, 3), stillZh: stillZh.slice(0, 5) };
    })()`);
    ok('英文词典有内容', dict.n > 300, dict.n);
    ok('没有空译文', dict.empty.length === 0, JSON.stringify(dict.empty));
    ok('没有 undefined 混进来', dict.undef.length === 0, JSON.stringify(dict.undef));
    ok('没有整条还是中文的译文', dict.stillZh.length === 0, JSON.stringify(dict.stillZh));

    // ---- 10. 源码层面：切语言会重载，而不是原地重画 ----
    const src = fs.readFileSync(path.join(ROOT, 'js/i18n.js'), 'utf8');
    ok('setLang 会 reload（原地重画会漏状态）', /location\.reload\(\)/.test(src));
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    ok('语言包在 i18n.js 之前加载（否则字典是空的）',
        idx.indexOf('lang/en-US.js') > 0 && idx.indexOf('lang/en-US.js') < idx.indexOf('js/i18n.js'));

    // ---- 11. 源码层面：独立模块不许漏翻 ----
    //
    // 上一轮我在 commit 里写「AI 面板全部走 T()」，实际 js/ai-panel.js 一条都没翻，
    // 一打开就是「已连接 智谱 GLM · glm-4-flash」。截图能漏、人眼会放过。
    //
    // 只查 ai-panel.js：它是独立 IIFE，界面文案全部写死在这个文件里，
    // 没有数据驱动的部分，可以要求「零裸中文」。main.js 里大量字面量是数据源
    // （渲染时才套 T），静态查会把它们全报出来，噪音太大，那部分交给运行时扫描。
    const { scanFile } = require('./zh-leak.js');
    const panelLeak = scanFile(path.join(ROOT, 'js/ai-panel.js'), ['智谱 GLM', 'console.warn']);
    ok('AI 面板没有漏翻的界面文案', panelLeak.length === 0,
        panelLeak.map((h) => h.line + ': ' + h.text).slice(0, 4).join(' | '));

    // 语言列表用各自的语言写，英文界面里「简体中文」必须还是简体中文
    const dictHasZhName = await js(`(function(){ return '简体中文' in (window.I18N_EN || {}); })()`);
    ok('语言自称不参与翻译（英文里仍显示「简体中文」）', dictHasZhName === false, String(dictHasZhName));

    const pass = results.filter((r) => r.pass).length;
    console.log('');
    results.forEach((r) => console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.extra ? '\n      ' + r.extra : '')));
    console.log('');
    console.log(`${pass}/${results.length} 通过`);

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(pass === results.length ? 0 : 1);
});
