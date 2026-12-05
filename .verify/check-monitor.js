// 专注判定模型 + 音频播放列表 的验收。
//
// 对应 2026-11-20 第一次实测反馈的四条：
//   1. 纸质工作被记「离开电脑」
//   2. 切办公界面 / 导音频被记分心
//   3. 本地音频只能单曲循环
//   4. 最小化后不生效
//
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-monitor.js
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

// 一个场景 = 一组「idle 秒数 + 前台程序 + 标题 + 配置」，跑一轮 tick，返回记录
function sceneCode(p) {
    return `(async function(){
        const P = ${JSON.stringify(p)};
        Store.data.distractions.length = 0;

        Store.settings.lightDistractSec = P.light;
        Store.settings.heavyDistractSec = P.heavy;

        Monitor.stop();
        // 把两个「事实来源」换成固定值：想让手不碰键鼠多久就多久，
        // 想让前面是哪个程序就是哪个程序。不换的话每个场景要真起一次 PowerShell
        Monitor._setDeps({
            idle: function(){ return P.idle; },
            sample: {
                app: P.app, title: P.title || '', at: Date.now(),
                cover: P.cover || 0,
                centerHit: Boolean(P.centerHit),
                screenShare: P.screenShare || 0,
            },
            // P.web = 扩展心跳说「此刻浏览器里是哪个站」。不传就是没装扩展
            web: P.web
                ? function(){ return Object.assign({ at: Date.now() }, P.web); }
                : function(){ return null; },
        });
        Monitor.setPaperMode(!!P.paper);
        Monitor.start('sess-test', { onEvent: function(){}, manual: true });

        if (P.suspend) Monitor.suspend(P.suspend);

        await Monitor._tick();                       // 第一轮：建立「连续段」
        await new Promise(function(r){ setTimeout(r, P.wait || 0); });
        await Monitor._tick();                       // 第二轮：够阈值就记

        const list = Store.data.distractions.map(function(d){
            return { kind: d.kind, counted: d.counted !== false, seconds: d.seconds, detail: d.detail };
        });
        Monitor.stop();
        return list;
    })()`;
}

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-monitor-' + Date.now());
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
    await new Promise((r) => setTimeout(r, 5300));
    const js = (code) => win.webContents.executeJavaScript(code);

    // 判定器的两个事实入口必须可注入，否则这套场景没法跑
    const hasDeps = await js(`typeof Monitor._setDeps === 'function'`);
    ok('判定器提供可注入的事实入口（_setDeps）', hasDeps === true);

    const run = async (p) => js(sceneCode(p));
    const only = (list) => (list.length === 1 ? list[0] : null);

    // -----------------------------------------------------------------
    // 一、判定表
    // -----------------------------------------------------------------
    log('---- 一、人在电脑前：按前台定性 ----');

    // 1. 自己在最前面
    let r = await run({ idle: 3, app: 'ai-focus', title: '珞珈', light: 5, heavy: 5, wait: 5300 });
    ok('前台是本应用 → 不记任何东西', r.length === 0, JSON.stringify(r));

    // 2. 切到 Word 写笔记
    r = await run({ idle: 3, app: 'winword', title: '第三章 电路分析.docx', light: 5, heavy: 5, wait: 5300 });
    const word = only(r);
    ok('切到 Word → 记一条 study', word && word.kind === 'study', JSON.stringify(word));
    ok('study 不计入分心次数', word && word.counted === false, String(word && word.counted));
    ok('study 文案是「在 Word 里」', word && /在 Word 里/.test(word.detail || ''), word && word.detail);

    // 3. 切到 PDF 阅读器（用户第 1、2 条的核心场景）
    r = await run({ idle: 3, app: 'sumatrapdf', title: '电磁场与电磁波.pdf', light: 5, heavy: 5, wait: 5300 });
    ok('切到 PDF 阅读器 → study，不算分心',
        r.length === 1 && r[0].kind === 'study' && r[0].counted === false, JSON.stringify(r));

    // 4. 切到 VS Code
    r = await run({ idle: 3, app: 'code', title: 'main.c - Visual Studio Code', light: 5, heavy: 5, wait: 5300 });
    ok('切到 VS Code → study，不算分心',
        r.length === 1 && r[0].kind === 'study' && r[0].counted === false, JSON.stringify(r));

    // 5. 切到 B 站
    r = await run({ idle: 3, app: 'chrome', title: '【合集】电路原理 - 哔哩哔哩', light: 5, heavy: 5, wait: 5300 });
    const bili = only(r);
    ok('切到 B 站 → 记一条 switch', bili && bili.kind === 'switch', JSON.stringify(bili));
    ok('switch 计入分心次数', bili && bili.counted === true, String(bili && bili.counted));
    ok('文案能读出「去了哪」', bili && /B站|chrome|Chrome/.test(bili.detail || ''), bili && bili.detail);

    // 6. 没到阈值不记
    r = await run({ idle: 3, app: 'chrome', title: '哔哩哔哩', light: 15, heavy: 60, wait: 200 });
    ok('停留不够 15 秒 → 不记', r.length === 0, JSON.stringify(r));

    // 7. 浏览器标题判不出用途：短时间不记
    r = await run({ idle: 3, app: 'msedge', title: '新标签页', light: 15, heavy: 5, wait: 300 });
    ok('浏览器用途不明、只停一会儿 → 不记', r.length === 0, JSON.stringify(r));

    // 8. 浏览器用途不明：够久才记，且按重度
    r = await run({ idle: 3, app: 'msedge', title: '新标签页', light: 5, heavy: 5, wait: 5300 });
    ok('浏览器用途不明、够久 → 记一条，但不算分心',
        r.length === 1 && r[0].kind === 'browser' && r[0].counted === false, JSON.stringify(r));
    ok('文案标明「用途不明」', r[0] && /用途不明/.test(r[0].detail || ''), r[0] && r[0].detail);

    // 9. 微信
    r = await run({ idle: 3, app: 'wechat', title: '微信', light: 5, heavy: 5, wait: 5300 });
    ok('切到微信 → switch 计数', r.length === 1 && r[0].counted === true, JSON.stringify(r));

    log('---- 二、人离开电脑 ----');

    // 10. 真的走了：长时间无操作，前台是桌面
    r = await run({ idle: 300, app: 'explorer', title: '', light: 15, heavy: 60, wait: 200 });
    const away = only(r);
    ok('无操作 5 分钟 → 记一条 idle', away && away.kind === 'idle', JSON.stringify(away));
    // 2026-11-21 用户拍板：纸面模式关着时，离开电脑算分心。
    // 之前是中性记录，报告里"离开 20 分钟"不入账，等于自欺
    ok('idle 计入分心次数（非纸面模式下）',
        away && away.counted === true, String(away && away.counted));
    ok('idle 文案是中性的「离开电脑前」', away && /离开电脑前/.test(away.detail || ''), away && away.detail);
    ok('时长写进 detail（5 分钟）', away && /5 分钟/.test(away.detail || ''), away && away.detail);

    // 10b. 离开 3 分钟：接水、上厕所、拿快递都在这之内，不该记。
    // 阈值是 max(300, heavy*5)，heavy 默认 60 → 300 秒
    r = await run({ idle: 200, app: 'ai-focus', title: '', light: 15, heavy: 60, wait: 200 });
    ok('离开 3 分钟 → 不记（5 分钟起算）', r.length === 0, JSON.stringify(r));

    // 10c. 用户把标准调宽到 120 秒重度，离开阈值跟着涨到 600 秒
    r = await run({ idle: 400, app: 'ai-focus', title: '', light: 15, heavy: 120, wait: 200 });
    ok('重度阈值调到 120 秒后，离开 6 分钟仍不记（阈值跟着放大到 10 分钟）',
        r.length === 0, JSON.stringify(r));

    // 10d. 离开 12 分钟：一次离开只记一条，不是按分钟累加
    r = await run({ idle: 720, app: 'ai-focus', title: '', light: 15, heavy: 60, wait: 200 });
    ok('离开 12 分钟 → 仍只有 1 条（次数记的是被打断几回）',
        r.length === 1 && r[0].kind === 'idle', JSON.stringify(r));
    ok('12 分钟如实写进 detail', r[0] && /12 分钟/.test(r[0].detail || ''), r[0] && r[0].detail);

    // 11. 不动但前面在放视频 → 是「在看」，不是「离开」
    r = await run({ idle: 300, app: 'chrome', title: '哔哩哔哩 视频', light: 5, heavy: 5, wait: 5300 });
    const watching = only(r);
    ok('看视频不动 → 记 switch，不是「离开电脑」',
        watching && watching.kind === 'switch', JSON.stringify(watching));
    ok('看视频不算「离开电脑前」',
        watching && !/离开电脑/.test(watching.detail || ''), watching && watching.detail);

    // 12. 前台采样为空（PowerShell 挂了）：只认「人走了」，不硬猜分心
    r = await run({ idle: 300, app: '', title: '', light: 15, heavy: 60, wait: 200 });
    ok('采不到前台 + 长时间无操作 → 记 idle',
        r.length === 1 && r[0].kind === 'idle', JSON.stringify(r));

    // 13. 采不到前台 + 人在电脑前：宁可什么都不记
    r = await run({ idle: 3, app: '', title: '', light: 5, heavy: 5, wait: 5300 });
    ok('采不到前台 + 有操作 → 不记（宁可漏报，不可错记）', r.length === 0, JSON.stringify(r));

    log('---- 三、纸面模式 ----');

    // 14. 纸面模式 + 切到 Word
    //
    // 2026-12-05 改：纸面模式从「不记」变成「记但不计」。
    // 原来整场专注一条记录都不写，用户看到的是「扩展有时长、应用什么都没记」，
    // 第一反应是坏了。纸面模式的本意是别把翻资料算成走神，不是别记录
    r = await run({ idle: 3, app: 'winword', title: '笔记.docx', light: 5, heavy: 5, wait: 5300, paper: true });
    ok('纸面模式下切 Word → 记一条，但不计分心',
        r.length === 1 && r[0].counted === false && r[0].kind === 'study',
        JSON.stringify(r));

    // 14b. 纸面模式 + 浏览器中性页（认不出用途的站点）
    //
    // 用户实测：纸面模式开着时看 B 站视频，标题里没有「哔哩哔哩」（B 站的
    // 视频页标题常常只有视频名），心跳又刚好过期 → 只能算「用途不明的浏览器」
    // → 整条被丢掉。界面上一片空白，扩展那边有时长
    r = await run({
        idle: 3, app: 'msedge', title: '某视频 - Microsoft Edge',
        light: 5, heavy: 5, wait: 5300, paper: true,
    });
    ok('纸面模式下浏览器中性页 → 记一条，不计分心',
        r.length === 1 && r[0].counted === false && r[0].kind === 'browser',
        JSON.stringify(r));

    // 15. 纸面模式 + 离开 5 分钟
    r = await run({ idle: 300, app: 'ai-focus', title: '', light: 15, heavy: 60, wait: 200, paper: true });
    ok('纸面模式下离开电脑 → 不记', r.length === 0, JSON.stringify(r));

    // 16. 纸面模式 + 刷 B 站，仍然要记
    r = await run({ idle: 3, app: 'chrome', title: '哔哩哔哩', light: 5, heavy: 5, wait: 5300, paper: true });
    ok('纸面模式下刷 B 站 → 照记（开关不是免死金牌）',
        r.length === 1 && r[0].counted === true, JSON.stringify(r));

    log('---- 三之二、认不出用途的软件 ----');

    // 16b. 规则表里没有的软件（新装的、小众的、游戏启动器）
    //
    // 用户报「只有常见应用有记录，其他很多应用都不计入」。原来 category
    // 是 other 时和 unknown 一起被丢掉——用途不明不等于没发生
    r = await run({ idle: 3, app: 'somegame', title: '某游戏', light: 5, heavy: 5, wait: 5300 });
    ok('认不出用途的软件 → 记一条，不计分心',
        r.length === 1 && r[0].counted === false && r[0].kind === 'app',
        JSON.stringify(r));
    ok('记录里写得出应用名，不写窗口标题',
        r.length === 1 && /somegame/i.test(r[0].detail) && !/某游戏/.test(r[0].detail),
        r[0] ? r[0].detail : '—');

    // 16c. Windows 自己的界面组件不该进记录
    r = await run({ idle: 3, app: 'SearchHost', title: '搜索', light: 5, heavy: 5, wait: 5300 });
    ok('开始菜单 / 搜索这类系统组件 → 不记', r.length === 0, JSON.stringify(r));

    // 16d. 纸面模式开着时，点一下自己的窗口也不能记
    //
    // 2026-12-05 实测：纸面模式分支排在 selfFront 前面，绕过了「前台是自己」
    // 这道判断，记录里出现「在 珞珈专注 里（25 秒）」
    r = await run({
        idle: 3, app: 'AI-Focus', title: '珞珈·专注',
        light: 5, heavy: 5, wait: 5300, paper: true,
    });
    ok('纸面模式 + 前台是本应用 → 不记（别把自己记下来）', r.length === 0, JSON.stringify(r));

    log('---- 四、系统弹窗 / 最小化 ----');

    // 17. 打开文件选择框：前台变成系统对话框，且在 suspend 窗口内
    r = await run({ idle: 3, app: 'explorer', title: '打开', light: 5, heavy: 5, wait: 5300, suspend: 60000 });
    ok('文件选择框打开期间 → 不记', r.length === 0, JSON.stringify(r));

    // 18. 文件框进程被判成 other，即使没 suspend 也不计入分心
    //
    // 2026-12-05：other 从「不记」改成「记但不计」。用户报「很多应用都不计入」——
    // 用途不明不等于没发生，记录该有，只是不该扣分
    r = await run({ idle: 3, app: 'explorer', title: '打开', light: 5, heavy: 5, wait: 5300 });
    ok('资源管理器/对话框 → 记一条，不计分心',
        r.length === 1 && r[0].counted === false, JSON.stringify(r));

    // 19. 最小化后前台是另一个普通程序
    r = await run({ idle: 3, app: 'snippingtool', title: '截图工具', light: 5, heavy: 5, wait: 5300 });
    ok('最小化后前台是普通工具 → 记一条，不计分心',
        r.length === 1 && r[0].counted === false, JSON.stringify(r));

    log('---- 五、段合并与时长刷新 ----');

    // 20. 同一段内不重复入库，时长递增
    const grow = await js(`(async function(){
        Store.data.distractions.length = 0;
        Store.settings.lightDistractSec = 5;
        Store.settings.heavyDistractSec = 5;
        Monitor.stop();
        Monitor._setDeps({
            idle: function(){ return 1; },
            sample: { app: 'chrome', title: '哔哩哔哩', at: Date.now() },
        });
        Monitor.setPaperMode(false);
        Monitor.start('sess-grow', { onEvent: function(){}, manual: true });

        await Monitor._tick();
        await new Promise(function(r){ setTimeout(r, 5300); });
        await Monitor._tick();
        const first = Store.data.distractions.length;

        await new Promise(function(r){ setTimeout(r, 1600); });
        await Monitor._tick();
        const list = Store.data.distractions.map(function(d){ return { n: Store.data.distractions.length, s: d.seconds }; });
        Monitor.stop();
        return { first: first, total: Store.data.distractions.length, last: list[list.length-1] || null };
    })()`);
    ok('同一段只入库一次', grow.first === 1 && grow.total === 1, JSON.stringify(grow));
    ok('时长随停留时间增长（不是永远 15 秒）', grow.last && grow.last.s >= 2, JSON.stringify(grow.last));

    // 21b. 浏览器被本应用窗口盖住（2026-12-04 用户报障）
    //
    // 「B 站没最小化，专注应用置顶挡住浏览器，仍然判定正在看 B 站」。
    // 根因：GetForegroundWindow 只回答「谁有焦点」。把窗口拉到前面但没点它，
    // 焦点还在浏览器，于是照样记 B 站——而他眼前根本没有 B 站。
    const covered = await run({
        app: 'chrome', title: '哔哩哔哩 - Google Chrome', cover: 0.95,
        light: 5, heavy: 5, wait: 6000,
    });
    ok('浏览器被本应用窗口盖住 → 不算在看 B 站', covered.length === 0, JSON.stringify(covered));

    const halfCovered = await run({
        app: 'chrome', title: '哔哩哔哩 - Google Chrome', cover: 0.5,
        light: 5, heavy: 5, wait: 6000,
    });
    ok('只盖住一半 → 仍然算在看（人确实看得见那半屏）',
        halfCovered.length === 1, JSON.stringify(halfCovered));

    const justCovered = await run({
        app: 'chrome', title: '哔哩哔哩 - Google Chrome', cover: 0.85,
        light: 5, heavy: 5, wait: 6000,
    });
    ok('刚好到 0.85 就算盖住（阈值边界不抖）', justCovered.length === 0, JSON.stringify(justCovered));

    // 应用窗口比浏览器小时，面积比上不去，但视频主体被盖住了。
    // 1920 屏 + 1280 窗口就是这种：cover 只有 0.55
    const centerOnly = await run({
        app: 'chrome', title: '哔哩哔哩 - Google Chrome', cover: 0.55,
        centerHit: true, screenShare: 0.55,
        light: 5, heavy: 5, wait: 6000,
    });
    ok('面积只盖一半、但视频中心被挡住且应用占半屏 → 也算盖住',
        centerOnly.length === 0, JSON.stringify(centerOnly));

    // 小悬浮窗：中心点被盖住，但只占 20% 屏，人明明看得见视频
    const floating = await run({
        app: 'chrome', title: '哔哩哔哩 - Google Chrome', cover: 0.2,
        centerHit: true, screenShare: 0.2,
        light: 5, heavy: 5, wait: 6000,
    });
    ok('小窗飘在视频中心 → 仍然算在看（别把整场分心抹掉）',
        floating.length === 1, JSON.stringify(floating));

    // 21c. 标题认出站名 → 就该定分类（2026-12-04 用户报「有时看 B 站不记录」）
    //
    // 原来只在心跳活着时才按站点定分类；心跳一丢就退回标题，而标题那一路
    // 只写 site、不改 category。于是「认出是 B 站」和「算不算娱乐」是两件事，
    // 长尾标题落在 browser（中性、不计数），用户看到的就是「不记录」
    const kimi = await run({
        app: 'chrome', title: 'Kimi - 你的智能助手 - Google Chrome',
        light: 5, heavy: 5, wait: 6000,
    });
    ok('标题认出站名就定分类（Kimi → 学习，不再落成中性浏览器）',
        kimi.length === 1 && kimi[0].kind === 'study', JSON.stringify(kimi));

    // 21d. 学习 / 浏览器类的时长也要跟着涨
    // 原来 touchDistraction 只在 counted 时调，这两类永远停在第一次记下的秒数
    const studyGrow = await js(`(async function(){
        Store.data.distractions.length = 0;
        Store.settings.lightDistractSec = 5;
        Store.settings.heavyDistractSec = 5;
        Monitor.stop();
        Monitor._setDeps({
            idle: function(){ return 1; },
            sample: { app: 'chrome', title: 'Kimi - 你的智能助手 - Google Chrome', at: Date.now() },
            web: function(){ return null; },
        });
        Monitor.setPaperMode(false);
        Monitor.start('sess-sg', { onEvent: function(){}, manual: true });

        await Monitor._tick();
        await new Promise(function(r){ setTimeout(r, 6000); });
        await Monitor._tick();
        const first = Store.data.distractions[0] ? Store.data.distractions[0].seconds : -1;

        await new Promise(function(r){ setTimeout(r, 6000); });
        await Monitor._tick();
        const after = Store.data.distractions[0] ? Store.data.distractions[0].seconds : -1;

        Monitor.stop();
        return { first: first, after: after, n: Store.data.distractions.length };
    })()`);
    ok('学习类记录的时长会跟着涨（原来停在第一次记下的秒数）',
        studyGrow.n === 1 && studyGrow.after > studyGrow.first, JSON.stringify(studyGrow));

    // 21e. 切走 90 秒内回来 → 接着上一段算，不新起一条
    //
    // 用户看 B 站时点一下应用窗口看时间、回个消息，回来接着看——这不是
    // 两次分心。原来每次切走都 closeSeg，回来新起一条，一次连续观看
    // 就变成「15 秒 + 20 秒」两条，时长和次数都不对
    const resume = await js(`(async function(){
        Store.data.distractions.length = 0;
        Store.settings.lightDistractSec = 5;
        Store.settings.heavyDistractSec = 5;
        Monitor.stop();

        const bili = { app: 'chrome', title: '哔哩哔哩 - Google Chrome', at: Date.now() };
        Monitor._setDeps({ idle: function(){ return 1; }, sample: bili, web: function(){ return null; } });
        Monitor.setPaperMode(false);
        Monitor.start('sess-resume', { onEvent: function(){}, manual: true });

        await Monitor._tick();
        await new Promise(function(r){ setTimeout(r, 6000); });
        await Monitor._tick();
        const first = Store.data.distractions[0] ? Store.data.distractions[0].seconds : -1;

        // 切到应用自己 → closeSeg
        Monitor._setDeps({
            idle: function(){ return 1; },
            sample: { app: 'ai-focus', title: '珞珈', at: Date.now() },
            web: function(){ return null; },
        });
        await Monitor._tick();
        const afterSelf = Store.data.distractions.length;

        // 五秒后回来
        await new Promise(function(r){ setTimeout(r, 5000); });
        Monitor._setDeps({ idle: function(){ return 1; }, sample: bili, web: function(){ return null; } });
        await Monitor._tick();
        await new Promise(function(r){ setTimeout(r, 6000); });
        await Monitor._tick();

        const n = Store.data.distractions.length;
        const sec = Store.data.distractions[0] ? Store.data.distractions[0].seconds : -1;
        Monitor.stop();
        return { first: first, afterSelf: afterSelf, n: n, sec: sec };
    })()`);
    ok('切走一下再回来，不新起一条', resume.n === 1, JSON.stringify(resume));
    ok('时长接着累加，不是从零重来', resume.sec > resume.first, JSON.stringify(resume));

    // 21. 换程序重新计时
    const two = await js(`(async function(){
        Store.data.distractions.length = 0;
        Store.settings.lightDistractSec = 5;
        Store.settings.heavyDistractSec = 5;
        Monitor.stop();
        Monitor.setPaperMode(false);
        Monitor._setDeps({
            idle: function(){ return 1; },
            sample: { app: 'chrome', title: '哔哩哔哩', at: Date.now() },
        });
        Monitor.start('sess-two', { onEvent: function(){}, manual: true });

        await Monitor._tick();
        await new Promise(function(r){ setTimeout(r, 5300); });
        await Monitor._tick();

        Monitor._setDeps({
            idle: function(){ return 1; },
            sample: { app: 'douyin', title: '抖音', at: Date.now() },
        });
        await Monitor._tick();
        await new Promise(function(r){ setTimeout(r, 5300); });
        await Monitor._tick();

        const n = Store.data.distractions.length;
        const kinds = Store.data.distractions.map(function(d){ return d.app; });
        Monitor.stop();
        return { n: n, apps: kinds };
    })()`);
    ok('换一个应用 → 另起一条', two.n === 2, JSON.stringify(two));
    ok('两条记录的应用不同', two.apps[0] !== two.apps[1], JSON.stringify(two.apps));

    // -----------------------------------------------------------------
    // 六、分类器本身（纯函数）
    // -----------------------------------------------------------------
    log('---- 六、classify 纯函数 ----');
    const cls = await js(`(function(){
        const cfg = { lightDistractSec: 15, heavyDistractSec: 60 };
        return [
            Monitor.classify({ idleSec: 3, category: 'study', selfFront: false, paperMode: false, cfg }),
            Monitor.classify({ idleSec: 3, category: 'fun', selfFront: false, paperMode: false, cfg }),
            Monitor.classify({ idleSec: 300, category: 'other', selfFront: false, paperMode: false, cfg }),
            Monitor.classify({ idleSec: 300, category: 'fun', selfFront: false, paperMode: false, cfg }),
            Monitor.classify({ idleSec: 3, category: 'study', selfFront: false, paperMode: true, cfg }),
            Monitor.classify({ idleSec: null, category: 'fun', selfFront: false, paperMode: false, cfg }),
            Monitor.classify({ idleSec: 300, category: 'study', selfFront: false, paperMode: true, cfg }),
        ];
    })()`);
    ok('classify: 学习类 → study', cls[0] === 'study', cls[0]);
    ok('classify: 娱乐 → fun', cls[1] === 'fun', cls[1]);
    ok('classify: 无操作 + 其他 → away', cls[2] === 'away', cls[2]);
    ok('classify: 无操作 + 娱乐 → fun（在看视频）', cls[3] === 'fun', cls[3]);
    ok('classify: 纸面模式 + 学习类 → quiet（照记，不计数）', cls[4] === 'quiet', cls[4]);
    ok('classify: idle 读不到也不影响分类', cls[5] === 'fun', cls[5]);
    // 纸面模式 + 人走了 → 不记（那一场本来就不管你离没离开）
    ok('classify: 纸面模式 + 离开电脑 → none', cls[6] === 'none', cls[6]);

    // AI 判出来的「娱乐」只当标签，记录仍是 app（不计分心）
    const descAi = await js(`(function(){
        return [
            Monitor.describe('app', { app: 'qqmusic', label: 'QQ音乐', category: 'other', aiFun: true }),
            Monitor.describe('app', { app: 'somegame', label: 'somegame', category: 'other' }),
        ];
    })()`);
    ok('AI 判娱乐 → 记录里写出来', /AI 判为娱乐/.test(descAi[0]), descAi[0]);
    ok('AI 没判出来 → 用途不明', /用途不明/.test(descAi[1]), descAi[1]);

    // -----------------------------------------------------------------
    // 七、音频：多选 + 播放方式
    // -----------------------------------------------------------------
    log('---- 七、音频播放列表 ----');

    const audioUi = await js(`(function(){
        const input = document.getElementById('audio-upload');
        const mode = document.getElementById('sound-play-mode');
        const row = document.getElementById('play-mode-row');
        return {
            hasInput: !!input,
            multiple: !!(input && input.multiple),
            modes: mode ? Array.from(mode.options).map(function(o){ return o.value; }) : [],
            hasRow: !!row,
            api: !!(window.Sound && Sound.attachFiles && Sound.setPlayMode && Sound.next && Sound.prev),
        };
    })()`);
    ok('文件框支持多选', audioUi.multiple === true, String(audioUi.multiple));
    ok('播放方式有四种', audioUi.modes.join(',') === 'list,single,once,shuffle', audioUi.modes.join(','));
    ok('播放方式那一行存在', audioUi.hasRow === true);
    ok('Sound 暴露 attachFiles / setPlayMode / next / prev', audioUi.api === true);

    const audioPlay = await js(`(function(){
        const mk = function(name, type){ return new File([new Uint8Array(2048)], name, { type: type }); };
        const r1 = Sound.attachFiles([mk('a.mp3','audio/mpeg'), mk('b.mp3','audio/mpeg'), mk('c.wav','audio/wav')]);
        const count = Sound.count;
        const firstName = (Sound.playlist[0] || {}).name || '';

        Sound.setPlayMode('single');
        const loopOn = !!(Sound.localAudio && Sound.localAudio.loop);
        Sound.setPlayMode('list');
        const loopOff = !(Sound.localAudio && Sound.localAudio.loop);

        // 混入一个非音频文件
        const r2 = Sound.attachFiles([mk('note.txt','text/plain'), mk('d.mp3','audio/mpeg')]);
        // 全不是音频
        const r3 = Sound.attachFiles([mk('x.txt','text/plain')]);

        return { added: r1.added, count: count, firstName: firstName,
                 loopOn: loopOn, loopOff: loopOff,
                 mixedAdded: r2.added, mixedRejected: r2.rejected,
                 badAdded: r3.added, badRejected: r3.rejected,
                 afterBad: Sound.count };
    })()`);
    ok('一次导入三首 → 列表里有三首', audioPlay.added === 3 && audioPlay.count === 3, JSON.stringify(audioPlay));
    ok('第一首名字正确', audioPlay.firstName === 'a.mp3', audioPlay.firstName);
    ok('单曲循环 → audio.loop = true', audioPlay.loopOn === true);
    ok('切回列表循环 → audio.loop = false', audioPlay.loopOff === true);
    ok('混选时只收音频（1 收 1 拒）', audioPlay.mixedAdded === 1 && audioPlay.mixedRejected === 1, JSON.stringify(audioPlay));
    ok('全不是音频 → 一首都不收', audioPlay.badAdded === 0 && audioPlay.badRejected === 1, JSON.stringify(audioPlay));

    // 「换一批文件」要替换列表，不是追加
    ok('重新导入是替换而不是追加', audioPlay.afterBad === 1, 'afterBad=' + audioPlay.afterBad);

    // 播放模式持久化
    const persist = await js(`(function(){
        onSoundPlayModeChange({ value: 'shuffle' });
        Store.save();
        const saved = Store.load && JSON.parse(localStorage.getItem('luojiaStoreV2') || '{}');
        return { setting: Store.settings.soundPlayMode,
                 stored: (saved.settings || {}).soundPlayMode,
                 mode: window.Sound ? Sound.playMode : null };
    })()`);
    ok('播放方式写进设置', persist.setting === 'shuffle' && persist.stored === 'shuffle', JSON.stringify(persist));
    ok('播放方式同步到引擎', persist.mode === 'shuffle', String(persist.mode));

    // -----------------------------------------------------------------
    // 八、纸面模式 UI
    // -----------------------------------------------------------------
    log('---- 八、纸面模式 UI ----');
    const paper = await js(`(function(){
        const el = document.getElementById('paper-mode');
        const row = document.getElementById('paper-mode-row');
        if (!el) return { has: false };
        el.checked = true;
        onPaperModeChange(el);
        const on = { flag: Monitor.paperMode, setting: Store.settings.paperMode };
        el.checked = false;
        onPaperModeChange(el);
        const off = { flag: Monitor.paperMode, setting: Store.settings.paperMode };
        return { has: true, hasRow: !!row, on: on, off: off };
    })()`);
    ok('专注面板有纸面模式开关', paper.has === true && paper.hasRow === true);
    ok('勾上 → 判定器进入纸面模式', paper.on && paper.on.flag === true, JSON.stringify(paper.on));
    ok('取消 → 退回正常判定', paper.off && paper.off.flag === false, JSON.stringify(paper.off));

    // 2026-11-21 补：开关必须有可见状态。
    // 勾了忘关 = 下一场静默地什么都不记，报告里只显示"今天很专注"，
    // 这种错比误报更难发现，所以要有徽标 + 阈值写清楚
    const paperUi = await js(`(function(){
        const el = document.getElementById('paper-mode');
        el.checked = true;
        onPaperModeChange(el);

        // 徽标只在专注中才出现，这里手动置位模拟专注
        const chip = document.getElementById('paper-chip');
        isFocusing = true;
        syncPaperModeUI();
        const chipOn = chip && chip.style.display !== 'none';

        const hintOn = document.getElementById('paper-hint').innerText;
        el.checked = false;
        isFocusing = false;
        onPaperModeChange(el);
        syncPaperModeUI();
        const chipOff = chip && chip.style.display !== 'none';
        const hintOff = document.getElementById('paper-hint').innerText;

        return { chipOn, chipOff, hintOn, hintOff,
                 threshold: Monitor.awayThreshold(Store.settings) };
    })()`);
    ok('开着纸面模式时，专注面板上有徽标', paperUi.chipOn === true, JSON.stringify(paperUi.chipOn));
    ok('关掉后徽标消失', paperUi.chipOff === false);
    ok('开着时文案说明"这一场"（不是永久设置）', /这一场/.test(paperUi.hintOn || ''), paperUi.hintOn);
    ok('关着时文案写明离开阈值', /离开电脑超过 \d+ 分钟/.test(paperUi.hintOff || ''), paperUi.hintOff);
    ok('离开阈值默认 5 分钟', paperUi.threshold === 300, String(paperUi.threshold));

    // -----------------------------------------------------------------
    // 八点五、装了网页哨兵之后：浏览器里写得出具体站点
    //
    // 用户 2026-11-25 报的两条：
    //   「装扩展后知道浏览的网页类型，但分心记录写打开 edge，能否更精确」
    //   「纸质模式似乎不会弹出窗口」
    // 根因是同一个：判定只看进程名，浏览器永远只能落到 browser（中性、不计），
    // 纸质模式又把非娱乐/社交全放过，于是刷 B 站也不提醒。
    // -----------------------------------------------------------------
    log('---- 八点五、浏览器 + 网页心跳 ----');

    // 20. 扩展说是娱乐站 → switch，且文案写出域名
    r = await run({
        idle: 3, app: 'msedge', title: '哔哩哔哩 (゜-゜)つロ 干杯~-bilibili',
        light: 5, heavy: 5, wait: 5300,
        web: { host: 'bilibili.com', title: '哔哩哔哩', category: 'play' },
    });
    const webPlay = only(r);
    ok('扩展说是娱乐站 → 记 switch 并计入分心',
        webPlay && webPlay.kind === 'switch' && webPlay.counted === true, JSON.stringify(webPlay));
    ok('文案写出具体站点，不再只是「打开 Edge」',
        webPlay && /B站/.test(webPlay.detail || ''), webPlay && webPlay.detail);

    // 21. 扩展说是学习站 → study，不打扰
    r = await run({
        idle: 3, app: 'msedge', title: 'GitHub - 一个仓库',
        light: 5, heavy: 5, wait: 5300,
        web: { host: 'github.com', title: 'GitHub', category: 'work' },
    });
    const webWork = only(r);
    ok('扩展说是学习站 → study，不计分心',
        webWork && webWork.kind === 'study' && webWork.counted === false, JSON.stringify(webWork));
    ok('学习站也写出站点名', webWork && /GitHub/.test(webWork.detail || ''), webWork && webWork.detail);

    // 22. 扩展也判不出来 → 仍是中性 browser
    r = await run({
        idle: 3, app: 'msedge', title: '某个没见过的站',
        light: 5, heavy: 5, wait: 5300,
        web: { host: 'example.com', title: '某个没见过的站', category: 'neutral' },
    });
    ok('扩展也判不出 → 仍是 browser，不计分心',
        r.length === 1 && r[0].kind === 'browser' && r[0].counted === false, JSON.stringify(r));

    // 23. 前台不是浏览器时，心跳不该被误用
    r = await run({
        idle: 3, app: 'winword', title: '第三章 电路分析.docx',
        light: 5, heavy: 5, wait: 5300,
        web: { host: 'bilibili.com', title: '哔哩哔哩', category: 'play' },
    });
    ok('前台是 Word 时，不被浏览器心跳带偏（仍是 study）',
        r.length === 1 && r[0].kind === 'study', JSON.stringify(r));

    // 24. 纸质模式 + 娱乐站 → 必须提醒（用户报的「纸质模式不弹窗」）
    r = await run({
        idle: 3, app: 'msedge', title: '抖音 - 记录美好生活',
        paper: true, light: 5, heavy: 5, wait: 5300,
        web: { host: 'douyin.com', title: '抖音', category: 'play' },
    });
    const paperPlay = only(r);
    ok('纸质模式下刷抖音 → 仍然记一条并提醒',
        paperPlay && paperPlay.counted === true && /抖音/.test(paperPlay.detail || ''),
        JSON.stringify(paperPlay));

    // 25. 纸质模式 + 学习站 → 不计分心，但要留记录
    r = await run({
        idle: 3, app: 'msedge', title: '讲义.pdf',
        paper: true, light: 5, heavy: 5, wait: 5300,
        web: { host: 'cnki.net', title: '知网', category: 'work' },
    });
    ok('纸质模式看知网 → 记一条，不计分心',
        r.length === 1 && r[0].counted === false, JSON.stringify(r));

    // -----------------------------------------------------------------
    // 八点六、没装扩展时，窗口标题里的站名也得写出来
    //
    // 用户 2026-12-03 报的：「我认为还是应该写网站而不是单写一个浏览器吧。
    // 就算能自己补充原因，这也不太负责」。
    // 原来 fun/social 分支只写「切到 Chrome」——标题里明明有站名却不读，
    // 等于把「刚才在干嘛」这个判断推回给用户。
    // -----------------------------------------------------------------
    log('---- 八点六、没装扩展：认窗口标题里的站名 ----');

    // 26. 标题里带站名 → 写站名，不写浏览器
    r = await run({
        idle: 3, app: 'chrome', title: '哔哩哔哩 (゜-゜)つロ 干杯~-bilibili - Google Chrome',
        light: 5, heavy: 5, wait: 5300,
    });
    const titleBili = only(r);
    ok('标题含哔哩哔哩 → 记录写「B站」',
        titleBili && /在 Chrome 看 B站/.test(titleBili.detail || ''), titleBili && titleBili.detail);

    // 27. 认得出站名的学习站 → study，detail 也写站名
    r = await run({
        idle: 3, app: 'msedge', title: 'GitHub - 某个仓库 - Microsoft Edge',
        light: 5, heavy: 5, wait: 5300,
    });
    const titleGh = only(r);
    ok('标题含 GitHub → study 且写站名',
        titleGh && titleGh.kind === 'study' && /GitHub/.test(titleGh.detail || ''),
        titleGh && titleGh.detail);

    // 28. 认不出站、也判不出用途，但页面标题有内容 → 写页面标题，且清掉浏览器后缀
    r = await run({
        idle: 3, app: 'chrome', title: '第三章 拉普拉斯变换（第 4 页） - Google Chrome',
        light: 5, heavy: 5, wait: 5300,
    });
    const titlePage = only(r);
    ok('认不出站时写页面标题',
        titlePage && /拉普拉斯变换/.test(titlePage.detail || ''), titlePage && titlePage.detail);
    ok('页面标题里不拖一串「- Google Chrome」',
        titlePage && !/Google Chrome/i.test(titlePage.detail || ''), titlePage && titlePage.detail);

    // 29. 标题是浏览器自己的占位（新标签页）→ 没有站也没有页，如实说用途不明
    r = await run({
        idle: 3, app: 'chrome', title: '新标签页 - Google Chrome',
        light: 5, heavy: 5, wait: 5300,
    });
    ok('新标签页 → 中性 browser，不编一个站名',
        r.length === 1 && r[0].kind === 'browser' && /用途不明/.test(r[0].detail || ''),
        JSON.stringify(r));


    // -----------------------------------------------------------------
    // 八点七、心跳可能是上一个标签页的
    //
    // 用户 2026-12-04：「用浏览器查阅单词他也会提醒我」。
    // 扩展只在切标签时报一次，MV3 的 service worker 睡下去之后，切走那一下
    // 不一定报得出来，presence 里还留着上一个站（B站）。桌面端拿它判，
    // 就变成「我在查词典，它说我刚从 B站走神」。
    // -----------------------------------------------------------------
    log('---- 八点七、心跳和当前页面对不上就不算数 ----');

    // 31. 心跳说 B站，窗口标题是词典 → 按标题判（中性 browser）
    r = await run({
        idle: 3, app: 'chrome', title: 'abandon - 必应词典 - Google Chrome',
        light: 5, heavy: 5, wait: 5300,
        web: { host: 'bilibili.com', title: '哔哩哔哩 - 一个视频', category: 'play' },
    });
    ok('心跳是上一个站的（标题对不上）→ 不按它判',
        r.length === 1 && r[0].kind === 'browser' && r[0].counted === false, JSON.stringify(r));

    // 32. 心跳和窗口标题一致 → 照用
    r = await run({
        idle: 3, app: 'chrome', title: '哔哩哔哩 - 一个视频 - Google Chrome',
        light: 5, heavy: 5, wait: 5300,
        web: { host: 'bilibili.com', title: '哔哩哔哩 - 一个视频', category: 'play' },
    });
    ok('心跳和当前页面对得上 → 照用',
        r.length === 1 && r[0].kind === 'switch' && r[0].counted === true, JSON.stringify(r));

    // 33. 暂停期间一条都不记
    const pauseTest = await js(`(async function(){
        window.confirm = () => true;
        Store.settings.stayupDay = Store.todayKey();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.data.distractions.length = 0;
        Store.data.sessions.length = 0;
        Store.settings.lightDistractSec = 1;
        Store.settings.heavyDistractSec = 1;
        Monitor.stop();
        Monitor._setDeps({
            idle: function(){ return 1; },
            sample: { app: 'chrome', title: '哔哩哔哩 - Google Chrome', at: Date.now() },
            web: function(){ return null; },
        });
        reallyStart(25, '暂停测试', null);

        await Monitor._tick();                            // 建段
        // 阈值有 5 秒下限（policy 里的 Math.max(5, ...)），等不够就记不上
        await new Promise(function(r){ setTimeout(r, 5600); });
        await Monitor._tick();                            // 够阈值，记一条
        const alive = Store.data.distractions.length;

        pausePomodoro();
        const st = { paused: focusState.paused, running: Monitor.isRunning };
        await Monitor._tick(); await Monitor._tick();
        const after = Store.data.distractions.length;

        Monitor.stop();
        isFocusing = false;
        focusState.paused = false;
        return { alive, after, st };
    })()`);
    ok('监控是活的（暂停前确实记了一条）', pauseTest.alive === 1, JSON.stringify(pauseTest));
    ok('暂停后 Monitor 停了', pauseTest.st && pauseTest.st.running === false, JSON.stringify(pauseTest.st));
    ok('暂停期间再怎么 tick 都不记分心',
        pauseTest.after === pauseTest.alive, JSON.stringify(pauseTest));

    // 30. 「最常去哪儿」按站名聚合，不能一半是 B站、一半是 bilibili.com
    const places = await js(`(function(){
        Store.data.distractions.length = 0;
        const add = (site) => Store.addDistraction({ kind: 'switch', detail: 'x', seconds: 30, app: 'chrome', site });
        add('B站'); add('B站'); add('知乎'); add('');
        return Store.topPlaces(7, 5).map(function(p){ return { key: p.key, count: p.count }; });
    })()`);
    ok('最常去哪儿按站名聚合',
        places.length >= 2 && places[0].key === 'B站' && places[0].count === 2,
        JSON.stringify(places));
    ok('真读不到站的记录才落到浏览器名',
        places.some((p) => p.key === 'chrome'), JSON.stringify(places));

    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    ok('窗口关掉了后台节流（最小化后定时器照跑）',
        /backgroundThrottling:\s*false/.test(mainSrc));

    const monSrc = fs.readFileSync(path.join(ROOT, 'js', 'monitor.js'), 'utf8');
    ok('不再用 blur 结算分心', !/addEventListener\('blur'/.test(monSrc));
    ok('判定按 5 秒一轮采样', /TICK_MS\s*=\s*5000/.test(monSrc));

    const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
    ok('启动处不再有「失焦就喊离开」的语音',
        !/speak\(['\"]检测到离开/.test(appSrc));
    ok('只有计数的分心才弹窗', /if\s*\(!ev\s*\|\|\s*!ev\.counted\)\s*return/.test(appSrc));

    log('');
    log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    fs.writeFileSync(path.join(__dirname, 'check-monitor.log'), out.join('\n'), 'utf8');
    console.log(out.join('\n'));
    app.exit(fail === 0 ? 0 : 1);
}).catch((e) => {
    // 没有这个 catch，场景里任何一个 js() 抛错都会变成「进程挂着不退」——
    // 全量跑的时候表现为某一份永远不结束，看不出是哪一步挂的
    console.error('THREW → ' + ((e && e.stack) || e));
    app.exit(2);
});
