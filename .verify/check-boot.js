// 启动冒烟：真的把 main.js 当主进程跑一遍，看它在没有 promptStore 之后还起不起来。
//
// 为什么需要这个：其它脚本都是「自己造一个 BrowserWindow 去 loadFile(index.html)」，
// 只验证渲染层，主进程的 require 链、IPC 注册、端口冲突降级一条都没碰到。
// 删掉一段主进程代码之后，只有这个脚本能证明主进程没断。
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-boot.js
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });

// 用独立 userData，绝不碰用户正在用的那份 localStorage
const tmp = path.join(__dirname, '.udata-boot-' + Date.now());
fs.mkdirSync(tmp, { recursive: true });
app.setPath('userData', tmp);

const crashes = [];
process.on('uncaughtException', (e) => crashes.push(e && e.stack));
process.on('unhandledRejection', (e) => crashes.push('rejection: ' + (e && e.message)));

// 冒烟不打扰人：窗口创建后立刻藏起来
app.on('browser-window-created', (_e, w) => w.hide());

require(path.join(ROOT, 'main.js'));

setTimeout(async () => {
    try {
        const { BrowserWindow } = require('electron');
        const wins = BrowserWindow.getAllWindows();
        ok('主进程起来了（至少一个窗口）', wins.length >= 1, wins.length + ' 个');
        ok('主进程没有未捕获异常', crashes.length === 0, crashes.slice(0, 2).join(' | '));

        let w = wins[0];

        // 最小化后专注还生效的前提：后台定时器不被 Chromium 节流。
        // 用户实测反馈「最小化后就不生效」，根因就是这一项没关
        let throttling = null;
        try {
            throttling = w.webContents.getBackgroundThrottling();
        } catch (e) {
            throttling = 'api-missing';
        }
        ok('窗口关闭了后台节流（最小化后计时与采样照跑）', throttling === false, String(throttling));

        // 等页面加载完
        for (let i = 0; i < 25; i++) {
            const ready = w.webContents.isLoading() === false
                && (await w.webContents.executeJavaScript('document.readyState').catch(() => '')) === 'complete';
            if (ready) break;
            await new Promise((r) => setTimeout(r, 200));
        }

        const page = await w.webContents.executeJavaScript(`(function(){
            const sel = document.getElementById('plan-style-select');
            return {
                url: location.pathname.split('/').pop(),
                // 第 21 轮：设置从「四 · 自我管理」里搬出来，成了第 6 个入口。
                // 它不是模块，是应用配置，所以单独数一下
                // 2026-12-01：侧栏那个「退出应用」撤了——它常驻在最显眼的位置，
                // 而正常人的退出动作是点 ×。现在点 × 会问「后台运行还是退出」，
                // 不需要再摆一个按钮
                navs: document.querySelectorAll('.nav-btn:not(.nav-btn-gear)').length,
                hasGear: !!document.querySelector('.nav-btn-gear'),
                hasQuit: !!document.querySelector('.nav-btn-quit'),
                styleOpts: sel ? Array.from(sel.options).map(o => o.value) : null,
                hasPromptLib: typeof window.promptLib !== 'undefined',
                hasPromptList: !!document.getElementById('prompt-file-list'),
                hasFg: typeof window.foreground !== 'undefined',
                hasAi: typeof window.ai !== 'undefined',
            };
        })()`);

        ok('index.html 真的加载了', page.url === 'index.html', page.url);
        ok('五个模块页都在', page.navs === 5, page.navs + ' 个');
        ok('侧栏另有一个齿轮「设置」入口（不算模块）', page.hasGear === true);
        ok('侧栏不再有常驻的「退出应用」（改由点 × 时询问）', page.hasQuit === false);
        ok('风格下拉渲染出 5 档', Array.isArray(page.styleOpts) && page.styleOpts.length === 5,
            JSON.stringify(page.styleOpts));
        ok('promptLib 桥接口已消失', page.hasPromptLib === false);
        ok('prompt 文件列表容器已消失', page.hasPromptList === false);
        ok('前台采样桥接仍在（没误删）', page.hasFg === true);
        ok('AI 桥接仍在（没误删）', page.hasAi === true);

        // 宿主能力的桥必须真的通到主进程：不是「preload 里有这个键」就算过，
        // 要 invoke 一次拿到结构化返回
        const host = await w.webContents.executeJavaScript(`(async function(){
            if (!window.host) return { exists: false };
            const out = { exists: true, keys: Object.keys(window.host) };
            try { out.shortcut = await window.host.shortcutStatus(); } catch (e) { out.shortcutErr = String(e.message || e); }
            try { out.theme = await window.host.systemTheme(); } catch (e) { out.themeErr = String(e.message || e); }
            try { out.auto = await window.host.autostartStatus(); } catch (e) { out.autoErr = String(e.message || e); }
            try { out.awake = await window.host.setAwake(true); await window.host.setAwake(false); } catch (e) { out.awakeErr = String(e.message || e); }
            return out;
        })()`);

        ok('host 桥接存在', host.exists === true);
        ok('host 暴露七类能力（快捷键/常亮/自启/防截屏/主题/电源）',
            host.exists && ['shortcutStatus', 'onHotkeyFocus', 'onHotkeyBreak', 'setAwake',
                'autostartStatus', 'setAutostart', 'setContentProtection', 'systemTheme',
                'onSystemTheme', 'onBattery'].every((k) => host.keys.includes(k)),
            (host.keys || []).join(','));
        ok('快捷键状态从主进程读得回来',
            host.shortcut && typeof host.shortcut.focus === 'boolean', JSON.stringify(host.shortcut || host.shortcutErr));
        ok('系统主题读得回来',
            host.theme && typeof host.theme.dark === 'boolean', JSON.stringify(host.theme || host.themeErr));
        ok('自启状态读得回来（开发模式应回 dev）',
            host.auto && typeof host.auto.ok === 'boolean', JSON.stringify(host.auto || host.autoErr));
        ok('屏幕常亮开与关都不报错',
            host.awake && host.awake.ok === true, JSON.stringify(host.awake || host.awakeErr));

        // 端口 47823 可能被用户正在用的实例占着，这里只要求「不崩」，不要求 ok
        const webStatus = await w.webContents.executeJavaScript(
            `window.webReport && window.webReport.status ? window.webReport.status().then(s => s) : null`
        ).catch(() => null);
        ok('端口被占用时主进程仍能给出状态', webStatus === null || typeof webStatus.ok === 'boolean',
            JSON.stringify(webStatus));
    } catch (e) {
        ok('冒烟脚本自身没有崩', false, e && e.message);
    }

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    fs.writeFileSync(path.join(__dirname, 'check-boot.log'),
        results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
        + `\n\n${results.length - fail}/${results.length} 通过\n`);
    app.exit(fail === 0 ? 0 : 1);
}, 4000);
