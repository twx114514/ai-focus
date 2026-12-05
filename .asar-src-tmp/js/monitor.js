// ===========================================================================
// monitor.js —— 专注期间到底发生了什么
//
// 2026-11-20 用户实测反馈暴露了老版本的根本错误：
//   它把「应用窗口失焦」直接当成「人分心了」。于是这四件事全被记成了污点：
//     1. 捧着纸质讲义看二十分钟  → 记「离开电脑」
//     2. 切到 Word / PDF 写笔记   → 记「切到其他窗口」
//     3. 打开文件选择框导音频     → 记「切到其他窗口」
//     4. 把应用最小化             → 记「切到其他窗口」
//   四件都是正常学习行为。分心次数被污染，报告就没人信了。
//
// 现在的模型：两个独立事实，交叉判断。
//
//   事实 A｜人在不在电脑前
//     powerMonitor.getSystemIdleTime()，全系统级，和窗口焦点无关。
//     手不碰键鼠才会涨。这是唯一能判断「人还在不在」的信号。
//
//   事实 B｜人在电脑前时，前面是什么
//     前台窗口采样（进程名 + 标题）+ AppRules 分类。2 秒一次。
//
//   判定表（category 来自 AppRules）：
//     A 有操作 + 前台是自己 / 判不出来      → 正常专注，什么都不记
//     A 有操作 + 前台是 study（Word/PDF/IDE）→ 记 study，不计数
//     A 有操作 + 前台是 fun / social        → 记 switch，计数
//     A 有操作 + 前台是 browser（用途不明） → 持续够久才记 switch，计数
//     A 长时间无操作 + 前台是 fun / social  → 是真在看视频，记 switch，计数
//     A 长时间无操作 + 其它                 → 记 idle「离开电脑前」，计数
//
//   进「分心次数」的是 fun / social / away。learning、browser、导文件都不进。
//
// 一个物理限制必须说清楚：不碰键鼠、又没切到别的程序时，
// 系统在原理上无法区分「在看纸质书」和「人真的走了」。
// 2026-11-21 用户拍板了取舍：不给系统猜，给自己说。
//   纸面模式关（默认）→ 离开超过 5 分钟就算一次分心，因为这种情况多半是真走了；
//   纸面模式开       → 明确声明「我在看纸质资料」，除娱乐/社交外一律不记。
// 为什么是 5 分钟：接水、上厕所、拿快递都在 5 分钟内，不算；超过 5 分钟，
// 在 25 分钟的番茄钟里已经吃掉五分之一，不记就是自欺。
// 阈值不写死，跟着重度阈值放大（heavy×5），用户把标准调宽，这里一起宽。
//
// 2026-11-22 补：level 这条线原来是断的。
//   policy() 每一类都写死 level:'light'，而界面里语音、回来条都要求 level==='heavy'，
//   于是「分心提示」只剩屏幕边缘红一秒——人在浏览器里刷视频，那一下根本看不见。
//   现在模型改成两段：进阈值记一条 light（通知 + 任务栏闪烁），
//   继续待着到 escalateSec() 升 heavy（加语音）。升级只发生一次。
// ===========================================================================
(function (global) {
    'use strict';

    const TICK_MS = 5000;                    // 5 秒一轮。够快，开销可忽略
    const FG_KEEP_MS = 10 * 60 * 1000;       // 只留最近 10 分钟的前台样本
    // 前台窗口被本应用盖住多少，才认为「屏幕上其实是应用」。
    // 0.85 是「基本看不见了」：留 15% 给露出来的边角
    const COVER_SELF = 0.85;
    // 第二条路：中心点被盖 + 应用占了半屏以上
    const COVER_SCREEN = 0.5;

    /**
     * 屏幕上到底是不是本应用。
     *
     * GetForegroundWindow 回答「谁有焦点」，不回答「你看得见谁」。把窗口拉到
     * 浏览器前面但没点它，焦点还在浏览器，于是照样记「在看 B 站」——而他眼前
     * 根本没有 B 站。两条路任一成立就算被盖住：
     *
     *   ① 前台窗口基本被盖住（cover ≥ 0.85）—— 最直接
     *   ② 前台窗口中心被盖住，且应用占了半屏以上 —— 应用窗口比前台小时也能命中。
     *      1920 屏上一个 1280 的窗口盖住 B 站视频主体、两侧还露着，走的就是这条
     *
     * ② 里「半屏以上」是必须的：不然一个 300px 的悬浮窗飘在视频中心，
     * 就能把整场分心抹掉。宁可少记，不可错记——但也不能少到这个程度
     */
    function isCovered(fg) {
        if (!fg) return false;
        if (Number(fg.cover) >= COVER_SELF) return true;
        return Boolean(fg.centerHit) && Number(fg.screenShare) >= COVER_SCREEN;
    }

    const state = {
        running: false,
        sessionId: null,
        onEvent: null,
        tickTimer: null,
        busy: false,
        fgSamples: [],
        fgOff: null,

        // 当前「连续段」：同一个程序、同一个类别，算一段。
        // 换程序就重新计时，避免"在 B 站 10 分钟 + 在抖音 5 分钟"被合成一条
        segKey: '',
        segStart: 0,
        segEventId: null,
        // 这一段是否已经升级成「重度打扰」（语音 + 强通知）
        segEscalated: false,
        // 刚结束的那一段。切走 90 秒内回到同一个地方，接着上一段算，
        // 不再新起一条——「切到应用看一眼时间」不该算两次分心
        lastSeg: null,

        // 离线那条的 id，避免每 5 秒重记一次
        awayEventId: null,

        suspendedUntil: 0,   // 系统模态框（文件选择/弹窗）期间暂停判定
        paperMode: false,
        lastDecision: null,  // 给测试和调试看的最近一次判定
        tickCount: 0,

        // AI 补判的结果：「产品名|厂商」→ 'study' 或 ''（空串＝问过但判不出来）。
        // 只存内存，落盘那份在主进程（userData/app-ai.json），这里只是省一次 IPC。
        appUse: new Map(),
        appAsking: new Set(),
    };

    // -----------------------------------------------------------------------
    // 纯判定：输入一组事实，输出「这算哪一类」。不碰 Store，方便单测
    //
    // @returns {'none'|'away'|'self'|'study'|'browser'|'fun'|'social'}
    // -----------------------------------------------------------------------
    function classify({ idleSec, category, selfFront, paperMode, cfg }) {
        const heavy = Math.max(5, Number(cfg && cfg.heavyDistractSec) || 60);
        // 离开阈值：至少 5 分钟，且不低于重度阈值的五倍。
        // 不用 lightDistractSec(15s)：翻一页纸、想一个式子就会超 15 秒，
        // 那个粒度适合「切走了」，不适合「人走了」
        const awaySec = Math.max(300, heavy * 5);
        const away = idleSec != null && idleSec >= awaySec;

        // 人不动，但前面放着视频/聊天 → 是「在看」，不是「离开」
        if (away && (category === 'fun' || category === 'social')) return category;

        // 人走了。纸面模式下不记——那一场本来就不管你离没离开
        if (away) return paperMode ? 'none' : 'away';

        // 前台就是本应用：屏幕上没有别的软件，什么都没发生。
        //
        // 这一条必须排在纸面模式前面。2026-12-05 踩到：纸面模式开着时先返回了
        // quiet，绕过了这道判断，于是点一下自己的窗口就被记成
        // 「在 珞珈专注 里」——用户看到的是一条「应用把自己也记下来了」的记录
        if (selfFront) return 'self';

        // 纸面模式：只把娱乐和社交当分心，其余不计数——但要留记录。
        //
        // 原来这里直接 return 'none'，整场专注一条记录都不写。用户看到的
        // 是「扩展有时长、应用什么都没记、弹窗也没有」，第一反应就是坏了。
        // 纸面模式的本意是「别把我翻纸质资料算成走神」，不是「别记录」。
        // 所以改成 quiet：照记，只是 counted=false——不弹窗、不进分心次数。
        if (paperMode && category !== 'fun' && category !== 'social') {
            if (category === 'browser' || category === 'study') return 'quiet';
            if (category === 'other') return 'app';
            return 'none';
        }

        if (!category || category === 'unknown') return 'none';
        // 规则表认不出的软件（新装的、小众的、游戏启动器）也记一条。
        //
        // 原来这里和 unknown 一起返回 none，于是「只有常见应用有记录」——
        // 用户测了十个软件，八个不出现，看着就是坏了。用途不明不等于没发生，
        // 记下来但不计数、不弹窗，这才对得上「应用记录」这个说法
        if (category === 'other') return 'app';
        return category;   // study / browser / fun / social
    }

    /** 各类型对应的阈值（秒）与是否计入分心次数 */
    function policy(type, cfg) {
        const light = Math.max(5, Number(cfg && cfg.lightDistractSec) || 15);
        const heavy = Math.max(light, Number(cfg && cfg.heavyDistractSec) || 60);
        switch (type) {
            case 'fun':
            case 'social':
                return { threshold: light, counted: true, level: 'light' };
            case 'browser':
                // 浏览器是中性的：同一个 Edge 可能在看网课、查资料、也可能刷视频。
                // 标题能认出站点（哔哩哔哩/抖音/微博/知乎）的，在 categorize
                // 里已经归到 fun 了；走到这里的都是判不出用途的。
                // 这种只记一条中性记录——把网课记成「分心」的代价，比漏一次短视频大得多
                return { threshold: heavy, counted: false, level: 'light' };
            case 'study':
                return { threshold: light, counted: false, level: 'light' };
            case 'quiet':
                // 纸面模式下的浏览器 / 学习。记，但不计分心，也不打扰。
                // 阈值给 light：它本来就只是「留个痕迹」，等 60 秒没有意义
                return { threshold: light, counted: false, level: 'light' };
            case 'app':
                // 规则表认不出用途的软件。只记录，不判断好坏——
                // 把「不知道是什么」当成走神，是冤枉；当成没事，是漏报。
                // 两个都不做，只留事实
                return { threshold: light, counted: false, level: 'light' };
            case 'away':
                // 2026-11-21 从「不计数」改成「计数」：纸面模式关着的时候，
                // 人离开电脑就是这段专注被中断了，该进账。
                // level 仍是 light —— 人不在屏幕前，弹窗和语音都没人看，
                // 只有「全程红屏闪烁」那种重度待遇才会在回来时被看见，那是骚扰
                return { threshold: 0, counted: true, level: 'light' };
            default:
                return { threshold: Infinity, counted: false, level: 'light' };
        }
    }

    /**
     * AI 判为娱乐的那条记录，算不算一次分心。
     *
     * 抽成独立函数不是为了好看：三档的分叉塞在 tick 里，就只能靠注入前台
     * 采样去间接验，那种测法一改结构就散。这里输入输出都是纯值，能直接测。
     *
     * @param {boolean} aiFun  AI 是否判为娱乐
     * @param {string} type    classify 的结果
     * @param {object} pol     policy 的结果
     * @param {string} mode    label | ask | count
     * @returns {{counted:boolean, pending:boolean}}
     */
    function aiCount(aiFun, type, pol, mode) {
        const base = { counted: Boolean(pol && pol.counted), pending: false };
        // 只有「规则表认不出、AI 补判为娱乐」这一类才走这三档。
        // 关键词表确证的娱乐（B站、Steam）不受影响——那是硬事实，不该问
        if (!aiFun || type !== 'app') return base;
        if (mode === 'count') return { counted: true, pending: false };
        if (mode === 'ask') return { counted: false, pending: true };
        return { counted: false, pending: false };   // label
    }

    /** 离开多久才算一次分心。界面上的说明文字要用它，别写死 5 分钟 */
    function awayThreshold(cfg) {
        const heavy = Math.max(5, Number(cfg && cfg.heavyDistractSec) || 60);
        return Math.max(300, heavy * 5);
    }

    /**
     * 在娱乐/社交里待多久，才从「轻提醒」升到「重打扰」。
     *
     * 2026-11-22 之前这里没有这个概念：policy() 每一类都返回 level:'light'，
     * 而语音和回来条都要求 level==='heavy'——于是它们从来没被触发过。
     * 用户实测「刷 B 站没有提示」查下来就是这个断链，不是扩展没装。
     *
     * 线用 heavyDistractSec（设置里叫「浏览器那条」，默认 60 秒）。
     * 借它是因为它本来就是「停留多久算真的走神」这条标准，
     * 用户已经能调；再单开一个数字只会让设置页更难懂。
     */
    function escalateSec(cfg) {
        const light = Math.max(5, Number(cfg && cfg.lightDistractSec) || 15);
        const heavy = Math.max(light, Number(cfg && cfg.heavyDistractSec) || 60);
        return Math.max(light + 5, heavy);
    }

    /** 文案。detail 里要能读出「去了哪」，但不能像在骂人 */
    function describe(type, { app, title, idleSec, label, category, site, aiFun }) {
        const where = label || app || '别的地方';
        if (type === 'away') {
            const m = Math.max(1, Math.round((idleSec || 0) / 60));
            return `离开电脑前，未操作 ${m} 分钟`;
        }

        // 纸面模式那条只是「不计分心的记录」，读起来该和普通记录一样，
        // 不加「纸面模式」四个字——原因在界面的「未计入」标签上，不占这一行
        if (type === 'quiet') type = category === 'study' ? 'study' : 'browser';

        // 能说清「在哪个站」就说清。只写「切到 Chrome」等于把判断推回给用户——
        // 他还得自己回忆那一分钟在干嘛，而这正是这条记录该替他记住的事。
        // 站名 > 页面标题 > 程序名，三级依次退。
        //
        // 注意 site 里放的是站名（B站/知乎），不是域名：域名虽然硬，但
        // 「在 Edge 看 bilibili.com」不如「在 Edge 看 B站」像人话，
        // 而 Top 3 那种按去向聚合的地方，两个写法会分裂成两行。
        const rawPage = site ? '' : ((window.AppRules && AppRules.pageTitle)
            ? AppRules.pageTitle(title)
            : String(title || '').trim());
        // 页面标题可以很长（论文标题、搜索词）。记录是一行字，截到 30 字，
        // 再多就把「补原因」那个按钮挤到下一行去了
        const page = rawPage.length > 30 ? rawPage.slice(0, 30) + '…' : rawPage;

        if (type === 'study') {
            // 浏览器里看文档时，写出具体站点比「在 Edge 里」有用得多。
            // 但这里**只写站名**，不回落到页面标题：Word 的标题就是文件名，
            // 「在 Word：辞职信.docx」这种东西不该被悄悄记进磁盘。
            // 学习记录本来就不打扰人，少写一句比多存一份敏感信息好
            return site ? `在 ${where} 看 ${site}` : `在 ${where} 里`;
        }
        if (type === 'browser') {
            const what = site || page;
            return what ? `在 ${where}：${what}（用途不明）` : '在浏览器（用途不明）';
        }
        // 认不出用途的软件。同样只写应用名，不写窗口标题——
        // 标题里可能是文件名、聊天对象、文档名，没理由为了「记全」把那些存下来
        if (type === 'app') {
            // AI 说是娱乐，就写出来——但只标注，不计分心（原因见 tick 里的 aiFun）
            return aiFun ? `在 ${where} 里（AI 判为娱乐）` : `在 ${where} 里（用途不明）`;
        }
        // fun / social
        if (site) return `在 ${where} 看 ${site}`;
        if (page) return `在 ${where}：${page}`;
        // 到这一步是真的没读到：扩展没装、标题也只是一句「新标签页」。
        // 写死「切到 Chrome」会让人以为记下了、只是没显示，说清没读到更负责
        return `在 ${where}（页面没读到）`;
    }

    // -----------------------------------------------------------------------
    function start(sessionId, { onEvent, manual } = {}) {
        stop();
        state.running = true;
        state.sessionId = sessionId;
        state.onEvent = onEvent || null;
        state.fgSamples = [];
        state.segKey = '';
        state.segStart = 0;
        state.segEventId = null;
        state.segEscalated = false;
        state.lastSeg = null;
        state.awayEventId = null;
        state.suspendedUntil = 0;
        state.busy = false;
        state.tickCount = 0;

        // 前台采样只在专注期间开。采不到（没 PowerShell / 被杀软拦）就静默降级：
        // 判定退化成「只认人走了」，不误报分心——宁可少记，不可错记。
        // 注入了 sample 的场景（验证脚本）不需要真进程
        if (!deps.sample && window.foreground) {
            window.foreground.start().catch(() => { });
            state.fgOff = window.foreground.onSample((s) => {
                state.fgSamples.push(s);
                const cut = Date.now() - FG_KEEP_MS;
                while (state.fgSamples.length && state.fgSamples[0].at < cut) state.fgSamples.shift();
            });
        }

        // 第一轮延后 3 秒：让前台采样先攒一两个样本，否则首轮全是 unknown
        // manual 模式（只有验证脚本会用）不装定时器，由脚本自己调 _tick 控制节奏，
        // 否则一个测试要等真实时间走够 20 秒
        if (manual) return;
        setTimeout(() => { if (state.running) tick(); }, 3000);
        state.tickTimer = setInterval(tick, TICK_MS);
    }

    function stop() {
        state.running = false;
        state.sessionId = null;
        if (state.tickTimer) {
            clearInterval(state.tickTimer);
            state.tickTimer = null;
        }
        if (state.fgOff) {
            state.fgOff();
            state.fgOff = null;
        }
        if (!deps.sample && window.foreground) window.foreground.stop().catch(() => { });
        state.fgSamples = [];
        state.segKey = '';
        state.segEventId = null;
        state.segEscalated = false;
        state.lastSeg = null;
        state.awayEventId = null;
        state.busy = false;
    }

    /** 系统模态框期间暂停判定（打开文件选择框、系统弹窗时前台会变） */
    function suspend(ms) {
        const until = Date.now() + Math.max(1000, Number(ms) || 30000);
        if (until > state.suspendedUntil) state.suspendedUntil = until;
        // 被打断的段不算数：回来重新计时，避免「去选文件 40 秒」被算成一段
        state.segKey = '';
        state.segStart = 0;
        state.segEventId = null;
        state.segEscalated = false;
    }

    function setPaperMode(on) {
        state.paperMode = Boolean(on);
        // 切换模式时把上一段的痕迹清掉，否则「切过去不算、切回来算」会串
        state.segKey = '';
        state.segStart = 0;
        state.segEventId = null;
        state.segEscalated = false;
    }

    // 取事实的三个入口。正常路径走真实的 powerMonitor / 前台采样 / 网页心跳；
    // 验证脚本可以注掉它们，用固定的场景代替——否则一个判定表要真起二十次
    // PowerShell，跑一轮五分钟。
    const deps = { idle: null, sample: null, web: null };

    function readIdle() {
        if (deps.idle) return Promise.resolve(deps.idle());
        if (window.system && typeof window.system.idle === 'function') {
            return Promise.resolve(window.system.idle());
        }
        return Promise.resolve(null);
    }

    function latestFg() {
        if (deps.sample) return deps.sample;
        const arr = state.fgSamples;
        for (let i = arr.length - 1; i >= 0; i--) {
            if (arr[i].app || arr[i].title) return arr[i];
        }
        return { app: '', title: '', at: 0 };
    }

    /**
     * 此刻浏览器里是什么站。没有网页哨兵 / 没装扩展时返回 null。
     *
     * 正常路径读 window.WebSentinel（js/webreport.js 维护的心跳）；
     * 验证脚本可以用 deps.web 直接给一个固定值，不用真起一个扩展。
     */
    function latestWeb() {
        if (typeof deps.web === 'function') return deps.web();
        if (window.WebSentinel && typeof window.WebSentinel.latest === 'function') {
            try { return window.WebSentinel.latest(); } catch (e) { return null; }
        }
        return null;
    }

    function setDeps(d) {
        // 只改传进来的项。原来三项一起覆盖，验证脚本只想注 idle 时
        // 会把 web / sample 顺手清成 null，判定就悄悄退化了
        if (!d) return;
        if ('idle' in d) deps.idle = d.idle || null;
        if ('sample' in d) deps.sample = d.sample || null;
        if ('web' in d) deps.web = d.web || null;
    }

    function isSelfApp(app) {
        const a = String(app || '').toLowerCase().replace(/\.exe$/, '');
        return a === 'ai-focus' || a === 'electron';
    }

    /**
     * Windows 自己的界面组件。它们会成为「前台窗口」，但不是用户在用的软件：
     * 点开始菜单、按 Win 搜索、切输入法、锁屏，都会短暂抢到前台。
     *
     * 不排掉的话，「认不出的软件也记一条」这条规则会把它们全记下来，
     * 一份专注记录里混进十几条「在 SearchHost 里（用途不明）」。
     * 只排这些不可见的宿主，资源管理器、任务管理器这些真软件照记
     */
    const SHELL_NOISE = new Set([
        'searchhost', 'searchapp', 'startmenuexperiencehost', 'shellexperiencehost',
        'textinputhost', 'lockapp', 'applicationframehost', 'sihost', 'dwm', 'ctfmon',
    ]);

    function isShellNoise(app) {
        const a = String(app || '').toLowerCase().replace(/\.exe$/, '');
        return SHELL_NOISE.has(a);
    }

    /** AI 补判的缓存键。形状和主进程 lib/appbrain.js 的 appKey 一致 */
    function appUseKey(meta) {
        return String(meta.product || '').toLowerCase() + '|' + String(meta.company || '').toLowerCase();
    }

    /**
     * 问一次主进程：这个软件算什么用途。
     *
     * 同一款软件只发一次请求；「判不出来」也要记下来，否则每 5 秒问一遍。
     * 没有宿主接口时（验证脚本、直接用浏览器打开页面）静默跳过。
     */
    function askAppUse(key, meta) {
        if (state.appAsking.has(key)) return;
        if (!window.host || typeof window.host.classifyApp !== 'function') return;
        state.appAsking.add(key);
        Promise.resolve(window.host.classifyApp({
            product: meta.product,
            company: meta.company,
            desc: meta.desc,
        })).then((r) => {
            state.appUse.set(key, (r && r.category) || '');
        }).catch(() => {
            state.appUse.set(key, '');
        }).finally(() => {
            state.appAsking.delete(key);
        });
    }

    /**
     * 清掉 AI 补判的内存缓存。
     * 用户开关切换时要调一次：关着的时候问不出来，结论全是空串，
     * 不清理的话重新打开也永远是 other。
     */
    function resetAppUse() {
        state.appUse.clear();
        state.appAsking.clear();
    }

    // -----------------------------------------------------------------------
    async function tick() {
        if (!state.running || state.busy) return;
        if (Date.now() < state.suspendedUntil) return;
        state.busy = true;
        state.tickCount += 1;

        try {
            let idleSec = null;
            try {
                idleSec = await readIdle();
            } catch (_) {
                idleSec = null;   // 浏览器环境读不到，退化成只靠前台判断
            }
            if (!state.running) return;

            const cfg = Store.settings;
            const fg = latestFg();
            const appFull = fg.app || '';
            const title = fg.title || '';
            // 版本信息（产品名/描述/公司名）。规则表判不出来时用它兜一层，
            // 覆盖 WPS、Outlook、Foxit 这类进程名不在表里的软件。
            // 没采到（老脚本、受保护进程）就是 null，判定退化成原来的样子
            const meta = fg.meta || null;
            // 前台是浏览器，但屏幕上是应用 → 不算在看浏览器。
            // 这条和「前台就是自己」是两回事：那个看焦点，这个看遮挡
            const covered = isCovered(fg);
            // 系统自己的界面组件（开始菜单、搜索、输入法）当成「不在用别的软件」
            const selfFront = isSelfApp(appFull) || isShellNoise(appFull)
                || (!appFull && !title) || covered;

            let category0 = (window.AppRules && window.AppRules.categorize)
                ? window.AppRules.categorize(appFull, title, meta)
                : 'unknown';

            // 第四层：AI 补判。
            //
            // 只在前三层都判不出（other）、且拿得到产品名时才走。发出去的是
            // 产品名 / 厂商 / 文件描述，不发窗口标题——标题里有文件名和聊天对象名。
            //
            // 结论可能是 study 或 fun。fun 不直接改分类，而是走下面的三档设置
            // （只标注 / 问我 / 直接计入），所以模型判错最多多一条标注，
            // 要不要扣分由用户决定。
            //
            // 异步、不 await。命中缓存立刻生效；没命中就发一次请求，结果进 appUse，
            // 下一轮 tick 才用得上。让 5 秒一轮的判定等一次网络往返，代价不划算。
            const rawCategory = category0;
            // AI 补判出来的「娱乐」怎么处置，由设置里的三档决定：
            //   label —— 只标注，不计分心（默认）
            //   ask   —— 记下来并问一句，用户点了才算
            //   count —— 直接计入
            //
            // 无论哪一档，都不改 category：改了就会走 fun 那条完整路径
            // （计次、弹窗、闪红），而 aiFun 这条路能把「模型的猜测」和
            // 「关键词表的确证」分开——用户回头能看出这次分心是猜出来的
            const aiMode = cfg.aiFunMode === 'count' ? 'count'
                : (cfg.aiFunMode === 'ask' ? 'ask' : 'label');
            let aiFun = false;
            if (category0 === 'other' && meta && meta.product) {
                const akey = appUseKey(meta);
                if (state.appUse.has(akey)) {
                    const ai = state.appUse.get(akey);
                    if (ai === 'study') category0 = 'study';
                    else if (ai === 'fun') aiFun = true;
                } else {
                    askAppUse(akey, meta);
                }
            }

            const label = (window.AppRules && window.AppRules.label)
                ? window.AppRules.label(appFull, meta)
                : appFull;

            // 装没装网页哨兵，差别就在这一段。
            //
            // 没装：浏览器只能靠窗口标题猜，猜不出就是 browser（中性、不计分心），
            //       所以记录写「在浏览器（用途不明）」——不装扩展也是这个结论，
            //       不会因为分不清就冤枉你。
            // 装了：扩展每 30 秒说一次"现在这个标签页是哪个站、它自己怎么分类"。
            //       域名是硬事实，比从标题里认关键词准，所以它覆盖标题的判断。
            //       分心记录这才写得出「在 Edge 看 bilibili.com」，
            //       而不是用户看到的「打开 Edge」。
            const web = latestWeb();
            let category = category0;
            let site = '';
            const isBrowser = !!(window.AppRules && window.AppRules.isBrowser
                && window.AppRules.isBrowser(appFull));
            if (isBrowser) {
                // 心跳可能是上一个标签页的：扩展只在切标签时报一次，
                // MV3 的 service worker 睡下去之后，切走那一下不一定报得出来。
                // 拿当前窗口标题对一下——对不上就当没有心跳，退回标题判定。
                // 不做这一步，就会出现「我在查单词，它却说我刚从 B站走神」
                const webOk = web && web.host && (window.AppRules && AppRules.webMatchesTitle
                    ? AppRules.webMatchesTitle(web.title, title)
                    : true);

                // 站名要能当「去哪了」用，所以两路都试：
                //   ① 扩展报的域名最硬（bilibili.com），但知道它叫「B站」更好读；
                //      认不出的长尾站点保留域名，域名本身也比「Chrome」有信息
                //   ② 没装扩展时退到窗口标题。「哔哩哔哩」「知乎」这类站名
                //      本来就写在标题里，认得出就不该只记成「切到 Chrome」
                if (webOk) {
                    site = (window.AppRules && AppRules.siteName && AppRules.siteName(web.host))
                        || web.host;
                    if (web.category === 'play' && category !== 'social') category = 'fun';
                    else if (web.category === 'work') category = 'study';
                } else if (window.AppRules && AppRules.siteTitle) {
                    site = AppRules.siteTitle(title);
                }

                // 认出站名之后统一兜底一次。
                //
                // 走到这里 category 还是 browser，说明前面两路都没定下来：
                // 心跳说「中性」，或者根本没心跳、标题里也没 TITLE_FUN 关键词。
                // 但站名认出来了——「B站」三个字就是娱乐，没有第二种解释。
                // 不兜这一层，用户看到的就是「明明在看 B 站，分心次数不涨」，
                // 而换个浏览器、心跳碰巧对上，又开始记——同一个行为两种结果
                if (category === 'browser' && site && window.AppRules && AppRules.siteCategory) {
                    const sc = AppRules.siteCategory(site);
                    if (sc) category = sc;
                }
            }

            const type = classify({
                idleSec, category, selfFront,
                paperMode: state.paperMode, cfg,
            });

            state.lastDecision = {
                at: Date.now(), type, idleSec, app: appFull, title,
                category, category0, rawCategory, site, selfFront, meta,
                aiFun, aiMode,
                cover: Number(fg.cover) || 0,
                centerHit: Boolean(fg.centerHit),
                screenShare: Number(fg.screenShare) || 0,
            };

            // ---- 人走了：单独一条，不计数，每轮刷新时长 ----
            if (type === 'away') {
                closeSeg();
                recordAway(idleSec, { app: appFull, title, category });
                return;
            }

            // ---- 正常专注 / 判不出来：清段 ----
            if (type === 'self' || type === 'none') {
                closeSeg();
                state.awayEventId = null;
                return;
            }

            state.awayEventId = null;

            // ---- 学习 / 浏览器 / 娱乐 / 社交：按「连续段」处理 ----
            // 站点进 key：在 Edge 里从 B 站切到知乎是两件事，不该合成一段
            const key = `${appFull}|${category}|${type}|${site}`;
            if (key !== state.segKey) {
                const last = state.lastSeg;
                // 同一个地方、90 秒内回来 → 接着上一段算。
                // segStart 往回拨「已累计的秒数」，时长继续往上加，
                // 中间离开的那几十秒不计入（人确实没在看）
                if (last && last.key === key && last.eventId
                    && Date.now() - last.at <= SEG_GRACE) {
                    state.segKey = key;
                    state.segStart = Date.now() - last.seconds * 1000;
                    state.segEventId = last.eventId;
                    state.segEscalated = Boolean(last.escalated);
                    state.lastSeg = null;
                } else {
                    state.segKey = key;
                    state.segStart = Date.now();
                    state.segEventId = null;
                    state.segEscalated = false;
                }
            }
            const dur = Math.max(0, Math.round((Date.now() - state.segStart) / 1000));
            const pol = policy(type, cfg);

            // AI 判为娱乐时的计数口径。三档只在这里分叉，其余判定完全一致，
            // 所以切档不需要重跑分类，也不会影响「什么时候记」
            const aiDec = aiCount(aiFun, type, pol, aiMode);
            let counted = aiDec.counted;
            let aiPending = aiDec.pending;

            if (!state.segEventId) {
                if (dur < pol.threshold) return;   // 还没到阈值，先不记
                // kind：学习类记 study、浏览器记 browser、娱乐社交记 switch。
                // 界面和报告靠 kind 决定要不要把它算成「分心」。
                // quiet（纸面模式）沿用 study/browser，只为不把数据词表搅乱——
                // 「不计」这件事由 counted 表达，不由 kind 表达
                const kindOf = { study: 'study', browser: 'browser', app: 'app' };
                const kind = kindOf[type]
                    || (type === 'quiet' ? (category === 'study' ? 'study' : 'browser') : 'switch');
                const ev = push({
                    kind,
                    counted,
                    aiPending,
                    level: pol.level,
                    detail: describe(type, { app: appFull, title, idleSec, label, category, site, aiFun }),
                    seconds: dur,
                    app: appFull, appTitle: title, appLabel: label, category, site,
                });
                state.segEventId = ev ? ev.id : null;
                return;
            }

            // 已经记过：刷新时长，到点了升重度
            if (state.segEventId) {
                // 时长对所有已记录的段都要刷新。原来只在 counted 时刷，
                // 于是「学习」和「浏览器」两类永远停在第一次记下的秒数——
                // 用户看了一小时资料，记录里还是 60 秒。那不是分心次数的问题，
                // 是时长本身写错了
                if (Store.touchDistraction) Store.touchDistraction(state.segEventId, dur);

                // 人一直没回来 → 等到重度线再喊一次。只喊一次，不能每 5 秒喊一次
                if (counted && !state.segEscalated && dur >= escalateSec(cfg)) {
                    state.segEscalated = true;
                    const ev = Store.escalateDistraction
                        ? Store.escalateDistraction(state.segEventId, dur)
                        : null;
                    if (ev && typeof state.onEvent === 'function') {
                        try {
                            state.onEvent(ev);
                        } catch (e) {
                            console.warn('[monitor] 升级回调出错：', e.message);
                        }
                    }
                }
            }
        } finally {
            state.busy = false;
        }
    }

    // 切走多久之内回来，还算同一段。
    //
    // 用户看 B 站时点一下应用窗口看时间、回个消息，回来接着看——这不是
    // 两次分心，是一次被打断的观看。原来每次切走都 closeSeg，回来新起一条，
    // 于是一次连续观看变成「15 秒 + 20 秒」两条记录，时长和次数都不对。
    // 90 秒是「看一眼就回来」的上限；再久就是真的干别的去了
    const SEG_GRACE = 90000;

    function closeSeg() {
        if (state.segKey && state.segStart) {
            state.lastSeg = {
                key: state.segKey,
                at: Date.now(),
                eventId: state.segEventId,
                seconds: Math.max(0, Math.round((Date.now() - state.segStart) / 1000)),
                escalated: state.segEscalated,
            };
        }
        state.segKey = '';
        state.segStart = 0;
        state.segEventId = null;
        state.segEscalated = false;
    }

    function recordAway(idleSec, where) {
        const dur = Math.round(idleSec || 0);
        if (state.awayEventId) {
            if (Store.touchDistraction) Store.touchDistraction(state.awayEventId, dur);
            return;
        }
        // 一条「离开」只记一次，时长往后刷新。离开 40 分钟也是 1 次分心，
        // 不是 40 次 —— 次数记的是「被打断了几回」，不是分钟数
        const ev = push({
            kind: 'idle',
            counted: true,
            level: 'light',
            detail: describe('away', { idleSec, ...where }),
            seconds: dur,
            app: where.app, appTitle: where.title, category: where.category,
        });
        state.awayEventId = ev ? ev.id : null;
    }

    function push(ev) {
        if (!state.sessionId) return null;
        const saved = Store.addDistraction(Object.assign({ sessionId: state.sessionId }, ev));
        // 回调要拿到完整对象（含 id / counted），界面靠 kind 决定弹不弹窗
        if (typeof state.onEvent === 'function') {
            try {
                state.onEvent(saved || ev);
            } catch (e) {
                console.warn('[monitor] 回调出错：', e.message);
            }
        }
        return saved;
    }

    // 手动记一次分心（按钮触发）。这个一定算分心，不分类
    function manual(detail) {
        if (!state.sessionId) return null;
        return push({
            kind: 'manual',
            counted: true,
            level: 'light',
            detail: detail || '手动记录分心',
            seconds: 0,
        });
    }

    /**
     * 最近一条前台样本（进程名 + 窗口标题），只读。
     *
     * 给「连续刷」提醒用：那条提醒是扩展延迟送达的，送到时人可能已经切走。
     * 判断「现在还在不在那个站」不能只信网页心跳——心跳 30 秒一条，而且
     * 切标签那一下 service worker 可能正睡着、报不出来。窗口标题 2 秒一采，
     * 是这一层里最新鲜的证据。
     *
     * 没在专注时采样是停的，这里返回 null。调用方必须按「不知道」处理，
     * 不能当「不在那儿」——那会把正常该弹的提醒也吞掉。
     */
    function lastForeground() {
        const fg = latestFg();
        // 空样本（没在专注、或采样被拦）返回 null，
        // 让调用方按「不知道」处理，而不是按「不在」
        return (fg && (fg.app || fg.title)) ? fg : null;
    }

    global.Monitor = {
        start, stop, manual, suspend, setPaperMode, resetAppUse, lastForeground,
        classify, policy, awayThreshold, escalateSec, describe, aiCount,
        // 下划线开头 = 内部接口。验证脚本要按固定节奏驱动判定，
        // 页面代码不应该调它（正常路径靠 start 里的定时器）
        _tick: tick,
        _setDeps: setDeps,
        get isRunning() { return state.running; },
        get paperMode() { return state.paperMode; },
        get lastDecision() { return state.lastDecision; },
    };
})(window);
