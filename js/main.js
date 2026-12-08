// ===========================================================================
// main.js —— 界面逻辑
//
// 改动说明（对照原版）：
//   原 :1   appData 全局变量 → 由 Store 接管
//   原 :33  倒计时用 currentSeconds-- → 改为 deadline 反算，休眠/后台不漂移
//   原 :77  simulateFocus 用 Math.random 造假分心 → 删除，数据由 Monitor 真实产生
//   原 :98  六个图表全部假数据 → 交给 Charts 从 Store 计算
//   原 :133 各面板读 appData → 改读 Store.statsOfDay 等
// ===========================================================================

let isFocusing = false;
let focusState = { sessionId: null, deadline: 0, totalMs: 0, timer: null, task: '', taskId: null };
let selectedTaskId = null;

/**
 * 取词短写。中文环境原样返回，英文环境查字典；查不到也返回原文。
 *
 * 拼好的长句（"今天 30 分钟，离目标还差 90 分钟"）必须走这里，
 * 因为整段文字每次都不一样，靠字典整句匹配永远对不上。
 * 插值用 {name}，不要在模板串里直接拼数字——那样没法翻语序。
 */
const T = (s, vars) => (window.I18N ? I18N.t(s, vars) : s);

const TOTAL_DASH = 854.51;   // 2πr，r=136（首页圆盘 340×340，渲染后 ≈120px）

// ===========================================================================
// 启动
// ===========================================================================
document.addEventListener('DOMContentLoaded', () => {
    Store.load();

    // 纸面模式是「这一场」的开关，存进 settings 只是为了当场刷新页面不丢。
    // 上一场如果直接关应用结束，finishPomodoro 没机会复位，这个标记就留了下来——
    // 下一场会静默地只记娱乐/社交，用户看到的是「应用什么都没记」。
    // 启动时它一定是过期的（没有哪一场能跨重启），清掉
    if (Store.settings.paperMode) {
        Store.settings.paperMode = false;
        Store.save();
    }

    // 语言要在任何渲染之前定下来：renderAll 里很多文案会走 t()，
    // 晚一步就会先用中文填一遍再被翻掉，肉眼能看到闪一下
    if (window.I18N) {
        I18N.init();
        // 托盘菜单在主进程里，拿不到 Store。启动时把语言推一次，
        // 否则英文界面里右键托盘还是中文
        if (window.host && typeof window.host.setLang === 'function') {
            window.host.setLang(I18N.current()).catch(() => { });
        }
    }

    // 视觉层先起：它要往 body 上写 data-phase / data-glass / data-motion，
    // 这些属性决定第一帧长什么样。晚一步就会看见颜色"跳"一下。
    initAtmosphere();

    renderAll();
    syncSettingsUI();
    bindSettingsAutoSave();   // 设置页没有保存按钮，改一项存一项
    loadWallpaper();          // 上次选的背景图从 userData 读回来
    initTTS();          // 必须在 syncSettingsUI 之后：它会灰掉不可用的语音开关
    applyTheme();
    initMicroInteractions();
    restoreSoundPreference();
    syncPaperModeUI();
    initSiteAi();
    bindDigestDnd();     // 长文速读的文件拖拽
    startUptimeTicker();
    startDayRolloverWatch();
    startSedentaryWatch();
    initEventForm();
    // 开机就有到点的日程（比如昨晚设的"今早 8 点"），不用等第一个 30 秒心跳
    checkEventReminders();

    // 原来这里挂了 window.blur → 语音喊「检测到离开专注页面」。
    // 2026-11-20 删掉：切到 Word 写笔记、打开文件框导音频、最小化应用
    // 全都会触发它，而这三件事都不该被指责。
    // 现在统一由 Monitor 按「前台到底是什么」判定，真的去了娱乐/社交才提醒。

    // 用户回到窗口 → 停掉任务栏闪烁。主进程那边 focus 时也会停一次，
    // 这条是渲染层的第二道，最小化还原这条路径上主进程偶尔收不到 focus
    window.addEventListener('focus', () => {
        if (window.host && window.host.setFlash) window.host.setFlash(false).catch(() => { });
    });

    const chatInput = document.getElementById('chat-input');
    if (chatInput) chatInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') sendChat(); });

    const taskInput = document.getElementById('task-input');
    if (taskInput) taskInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') { addTaskFromInput(); }
    });

    checkStayUpLate();
    showDailyQuote();
    renderPromptStyleOptions();   // 五档风格的文案与当前选中项
    setupHost();                  // 快捷键、系统主题、自启状态

    // 上手清单：先问一次 Key 状态（异步），再挂折叠事件。
    // 用户收起它算一个决定，要记住——下次打开别又弹出来
    refreshSetupAi(true);
    const setupCard = document.getElementById('setup-card');
    if (setupCard) {
        setupCard.addEventListener('toggle', () => {
            if (setupAutoToggle) return;
            Store.settings.setupCollapsed = !setupCard.open;
            Store.save();
        });
    }
    // AI 面板里保存了 Key → 清单的勾要立刻跟上。面板是异步 IPC，
    // 等它落盘再问，所以延后半秒
    document.addEventListener('click', (e) => {
        const t = e.target;
        if (t && t.id === 'ai-btn-save') setTimeout(() => refreshSetupAi(true), 600);
    });
});

function renderAll() {
    renderDailyStats();
    renderGoalProgress();
    renderBillingDiary();
    renderTop3();
    renderBestHours();
    renderWeekReport();
    renderCalendar();
    // 科目下拉要先重填：课表可能刚导入或改过，下拉里的课程名得跟着变，
    // 否则用户选到一门已经删掉的课，任务就挂在不存在的科目上
    if (typeof syncSubjectOptions === 'function') syncSubjectOptions();
    renderTaskTree();
    renderTodayPlan();
    renderGrowth();
    renderMiniBars();
    renderStatBoard();
    renderSetup();
    syncDistractButtons();
    // 语录本身一天固定，但它下面那行「这周几天、多少分钟」要跟着新记录变。
    // 只在启动和跨天时调，就会变成「刚坐完 45 分钟，这周的数据还是上一场之前的」
    showDailyQuote();
    renderReviews();
    renderDistractionLog();
    renderTimetable();
    renderEvents();
    renderAnnual();
    renderPlanWarn();
    renderDailyBrief();
    renderAbortInsight();
    // 放在最后：这一局里刚解锁的徽章在这儿说一声（启动补发的那批已被 Store 滤掉）
    announceNewBadges();
    if (window.Charts) {
        Charts.renderAll();
        // 图和算式必须一起刷新。口径由 Charts.radarDetail() 给，
        // 这里不再算一遍——两份算法迟早会算出两个数
        renderRadarExplain(window.Charts && Charts.radarDetail ? Charts.radarDetail() : null);
    }
}

// 五维画像下面那五行「怎么算的」。图上只有 17 和 0 两个数字，
// 不写出来，用户没法判断这是"算法坏了"还是"我确实没做到"
function renderRadarExplain(detail) {
    const box = document.getElementById('radar-explain');
    if (!box) return;
    const list = Array.isArray(detail) ? detail
        : (window.Charts && typeof Charts.radarDetail === 'function' ? Charts.radarDetail() : []);
    if (!list.length) { box.textContent = ''; return; }

    // 第 22 轮：五个维度统一到近 7 天，标题不再要用户「别横着比」。
    // 不满 7 天只在开头说一次——每行都挂「（不足 7 天）」的话，
    // 五行各折一行，比不写还乱
    // window 现在是翻好的文本（英文下是 "last 7 days"），不能再拿正则去解析天数，
    // 天数由 Charts 在 detail 里直接给
    const win = String(list[0].window || '');
    const days = Number(list[0].days) || 7;
    const partial = days < 7;

    box.innerHTML = '<p class="radar-explain-head">' + T('都看{n}', { n: win }) + '</p>'
        + (partial
            ? '<p class="radar-explain-note">' + T('不到 7 天，先按 {n} 天算。', { n: days }) + '</p>'
            : '')
        + list.map((d) => '<div class="radar-row">'
            + '<span class="radar-row-name">' + d.name + '</span>'
            + '<span class="radar-row-score">' + d.v + '</span>'
            + '<span class="radar-row-rule">' + d.rule + '</span>'
            + '<span class="radar-row-calc">' + d.calc + ' · ' + d.window + '</span>'
            + '</div>').join('');
}

// ===========================================================================
// 上手三步
//
// 为什么要有：新装打开是一张空看板、一句「点圆盘开始」。三件该配的事
// （Key、扩展、课表）分散在三个页面，其中两件是可选的，没人告诉他不配会怎样，
// 结果要么一项都不配（AI 功能全灰着，以为软件坏了），要么被吓退。
//
// 三条原则：
//   1. 说清"不配也能用"——这是事实，不是安慰话。没 Key 时所有统计都是本地算的
//   2. 不挡路——<details> 折叠，收起状态记进设置，三项齐了自己消失
//   3. 状态必须真检测，不能靠"点过按钮"记一个勾。用户可能在别处配好了 Key
// ===========================================================================

// null = 还没问到。三态很重要：把"没问"和"没有"混成一个 false，
// 已配 Key 的老用户会先看到「0/3」，一秒后跳成「1/3」，像闪了一下
let aiHasKey = null;
let aiKeyAskedAt = 0;
let setupAutoToggle = false;   // 由代码设置 open 时不写回设置
let setupOpenApplied = false;  // 展开/收起只在第一轮定一次，之后听用户的

const SETUP_ITEMS = [
    {
        key: 'ai',
        title: '填一个大模型 Key',
        why: '拆解、预估时长、长文速读、先生聊天要用。不填也能用：计时、分心记录、看板、课程表全是本地算的，一个请求都不发。',
        btn: '去填 Key',
        act: 'setupGoAi()',
    },
    {
        key: 'ext',
        title: '装浏览器扩展（可选）',
        why: '桌面端本来就读窗口标题：B站、知乎、抖音不装扩展也认得出来。装扩展补的是标题里不带站名的站点（教务系统这类）和精确域名。',
        btn: '打开扩展文件夹',
        act: 'setupGoExt()',
    },
    {
        key: 'tt',
        title: '填一张课表',
        why: '用来算每周进度、提示上课时段冲突。不填不影响计时和统计。',
        btn: '去填课表',
        act: 'setupGoTimetable()',
    },
];

function setupState() {
    const courses = (Store.ttCourses && Store.ttCourses().length) || 0;
    return {
        ai: aiHasKey === true,
        ext: Store.settings.extSeen === true,
        tt: courses > 0,
    };
}

function renderSetup() {
    const card = document.getElementById('setup-card');
    if (!card) return;

    // Key 状态还没问回来时先不画：宁可晚 200 毫秒出现，也不让数字先跳一下
    if (aiHasKey === null) { card.style.display = 'none'; return; }

    const st = setupState();
    const total = SETUP_ITEMS.length;
    const done = SETUP_ITEMS.filter((it) => st[it.key]).length;

    if (done >= total) { card.style.display = 'none'; return; }
    card.style.display = '';

    const countEl = document.getElementById('setup-count');
    if (countEl) countEl.textContent = `${done} / ${total}`;

    // 先整句取词再去掉「（可选）」：反过来的话英文环境拿到的是
    // 去掉括号的中文串，字典里没有这一条，翻译就漏了
    const left = SETUP_ITEMS.filter((it) => !st[it.key]).map((it) => T(it.title).replace(/（可选）/, ''));
    const subEl = document.getElementById('setup-sub');
    if (subEl) {
        // 英文不能照中文那样顿号连写：中文用「、」，英文要用 ", "，
        // 而且每一项都得单独翻——整段拼出来的句子字典里没有
        subEl.textContent = (window.I18N && I18N.isEnglish())
            ? `Left: ${left.map((x) => I18N.t(x)).join(', ')}`
            : `还差：${left.join('、')}`;
    }

    const list = document.getElementById('setup-list');
    if (list) {
        list.innerHTML = SETUP_ITEMS.map((it) => {
            const ok = st[it.key];
            return `<li class="setup-item${ok ? ' is-done' : ''}">
                <span class="setup-mark" aria-hidden="true">${ok ? '✓' : '○'}</span>
                <div class="setup-text">
                    <b>${it.title}</b>
                    <p>${it.why}</p>
                </div>
                ${ok ? '<span class="setup-done-tag">已完成</span>'
                    : `<button class="mini-btn" onclick="${it.act}">${it.btn}</button>`}
            </li>`;
        }).join('');
    }

    // 有历史记录的老用户默认收起：他们已经知道怎么用，清单只在需要时展开。
    //
    // 只在这里设一次。每次 renderAll 都设的话，老用户手点展开、下一轮重绘
    // 就被"默认收起"顶回去——一个点了会自己关上的折叠块，比不能点更糟
    if (!setupOpenApplied) {
        setupOpenApplied = true;
        const wantOpen = !Store.settings.setupCollapsed && Store.data.sessions.length === 0;
        if (card.open !== wantOpen) {
            setupAutoToggle = true;
            card.open = wantOpen;
            setTimeout(() => { setupAutoToggle = false; }, 0);
        }
    }
}

/** 问一次主进程「配没配 Key」。默认 5 秒内不重复问 */
function refreshSetupAi(force) {
    if (!window.ai || typeof window.ai.status !== 'function') {
        if (aiHasKey !== false) { aiHasKey = false; renderSetup(); }
        return;
    }
    const now = Date.now();
    if (!force && now - aiKeyAskedAt < 5000) return;
    aiKeyAskedAt = now;

    window.ai.status().then((s) => {
        const has = Boolean(s && s.hasKey);
        if (has === aiHasKey) return;
        aiHasKey = has;
        renderSetup();
    }).catch(() => {
        if (aiHasKey === null) { aiHasKey = false; renderSetup(); }
    });
}

function setupGoAi() {
    const fab = document.getElementById('ai-fab');
    const panel = document.getElementById('ai-panel');
    // 已经展开就别再点：fab 是 toggle，会把面板关掉
    if (fab && panel && !panel.classList.contains('show')) fab.click();
    setTimeout(() => {
        const k = document.getElementById('ai-key-input');
        if (k) k.focus();
    }, 120);
}

function setupGoExt() {
    const nav = [...document.querySelectorAll('.nav-btn')]
        .find((b) => (b.getAttribute('onclick') || '').includes('tab-module2'));
    switchTab('tab-module2', nav);
    // 这一页有两个折叠块（边界说明、安装步骤）。按标题找，不按顺序取第一条——
    // 以后谁在前面插一个说明，按顺序取就会打开错的那一块
    const d = [...document.querySelectorAll('#tab-module2 details')]
        .find((x) => /开发者模式/.test(x.textContent));
    if (d) d.open = true;
    setTimeout(() => { if (d) d.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 100);
}

function setupGoTimetable() {
    const nav = [...document.querySelectorAll('.nav-btn')]
        .find((b) => (b.getAttribute('onclick') || '').includes('tab-timetable'));
    switchTab('tab-timetable', nav);
    setTimeout(() => {
        const input = document.getElementById('tt-name');
        if (input) { input.scrollIntoView({ block: 'center', behavior: 'smooth' }); input.focus(); }
    }, 120);
}

/** 扩展上报过一条就记下来——主进程只留当天的记录，不能靠 recent() 是否为空判断 */
function markExtSeen() {
    if (Store.settings.extSeen) return;
    Store.settings.extSeen = true;
    Store.save();
    renderSetup();
}

// ===========================================================================
// 「记一次分心」只在专注中可点
//
// 原来点了会弹「只在专注中记录分心」，等于先让人点、再教育他。
// 置灰比弹窗诚实，但必须说明为什么灰——一个不说话的灰按钮
// 和坏掉的按钮长得一样，所以 title 和下面那行小字都写清楚
// ===========================================================================
function syncDistractButtons() {
    document.querySelectorAll('.js-distract').forEach((b) => {
        b.disabled = !isFocusing;
        b.title = isFocusing
            ? '手动记一次分心（自动识别不准、或者你想主动记下来的时候用）'
            : '专注中才能记：现在没在计时，记下来也对不上任何一场';
    });
    const hint = document.getElementById('distract-hint');
    if (hint) hint.style.display = isFocusing ? 'none' : '';
}

function startUptimeTicker() {
    // 专注过程中让"今日已专注"跟着走。1 秒一次没必要：显示的是分钟，
    // 一分钟才变一次，中间那 59 次刷新只是白白重算一遍统计
    setInterval(() => {
        if (!isFocusing) return;
        renderDailyStats();
        renderGoalProgress();
    }, 5000);
}

// ---------------------------------------------------------------------------
// 跨天
//
// 这软件是长期开着的——学完不关电脑是常态。原来没有任何跨天检测，
// 过了零点界面还停在昨天：今日已专注、分心记录、打卡日历、"今日一句"
// 全是旧的，用户以为今天已经学了两小时。每 30 秒看一眼日期，变了才重绘。
// ---------------------------------------------------------------------------
let renderedDay = null;

/** 日期变了就重绘。返回 true 表示这一天确实翻页了。 */
function checkDayRollover() {
    const now = Store.todayKey();
    if (now === renderedDay) return false;
    renderedDay = now;
    renderAll();
    if (typeof showDailyQuote === 'function') showDailyQuote();
    return true;
}

function startDayRolloverWatch() {
    renderedDay = Store.todayKey();
    setInterval(() => {
        checkDayRollover();
        // 和跨天共用这一个心跳：熬夜提醒需要「跨过 23:00 也能弹」，
        // 它自己的去重靠 settings.stayupDay，多调几次是安全的
        checkStayUpLate();
        // Key 是在主进程存的，用户在别处（重装、导入配置）改了这边看不到。
        // 这个心跳顺带问一次，内部有 5 秒节流，不会真的一直发 IPC
        refreshSetupAi();
        // 日程提醒也挂这一个心跳。30 秒的粒度对"提前 10 分钟提醒"够用，
        // 而且不用另起一个 setInterval 去管什么时候清掉
        checkEventReminders();
    }, 30000);
}

/**
 * 这次专注已经过去的完整分钟数。
 * 会话要等结束才写进 sessions，所以进行中的那一场在 statsOfDay 里永远是 0 分钟——
 * 不单独算这一笔，专注 20 分钟时看板仍然显示 0，看起来像没记上。
 */
function liveFocusMinutes() {
    if (!isFocusing || !focusState.totalMs || !focusState.deadline) return 0;
    const startedAt = focusState.deadline - focusState.totalMs;
    return Math.max(0, Math.floor((Date.now() - startedAt) / 60000));
}

// ===========================================================================
// 通用 UI
// ===========================================================================
// ===========================================================================
// 宿主能力接线（快捷键 / 系统主题 / 电源 / 自启）
// ===========================================================================
// 版本与数据目录。拿不到就说拿不到，不留「正在读取…」那种假装在等的话
function loadAbout() {
    const el = document.getElementById('about-line');
    if (!el) return;
    if (!window.host || !window.host.about) { el.textContent = T('版本信息要在打包版里看。'); return; }

    window.host.about().then((a) => {
        if (!a || !a.userData) { el.textContent = T('没读到版本信息。'); return; }
        el.textContent = T('版本 {v}{dev}｜数据目录：{dir}', {
            v: a.version,
            dev: a.packaged ? '' : T('（开发版）'),
            dir: a.userData,
        });
    }).catch(() => { el.textContent = T('没读到版本信息。'); });
}

function openDataDir() {
    if (!window.host || !window.host.openDataDir) return;
    window.host.openDataDir().then((r) => {
        if (r && r.ok === false) showModal(T('打不开数据目录'), `<p>${escapeHTML(r.message || T('系统没让打开'))}</p>
            <p style="font-size:13px;color:var(--ink-2);margin-top:8px;">${T('自己找：设置页上面那行「数据目录」就是完整路径。')}</p>`);
    }).catch(() => { });
}

function setupHost() {
    // 放在守卫之前：没有 host（浏览器里预览）时它自己会写「要在打包版里看」，
    // 否则那行字会永远停在「正在读取版本信息…」
    loadAbout();

    const h = window.host;
    if (!h) return;   // 浏览器里预览时没有这一层，不该报错

    if (h.onHotkeyFocus) h.onHotkeyFocus(onHotkeyFocus);
    if (h.onHotkeyBreak) h.onHotkeyBreak(onHotkeyBreak);

    // 托盘里的「开始 / 暂停 / 继续」和快捷键走同一条逻辑：
    // 没在入定就开一场（会弹确认框选时长），在入定就暂停或继续
    if (h.onTrayToggle) h.onTrayToggle(onHotkeyFocus);
    // 托盘里直接结束本场，不再弹 confirm——点那个菜单项本身就是明确意思。
    // 结束会记成「中断」，和界面上的「提前结束」同一条路径
    if (h.onTrayEnd) h.onTrayEnd(onTrayEndFocus);

    // 注册失败要说出来。Ctrl+Alt+F 和不少输入法/截图工具冲突，
    // 静默失败的结果是用户按了几次没反应，以为功能没做
    if (h.shortcutStatus) {
        h.shortcutStatus().then((st) => {
            const hint = document.getElementById('hotkey-hint');
            if (!hint) return;
            const okF = !!(st && st.focus);
            const okB = !!(st && st.break);
            if (okF && okB) {
                hint.textContent = T('全局快捷键：Ctrl+Alt+F 开始 / 暂停，Ctrl+Alt+B 休息。');
            } else {
                const bad = [!okF ? 'Ctrl+Alt+F' : '', !okB ? 'Ctrl+Alt+B' : ''].filter(Boolean)
                    .join(window.I18N && I18N.isEnglish() ? ', ' : '、');
                hint.textContent = T('{keys} 被其他程序占用了，这一组键暂时无效。其余功能不受影响。', { keys: bad });
            }
            hint.style.color = (okF && okB) ? 'var(--ink-3)' : 'var(--accent)';
        }).catch(() => { });
    }

    // 系统深浅色：只在「跟随系统」档生效，其余档不动
    const onSys = (st) => {
        systemDark = !!(st && st.dark);
        if (dayNightMode() !== 'system') return;
        applyTheme();
        if (window.Charts) Charts.renderAll();
    };
    if (h.systemTheme) h.systemTheme().then(onSys).catch(() => { });
    if (h.onSystemTheme) h.onSystemTheme(onSys);

    // 点窗口 × 时主进程拦下关闭，交给页面问一句。不订阅的话窗口就关不上了
    // （主进程那边已经 preventDefault，等这个回话）
    if (h.onAskClose) h.onAskClose(() => askCloseChoice());

    // 拔电源：一天只提醒一次，不重复喊
    if (h.onBattery) {
        h.onBattery(() => {
            if (Store.settings.batteryWarn === false) return;
            if (Store.settings.batteryNotified === Store.todayKey()) return;
            Store.settings.batteryNotified = Store.todayKey();
            Store.save();
            speak('已切换到电池供电，注意省电。');
        });
    }

    // 自启状态以系统注册表为准，不以设置里的字段为准
    if (h.autostartStatus) {
        h.autostartStatus().then((r) => {
            const el = document.getElementById('set-autostart');
            if (!el) return;
            if (r && r.ok) {
                el.checked = !!r.enabled;
            } else if (r && r.reason === 'dev') {
                el.checked = false;
                el.disabled = true;
                const tip = el.parentElement;
                if (tip) tip.title = T('开发模式下不写系统注册表，打包成 exe 后才生效');
            }
        }).catch(() => { });
    }

    if (h.setContentProtection && Store.settings.contentProtect) h.setContentProtection(true);
}

function onHotkeyFocus() {
    if (isFocusing) togglePause();
    else startPomodoro();
}

function onHotkeyBreak() {
    if (isFocusing) return;         // 专注中按 B 不该把这一场打断
    startBreak(Store.settings.breakMin || 5);
}

/** 托盘里点了「结束本场入定」。已经是中断路径，不再问一次 */
function onTrayEndFocus() {
    if (!isFocusing) return;
    finishPomodoro(true);
}

// ---------------------------------------------------------------------------
// 托盘状态同步
//
// 主进程不知道这一场还剩多久（计时在页面里），菜单和 tooltip 上的文字
// 全靠这里报。不报的话托盘永远写着「未开始入定」，用户会以为计时停了。
//
// 4 秒一次足够：托盘菜单要弹出来才渲染，tooltip 也没人盯着看秒数。
// 每秒都发一次 IPC 是纯浪费
// ---------------------------------------------------------------------------
let lastFocusReport = 0;

function reportFocusState(force) {
    const h = window.host;
    if (!h || typeof h.setFocusState !== 'function') return;

    const now = Date.now();
    if (!force && now - lastFocusReport < 4000) return;
    lastFocusReport = now;

    let left = '';
    if (isFocusing && focusState) {
        const ms = focusState.paused
            ? focusState.remainMs
            : Math.max(0, focusState.deadline - Date.now());
        left = `${Math.floor(ms / 60000)}:${pad(Math.floor((ms % 60000) / 1000))}`;
    }

    h.setFocusState({
        focusing: !!isFocusing,
        paused: !!(focusState && focusState.paused),
        task: (focusState && focusState.task) || '',
        left,
    }).catch(() => { });
}

/**
 * 告诉主进程「现在要不要收扩展上报」。
 *
 * 只在真正入定时开。暂停也关——暂停的语义是「这一场不算」，
 * 那段时间你在浏览器里干什么，既不计分心也不该被记下来。
 */
function syncWebWatch(on) {
    if (window.webSentinel && typeof window.webSentinel.setFocus === 'function') {
        window.webSentinel.setFocus(!!on).catch(() => { });
    }
}

// 沉浸模式：只留番茄钟。答辩现场第一眼看的往往是这一屏，
// 但它必须能退出去——退出按钮固定在右上角，Esc 也能退
function toggleImmersive(force) {
    const on = typeof force === 'boolean'
        ? force
        : !document.body.classList.contains('is-immersive');

    document.body.classList.toggle('is-immersive', on);
    const btn = document.getElementById('immersive-exit');
    if (btn) btn.style.display = on ? 'block' : 'none';

    // 沉浸时不保证当前就在模块一，先切过去，否则整页会是空白
    if (on) {
        const nav = [...document.querySelectorAll('.nav-btn')].find((b) =>
            (b.getAttribute('onclick') || '').includes('tab-module1'));
        switchTab('tab-module1', nav);
        syncImmersiveTask();
    } else if (window.Charts) {
        // 退出后图表容器才重新有尺寸，补一次重绘，不然会是空白块
        Charts.renderAll();
    }
}

/**
 * 沉浸屏顶上的那句「这一场做什么」。
 * 全屏之后整屏只有一个环，看不出在为什么坐着——写一行任务名就够。
 * 没有目标时退回一句通用提示，不能留空。
 */
function syncImmersiveTask() {
    const box = document.getElementById('immersive-task');
    if (!box) return;
    // 待机时这里写"还没有开始"就太白占一行了——下面那行提示已经在说
    // "点圆盘开始"，两句是一个意思。改成今天已经坐了多少分钟，
    // 全屏这一屏至少有一件关于今天的事实。
    let main;
    let sub;
    if (isFocusing) {
        main = focusState.task || '静心修习';
        sub = `剩余 ${Math.ceil(Math.max(0, focusState.deadline - Date.now()) / 60000)} 分钟`;
    } else {
        const mins = Store.statsOfDay(Store.todayKey()).minutes;
        main = mins > 0 ? `今天已专注 ${mins} 分钟` : '还没有开始';
        sub = Store.data.streak.days > 0 ? `连续 ${Store.data.streak.days} 天` : '点圆盘开始一场专注';
    }
    box.innerHTML = `${escapeHTML(main)}<small>${escapeHTML(sub)}</small>`;
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('is-immersive')) {
        toggleImmersive(false);
    }
});

function switchTab(tabId, btn) {
    document.querySelectorAll('.tab-pane').forEach((el) => el.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach((el) => el.classList.remove('active'));
    const pane = document.getElementById(tabId);
    if (pane) pane.classList.add('active');
    if (btn) btn.classList.add('active');

    // 图表在隐藏容器里初始化会得到 0 宽度，切回来必须重算
    if (window.Charts) setTimeout(Charts.resizeAll, 60);
}

function showModal(title, body) {
    document.getElementById('modal-title').innerText = title;
    document.getElementById('modal-body').innerHTML = body;
    // 上一次可能已经把默认的「我知道了」搬进 .modal-actions 里，
    // 而那一行是 #modal-body 的子节点，刚才那句 innerHTML 连按钮一起清掉了。
    // 不补回来，第二次打开的弹窗就只剩主动作、关不掉
    ensureModalCloseButton();
    document.getElementById('global-modal').style.display = 'flex';
}
function closeModal() { document.getElementById('global-modal').style.display = 'none'; }

/** 弹窗底下那个默认的「我知道了」。保证任何时候有且只有一个 */
function ensureModalCloseButton() {
    const content = document.querySelector('#global-modal .modal-content');
    if (!content) return null;

    let base = content.querySelector(':scope > button');
    if (!base) {
        base = document.createElement('button');
        content.appendChild(base);
    }
    base.className = 'btn-red';
    base.textContent = T('我知道了');
    base.onclick = closeModal;
    base.style.marginLeft = '0';
    return base;
}

/**
 * 弹窗底部的按钮行：主动作在前，默认的「我知道了」降级成次要按钮、排在后面。
 *
 * 原来是 appendChild 到 #modal-body 里再加 margin-left:10px——两个按钮
 * 一上一下，还因为那个外边距各自偏了半格，看着像没对齐。主动作和关闭
 * 必须并排：并排是在说"二选一"，上下堆着是在说"两步"。
 */
function modalActions() {
    const btns = [...arguments];
    const body = document.getElementById('modal-body');
    if (!body) return null;

    const base = ensureModalCloseButton();

    const row = document.createElement('div');
    row.className = 'modal-actions';
    btns.forEach((b) => { if (b) row.appendChild(b); });

    if (btns.length && base) {
        // 有主动作时，关闭按钮就不再是"红按钮"——两个同等红按钮会让人
        // 以为都得点
        base.className = '';
    }
    if (base) row.appendChild(base);
    body.appendChild(row);
    return row;
}

// ---------------------------------------------------------------------------
// 彻底退出
//
// 点 × 是「收进托盘」——正在专注的人最常做的动作是让它别挡着，不是不用了。
// 但真要关掉时，原来的路只有「右键托盘图标 → 退出」，那个图标混在微信、QQ
// 一堆图标里，找它本身就是一道门槛。这里给一个直路。
//
// 不做二次确认：这个按钮已经是一次明确的决定，再问一遍等于把「点两次」
// 原样搬进来。只在有专注在跑的时候拦一下——那一次拦截是有代价的，
// 不是流程洁癖。
// ---------------------------------------------------------------------------
function quitAppNow() {
    if (window.host && typeof window.host.quit === 'function') {
        window.host.quit();
        return;
    }
    window.close();   // 没有主进程（浏览器里预览）时的兜底
}

/** 只收起窗口。设置页那个「收进托盘」和关闭询问里的主动作都走这里 */
function hideToTray() {
    if (window.host && typeof window.host.hide === 'function') window.host.hide();
}

/** 带着一场没结束的专注退出：先按中断入账，再走 */
function quitWithRunningSession() {
    if (isFocusing && focusState.sessionId) {
        // 主动退出不是崩溃。留给下次启动的僵尸回收，会记成「异常退出」，
        // 那一条看起来像应用坏了，其实只是人点了退出
        const left = focusState.paused
            ? focusState.remainMs
            : Math.max(0, focusState.deadline - Date.now());
        const minutes = Math.floor(Math.max(0, focusState.totalMs - left) / 60000);
        try {
            Store.endSession(focusState.sessionId, { minutes, aborted: true, reason: '退出应用' });
            Store.save();
        } catch (e) { /* 记不上也得让它退，不能卡在这儿 */ }
    }
    if (focusState.timer) { clearInterval(focusState.timer); focusState.timer = null; }
    isFocusing = false;
    quitAppNow();
}

function askQuitApp() {
    if (!isFocusing) { quitAppNow(); return; }

    const left = focusState.paused
        ? focusState.remainMs
        : Math.max(0, focusState.deadline - Date.now());
    const done = Math.max(0, Math.floor((focusState.totalMs - left) / 60000));

    showModal(T('这一场还在计时'), `
        <p>${T('已经坐了 {n} 分钟。现在退出，这一场会记为中断', { n: `<b>${done}</b>` })}${T(done > 0 ? '，时长照样记进统计' : '，不足 1 分钟不计时长')}。</p>
        <p style="font-size:13px;color:var(--ink-3);margin-top:10px;">${T('如果只是想让它别挡着，选「后台运行」就好，计时不会停。')}</p>`);

    const keep = document.createElement('button');
    keep.className = 'mini-btn';
    keep.textContent = T('后台运行');
    keep.onclick = () => {
        closeModal();
        if (window.host && typeof window.host.hide === 'function') window.host.hide();
        else window.close();
    };

    const go = document.createElement('button');
    go.className = 'btn-red';
    go.textContent = T('结束并退出');
    go.onclick = () => { closeModal(); quitWithRunningSession(); };

    modalActions(keep, go);
}

/**
 * 点窗口 × 之后的那一问：后台运行，还是退出。
 *
 * 为什么要有这一问：点 × 是下意识的动作。原来直接收进托盘，用户会以为
 * 已经关掉了，下次要用时双击图标又冒出来，看起来像软件关不掉；直接退出
 * 又会把正在计时的一场掐断。把两条路摆出来，让他自己选一次。
 *
 * 主动作是「后台运行」不是「退出」：这个框的出现时机是"他想让窗口消失"，
 * 多数人点完就去干别的了，退出是少数派。把退出做成大红按钮，等于
 * 用一个高频手势去触发低频操作。
 */
function askCloseChoice() {
    const running = Boolean(isFocusing && focusState.sessionId);
    const left = running
        ? (focusState.paused ? focusState.remainMs : Math.max(0, focusState.deadline - Date.now()))
        : 0;
    const done = running ? Math.max(0, Math.floor((focusState.totalMs - left) / 60000)) : 0;

    showModal(T('退出，还是留在后台？'), `
        <p>${T('点 × 不等于关掉程序。')}</p>
        <p style="font-size:13px;color:var(--ink-3);margin-top:8px;line-height:1.9;">
            ${T('选「后台运行」，窗口收进托盘，计时和日程提醒都照常跑；选「退出应用」才是真的关掉，托盘图标也会消失。')}</p>
        ${running
            ? `<p style="font-size:13px;color:var(--ink-3);margin-top:8px;">
                   ${done > 0
                       ? T('这一场已经坐了 {n} 分钟，现在退出会记成中断。', { n: `<b>${done}</b>` })
                       : T('这一场刚开始，现在退出会记成中断。')}</p>`
            : ''}`);

    const hide = document.createElement('button');
    hide.className = 'btn-red';
    hide.textContent = T('后台运行');
    hide.onclick = () => {
        closeModal();
        if (window.host && typeof window.host.hide === 'function') window.host.hide();
    };

    const quit = document.createElement('button');
    quit.className = 'mini-btn';
    quit.textContent = running ? T('结束并退出') : T('退出应用');
    quit.onclick = () => {
        closeModal();
        if (running) quitWithRunningSession();
        else quitAppNow();
    };

    const row = modalActions(hide, quit);
    // 默认那个按钮在这个场景里叫「取消」才说得通：它不关窗口，只是把框收起来
    const cancel = row && row.querySelector('button:last-child');
    if (cancel) cancel.textContent = T('取消');
}

/** 从看板的空状态跳到番茄钟。空状态那句「去做一次专注」点了要真的能去 */
function goFocus() {
    const btn = document.querySelectorAll('.nav-btn')[0];
    switchTab('tab-module1', btn);
    setTimeout(() => {
        const w = document.querySelector('.focus-wrapper');
        if (w) w.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 120);
}

/** 跳到课程表页（日程也在那一页）。提醒点了没反应，等于没提醒 */
function goTimetable() {
    const nav = [...document.querySelectorAll('.nav-btn')]
        .find((b) => (b.getAttribute('onclick') || '').includes('tab-timetable'));
    if (nav) switchTab('tab-timetable', nav);
    const card = document.getElementById('event-card');
    if (card) setTimeout(() => card.scrollIntoView({ block: 'start', behavior: 'smooth' }), 120);
}

// ===========================================================================
// 语音播报可用性（缺口清单第 5 条）
//
// speechSynthesis 调的是系统语音包。精简版 Windows / Ghost 系统常常没有中文
// 语音，speak() 不报错、也不出声，用户只会觉得"勾了但没反应"。
// 启动时探测一次，没有中文语音就把开关灰掉并写明原因。
// ===========================================================================
const tts = { checked: false, available: false };

function initTTS() {
    if (!('speechSynthesis' in window)) { finishTTS(false); return; }

    // 关键：getVoices() 第一次调用经常返回空数组（系统还没把列表吐出来）。
    // 所以"没找到中文语音"不能立刻下结论，要重试几次；一旦找到就立刻转为可用。
    let tries = 0;
    const evaluate = () => {
        if (tts.checked) return;
        let voices = [];
        try { voices = window.speechSynthesis.getVoices() || []; } catch (_) { }
        if (voices.some((v) => /^zh/i.test(String(v.lang || '')))) {
            finishTTS(true);
            return;
        }
        tries += 1;
        if (tries >= 8) finishTTS(false);   // 约 2.4 秒仍没有中文语音，判定不可用
    };

    evaluate();
    if (!tts.checked) {
        try { window.speechSynthesis.addEventListener('voiceschanged', evaluate); } catch (_) { }
        const timer = setInterval(() => {
            if (tts.checked) { clearInterval(timer); return; }
            evaluate();
        }, 300);
        setTimeout(() => clearInterval(timer), 2600);
    }
}

function finishTTS(ok) {
    if (tts.checked) return;    // 已经有结论，不再翻案
    tts.checked = true;
    tts.available = ok;
    if (ok) return;

    // 没有中文语音包。滑块留着不动（换一台有语音包的机器就自动恢复），
    // 但必须写清「这一项现在不会响」，否则用户会以为音量坏了。
    //
    // 不把控件 disable：禁用态的滑块长得和「已关闭」几乎一样，
    // 更容易被误读成「我关了语音」。这里用一行红字说明，控件仍可拖
    const hint = document.getElementById('tts-hint');
    if (hint) {
        hint.textContent = T('（本机没有中文语音包，这一项不会响）');
        hint.style.display = '';
    }
    const row = document.getElementById('row-tts-vol');
    if (row) row.classList.add('is-off');
}

function speak(text) {
    // 探测过且确认没有中文语音，就别假装在说话
    if (tts.checked && !tts.available) return;
    if (!('speechSynthesis' in window)) return;

    // 语音有自己的音量。0 就不开口——音量拉到 0 还照说，
    // 用户会以为滑块坏了。也不调用 speechSynthesis：说一句 0 音量的
    // 话仍然要合成一遍，纯属白烧 CPU
    const raw = Number(Store.settings.ttsVolume);
    const vol = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0.7;
    if (vol <= 0) return;

    try {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'zh-CN';
        u.rate = 1.05;
        u.volume = vol;
        window.speechSynthesis.speak(u);
    } catch (_) { }
}

function pad(n) { return String(n).padStart(2, '0'); }

// ===========================================================================
// 番茄钟（真实计时 + 真实监控）
// ===========================================================================

/**
 * 启动一次专注
 * @param {HTMLElement} [element] 圆盘，兼容原来的 onclick="startPomodoro(this)"
 */
// 本次要用的时长。放在模块级，是因为确认框里的胶囊按钮点一下只是改它，
// 真正开始要等用户点「确认入定」——中间隔着一次用户操作，不能提前写进设置。
let pendingMinutes = 25;
// 打开确认框那一刻算出的建议。留着是为了在用户改时长之后重新判断
// 这条建议还该不该挂着——见 syncSuggestVisibility()
let pendingSuggest = null;

/**
 * 按历史完成率给一个时长建议。
 * 少于 10 条记录不给——样本太小时建议等于瞎猜，还会让人以为软件在乱指挥。
 */
function suggestFocusMinutes() {
    // endedAt 为空的是「还没结算」的场次：正在跑的、崩溃没来得及结算的。
    // 它们 aborted 还是 false（startSession 建的时候就写的 false），
    // 算进完成率里会让完成率虚高，建议跟着失真
    const recent = Store.data.sessions
        .filter((s) => s.plannedMin > 0 && s.endedAt)
        .slice(-20);
    if (recent.length < 10) return null;

    const done = recent.filter((s) => !s.aborted);
    const rate = done.length / recent.length;
    const avgPlanned = Math.round(
        recent.reduce((a, s) => a + (s.plannedMin || 25), 0) / recent.length
    );

    if (rate < 0.6) {
        // 建议值 = 平均计划时长往下缩 5 分钟；5 是下限，20 是上限
        // （平均 60 分钟的人被一刀砍到 15，不是在帮他，是把他手里唯一有效的
        //   武器收走；但也不能只缩 5 分钟，那对完成率没有任何影响）
        const min = Math.max(5, Math.min(20, avgPlanned - 5));
        // 已经够短了就别再缩：缩完不比现在短，这建议等于没说
        if (min >= avgPlanned) return null;
        // 文案里必须写清 {avg} 是哪来的。原来这里写「{min} 分钟对现在的你是硬撑」，
        // 而 {min} 填的是 avgPlanned——22 这个数在界面上凭空出现，用户根本不知道
        // 它是「最近 20 场你自己设定的平均」，只会以为软件在乱报一个数字
        return {
            min,
            kind: 'down',
            why: T('最近 {n} 场你平均设 {avg} 分钟，完成率只有 {rate}%；先缩 {gap} 分钟试试', {
                n: recent.length, avg: avgPlanned, rate: Math.round(rate * 100), gap: avgPlanned - min,
            }),
        };
    }
    if (rate > 0.85 && avgPlanned <= 25) {
        return {
            min: 45,
            kind: 'up',
            why: T('最近 {n} 场完成率 {rate}%，还有余力往上加', { n: recent.length, rate: Math.round(rate * 100) }),
        };
    }
    return null;
}

/**
 * 这条建议值不值得说出来。
 *
 * 不看这一眼就会出现「我选了 15，它让我用 17」——他刚刚自己把时长缩下来，
 * 软件却按历史平均劝他往回调，读起来像两个人在拔河。
 * 往上加的建议同理：已经选了 45，就不用再劝「试试 45」。
 */
function shouldShowSuggest(sug, pending) {
    if (!sug || !sug.min) return false;
    return sug.kind === 'up' ? sug.min > pending : sug.min < pending;
}

function startPomodoro(element, opts) {
    if (isFocusing) {
        // 正在专注时再点一次 = 主动中断
        if (confirm(T('正在专注中。要提前结束吗？本次会计为「中断」，不计入连续打卡。'))) {
            finishPomodoro(true);
        }
        return;
    }

    opts = opts || {};
    const cfg = Store.settings;

    // 目标：显式传进来的任务 > 任务树里选中的 > 输入框里的字 > 兜底
    const taskId = opts.taskId || selectedTaskId || null;
    const taskObj = taskId ? Store.data.tasks.find((t) => t.id === taskId) : null;
    const taskInput = document.getElementById('task-input');
    const taskName = (taskObj && taskObj.title)
        || (taskInput && taskInput.value.trim())
        || '静心修习';

    // 时长优先级：调用方指定 > 任务自己的预估 > 上次手动选的 > 设置里的默认 > 25。
    // 「上次手动选的」是 11-22 加的：设置里那个数字只在从没手动选过时才算数，
    // 否则用户每次都点 45、设置里还写着 25，两处数字打架
    const base = Number(opts.minutes)
        || (taskObj && taskObj.estMin)
        || cfg.lastFocusMin
        || cfg.focusMin
        || 30;
    pendingMinutes = Math.max(5, Math.min(120, Math.round(base)));

    // 2026-12-02 按用户要求换成 5 起的一档，原来 15/25/45/60/90 里没有
    // 20 分钟这一档，想坐 20 分钟的人只能在自定义框里打字
    const chips = [5, 10, 15, 20, 30, 45, 60, 90];
    // 旧数据里手动选过 25（老的默认值）的，仍然把它摆出来，不能悄悄改成 30
    if (chips.indexOf(pendingMinutes) === -1) chips.push(pendingMinutes);
    chips.sort((a, b) => a - b);

    const suggest = suggestFocusMinutes();
    pendingSuggest = suggest;
    // 弹窗打开时按当时的时长判断一次；用户改完时长还要再判（syncSuggestVisibility），
    // 否则「我选了 5 分钟，它还在劝我用 17」——那条建议是开窗时算的，不会自己消失
    const suggestHTML = shouldShowSuggest(suggest, pendingMinutes)
        ? `<p id="dur-suggest" style="font-size:12px;color:var(--accent);margin:10px 0 0;line-height:1.8;">
              ${T('建议 {n} 分钟：{why}', { n: `<b>${suggest.min}</b>`, why: suggest.why })}
              <button class="mini-btn" style="margin-left:6px;height:24px;padding:0 8px;"
                  onclick="pickDuration(${suggest.min})">${T('用 {n}', { n: suggest.min })}</button>
           </p>`
        : '';

    showModal(T('入定前确认'), `
        <p style="margin-bottom:6px;">${T('时长')}</p>
        <div class="dur-row" id="dur-row">
            ${chips.map((m) => `<button type="button" class="mini-btn dur-chip${m === pendingMinutes ? ' active' : ''}"
                data-min="${m}" onclick="pickDuration(${m}, this)">${m}</button>`).join('')}
            <input type="number" id="dur-custom" class="dur-custom" min="5" max="120" placeholder="${T('5–120')}"
                   oninput="onDurationCustom(this)" onblur="settleDurationCustom(this)">
        </div>
        <p id="dur-tip" class="dur-tip">${T('自定义 5–120 分钟')}</p>
        ${suggestHTML}
        <p style="margin:14px 0 10px;">${T('本次将专注 {n} 分钟', { n: `<b id="dur-preview">${pendingMinutes}</b>` })}<br>${T('目标：{name}', { name: `<b>${escapeHTML(taskName)}</b>` })}</p>
        <label style="display:flex;gap:8px;align-items:center;font-size:13px;color:var(--ink-2);">
            <input type="checkbox" id="commit-check-tmp"> ${T('我已确认这是此刻最该做的事')}
        </label>
        <p style="font-size:12px;color:var(--ink-3);margin-top:12px;">${T('确认后开始计时。中途切屏会被真实记录，结束时写进复盘。')}</p>
    `);
    const btn = document.createElement('button');
    btn.className = 'btn-red';
    btn.textContent = T('确认入定');
    btn.onclick = () => {
        const tmp = document.getElementById('commit-check-tmp');
        if (!tmp || !tmp.checked) { if (tmp) tmp.focus(); return; }
        // 用键盘直接回车/点确认时，blur 不一定先发生——再结算一次，
        // 免得框里还留着 2 就按 5 开始入定，人却以为是 2
        const custom = document.getElementById('dur-custom');
        if (custom) settleDurationCustom(custom);
        closeModal();
        reallyStart(pendingMinutes, taskName, taskId);
    };
    modalActions(btn);
}

/**
 * 时长变了之后，重判那条建议还该不该挂着。
 *
 * 建议是按「打开弹窗那一刻的时长」算的，用户把时长改成 5 之后，
 * 原来那句「建议 17 分钟」就成了对着干——它不会自己消失。
 */
function syncSuggestVisibility() {
    const el = document.getElementById('dur-suggest');
    if (!el) return;
    el.style.display = shouldShowSuggest(pendingSuggest, pendingMinutes) ? '' : 'none';
}

/** 点时长胶囊：只改待定值和预览，不动设置 */
function pickDuration(m, el) {
    pendingMinutes = Math.max(5, Math.min(120, Math.round(Number(m) || 25)));
    document.querySelectorAll('.dur-chip').forEach((b) => b.classList.remove('active'));
    if (el) el.classList.add('active');
    const custom = document.getElementById('dur-custom');
    if (custom) {
        custom.value = '';
        custom.classList.remove('is-bad');
    }
    const tip = document.getElementById('dur-tip');
    if (tip) { tip.textContent = T('自定义 5–120 分钟'); tip.classList.remove('is-bad'); }
    const prev = document.getElementById('dur-preview');
    if (prev) prev.textContent = pendingMinutes;
    syncSuggestVisibility();
}

/**
 * 自定义输入框：边打边同步预览。
 *
 * 越界不静默夹取——填 2 会按 5 分钟跑，如果界面上一个字不说，用户
 * 以为自己在做 2 分钟。所以这里三件事一起做：预览立刻显示实际会用的值、
 * 输入框标红、下面那行字说清「按 5 分钟算」。真正把数字改掉放到失焦时
 * （settleDurationCustom），否则想打 15 的人刚敲一个 1 就被改成 5。
 */
function onDurationCustom(el) {
    const raw = String(el.value || '').trim();
    const tip = document.getElementById('dur-tip');
    const say = (msg) => {
        if (!tip) return;
        tip.textContent = msg || T('自定义 5–120 分钟');
        tip.classList.toggle('is-bad', !!msg);
        el.classList.toggle('is-bad', !!msg);
    };

    if (raw === '') { say(''); return; }          // 清空了：待定值保持上一个，等他自己填或点胶囊
    const v = parseInt(raw, 10);
    if (!Number.isFinite(v)) { say(T('填 5–120 之间的整数')); return; }

    if (v < 5) say(T('少于 5 分钟，按 5 分钟算'));
    else if (v > 120) say(T('超过 120 分钟，按 120 分钟算'));
    else say('');

    pendingMinutes = Math.max(5, Math.min(120, v));
    document.querySelectorAll('.dur-chip').forEach((b) => b.classList.remove('active'));
    const prev = document.getElementById('dur-preview');
    if (prev) prev.textContent = pendingMinutes;
    syncSuggestVisibility();
}

/**
 * 离开输入框时把越界的值改成实际会用的值。
 *
 * 不这么做的话，框里留着 2、下面写着「本次将专注 5 分钟」，
 * 两个数字同时挂在眼前，用户不知道该信哪个。
 */
function settleDurationCustom(el) {
    const raw = String(el.value || '').trim();
    if (raw === '') return;
    const v = parseInt(raw, 10);
    if (!Number.isFinite(v)) { el.value = ''; onDurationCustom(el); return; }
    const clamped = Math.max(5, Math.min(120, v));
    if (clamped !== v) {
        el.value = String(clamped);
        onDurationCustom(el);   // 回填后再走一遍，提示就跟着复位了
    }
}

function reallyStart(minutes, taskName, taskId) {
    const sid = taskId || selectedTaskId || null;
    const session = Store.startSession({
        taskId: sid,
        task: taskName,
        plannedMin: minutes,
    });

    // 记住这次选的时长，下次点圆盘直接用它。
    // 不这么做的话，用户每次都要在确认框里重新点一遍 45，而设置页那个
    // 「单次专注时长」看着像个入口、实际只在第一次生效——两处对不上
    Store.settings.lastFocusMin = Math.max(5, Math.min(120, Math.round(minutes)));

    isFocusing = true;
    focusState = {
        sessionId: session.id,
        totalMs: minutes * 60 * 1000,
        deadline: Date.now() + minutes * 60 * 1000,
        timer: null,
        task: taskName,
        taskId: sid,
        paused: false,
        pausedAt: 0,
        remainMs: 0,
    };

    Store.data.commitments.push({
        id: Store.uid(),
        sessionId: session.id,
        task: taskName,
        minutes,
        at: new Date().toISOString(),
    });
    Store.save();

    // 真实监控启动
    // 纸面模式：先按上次的选择同步到界面和判定器，再开监控
    applyPaperMode(Store.settings.paperMode);
    Monitor.start(session.id, { onEvent: onFocusDistraction });

    // 从这一刻起才收浏览器扩展的上报。没开始入定时不记录任何网址——
    // 装一次扩展不等于授权它全天记录你上过哪些网站（2026-11-25 用户反馈）
    syncWebWatch(true);
    reportFocusState(true);

    const text = document.getElementById('focus-time-text');
    const circle = document.getElementById('focus-progress-circle');
    if (text) text.innerText = `${minutes}:00`;
    if (circle) circle.style.strokeDashoffset = 0;
    setStatus('专注中', 'var(--accent)');

    // 点上香（第 96-98 项），并进入沉浸模式（第 110 项）
    if (window.Incense) Incense.lit(true);
    document.body.classList.add('is-focusing');
    setFocusActions(true);
    // 沉浸屏那句「这一场做什么」要立刻换成任务名，不能等第一次 tick
    tickFocus._m = Math.round(minutes);
    syncImmersiveTask();

    // 钵声 + 环境音律（第 20 项）。这里一定在用户点击的回调链里，
    // 所以 AudioContext 不会被浏览器的自动播放策略挂起
    if (window.Sound) {
        Sound.chime('in');
        Sound.start();
        syncSoundControls();   // 入定后播放按钮才可用
    }

    tickFocus();
    focusState.timer = setInterval(tickFocus, 250);

    // 专注期间别让屏幕睡掉。失败不影响计时——只是会照常熄屏
    if (window.host && window.host.setAwake) window.host.setAwake(true).catch(() => { });
}

function tickFocus() {
    if (!isFocusing) return;
    if (focusState.paused) return;   // 暂停时画面冻结，不往下烧

    const left = focusState.deadline - Date.now();

    const text = document.getElementById('focus-time-text');
    const circle = document.getElementById('focus-progress-circle');
    const minutes = Math.round(focusState.totalMs / 60000);

    if (left <= 0) {
        finishPomodoro(false);
        return;
    }

    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000);
    if (text) text.innerText = `${m}:${pad(s)}`;
    // 进度环：走完的比例
    if (circle) circle.style.strokeDashoffset = TOTAL_DASH * (left / focusState.totalMs);

    // 沉浸屏上的「剩余 N 分钟」：只在跨分钟那一下改，250ms 一次的
    // 重排没必要，而且 innerHTML 每秒重写四遍会让那段文字选不中
    if (document.body.classList.contains('is-immersive') && m !== tickFocus._m) {
        tickFocus._m = m;
        syncImmersiveTask();
    }

    // 线香随进度往下烧（第 96 项）。250ms 一次，肉眼连续，开销可忽略
    if (window.Incense) Incense.update(1 - left / focusState.totalMs);

    // 托盘上的剩余时间。内部有 4 秒节流，250ms 一次调用不会真的发 IPC
    reportFocusState(false);
}

function finishPomodoro(aborted) {
    if (!isFocusing) return;

    clearPauseAlert();          // 这一场结束了，暂停提醒不该留到下一场
    // AI 的问句同理。记录还在日志里，那两个按钮仍然能点——
    // 结束后还飘一条「算不算」，用户会以为程序卡住了
    clearAiFunBar();
    clearInterval(focusState.timer);
    focusState.timer = null;
    isFocusing = false;

    // 算"实际专注了多久"必须扣掉暂停的时间。
    // 原来用 now - (deadline - totalMs)，一旦暂停过，deadline 被推后过，
    // 这个差就把暂停的几十分钟也算成了专注。
    const leftNow = focusState.paused
        ? focusState.remainMs
        : Math.max(0, focusState.deadline - Date.now());
    const elapsedMs = Math.max(0, focusState.totalMs - leftNow);
    let minutes = aborted
        ? Math.floor(elapsedMs / 60000)
        : Math.round(focusState.totalMs / 60000);

    Monitor.stop();
    // 这一场结束，从此刻起不再收网页上报
    syncWebWatch(false);
    reportFocusState(true);
    // 恢复系统的熄屏策略。放在 Monitor.stop 旁边，结束的每条路径都会走到
    if (window.host && window.host.setAwake) window.host.setAwake(false).catch(() => { });
    const recorded = Store.endSession(focusState.sessionId, { minutes, aborted });
    // 口径可能改了最终值（严苛归零 / 佛系按计划计），弹窗要说记录值，
    // 不能说自己算的那个数——否则界面和 CSV 对不上
    if (recorded && typeof recorded.minutes === 'number') minutes = recorded.minutes;
    focusState.paused = false;
    setFocusActions(false);
    resetSitTimer();      // 这一场坐的时间已经够了，久坐从下一段重新算

    // 纸面模式是「这一场在看纸质资料」，不是长期开关：这一场结束就复位。
    // 不复位的话，下一场在写代码也会静默地只记娱乐/社交，
    // 报告里还显示「今天很专注」——比误报更难发现（旧注释自己写过这个风险）
    if (Store.settings.paperMode) { applyPaperMode(false); Store.save(); }

    const text = document.getElementById('focus-time-text');
    const circle = document.getElementById('focus-progress-circle');
    if (text) text.innerText = T('点击入定');
    if (circle) circle.style.strokeDashoffset = 0;
    setStatus('就绪', 'var(--ink-2)');
    clearWarning();
    syncPaperModeUI();   // 徽标跟着专注状态收起

    // 香灭、退出沉浸、声音淡出（不是硬切成静音，硬切会把耳朵"闪"一下）
    if (window.Incense) Incense.lit(false);
    document.body.classList.remove('is-focusing');
    document.body.classList.remove('is-paused');
    syncImmersiveTask();
    if (window.Sound) { Sound.stop(); Sound.chime('out'); }
    // 播放/暂停按钮跟着闸一起关：出定后再点它应该是灰的
    syncSoundControls();

    renderAll();

    if (aborted) {
        // 中断原因。不选也能关掉——逼着人填表，下一次他就不记中断了。
        lastAbortedSessionId = focusState.sessionId;
        // 不足 1 分钟时别写「已记录 0 分钟」：向下取整只剩 0，读起来像 bug。
        // 直接说明这次不计入，比一个零诚实。
        // 注意用真实专注时长判断，不能用最终记录值——严苛口径会把 20 分钟归零，
        // 那时候说「不到 1 分钟」是撒谎
        const rawMin = Math.floor(elapsedMs / 60000);
        const brief = rawMin < 1;
        const mode = Store.settings.mode || 'normal';
        // 严苛口径下真走了 20 分钟也会被归零，这时候写「记 0 分钟」和第二句
        // 「不计分钟」自相矛盾，读起来还是像 bug。分开说：真没到一分钟 / 到了但按口径不记
        const zeroed = !brief && minutes === 0;
        const modeNote = (!brief && minutes > 0 && mode === 'gentle')
            ? '（佛系口径：中断也按计划时长计入）'
            : '';
        // onclick 里那个中文是存进 reason 字段的值，不能翻——翻了以后
        // 归因统计和历史记录会对不上；按钮上显示的文字才翻
        showModal(T('为什么停下来'), `
            <p>${brief
                ? T('这次不到 1 分钟，不计入统计。')
                : (zeroed
                    ? T('这次走了 {n} 分钟，但按严苛口径，中断的这一场不计分钟，也不计入连续打卡。', { n: rawMin })
                    : T('这次记 {n} 分钟，计为中断，不计入连续打卡。', { n: `<b>${minutes}</b>` }) + T(modeNote))}</p>
            <p style="font-size:13px;color:var(--ink-2);margin:14px 0 10px;">${T('选一个。攒够两周，能看出问题到底在哪。')}</p>
            <div class="btn-group">
                <button type="button" onclick="pickAbortReason('困了')">${T('困了')}</button>
                <button type="button" onclick="pickAbortReason('被打断')">${T('被人打断')}</button>
                <button type="button" onclick="pickAbortReason('不想做')">${T('不想做这件事')}</button>
                <button type="button" onclick="pickAbortReason('计划有变')">${T('计划有变')}</button>
            </div>
            <p style="font-size:12px;color:var(--ink-3);margin-top:14px;">${T('不选也行，直接点「我知道了」。')}</p>
        `);
    } else {
        showModal(T('入定完成'), `
            <p style="font-size:15px;">${T('完成一次 {n} 分钟专注：{task}', { n: `<b>${minutes}</b>`, task: `<b>${escapeHTML(focusState.task)}</b>` })}</p>
            <p style="font-size:13px;color:var(--ink-2);margin-top:10px;">${T('本次分心 {n} 次。', { n: `<b>${countDistractions(focusState.sessionId)}</b>` })}</p>
            <p style="font-size:13px;color:var(--ink-2);margin-top:6px;">${T('连续打卡：{d} 天｜累计：{total} 分钟', { d: `<b>${Store.data.streak.days}</b>`, total: `<b>${Store.level().total}</b>` })}</p>
        `);
        // 设置里有 breakMin，但一直没有入口——专注完只听到一句"休息一下"，
        // 然后人就真的休息到天亮了。给一个直接开始的按钮。
        // 每完成 N 个换成长休息，N 从设置里读，默认 4。
        const s = Store.settings;
        const doneToday = Store.sessionsOfDay(Store.todayKey()).filter((x) => !x.aborted).length;
        const every = Math.max(2, s.longBreakEvery || 4);
        const isLong = doneToday > 0 && doneToday % every === 0;
        const restMin = isLong ? (s.longBreakMin || 15) : (s.breakMin || 5);

        const body = document.getElementById('modal-body');

        // 自定义奖励：到了约定的次数，把用户自己写的那句话还给他。
        // 先于按钮插入——放在按钮下面，会变成"点完休息才看见奖励"
        const reward = checkReward();
        if (reward && body) {
            const p = document.createElement('p');
            p.style.cssText = 'margin-top:14px;padding:10px 12px;border-left:3px solid var(--accent);'
                + 'background:rgba(200,75,49,.06);font-size:13px;line-height:1.8;';
            p.textContent = T('奖励解锁：{name}', { name: reward });
            body.appendChild(p);
        }

        if (isLong && body) {
            const tag = document.createElement('p');
            tag.style.cssText = 'font-size:12px;color:var(--ink-3);margin-top:10px;';
            tag.textContent = T('今天第 {n} 个，来个长一点的。', { n: doneToday });
            body.appendChild(tag);
        }

        // 和「我知道了」并排。原来也是 appendChild，于是「休息」在上、
        // 「我知道了」在下，中间还错开半格——休息按钮本来是最该点的那个，
        // 摆在边上比摆在上边更容易点到
        const restBtn = document.createElement('button');
        restBtn.className = 'mini-btn';
        restBtn.textContent = T('休息 {n} 分钟', { n: restMin });
        restBtn.onclick = () => startBreak(restMin);
        modalActions(restBtn);

        speak(T('入定完成，休息一下。'));
    }
}

// ---------------------------------------------------------------------------
// 休息计时
//
// 刻意做得很轻：不写 sessions、不进统计、不算打卡。
// 它只是把「该起来走走」这件事变成一条看得见的倒计时，
// 免得休息变成刷手机，然后下一轮专注直接从"已经很累"开始。
// ---------------------------------------------------------------------------
let breakTimer = null;

function startBreak(minutes) {
    endBreak();
    closeModal();

    const total = Math.max(1, Math.round(Number(minutes) || 5)) * 60 * 1000;
    const until = Date.now() + total;

    const bar = document.createElement('div');
    bar.id = 'break-bar';
    bar.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);'
        + 'z-index:85;display:flex;align-items:center;gap:12px;padding:10px 16px;border-radius:10px;'
        + 'background:var(--card);border:1px solid var(--line);color:var(--ink-2);'
        + 'font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,.12);';
    bar.innerHTML = '<span>休息中，起来走走。</span>'
        + '<b id="break-left" style="font-variant-numeric:tabular-nums;">--:--</b>'
        + '<button class="mini-btn" style="height:26px;padding:0 8px;" onclick="endBreak()">结束</button>';
    document.body.appendChild(bar);

    const paint = () => {
        const left = Math.max(0, until - Date.now());
        const m = Math.floor(left / 60000);
        const s = Math.floor((left % 60000) / 1000);
        const el = document.getElementById('break-left');
        if (el) el.textContent = m + ':' + pad(s);
        if (left <= 0) {
            endBreak();
            if (window.Sound) Sound.chime('in');
            speak('休息结束，可以开始下一轮了。');
        }
    };
    paint();
    breakTimer = setInterval(paint, 500);
}

function endBreak() {
    if (breakTimer) { clearInterval(breakTimer); breakTimer = null; }
    const bar = document.getElementById('break-bar');
    if (bar) bar.remove();
    resetSitTimer();      // 刚休息完，久坐重新计时
}

// ---------------------------------------------------------------------------
// 久坐提醒
//
// 只在"没在专注、也不在休息"的时候计时。专注时提醒会打断那一场，
// 而专注结束的休息恰好就是起身的时机——所以那里直接重置。
// 只弹一条底部提示，不弹模态框：一次没动就卡住屏幕，那是骚扰不是提醒。
// ---------------------------------------------------------------------------
let sitStart = Date.now();
let sitTimer = null;
// 上一次检查的时刻。用来识别「进程被挂起过」——合盖、休眠、S0 待机时
// setInterval 不走，醒来后第一个 tick 的间隔会远大于 60 秒；
// 而 Date.now() 走的是墙钟，中间那几个小时会被算成「一直坐着」，
// 一睁眼就弹「你已经坐了 480 分钟」
let sitLastTick = Date.now();
const SIT_TICK_GAP_MAX = 180000;

function resetSitTimer() {
    sitStart = Date.now();
}

/**
 * 一次久坐判定，不产生任何界面副作用。返回：
 *   { state: 'slept' }            进程被挂起过，从 0 重算
 *   { state: 'off' | 'focus' | 'break' }  当前不计时（各自把起点刷成此刻）
 *   { state: 'wait', mins }       还没到点
 *   { state: 'tip', mins }        到点，调用方负责弹
 *
 * 判定和弹窗分开，是因为两件事的测试成本差很远：判定可以按任意时刻跑，
 * 弹窗会真的往屏幕上扔东西。分开之后，「睡醒不误报」这类用例才验得了。
 */
function sitTick(now) {
    const gap = now - sitLastTick;
    sitLastTick = now;

    // 醒来第一件事不该是被告知你坐了 8 小时：重置，且这一轮不判
    if (gap > SIT_TICK_GAP_MAX) { sitStart = now; return { state: 'slept' }; }

    const s = Store.settings;
    if (!s.sedentaryWarn) { sitStart = now; return { state: 'off' }; }
    if (isFocusing) { sitStart = now; return { state: 'focus' }; }
    if (document.getElementById('break-bar')) { sitStart = now; return { state: 'break' }; }

    const limit = Math.max(20, s.sedentaryMin || 60);
    const mins = Math.round((now - sitStart) / 60000);
    if (mins < limit) return { state: 'wait', mins };

    sitStart = now;
    return { state: 'tip', mins };
}

function startSedentaryWatch() {
    if (sitTimer) clearInterval(sitTimer);
    sitStart = Date.now();
    sitLastTick = Date.now();
    sitTimer = setInterval(() => {
        const r = sitTick(Date.now());
        if (r.state === 'tip') showSitTip(r.mins);
    }, 60000);
}

function showSitTip(mins) {
    const old = document.getElementById('sit-bar');
    if (old) old.remove();

    // 窗口收进托盘（点 × 就是收进托盘，不是退出）或最小化时，
    // 底部条插在一个看不见的窗口里，等于没提醒——而这恰好是最需要它的场景：
    // 人已经切去别的软件了。那时只有系统通知能落到别的应用上面。
    // 要不要响：这条带默认提示音。分心提醒静音是因为语音在兜底，
    // 久坐提醒没有第二通道，静默通知只会躺在通知中心里没人看
    if (document.visibilityState === 'hidden' && 'Notification' in window) {
        try {
            const n = new Notification('起来走两分钟', {
                body: `已经坐了 ${mins} 分钟。`,
                icon: 'build/icon.png',
                tag: 'focus-sit',        // 同一个 tag，几次提醒不会叠成一堆
            });
            n.onclick = () => {
                if (window.host && window.host.focusWindow) window.host.focusWindow().catch(() => { });
            };
            return;
        } catch (e) {
            // 系统禁了通知就退回底部条，至少窗口打开时能看到
        }
    }

    const bar = document.createElement('div');
    bar.id = 'sit-bar';
    bar.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);'
        + 'z-index:84;display:flex;align-items:center;gap:12px;padding:10px 16px;border-radius:10px;'
        + 'background:var(--card);border:1px solid var(--line);color:var(--ink-2);'
        + 'font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,.12);max-width:520px;';
    bar.innerHTML = `<span>已经坐了 ${mins} 分钟。起来走两分钟。</span>`
        + '<button class="mini-btn" style="height:26px;padding:0 10px;" '
        + 'onclick="this.parentNode.remove();resetSitTimer();">起来了</button>';
    document.body.appendChild(bar);

    setTimeout(() => { if (bar.parentNode) bar.remove(); }, 30000);
}

// 刚中断那一场的 id。用独立变量而不是 focusState.sessionId，
// 因为下一场开始会把它覆盖，而用户可能过一会儿才点原因。
let lastAbortedSessionId = null;

function pickAbortReason(reason) {
    if (lastAbortedSessionId) {
        Store.setSessionReason(lastAbortedSessionId, reason);
        lastAbortedSessionId = null;
    }
    closeModal();
    renderAll();
}

function countDistractions(sessionId) {
    return Store.data.distractions.filter((d) => d.sessionId === sessionId).length;
}

// 分心事件的处理，开始和"恢复"两条路径共用同一个回调，
// 否则暂停一次再继续，监控就哑了。
function onFocusDistraction(ev) {
    renderDistractionLog();
    renderDailyStats();

    // 「AI 判为娱乐，算不算？」——这是唯一需要人回答的一类记录。
    // 先响一声、弹出来，再 return：它 counted=false，下面那些通道一条都不会走
    if (ev && ev.aiPending) {
        notifyAiFun(ev);
        refreshAiFunBar();
        return;
    }

    // 手动记的那一条不打扰。
    //
    // 是用户自己点的「记一次分心」——再响一声提示音、再闪一下窗口、
    // 再弹一句「刚才在 别的地方 待了 1 分钟，回来吧」，等于程序在复述
    // 他刚说完的话。而且 kind=manual 时 app/site 都是空的，
    // 那句话里的地点只能写「别的地方」，纯属噪音。
    if (ev && ev.kind === 'manual') return;

    // 只有「真的走神」才打扰。切到 Word 写笔记、捧着纸质讲义看、导个音频、
    // 把应用最小化——这些都记进日志备查，但不弹窗、不闪红、不说话。
    // 老版本一律弹，用户第一次专注会被弹十几次，结果一定是关掉检测。
    if (!ev || !ev.counted) return;

    // 提示音：轻度和重度都响。
    //
    // 原来只有 heavy 才出声，而 heavy 要等 heavyDistractSec（默认 60 秒），
    // 而且走的是 speechSynthesis——精简版 Windows 常常没有中文语音包，
    // 那条通道本来就是哑的。用户实测「有提示、没声音」就是这个组合造成的。
    // 这首音是本地合成的，不依赖语音包，也不依赖网络。
    //
    // 开关已经并进音量：alert() 自己判 0，这里不再读 notifySound
    if (window.Sound && typeof Sound.alert === 'function') {
        try { Sound.alert(); } catch (e) { /* 没声卡就算了，别的通道还在 */ }
    }

    const heavy = ev.level === 'heavy';
    const mins = Math.max(0, Math.round((ev.seconds || 0) / 60));

    // 通道按「用户看不看得见」分工，不是按响不响分工：
    //   窗口在前台 → 应用内横幅就够，发系统通知反而多余
    //   窗口在后台 → 用户正在浏览器里刷视频，应用内画什么都看不见，
    //                只能靠系统通知和任务栏闪烁
    // 三种通道各自可关，因为它们打扰的程度不同（闪烁最烦，通知最轻）
    if (!document.hasFocus()) {
        if (Store.settings.notifyFlash !== false && window.host && window.host.setFlash) {
            window.host.setFlash(true).catch(() => { });
        }
        if (Store.settings.notifyDesktop !== false) {
            showSystemNotice(ev, heavy);
        }
    }

    if (heavy) {
        // 不再先判开关：speak 里判 ttsVolume，0 直接返回。
        // 两道判断容易走岔——一处改了另一处没改，就会出现「关了还在说」
        speak(mins >= 1 ? `在别处 ${mins} 分钟了，回来吧。` : '走神了，回来吧。');
    }
    flashWarning(ev.level);
    showComeback(ev);
}

// 已经发过系统通知的事件（键 = 事件 id + 级别）。
// 同一条只打扰一次；升级到重度时再发一次，因为那时人还在别处。
// 不设上限的话，一场两小时专注能攒出上百个 id，虽然不至于出事，但没必要
const notifiedEvents = new Set();

/**
 * 系统通知。Windows 上会进通知中心，切回来还能看到——
 * 这是「关了声音也不错过」的主要通道。
 * silent:true 是有意的：声音由语音通道负责，两边都响就成了二重奏。
 */
function showSystemNotice(ev, escalated) {
    if (!('Notification' in window)) return;

    const key = `${ev.id}:${escalated ? 'heavy' : 'light'}`;
    if (notifiedEvents.has(key)) return;
    if (notifiedEvents.size > 200) notifiedEvents.clear();
    notifiedEvents.add(key);

    const secs = Math.round(ev.seconds || 0);
    const dur = secs >= 60 ? `${Math.round(secs / 60)} 分钟` : `${Math.max(1, secs)} 秒`;
    const task = focusState.task ? `「${focusState.task}」` : '刚才那件事';

    let body;
    if (ev.kind === 'idle') {
        body = `已经 ${dur}没碰电脑。回来先把${task}捡起来，做 5 分钟。`;
    } else {
        const where = (ev.app && window.AppRules) ? AppRules.label(ev.app) : '别的地方';
        // 有站名就只说站名。「去了 B站」是用户关心的，
        // 「去了 Chrome · B站」里的 Chrome 不提供任何信息
        const at = ev.site || where;
        body = `在 ${at} 待了 ${dur}。回到${task}，先做 5 分钟就好。`;
    }

    try {
        const n = new Notification(escalated ? '还在别处' : '走神了', {
            body,
            silent: true,
            tag: 'focus-distract-' + ev.id,   // 同一个事件换标题而不是叠两条
            icon: 'build/icon.png',
        });
        // 点通知要真的把窗口叫出来。点了没反应的通知，比不发更让人恼火
        n.onclick = () => {
            if (window.host && window.host.focusWindow) window.host.focusWindow().catch(() => { });
            try { window.focus(); } catch (e) { }
            try { n.close(); } catch (e) { }
        };
    } catch (e) {
        // 系统禁了通知（勿扰模式、组策略）就安静跳过，不影响其他通道
    }
}

// ---------------------------------------------------------------------------
// 暂停 / 继续
//
// 原来只有「开始」和「提前结束」两个动作。去接个电话、宿舍来人聊两句，
// 唯一的出路是记一次中断——数据上留下一条不该有的污点。
// 暂停期间：不计时、不记分心（人都走了，记了也只是噪音）、灯灭一半。
// ---------------------------------------------------------------------------
function togglePause() {
    if (!isFocusing) return;
    if (focusState.paused) resumePomodoro(); else pausePomodoro();
}

function pausePomodoro() {
    if (!isFocusing || focusState.paused) return;
    focusState.remainMs = Math.max(0, focusState.deadline - Date.now());
    focusState.paused = true;
    focusState.pausedAt = Date.now();

    // 暂停期间不监控：这时候的"切窗"不算分心，是正常离开
    Monitor.stop();
    // 暂停也停掉网页采集。暂停的语义是「这一场不算」，那段时间浏览了什么
    // 既不计分心，也没理由留在记录里
    syncWebWatch(false);
    reportFocusState(true);

    const text = document.getElementById('focus-time-text');
    if (text) text.innerText = T('已暂停');
    const circle = document.getElementById('focus-progress-circle');
    if (circle) circle.style.strokeDashoffset = TOTAL_DASH * (focusState.remainMs / focusState.totalMs);

    setStatus('已暂停', 'var(--ink-3)');
    document.body.classList.add('is-paused');
    updatePauseBtn();
    // 停太久要提醒：暂停没有终点，一场停到晚上也不会自己结束
    armPauseAlert();
}

function resumePomodoro() {
    if (!isFocusing || !focusState.paused) return;
    clearPauseAlert();          // 人回来了，把提醒和计时一起撤掉
    focusState.deadline = Date.now() + focusState.remainMs;
    focusState.paused = false;
    focusState.pausedAt = 0;

    applyPaperMode(Store.settings.paperMode);
    Monitor.start(focusState.sessionId, { onEvent: onFocusDistraction });
    syncWebWatch(true);
    reportFocusState(true);

    setStatus('专注中', 'var(--accent)');
    document.body.classList.remove('is-paused');
    updatePauseBtn();
    tickFocus();
}

// ---------------------------------------------------------------------------
// 暂停超时提醒
//
// 暂停是为了「去接个电话」这类正常离开，但它没有终点：一暂停就是一个下午，
// 回来接着跑，实际这一天什么都没记。所以给一道可关的闸——超过 N 分钟提醒一次，
// 而且只提醒一次（催第二遍就变成唠叨）。阈值 0 表示不提醒。
//
// 用独立 interval，不挂在 tickFocus 上：暂停时 tickFocus 第一行就 return，
// 把「暂停中也要走」的逻辑塞进一个专门用来冻结画面的函数里，下一个读的人
// 一定会以为那是 bug。
// ---------------------------------------------------------------------------
let pauseAlertTimer = null;
let pauseAlertFired = false;

function clearPauseAlert() {
    if (pauseAlertTimer) {
        clearInterval(pauseAlertTimer);
        pauseAlertTimer = null;
    }
    pauseAlertFired = false;
    const bar = document.getElementById('pause-alert-bar');
    if (bar) bar.remove();
}

function armPauseAlert() {
    clearPauseAlert();
    const min = Number(Store.settings.pauseAlertMin);
    if (!(min > 0)) return;   // 0 / 非数字 = 不提醒

    // 5 秒一查而不是一次性 setTimeout：系统待机时定时器会被冻住，
    // 唤醒后一次性定时器可能已经过期、也可能被推迟到很久以后。
    // 按 Date.now() 差值判断，休眠多久都算得对
    pauseAlertTimer = setInterval(() => {
        if (!isFocusing || !focusState.paused) { clearPauseAlert(); return; }
        if (pauseAlertFired) return;
        const pausedMs = Date.now() - (focusState.pausedAt || 0);
        if (pausedMs < min * 60000) return;
        pauseAlertFired = true;
        showPauseAlert(Math.round(pausedMs / 60000), min);
    }, 5000);
}

function showPauseAlert(mins, limit) {
    // 系统通知：人不在屏幕前时，这是唯一一定看得见的通道。
    // silent 是有意的——这一条不是警报，是「你还开着这场」的事实
    if (Store.settings.notifyDesktop !== false && 'Notification' in window) {
        try {
            const n = new Notification(T('这一场还停着'), {
                body: T('已经暂停 {n} 分钟（超过你设的 {limit} 分钟）。继续，或者结束这一场。',
                    { n: mins, limit }),
                silent: true,
                tag: 'pause-too-long',
                icon: 'build/icon.png',
            });
            n.onclick = () => {
                if (window.host && window.host.focusWindow) window.host.focusWindow().catch(() => { });
                try { n.close(); } catch (e) { }
            };
        } catch (e) { /* 勿扰模式 / 组策略禁了，静默跳过 */ }
    }

    // 应用内横幅：不自动消失。
    // 这条提醒的动作是二选一，自动消失等于把选项一起收走
    const old = document.getElementById('pause-alert-bar');
    if (old) old.remove();

    const bar = document.createElement('div');
    bar.id = 'pause-alert-bar';
    bar.className = 'pause-alert-bar';
    bar.innerHTML = `<span class="pause-alert-text">${
        T('已经暂停 {n} 分钟', { n: `<b>${mins}</b>` })
    }</span>`
        + `<button type="button" class="mini-btn" onclick="resumePomodoro()">${T('继续')}</button>`
        + `<button type="button" class="mini-btn" onclick="finishPomodoro(true)">${T('结束这一场')}</button>`;
    document.body.appendChild(bar);
}

function updatePauseBtn() {
    const b = document.getElementById('pause-btn');
    if (b) b.textContent = focusState.paused ? T('继续') : T('暂停');
}

/** 专注进行中才显示「暂停 / 结束」这一组按钮 */
function setFocusActions(show) {
    const box = document.getElementById('focus-actions');
    if (!box) return;
    box.style.display = show ? 'flex' : 'none';
    if (show) updatePauseBtn();
    // 「记一次分心」跟着专注状态启用/置灰。两处按钮都由这里同步，
    // 不各写一遍——两处状态不同步比一直可点更让人困惑
    syncDistractButtons();
}

function setStatus(text, color) {
    const el = document.getElementById('status-ai');
    if (el) { el.textContent = T('状态：{s}', { s: T(text) }); el.style.color = color || ''; }
}

// 屏幕边缘泛红（第 102 项）
function flashWarning(level) {
    const mask = document.getElementById('warn-mask');
    if (!mask) return;
    mask.style.opacity = level === 'heavy' ? '1' : '0.5';
    setTimeout(clearWarning, level === 'heavy' ? 2400 : 1000);
}
function clearWarning() {
    const mask = document.getElementById('warn-mask');
    if (mask) mask.style.opacity = '0';
}

// ===========================================================================
// 任务树
// ===========================================================================

// 编辑距离。用来判断"这次输的任务和以前某条是不是同一件事"。
// 只做提示，不替用户合并——猜错一次，用户就不敢再用这个提示了
function editDistance(a, b) {
    const m = a.length;
    const n = b.length;
    if (!m) return n;
    if (!n) return m;

    let prev = new Array(n + 1);
    let cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;

    for (let i = 1; i <= m; i++) {
        cur[0] = i;
        for (let j = 1; j <= n; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        }
        const tmp = prev; prev = cur; cur = tmp;
    }
    return prev[n];
}

function normTitle(s) {
    return String(s || '').toLowerCase()
        .replace(/[\s，。、,.：:；;（）()"'“”‘’《》<>\-—_/\\]/g, '');
}

function similarTask(title) {
    const t = normTitle(title);
    if (t.length < 3) return null;

    let best = null;
    let bestScore = 0;
    for (const task of Store.data.tasks) {
        const u = normTitle(task.title);
        if (u.length < 3) continue;
        const score = 1 - editDistance(t, u) / Math.max(t.length, u.length);
        if (score > bestScore) { bestScore = score; best = task; }
    }
    // 0.62 是试出来的：再低会把「高数作业」和「高数复习」判成同一件，
    // 再高则连「第三章习题」和「第三章习题（二）」都匹配不上
    return bestScore >= 0.62 ? { task: best, score: bestScore } : null;
}

function applySimilarEstimate(newId, oldId) {
    const from = Store.data.tasks.find((x) => x.id === oldId);
    const to = Store.data.tasks.find((x) => x.id === newId);
    if (!from || !to || !from.estMin) return;
    to.estMin = from.estMin;
    Store.save();
    renderTaskTree();
    const box = document.getElementById('ai-result-box');
    if (box) box.textContent = T('已沿用「{title}」的预估：{n} 分钟。', { title: from.title, n: from.estMin });
}

/**
 * 三个按钮（加入任务树 / 一键拆解 / 预估时长）都可能在输入框空着时被点到。
 * 早先三处各写一套：一处语音、两处 alert，话术还不一样。
 * 现在统一成：聚焦输入框 + 在结果框写一行红字——不弹窗，不用再点「知道了」。
 */
function needTaskInput() {
    const input = document.getElementById('task-input');
    if (input) input.focus();
    const box = document.getElementById('ai-result-box');
    if (box) box.innerHTML = '<span style="color:var(--accent);">先在输入框里写一句要做什么，再点这个按钮。</span>';
}

function addTaskFromInput() {
    const input = document.getElementById('task-input');
    const select = document.getElementById('subject-select');
    const title = input ? input.value.trim() : '';
    if (!title) { needTaskInput(); return; }

    const t = Store.addTask({
        title,
        parentId: selectedTaskId || null,
        subject: select ? select.value : 'general',
        // 不传 estMin：他还没估过，界面上就写「未估」。
        // 早先这里塞 settings.focusMin（后来又变成 5 分钟那档），
        // 等于拿"上次坐了多久"冒充"这件事要多久"
    });
    if (input) input.value = '';
    selectedTaskId = null;
    // 他正在往树里加东西，这时候把树收着没道理——加完看不见，
    // 会以为没加上，然后再加一遍
    taskTreeExpanded = true;
    renderTaskTree();

    // 两条提示都写进结果框，不弹窗——用户正在连续录任务，弹窗会打断节奏。
    // 撞车提示在前几版就有；粒度提示是后加的：写下来的任务越模糊，
    // 越没有起手动作，越会一直躺在列表里。
    const hints = [];
    const vague = vagueTaskHint(title);
    if (vague) hints.push(`<div class="task-hint">${vague}</div>`);

    const sim = similarTask(title);
    // 老任务自己也没估过时，这条提示等于教人把一个「空」沿用过来
    if (sim && sim.task.estMin && sim.task.id !== t.id) {
        hints.push(`<div>上次做过类似的：<b>${escapeHTML(sim.task.title)}</b>（预估 ${sim.task.estMin}′）
            <button class="mini-btn" style="margin-left:8px;"
                onclick="applySimilarEstimate('${t.id}','${sim.task.id}')">沿用它的预估</button></div>`);
    }
    const box = document.getElementById('ai-result-box');
    if (hints.length && box) box.innerHTML = hints.join('');
    return t;
}

// ---------------------------------------------------------------------------
// 任务树：件数 / 合计工时 / 收起
//
// 板子上的问题不是「任务太多没法找」，是「写任务很爽，做任务很慢」。
// 入口是一次回车，出口是 25 分钟专注，两边摩擦力差了几个数量级，
// 于是量全灌进来看不见底。这一层不解决动力，只解决两件事：
//   1. 把抽象的「多」变成具体的「今天做不完」——9 条没感觉，4 小时 20 分有感觉；
//   2. 挑了今日三件事之后把其余收起来——屏幕上的待办数 ≈ 今天能做的数。
// 一条都不删，数据全在，只是不同时出现在眼前。
// ---------------------------------------------------------------------------

// 摊开还是收起。不写盘：这是视图状态，重开应用回到「挑了就看今天」的姿态正合适
let taskTreeExpanded = false;

function toggleTaskTree() {
    taskTreeExpanded = !taskTreeExpanded;
    renderTaskTree();
}

/** 分钟数给人看：75 → 1 小时 15 分 */
function fmtMinutes(m) {
    const n = Math.max(0, Math.round(Number(m) || 0));
    if (n < 60) return T('{n} 分', { n });
    const h = Math.floor(n / 60);
    const r = n % 60;
    return T('{h} 小时', { h }) + (r ? ' ' + T('{n} 分', { n: r }) : '');
}

/**
 * 未完成的件数与总工时。
 *
 * 工时不把父子相加：拆解出来的父任务 estMin = 子任务数 × 25（见 commitBreakdown），
 * 父子都算会把同一段时间算两遍，「合计」立刻虚高一倍——而它存在的唯一理由
 * 就是让人信这个数，虚高一次就没人再看了。
 */
function taskStats() {
    const all = Store.data.tasks;
    const open = all.filter((t) => t.status !== 'done');
    const hasChild = new Set(all.filter((t) => t.parentId).map((t) => t.parentId));
    // 只把「估过的」加进去。把未估的按 25 硬凑，合计就变成一个看起来很准、
    // 其实一半是猜的数字——那比直接写「时长未估」更不严谨
    const leaves = open.filter((t) => !hasChild.has(t.id));
    const minutes = leaves.reduce((s, t) => s + (Number(t.estMin) || 0), 0);
    const unknown = leaves.filter((t) => !Number(t.estMin)).length;
    const today = Store.todayKey();
    const doneToday = all.filter((t) => t.status === 'done'
        && t.doneAt && Store.dayKey(t.doneAt) === today).length;
    return { open: open.length, minutes, unknown, doneToday, planned: Store.planIds().length };
}

function renderTaskSummary() {
    const sumEl = document.getElementById('task-summary');
    if (!sumEl) return;
    const st = taskStats();
    if (!st.open) {
        // 全清空时只说一句「今天做了几件」。写「未完成 0 件」是废话
        sumEl.innerHTML = st.doneToday ? `<span>${T('今天完成 {n} 件。', { n: st.doneToday })}</span>` : '';
        return;
    }
    const folded = st.planned > 0 && !taskTreeExpanded;
    const timePart = st.minutes
        ? T('合计 {time}', { time: `<b>${fmtMinutes(st.minutes)}</b>` })
        : T('时长未估');
    sumEl.innerHTML = `<span>${T('未完成 {n} 件', { n: `<b>${st.open}</b>` })} · ${timePart}`
        + (st.doneToday ? `<em>${T('今天完成 {n} 件', { n: st.doneToday })}</em>` : '')
        // 全都未估时只留前面那句「时长未估」，再说一遍「N 件还没估」是废话
        + (st.minutes && st.unknown ? `<em>${T('{n} 件还没估时长', { n: st.unknown })}</em>` : '')
        + `</span>`
        + (st.planned > 0
            ? `<button type="button" class="mini-btn" onclick="toggleTaskTree()">${folded ? T('展开全部') : T('收起来')}</button>`
            : '');
}

function renderTaskTree() {
    const box = document.getElementById('task-tree');
    if (!box) return;

    const tree = Store.taskTree();
    const planIds = Store.planIds();
    const st = taskStats();

    renderTaskSummary();

    if (tree.length === 0) {
        box.innerHTML = '<p class="empty-tip">' + T('还没有任务。上面输入目标，点「加入任务树」或「一键拆解」。') + '</p>';
        return;
    }

    const walk = (nodes) => nodes.map((n) => {
        const done = n.status === 'done';
        const inPlan = planIds.includes(n.id);
        return `
        <div class="task-node" style="margin-left:${n.depth * 20}px;">
            <label class="task-check">
                <input type="checkbox" ${done ? 'checked' : ''} onchange="toggleTask('${n.id}', this.checked)">
                <span class="${done ? 'task-done' : ''}">${escapeHTML(n.title)}</span>
            </label>
            <button type="button" class="task-meta task-est${n.estMin ? '' : ' is-unknown'}"
                    title="${n.estMin ? T('点击改预估时长') : T('点击填预估时长')}"
                    onclick="editTaskEst('${n.id}', this)">${n.estMin ? n.estMin + '′' : T('未估')}</button>
            <span class="task-ops">
                <button type="button" title="以此为目标开始专注" onclick="pickTask('${n.id}')">专注</button>
                <button type="button" class="${inPlan ? 'is-plan' : ''}" title="${inPlan ? '移出今日三件事' : '加入今日三件事'}"
                        onclick="toggleTodayPlan('${n.id}')">${inPlan ? '✓' : '今'}</button>
                <button type="button" title="添加子任务" onclick="setParent('${n.id}')">＋</button>
                <button type="button" title="删除" onclick="deleteTask('${n.id}')">×</button>
            </span>
        </div>${n.children.length ? walk(n.children) : ''}`;
    }).join('');

    // 收起态只画今天挑的那几件——留着它们是因为打勾、开专注都在这里，
    // 全藏起来等于「今天做完了也没法标记」。其余收进一句话。
    if (st.planned > 0 && !taskTreeExpanded) {
        const flat = [];
        const flatten = (nodes) => nodes.forEach((n) => { flat.push(n); flatten(n.children); });
        flatten(tree);
        const mine = planIds
            .map((id) => flat.find((n) => n.id === id))
            .filter(Boolean)
            .map((n) => ({ ...n, depth: 0, children: [] }));
        const rest = Math.max(0, st.open - mine.filter((n) => n.status !== 'done').length);
        box.innerHTML = walk(mine)
            + (rest
                ? `<p class="task-folded-tip">其余 ${rest} 件已收起。今天先把上面这几件做完，剩下的明天再说。</p>`
                : '');
        return;
    }

    box.innerHTML = walk(tree);
}

// 任务行上那个「30′」原来是死数字：只在建任务那一刻写过一次，之后再没有
// 任何入口能改。而它是点「专注」时的默认时长——估错了，就只能每次去圆盘
// 里重新挑一遍，或者干脆把任务删了重加。
//
// 所以就地改：点一下变成输入框，回车或点别处保存，Esc 放弃。不弹窗——
// 这是「顺手修一个数」，弹窗要移视线、要关窗，成本比改数字本身还高。
//
// 提交时不整树重画，只把那个 input 换回按钮 + 单独刷「合计」那一行：
// 整树重画会把用户正要点的那个「专注」按钮换成新节点，鼠标抬起时落在
// 新节点上，这一下点击就丢了。改个数字顺手吃掉一次点击，比不能改更烦。
function makeEstButton(id, minutes) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'task-meta task-est' + (minutes ? '' : ' is-unknown');
    b.title = minutes ? T('点击改预估时长') : T('点击填预估时长');
    b.textContent = minutes ? `${minutes}′` : T('未估');
    b.onclick = () => editTaskEst(id, b);
    return b;
}

function editTaskEst(id, btn) {
    const t = Store.data.tasks.find((x) => x.id === id);
    if (!t || (btn && btn.dataset.editing === '1')) return;

    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'task-est-input';
    input.min = '5';
    input.max = '600';
    input.step = '5';
    input.value = t.estMin ? String(t.estMin) : '';
    input.placeholder = '—';
    input.title = T('5–600 分钟，回车保存；留空表示还没估');
    if (!btn) return;
    btn.dataset.editing = '1';
    btn.replaceWith(input);
    input.focus();
    input.select();

    // 回车会先把焦点挪走，blur 紧跟着来；点别处又会先来一次 pointerdown。
    // 三条路都通到这里来，不用这个开关就会写两遍
    let settled = false;
    const commit = (save) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('pointerdown', away, true);
        const text = String(input.value).trim();
        const raw = Number(text);
        // 不夹取、只认区间：把 3 悄悄改成 5 等于替他决定，他下次还会输 3
        const inRange = text !== '' && raw >= 5 && raw <= 600;
        const cleared = text === '';
        // 清空是明确的意思（「我还没估」），要写回 null；
        // 但没动过就点走时值是原来的，不算清空
        if (save && inRange) Store.updateTask(id, { estMin: Math.round(raw) });
        else if (save && cleared && t.estMin) Store.updateTask(id, { estMin: null });
        const cur = (Store.data.tasks.find((x) => x.id === id) || t).estMin;
        const again = makeEstButton(id, cur);
        if (input.parentNode) input.replaceWith(again);
        renderTaskSummary();
    };
    // blur 在个别环境（离屏窗口、程序化 blur）不派发，点别处这条得自己兜住
    const away = (e) => { if (e.target !== input) commit(true); };
    document.addEventListener('pointerdown', away, true);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(true); }
        else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
    });
    input.addEventListener('blur', () => commit(true));
}

// ---------------------------------------------------------------------------
// 写任务时的粒度提示
//
// 「复习」「整理」「看看」「准备」不是任务，是一个方向：没有起手动作，
// 所以永远不开始，然后在列表里躺一个月。这是「懒于完成」里最容易被
// 误判成性格问题的那一半，其实是任务写错了。
//
// 只提示、不拦。拦会让人烦，烦一次这个功能就永远不会被看见了。
// ---------------------------------------------------------------------------
const VAGUE_START = /^(复习|预习|学习|整理|准备|研究|了解|看看|看一下|看下|读一下|读读|写一下|过一遍|搞一下|弄一下|处理一下|弄一弄|背背|背一下)/;

function vagueTaskHint(title) {
    const t = String(title || '').trim();
    const m = VAGUE_START.exec(t);
    if (!m) return '';
    return `「${escapeHTML(m[1])}」不是一件能开始的事。换成 25 分钟内做得完的动作，`
        + `比如「做第三章 1-5 题」。`;
}

// ---------------------------------------------------------------------------
// 今日三件事
//
// 上限就是三。放宽到五件、十件，它立刻变成一个更小的任务列表，
// 而"今天只做这三件"这个约束本身才是它有用的原因。
// ---------------------------------------------------------------------------
function renderTodayPlan() {
    const box = document.getElementById('today-plan-list');
    if (!box) return;

    const list = Store.planTasks();
    const rows = [];
    for (let i = 0; i < 3; i++) {
        const t = list[i];
        if (t) {
            const done = t.status === 'done';
            rows.push(`<div class="plan-row${done ? ' done' : ''}">
                <span class="plan-no">${i + 1}</span>
                <span class="plan-name${done ? ' task-done' : ''}">${escapeHTML(t.title)}</span>
                <span class="plan-ops">
                    ${done
                        ? '<span class="plan-tag">已完成</span>'
                        : `<button type="button" class="mini-btn" onclick="pickTask('${t.id}')">开始</button>`}
                    <button type="button" class="mini-btn" onclick="removeFromTodayPlan('${t.id}')">移除</button>
                </span>
            </div>`);
        } else {
            rows.push(`<div class="plan-row empty">
                <span class="plan-no">${i + 1}</span>
                <span class="plan-name">空着 —— 在下面任务行点「今」挑一件</span>
            </div>`);
        }
    }
    box.innerHTML = rows.join('');
    renderReviewHint();
}

/**
 * 「今日三件事」下面那一行：还有几件要复习。
 *
 * 单独抽出来是因为两处都要刷：任务列表重画时（renderTodayPlan）、
 * 复习队列变动时（renderReviews）。只在一处刷，点掉一条复习后
 * 上面那行数字还停在旧值。
 */
function renderReviewHint() {
    const hint = document.getElementById('plan-review-hint');
    if (!hint) return;
    const now = Date.now();
    const due = Store.data.reviews.filter(
        (r) => !r.done && (new Date(r.dueAt).getTime() || 0) <= now
    ).length;
    if (due) {
        hint.style.display = '';
        hint.innerHTML = `<span>${T('还有 {n} 件要复习', { n: `<b>${due}</b>` })}</span>`
            + `<button type="button" class="mini-btn" onclick="scrollToReview()">${T('去看看')}</button>`;
    } else {
        hint.style.display = 'none';
        hint.innerHTML = '';
    }
}

/** 从「今日三件事」跳到复习卡。滚过去再闪一下，否则人不知道落在哪 */
function scrollToReview() {
    const card = document.getElementById('review-card');
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('is-flash');
    setTimeout(() => card.classList.remove('is-flash'), 1200);
}

function toggleTodayPlan(taskId) {
    const r = Store.togglePlan(taskId);
    if (r && r.reason === 'full') {
        showModal(T('今天已经三件了'), `
            <p>${T('先把其中一件做完，或者移除一件，再加新的。')}</p>
            <p style="font-size:13px;color:var(--ink-2);margin-top:10px;">
                ${T('三件是上限。再多就不叫「今天要做的事」，只是把一个更长的任务列表起个新名字。')}
            </p>
        `);
        return;
    }
    renderTodayPlan();
    renderTaskTree();
}

function removeFromTodayPlan(taskId) {
    Store.removeFromPlan(taskId);
    renderTodayPlan();
    renderTaskTree();
}

function toggleTask(id, checked) {
    Store.updateTask(id, { status: checked ? 'done' : 'todo' });

    // 复习排期跟着勾选状态走，而且要幂等：
    // 原来每勾一次就 push 一条，勾上→取消→再勾上会留下两条一模一样的复习，
    // 复习面板里同一件事出现两次，用户点掉一个还剩一个。
    const mine = Store.data.reviews.filter((r) => r.taskId === id);
    if (checked) {
        if (!mine.some((r) => !r.done)) {
            Store.data.reviews.push({
                id: Store.uid(),
                taskId: id,
                // 第一次回来是明天。之后的 2 / 4 / 7 / 15 / 30 天由 markReviewed 排
                dueAt: new Date(Date.now() + 86400000).toISOString(),
                done: false,
            });
            Store.save();
            const t = Store.data.tasks.find((x) => x.id === id);
            const name = (t && t.title) || '';
            // 勾完什么反馈都没有，人会以为「复习」是个摆设。这一句是唯一的证据
            toast(T('「{name}」已排入复习 · 明天回来', {
                name: name.length > 14 ? name.slice(0, 14) + '…' : name,
            }));
        }
    } else {
        // 取消完成 = 撤回这条排期，但已经复习过的轮次保留（那是历史）
        Store.data.reviews = Store.data.reviews.filter((r) => !(r.taskId === id && !r.done));
    }

    Store.save();
    renderTaskTree();
    renderGrowth();
    renderReviews();
    renderTodayPlan();
}

function pickTask(id) {
    const t = Store.data.tasks.find((x) => x.id === id);
    if (!t) return;
    selectedTaskId = id;
    const input = document.getElementById('task-input');
    if (input) input.value = t.title;

    // 按钮写的是「以此为目标开始专注」，那就真的开始。
    // 原来只把标题填进输入框，用户还得自己去点圆环——中间那一步毫无理由。
    // 估过的就按预估起；没估过不猜，交给确认框里的默认值（用户在那里还能改）。
    // 猜一个数写回任务更糟：下次他会以为那是自己估的
    const opts = { taskId: id };
    if (t.estMin) opts.minutes = t.estMin;
    startPomodoro(null, opts);
}

function setParent(id) {
    selectedTaskId = id;
    const t = Store.data.tasks.find((x) => x.id === id);
    const input = document.getElementById('task-input');
    if (input) { input.value = ''; input.placeholder = T('输入子任务，回车加入「{name}」', { name: t.title }); input.focus(); }
}

function deleteTask(id) {
    if (!confirm(T('删除这个任务及其所有子任务？'))) return;
    Store.removeTask(id);
    if (selectedTaskId === id) selectedTaskId = null;
    renderTaskTree();
}

// AI 拆解：只把结果摊开给他看，写不写进任务树由他点。
//
// 2026-11-26 改手动。原来解析完就自动 addTask，问题是：
//   ① 模型偶尔把步骤写成一长串（"撰写论文初稿，完成3000字"），
//      自动写进去他就得手动一条条删；
//   ② 同一个目标点两次「一键拆解」，任务树里就多一整棵重复的子树；
//   ③ 拆出来的步骤经常不是他想要的那种分法，先看一眼再决定更省事。
// 代价是多一次点击，换来的是任务树里不会出现他没同意过的任务。
let pendingBreakdown = null;   // { title, subject, steps }

async function aiBreakdown() {
    const input = document.getElementById('task-input');
    const box = document.getElementById('ai-result-box');
    const select = document.getElementById('subject-select');
    const val = input ? input.value.trim() : '';
    if (!val) { needTaskInput(); return; }

    if (box) box.innerHTML = '推演中…';
    pendingBreakdown = null;       // 新一轮推演，上一轮没提交的结果作废
    try {
        const subject = select ? select.value : 'general';
        // 说话方式从设置里读，和「先生」聊天同一份。2026-11-25 之前
        // 这里直接裸拼 PROMPT_BREAKDOWN，五档在拆解这边等于不存在
        const styleId = (typeof promptStyleId === 'function')
            ? promptStyleId(Store.settings)
            : 'coach';
        const prompt = (typeof buildBreakdownPrompt === 'function')
            ? buildBreakdownPrompt(subject, styleId)
            : PROMPT_BREAKDOWN;

        // 用户那句话原样丢进去，模型会当成命令去执行（"写一篇论文"→ 真写一篇）。
        // 包一层引号 + "把目标拆开"，把命令变成被引用的目标，实测差别很大
        const text = await askAI(prompt, `把下面这个目标拆开：「${val}」`);
        const parsed = (typeof parseBreakdown === 'function')
            ? parseBreakdown(text)
            : { judge: '', steps: [], usedMarker: false };

        if (parsed.steps.length > 0) {
            pendingBreakdown = { title: val, subject, steps: parsed.steps.slice() };
            if (box) box.innerHTML = breakdownHTML(parsed) + breakdownCommitHTML(parsed.steps.length);
        } else if (box) {
            box.innerHTML = breakdownHTML(parsed)
                + `<p style="color:var(--accent);font-size:12px;margin-top:8px;">模型这次没按「每步一行、数字开头」输出，所以没有可加入的步骤。上面的内容可以手动加。</p>`;
        }
    } catch (e) {
        if (box) box.innerHTML = formatAIError(e);
    }
}

/** 结果框底部那一条：加入任务树的按钮 + 一句说明 */
function breakdownCommitHTML(n) {
    return `<div class="bd-commit">
        <button class="mini-btn" onclick="commitBreakdown()">加入任务树（${n} 条）</button>
        <span>看一遍再决定。不点这里不会往任务树写任何东西。</span>
    </div>`;
}

/** 点了才写。写的是"上一次拆的那一份"，不是输入框里现在的内容 */
function commitBreakdown() {
    const p = pendingBreakdown;
    if (!p || !p.steps.length) return;

    // 拆出来的步骤只有标题，模型没给每条要多久。原来一律写 25，
    // 八条步骤就凭空出现「合计 3 小时 20 分」——那是编的，不是估的
    const parent = Store.addTask({ title: p.title, subject: p.subject });
    p.steps.forEach((l) => Store.addTask({ title: l, parentId: parent.id, subject: p.subject }));
    // 一次进来 1 父 + N 子，收着看不到等于白加
    taskTreeExpanded = true;
    renderTaskTree();

    const n = p.steps.length;
    pendingBreakdown = null;
    const box = document.getElementById('ai-result-box');
    if (box) {
        const bar = box.querySelector('.bd-commit');
        if (bar) {
            bar.innerHTML = `<span style="color:#2f7a56;">已加入任务树：${n} 条，见下方的「任务树」，想改标题直接点任务行。</span>`;
        }
    }
}

/**
 * 把拆解结果画成两段：判断段灰底、步骤段带编号。
 *
 * 分两段不只是好看。判断段是给人读的，步骤段是会进任务树的——
 * 混在一起时用户会以为"难点在哪"那几句也是任务，回头发现任务树没多出来，
 * 就以为功能坏了。
 */
function breakdownHTML(parsed) {
    const judge = String(parsed && parsed.judge || '').trim();
    const steps = (parsed && parsed.steps) || [];

    let html = '';
    if (judge) {
        html += `<div class="bd-judge">${formatAIReply(judge)}</div>`;
    }
    if (steps.length > 0) {
        const li = steps.map((s, i) => `<li><b>${i + 1}.</b> ${escapeHTML(s)}</li>`).join('');
        html += `<ol class="bd-steps" style="list-style:none;padding-left:0;margin:10px 0 0;">${li}</ol>`;
    }
    if (!judge && steps.length === 0) {
        html = '模型返回了空内容，换个说法再试一次。';
    }
    return html;
}

// 「预估时长」原来只把模型那段话弹出来就完了：它给出的数字落不到任何地方，
// 看完还得自己去圆盘里重挑一遍。这里补最后一步——把回答里的分钟数认出来，
// 输入框里正好是树上某条任务的名字时，给一个「记到这条」的按钮。
function parseEstimatedMinutes(text) {
    const m = String(text || '').match(/(\d{1,3})\s*(?:分钟|分|min|′|')/i);
    if (!m) return null;
    const n = Math.round(Number(m[1]));
    return n >= 5 && n <= 600 ? n : null;
}

function findTaskByTitle(title) {
    const key = String(title || '').trim();
    if (!key) return null;
    const hits = (Store.data.tasks || []).filter((t) => String(t.title || '').trim() === key);
    // 两条同名就不猜是哪一条——宁可让他去任务行上点那个数字
    return hits.length === 1 ? hits[0] : null;
}

function applyEstimate(id, mins) {
    const t = Store.updateTask(id, { estMin: mins });
    closeModal();
    renderTaskTree();
    const box = document.getElementById('ai-result-box');
    if (box && t) box.innerHTML = `<div class="task-hint">${T('「{name}」的预估改成 {n} 分钟。点「专注」就按这个时长开始。', { name: escapeHTML(t.title), n: mins })}</div>`;
}

async function aiEstimate() {
    const input = document.getElementById('task-input');
    const val = input ? input.value.trim() : '';
    if (!val) { needTaskInput(); return; }
    showModal(T('预估时长'), T('正在估算…'));
    try {
        const text = await aiEstimateTask(val);
        const mins = parseEstimatedMinutes(text);
        const target = findTaskByTitle(val);
        let extra = '';
        if (mins && target) {
            extra = `<div style="margin-top:12px;"><button class="mini-btn"
                onclick="applyEstimate('${target.id}', ${mins})">${T('记到「{name}」：{n}′', { name: escapeHTML(target.title), n: mins })}</button></div>`;
        } else if (mins) {
            extra = `<div style="margin-top:12px;font-size:12px;color:var(--ink-3);">${T('把这条加进任务树，就能把这个数记上去。')}</div>`;
        }
        showModal(T('预估时长'), formatAIReply(text) + extra);
    } catch (e) {
        showModal(T('预估时长'), formatAIError(e));
    }
}

// 分心回来的一句话（赛题"被打断后快速恢复状态"）
//
// 为什么不用模型：这句话必须断网、没填 Key 时也能出现；而它需要的信息
// （去了哪、待了多久、当前任务）本来就都在手上，问模型只是绕远路。
// 真要个性化，那是下一步的事，不该拿"必须联网"换一句寒暄。
function showComeback(ev) {
    if (!ev || !ev.counted) return;

    // 轻度也出条，只是更短更淡。原来只有重度才出——
    // 而重度在 11-22 之前从来没产生过，这条横幅等于不存在
    const heavy = ev.level === 'heavy';

    const old = document.getElementById('comeback-bar');
    if (old) old.remove();

    const mins = Math.max(1, Math.round((ev.seconds || 0) / 60));
    const task = focusState.task ? `「${focusState.task}」` : '刚才那件事';

    // 空闲和切窗是两种事：人没动，不是"去了别的地方"。
    // 原来一律按切窗的文案写，会显示「刚才在 别的地方 待了 3 分钟」——
    // 明明哪儿也没去，读起来像程序在瞎猜
    const line = ev.kind === 'idle'
        ? `你离开电脑 ${mins} 分钟。回来了，先把 ${escapeHTML(task)} 捡起来，做 5 分钟。`
        : (() => {
            const where = (ev.app && window.AppRules) ? AppRules.label(ev.app) : '别的地方';
            const at = ev.site || where;
            return `刚才在 <b>${escapeHTML(at)}</b> 待了 ${mins} 分钟。`
                + `回到 ${escapeHTML(task)}，先做 5 分钟就好。`;
        })();

    const bar = document.createElement('div');
    bar.id = 'comeback-bar';
    bar.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);'
        + 'z-index:80;max-width:460px;padding:12px 16px;border-radius:8px;'
        + 'background:var(--card);border:1px solid var(--line);color:var(--ink-2);'
        + 'font-size:13px;line-height:1.7;box-shadow:0 6px 20px rgba(0,0,0,.12);';
    bar.innerHTML = line;
    document.body.appendChild(bar);

    setTimeout(() => { if (bar.parentNode) bar.remove(); }, heavy ? 12000 : 5000);
}

// 打断后复原卡（第 16 项）：显示的是真实的上一个任务
/**
 * 打断后复原：把「上一次专注的那件事」递回来。
 *
 * 取最近一条有任务的会话，不管它是完成还是中断——
 * 早先只找 !aborted 的，结果用户正是被打断之后点这个按钮，
 * 卡片却把上上一次「已经做完的」摆出来，跟要他接着做的事不是一件。
 */
function showRestoreCard() {
    // 按开始时间取，不按数组顺序：导入合并进来的记录可能插在中间
    const last = Store.data.sessions
        .filter((s) => s.task)
        .sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0))[0] || null;
    const name = last ? last.task : '（还没有开始过专注）';
    const box = document.getElementById('restore-task-name');
    if (box) box.innerText = name;
    const modal = document.getElementById('restore-modal');
    if (modal) modal.style.display = 'flex';
}

// ===========================================================================
// 情绪与陪伴
// ===========================================================================
async function sendChat() {
    const input = document.getElementById('chat-input');
    const history = document.getElementById('chat-history');
    const text = input ? input.value.trim() : '';
    if (!text) return;

    history.innerHTML += `<p style="text-align:right;color:var(--accent-2);"><b>我：</b>${escapeHTML(text)}</p>`;
    input.value = '';

    const ph = document.createElement('p');
    ph.style.color = 'var(--accent)';
    ph.innerHTML = '<b>先生：</b>…';
    history.appendChild(ph);
    history.scrollTop = history.scrollHeight;

    try {
        const reply = await aiCoachReply(text);
        ph.innerHTML = '<b>先生：</b>' + formatAIReply(reply);
        // 文字情绪分析（第 17 项）：不读取摄像头，只分析文字
        const risk = emotionScore(text);
        if (risk >= 70) {
            ph.innerHTML += `<p style="font-size:12px;color:var(--accent);margin-top:6px;">（文字里焦虑词较多，要不要先做一次 60 秒呼吸？）</p>`;
        }
    } catch (e) {
        ph.innerHTML = '<b>先生：</b>' + formatAIError(e);
    }
    history.scrollTop = history.scrollHeight;
}

// 极简情绪打分：只数关键词，不做任何"识别"。分数是启发式，不是结论。
const ANXIOUS_WORDS = ['焦虑', '慌', '崩', '来不及', '废了', '完了', '睡不着', '烦', '怕', '压力', '不想活', '绝望', '累死'];
function emotionScore(text) {
    const hit = ANXIOUS_WORDS.filter((w) => text.includes(w)).length;
    return Math.min(100, hit * 25);
}

function analyzeEmotion() {
    const input = document.getElementById('chat-input');
    const text = input ? input.value.trim() : '';
    if (!text) { showModal(T('情绪自查'), T('先在下面输入框写一句此刻的感受。')); return; }
    const score = emotionScore(text);
    const tips = score >= 75
        ? T('文字里出现了较多高强度词。建议：立刻离开屏幕 5 分钟，做 4-7-8 呼吸。如果持续两周情绪低落，找学校心理中心聊聊，这比自己扛有效。')
        : score >= 50
            ? T('有些压力信号。建议：把当前任务拆到小得不可能失败的程度，先做 5 分钟。')
            : score >= 25
                ? T('轻度紧张，正常范围。建议：先做一次 60 秒呼吸再开始。')
                : T('没检测到明显压力词。可以开始了。');
    showModal(T('情绪自查'), `
        <p>${T('文字压力指数：{n} / 100', { n: `<b style="color:var(--accent);">${score}</b>` })}</p>
        <p style="font-size:12px;color:var(--ink-3);margin:8px 0;">${T('（基于关键词计数，不涉及摄像头或语音，不是医学诊断）')}</p>
        <p style="margin-top:12px;">${tips}</p>
    `);
}

// 呼吸引导：4 轮 4-4-6，随时可退出。
// 三个坑都在这一版修掉了：
//   1. 原来用递归 setTimeout 但没留句柄 —— 退出不了，只能等它自己跑完；
//   2. 原来重复点按钮会叠出两条并行的计时链，两边抢着改同一个圆圈；
//   3. 原来 delay 写的是 `step === 2 ? 6000 : 4000`，可 step 在呼气分支里
//      已经被重置成 0，呼气实际只给 4 秒，而文字写的是 6 秒。
let breathTimer = null;
let breathRound = 0;

function stopBreathing() {
    if (breathTimer) {
        clearTimeout(breathTimer);
        breathTimer = null;
    }
    breathRound = 0;

    const box = document.getElementById('breath-box');
    const c = document.getElementById('breath-circle');
    const t = document.getElementById('breath-text');
    if (box) box.style.display = 'none';
    if (c) {
        c.style.transition = 'transform .4s ease, background-color .4s ease';
        c.style.transform = 'scale(1)';
        c.style.backgroundColor = 'var(--accent-3)';
        c.innerText = T('吸气');
    }
    if (t) t.innerText = T('跟随圆圈，慢慢放松...');
}

function startBreathing() {
    const box = document.getElementById('breath-box');
    if (!box) return;
    // 已在跑就先停掉，避免两条计时链并行
    stopBreathing();
    box.style.display = 'block';

    let step = 0;
    const c = document.getElementById('breath-circle');
    const t = document.getElementById('breath-text');

    const run = () => {
        if (breathRound >= 4) {
            t.innerText = T('完成。现在回到你的目标上。');
            c.innerText = T('完成');
            breathTimer = null;
            return;
        }
        let delay;
        if (step === 0) {
            // 吸气：4 秒撑开
            c.style.transition = 'transform 4s ease-in-out, background-color .4s ease';
            c.style.transform = 'scale(1.8)';
            c.style.backgroundColor = 'var(--accent-2)';
            c.innerText = T('吸气');
            t.innerText = T('慢慢吸气 4 秒...');
            step = 1;
            delay = 4000;
        } else if (step === 1) {
            c.innerText = T('憋气');
            t.innerText = T('屏住呼吸 4 秒...');
            step = 2;
            delay = 4000;
        } else {
            // 呼气：6 秒缩回，动画时长跟文字对得上
            c.style.transition = 'transform 6s ease-in-out, background-color .4s ease';
            c.style.transform = 'scale(1)';
            c.style.backgroundColor = 'var(--accent-3)';
            c.innerText = T('呼气');
            t.innerText = T('缓缓呼气 6 秒...');
            step = 0;
            breathRound++;
            delay = 6000;
        }
        breathTimer = setTimeout(run, delay);
    };
    run();
}

// ===========================================================================
// 看板渲染（全部读 Store）
// ===========================================================================
function renderDailyStats() {
    const today = Store.statsOfDay(Store.todayKey());
    const live = liveFocusMinutes();
    const t = document.getElementById('today-focus-time');
    const c = document.getElementById('today-focus-count');
    if (t) t.innerHTML = `${today.minutes + live} <span>分钟</span>`;
    if (c) c.innerHTML = `${today.count} <span>次</span>`;
}

function renderGoalProgress() {
    const bar = document.getElementById('goal-progress-bar');
    const text = document.getElementById('goal-progress-text');
    if (!bar || !text) return;

    const goal = Store.settings.dailyGoalMin || 120;
    const cur = Store.statsOfDay(Store.todayKey()).minutes + liveFocusMinutes();
    const p = Math.min(100, Math.round((cur / goal) * 100));
    bar.style.width = p + '%';
    text.innerText = `${p}%`;
}

function renderBillingDiary() {
    const diary = document.getElementById('billing-diary');
    if (!diary) return;

    const today = Store.sessionsOfDay(Store.todayKey());
    if (today.length === 0) { diary.innerHTML = T('今日暂无修习账单。'); return; }

    const total = today.reduce((a, s) => a + s.minutes, 0);
    const dist = today.reduce((a, s) => a + (s.distractions || 0), 0);
    const st = Store.statsOfDay(Store.todayKey());

    diary.innerHTML = `
        <div>======= ${T('修习账单')} =======</div>
        <div>${T('支出时间：{n} 分钟', { n: total })}</div>
        <div>${T('收入知识：{n} 项', { n: today.length })}</div>
        <div>${T('分心次数：{n} 次', { n: dist })}</div>
        <div>${T('分心频率：{n} 次／小时', { n: st.distractPerHour })}</div>
        <div>------------------------</div>
        ${today.slice(-3).reverse().map((s) => `<div>· ${new Date(s.startedAt || Date.now()).toLocaleTimeString(I18N.isEnglish() ? 'en-US' : 'zh-CN', { hour: '2-digit', minute: '2-digit' })} ${escapeHTML(s.task)}（${s.aborted ? T('中断') : s.minutes + 'm'}）</div>`).join('')}
        <div>========================</div>`;
}

// 高效时段：不看"哪个小时坐得久"，看"哪个小时坐得住"
function renderBestHours() {
    const box = document.getElementById('best-hours');
    if (!box) return;
    const tip = document.getElementById('best-hours-tip');

    const rows = Store.bestFocusHours(3);
    const total = Store.data.sessions.filter((s) => s.startedAt && !s.aborted).length;

    if (rows.length === 0 || total < 3) {
        box.innerHTML = '<p class="empty-tip">' + T('样本还不够。完成 3 次专注后再来看。') + '</p>';
        if (tip) tip.innerText = T('目前有 {n} 次有效专注。', { n: total });
        return;
    }

    box.innerHTML = rows.map((r, i) => {
        const range = `${pad(r.hour)}:00 – ${pad((r.hour + 1) % 24)}:00`;
        const tag = i === 0 ? T('最稳') : T('第 {n}', { n: i + 1 });
        const rate = Math.round(r.abortRate * 100);
        return `<div class="log-row"><span>${tag}</span><span>${range}　${T('{n} 分钟', { n: r.min })} · ${T('中断 {n}%', { n: rate })}</span></div>`;
    }).join('');

    if (!tip) return;
    const best = rows[0];

    // 课表和统计要能对上话。不然会出现"推荐 10:00 是你的黄金时段"，
    // 而那个时间你其实在教三201 上高数——数据没错，建议没用。
    const conflict = Store.todayCourses().find((c) => {
        const h = parseInt(String(c.start || '').split(':')[0], 10);
        return Number.isFinite(h) && h >= best.hour && h <= best.hour + 1;
    });
    const clash = conflict
        ? T(' 今天 {h}:00 前后你有「{name}」，那就换到相邻的空档。', { h: pad(best.hour), name: conflict.name })
        : '';

    if (best.hour >= 0 && best.hour < 6) {
        // 深夜数据好看是常态：安静、没人打扰。但这是拿第二天的注意力换的，
        // 直接推荐"以后都半夜学"是害人，必须把这笔账说清
        tip.innerText = T('数据上 {h} 点最稳，但这是深夜。安静换来的是第二天的注意力，长期账不划算——当应急可以，别当常规作息。', { h: pad(best.hour) });
    } else if (best.abortRate > 0.4) {
        tip.innerText = T('{h} 点开始得最多，但中断率 {rate}%，说明这里只是坐得久，不是坐得住。试试把单次时长压到 15 分钟。', { h: pad(best.hour), rate: Math.round(best.abortRate * 100) });
    } else {
        tip.innerText = T('把最难的那件事排在 {h}:00 前后。这个时段你的完成率最高，别拿它刷手机。{clash}', { h: pad(best.hour), clash });
    }
}

// ---------------------------------------------------------------------------
// 本周复盘
//
// 比的是"上周的同一时刻"，不是"上周整周"。周三打开软件时，
// 拿 3 天去比 7 天，屏幕上永远写着"下降 60%"——这种数字没有信息量，
// 只有伤害。所以口径统一到"从周一起，到此刻为止"。
// ---------------------------------------------------------------------------
function renderWeekReport() {
    const box = document.getElementById('week-report');
    if (!box) return;

    const r = Store.weekReport();
    if (r.isNew) {
        box.innerHTML = '<p class="empty-tip">' + T('这周还没有记录。完成一次专注之后，这里会算出本周与上周同期的对比。') + '</p>';
        return;
    }

    const cur = r.cur;
    const abortPct = cur.count ? Math.round(cur.abortRate * 100) : 0;

    let deltaTxt, deltaCls;
    if (r.deltaPct === null) {
        deltaTxt = T('上周同期没有记录，这是第一次有数据的一周');
        deltaCls = 'flat';
    } else if (r.deltaPct === 0) {
        deltaTxt = T('与上周同期持平');
        deltaCls = 'flat';
    } else if (r.deltaPct > 0) {
        deltaTxt = T('比上周同期多 {n}%', { n: r.deltaPct });
        deltaCls = 'up';
    } else {
        deltaTxt = T('比上周同期少 {n}%', { n: Math.abs(r.deltaPct) });
        deltaCls = 'down';
    }

    const best = cur.bestHour ? `${pad(cur.bestHour.hour)}:00` : '—';

    // 结论只用能解释的事实，不做鼓励。样本太小时先说明样本小
    let note;
    if (cur.count === 0) {
        note = T('本周一次专注都没有。');
    } else if (cur.count < 3) {
        note = T('本周只有 {n} 次记录，不到 3 次，下面的比例先别当真。', { n: cur.count });
    } else if (cur.abortRate >= 0.5) {
        note = T('中断率 {rate}%——一半以上的开始都没走完。下一次把时长砍到 {min} 分钟试试，先把「能完成」这件事找回来。', { rate: abortPct, min: Math.max(10, Math.round(cur.avgMin / 2) || 10) });
    } else if (r.deltaPct !== null && r.deltaPct <= -30) {
        note = T('比上周少了不少。如果是考试周或者课程变多了，这是正常的；如果不是，翻一下分心记录。');
    } else if (cur.bestHour) {
        note = T('你最坐得住的是 {h} 前后。把最难的那件事排在这，比排在你最困的时候管用。', { h: best });
    } else {
        note = T('本周节奏稳定，继续保持。');
    }

    box.innerHTML = `
        <div class="week-head">
            <div class="week-big"><b>${cur.minutes}</b><span>${T('分钟')}</span></div>
            <div class="week-delta ${deltaCls}">${deltaTxt}</div>
        </div>
        <div class="week-grid">
            <div><span>${T('完成次数')}</span><b>${cur.doneCount}</b></div>
            <div><span>${T('中断率')}</span><b>${abortPct}%</b></div>
            <div><span>${T('最长一次')}</span><b>${cur.longest} ${T('分')}</b></div>
            <div><span>${T('最坐得住')}</span><b>${best}</b></div>
        </div>
        <p class="week-note">${escapeHTML(note)}</p>
        <p class="week-foot">${T('统计区间：本周一到现在，{n} 天。对比的是上周同期，不是上周整周。', { n: r.daysPassed })}</p>
    `;
}

// ---------------------------------------------------------------------------
// 课程表
//
// 为什么要让用户自己导入：教务系统没有统一接口，学校之间的页面结构千差万别，
// 逐个学校写爬虫是不可能维护的。但"课表"这个东西结构极其固定——
// 七列、若干节、每格一门课。所以把它做成一张可粘贴的表，比接任何接口都稳。
//
// 导入是覆盖式的：粘贴一张表本来表达的就是"这就是我的全部课程"，
// 如果做成追加，同一份文件粘两次就全是重课。
// ---------------------------------------------------------------------------
const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function parseWeekday(v) {
    const s = String(v == null ? '' : v).trim();
    if (/^[1-7]$/.test(s)) return Number(s);
    const map = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
    const m = /(?:周|星期|礼拜)\s*([一二三四五六日天])/.exec(s);
    if (m) return map[m[1]];
    if (map[s]) return map[s];
    return null;
}

function splitTtLine(line) {
    if (line.indexOf('\t') >= 0) return line.split('\t');
    if (/[,，]/.test(line)) return line.split(/[,，]/);
    return line.split(/\s{2,}/);
}

/**
 * 解析粘贴进来的课表。返回 { list, skipped }。
 * 每行：课程名,星期,开始节,结束节,地点,教师,周次
 * 后四项可省略；节次支持 "1-2" 这种合并写法。
 */
function parseTimetable(text) {
    const list = [];
    const skipped = [];
    String(text || '').split(/\r?\n/).forEach((raw) => {
        const line = raw.trim();
        if (!line) return;
        // 跳过表头和分隔线
        if (/课程(名|名称)?\s*[,，\t]/.test(line) && /(星期|周几|节次)/.test(line)) return;
        if (/^[-=_]{3,}$/.test(line)) return;

        const cells = splitTtLine(line).map((s) => s.trim());
        if (!cells[0]) { skipped.push(line); return; }

        const weekday = parseWeekday(cells[1]);
        if (!weekday) { skipped.push(line); return; }

        const fromRaw = String(cells[2] || '');
        const toRaw = String(cells[3] || '').trim();
        let from, to, next;
        const merged = /(\d+)\s*[-~—至]\s*(\d+)/.exec(fromRaw);

        if (merged && !/^\d+$/.test(toRaw)) {
            // "5-6" 这种把起止节写在一个格子里的，后面所有字段都要往前挪一位，
            // 否则地点会被当成教师、教师被当成周次——整行错位但看不出来。
            from = Number(merged[1]);
            to = Number(merged[2]);
            next = 3;
        } else {
            from = parseInt(fromRaw, 10);
            to = parseInt(toRaw, 10);
            if (!Number.isFinite(from)) { skipped.push(line); return; }
            if (!Number.isFinite(to)) to = from;
            next = 4;
        }

        list.push({
            name: cells[0].slice(0, 40),
            weekday,
            from: Math.max(1, from),
            to: Math.max(1, Math.max(from, to)),
            place: (cells[next] || '').slice(0, 40),
            teacher: (cells[next + 1] || '').slice(0, 20),
            weeks: (cells[next + 2] || '').slice(0, 40),
        });
    });
    return { list, skipped };
}

// 课表当前在看的周次。null = 跟着今天走（默认）。
// 每周的课不一样，所以必须能翻周核对：单双周、只有几周上的课、
// 中途换教室的实验课，都要翻到那一周才看得见。
let ttViewWeek = null;

/** 翻周。没填学期第一周就算不出周次，直接提示，不要跳成「第 -3 周」 */
function ttShiftWeek(dir) {
    const now = Store.currentWeekNo();
    if (now == null) {
        const tip = document.getElementById('tt-week-hint');
        if (tip) {
            tip.style.color = 'var(--accent)';
            tip.textContent = T('要翻周，得先在下面填「学期第一周的周一」。没填就只能看全部课程。');
        }
        return;
    }
    const base = ttViewWeek == null ? Math.max(1, now) : ttViewWeek;
    const next = Math.min(30, Math.max(1, base + Number(dir || 0)));
    if (next === ttViewWeek) return;
    ttViewWeek = next;
    renderTimetable();
}

/** 回到跟着今天走的状态 */
function ttBackToNow() {
    ttViewWeek = null;
    renderTimetable();
}

// ---- 改一门课的节次 -----------------------------------------------------
//
// 跨度是抓取脚本从教务页面上读「这张卡写了几节」得来的。页面写法和块高
// 一变，读错就会把三节的课落成两节。重导一遍往往还是错的，所以留这个
// 入口：在「全部课程」里点一下，改成对的，几十秒的事。
let ttEditId = null;

function editCourseTime(id) {
    ttEditId = id;
    renderTimetable();
    const box = document.getElementById('tt-edit-from');
    if (box) { box.focus(); box.select(); }
}

function cancelTtEdit() {
    ttEditId = null;
    renderTimetable();
}

function saveTtEdit(id) {
    const f = Number((document.getElementById('tt-edit-from') || {}).value);
    const t = Number((document.getElementById('tt-edit-to') || {}).value);
    if (!(f >= 1)) { cancelTtEdit(); return; }
    Store.updateCourse(id, { from: f, to: t >= f ? t : f });
    ttEditId = null;
    renderTimetable();
}

/** 本地日期 → 2026-12-02。不能用 toISOString：那玩意按 UTC 走，
 *  东八区晚上 8 点之后会算成第二天 */
function dateKeyOf(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 某一周的周一。
 *
 * 有学期起点就按起点推——课表上写的「第 13 周」和日程上写的「12 月 3 日」
 * 必须是同一套坐标，否则在课表底下看到的事项会整体错开好几天。
 * 没有起点（还没设周次）就退回自然周：那时课表本来也不按周过滤。
 */
function mondayOfWeek(wk) {
    const start = Store.data && Store.data.timetable && Store.data.timetable.termStart;
    if (start && wk != null && Number(wk) > 0) {
        const base = new Date(String(start) + 'T00:00:00');
        if (Number.isFinite(base.getTime())) {
            base.setDate(base.getDate() + (Number(wk) - 1) * 7);
            return base;
        }
    }
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
}

/**
 * 课表最下面那行「事项」（第 1 列标签 + 七列内容）。
 *
 * 课是每周重复的，事是一次性的，数据上必须分开存；但看的时候该在一张表上——
 * 「周五有课没课」和「周五要交什么」本来就是同一个决定的两半。
 * 事项标题是用户自己写的中文，原样放，不进翻译。
 *
 * 单独抽出来是为了能只换这一行。加一条日程就整张表重画的话，正在
 * 「全部课程」里改节次的那个输入框会被连根拔掉，光标和没提交的数字一起没。
 */
function ttAgendaHTML(wk, agendaRow) {
    const monday = mondayOfWeek(wk);
    const todayKey = Store.todayKey();
    const allEv = Store.events().filter((e) => e && /^\d{4}-\d{2}-\d{2}$/.test(String(e.date)));

    // 第 1 列给这一行一个标签。没有标签时，底下那行小字看起来像课表格子
    // 溢出来的内容；有了标签（事项），才知道那是"每天要交什么"，不是课。
    let html = `<div class="tt-agenda-label" style="grid-row:${agendaRow};grid-column:1;">${T('事项')}</div>`;

    for (let i = 0; i < 7; i++) {
        const day = new Date(monday);
        day.setDate(day.getDate() + i);
        const key = dateKeyOf(day);
        const list = allEv.filter((e) => e.date === key).sort((a, b) => {
            if (!!a.done !== !!b.done) return a.done ? 1 : -1;
            const at = a.time || '00:00';
            const bt = b.time || '00:00';
            return at < bt ? -1 : at > bt ? 1 : 0;
        });

        const shown = list.slice(0, 3);
        const items = shown.map((e) => {
            const cls = 'tt-agenda-item'
                + (e.done ? ' is-done' : '')
                + (!e.done && key < todayKey ? ' is-late' : '');
            const when = e.time ? `<em>${e.time}</em> ` : '';
            return `<span class="${cls}" title="${escapeHTML((e.time || '全天') + ' ' + e.title)}">${when}${escapeHTML(e.title)}</span>`;
        }).join('');
        const more = list.length > shown.length
            ? `<span class="tt-agenda-more">+${list.length - shown.length}</span>`
            : '';

        html += `<div class="tt-agenda${key === todayKey ? ' is-today' : ''}"
            style="grid-row:${agendaRow};grid-column:${i + 2};"
            ${list.length ? `title="${escapeHTML(list.map((e) => (e.time || '全天') + ' ' + e.title).join('\n'))}"` : ''}
            >${items}${more}</div>`;
    }
    return html;
}

/** 只重画「事项」那一行。整张表还没画过（或没设学期起点）时退回整表渲染 */
function renderTtAgenda() {
    const grid = document.getElementById('tt-grid');
    if (!grid) return;
    const label = grid.querySelector('.tt-agenda-label');
    if (!label) { renderTimetable(); return; }

    const agendaRow = label.style.gridRow;
    if (!agendaRow) { renderTimetable(); return; }

    const nowWk = Store.currentWeekNo();
    const wk = ttViewWeek == null ? nowWk : ttViewWeek;

    grid.querySelectorAll('.tt-agenda-label, .tt-agenda').forEach((el) => el.remove());
    const tmp = document.createElement('div');
    tmp.innerHTML = ttAgendaHTML(wk, agendaRow);
    while (tmp.firstChild) grid.appendChild(tmp.firstChild);
}

/**
 * 日程改了之后要刷的三块：日程列表、今日简报、课表下面那行事项。
 * 三处各写一遍必然漏一处（原来就漏了课表），所以只留这一个入口。
 */
function refreshEventViews() {
    renderEvents();
    renderDailyBrief();
    renderTtAgenda();
}

/** 这一天是不是落在正看着的那一周里（加日程后要不要提示「翻周才看得见」） */
function ttWeekHasDate(wk, dateKey) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey))) return true;
    const d = new Date(String(dateKey) + 'T00:00:00');
    if (!Number.isFinite(d.getTime())) return true;
    const diff = Math.round((d - mondayOfWeek(wk)) / 86400000);
    return diff >= 0 && diff < 7;
}

function renderTimetable() {
    const grid = document.getElementById('tt-grid');
    const listBox = document.getElementById('tt-list');
    const countEl = document.getElementById('tt-count');
    const hintEl = document.getElementById('tt-week-hint');
    const curEl = document.getElementById('tt-current');
    const titleEl = document.getElementById('tt-title');
    const labelEl = document.getElementById('tt-week-label');
    const backBtn = document.getElementById('tt-week-back');
    if (!grid) return;

    const all = Store.ttCourses();
    const slots = Store.ttSlots();
    const nowWk = Store.currentWeekNo();
    // 查看周优先于当前周。没设学期起点时两者都是 null，weekInRange 会全放行
    const wk = ttViewWeek == null ? nowWk : ttViewWeek;
    const active = all.filter((c) => Store.weekInRange(c.weeks, wk));

    // 现在正在上什么——只在看本周时有意义，翻到别的周就藏起来，
    // 否则「正在上高等数学」挂在第 12 周的课表上，是错的
    if (curEl) {
        if (ttViewWeek != null && ttViewWeek !== nowWk) {
            curEl.style.display = 'none';
        } else {
            curEl.style.display = '';
            const cur = Store.courseAt();
            curEl.innerHTML = cur
                ? `<div class="tt-now on">${T('正在上：{name}', { name: `<b>${escapeHTML(cur.name)}</b>` })}${cur.place ? ' · ' + escapeHTML(cur.place) : ''}</div>`
                : `<div class="tt-now">${T('现在没课。')}</div>`;
        }
    }

    if (titleEl) {
        titleEl.textContent = (ttViewWeek != null && ttViewWeek !== nowWk)
            ? T('第 {n} 教学周课表', { n: ttViewWeek })
            : T('本周课表');
    }
    if (labelEl) {
        labelEl.textContent = (wk != null && Number(wk) > 0) ? T('第 {n} 周', { n: wk }) : T('未设周次');
    }
    if (backBtn) {
        backBtn.style.display = (ttViewWeek != null && ttViewWeek !== nowWk) ? '' : 'none';
    }

    if (hintEl) {
        hintEl.style.color = '';
        if (nowWk === null) {
            hintEl.textContent = T('没设学期第一周，所有课程都显示（单双周不做过滤，也翻不了周）。');
        } else if (nowWk <= 0) {
            hintEl.textContent = T('学期还没开始，显示的是全部课程。');
        } else if (ttViewWeek != null && ttViewWeek !== nowWk) {
            hintEl.textContent = T('正在看第 {w} 周，今天在第 {now} 周。格子里是这一周实际上课的情况。', { w: ttViewWeek, now: nowWk });
        } else {
            hintEl.textContent = T('当前第 {n} 教学周。只显示这一周实际要上的课。', { n: nowWk });
        }
    }

    if (countEl) countEl.textContent = all.length ? T('（共 {n} 门）', { n: all.length }) : '';

    if (!all.length) {
        // 空状态用 flex 撑开，别留在 grid 里被挤成竖排
        grid.classList.add('is-empty');
        grid.style.gridTemplateRows = '';
        grid.innerHTML = `<p class="empty-tip">${T('还没有课。')}<br>${T('下面粘贴一张表，或者手动加一门。')}</p>`;
        if (listBox) listBox.innerHTML = `<p class="empty-tip">${T('还没有课。')}${T('上面粘贴一张表，或者手动加一门。')}</p>`;
        return;
    }
    grid.classList.remove('is-empty');

    // 画满整张作息表，不按「有课的节次」截断。
    //
    // 原来 minNo/maxNo 是从课程反推的：最晚一门课在第 8 节，网格就画到第 8 节，
    // 于是课表看起来 15:45 就放学了——下午 4 点以后那 5 节直接从界面上消失，
    // 用户以为自己课表没导全。空着的节次本身是信息：哪几节能去自习。
    //
    // minNo 也不能从 1 变成 3：第一节没课时左边序号从 3 起，看着像表格缺了头。
    const slotNos = slots.map((x) => Number(x.no)).filter((n) => Number.isFinite(n));
    const minNo = 1;
    const maxNo = Math.max(13, ...slotNos);
    const rows = Math.max(1, maxNo - minNo + 1);

    // 每个格子都写死 grid-row / grid-column。
    //
    // 不写会出事，而且是很难看出来的那种：课程块用的是显式 grid-row 跨行，
    // 而 CSS Grid 的自动放置会「避开已被显式占用的格子」——于是从有课的那一行
    // 之后，后面的节次整行往后挪一格。13 节排下来，第 11 节会掉到第 12 行、
    // 最后一行只剩时间标签没有格子。11 节时行数刚好够，多出来的行落在末尾
    // 看不出来；换成武大 13 节之后就开始错。
    let html = '<div class="tt-corner" style="grid-row:1;grid-column:1;"></div>';
    WEEKDAY_NAMES.forEach((w, i) => {
        html += `<div class="tt-th" style="grid-row:1;grid-column:${i + 2};">${w}</div>`;
    });

    for (let no = minNo; no <= maxNo; no++) {
        const s = slots.find((x) => Number(x.no) === no);
        const r = no - minNo + 2;
        html += `<div class="tt-time" style="grid-row:${r};grid-column:1;">${no}<small>${s ? s.start : ''}</small></div>`;
        for (let d = 1; d <= 7; d++) {
            html += `<div class="tt-slot" style="grid-row:${r};grid-column:${d + 1};"></div>`;
        }
    }

    // 一个格子里可能有好几段课：分段授课（前八周张老师、后八周李老师）、
    // 断周的（3-4 周一段、6-17 周一段）。原来每段各画一个 div 丢进同一个
    // grid 区域，后画的直接盖住先画的——屏幕上只剩一个周次，用户以为课漏了。
    // 现在同一格子内竖排，几段各自占一格，周次各自标。
    const cells = new Map();
    active.forEach((c) => {
        const k = `${c.weekday}|${c.from}|${c.to}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(c);
    });

    const firstWeek = (c) => {
        const m = /\d+/.exec(String(c.weeks || ''));
        return m ? Number(m[0]) : 99;
    };
    // 块里放不下全名（一列正 125px），完整信息挂 title，鼠标停一下就有
    const titleOf = (c) => [
        c.name,
        c.place ? `地点 ${c.place}` : '',
        `第${c.from}-${c.to}节`,
        c.weeks ? `${c.weeks}周` : '',
        c.teacher || '',
    ].filter(Boolean).join(' · ');

    cells.forEach((list) => {
        const c0 = list[0];
        const pos = `grid-column:${Number(c0.weekday) + 1};grid-row:${Number(c0.from) - minNo + 2}/${Number(c0.to) - minNo + 3};`;

        if (list.length === 1) {
            html += `<div class="tt-course" title="${escapeHTML(titleOf(c0))}" style="${pos}">
            <b>${escapeHTML(c0.name)}</b>
            ${c0.place ? `<small>${escapeHTML(c0.place)}</small>` : ''}
            ${c0.weeks ? `<em>${T('{w} 周', { w: escapeHTML(c0.weeks) })}</em>` : ''}
        </div>`;
            return;
        }

        // 两段以上的格子：竖排。地点塞不下就只在 title 里给，
        // 格子里留「课名 + 周次」——这两样是区分两段课的唯一线索。
        const items = list.slice().sort((a, b) => firstWeek(a) - firstWeek(b));
        html += `<div class="tt-stack" style="${pos}">` + items.map((c) => `
            <div class="tt-stack-item" title="${escapeHTML(titleOf(c))}">
                <b>${escapeHTML(c.name)}</b>${c.weeks ? `<em>${T('{w} 周', { w: escapeHTML(c.weeks) })}</em>` : ''}
            </div>`).join('') + `
        </div>`;
    });

    // ---- 每列最下方：那一天的日程事项 ----
    html += ttAgendaHTML(wk, rows + 2);

    grid.style.gridTemplateRows = `36px repeat(${rows}, 54px) auto`;
    grid.innerHTML = html;

    if (listBox) {
        const sorted = all.slice().sort((a, b) =>
            (Number(a.weekday) - Number(b.weekday)) || (Number(a.from) - Number(b.from)));
        // 这一栏列的是「所有课」，不只是这一周的。所以要说清楚哪门这周不上，
        // 否则用户看见列表里有、格子里没有，会当成导入漏了
        listBox.innerHTML = sorted.map((c) => {
            const on = Store.weekInRange(c.weeks, wk);

            // 正在改这一门：把「第几节」换成两个数字框，改完点保存。
            // 不弹窗是因为弹窗底部那个「我知道了」会让人以为已经保存了。
            if (c.id === ttEditId) {
                return `
            <div class="log-row tt-course-row is-editing">
                <span class="tt-when">${WEEKDAY_NAMES[Number(c.weekday) - 1] || '?'}</span>
                <span class="tt-what">
                    第
                    <input type="number" id="tt-edit-from" min="1" max="13" value="${c.from}">
                    到
                    <input type="number" id="tt-edit-to" min="1" max="13" value="${c.to}">
                    节 · ${escapeHTML(c.name)}
                </span>
                <span class="tt-ops">
                    <button type="button" class="mini-btn tt-fix" onclick="saveTtEdit('${c.id}')">保存</button>
                    <button type="button" class="mini-btn" onclick="cancelTtEdit()">取消</button>
                </span>
            </div>`;
            }

            // 按钮包在 .tt-ops 里，不直接当 flex 子项：
            // 原来是四个同级元素，「课名」那格没设 min-width，行一窄就把
            // 两个按钮顶到可视区外面去，界面上看着像根本没有这个入口。
            return `
            <div class="log-row tt-course-row">
                <span class="tt-when">${WEEKDAY_NAMES[Number(c.weekday) - 1] || '?'} 第${c.from}-${c.to}节</span>
                <span class="tt-what">${escapeHTML(c.name)}${c.place ? ' · ' + escapeHTML(c.place) : ''}${c.weeks ? ' · ' + T('{w} 周', { w: escapeHTML(c.weeks) }) : ''}${on ? '' : ' <em class="tt-off">' + T('这周不上') + '</em>'}</span>
                <span class="tt-ops">
                    <button type="button" class="mini-btn tt-fix" onclick="editCourseTime('${c.id}')">${T('改节次')}</button>
                    <button type="button" class="mini-btn" onclick="deleteCourse('${c.id}')">${T('删除')}</button>
                </span>
            </div>`;
        }).join('');
    }
}

// ---- .ics 导入 ------------------------------------------------------------
//
// 为什么不接教务系统接口：那要用户的账号密码，有的还要过验证码。
// 这是要发给别人用的工具，收密码省下的只是一次粘贴，赔上的是全部信任。
// .ics 是标准格式，不碰账号、不用网络，教务系统改版也不影响。
function pickICSFile() {
    const input = document.getElementById('tt-ics');
    if (input) input.click();
}

function onICSFileChange(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    const tip = document.getElementById('tt-ics-tip');

    file.text().then((text) => {
        importICSText(text, file.name);
    }).catch((e) => {
        if (tip) {
            tip.style.color = 'var(--accent)';
            tip.textContent = T('文件读不出来：{msg}', { msg: e.message || e });
        }
    }).finally(() => {
        // 清空 value：不然同一个文件选第二次不会触发 change
        if (input) input.value = '';
    });
}

function importICSText(text, fileName) {
    const tip = document.getElementById('tt-ics-tip');
    const say = (msg, bad) => {
        if (!tip) return;
        tip.style.color = bad ? 'var(--accent)' : '';
        tip.textContent = msg;
    };

    if (!window.IcsParse) { say('解析模块没有加载，重启一下应用。', true); return; }

    const termStart = (Store.data.timetable && Store.data.timetable.termStart) || '';
    const r = IcsParse.parseICS(text, { termStart, slots: Store.ttSlots() });

    if (!r.courses.length) {
        say(`这份文件里有 ${r.events} 个日程，但没有一个能对上课程时间。` +
            (r.warnings.length ? `（${r.warnings[0]}）` : ''), true);
        return;
    }

    const exist = Store.ttCourses().length;
    if (exist > 0 && !confirm(T('当前已有 {n} 门课，导入会整张覆盖。继续？', { n: exist }))) return;

    const n = Store.replaceCourses(r.courses);
    renderTimetable();

    const bits = [T('已从 {file} 导入 {n} 门课', { file: fileName || T('文件'), n })];
    if (r.warnings.length) bits.push(T('有 {n} 处需要你看一眼：{first}', { n: r.warnings.length, first: r.warnings[0] }));
    if (!termStart) bits.push(T('没填「学期第一周的周一」，单双周还分不开'));
    say(bits.join(T('；')) + T('。'));
}

// ---- 课表粘贴导入 ---------------------------------------------------------
//
// 两条解析路线，先新后旧：
//   1. TtParse：吃教务系统里 Ctrl+A 复制出来的原始文本（不要求列序）
//   2. parseTimetable：吃「课程名,星期,开始节,结束节,地点,教师,周次」这种整理好的表
// 先试 1，认不出再退回 2——老格式的老用户不该因为升级突然导不进来。
//
// 为什么中间要加一道「预览」：宽容解析一定会认错（把地点当课名、把周三当周二）。
// 直接覆盖导入的话，用户要等课表显示出来才发现不对，还得重来一遍。
// 先把认出来的课摆出来给人核对，错的一眼就能看见。
let ttPending = null;

const ttEsc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function previewTimetableText() {
    const ta = document.getElementById('tt-paste');
    const tip = document.getElementById('tt-import-tip');
    const box = document.getElementById('tt-preview');
    const text = ta ? ta.value : '';

    const say = (msg, bad) => {
        if (!tip) return;
        tip.style.color = bad ? 'var(--accent)' : '';
        tip.textContent = msg;
    };

    if (!text.trim()) { say('先把课表粘进来。', true); return; }

    let r = { courses: [], failed: [], mode: '' };
    if (window.TtParse) r = TtParse.parse(text, { slots: Store.ttSlots() });

    if (!r.courses.length) {
        const old = parseTimetable(text);
        if (old.list.length) r = { courses: old.list, failed: old.skipped, mode: 'csv' };
    }

    if (!r.courses.length) {
        if (box) box.style.display = 'none';
        ttPending = null;
        say('一行都没认出来。确认复制的是课表本身，不是登录页、导航栏或通知栏。', true);
        return;
    }

    ttPending = r.courses;
    renderTtPreview(r);
    say('先核对下面这些课，对得上再点导入。');
}

function renderTtPreview(r) {
    const box = document.getElementById('tt-preview');
    const list = document.getElementById('tt-preview-list');
    const count = document.getElementById('tt-preview-count');
    const mode = document.getElementById('tt-preview-mode');
    const badBox = document.getElementById('tt-preview-bad');
    if (!box || !list) return;

    const MODE = { grid: '按整页课表读的', line: '按行读的', csv: '按分列表读的' };
    if (count) count.textContent = String(r.courses.length);
    if (mode) mode.textContent = MODE[r.mode] || '';

    const slots = Store.ttSlots();
    const startOf = (no) => {
        const s = slots.find((x) => Number(x.no) === Number(no));
        return s ? s.start : '';
    };

    list.innerHTML = r.courses.map((c) => {
        const bits = [
            WEEKDAY_NAMES[(Number(c.weekday) || 1) - 1],
            `${c.from}${Number(c.to) > Number(c.from) ? '-' + c.to : ''} 节`,
        ];
        const st = startOf(c.from);
        if (st) bits.push(st);
        if (c.place) bits.push(c.place);
        if (c.teacher) bits.push(c.teacher);
        if (c.weeks) bits.push(c.weeks + ' 周');

        return '<div class="tt-preview-row">'
            + '<b>' + ttEsc(c.name) + '</b>'
            + '<span>' + ttEsc(bits.join(' · ')) + '</span>'
            + '</div>';
    }).join('');

    if (badBox) {
        if (r.failed && r.failed.length) {
            badBox.style.display = '';
            badBox.innerHTML = '有 ' + r.failed.length + ' 行没认出来，导入时会跳过：'
                + r.failed.slice(0, 6).map((t) => '<code>' + ttEsc(t) + '</code>').join('');
        } else {
            badBox.style.display = 'none';
            badBox.innerHTML = '';
        }
    }

    box.style.display = '';
}

function confirmTtImport() {
    if (!ttPending || !ttPending.length) return;

    const tip = document.getElementById('tt-import-tip');
    const exist = Store.ttCourses().length;
    if (exist > 0 && !confirm(T('当前已有 {n} 门课，导入会整张覆盖。继续？', { n: exist }))) return;

    const n = Store.replaceCourses(ttPending);
    ttPending = null;

    const box = document.getElementById('tt-preview');
    if (box) box.style.display = 'none';
    renderTimetable();
    if (tip) { tip.style.color = ''; tip.textContent = T('已导入 {n} 门课。', { n }); }
}

function cancelTtImport() {
    ttPending = null;
    const box = document.getElementById('tt-preview');
    if (box) box.style.display = 'none';
    const tip = document.getElementById('tt-import-tip');
    if (tip) { tip.style.color = ''; tip.textContent = T('改好再点「解析看看」。'); }
}

// ---------------------------------------------------------------
// 从教务课表页拉全学期
//
// 背景：教务改版后没有独立课表页，油猴那个导出脚本依附的 DOM 没了。
// 但页面背后还在调一个按天返回的日程接口，于是改成"在用户自己的
// 浏览器里跑一段脚本，把接口逐天拉一遍"。
//
// 三条边界：
//   1. 不碰账号密码。脚本跑在用户已登录的会话里，应用只接收最后那份 CSV。
//   2. 接口地址是武大的，别的学校用不了——所以界面上标了"武大"。
//   3. 学期第一天必须由用户填，否则日期换算成周次全是错的。
// ---------------------------------------------------------------

/** 学期第一周周一的 UTC 毫秒；没填或填错返回 0 */
function ttStartMs() {
    const d = String((Store.data.timetable && Store.data.timetable.termStart) || '').trim();
    if (!d) return 0;
    const t = Date.parse(d + 'T00:00:00Z');
    return Number.isNaN(t) ? 0 : t;
}

// 生成给 Console 用的脚本。
//
// 里面的正则和换行都写成双反斜杠：这段文本本身是模板字符串，
// 单写 \d 会被外层吃掉变成 d，跑起来就是个哑炮。
function buildTtFetchScript() {
    const slotMap = {};
    Store.ttSlots().forEach((s) => { slotMap[s.start] = Number(s.no); });
    const wdMap = {
        '星期一': 1, '星期二': 2, '星期三': 3, '星期四': 4,
        '星期五': 5, '星期六': 6, '星期日': 7, '星期天': 7,
    };

    return `(async () => {
  const START = ${ttStartMs()};
  const SLOT = ${JSON.stringify(slotMap)};
  const WD = ${JSON.stringify(wdMap)};
  const API = "/whdxSchedule/getScheduleData";
  const STAMP = "${new Date().toISOString().slice(0, 10)}";

  // CSV 转义。课名里真有带逗号的（"高等数学(上), 强化班"），
  // 原来直接 join(",")，一个逗号就能把那行之后的列全部错开一格，
  // 导进应用时教室会变成周次、教师会变成教室
  const csvCell = v => {
    const s = String(v == null ? "" : v).replace(/[\\r\\n]+/g, " ");
    return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csvLine = arr => arr.map(csvCell).join(",");

  const docs = [document];
  document.querySelectorAll("iframe").forEach(f => { try { docs.push(f.contentDocument); } catch (e) {} });

  // 从页面上的课程块读「上几节」。接口没有这个字段，只能靠页面。
  //
  // 卡片上写着「6-17周，3节」——跨度是明文。难的是「哪张卡对应哪一段记录」。
  //
  // 前三版分别试过：按表头认列（页面别处的「周X」把列宽算小，全线失配）、
  // 按左列「N节」行标认行（教务页的行标不是纯文字，一个都没认到）、
  // 按「课名+教室+周次区间」配（两门高数这四项全同，分不开）。
  // 三次都栽在同一件事上：依赖页面上的**文字**。文字会变，几何不会。
  //
  // 这次只用一条几何事实：**卡片高度 = 节数 × 行高**。
  // 课表是网格，行横竖对齐，所以
  //   行高 = 中位数(卡片高度 / 卡片上写的节数)
  //   某张卡的行号 = 组内最上面那张卡的行号 + round(纵向距离 / 行高)
  // 行号对上记录的起始节，跨度就定了。不要表头，也不要行标。
  // 「这节课上几节」只写在卡片文字里，所以卡片文字必须读得到。
  //
  // 原来把格式写死成「3-17周，2节」这一种，于是断周（「3-4,6-17周，3节」）
  // 和单双周（「3-17周(单)，2节」）都对不上，一张卡也认不出来。
  // 认不出卡片时脚本不报错、跨度全部退回 2 节——三节的课就这样静默变成两节。
  //
  // 现在只认一件事：这一层里出现了一次「N节」（N 在 1..6 之间），
  // 周次怎么写都不影响。排除紧跟在「-」或数字后面的，是为了不吃掉卡片里
  // 可能出现的「第1-2节」这种时间标注。
  const SPAN_RE = /(?<![-\\d])(\\d{1,2})\\s*节/g;
  const spanOf = (t) => {
    const s = String(t);
    SPAN_RE.lastIndex = 0;
    let m;
    while ((m = SPAN_RE.exec(s)) !== null) {
      const n = +m[1];
      if (n >= 1 && n <= 6) return { n: n, at: m.index, len: m[0].length };
    }
    return null;
  };
  const spanCount = (t) => {
    const s = String(t);
    SPAN_RE.lastIndex = 0;
    let k = 0, m;
    while ((m = SPAN_RE.exec(s)) !== null) {
      const n = +m[1];
      if (n >= 1 && n <= 6) k++;
    }
    return k;
  };

  const cards = [];
  docs.forEach(doc => doc.querySelectorAll("h3[title]").forEach(h => {
    // 向上找「只含这一门课」的那层：这一层里只能有一个「N节」。
    // 出现两个说明已经吃到隔壁课甚至整行了——那张卡宁可不吃，
    // 也不能把别人的节数安在它头上。
    let box = null, p = h.parentElement;
    for (let i = 0; i < 8 && p; i++, p = p.parentElement) {
      const t = p.textContent || "";
      if (!/周/.test(t)) continue;
      const n = spanCount(t);
      if (n === 1) { box = p; break; }
      if (n > 1) break;
    }
    if (!box) return;
    const txt = box.textContent.replace(/\\s+/g, " ");
    const sp = spanOf(txt);
    if (!sp) return;
    // 「N节」后面那段、第一个逗号前是教室；没写就是空
    const tail = txt.slice(sp.at + sp.len).replace(/^[，,、\\s]+/, "");
    const addr = (tail.split(/[，,]/)[0] || "").trim();
    const wk = txt.match(/(\\d{1,2})-(\\d{1,2})\\s*周/);
    const br = box.getBoundingClientRect();
    if (br.height <= 0 || br.width <= 0) return;
    cards.push({
      name: (h.getAttribute("title") || "").trim(),
      addr: addr,
      span: sp.n, w1: wk ? +wk[1] : 0, w2: wk ? +wk[2] : 0,
      top: br.top, h: br.height, w: br.width, cx: br.left + br.width / 2
    });
  }));

  // 行高：卡片高度 ÷ 它写的节数。同一张课表里所有卡片的这个比值都该相等，
  // 因为它就是「一节课画多高」。取中位数当基准。
  //
  // 顺带能校验卡上写的节数：比值明显偏大说明块占的行比写的节数多，用块高
  // 反推更准。只在比值够集中时才敢校——散得厉害说明各块内边距不统一，反推会乱。
  const rat = cards.map(c => c.h / c.span).filter(v => isFinite(v) && v > 6);
  let rowH = 0, rowHsg = 0;
  if (rat.length >= 3) {
    const s = rat.slice().sort((a, b) => a - b);
    rowH = s[Math.floor(s.length / 2)];
    rowHsg = (s[s.length - 1] - s[0]) / rowH;
  }
  const spanFixed = [];
  // 门槛 0.6：一张卡写错就足以让 max/min 到 1.5，太紧等于永远不校；
  // 太松（>1）又会把「块高随文字行数变」的页面当成网格去算，反而改坏
  if (rowH > 0 && rowHsg <= 0.6) {
    cards.forEach(c => {
      const byH = Math.max(1, Math.round(c.h / rowH));
      if (byH !== c.span) {
        spanFixed.push(c.name + " 页面写 " + c.span + " 节 / 块高 " + byH + " 行 → 取 " + byH);
        c.span = byH;
      }
    });
  }

  // 这门课在页面上只有一种跨度时直接用它，不必等记录（记录还没拉）。
  // 同时记下每门课在页面上有几张卡：卡数少于这门课的时段数时，
  // 说明这一周的课表没把它的时段全画出来，那时「唯一跨度」不可信。
  const spanAny = {};
  const cardCount = {};
  (() => {
    const by = {};
    cards.forEach(c => (by[c.name] = by[c.name] || []).push(c.span));
    Object.keys(by).forEach(n => {
      cardCount[n] = by[n].length;
      if (by[n].every(v => v === by[n][0])) spanAny[n] = by[n][0];
    });
  })();

  const dayName = n => "周" + "一二三四五六日".charAt(n - 1);
  // 没有课程块就停在这里，一条都不输出。
  //
  // 不在「课表」页时页面上一个课程块都没有；在课表页但这一周本来没课
  // （军训、假期、学期初）时也一样。这两种情况下继续往下跑，接口照样
  // 能把记录全拉回来，但「每门上几节」只能全部退回 2 节——三节的课
  // 就是这么变成两节的，而且输出看起来完全正常，事后没人会怀疑到这一步。
  // 宁可什么都不给。
  if (!cards.length) {
    console.log("✗ 这个页面上没读到课程块，已停止，什么都没输出。");
    console.log("  1) 先在教务里点开「课表」——不在课表页，脚本读不到每门上几节；");
    console.log("  2) 已经在课表页的话，翻到有课的那一周（比如第 6 周）再跑。");
    console.log("  这两条都不满足时硬导，会把三节的课全写成两节。");
    return;
  }

  console.log("页面读到 " + cards.length + " 个课程块"
    + (rowH ? "，按块高算出每节 " + Math.round(rowH) + "px" : "，没能算出每节多高")
    + (spanFixed.length ? "；" + spanFixed.length + " 个块的节数按块高校正过" : ""));
  if (!rowH) console.log("★ 块高和卡上写的节数对不上，算不出每节多高，同名课的跨度只能按唯一值猜");

  const post = (date, dt) => fetch(API, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify({ searchTitle: "", type: 1, priority: null, dateType: dt || 1, date })
  }).then(r => {
    // 4xx/5xx 也要当失败：被限流返回 429 时 fetch 不会 reject，
    // 不查 r.ok 就会当成「那天没课」，静默漏掉一整周
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  });

  // 一次请求带重试。校园网丢包会让某一天静默消失，表现成「课表少一块」，
  // 而且事后看不出是漏了还是本来没课。所以失败要重试，最后还要报出来。
  let failed = 0;
  const once = async (ds, dt) => {
    for (let t = 0; t < 3; t++) {
      try { return await post(ds, dt); } catch (e) {
        if (t === 2) { failed++; return null; }
        await new Promise(r => setTimeout(r, 400 * (t + 1)));
      }
    }
    return null;
  };

  const seen = {};
  // 丢掉的记录要记账。静默丢弃是「课表少一块」最隐蔽的来源：
  // 用户只看到少了一门课，看不出是接口没给、是类型不对，还是时间对不上作息表。
  const skipped = { icon: {}, slot: [], noDate: 0 };

  const push = day => {
    const wd = WD[day.week] || 0;
    (day.whdxScheduleVoList || []).forEach(x => {
      if (x.iconName !== "课程") {
        const k = x.iconName || "（空）";
        skipped.icon[k] = (skipped.icon[k] || 0) + 1;
        return;
      }
      const hm = (x.beginHour || "").slice(0, 5);
      let slot = SLOT[hm];
      if (!slot && hm) {
        // 时间不在作息表里（比如 18:35）时按最近的一节对齐，不整条丢掉。
        // 差 15 分钟以上就不认了——那可能根本不是正课
        const toMin = s => { const m = /^(\\d{1,2}):(\\d{2})$/.exec(s || ""); return m ? +m[1] * 60 + +m[2] : -1; };
        const t = toMin(hm);
        let best = 0, bd = 99;
        Object.keys(SLOT).forEach(k => { const d = Math.abs(toMin(k) - t); if (d < bd) { bd = d; best = SLOT[k]; } });
        if (t >= 0 && bd <= 15) {
          slot = best;
          if (skipped.slot.indexOf(hm) < 0) skipped.slot.push(hm);
        }
      }
      if (!slot || !wd) return;
      const name = (x.title || "").trim(), addr = (x.address || "").trim();
      const teacher = (x.describeContent || "").replace(/^授课老师：/, "").trim();
      const k = [name, addr, slot, wd, teacher].join("|");
      if (!seen[k]) seen[k] = { name, addr, slot, wd, teacher, weeks: new Set() };
      const wk = Math.floor((new Date(x.date + "T00:00:00Z") - START) / 604800000) + 1;
      if (wk > 0 && wk < 30) seen[k].weeks.add(wk);
      else skipped.noDate++;
    });
  };

  const DAY = 86400000;
  const dayStr = ms => new Date(ms).toISOString().slice(0, 10);

  // 先探几发，看接口一次给几天。
  //
  // 只探一周不够：学期初那几周可能一节课都没有（军训、未开课），
  // data 是空的，就会被误判成「一次只回一天」，然后退回 126 次逐天拉，
  // 白白多花一倍时间。隔四周探三次，任一次回来超过一天就按周拉。
  //
  // 第四个探测是顺手试的 dateType=2：有的教务版本按周或按整学期返回，
  // 对上了就把 126 次压成 1~18 次。猜错了只多花一个来回，
  // 回来的东西照样要过 iconName 和节次表两道筛，不会污染结果。
  const spanDays = j => {
    const ds = (j && j.data || []).map(d => Date.parse((d.date || "") + "T00:00:00Z")).filter(Number.isFinite);
    if (!ds.length) return 0;
    return Math.round((Math.max(...ds) - Math.min(...ds)) / DAY) + 1;
  };

  let step = 1, dt = 1, whole = null;
  const probeDates = [0, 4, 8].map(w => dayStr(START + w * 7 * DAY));
  const probeRes = await Promise.all([
    ...probeDates.map(p => once(p, 1)),
    once(probeDates[2], 2)
  ]);
  probeRes.slice(0, 3).forEach(p => {
    if (!p) return;
    (p.data || []).forEach(push);
    if (spanDays(p) > 1) step = 7;
  });
  const pWeek = probeRes[3];
  // 认 dateType=2 之前先验一把：同一个日期，宽查询的结果必须把窄查询的课
  // 「全都包含」才算数。不然万一 dateType=2 是「查考试安排」之类的东西，
  // 它也会返回一堆带日期的记录，脚本却拿它当整周课表用——整张课表都会空。
  const keysOf = j => {
    const out = [];
    ((j && j.data) || []).forEach(d => (d.whdxScheduleVoList || []).forEach(x => {
      if (x.iconName !== "课程") return;
      out.push([x.date, (x.beginHour || "").slice(0, 5), x.title].join("|"));
    }));
    return out;
  };
  if (spanDays(pWeek) >= 7) {
    const narrow = keysOf(probeRes[2]);
    const wide = new Set(keysOf(pWeek));
    const cover = narrow.length && narrow.every(k => wide.has(k));
    if (cover && spanDays(pWeek) >= 100) whole = pWeek;      // 一次给整学期
    else if (cover) { step = 7; dt = 2; }                    // 一次给一周
  }

  const total = whole ? 0 : (step > 1 ? 18 : 126);
  if (whole) (whole.data || []).forEach(push);

  console.log(whole
    ? "接口一次返回整学期，1 次拿完"
    : step > 1
      ? "接口一次返回整周，按周拉 " + total + " 次"
      : "接口一次只返回一天，按天拉 " + total + " 次；校园网要几十秒，这期间别关标签页");

  const q = [];
  for (let i = 0; i < total; i++) q.push(dayStr(START + i * step * DAY));

  const t0 = Date.now();
  let done = 0;
  const tick = total >= 100 ? 20 : 5;
  const worker = async () => {
    while (q.length) {
      const ds = q.shift();
      const j = await once(ds, dt);
      if (j) (j.data || []).forEach(push);
      done++;
      if (done % tick === 0 || done === total) {
        console.log("已拉 " + done + "/" + total + "，" + ((Date.now() - t0) / 1000).toFixed(1) + " 秒");
      }
    }
  };
  // 并发：周模式一次就是一周，4 条足够；日模式要拉 126 次，拉到 24 条。
  // 浏览器对同源 HTTP/1.1 只放 6 条连接，但现代教务站多是 HTTP/2，
  // 多路复用下这个数才真正生效。上一版 12 条在校园网跑出 52 秒，
  // 说明瓶颈是「每个请求的往返」而不是服务器算不动，加并发才有效。
  // 真被限流时 once() 会重试，最后还会报出来。
  const CONC = step > 1 ? 6 : 24;
  await Promise.all(Array.from({ length: CONC }, () => worker()));

  // 有课的周次集合 → 区间。断开的段分开输出（前端一批、后八周换老师），
  // 因为一门课在不同周次段就是两个块，合起来会把教师搞错。
  const segsOf = set => {
    const a = [...set].sort((x, y) => x - y);
    if (!a.length) return [];
    const out = []; let st = a[0], p = a[0];
    for (let i = 1; i < a.length; i++) {
      if (a[i] === p + 1) { p = a[i]; continue; }
      out.push([st, p]); st = p = a[i];
    }
    out.push([st, p]);
    return out.map(([x, y]) => {
      if (x === y) return "" + x;
      const all = []; for (let i = x; i <= y; i++) all.push(i);
      if (all.length > 3 && all.every(i => i % 2 === 1)) return x + "-" + y + "单";
      if (all.length > 3 && all.every(i => i % 2 === 0)) return x + "-" + y + "双";
      return x + "-" + y;
    });
  };

  // 跨度索引：name|起始节 → 节数。
  //
  // 同一门课在页面上有几张卡（周一一个块、周三一个块），按纵向位置从上到下排；
  // 记录的起始节从小到大排；最上面那张卡就是这门课最早的那个时段。
  // 每往下一行就是往下一节，用 round(纵向距离 / 行高) 换算。
  //
  // 用这一条能分开「课名、教室、教师、周次全都一样」的两门高数——
  // 它们唯一的区别就是画在课表的第 1 行还是第 3 行。
  // 也只有这样「第 5 周周六补课」那种调课记录能拿到正确跨度：
  // 它起始节和周三那次相同，就跟着周三那张卡走。
  const spanMap = {};      // name|slot -> span
  const spanDiag = [];
  (() => {
    const byName = {};
    cards.forEach(c => (byName[c.name] = byName[c.name] || []).push(c));
    Object.keys(byName).forEach(name => {
      const cs = byName[name].slice().sort((a, b) => a.top - b.top);
      const uq = [];
      cs.forEach(c => { if (uq.indexOf(c.span) < 0) uq.push(c.span); });
      if (uq.length === 1) return;             // 全课只有一个跨度，走 spanAny
      const slots = [];
      Object.values(seen).forEach(o => { if (o.name === name && slots.indexOf(o.slot) < 0) slots.push(o.slot); });
      slots.sort((a, b) => a - b);
      if (!slots.length) return;

      // 先按几何：行高 × 纵向距离 → 第几行。
      // 行高量不出来（卡片少于 3 张、或高宽为 0）时不能就此放弃——
      // 「哪张卡在上」和「哪个起始节在前」本来就是同一个顺序，
      // 卡片数与起始节数相等时直接按顺序一一对上，不依赖任何像素。
      // 上一版在这里 return，于是量不出行高就全部退回 2 节。
      if (rowH > 0) {
        const top0 = cs[0].top, s0 = slots[0];
        cs.forEach(c => {
          const hat = s0 + Math.round((c.top - top0) / rowH);
          let best = slots[0], bd = Infinity;
          slots.forEach(sl => { const d = Math.abs(sl - hat); if (d < bd) { bd = d; best = sl; } });
          spanMap[name + "|" + best] = c.span;
          spanDiag.push(name + " 第" + best + "节起 → " + c.span + "节");
        });
      } else if (cs.length === slots.length) {
        cs.forEach((c, i) => {
          spanMap[name + "|" + slots[i]] = c.span;
          spanDiag.push(name + " 第" + slots[i] + "节起 → " + c.span + "节（按上下顺序，没量到行高）");
        });
      }
    });
  })();

  // 每门课在记录里有几个不同的起始节。只有一个时，页面那张卡的跨度
  // 才能代表这门课的全部时段；有两个以上就必须逐个对，不能一刀切。
  const slotCount = {};
  Object.values(seen).forEach(o => {
    slotCount[o.name] = slotCount[o.name] || [];
    if (slotCount[o.name].indexOf(o.slot) < 0) slotCount[o.name].push(o.slot);
  });
  Object.keys(slotCount).forEach(k => { slotCount[k] = slotCount[k].length; });

  const lines = [];
  const noSpan = [];
  // 跨度是把三节的课写成两节、还是把两节的写成三节的唯一开关，
  // 所以把「每一段用了哪个跨度」摊开来打一遍，用户核对时不用猜。
  const spanNote = [];
  Object.values(seen).forEach(o => {
    segsOf(o.weeks).forEach(w => {
      // 先查「课名 + 起始节」（同名课画在不同行时用得上），再退到「唯一跨度」。
      //
      // 「唯一跨度」有前提：页面上这门课的卡片数不少于它的时段数。
      // 若它一周上两次（周一 2 节、周三 3 节），而这一周的课表只画出了
      // 一张卡，那张卡的节数只能代表它自己——套给另一节正是
      // 「三节变两节」的另一个来源。这种情况不给唯一值，
      // 落到底下的 2 节并点名，让人一眼看见。
      let span = spanMap[o.name + "|" + o.slot] || 0;
      if (!span && spanAny[o.name] && (cardCount[o.name] || 0) >= slotCount[o.name]) span = spanAny[o.name];
      if (!span) { span = 2; if (noSpan.indexOf(o.name) < 0) noSpan.push(o.name); }
      if (span >= 3) spanNote.push(dayName(o.wd) + " 第" + o.slot + "-" + (o.slot + span - 1) + "节 " + o.name);
      lines.push(csvLine([o.name, o.wd, o.slot, o.slot + span - 1, o.addr, o.teacher, w]));
    });
  });
  if (spanDiag.length) console.log("同名课按「画在第几行」分的跨度（核对一下）：\\n  " + spanDiag.join("\\n  "));
  if (spanNote.length) console.log("三节及以上的课（核对一下对不对）：\\n  " + spanNote.join("\\n  "));

  const csv = lines.join("\\r\\n");
  console.log("===== " + lines.length + " 行 =====");
  console.log(csv);

  // 交付：先试剪贴板，不行就下载文件。
  //
  // 上一版三条复制路径全失败，原因不是权限没开：
  //   · copy() 是 Console 的临时作用域函数，包在 async 里常常根本取不到；
  //   · navigator.clipboard.writeText / execCommand 都要「用户手势」，
  //     而走到这里已经 await 了半分钟，手势早就过期了。
  // 下载不需要手势，所以它才是稳的那条。
  let how = "";
  const ways = [
    ["copy()", () => { if (typeof copy !== "function") throw new Error("no copy"); copy(csv); }],
    ["剪贴板", () => navigator.clipboard.writeText(csv)],
    ["下载文件", () => {
      // BOM 只加在下载的文件头上，不加进 csv 变量：
      // 剪贴板那条路是把 csv 原样粘进应用的粘贴框，前面多一个看不见的
      // U+FEFF 会粘在第一门课的课名上，解析出来课名就多了个怪字符
      const blob = new Blob(["\\ufeff" + csv], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "课表-" + STAMP + ".csv";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
    }],
  ];
  for (const [name, fn] of ways) {
    try { await fn(); how = name; break; } catch (e) {}
  }

  if (failed) console.log("⚠ 有 " + failed + " 次请求重试后仍然失败，那几天可能缺课。建议再跑一次。");
  const icons = Object.keys(skipped.icon);
  if (icons.length) {
    console.log("ℹ 另有 " + icons.map(k => k + "×" + skipped.icon[k]).join("、") + " 条不是「课程」类型，没导进来");
  }
  if (skipped.slot.length) console.log("ℹ 这几个上课时间不在作息表里，已按最近的一节对齐：" + skipped.slot.join("、"));
  if (skipped.noDate) console.log("ℹ 有 " + skipped.noDate + " 条记录没有日期，算不出第几周，跳过了");
  if (noSpan.length) {
    console.log("⚠ 这几门课算不出「上几节」，先按 2 节填：" + noSpan.join("、")
      + "。页面上没有它的块，或者它自己画的块高和卡上写的节数对不上——"
      + "把课表翻到这门课有课的那一周再跑一次，通常就好了。");
  }
  console.log(how === "下载文件"
    ? "✓ 已生成课表文件（在浏览器下载里），回应用点「选文件导进来」"
    : how
      ? "✓ 已复制 " + lines.length + " 行（走 " + how + "），回应用点「粘贴结果并解析」"
      : "✗ 自动交付都没成功。请手动选中上面 ===== 之后的那段，粘到应用的粘贴框里");
})();`;
}

function ttFetchSay(msg, bad) {
    const tip = document.getElementById('tt-fetch-tip');
    if (!tip) return;
    tip.style.color = bad ? 'var(--accent)' : '';
    tip.textContent = msg;
}

// 打开教务系统。
//
// 走主进程的白名单：页面只递一个 'edu'，网址在主进程里写死。
// 用系统默认浏览器而不是应用内窗口——接下来要在 DevTools 的 Console 里
// 粘脚本，用户熟悉的是自己浏览器的 F12；应用内窗口还得再教一遍怎么开 devtools。
//
// 失败不抛异常，只把原因写在那行提示里：这个按钮的位置在卡片最上面，
// 报错弹窗会挡住下面的步骤说明，反而看不清
async function openEdu() {
    const h = window.host;
    if (!h || typeof h.openUrl !== 'function') {
        ttFetchSay('这个版本没有打开浏览器的能力。手动在浏览器里访问 zhlj.whu.edu.cn 也行。', true);
        return;
    }
    let r;
    try {
        r = await h.openUrl('edu');
    } catch (e) {
        r = { ok: false, reason: 'error' };
    }
    if (r && r.ok) {
        ttFetchSay('已在浏览器打开教务系统。登录后进「课表」，翻到有课的那一周，回来点「复制抓取脚本」。');
    } else if (r && r.reason === 'unknown') {
        ttFetchSay('这个版本不认识「教务」这个地址，可能装的是旧版。手动访问 zhlj.whu.edu.cn 即可。', true);
    } else {
        ttFetchSay('系统没让打开浏览器。手动访问 zhlj.whu.edu.cn 即可。', true);
    }
}

// 打开 / 复制扩展目录。装扩展没法绕开浏览器的开发者模式，
// 这两步能省的是"在磁盘里翻到那个文件夹"
async function openExtFolder() {
    const h = window.host;
    const tip = document.getElementById('ext-tip');
    const say = (t, bad) => {
        if (!tip) return;
        tip.textContent = t;
        tip.style.color = bad ? 'var(--accent)' : '';
    };
    if (!h || typeof h.extPath !== 'function') {
        say('这个版本没有打开文件夹的能力，手动找应用目录下的 extension 文件夹', true);
        return;
    }
    let r;
    try {
        r = await h.extPath('open');
    } catch (e) {
        r = { ok: false, reason: 'error' };
    }
    if (r && r.ok) {
        say('已打开。地址栏输入 chrome://extensions，开开发者模式，点「加载已解压的扩展程序」选这个文件夹');
    } else if (r && r.reason === 'missing') {
        say('没找到 extension 文件夹。源码版才有，打包版在 exe 同级目录下', true);
    } else {
        say('系统没让打开文件夹，手动找应用目录下的 extension', true);
    }
}

async function copyExtPath() {
    const h = window.host;
    const tip = document.getElementById('ext-tip');
    const say = (t, bad) => {
        if (!tip) return;
        tip.textContent = t;
        tip.style.color = bad ? 'var(--accent)' : '';
    };
    if (!h || typeof h.extPath !== 'function') {
        say('这个版本没有复制路径的能力', true);
        return;
    }
    let r;
    try {
        r = await h.extPath('copy');
    } catch (e) {
        r = { ok: false, reason: 'error' };
    }
    if (r && r.ok) {
        say('路径已复制，粘到「加载已解压的扩展程序」的地址栏里');
    } else {
        say('复制没成功，手动找应用目录下的 extension 文件夹', true);
    }
}

function copyTtFetchScript() {
    if (!ttStartMs()) {
        ttFetchSay('先填「学期第一周的周一」——在右边「手动加一门」最下面那个日期框。不填的话脚本算不出第几周。', true);
        const inp = document.getElementById('tt-term-start');
        if (inp) {
            inp.scrollIntoView({ block: 'center', behavior: 'smooth' });
            inp.focus();
        }
        return;
    }

    const s = buildTtFetchScript();
    const ta = document.getElementById('tt-fetch-script');
    if (ta) ta.value = s;

    const fallback = () => {
        if (ta) { ta.style.display = ''; ta.select(); }
        ttFetchSay('自动复制被系统拦了。文本框里已经备好，按 Ctrl+C 复制。', true);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(s).then(
            () => ttFetchSay('脚本已复制。去 Console 粘上回车，等它跑完：接口给整周时十几秒，按天拉要几十秒。'),
            fallback
        );
    } else fallback();
}

function toggleTtFetchScript() {
    const ta = document.getElementById('tt-fetch-script');
    if (!ta) return;
    if (ta.style.display === 'none') {
        ta.value = buildTtFetchScript();
        ta.style.display = '';
    } else {
        ta.style.display = 'none';
    }
}

// 读剪贴板。
//
// 单独抽出来有两个原因：
//   1. navigator.clipboard.readText() 在窗口没有焦点时会一直挂着不返回，
//      界面看上去就是点了没反应。加超时，宁可提示手动复制。
//   2. 测试里要能替换掉它，不然每次跑验证都会卡在这。
async function readClipboardText() {
    try {
        return await Promise.race([
            navigator.clipboard.readText(),
            new Promise((r) => setTimeout(() => r(''), 2000)),
        ]);
    } catch (e) {
        return '';
    }
}

// 把脚本吐出来的文本变成课表行。
//
// 剪贴板、下载下来的文件、手动粘进来的三段文本，都汇到这里——逻辑只留一份，
// 免得某条路能认、另一条路认不出。
function applyTtFetchText(raw) {
    // 剪贴板里可能混着脚本的日志（已拉 40/140 之类），只留课表行。
    //
    // 7 列是标准形态；课名里带英文逗号时会多出几段（比如「大学英语,（一）」），
    // 原来直接判 length===7 会把整行丢掉——丢一行就是少一门课，用户还看不出来。
    // 这里把多出来的段并回课名，其余 6 列固定。
    const rows = String(raw || '').split(/\r?\n/).map((s) => s.trim())
        .filter((s) => s && s.split(',').length >= 7)
        .map((s) => {
            const p = s.split(',');
            if (p.length === 7) return s;
            return [p.slice(0, p.length - 6).join(','), ...p.slice(-6)].join(',');
        });

    if (!rows.length) {
        ttFetchSay('这段文本里没有可用的课表行。要的是脚本跑完后「=====」下面那几行，不是上面的进度日志。', true);
        return false;
    }

    const ta = document.getElementById('tt-paste');
    if (ta) ta.value = rows.join('\n');
    previewTimetableText();
    ttFetchSay(`读入 ${rows.length} 行，核对下面的预览再导入。`);

    const box = document.getElementById('tt-preview');
    if (box) box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return true;
}

async function pasteTtFetchResult() {
    const raw = await readClipboardText();

    if (!raw || !raw.trim()) {
        ttFetchSay('剪贴板是空的。脚本跑完会提示「已复制」或「已生成课表文件」——复制成功就点这个按钮，下载了就点「选文件导进来」。', true);
        return;
    }

    applyTtFetchText(raw);
}

// 从下载下来的 .csv/.txt 导入。脚本在浏览器里下载文件，比剪贴板可靠：
// 不需要用户手势，也不会被窗口焦点影响。
function pickTtFile() {
    const inp = document.getElementById('tt-fetch-file');
    if (inp) inp.click();
}

function onTtFileChange(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    input.value = '';
    readTtFile(file);
}

function readTtFile(file) {
    if (!file) return;
    file.text().then((text) => {
        if (applyTtFetchText(text)) ttFetchSay(`已从 ${file.name} 读入课表，核对预览再导入。`);
    }).catch((e) => {
        ttFetchSay(`这个文件读不出来：${e.message || e}`, true);
    });
}

// 拖进来也算。拖拽比「点按钮 → 找文件」少两步，而且用户下载完
// 文件后手就在文件管理器上。
function onTtDrop(e) {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readTtFile(f);
}

function fillTimetableSample() {
    const ta = document.getElementById('tt-paste');
    if (!ta) return;
    // 示例用教务系统复制出来的样子，不是整理好的 CSV——
    // 给一份本来就整齐的示例，用户看不出这个框到底能有多宽容
    ta.value = [
        '高等数学(上)\t[01-16周][星期一][第1-2节][教三楼201]\t张伟',
        '大学物理\t[01-16周][星期三][第3-4节][教二楼105]\t李娜',
        '电路分析\t[01-16周][星期二][第1-2节][教一302]\t王强',
        '线性代数\t[01-08周][星期二][第5-6节][教三楼108]\t赵敏',
        '大学英语\t[01-16周][星期三][第3-4节][外语楼201]\t',
        '信号与系统\t[01-16周][星期四][第1-2节][教二210]\t陈刚',
        '电路实验\t[03-14周][星期五][第5-8节][实验楼B203]\t',
    ].join('\n');
    const tip = document.getElementById('tt-import-tip');
    if (tip) { tip.textContent = T('示例已填入，点「解析看看」验证一下。'); tip.style.color = ''; }
    const box = document.getElementById('tt-preview');
    if (box) box.style.display = 'none';
    ttPending = null;
}

function addCourseFromForm() {
    const g = (id) => document.getElementById(id);
    const name = (g('tt-name').value || '').trim();
    if (!name) {
        g('tt-name').focus();
        showModal(T('还差个课名'), '<p>' + T('「手动加一门」第一格写上课名，比如「高等数学」，再点「加入课表」。') + '</p>');
        return;
    }

    Store.addCourse({
        name,
        weekday: Number(g('tt-weekday').value),
        from: Number(g('tt-from').value),
        to: Number(g('tt-to').value),
        place: (g('tt-place').value || '').trim(),
        weeks: (g('tt-weeks').value || '').trim(),
    });

    g('tt-name').value = '';
    g('tt-place').value = '';
    renderTimetable();
}

function deleteCourse(id) {
    Store.removeCourse(id);
    renderTimetable();
}

function clearTimetable() {
    const n = Store.ttCourses().length;
    if (!n) return;
    if (!confirm(T('清空全部 {n} 门课？这个操作不可撤销。', { n }))) return;
    Store.replaceCourses([]);
    renderTimetable();
}

function onTermStartChange(el) {
    Store.setTermStart(el.value);
    renderTimetable();
    renderBestHours();
}

// ===========================================================================
// 日程与截止（2026-12-01）
//
// 和课表同一页、不同一张表。课表回答「每周二第 3-4 节」，日程回答
// 「这周五之前」。两者都是"某天要发生的事"，但一个是周期性重复，
// 一个是单点；并成一张表，周视图每一格都会变成待办清单，课和事互相淹没。
//
// 这一块只负责三件事：把事写进去、按时间排出来、到点提醒一次。
// 不做重复日程（每周例会那种用课表）、不做子任务（用任务树）、
// 不做日历同步（那要联网，和"纯本地"冲突）。
// ===========================================================================

/** 把毫秒差说成人话。1 小时内按分钟，2 天内按小时，再往上按天 */
function humanSpan(ms) {
    const min = Math.max(1, Math.round(Math.abs(ms) / 60000));
    if (window.I18N && I18N.isEnglish()) {
        // 英文用 "2 h" / "3 d" 这种缩写：同样的信息，少占三分之二的宽度。
        // 列表每行还有「还剩」和提醒时间，写全 "2 hours" 会挤到换行
        if (min < 60) return min + ' min';
        const h = Math.round(min / 60);
        if (h < 48) return h + ' h';
        return Math.round(h / 24) + ' d';
    }
    if (min < 60) return min + ' 分钟';
    const h = Math.round(min / 60);
    if (h < 48) return h + ' 小时';
    return Math.round(h / 24) + ' 天';
}

/** 8/15 这种短日期。跨年了才带年份，不然每行都多四个字符 */
function shortDay(dateStr) {
    const s = String(dateStr || '');
    const d = new Date(s + 'T00:00:00');
    if (!Number.isFinite(d.getTime())) return s;
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return (sameYear ? '' : d.getFullYear() + '/') + (d.getMonth() + 1) + '/' + d.getDate();
}

/** 提醒标签。全天事件写死「当天 8:00」，因为它不走提前量 */
function remindLabel(ev) {
    const days = Number(ev.remindDays);
    const en = window.I18N && I18N.isEnglish();
    if (!Number.isFinite(days) || days < 0) return en ? 'Off' : '不提醒';
    const clock = /^\d{2}:\d{2}$/.test(String(ev.remindClock || '')) ? ev.remindClock : '08:00';
    if (days === 0) return (en ? 'Same day ' : '当天 ') + clock;
    if (days === 7) return (en ? '1 week before ' : '提前 1 周 ') + clock;
    if (days === 14) return (en ? '2 weeks before ' : '提前 2 周 ') + clock;
    // 英文单复数：1 天写成 "1 days" 会很扎眼
    if (en) return `${days} day${days === 1 ? '' : 's'} before ` + clock;
    return `提前 ${days} 天 ` + clock;
}

/** 选中「自定天数」时才把天数输入框放出来。不选就藏起来，
 *  免得表单里挂着一个跟当前选择无关的格子 */
function syncRemindDaysBox() {
    const sel = document.getElementById('ev-remind');
    const box = document.getElementById('ev-remind-days');
    const unit = document.getElementById('ev-remind-days-unit');
    const custom = sel && Number(sel.value) === Store.REMIND_CUSTOM;
    if (box) box.style.display = custom ? '' : 'none';
    if (unit) unit.style.display = custom ? '' : 'none';
}

/** 下拉当前的「提前几天」。-2 是入口状态，这里换成用户填的数字 */
function currentRemindDays() {
    const sel = document.getElementById('ev-remind');
    if (!sel) return 0;
    const v = Number(sel.value);
    if (v !== Store.REMIND_CUSTOM) return v;
    const box = document.getElementById('ev-remind-days');
    const n = parseInt(box && box.value, 10);
    if (!Number.isFinite(n)) return Store.DEFAULT_REMIND_DAYS;
    return Math.max(Store.REMIND_DAY_MIN, Math.min(Store.REMIND_DAY_MAX, n));
}

function onEventRemindModeChange() {
    syncRemindDaysBox();
    onEventRemindTimeChange();
}

/** 提醒下拉。选项和有没有填时间无关了——「提前几天」是日历上的事，
 *  和截止时刻几点没关系。这也是改版的一个好处：不用再因为改时间重刷选项 */
function fillEventRemindOptions() {
    const sel = document.getElementById('ev-remind');
    if (!sel) return;
    const keep = sel.value;
    sel.innerHTML = Store.REMIND_DAY_CHOICES
        .map((o) => `<option value="${o.v}">${T(o.label)}</option>`)
        .join('');

    const n = Number(keep);
    if (keep !== '' && Number.isFinite(n) && n > 0) {
        // 老记录存的是 1/2/3/7/14 这种具体天数，现在没有对应的固定档了，
        // 落到「自定天数」并把原来的数字填进去——不能让他的设置凭空变回当天
        sel.value = String(Store.REMIND_CUSTOM);
        const box = document.getElementById('ev-remind-days');
        if (box) box.value = String(Math.min(Store.REMIND_DAY_MAX, n));
    } else if (keep !== '' && (n === -1 || n === 0 || n === Store.REMIND_CUSTOM)) {
        sel.value = keep;
    } else {
        // 默认给"当天"：加一件事却收不到任何回响，等于把提醒做成了摆设
        sel.value = '0';
    }
    syncRemindDaysBox();
}

/**
 * 提醒设置改动后的即时回显：说清楚"到底什么时候响"。
 * 提醒时刻晚于截止时刻这种设了等于没设的，必须当场说出来——
 * 等到那天没响才发现，就晚了
 */
function onEventRemindTimeChange() {
    const hint = document.getElementById('ev-remind-hint');
    const tip = document.getElementById('ev-tip');
    if (!hint) return;

    const days = currentRemindDays();
    const clock = (document.getElementById('ev-remind-clock') || {}).value || '08:00';
    const dueT = (document.getElementById('ev-time') || {}).value || '';

    if (!Number.isFinite(days) || days < 0) {
        hint.textContent = T('不会提醒。列表里仍然能看到它。');
        hint.classList.remove('is-bad');
        return;
    }

    // 提醒时刻的说明是拼出来的，不能靠字典整句：把「什么时候」交给 T 插值
    const when = days === 0 ? T('当天')
        : days === 7 ? T('提前 1 周')
        : days === 14 ? T('提前 2 周')
        : T('提前 {n} 天', { n: days });
    const bad = days === 0 && dueT && clock >= dueT;
    hint.textContent = bad
        ? T('{when} {clock} 提醒，但已经不早于截止 {due} 了，到点会跳过。', { when, clock, due: dueT })
        : T('{when} {clock} 提醒。', { when, clock });
    hint.classList.toggle('is-bad', !!bad);
    if (tip && tip.classList.contains('is-bad')) tip.classList.remove('is-bad');
}

function onEventTimeChange() {
    const tip = document.getElementById('ev-tip');
    const time = (document.getElementById('ev-time') || {}).value;
    if (tip && !tip.classList.contains('is-bad')) {
        tip.textContent = time
            ? T('截止 {time}。提醒按上面那两格来，默认当天 08:00。', { time })
            : T('不填时间就是全天，截止算到 23:59。提醒按上面那两格来。');
    }
    onEventRemindTimeChange();
}

function onEventRemindToggle(el) {
    Store.settings.eventRemind = !!el.checked;
    Store.save();
}

/**
 * 切界面语言。
 *
 * 专注中不让切：切语言要整页重载，正在计时的这一场会当场断掉——
 * 数据上会留下一条"异常退出"。与其让他事后发现少了一场，不如现在说清楚。
 * 其余情况直接换，页面重载 200 毫秒，数据都在本地不动。
 */
function onLangChange(el) {
    const v = el.value;
    if (!window.I18N) return;

    if (isFocusing) {
        el.value = I18N.current();
        showModal(T('专注中先不切语言'), `
            <p>${T('切换界面语言要重新加载窗口，这一场会被中断。')}</p>
            <p style="font-size:13px;color:var(--ink-3);margin-top:10px;">
                ${T('等这一场结束，或者点「提前结束」之后再切。计时和数据都不会丢。')}</p>`);
        return;
    }

    I18N.setLang(v);   // 内部会存设置并 reload
}

/** 日程表单的初始状态：日期默认今天（加"今天之内要做的事"占九成），
 *  提醒下拉跟着"有没有填时间"变，开关状态从设置读回来 */
function initEventForm() {    const date = document.getElementById('ev-date');
    if (date && !date.value) date.value = Store.todayKey();
    fillEventRemindOptions();
    const clock = document.getElementById('ev-remind-clock');
    if (clock && !clock.value) clock.value = Store.DEFAULT_REMIND_CLOCK || '08:00';
    const on = document.getElementById('ev-remind-on');
    if (on) on.checked = Store.settings.eventRemind !== false;
    onEventRemindTimeChange();
    // 回车就加，和任务输入框一个手感
    const title = document.getElementById('ev-title');
    if (title) {
        title.addEventListener('keypress', (e) => { if (e.key === 'Enter') addEventFromForm(); });
    }
}

function addEventFromForm() {
    const title = document.getElementById('ev-title');
    const date = document.getElementById('ev-date');
    const time = document.getElementById('ev-time');
    const tip = document.getElementById('ev-tip');
    const say = (msg, bad) => {
        if (!tip) return;
        tip.textContent = msg;
        tip.classList.toggle('is-bad', !!bad);
    };

    if (!title || !title.value.trim()) {
        say(T('先写清楚要做什么——「交电路实验报告」比「实验」有用得多。'), true);
        if (title) title.focus();
        return;
    }
    if (!date || !date.value) {
        say(T('选一个日期。只填日期也行，当天早上会提醒。'), true);
        if (date) date.focus();
        return;
    }

    const ev = Store.addEvent({
        title: title.value,
        date: date.value,
        time: time ? time.value : '',
        remindDays: currentRemindDays(),
        remindClock: (document.getElementById('ev-remind-clock') || {}).value || '08:00',
    });
    if (!ev) {
        say('日期读不出来，检查一下是不是 2026-12-03 这种格式。', true);
        return;
    }

    // 提醒晚于截止这种"设了等于没设"，写进去之后把话说明白，
    // 但不要拦住——用户可能就是想先把事记下来，回头再调
    const warn = Store.checkRemind(ev);

    title.value = '';
    const when = shortDay(ev.date) + ' ' + (ev.time || T('全天'));
    const at = Store.eventRemindAt(ev);
    // 事项行跟着「正看的那一周」走。加到别的周去，格子当然不动——
    // 不说一句，人会以为又没加上
    const wkView = ttViewWeek == null ? Store.currentWeekNo() : ttViewWeek;
    const offWeek = !ttWeekHasDate(wkView, ev.date);
    const tail = warn
        ? warn
        : (at ? T('{when} 提醒你。', { when: remindLabel(ev) }) : T('未开提醒。'))
            + (offWeek ? T('（这条在 {d}，课表翻到那一周才看得见）', { d: shortDay(ev.date) }) : '');
    say(T('已加入：{when}。', { when }) + tail, !!warn);
    onEventRemindTimeChange();
    refreshEventViews();
}

function toggleEventDone(id, el) {
    Store.updateEvent(id, { done: !!(el && el.checked) });
    refreshEventViews();
}

function removeEventById(id) {
    Store.removeEvent(id);
    refreshEventViews();
}

/**
 * 日程列表。分四组：逾期 / 今天 / 明天 / 之后，已勾掉的收进最后。
 *
 * 为什么分组而不是一张平表：日程最要紧的信息不是"是什么"，是"还有多久"。
 * 平表里今天 23:59 和下个月 15 号长得一样，扫一遍才知道哪个急。
 */
function renderEvents() {
    const box = document.getElementById('event-list');
    if (!box) return;
    const countEl = document.getElementById('event-count');
    const now = Date.now();
    const today = Store.todayKey();

    const tmrDate = new Date();
    tmrDate.setDate(tmrDate.getDate() + 1);
    const tmr = Store.dayKey(tmrDate);

    const rows = Store.events().map((e) => {
        const due = Store.eventDue(e);
        return { e, due, t: due ? due.getTime() : Infinity };
    });

    const open = rows.filter((x) => !x.e.done).sort((a, b) => a.t - b.t);
    const done = rows.filter((x) => x.e.done).sort((a, b) => b.t - a.t);

    const buckets = [
        { key: 'late', label: T('已过期'), list: [] },
        { key: 'today', label: T('今天'), list: [] },
        { key: 'tmr', label: T('明天'), list: [] },
        { key: 'later', label: T('之后'), list: [] },
        { key: 'done', label: T('已完成'), list: [] },
    ];
    open.forEach((x) => {
        if (x.t < now) buckets[0].list.push(x);
        else if (x.e.date === today) buckets[1].list.push(x);
        else if (x.e.date === tmr) buckets[2].list.push(x);
        else buckets[3].list.push(x);
    });
    buckets[4].list = done;

    // 标题那行数字：只说今天和逾期，说总数没意义（总数只会越来越大）。
    // 「今天」只数还没过点的——已经过点的今天那几件在「已过期」里报，
    // 两边都算一遍会变成"今天 2 件 · 逾期 2 件"却只看到一行
    if (countEl) {
        const openToday = open.filter((x) => x.e.date === today && x.t >= now).length;
        const late = buckets[0].list.length;
        const en = window.I18N && I18N.isEnglish();
        const parts = [];
        if (openToday) parts.push(en ? `${openToday} today` : `今天 ${openToday} 件`);
        if (late) parts.push(en ? `${late} overdue` : `逾期 ${late} 件`);
        const wrap = (s) => (en ? ` (${s})` : `（${s}）`);
        countEl.textContent = parts.length
            ? wrap(parts.join(' · '))
            : (rows.length ? wrap(en ? 'all clear' : '都清完了') : '');
        countEl.style.cssText = 'font-weight:400;font-size:12px;color:' + (late ? 'var(--accent)' : 'var(--ink-3)') + ';';
    }

    if (!rows.length) {
        box.innerHTML = '<p class="empty-tip">' + T('还没有日程。上面填一件——比如「周五之前交实验报告」，选个日期，回车。') + '</p>';
        return;
    }

    const html = buckets.filter((b) => b.list.length).map((b) => {
        const items = b.list.map((x) => {
            const e = x.e;
            const late = !e.done && x.t < now;
            const when = shortDay(e.date) + ' ' + (e.time || T('全天'));
            const left = e.done
                ? ''
                : `<span class="${late ? 'ev-late' : ''}">${late ? T('已过') : T('还剩')} ${humanSpan(x.t - now)}</span>`;
            return `<div class="ev-row${late ? ' is-late' : ''}${e.done ? ' is-done' : ''}">
                <input type="checkbox"${e.done ? ' checked' : ''}
                       onchange="toggleEventDone('${e.id}', this)"
                       aria-label="标记完成">
                <div class="ev-main">
                    <div class="ev-title">${escapeHTML(e.title)}</div>
                    <div class="ev-meta">
                        <span>${when}</span>
                        ${left}
                        <span>${(window.I18N && I18N.isEnglish()) ? 'Remind: ' : '提醒：'}${remindLabel(e)}</span>
                        ${e.note ? `<span>${escapeHTML(e.note)}</span>` : ''}
                    </div>
                </div>
                <button type="button" class="ev-x" onclick="removeEventById('${e.id}')"
                        title="删除">×</button>
            </div>`;
        }).join('');
        return `<div class="ev-group">${b.label}</div>${items}`;
    }).join('');

    box.innerHTML = html;
}

/**
 * 到点提醒。挂在现有的 30 秒心跳上，不另起定时器——
 * 多一个 setInterval 就多一个"什么时候被清掉"的问题。
 *
 * 只认「到点后 10 分钟内」这一个窗口：关了一夜电脑，第二天开机不该
 * 把昨晚漏掉的五六条一起弹出来。那不是提醒，那是罚单。
 */
function checkEventReminders() {
    if (!Store.settings.eventRemind) return;
    const now = Date.now();
    const WINDOW = 10 * 60000;
    let fired = 0;

    Store.events().forEach((e) => {
        if (e.done || e.firedAt) return;
        const at = Store.eventRemindAt(e);
        if (!at) return;
        const t = at.getTime();
        if (now < t || now > t + WINDOW) return;
        e.firedAt = new Date().toISOString();
        fireEventReminder(e);
        fired += 1;
    });

    if (fired) {
        Store.save();          // firedAt 必须落盘，否则重启后会重复提醒
        renderEvents();
        renderDailyBrief();
    }
}

function fireEventReminder(e) {    const due = Store.eventDue(e);
    const when = shortDay(e.date) + (e.time ? ' ' + e.time : ' 全天（23:59 截止）');
    const left = due ? due.getTime() - Date.now() : 0;
    const sub = left > 60000
        ? `还有 ${humanSpan(left)} · 截止 ${when}`
        : `到点了 · ${when}`;

    // 应用内轻提示：窗口在前台时，系统通知往往被折叠，只有这一条看得见。
    // 点一下直接跳到日程那一页——提示里说"还有 2 小时"，人会想顺手把它勾掉
    pushToast('日程提醒', e.title, sub, goTimetable);

    if (window.Sound && typeof Sound.alert === 'function') {
        try { Sound.alert(); } catch (_) { }
    }

    // 窗口在后台才发系统通知 + 闪任务栏。前台已经有一条了，
    // 再发通知等于同一件事说两遍
    if (!document.hasFocus()) {
        if (Store.settings.notifyFlash !== false && window.host && window.host.setFlash) {
            window.host.setFlash(true).catch(() => { });
        }
        if (Store.settings.notifyDesktop !== false && 'Notification' in window) {
            try {
                const n = new Notification('日程提醒 · ' + (e.time || '全天'), {
                    body: e.title + '\n' + sub,
                    tag: 'ev-' + e.id,
                });
                n.onclick = () => {
                    if (window.host && window.host.focusWindow) window.host.focusWindow();
                    const nav = [...document.querySelectorAll('.nav-btn')]
                        .find((b) => (b.getAttribute('onclick') || '').includes('tab-timetable'));
                    if (nav) switchTab('tab-timetable', nav);
                    n.close();
                };
            } catch (_) { /* 系统禁了通知，还有提示音和托盘图标 */ }
        }
    }
}


/** 分心去向的显示名：有域名就写域名，没有就把进程名换成中文 */
function placeLabel(item) {
    if (!item) return '';
    if (item.site) return item.site;
    const app = item.app || item.key || '';
    return (window.AppRules && AppRules.label) ? AppRules.label(app) : app;
}

function renderTop3() {
    const list = document.getElementById('top3-list');
    if (!list) return;

    const arr = Store.topPlaces(7, 3);
    if (arr.length === 0) {
        list.innerHTML = '<li class="empty-tip">' + T('近 7 天没有分心记录。开始一次专注后自动记录。') + '</li>';
        return;
    }
    list.innerHTML = arr.map((item) =>
        `<li><span>${escapeHTML(placeLabel(item))}</span><span style="color:var(--accent);">${T('{n} 次', { n: item.count })}</span></li>`
    ).join('');
}

function renderCalendar() {
    const box = document.getElementById('calendar-box');
    if (!box) return;

    const now = new Date();
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const todayDate = now.getDate();

    // 真实打卡：某天有完成的会话才算
    const done = new Set();
    Store.data.sessions.forEach((s) => {
        if (s.aborted || !s.minutes) return;
        if (s.day && s.day.startsWith(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`)) {
            done.add(Number(s.day.split('-')[2]));
        }
    });

    let html = '';
    for (let i = 1; i <= days; i++) {
        const c = done.has(i);
        const isToday = i === todayDate;
        // 颜色交给 css/refine.css 的 .cal-day，别在这里写死浅灰——
        // 夜间模式下写死的 #f9f9f9 会变成一排白方块
        html += `<div class="cal-day${c ? ' is-done' : ''}${isToday ? ' is-today' : ''}">${i}</div>`;
    }
    box.innerHTML = html;
}

// ---------------------------------------------------------------------------
// 修习白皮书
//
// 原来是一个小弹窗，只能塞四行。这里把它铺开成一张卡片：
// 每一项都从 Store 直接算，不乘任何"感觉系数"，导出 CSV 能逐条对上。
// ---------------------------------------------------------------------------
/**
 * 白皮书的全部数字。
 *
 * 抽出来是因为它有两个出口：页面上的格子，和「存成图片」里的格子。
 * 两处各算一遍迟早会算出两个数——图上写 12 次、页面上写 11 次，
 * 用户第一眼就会发现，然后整份报告都不可信了。
 */
function annualStats() {
    const done = Store.data.sessions.filter((s) => !s.aborted && s.minutes > 0);
    if (done.length === 0) return null;

    const lv = Store.level();
    const total = lv.total;
    const hours = (total / 60).toFixed(1);
    const days = new Set(done.map((s) => s.day)).size;

    const aborted = Store.data.sessions.filter((s) => s.aborted && s.minutes > 0).length;
    const abortRate = Math.round((aborted / Math.max(1, done.length + aborted)) * 100);

    // 最专注的一天：按当天完成分钟数取最大
    const byDay = new Map();
    done.forEach((s) => byDay.set(s.day, (byDay.get(s.day) || 0) + s.minutes));
    const bestDay = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0] || ['-', 0];

    const bestHours = Store.bestFocusHours(1);
    const bestHour = bestHours.length ? `${pad(bestHours[0].hour)}:00` : T('样本不足');
    const top = Store.topPlaces(7, 1)[0];
    const reviews = Store.data.reviews.filter((r) => r.done).length;
    const badges = Store.data.badges.length;
    const badgeTotal = Store.badgeCatalog ? Store.badgeCatalog().length : 12;

    return {
        abortRate,
        cells: [
            { label: T('累计专注'), value: total, unit: T('分钟') },
            { label: T('折合小时'), value: hours, unit: T('小时') },
            { label: T('有效天数'), value: days, unit: T('天') },
            { label: T('完成场次'), value: done.length, unit: T('次') },
            // 平均每场：总时长 ÷ 场次，和上面两个数能互相验算。
            // 12 项刚好排满长图的两列六行，不留空格
            { label: T('平均每场'), value: Math.round(total / Math.max(1, done.length)), unit: T('分钟') },
            { label: T('中断率'), value: abortRate, unit: '%' },
            { label: T('当前等级'), value: T(lv.name), unit: '' },
            { label: T('最专注的一天'), value: bestDay[0], unit: T('（{n} 分钟）', { n: bestDay[1] }) },
            { label: T('最稳的时段'), value: bestHour, unit: '' },
            { label: T('最常分心去'), value: top ? placeLabel(top) : T('还没有记录'), unit: top ? T('（近 7 天 {n} 次）', { n: top.count }) : '' },
            { label: T('复习完成'), value: reviews, unit: T('条') },
            { label: T('已解锁徽章'), value: `${badges}/${badgeTotal}`, unit: '' },
        ],
    };
}

function renderAnnual() {
    const box = document.getElementById('annual-body');
    if (!box) return;

    const st = annualStats();
    if (!st) {
        box.innerHTML = `<p class="empty-tip">${T('还没有完成的专注。做完一次，这一页就会长出数字。')}</p>`;
        return;
    }

    const cell = (c) => `
        <div class="annual-item">
            <p>${c.label}</p>
            <b>${c.value}</b><span>${c.unit || ''}</span>
        </div>`;

    box.innerHTML = st.cells.map(cell).join('')
        + `<p class="annual-note">${T('这些数字全部由本地会话记录算出，没有任何一项是估的。想核对：点上面的「导出 CSV」，每一场专注对应一行。')}
            ${st.abortRate >= 50 ? T('中断率偏高，先把单次时长压到 15 分钟试试，别硬撑 25。') : ''}</p>`;
}

// ---------------------------------------------------------------------------
// 拖延预警
//
// 不用"连续 N 天未完成任务"这种判据——任务状态本身就可能没更新。
// 用更硬的事实：连续多少天没有任何一次完成的专注。这个骗不了人。
// ---------------------------------------------------------------------------
function idleStreak() {
    const keyOf = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
    const hasDone = (k) => Store.data.sessions.some((s) => s.day === k && !s.aborted && s.minutes > 0);
    let n = 0;
    const d = new Date();
    for (let i = 1; i <= 30; i++) {
        d.setDate(d.getDate() - 1);
        if (hasDone(keyOf(d))) break;
        n++;
    }
    return n;
}

function renderPlanWarn() {
    const box = document.getElementById('plan-warn');
    if (!box) return;

    // 新装用户不该被骂「你已经 3 天没专注了」
    if (Store.data.sessions.length === 0) { box.innerHTML = ''; return; }

    const n = idleStreak();
    if (n < 3) { box.innerHTML = ''; return; }

    box.innerHTML = `<p style="font-size:13px;line-height:1.8;color:var(--accent);margin-bottom:10px;">
        已经连续 <b>${n}</b> 天没有完成一次专注。不用补，先做 10 分钟就算接上——
        断掉的是节奏，不是能力。</p>`;
}

// 自定义奖励：每完成 N 个专注，把用户自己写的那句话还给他
function checkReward() {
    const s = Store.settings;
    const text = String(s.rewardText || '').trim();
    if (!text) return '';

    const every = Math.max(2, s.rewardEvery || 10);
    const done = Store.data.sessions.filter((x) => !x.aborted && x.minutes > 0).length;
    const due = Math.floor(done / every);
    const given = s.rewardGiven || 0;
    if (due <= given) return '';

    s.rewardGiven = due;
    Store.save();
    return text;
}

// ---------------------------------------------------------------------------
// 今日诊断：打开就给一句话
//
// 全部由模板拼句，不调模型。理由：打开应用的第一秒不该等网络，
// 也不该因为没填 Key 就一片空白。数据不足时只写事实，不评价。
// ---------------------------------------------------------------------------
function renderDailyBrief() {
    const box = document.getElementById('daily-brief');
    if (!box) return;

    const st = Store.statsOfDay(Store.todayKey());
    const min = st.minutes + liveFocusMinutes();
    const goal = Store.settings.dailyGoalMin || 120;
    const top = Store.topPlaces(7, 1)[0];
    const plan = Store.planIds();
    const parts = [];

    if (min === 0) {
        parts.push(T('今天还没开始。目标 {goal} 分钟，先做 15 分钟，把身子坐进椅子就够了。', { goal }));
    } else if (min < goal) {
        parts.push(T('今天 <b>{min}</b> 分钟，离目标还差 <b>{left}</b> 分钟。', { min, left: goal - min }));
    } else {
        parts.push(T('今天 <b>{min}</b> 分钟，目标已经够了。剩下的时间留给复习，别再开新坑。', { min }));
    }

    if (st.distractPerHour >= 6) {
        parts.push(T('分心率 <b>{rate}</b> 次／小时偏高，把手机放到看不见的地方，比靠意志力管用。', { rate: st.distractPerHour }));
    }
    // 日程排在专注进度后面、分心前面：它是"外部有时间点的事"，
    // 比"你今天坐得够不够"更硬——坐得再久，报告没交也是没交
    const lateEv = Store.eventsOverdue ? Store.eventsOverdue() : [];
    const todayEv = Store.eventsToday ? Store.eventsToday() : [];
    if (lateEv.length) {
        // 「最早的」而不是「最近的」：eventsOverdue 按截止时刻正序，
        // 第一件是拖得最久的那件，不是时间上离现在最近的那件
        parts.push(T('有 <b>{n}</b> 件日程过点了还没勾掉，最早的是「{title}」。', {
            n: lateEv.length, title: escapeHTML(lateEv[0].title),
        }));
    }
    if (todayEv.length) {
        parts.push(T('今天还有 <b>{n}</b> 件到期。', { n: todayEv.length }));
    }
    if (top && top.count >= 2) {
        parts.push(T('近 7 天分心最常去 <b>{place}</b>，{n} 次。', {
            place: escapeHTML(placeLabel(top)), n: top.count,
        }));
    }
    if (plan.length && min === 0) {
        parts.push(T('今日三件事已经排了 {n} 件，挑最轻的那件开个头。', { n: plan.length }));
    }

    box.innerHTML = parts.join(' ');
}

// ---------------------------------------------------------------------------
// 中断归因：读用户自己选的原因，不猜
// ---------------------------------------------------------------------------
const ABORT_HINT = {
    '困了': '困是生理问题，不是意志问题。把这一场挪到睡够之后的上午，比硬撑有用。',
    '被打断': '被打断多半是时段选得不对。换到别人不会来找你的那两小时。',
    '不想做': '不想做通常不是懒，是任务切得太大。下一次只做它的第一步，做 10 分钟就停。',
    '计划有变': '计划有变不是失败，是重排。把它写回任务树，别留在脑子里占地方。',
};

function renderAbortInsight() {
    const box = document.getElementById('abort-insight');
    if (!box) return;

    const from = Date.now() - 14 * 86400000;
    const arr = Store.data.sessions.filter((s) => s.aborted && s.startedAt
        && new Date(s.startedAt).getTime() >= from && s.reason);

    if (arr.length < 3) {
        box.innerHTML = `<p style="font-size:12px;color:var(--ink-3);line-height:1.8;">
            ${T('中断满 3 次、并且选过原因之后，这里会给出归因。')}</p>`;
        return;
    }

    const cnt = new Map();
    arr.forEach((s) => cnt.set(s.reason, (cnt.get(s.reason) || 0) + 1));
    const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0];
    const pct = Math.round((top[1] / arr.length) * 100);

    box.innerHTML = `<p style="font-size:13px;line-height:1.9;color:var(--ink-2);">
            ${T('近 14 天中断 {n} 次，最常见的是「{reason}」（{times} 次，{pct}%）。', { n: `<b>${arr.length}</b>`, reason: `<b>${escapeHTML(T(top[0]))}</b>`, times: top[1], pct })}
        </p>
        <p style="font-size:13px;line-height:1.9;color:var(--ink-2);margin-top:4px;">
            ${T(ABORT_HINT[top[0]] || '原因分布已经记下来了，攒够两周再回来看趋势。')}
        </p>
        <button class="mini-btn" style="margin-top:6px;" onclick="aiExplainAborts()">${T('让先生说一句')}</button>
        <div id="abort-ai-tip" style="font-size:13px;color:var(--ink-2);line-height:1.9;margin-top:8px;"></div>`;
}

async function aiExplainAborts() {
    const tip = document.getElementById('abort-ai-tip');
    if (!tip) return;

    const from = Date.now() - 14 * 86400000;
    const arr = Store.data.sessions.filter((s) => s.aborted && s.startedAt
        && new Date(s.startedAt).getTime() >= from && s.reason);
    if (arr.length === 0) { tip.textContent = T('还没有可用的中断记录。'); return; }

    tip.textContent = T('正在想…');
    const lines = arr.map((s) => `${s.reason}｜${s.minutes} 分钟｜${s.task}`).join('\n');
    try {
        const text = await askAI(
            '你是学习教练。下面是用户最近两周主动记录的中断原因。用不超过三句话指出一个具体可改的点，'
            + '不要安慰，不要罗列，不要给大道理。',
            lines
        );
        tip.textContent = text;
    } catch (e) {
        tip.textContent = formatAIError(e);
    }
}

// ---------------------------------------------------------------------------
// 长文速读：摘要 / 翻译 / 讲人话
// 复用同一条 AI 通道，不开新页面
//
// 2026-11-26 加文件入口。三件事要分开看：
//   文档（pdf/docx/txt…）→ 本地抽出文字，还是走原来的文字模型，模型不用换
//   图片 → 必须走视觉模型。文字模型收到图片会直接 400，这不是我们能绕过的
//   粘贴的文字 → 原路径，一行没改
// ---------------------------------------------------------------------------

// 一次送给模型的字数上限。8000 是原来贴字的上限，文档动辄两三万，
// 压到 20000：glm-4-flash 的上下文放得下，输出质量也还没明显塌
const DIGEST_MAX = 20000;

// 当前挂在结果上的文件。null = 走粘贴文字那条路
let digestFile = null;

function digestSetTip(html, isError) {
    const tip = document.getElementById('digest-file-tip');
    if (!tip) return;
    if (!html) { tip.style.display = 'none'; tip.innerHTML = ''; return; }
    tip.style.display = 'flex';
    tip.style.color = isError ? 'var(--accent)' : '';
    tip.innerHTML = html;
}

/** 挂了文件 / 没挂文件，这块区域长得不一样，class 和按钮文案一起换 */
function digestSetFileState(has) {
    const drop = document.getElementById('digest-drop');
    if (drop) drop.classList.toggle('has-file', has);
    const btn = document.getElementById('digest-pick-btn');
    if (btn) btn.textContent = has ? T('换一个') : T('选文件');
}

function clearDigestFile() {
    digestFile = null;
    digestSetTip('');
    digestSetFileState(false);
}

function fmtSize(n) {
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' 字节';
}

/** 解析结果 → 界面上的那一行提示 */
function digestShowFile(r) {
    if (!r.ok) {
        digestFile = null;
        digestSetFileState(false);
        digestSetTip(`<b>读不了</b> <span class="meta">${escapeHTML(r.name || '')}</span>　${escapeHTML(r.message || '')}`
            + `<button class="mini-btn" onclick="clearDigestFile()">知道了</button>`, true);
        return;
    }

    digestFile = r;
    digestSetFileState(true);
    const meta = r.kind === 'image'
        ? `${r.width}×${r.height} · 需要能看图的模型`
        : (r.pages ? `${r.pages} 页 · ` : '') + `${(r.text || '').length} 字`;
    const kindName = { pdf: 'PDF', docx: 'Word', image: '图片' }[r.kind] || '文本';

    digestSetTip(`<div class="digest-file-main"><b>${escapeHTML(r.name)}</b>`
        + `<span class="meta">${kindName} · ${fmtSize(r.size)} · ${meta}</span></div>`
        + `<button class="mini-btn" onclick="clearDigestFile()">去掉</button>`);
}

async function loadDigestFile(filePath) {
    digestSetTip('正在读…');
    try {
        const r = await window.doc.read(filePath);
        digestShowFile(r);
    } catch (e) {
        digestSetTip(`读取出错：${escapeHTML(String(e && e.message || e))}`, true);
    }
}

async function pickDigestFile() {
    if (!window.doc) { alert('请用 npm start 启动，不要直接双击 html。'); return; }
    const r = await window.doc.pick();
    if (!r || r.canceled) return;
    await loadDigestFile(r.file);
}

/** 拖拽绑定。整页都要挡默认行为，否则浏览器会直接把文件当页面打开 */
function bindDigestDnd() {
    const drop = document.getElementById('digest-drop');
    const panel = document.getElementById('digest-panel');
    if (!drop || !panel) return;

    const over = (on) => drop.classList.toggle('over', on);

    panel.addEventListener('dragenter', (e) => { e.preventDefault(); over(true); });
    panel.addEventListener('dragover', (e) => { e.preventDefault(); over(true); });
    panel.addEventListener('dragleave', (e) => {
        // 在子元素之间移动也会触发 dragleave，relatedTarget 还在面板里就不该灭
        if (e.relatedTarget && panel.contains(e.relatedTarget)) return;
        over(false);
    });
    panel.addEventListener('drop', async (e) => {
        e.preventDefault();
        over(false);
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (!f) return;
        const p = window.doc && window.doc.pathOf ? window.doc.pathOf(f) : '';
        if (!p) {
            digestSetTip('这个文件拿不到本机路径（可能是从网页直接拖的）。先存到磁盘，再用「选文件」。', true);
            return;
        }
        await loadDigestFile(p);
    });

    // 拖到页面别处时，浏览器默认会导航到那个文件，把应用整个替换掉
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());
}

async function aiDigest(kind) {
    const input = document.getElementById('digest-input');
    const box = document.getElementById('digest-result');
    const typed = input ? input.value.trim() : '';

    const isImage = digestFile && digestFile.kind === 'image';
    const fileText = digestFile && digestFile.kind !== 'image' ? String(digestFile.text || '').trim() : '';

    if (!isImage && !fileText && !typed) {
        if (box) {
            box.style.display = '';
            box.innerHTML = '<span style="color:var(--accent);">先贴一段材料，或者点上面的「选文件」。</span>';
        }
        return;
    }

    const sysMap = {
        summary: '把用户给的材料压成不超过 5 条要点，每条一行，不写导语、不写总结。',
        translate: '把材料译成简体中文。保留专业术语原文并用括号标注，不加解释、不删内容。',
        explain: '用大一学生能听懂的话解释这段材料在讲什么，举一个具体例子，不超过 200 字。',
    };
    const what = sysMap[kind] ? '' : '简洁地回答用户。';

    if (box) { box.style.display = 'block'; box.textContent = T('处理中…'); }

    try {
        // ---- 图片：必须视觉模型 ----
        if (isImage) {
            const imgSys = {
                summary: '你在看一张学习材料的截图或照片。用不超过 5 条要点说出它讲了什么，每条一行，不写导语。看不清的地方直说看不清，不要猜。',
                translate: '你在看一张学习材料的截图或照片。把图里的文字尽量完整地转写成简体中文，公式和符号保持原样，不加解释、不要润色。',
                explain: '你在看一张学习材料的截图或照片。用大一学生能听懂的话解释它在讲什么，举一个具体例子，不超过 200 字。',
            }[kind] || '你在看一张图片。用中文简洁说明它是什么。';

            const content = [
                { type: 'text', text: typed || '请看这张图。' },
                { type: 'image_url', image_url: { url: digestFile.dataUrl } },
            ];
            const r = await askAI(imgSys, content);
            if (box) box.textContent = r;
            return;
        }

        // ---- 文档 / 粘贴文字：走文字模型 ----
        let body = fileText || typed;
        let note = '';

        if (fileText && typed) {
            // 文件是材料，粘贴的字当作附加问题，比默默丢掉更有用
            body = `${fileText}\n\n（用户补充的要求：${typed}）`;
        }

        const total = body.length;
        if (total > DIGEST_MAX) {
            body = body.slice(0, DIGEST_MAX);
            note = `原文 ${total} 字，这次只送了前 ${DIGEST_MAX} 字。`;
        }

        const src = fileText ? `材料来自文件「${digestFile.name}」，是程序自动抽出的文字，段落和表格可能有错行。\n\n` : '';
        const r = await askAI(sysMap[kind] || what, src + body);

        if (box) {
            box.textContent = (note ? `（${note}）\n\n` : '') + r;
        }
    } catch (e) {
        if (box) box.textContent = formatAIError(e);
    }
}

function renderDistractionLog() {
    const box = document.getElementById('distraction-log');
    if (!box) return;

    const all = Store.data.distractions.filter((d) => d.day === Store.todayKey());
    // 只把「真的走神」列出来。切到 Word 写笔记、看 PDF 这些也记了，
    // 但混在「今日分心」标题下面会让人以为自己一天走了八次神。
    // 注意：离开电脑（kind=idle）2026-11-21 起算分心，会出现在下面这个列表里
    const counted = all.filter((d) => d.counted !== false);
    const neutral = all.length - counted.length;

    // 未计入的那些也要列出来。
    //
    // 原来只写一句「另有 N 条学习记录」——用户看到的是「应用什么都没记」，
    // 尤其纸面模式开着的时候（那一场只计娱乐/社交），整块面板是空的，
    // 而浏览器那边明明有时长。记录本身是事实，计不计数是另一回事，
    // 不该因为不计就藏起来
    const one = (d, dim) => {
        const time = new Date(d.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        // 离开电脑记的是几百秒，写成「360 秒」得让用户自己换算。
        // 超过一分钟就换成分钟，和 detail 里的说法对齐
        const sec = Number(d.seconds) || 0;
        const dur = sec >= 60 ? T('（{n} 分钟）', { n: Math.round(sec / 60) }) : (sec ? T('（{n} 秒）', { n: sec }) : '');
        // detail 里本来就有应用名（「切到 B站」），再补一个「· B站」就成了
        // 「切到 B站（120 秒）· B站」。只有 detail 里没提到时才补。
        // 优先用落库时存下的显示名：进程名是 xinghe、人看到的是「星河影音」，
        // 拿进程名补就成了「· xinghe」
        const appLabel = d.appLabel
            || (d.app && window.AppRules ? AppRules.label(d.app) : '');
        const where = appLabel && String(d.detail || '').indexOf(appLabel) === -1
            ? ` <span style="color:var(--ink-3);">· ${escapeHTML(appLabel)}</span>`
            : '';
        // 归因按钮只给计入的那些：问「这次为什么走神」，前提是它算一次走神。
        // 待确认的那条先给「算 / 不算」——那是比归因更前置的问题
        const why = d.aiPending
            ? `<span class="ai-ask">`
                + `<button class="log-why" onclick="answerAiFun('${d.id}',1)" title="算一次分心">${T('算')}</button>`
                + `<button class="log-why" onclick="answerAiFun('${d.id}',0)" title="不算，只留记录">${T('不算')}</button>`
                + `</span>`
            : dim
                ? `<span class="log-mute">${d.kind === 'binge' ? T('连续') : T('未计入')}</span>`
                : (d.why
                    ? `<button class="log-why is-set" onclick="askDistractionWhy('${d.id}')"
                               title="标过了，点一下可以改">${escapeHTML(d.why)}</button>`
                    : `<button class="log-why" onclick="askDistractionWhy('${d.id}')"
                               title="这一步是累了、还是被勾走的">补原因</button>`);
        return `<div class="log-row${dim ? ' is-mute' : ''}"><span class="log-time">${time}</span>`
            + `<span class="log-detail">${escapeHTML(d.detail || d.kind)}${dur}${where}</span>${why}</div>`;
    };

    if (counted.length === 0 && neutral === 0) {
        box.innerHTML = '<p class="empty-tip">今日没有分心记录。保持住。</p>';
        refreshAiFunBar();
        return;
    }

    const head = counted.length
        ? counted.slice(-8).reverse().map((d) => one(d, false)).join('')
        : `<p class="empty-tip">${T('今日没有计入分心的记录。下面这些照常记着，只是不算走神。')}</p>`;

    // 未计入的只铺最近 4 条：它们是「备查」，不是主角，铺满会把真正要看的
    // 那几条挤下去。待确认的排最前面——它们需要人动手，不是备查
    const quietAll = all.filter((d) => d.counted === false);
    const pend = quietAll.filter((d) => d.aiPending);
    const rest = quietAll.filter((d) => !d.aiPending);

    const askBlock = pend.length
        ? `<p class="log-sub">${T('等你决定 · {n} 条', { n: pend.length })}</p>`
            + pend.slice(-4).reverse().map((d) => one(d, true)).join('')
        : '';

    const quiet = rest.length
        ? `<p class="log-sub">${T('未计入 · {n} 条（学习 / 中性网页 / 用途不明的软件 / 连续刷）', { n: rest.length })}</p>`
            + rest.slice(-6).reverse().map((d) => one(d, true)).join('')
        : '';

    box.innerHTML = head + askBlock + quiet;

    renderWhySummary();
    // 列表和条子是同一条记录的两个出口，别让它们各说各的
    refreshAiFunBar();
}

/**
 * 今天的分心归因汇总。
 *
 * 没有这一行，「补原因」就只是一堆散标签——用户标完看不出有什么用，
 * 也就不会再标。有它才有回路：标三次能看出「今天主要是累了」。
 */
function renderWhySummary() {
    const box = document.getElementById('why-summary');
    if (!box) return;

    const r = Store.distractionReasons ? Store.distractionReasons(0, Store.todayKey())
        : { items: [], tagged: 0, total: 0 };

    if (!r.total) { box.innerHTML = ''; return; }

    if (!r.tagged) {
        box.innerHTML = `<p class="why-tip">今天 ${r.total} 次走神还没标原因。
            点每条右边的「补原因」，标几次就能看出是累了，还是被哪件事勾走的。</p>`;
        return;
    }

    const parts = r.items.map((it) => `${escapeHTML(it.why)} <b>${it.count}</b>`).join(' · ');
    const rest = r.total - r.tagged;
    box.innerHTML = `<p class="why-line">今天 ${r.total} 次走神，标了 ${r.tagged} 次：${parts}`
        + (rest > 0 ? `<span class="why-rest">（还有 ${rest} 条没标）</span>` : '')
        + '</p>';
}

function askDistractionWhy(id) {
    const ev = Store.data.distractions.find((x) => x.id === id);
    if (!ev) return;

    const sec = Number(ev.seconds) || 0;
    const dur = sec >= 60 ? `（${Math.round(sec / 60)} 分钟）` : (sec ? `（${sec} 秒）` : '');
    const opts = (Store.DISTRACT_WHY || []).map((w) =>
        `<button type="button" onclick="pickDistractionWhy('${id}','${w}')">${w}</button>`
    ).join('');

    showModal(T('这次为什么走了神'), `
        <p style="font-size:14px;">${escapeHTML(ev.detail || T('一次分心'))}${dur}</p>
        <p style="font-size:13px;color:var(--ink-2);margin:12px 0 10px;">${T('选一个最接近的。不选也行——归因是给你自己看的，不是交作业。')}</p>
        <div class="btn-group">${opts}</div>
        <div class="why-custom-row">
            <input id="why-custom" class="why-input" maxlength="12"
                   placeholder="${T('或者自己写一句（最多 12 字）')}"
                   onkeydown="if(event.key==='Enter'){event.preventDefault();pickCustomWhy('${id}')}">
            <button type="button" class="mini-btn" onclick="pickCustomWhy('${id}')">${T('记下')}</button>
        </div>
        ${ev.why ? `<p style="margin-top:12px;"><button class="mini-btn"
            onclick="pickDistractionWhy('${id}','')">${T('清掉这个标签')}</button></p>` : ''}
    `);
}

/** 自己写的那句原因。空着就什么都不做，别把空标签存进去 */
function pickCustomWhy(id) {
    const el = document.getElementById('why-custom');
    const v = el ? String(el.value || '').trim() : '';
    if (!v) { if (el) el.focus(); return; }
    Store.setDistractionWhy(id, v);
    closeModal();
    renderDistractionLog();
}

function pickDistractionWhy(id, why) {
    Store.setDistractionWhy(id, why);
    closeModal();
    renderDistractionLog();
}

// ===========================================================================
// 成长系统
// ===========================================================================
// 最近两周的迷你柱图。
//
// 等级讲「总共坐了多少」，连续讲「没断过几天」，都不回答「这两周我到底
// 有没有在动」——一个连续 30 天的人和一个刚捡回来的人，看等级是看不出差别的。
//
// 十四根柱子，div 就够，不为这点东西再起一个 echarts 实例。
function renderMiniBars() {
    const box = document.getElementById('mini-bars');
    if (!box) return;

    const DAYS = 14;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const buckets = [];
    for (let i = DAYS - 1; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        buckets.push({ key: dateKeyOf(d), day: d.getDate(), min: 0 });
    }
    const map = new Map(buckets.map((b) => [b.key, b]));

    Store.data.sessions.forEach((s) => {
        const k = s.day || (s.startedAt ? Store.dayKey(s.startedAt) : '');
        const b = map.get(k);
        if (b) b.min += (s.minutes || 0);
    });

    // 高度按「这两周里最高的那天」算，但下限按 30 分钟：
    // 全部都是 5 分钟的小打小闹时，5 分钟那根也不该顶满格
    const peak = Math.max(30, ...buckets.map((b) => b.min));
    const total = buckets.reduce((a, b) => a + b.min, 0);
    const active = buckets.filter((b) => b.min > 0).length;

    box.innerHTML = buckets.map((b, i) => {
        const h = b.min > 0 ? Math.max(4, Math.round((b.min / peak) * 44)) : 2;
        const isToday = i === buckets.length - 1;
        const cls = 'mini-bar' + (isToday ? ' is-today' : '') + (b.min > 0 ? ' has-data' : '');
        return `<div class="${cls}" title="${b.key} · ${b.min} 分钟">
            <i style="height:${h}px"></i>
            <em>${b.day}</em>
        </div>`;
    }).join('');

    const sum = document.getElementById('mini-bars-sum');
    if (sum) {
        sum.textContent = total
            ? T('{n} 天有记录 · 共 {time}', { n: active, time: fmtMinutes(total) })
            : T('这两周还没有记录');
    }
}

/**
 * 「数据一览」四个数。
 *
 * 等级讲现在、连续讲没断过、两周柱图讲最近，缺一个「总共攒下了什么」。
 * 这四个数都是现成的，不需要额外记任何东西。
 */
function renderStatBoard() {
    const set = (id, v) => {
        const e = document.getElementById(id);
        if (e) e.textContent = v;
    };

    const list = Store.data.sessions || [];
    const total = list.reduce((a, s) => a + (s.minutes || 0), 0);
    // 完成场次只数「真的坐下来了」的：中断的那场不计
    const done = list.filter((s) => !s.aborted && (s.minutes || 0) > 0);
    const longest = done.reduce((a, s) => Math.max(a, s.minutes || 0), 0);

    const cat = Store.badgeCatalog ? Store.badgeCatalog() : [];
    const owned = cat.filter((b) => (Store.data.badges || []).includes(b.id)).length;

    set('stat-total', total ? fmtMinutes(total) : '—');
    set('stat-count', done.length ? String(done.length) : '—');
    set('stat-longest', longest ? T('{n} 分钟', { n: longest }) : '—');
    set('stat-badges', cat.length ? `${owned} / ${cat.length}` : '—');
}

function renderGrowth() {
    const lv = Store.level();
    const streak = Store.data.streak;

    const set = (id, v) => { const e = document.getElementById(id); if (e) e.innerText = v; };
    set('streak-days', streak.days);
    set('level-name', T(lv.name));
    set('level-total', lv.total);
    set('level-next', lv.nextName
        ? T('距「{name}」还差 {n} 分钟', { name: T(lv.nextName), n: lv.toNext })
        : T('已达最高等级'));

    // 补签卡入口。Store.useStreakCard() 一直有方法、streak.cards 一直有数据，
    // 但界面上没地方点，这个功能等于不存在。
    // 现在按状态说话：能补才给按钮，不能补就说清楚是哪一种不能补——
    // 一个永远点了没反应、或者补出假数字的按钮，比没有按钮更坏
    const cardRow = document.getElementById('streak-card-row');
    if (cardRow) {
        const st = Store.streakCardState ? Store.streakCardState() : { cards: streak.cards || 0, canUse: false, why: 'no-gap' };
        if (st.canUse) {
            cardRow.innerHTML = T('补签卡 <b>{n}</b> 张', { n: st.cards }) + `
                <button class="mini-btn" style="margin-left:8px;" onclick="claimStreakCard()">补上昨天</button>
                <span style="color:var(--ink-3);">（补上后连续打卡接回 ${streak.days + 1} 天）</span>`;
        } else if (st.why === 'no-card') {
            cardRow.innerHTML = T('补签卡已用完。每连续 7 天会补发一张。');
        } else {
            cardRow.innerHTML = T('补签卡 <b>{n}</b> 张', { n: st.cards })
                + ((window.I18N && I18N.isEnglish()) ? ' · ' : '｜')
                + streakWhyText(st.why, st.missed);
        }
    }

    const bar = document.getElementById('level-bar');
    if (bar) {
        const tiers = [0, 300, 1200, 3000, 6000, 6000];
        const idx = tiers.findIndex((t) => lv.total < t);
        const from = idx > 0 ? tiers[idx - 1] : 0;
        const to = idx > 0 ? tiers[idx] : 6000;
        const p = to === from ? 100 : Math.min(100, Math.round(((lv.total - from) / (to - from)) * 100));
        bar.style.width = p + '%';
    }

    // 成就。名单和条件都在 Store.badgeCatalog() 里，这里只画——
    // 原来 main.js 又抄了一份名字表，加一个徽章要改两处，漏一处就不显示
    const cat = Store.badgeCatalog ? Store.badgeCatalog() : [];
    const owned = cat.filter((b) => (Store.data.badges || []).includes(b.id));

    const list = document.getElementById('badge-list');
    if (list) {
        list.innerHTML = owned.length
            ? owned.map((b) => `<span class="badge badge-on" title="${T(b.desc)}">${T(b.name)}</span>`).join('')
            : '<span class="badge-empty">' + T('还没有成就。完成一次专注，第一个就亮了。') + '</span>';
    }

    const cnt = document.getElementById('badge-count');
    if (cnt) cnt.textContent = `${owned.length} / ${cat.length}`;

    const book = document.getElementById('badge-book-list');
    if (book) {
        book.innerHTML = cat.map((b) => {
            const on = owned.indexOf(b) >= 0;
            const pct = b.want ? Math.min(100, Math.round((b.have / b.want) * 100)) : 0;
            const now = on ? T('已获得') : `${Math.min(b.have, b.want)} / ${b.want}${b.unit ? ' ' + T(b.unit) : ''}`;
            return `<div class="badge-row${on ? ' is-on' : ''}">
                <div class="badge-row-head">
                    <span class="badge-row-name">${T(b.name)}</span>
                    <span class="badge-row-now">${now}</span>
                </div>
                <div class="badge-row-desc">${T(b.desc)}</div>
                <div class="badge-row-bar"><i style="width:${pct}%"></i></div>
            </div>`;
        }).join('');
    }
}

// 「全部成就」弹窗。内容直接搬卡片里那份隐藏列表——
// 再写一套模板，两处迟早不一致（以前就抄过一份名字表）
function openBadgeBook() {
    const list = document.getElementById('badge-book-list');
    const cat = Store.badgeCatalog ? Store.badgeCatalog() : [];
    const owned = (Store.data.badges || []).length;
    const rows = list ? list.innerHTML : '';
    showModal(T('全部成就 · {a} / {b}', { a: owned, b: cat.length }), `
        <div class="badge-modal-body">${rows}</div>
        <p class="badge-modal-tip">${T('进度按真实记录算，不是估算。')}</p>`);
}

// ---------------------------------------------------------------------------
// 新成就的即时回执
//
// 以前徽章是「暗改」的：结束了那一场、卡片上多一个小方块，如果用户当场没
// 盯着成就那一块，就永远不知道自己拿到了什么、为什么拿。徽章的价值一大半
// 在「被看见」上，光存进 data.badges 等于没发。
//
// 用右下角的轻提示而不是弹窗：弹窗要人点「知道了」，等于用一次打断换一条
// 好消息——专注刚结束的时候，最不该做的就是再拦他一次。
// ---------------------------------------------------------------------------
/** 右下角那个轻提示栈。成就和日程提醒共用，免得各建一个、位置还错开 */
function ensureToastStack() {
    let stack = document.getElementById('toast-stack');
    if (!stack) {
        stack = document.createElement('div');
        stack.id = 'toast-stack';
        stack.className = 'toast-stack';
        document.body.appendChild(stack);
    }
    return stack;
}

/**
 * 通用轻提示：一行标题 + 一行正文。
 * 和成就那条用同一套样式：这类消息的地位是一样的——说一声就好，不要人回应。
 */
function pushToast(head, title, sub, onClick) {
    const stack = ensureToastStack();
    const box = document.createElement('div');
    box.className = 'badge-toast event-toast';
    box.innerHTML = `
        <div class="badge-toast-head">${escapeHTML(head)}</div>
        <div class="badge-toast-names"><b>${escapeHTML(title)}</b></div>
        <div class="badge-toast-desc">${escapeHTML(sub || '')}</div>
        <button type="button" class="badge-toast-x" aria-label="关闭">×</button>`;
    box.querySelector('.badge-toast-x').addEventListener('click', (ev) => {
        ev.stopPropagation();
        box.remove();
    });
    if (onClick) {
        box.style.cursor = 'pointer';
        box.addEventListener('click', onClick);
    }
    stack.appendChild(box);

    // 日程提醒比成就多留一会儿：成就看一眼就懂，提醒要看清"还有多久"
    setTimeout(() => {
        box.classList.add('is-out');
        setTimeout(() => box.remove(), 320);
    }, onClick ? 9000 : 6000);
    return box;
}

function announceNewBadges() {
    if (!Store.takeNewBadges) return;
    const fresh = Store.takeNewBadges();
    if (!fresh.length) return;

    const stack = ensureToastStack();

    const box = document.createElement('div');
    box.className = 'badge-toast';
    box.innerHTML = `
        <div class="badge-toast-head">${fresh.length > 1 ? `解锁 ${fresh.length} 枚新成就` : '解锁一枚新成就'}</div>
        <div class="badge-toast-names">${fresh.map((b) => `<b>${escapeHTML(b.name)}</b>`).join('')}</div>
        <div class="badge-toast-desc">${escapeHTML(fresh[0].desc)}${fresh.length > 1 ? ' 等' : ''}</div>
        <button type="button" class="badge-toast-x" aria-label="关闭">×</button>`;
    box.querySelector('.badge-toast-x').addEventListener('click', () => box.remove());
    stack.appendChild(box);

    // 进场靠 CSS 过渡，退场靠这个定时器。6 秒：够看完一行字，
    // 又不至于挂在那儿挡视线
    setTimeout(() => {
        box.classList.add('is-out');
        setTimeout(() => box.remove(), 320);
    }, 6000);
}

// 补签：断签之后用一张卡把连续接回来。失败要说清楚为什么失败，
// 不然后果是用户点一下没反应，以为按钮坏了
//
// 状态说明只写一份：卡片上一行、弹窗里一句都从这里取。两个地方各写一套，
// 迟早出现「卡片说能补、弹窗说补不了」这种自相矛盾
function streakWhyText(why, missed) {
    switch (why) {
        case 'no-card': return T('补签卡已用完，每连续 7 天会补发一张。');
        case 'no-record': return T('还没有打卡记录，今天开始就算第一天。');
        case 'today-done': return T('今天已经打过卡了，不需要补签。');
        case 'no-gap': return T('连续没断，这张卡留着以后用。');
        case 'gap-too-long': return T('已经断了 {n} 天，一张卡只能补一天，补不回来。从今天重新开始也一样算数。', { n: missed });
        default: return T('现在用不了补签卡。');
    }
}

function claimStreakCard() {
    const before = Store.data.streak.days;
    const r = Store.useStreakCard();
    if (!r || !r.ok) {
        showModal(T('现在还补不了'), `<p>${streakWhyText(r && r.reason, r && r.missed)}</p>`);
        return;
    }
    renderAll();
    showModal(T('补上了'), `<p>${T('连续打卡接回 {d} 天（原来 {before} 天），还剩 {cards} 张补签卡。', { d: `<b>${r.days}</b>`, before, cards: `<b>${r.cards}</b>` })}</p>`);
}

// 极简轻提示：一条，两秒自己淡出。
//
// 只在「动作做完了，但结果不在视线里」时用。比如勾完任务，那句「已排入复习」
// 属于另一张卡片，不在这儿说一句，用户根本不知道刚才发生了什么。
let appToastTimer = 0;
function toast(msg) {
    if (!msg) return;
    let el = document.getElementById('app-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'app-toast';
        el.className = 'app-toast';
        el.setAttribute('role', 'status');
        document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(appToastTimer);
    appToastTimer = setTimeout(() => el.classList.remove('is-on'), 2400);
}

// ---------------------------------------------------------------------------
// 复习队列（艾宾浩斯）
//
// 原来这一块只有一个「已复习」按钮、只列今天到期的、埋在「四·自我管理」
// 最下面。用户的原话是「过于简陋，且不明显，容易忽略而导致复盘率低」。
//
// 复盘率低的根子不在按钮多少，在于「要滚到页面最底下才看得见」。
// 所以三件事：
//   ① 从自我管理搬到任务树下面（做完 → 排复习 → 明天回来，同一条链）
//   ② 每条给三个出口：复习完了 / 明天 / 跳过这轮。
//      只有「复习完了」一个出口时，今天没空复习就只能任它逾期，
//      逾期越堆越多，人就不看了
//   ③ 把「接下来几天还有几件」摊开，让人知道这个队列有多长
// ---------------------------------------------------------------------------
function reviewRoundOf(taskId) {
    // 第几轮 = 这个任务已经复习过几次 + 1
    return Store.data.reviews.filter((r) => r.taskId === taskId && r.done).length + 1;
}

function reviewTitle(review) {
    const t = Store.data.tasks.find((x) => x.id === review.taskId);
    return t ? t.title : '';
}

function renderReviews() {
    const box = document.getElementById('review-list');
    if (!box) return;

    // 任务被删了，它的排期也要一起清。deleteTask 里已经清过一次，
    // 这里是给导入进来的旧数据兜底——留着孤儿的后果是「3 件到期」
    // 永远清不掉，点开只有两行。
    // 任务表整个是空的时候不清理：那是「还没加载完」或者验证脚本先写了
    // 复习再写任务，照着清会把数据误删
    if (Store.data.tasks.length) {
        const alive = new Set(Store.data.tasks.map((t) => t.id));
        const kept = Store.data.reviews.filter((r) => r.taskId && alive.has(r.taskId));
        if (kept.length !== Store.data.reviews.length) {
            Store.data.reviews = kept;
            Store.save();
        }
    }

    const now = Date.now();
    const open = Store.data.reviews.filter((r) => !r.done);
    const at = (r) => new Date(r.dueAt).getTime() || 0;
    const due = open.filter((r) => at(r) <= now).sort((a, b) => at(a) - at(b));
    const future = open.filter((r) => at(r) > now).sort((a, b) => at(a) - at(b));

    const cnt = document.getElementById('review-count');
    if (cnt) {
        cnt.textContent = due.length ? T('{n} 件到期', { n: due.length }) : '';
        cnt.className = 'review-count' + (due.length ? ' is-due' : '');
    }

    if (!due.length) {
        box.innerHTML = '<p class="empty-tip">'
            + T('今天没有到期的复习。做完一件事勾上，明天它会自己回来。') + '</p>';
    } else {
        box.innerHTML = due.map((r) => {
            const title = reviewTitle(r);
            if (!title) {
                // 任务被删了。直接清掉这条，别让它占着「到期 1 件」的名额
                return '';
            }
            const days = Math.floor((now - at(r)) / 86400000);
            const late = days >= 1;
            const meta = late
                ? T('第 {n} 次 · 逾期 {d} 天', { n: reviewRoundOf(r.taskId), d: days })
                : T('第 {n} 次 · 今天到期', { n: reviewRoundOf(r.taskId) });
            return `<div class="review-row${late ? ' is-late' : ''}">
                <span class="review-name">${escapeHTML(title)}</span>
                <span class="review-meta">${meta}</span>
                <span class="review-ops">
                    <button type="button" class="mini-btn is-primary" onclick="markReviewed('${r.id}')">${T('复习完了')}</button>
                    <button type="button" class="mini-btn" title="${T('推迟到明天')}" onclick="snoozeReview('${r.id}')">${T('明天')}</button>
                    <button type="button" class="mini-btn" title="${T('这一轮不再复习')}" onclick="dropReview('${r.id}')">×</button>
                </span>
            </div>`;
        }).join('') || ('<p class="empty-tip">'
            + T('今天没有到期的复习。做完一件事勾上，明天它会自己回来。') + '</p>');
    }

    // 接下来几天还有多少件。不展开时会一直藏在那儿——
    // 复习这件事最怕的就是「今天清空了，明天突然冒出来五件」
    const wrap = document.getElementById('review-future');
    const sum = document.getElementById('review-future-sum');
    const list = document.getElementById('review-future-list');
    if (wrap && sum && list) {
        if (!future.length) {
            wrap.style.display = 'none';
        } else {
            wrap.style.display = '';
            const nextOne = future[0];
            const nd = new Date(nextOne.dueAt);
            // toISOString 是 UTC，晚上八点后会差一天，自己按本地时间拼
            const nKey = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}-${String(nd.getDate()).padStart(2, '0')}`;
            sum.textContent = T('接下来还有 {n} 件，最近一件是 {when}', {
                n: future.length,
                when: shortDay(nKey),
            });
            list.innerHTML = future.slice(0, 12).map((r) => {
                const d = new Date(r.dueAt);
                const key = `${d.getMonth() + 1}/${d.getDate()}`;
                return `<div class="review-future-row">
                    <span class="review-future-day">${key}</span>
                    <span class="review-name">${escapeHTML(reviewTitle(r) || T('已删除任务'))}</span>
                </div>`;
            }).join('') + (future.length > 12
                ? `<p class="review-future-more">${T('还有 {n} 件没列出来', { n: future.length - 12 })}</p>`
                : '');
        }
    }
}

function markReviewed(id) {
    const r = Store.data.reviews.find((x) => x.id === id);
    if (!r) return;
    r.done = true;
    r.doneAt = new Date().toISOString();

    // 排下一次。间隔和初次排期对齐：1 / 2 / 4 / 7 / 15 / 30，
    // 之后不再排（30 天已经隔得够远，再往后是「重新学」而不是「复习」）
    const idx = Store.data.reviews.filter((x) => x.taskId === r.taskId).length;
    const gaps = [1, 2, 4, 7, 15, 30];
    const next = gaps[Math.min(idx, gaps.length - 1)];
    if (next && next <= 30) {
        Store.data.reviews.push({
            id: Store.uid(),
            taskId: r.taskId,
            dueAt: new Date(Date.now() + next * 86400000).toISOString(),
            done: false,
        });
        Store.save();
        renderReviews();
        renderReviewHint();
        const t = reviewTitle(r);
        toast(T('「{name}」{n} 天后再来一次', { name: t || T('这条'), n: next }));
        return;
    }

    Store.save();
    renderReviews();
    renderReviewHint();
    toast(T('这条复习到此结束'));
}

/** 推迟到明天。不动轮次，只是把到期时间挪一天 */
function snoozeReview(id) {
    const r = Store.data.reviews.find((x) => x.id === id);
    if (!r) return;
    r.dueAt = new Date(Date.now() + 86400000).toISOString();
    Store.save();
    renderReviews();
    renderReviewHint();
    toast(T('明天再来'));
}

/** 这一轮不复习了。删掉这条排期，已经复习过的轮次留在记录里 */
function dropReview(id) {
    const r = Store.data.reviews.find((x) => x.id === id);
    if (!r) return;
    Store.data.reviews = Store.data.reviews.filter((x) => x.id !== id);
    Store.save();
    renderReviews();
    renderReviewHint();
}

// 每日一签（第 40 项）：本地随机，不调模型，省额度
//
// 每日一句：中英一一配对。
//
// 第 20 轮收窄过一次：原来 117 条，大半是立志、功名、少年意气，
// 放进「今日一句」这张卡里和上面的数据不在一个话语体系。
// 只留跟「坐下来、积累、惜时、做完」直接相关的，现在 54 对。
//
// 2026-12-02 改。原来两个独立池子（中文 51 条古文、英文 24 条自写），
// 按日期取模各取各的：切到英文看到的是另一句话，同一个日子两种语言说的不是
// 一件事。现在合成一张表，索引同一句，切语言只是换字段。
//
// 英文那半边不再"照着中文另写一句同气质的"，改成直接收英文原生名言
// （Seneca、Franklin、Thoreau 这些都在公共领域），中文给译文。
// 古文里翻不出味道的（骈句、典故）就不放了——用户也说了，中文只取有译文的。
//
// 增删只改这张表，取句按 length 取模，不用同步改数。
const QUOTES = [
    // —— 坐得住：先把身子安定下来 ——
    { zh: "板凳要坐十年冷，文章不写一句空。", en: "A cold bench for ten years, not one empty sentence." },
    { zh: "知止而后有定，定而后能静，静而后能安。", en: "Know where to stop, and the mind grows still; grow still, and you can rest." },
    { zh: "读书切戒在慌忙，涵泳工夫兴味长。", en: "Never read in a hurry; the flavor comes from steeping." },
    { zh: "静水流深。", en: "Still waters run deep." },
    { zh: "只问耕耘，不问收获。", en: "Attend to the ploughing; do not haggle over the harvest." },
    { zh: "把心收在此刻。", en: "Confine yourself to the present. — Marcus Aurelius" },

    // —— 积累：一天一点，不靠爆发 ——
    { zh: "不积跬步，无以至千里。", en: "No thousand-mile road was walked in a single stride." },
    { zh: "合抱之木，生于毫末。", en: "A tree too big to embrace grew from a sprout." },
    { zh: "博观而约取，厚积而薄发。", en: "Read widely, take sparingly; store deeply, spend slowly." },
    { zh: "天才不过是长久的耐心。", en: "Genius is only a greater aptitude for patience. — Buffon" },
    { zh: "功不唐捐，玉汝于成。", en: "No effort is ever wasted; it comes back as what you become." },
    { zh: "山不让尘，川不辞盈。", en: "Mountains refuse no dust; rivers refuse no drop." },
    { zh: "学者用功，务在渐进而不已。", en: "Progress, not speed, is the thing." },
    { zh: "日就月将，学有缉熙于光明。", en: "Day by day, month by month, the light grows." },
    { zh: "心有所向，日复一日，必有精进。", en: "Steady, day after day, is still progress." },
    { zh: "先是我们养成习惯，后来是习惯养成我们。", en: "First we form habits, then they form us." },

    // —— 读书与求学：把功夫用在方法上 ——
    { zh: "博学之，审问之，慎思之，明辨之，笃行之。", en: "Learn broadly, question closely, think carefully, judge clearly, act firmly. — Confucius" },
    { zh: "非学无以广才，非志无以成学。", en: "Without study, ability does not widen; without resolve, study does not take root." },
    { zh: "学而不思则罔，思而不学则殆。", en: "Reading without thinking is blind; thinking without reading is empty." },
    { zh: "纸上得来终觉浅，绝知此事要躬行。", en: "What comes from paper stays shallow until your hands do it." },
    { zh: "旧书不厌百回读，熟读深思子自知。", en: "An old book bears a hundred readings; read it deep and it speaks to you." },
    { zh: "立身以立学为先，立学以读书为本。", en: "To stand firm, learn first; to learn, read first." },
    { zh: "苔花如米小，也学牡丹开。", en: "Small as a moss flower, it still blooms like a peony." },
    { zh: "粗缯大布裹生涯，腹有诗书气自华。", en: "Coarse cloth outside, a scholar's bearing within." },
    { zh: "好记性不如烂笔头。", en: "The palest ink is better than the best memory." },
    { zh: "知识就是力量。", en: "Knowledge is power. — Francis Bacon" },
    { zh: "想轻松做到的事，得先下苦功学会。", en: "What we hope to do with ease, we must first learn to do with diligence. — Samuel Johnson" },

    // —— 惜时：今天这一小时不会回来 ——
    { zh: "三更灯火五更鸡，正是男儿读书时。", en: "The midnight lamp and the dawn rooster — that is when you read." },
    { zh: "黑发不知勤学早，白首方悔读书迟。", en: "Young, you forget to study early; old, you regret the delay." },
    { zh: "少年易老学难成，一寸光阴不可轻。", en: "Youth fades fast, learning comes slow; not one inch of time is cheap." },
    { zh: "盛年不重来，一日难再晨。", en: "The best years do not return; no day has a second morning." },
    { zh: "一寸光阴一寸金。", en: "An inch of time is an inch of gold." },
    { zh: "今天做不成的，明天也不会做好。", en: "What you leave unfinished today, you will not finish tomorrow." },
    { zh: "不是我们的时间太少，而是浪费的太多。", en: "It is not that we have a short time to live, but that we waste much of it. — Seneca" },
    { zh: "我们一再拖延的时候，日子正飞快过去。", en: "While we are postponing, life speeds by. — Seneca" },
    { zh: "你爱惜生命吗？那就别浪费时间——时间是构成生命的材料。", en: "Dost thou love life? Then do not squander time, for that is the stuff life is made of. — Benjamin Franklin" },
    { zh: "一个今天，抵两个明天。", en: "One today is worth two tomorrows. — Benjamin Franklin" },

    // —— 做完：开始了就别在半途停下 ——
    { zh: "为者常成，行者常至。", en: "Those who act arrive; those who walk reach." },
    { zh: "行之苟有恒，久久自芬芳。", en: "Perseverance carries its own fragrance." },
    { zh: "靡不有初，鲜克有终。", en: "Everything begins; few see it through." },
    { zh: "慎终如始，则无败事。", en: "End as carefully as you began, and nothing is ruined." },
    { zh: "路虽远，行则将至；事虽难，做则必成。", en: "The road is long, but walking brings you there; the work is hard, but doing finishes it." },
    { zh: "与其临渊羡鱼，不如退而结网。", en: "Better to weave a net than to envy the fish." },
    { zh: "宝剑锋从磨砺出，梅花香自苦寒来。", en: "The blade is sharpened on the stone; the plum smells of the cold." },
    { zh: "行远必自迩，登高必自卑。", en: "To go far, start near; to climb high, start low." },
    { zh: "小斧不停砍，橡树也能倒。", en: "Little strokes fell great oaks. — Benjamin Franklin" },
    { zh: "领先的秘诀，是先开始。", en: "The secret of getting ahead is getting started. — Mark Twain" },
    { zh: "走得慢不要紧，别停下。", en: "It does not matter how slowly you go as long as you do not stop." },
    { zh: "图难于其易，为大于其细。", en: "Do the difficult things while they are easy, and the great things while they are small. — Lao Tzu" },
    { zh: "知道为什么而活的人，几乎能忍受任何一种活法。", en: "He who has a why to live can bear almost any how. — Nietzsche" },
    { zh: "没有热情，成不了大事。", en: "Nothing great was ever achieved without enthusiasm. — Ralph Waldo Emerson" },
    { zh: "能做，或者梦想能做，就开始做。", en: "Whatever you can do, or dream you can, begin it. — Goethe" },
    { zh: "不能主宰自己的人，算不上自由。", en: "No man is free who is not master of himself. — Epictetus" },
    { zh: "忙碌本身不算数，蚂蚁也很忙。要问的是：在忙什么。", en: "It is not enough to be busy. So are the ants. The question is: what are we busy about? — Thoreau" },
];

function showDailyQuote() {
    const box = document.getElementById('quote-box');
    if (box) {
        const d = new Date();
        // 用「年月日」拼一个稳定的序号：同一天刷新几次都是同一句。
        // 372 和 31 只要求大于实际取值（闰年 366 天 / 12 个月），不用精确
        // 中英是同一句的两种写法，索引算一次就够：切语言换的是字段，不是句子
        const idx = (d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate()) % QUOTES.length;
        const q = QUOTES[idx];
        box.innerText = (window.I18N && I18N.isEnglish()) ? (q.en || q.zh) : q.zh;
    }

    // 语录下面那块本周数据。数字在 store 里算，这里只负责画
    const days = document.getElementById('quote-week-days');
    const dur = document.getElementById('quote-week-dur');
    const sub = document.getElementById('quote-week-sub');
    if (!days || !dur || !sub || typeof Store.weekLine !== 'function') return;
    const w = Store.weekLine();
    days.textContent = w.days;
    dur.textContent = w.dur;
    sub.textContent = w.sub;
}

// ===========================================================================
// 设置与视觉
// ===========================================================================
// 设置项统一走「id + 一个保存按钮」，由 saveSettings() 集中读取写回。
// 原 bindSetting 是逐个输入框绑 oninput 的老写法，改集中保存后没人调用，已删除。
// （这条注释以前写成「data-key 驱动」，是错的：页面上没有一个 data-key，全是 id）

// ===========================================================================
// 视觉层：时段、粒子、毛玻璃、微交互
// 对应清单第 81-110 项。CSS 在 theme.css，引擎在 atmosphere.js，
// 这里只做三件事：把设置喂给引擎、把开关写进 body 属性、绑鼠标交互。
// ===========================================================================

// 记住引擎当前状态，避免每次 applyTheme 都 rebuild 粒子（会看见"闪一下"）
const atmoState = { kind: null, enabled: null, quality: null };

function initAtmosphere() {
    if (!window.Atmosphere) {
        console.warn('[视觉] atmosphere.js 没加载，背景粒子与时段切换不可用');
        return;
    }
    const s = Store.settings;
    const canvas = document.getElementById('atmo-canvas');

    Atmosphere.init(canvas, {
        kind: s.sceneKind || 'ink',
        enabled: s.particles !== false,
        quality: s.quality || 'full',
        onPhaseChange: (p) => {
            const el = document.getElementById('phase-now');
            if (el) el.value = T(p.label);
            // 只在没在专注时说一句。专注中跨时段还出声，等于自己制造干扰
            if (!isFocusing) setStatus(p.label + ' · ' + p.poem, '');
        },
    });

    // autoPhase 只跟「日夜外观」走，不再读 s.autoPhase（那个字段已废弃）
    Atmosphere.autoPhase = dayNightMode() === 'auto';

    atmoState.kind = s.sceneKind || 'ink';
    atmoState.enabled = s.particles !== false;
    atmoState.quality = s.quality || 'full';

    highlightSceneChip(atmoState.kind);
}

/** 把设置同步到引擎。只在值真的变了才调 setXxx，否则粒子会被重置 */
function syncAtmosphere() {
    if (!window.Atmosphere) return;
    const s = Store.settings;
    const kind = s.sceneKind || 'ink';
    const enabled = s.particles !== false;
    const quality = s.quality || 'full';

    // autoPhase 只跟「日夜外观」走，不再读 s.autoPhase（那个字段已废弃）
    Atmosphere.autoPhase = dayNightMode() === 'auto';

    if (atmoState.quality !== quality) { Atmosphere.setQuality(quality); atmoState.quality = quality; }
    if (atmoState.kind !== kind) { Atmosphere.setKind(kind); atmoState.kind = kind; }
    if (atmoState.enabled !== enabled) { Atmosphere.setEnabled(enabled); atmoState.enabled = enabled; }

    highlightSceneChip(kind);
}

function highlightSceneChip(kind) {
    document.querySelectorAll('#scene-picker .scene-chip').forEach((el) => {
        el.classList.toggle('active', el.getAttribute('data-kind') === kind);
    });
}

function pickScene(kind, el) {
    Store.settings.sceneKind = kind;
    Store.save();
    syncAtmosphere();
    if (el) highlightSceneChip(kind);
}

function saveAppearance() {
    const s = Store.settings;
    const check = (id) => { const el = document.getElementById(id); return el ? el.checked : true; };

    s.particles = check('set-particle');
    s.glass = check('set-glass');
    s.fullMotion = check('set-fullmotion');

    const q = document.getElementById('set-quality');
    if (q) s.quality = q.value;

    Store.save();
    applyTheme();
    syncAtmosphere();
    rebuildMicroInteractions();

    // 第 21 轮：原来这里弹「外观已保存」。改成自动保存之后，每改一个开关
    // 都弹一次窗，等于给自己上刑——回执统一由页头那行字给
    noteSettingsSaved();
}

// ---------------------------------------------------------------------------
// 自定义背景图
//
// 图片不写进 localStorage：一张 1920 宽的 base64 有几百 KB 到几 MB，
// 而 localStorage 只有 5MB，塞两张就顶爆，顶爆的后果是整份存档写不进去。
// 交给主进程缩到 1920 宽、压成 JPEG 存进 userData，页面这边只拿一个 dataURL
// 挂在 body 的 CSS 变量上。
// ---------------------------------------------------------------------------
// 当前图片的 dataURL。存在变量里而不是从 style 里反解——
// 从 CSS 变量里把 url("...") 剥出来，遇到路径里的引号就会崩
let wallpaperUrl = null;

function applyWallpaper(url, dim) {
    const body = document.body;
    const d = Number.isFinite(dim) ? dim : (Store.settings.photoDim == null ? 55 : Store.settings.photoDim);
    body.style.setProperty('--photo-dim', d + '%');
    wallpaperUrl = url || null;

    if (url) {
        body.style.setProperty('--photo-url', `url("${url}")`);
        body.classList.add('has-photo');
    } else {
        body.style.removeProperty('--photo-url');
        body.classList.remove('has-photo');
    }

    const slider = document.getElementById('set-photo-dim');
    if (slider) slider.value = String(d);
    const label = document.getElementById('bg-dim-val');
    if (label) label.textContent = String(d);
    const clearBtn = document.getElementById('bg-clear-btn');
    if (clearBtn) clearBtn.disabled = !url;
}

function wallpaperTip(text) {
    const tip = document.getElementById('bg-photo-tip');
    if (tip) tip.textContent = text || '';
}

async function loadWallpaper() {
    applyWallpaper(null, Store.settings.photoDim);
    if (!window.host || !window.host.getWallpaper) return;
    try {
        const r = await window.host.getWallpaper();
        if (r && r.ok && r.dataUrl) {
            applyWallpaper(r.dataUrl, Store.settings.photoDim);
            wallpaperTip(`${r.width}×${r.height} · ${Math.round(r.bytes / 1024)} KB`);
        } else if (r && r.ok === false) {
            wallpaperTip('图片读不出来了，重新选一张');
        }
    } catch (e) { /* 没有主进程能力时安静降级 */ }
}

async function pickWallpaper() {
    if (!window.host || !window.host.pickWallpaper) {
        wallpaperTip('这个版本不支持选图');
        return;
    }
    let r = null;
    try { r = await window.host.pickWallpaper(); } catch (e) { r = { ok: false, reason: 'error' }; }

    if (!r || !r.ok) {
        if (r && r.reason === 'cancel') return;
        showModal(T('这张图用不了'),
            '<p>' + T('读不出图片内容。换个 jpg / png 再试一次。') + '</p>'
            + '<p style="font-size:13px;color:var(--ink-3);margin-top:8px;">'
            + T('过大或者损坏的文件系统可能直接拒绝解码。') + '</p>');
        return;
    }

    applyWallpaper(r.dataUrl, Store.settings.photoDim);
    wallpaperTip(`${r.width}×${r.height} · ${Math.round(r.bytes / 1024)} KB`);
}

async function clearWallpaper() {
    if (window.host && window.host.clearWallpaper) {
        try { await window.host.clearWallpaper(); } catch (e) { /* 删不掉也照样清界面 */ }
    }
    applyWallpaper(null, Store.settings.photoDim);
    wallpaperTip(T('已去掉，回到纯色纸面'));
}

function onPhotoDimChange() {
    const el = document.getElementById('set-photo-dim');
    if (!el) return;
    const d = Math.max(0, Math.min(80, parseInt(el.value, 10) || 0));
    Store.settings.photoDim = d;
    applyWallpaper(wallpaperUrl, d);

    // 拖动时不要每格都写盘：滑一次会写二十次，localStorage 是同步 API，
    // 每次都要把整份存档序列化一遍
    clearTimeout(onPhotoDimChange._t);
    onPhotoDimChange._t = setTimeout(() => { Store.save(); noteSettingsSaved(); }, 320);
}

/** 手动翻下一个时段，用来在白天预览黄昏长什么样 */
function previewPhase() {
    if (!window.Atmosphere || !window.ATMO_PHASES) return;

    // 锁了日间/夜间就不给翻时段，否则翻完视觉不变，会让人以为功能坏了
    if (dayNightMode() !== 'auto') {
        showModal(T('已在固定模式'), '<p>' + T('当前日夜外观是固定的，翻时段不会有效果。') + '</p>'
            + '<p style="font-size:13px;color:var(--ink-2);margin-top:8px;">'
            + T('想预览别的时段，先把「日夜外观」切回「跟随当前时段」。') + '</p>');
        return;
    }

    const list = window.ATMO_PHASES;
    const i = list.findIndex((p) => p.key === Atmosphere.phase.key);
    const next = list[(i + 1) % list.length];
    Atmosphere.phase = next;
    Atmosphere.applyPhase(document.body, false);
    const el = document.getElementById('phase-now');
    if (el) el.value = T(next.label);
}

// ---------------------------------------------------------------------------
// 微交互（第 90、91、92 项）
// 用事件委托挂在 document 上，而不是给 30 个卡片各绑一个监听
// ---------------------------------------------------------------------------
let _curMag = null;    // 当前被磁吸的按钮
let _curTilt = null;   // 当前被倾斜的卡片
let _moveRaf = 0;
let _lastMove = null;

function initMicroInteractions() {
    document.addEventListener('mousemove', (e) => {
        _lastMove = e;
        if (_moveRaf) return;
        _moveRaf = requestAnimationFrame(() => {
            _moveRaf = 0;
            applyPointerEffects(_lastMove);
        });
    });

    // 鼠标移出窗口时清干净，否则最后一张卡会一直歪着
    document.addEventListener('mouseleave', clearPointerEffects);
    window.addEventListener('blur', clearPointerEffects);

    // 水墨波纹（第 92 项）
    document.addEventListener('click', (e) => {
        if (document.body.getAttribute('data-motion') !== 'full') return;
        const btn = e.target.closest('button');
        if (!btn) return;
        rippleAt(btn, e.clientX, e.clientY);
    });

    rebuildMicroInteractions();
}

function applyPointerEffects(e) {
    if (!e || !e.target || typeof e.target.closest !== 'function') return;
    const full = document.body.getAttribute('data-motion') === 'full';

    // --- 磁性吸附 ---
    const btn = full ? e.target.closest('button') : null;
    if (btn !== _curMag) {
        if (_curMag) {
            _curMag.classList.remove('is-magnetic');
            _curMag.style.removeProperty('--mx');
            _curMag.style.removeProperty('--my');
        }
        _curMag = btn;
    }
    if (_curMag) {
        const r = _curMag.getBoundingClientRect();
        const nx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
        const ny = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
        // 位移只给 3px。再多就会让按钮"跑掉"，点不准
        _curMag.style.setProperty('--mx', (nx * 3).toFixed(1) + 'px');
        _curMag.style.setProperty('--my', (ny * 3).toFixed(1) + 'px');
        _curMag.classList.add('is-magnetic');
    }

    // --- 卡片 3D 视差 ---
    const card = full ? e.target.closest('.card') : null;
    if (card !== _curTilt) {
        if (_curTilt) {
            _curTilt.classList.remove('is-tilting');
            _curTilt.style.removeProperty('--rx');
            _curTilt.style.removeProperty('--ry');
        }
        _curTilt = card;
    }
    if (_curTilt) {
        const r = _curTilt.getBoundingClientRect();
        const nx = (e.clientX - r.left) / r.width - 0.5;
        const ny = (e.clientY - r.top) / r.height - 0.5;
        // 只倾斜 3 度。超过 5 度会让人头晕，也考验 GPU
        _curTilt.style.setProperty('--rx', (-ny * 3).toFixed(2) + 'deg');
        _curTilt.style.setProperty('--ry', (nx * 3).toFixed(2) + 'deg');
        _curTilt.classList.add('is-tilting');
    }
}

function clearPointerEffects() {
    if (_curMag) {
        _curMag.classList.remove('is-magnetic');
        _curMag.style.removeProperty('--mx');
        _curMag.style.removeProperty('--my');
        _curMag = null;
    }
    if (_curTilt) {
        _curTilt.classList.remove('is-tilting');
        _curTilt.style.removeProperty('--rx');
        _curTilt.style.removeProperty('--ry');
        _curTilt = null;
    }
}

/** 动效档位变化后要重新挂/摘那套效果 */
function rebuildMicroInteractions() {
    const full = Store.settings.fullMotion !== false;
    document.body.setAttribute('data-motion', full ? 'full' : 'lite');
    if (!full) clearPointerEffects();
}

function rippleAt(btn, clientX, clientY) {
    const r = btn.getBoundingClientRect();
    // 半径取按钮对角线，保证从任何位置点都能铺满
    const size = Math.hypot(r.width, r.height) * 1.1;
    const span = document.createElement('span');
    span.className = 'ink-ripple';
    span.style.width = span.style.height = size + 'px';
    span.style.left = (clientX - r.left) + 'px';
    span.style.top = (clientY - r.top) + 'px';
    btn.appendChild(span);
    span.addEventListener('animationend', () => span.remove(), { once: true });
    // 兜底：动画被系统"减少动态效果"关掉时 animationend 不触发，两秒后强制清
    setTimeout(() => span.remove(), 2000);
}

// ---------------------------------------------------------------------------
// 日夜外观
//
// 以前有三个入口并存：手动夜间开关、切换日夜按钮、按时段自动切换。
// 三者叠加会出现「关了夜间但还是暗」「开着夜间背景却是黄昏」这类说不清的状态，
// 而且前两个入口还分别绑在「保存设置」和「点了立即生效」两套规则上。
// 现在收敛成一个三选一，改完立即生效，只此一处。
// ---------------------------------------------------------------------------
const DAYNIGHT_HINT = {
    auto: '纸色随真实时间走，入夜自动转暗色。',
    system: '跟 Windows 的深浅色模式走。',
    day: '固定白天的配色。深夜也不再叠加暖色遮罩。',
    night: '暗色主题，整页换成深色底。',
    custom: '自己定纸色和强调色。文字深浅按纸色自动反转，不会出现黑底黑字。',
};

// 系统是不是深色。主进程通过 nativeTheme 读，页面这边只存一份镜像。
// 初始值 false 是保守的：万一 IPC 还没回来，先按日间渲染，不会白闪
let systemDark = false;

// ---------------------------------------------------------------------------
// 自定义色调
//
// 只开放两个颜色入口（纸色、强调色），其余十几个变量按纸色推导。
// 让用户直接改 --ink 是危险的：选了深纸色配深墨，整页就成了黑底黑字，
// 而这种错误在截图里不明显，用户只会觉得"字看不见了"。
// ---------------------------------------------------------------------------
const THEME_DEFAULT_PAPER = '#f5f1e6';
const THEME_DEFAULT_ACCENT = '#c84b31';

// 这些变量由 applyCustomTheme 写在 body 的 inline style 上。
// inline 优先级高于任何类选择器，所以切走时必须逐个清掉，
// 否则切回「跟随时段」还会保留上一套颜色。
const CUSTOM_VARS = [
    '--paper-1', '--paper-2', '--card', '--card-rgb', '--card-2',
    '--ink-1', '--ink-2', '--ink-3', '--line', '--line-soft',
    '--sidebar-bg', '--sidebar-ink', '--accent', '--accent-rgb',
];

function hexToRgb(hex) {
    const h = String(hex || '').replace('#', '');
    const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const v = parseInt(n, 16);
    if (!isFinite(v) || n.length !== 6) return { r: 245, g: 241, b: 230 };
    return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}

function rgbToHex(c) {
    const q = (x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0');
    return '#' + q(c.r) + q(c.g) + q(c.b);
}

function mixHex(a, b, t) {
    const x = hexToRgb(a);
    const y = hexToRgb(b);
    return rgbToHex({
        r: x.r + (y.r - x.r) * t,
        g: x.g + (y.g - x.g) * t,
        b: x.b + (y.b - x.b) * t,
    });
}

/** 纸色够不够深，决定文字该往白走还是往黑走 */
function isDarkPaper(hex) {
    const c = hexToRgb(hex);
    return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255 < 0.42;
}

function applyCustomTheme(paper, accent) {
    const dark = isDarkPaper(paper);
    const up = (t) => mixHex(paper, '#ffffff', t);
    const down = (t) => mixHex(paper, '#000000', t);

    const vars = {
        '--paper-1': paper,
        '--paper-2': dark ? down(0.18) : down(0.035),
        '--card': dark ? up(0.07) : up(0.72),
        '--card-2': dark ? up(0.11) : up(0.5),
        '--ink-1': dark ? up(0.86) : down(0.78),
        '--ink-2': dark ? up(0.62) : down(0.55),
        '--ink-3': dark ? up(0.52) : down(0.38),
        '--line': dark ? up(0.16) : down(0.11),
        '--line-soft': dark ? up(0.10) : down(0.06),
        '--sidebar-bg': dark ? down(0.32) : down(0.8),
        '--sidebar-ink': up(0.58),
        '--accent': accent,
    };

    Object.keys(vars).forEach((k) => document.body.style.setProperty(k, vars[k]));

    // rgba() 用得到分量，单独算
    const c = hexToRgb(vars['--card']);
    document.body.style.setProperty('--card-rgb', `${c.r}, ${c.g}, ${c.b}`);
    const a = hexToRgb(accent);
    document.body.style.setProperty('--accent-rgb', `${a.r}, ${a.g}, ${a.b}`);

    // 深纸色同时套上 night-mode：图表背景、阴影、线香这些是按暗色单独调过的，
    // 只换变量不够
    return dark;
}

function clearCustomTheme() {
    CUSTOM_VARS.forEach((k) => document.body.style.removeProperty(k));
}

function dayNightMode() {
    const s = Store.settings;
    const v = s.dayNight;
    if (v === 'day' || v === 'night' || v === 'auto' || v === 'custom' || v === 'system') return v;
    // 老版本没有这个字段：夜间开关开着就算「始终夜间」，否则跟随
    return s.nightMode ? 'night' : 'auto';
}

function syncDayNightHint(mode) {
    const hint = document.getElementById('daynight-hint');
    if (hint) hint.textContent = DAYNIGHT_HINT[mode] || '';

    const sel = document.getElementById('set-daynight');
    if (sel && sel.value !== mode) sel.value = mode;

    // 只有自定义才露出两个取色器
    const row = document.getElementById('custom-theme-row');
    if (row) row.style.display = mode === 'custom' ? 'flex' : 'none';

    if (mode === 'custom') {
        const sp = Store.settings.customPaper || THEME_DEFAULT_PAPER;
        const sa = Store.settings.customAccent || THEME_DEFAULT_ACCENT;
        const p = document.getElementById('set-paper');
        const a = document.getElementById('set-accent');
        if (p && p.value !== sp) p.value = sp;
        if (a && a.value !== sa) a.value = sa;
    }
}

function onDayNightChange(sel) {
    const v = sel && sel.value;
    const mode = (v === 'day' || v === 'night' || v === 'custom' || v === 'system') ? v : 'auto';

    if (mode === 'custom') {
        // 第一次进来先给一套默认色，否则取色器可能停在 #000000 上
        if (!Store.settings.customPaper) Store.settings.customPaper = THEME_DEFAULT_PAPER;
        if (!Store.settings.customAccent) Store.settings.customAccent = THEME_DEFAULT_ACCENT;
    }

    Store.settings.dayNight = mode;
    // 两个旧字段跟着写一遍：万一回退到旧版本，行为不至于前后矛盾
    Store.settings.nightMode = mode === 'night';
    Store.settings.autoPhase = mode === 'auto';
    Store.save();

    applyTheme();
    // ECharts 的配置是快照，不跟 CSS 变量走。不重绘就会在深色卡片上留下
    // 一套浅色坐标轴——白天看着正常，一开夜间就露馅
    if (window.Charts) Charts.renderAll();
}

let _customChartTimer = 0;

function onCustomColorChange() {
    const p = document.getElementById('set-paper');
    const a = document.getElementById('set-accent');

    Store.settings.customPaper = p ? p.value : THEME_DEFAULT_PAPER;
    Store.settings.customAccent = a ? a.value : THEME_DEFAULT_ACCENT;
    Store.settings.dayNight = 'custom';
    Store.save();

    applyTheme();

    // 拖动取色器时 input 事件来得很密，6 张图逐帧重绘会卡。
    // 等手停下来再重绘
    clearTimeout(_customChartTimer);
    _customChartTimer = setTimeout(() => {
        if (window.Charts) Charts.renderAll();
    }, 220);
}

function resetCustomTheme() {
    Store.settings.customPaper = THEME_DEFAULT_PAPER;
    Store.settings.customAccent = THEME_DEFAULT_ACCENT;
    Store.save();

    const p = document.getElementById('set-paper');
    const a = document.getElementById('set-accent');
    if (p) p.value = THEME_DEFAULT_PAPER;
    if (a) a.value = THEME_DEFAULT_ACCENT;

    applyTheme();
    if (window.Charts) Charts.renderAll();
}

function applyTheme() {
    const s = Store.settings;
    const mode = dayNightMode();

    // inline 变量优先级最高，不先清就会盖住接下来要套的模式
    clearCustomTheme();

    // 视觉层两个开关走 body 属性，CSS 那边用属性选择器消费
    document.body.setAttribute('data-glass', s.glass === false ? 'off' : 'on');
    document.body.setAttribute('data-motion', s.fullMotion === false ? 'lite' : 'full');

    if (window.Atmosphere) Atmosphere.applyPhase(document.body, true);
    const realPhase = (window.Atmosphere && Atmosphere.phase) ? Atmosphere.phase.key : null;

    // 深夜到底算不算「该熄灯」：原来只是纸色从米白变成暖灰，肉眼几乎看不出，
    // 用户会认为「跟随时段没生效」。现在深夜真的转暗色
    let night = mode === 'night';
    if (mode === 'auto' && realPhase === 'night') night = true;
    if (mode === 'system') night = systemDark;

    if (mode === 'custom') {
        night = applyCustomTheme(
            s.customPaper || THEME_DEFAULT_PAPER,
            s.customAccent || THEME_DEFAULT_ACCENT
        );
    }

    document.body.classList.toggle('night-mode', night);

    // 锁定日间/夜间时把时段配色钉死；跟随时段就交给 Atmosphere 按真实时间走
    if (mode === 'day') document.body.setAttribute('data-phase', 'noon');
    if (mode === 'night') document.body.setAttribute('data-phase', 'night');

    syncAtmosphere();
    syncDayNightHint(mode);

    const hour = new Date().getHours();
    const mask = document.getElementById('blue-light');
    // 蓝光遮罩只在「跟随时段且还没熄灯」时出现。
    // 已经是暗色了再压一层暖色，会把黑压成棕
    if (mask) {
        const on = mode === 'auto' && !night && (hour >= (s.blueLightAfter || 23) || hour < 6);
        mask.style.opacity = on ? '1' : '0';
    }

    const contrast = document.getElementById('contrast-mode');
    if (contrast) contrast.style.display = s.highContrast ? 'block' : 'none';
}

/** 已废弃：日夜改由「日夜外观」下拉控制。留着是为了老调用点不报错 */
function toggleTheme() {
    onDayNightChange({ value: dayNightMode() === 'night' ? 'auto' : 'night' });
}

// ---------------------------------------------------------------------------
// 环境音律（第 20 项）
// ---------------------------------------------------------------------------

/** 切换下拉框：决定下次入定时放什么，同时立刻试听一次效果 */
// ---------------------------------------------------------------------------
// 纸面模式
//
// 为什么需要它：不碰键鼠、又没切到别的程序时，Windows 给不出任何信息
// 区分「人在看纸质讲义」和「人已经走了」。这不是实现偷懒，是信号本身不存在。
// 与其猜一个然后误报，不如把判断权交给用户：勾上就只记娱乐/社交。
//
// 作用范围是「这一场」：存进 settings 只是为了当场刷新时不丢，
// 每场结束由 finishPomodoro() 复位。它不是一个长期开关。
// ---------------------------------------------------------------------------
function syncPaperModeUI() {
    const on = Boolean(Store.settings.paperMode);
    const el = document.getElementById('paper-mode');
    if (el) el.checked = on;

    // display 交给 CSS 决定，这里只保证从隐藏状态恢复过来
    const row = document.getElementById('paper-mode-row');
    if (row && row.style.display === 'none') row.style.display = '';

    // 徽标只在"专注中 + 纸面模式"同时成立时出现。
    // 它的作用有两个：告诉你现在正在漏记、并且这一场结束会自动复位
    const chip = document.getElementById('paper-chip');
    if (chip) chip.style.display = (on && isFocusing) ? 'inline-block' : 'none';

    const hint = document.getElementById('paper-hint');
    if (hint && window.Monitor && Monitor.awayThreshold) {
        const sec = Monitor.awayThreshold(Store.settings);
        const mins = Math.round(sec / 60);
        hint.innerText = on
            ? '已开：这一场只计娱乐/社交，其余照记但不计入分心。'
            : `离开电脑超过 ${mins} 分钟记一次分心。`;
    }
}

function applyPaperMode(on) {
    const v = Boolean(on);
    Store.settings.paperMode = v;
    syncPaperModeUI();
    if (window.Monitor && Monitor.setPaperMode) Monitor.setPaperMode(v);
}

function onPaperModeChange(el) {
    const on = Boolean(el && el.checked);
    applyPaperMode(on);
    Store.save();
    // 「离开电脑」那条线跟着「浏览器分不出用途」的阈值走，最低 5 分钟。
    // 这里不能写死五分钟：用户把阈值调大之后，语音和界面说的就不是一回事
    const awayMin = window.Monitor && Monitor.awayThreshold
        ? Math.round(Monitor.awayThreshold(Store.settings) / 60)
        : 5;
    if (on) speak('纸面模式已开。这一场只计娱乐和社交，其余照记不计数。');
    else speak(`纸面模式已关。离开电脑超过 ${awayMin} 分钟会记一次分心。`);
}

function onSoundModeChange(sel) {
    const mode = sel.value;
    Store.settings.soundMode = mode;
    Store.save();

    if (!window.Sound) { syncSoundControls(); return; }
    Sound.setVolume(Store.settings.soundVolume == null ? 0.6 : Store.settings.soundVolume);

    // 一定要真的切过去，哪怕现在没入定。
    // 原来这里是 `if (isFocusing) Sound.setMode(mode)`：不入定时只写进设置，
    // 播放器里还留着上一场的音律，于是下一场入定照旧放上一场那首——
    // 用户看到的就是「改了播放方式也没用」。现在出声由 Sound.active 一处把关，
    // 不入定时切模式只会换状态、不会响。
    Sound.setMode(mode);
    // 顺序很重要：先 setMode 再刷新，否则按钮上的播放/暂停还是切换前那句
    syncSoundControls();
}

/** 播放 / 暂停当前音律 */
function toggleMusic() {
    if (!window.Sound) return;
    // 按钮在不入定时是灰的，这里再拦一道：快捷键、读屏、脚本都可能绕过来
    if (!isFocusing) {
        speak(T('入定后才播放。'));
        return;
    }
    const want = Sound.togglePlay();
    if (want === null) {
        speak('还没有可放的东西。选「听雨」，或者导入几首本地音频。');
        return;
    }
    syncSoundControls();
    speak(want ? '播放。' : '已暂停。');
}

/** 音律区的显隐：只有选「本地音频」才露出选文件和播放方式 */
function syncSoundControls() {
    // 两条声音线的回填都在这里做：提示音（叮）和环境音（雨声 / 音乐）。
    // 老存档里没有这些字段，NaN 会把人变成静音，所以都兜一个默认值
    if (window.Sound) {
        const av = Number(Store.settings.alertVolume);
        Sound.alertVolume = Number.isFinite(av) ? Math.max(0, Math.min(1, av)) : 0.7;

        const envVol = Store.settings.soundVolume == null ? 0.6 : Store.settings.soundVolume;
        Sound.setVolume(envVol);
        const sv = document.getElementById('sound-vol');
        if (sv) sv.value = String(Math.round(envVol * 100));
        paintVol('sound-vol-val', Math.round(envVol * 100));
        // 选了「万籁俱寂」就没有东西可调，把这一行压暗；
        // 但不 disable——先调好音量再选雨声也是正常顺序
        const rowEnv = document.getElementById('row-env-vol');
        if (rowEnv) rowEnv.classList.toggle('is-muted', (Store.settings.soundMode || 'none') === 'none');
    }

    const mode = Store.settings.soundMode || 'none';
    const isLocal = mode === 'local';
    const label = document.getElementById('upload-label');
    if (label) label.style.display = isLocal ? 'block' : 'none';

    const row = document.getElementById('play-mode-row');
    if (row) row.style.display = isLocal ? 'flex' : 'none';

    const sel = document.getElementById('sound-play-mode');
    if (sel) sel.value = Store.settings.soundPlayMode || 'list';

    // 播放/暂停按钮：没东西可放、或者还没入定时置灰。
    // 不入定也让它能按，就等于允许「专注之外也在放声音」，跟设置页写的不是一回事
    const tgl = document.getElementById('music-toggle');
    if (tgl) {
        const can = window.Sound ? Sound.canPlay : false;
        const live = window.Sound ? Sound.active : false;
        const on = live && window.Sound ? Sound.playing : false;
        tgl.disabled = !can || !live;
        tgl.textContent = on ? T('暂停') : T('播放');
        tgl.classList.toggle('is-playing', on);
        tgl.title = !live
            ? T('入定后才播放')
            : (on ? T('暂停当前音律') : T('播放当前音律'));
    }

    const count = window.Sound ? Sound.count : 0;
    const name = document.getElementById('file-name');
    if (name) {
        name.innerText = count > 0
            ? T('已载入 {n} 首 · 点这里换一批', { n: count })
            : T('点击选择音频（可多选）');
    }

    const panel = document.getElementById('track-panel');
    if (panel) panel.style.display = (isLocal && count > 0) ? 'block' : 'none';
    renderTrackList();
}

/**
 * 播放列表。
 *
 * 只画两件事：列表里有什么、现在放到第几首。时长不画——
 * 拿时长要等每首歌的 metadata 加载完，导入 30 首会连开 30 次解码，
 * 换来的信息（"4:32"）对选歌几乎没有帮助。
 *
 * 随机播放时序号仍按列表显示：用户要看的是"我导进来的顺序"，
 * 不是"接下来会放哪首"（随机播放本来就没有可预告的顺序）
 */
function renderTrackList() {
    const box = document.getElementById('track-list');
    if (!box) return;

    const dot = document.getElementById('track-count');
    const items = (window.Sound && Sound.playlist) ? Sound.playlist : [];
    const cur = window.Sound ? Sound.index : -1;

    if (dot) {
        const modeName = {
            single: '单曲循环', list: '列表循环', once: '顺序播完停', shuffle: '随机',
        }[Store.settings.soundPlayMode || 'list'] || '列表循环';
        dot.innerText = items.length
            ? T('共 {n} 首 · {mode}', { n: items.length, mode: T(modeName) })
            : T('播放列表');
    }

    if (!items.length) {
        box.innerHTML = '<p class="track-empty">' + T('还没有导入音频') + '</p>';
        return;
    }

    // 用 button 而不是 div：键盘 Tab 能选、回车能放，读屏软件也认得出这是可点的
    box.innerHTML = items.map((it, i) => `
        <button class="track-item${i === cur ? ' is-current' : ''}" onclick="playTrack(${i})"
                title="${escapeHTML(it.name)}">
            <span class="track-idx">${i + 1}</span>
            <span class="track-name">${escapeHTML(it.name)}</span>
            <span class="track-del" role="button" tabindex="-1" title="从列表移除"
                  onclick="event.stopPropagation();removeTrack(${i})">×</span>
        </button>`).join('');

    // 自动切歌后把当前项滚进视野。列表最长 168px，十几首就要滚
    const active = box.querySelector('.track-item.is-current');
    if (active && typeof active.scrollIntoView === 'function') {
        active.scrollIntoView({ block: 'nearest' });
    }
}

function playTrack(i) {
    if (!window.Sound) return;
    Sound.jumpTo(i);
    syncSoundControls();
}

function removeTrack(i) {
    if (!window.Sound) return;
    Sound.removeAt(i);
    syncSoundControls();
}

function clearTracks() {
    if (!window.Sound || !Sound.count) return;
    Sound.clear();
    syncSoundControls();
    speak('播放列表已清空。');
}

// ---------------------------------------------------------------------------
// 用 AI 判断认不出的站点
//
// 规则表命中不了的站（学校教务、某个博客、某个工具站）在报告里只能显示
// 「中性」。这一段把域名和标题交给用户自己配的模型判一次，判完回填。
// 开关默认开，但没 Key 时主进程一个请求都不发，所以开着也不花钱。
// ---------------------------------------------------------------------------
function syncSiteAiUI() {
    const el = document.getElementById('web-ai-toggle');
    if (el) el.checked = Store.settings.aiSiteClassify !== false;

    if (!window.webSentinel || !window.webSentinel.aiStatus) return;
    window.webSentinel.aiStatus().then((st) => {
        const hint = document.getElementById('web-ai-hint');
        if (!hint || !st) return;
        // 文案只承诺"用你自己填的那个 Key"，不点名厂商：
        // 这一项跟智谱没有绑定关系，DeepSeek、Kimi、通义、本地 Ollama 都行，
        // 写死「由智谱 GLM 判断」会让换了模型的人以为配错了
        hint.innerText = st.hasKey
            ? T('用你自己填的 Key 判断（当前：{provider}）：网页发域名和标题，软件发产品名和厂商。同一个只问一次（已缓存 {n} 个站）。', { provider: st.provider, n: st.cached })
            : T('还没配置可用的大模型 Key，这个功能不会发出任何请求。点右下角的 ✦ 填一个，再回来开。');
    }).catch(() => { });
}

async function onSiteAiChange(el) {
    const on = Boolean(el && el.checked);
    Store.settings.aiSiteClassify = on;
    Store.save();

    if (window.webSentinel && window.webSentinel.setAiClassify) {
        try { await window.webSentinel.setAiClassify(on); } catch (e) { }
    }

    // 这个开关管两件事：网页用途 + 认不出的软件。切换时必须把应用的
    // 补判缓存也清掉——关着的时候问出来的全是空结论，不清就永远恢复不了
    if (window.Monitor && typeof Monitor.resetAppUse === 'function') Monitor.resetAppUse();

    // 打开时先确认真的有 Key，否则用户以为在判、实际全落回中性，
    // 而且他会把「没生效」记成 bug
    if (on) {
        let has = true;
        try {
            const st = await window.ai.status();
            has = Boolean(st && (st.hasKey || st.mode === 'proxy'));
        } catch (e) { has = true; }   // 查不到就不拦，别把功能锁死

        if (!has) {
            showModal(T('还没有可用的大模型 Key'),
                '<p>' + T('AI 判站要用你自己配置的模型。先点右下角的 ✦ 填一个 Key（没配时它是红的），再回来打开这个开关。') + '</p>');
            if (el) el.checked = false;
            Store.settings.aiSiteClassify = false;
            Store.save();
            if (window.webSentinel && window.webSentinel.setAiClassify) {
                window.webSentinel.setAiClassify(false);
            }
            if (window.Monitor && typeof Monitor.resetAppUse === 'function') Monitor.resetAppUse();
        }
    }

    syncSiteAiUI();
}

/** 启动时把开关状态同步给主进程：主进程默认开，用户关过就得关掉 */
function initSiteAi() {
    const on = Store.settings.aiSiteClassify !== false;
    if (window.webSentinel && window.webSentinel.setAiClassify) {
        window.webSentinel.setAiClassify(on).catch(() => { });
    }
    syncSiteAiUI();
}

// ---------------------------------------------------------------------------
// AI 判为娱乐：标注 / 问我 / 直接计入（2026-12-05）
//
// 三档的差别只在「算不算一次分心」，记录本身三档都写。所以这里管两件事：
//   ① 设置里的下拉框
//   ② ask 档那条不自动消失的问句（和「暂停太久」同一套条子）
// ---------------------------------------------------------------------------
const AI_FUN_HINT = {
    label: '只标注「（AI 判为娱乐）」，不计入分心。模型猜错的代价最小。',
    ask: '记下来，同时响一声并弹窗问你算不算；窗口在后台会发系统通知。你点了才算——不回答就一直按不计入算。',
    count: '直接计入分心，会弹窗、闪红。模型看产品名猜错时会多算一次。',
};

function syncAiFunModeUI() {
    const v = Store.settings.aiFunMode === 'count' ? 'count'
        : (Store.settings.aiFunMode === 'ask' ? 'ask' : 'label');
    const sel = document.getElementById('set-ai-fun-mode');
    if (sel) sel.value = v;
    const hint = document.getElementById('ai-fun-hint');
    if (hint) hint.textContent = T(AI_FUN_HINT[v]);
}

function onAiFunModeChange(el) {
    const v = el && el.value === 'count' ? 'count'
        : (el && el.value === 'ask' ? 'ask' : 'label');
    Store.settings.aiFunMode = v;
    Store.save();
    syncAiFunModeUI();

    // 切到「只标注」时把还挂着的问句撤掉：那个问题已经没有意义了
    if (v !== 'ask') clearAiFunBar();
    else refreshAiFunBar();
}

// 被用户按 × 收起的（这一场不再弹）。只影响弹窗，记录仍然待确认
const aiFunMuted = new Set();
// 已经响过 / 发过通知的。同一个 id 只打扰一次
const aiFunNotified = new Set();

/**
 * ask 档的提醒：一声提示音 + 后台时补系统通知和任务栏闪烁。
 *
 * 为什么光有那个弹窗不够：被判为娱乐的时候，人正在那个软件里
 * （播放器全屏、游戏全屏），应用窗口在后台，画什么都看不见。
 * 这条提醒的价值全在「他不在看应用」的那几秒。
 *
 * 静音（提示音量 0）时不响，但通知和闪烁照旧——那两条不依赖声卡。
 */
function notifyAiFun(ev) {
    if (!ev || !ev.aiPending) return;
    if (aiFunNotified.has(ev.id)) return;
    if (aiFunNotified.size > 200) aiFunNotified.clear();
    aiFunNotified.add(ev.id);

    // 1. 提示音。和分心那两声共用音量，0 就是关（alert 自己判）
    if (window.Sound && typeof Sound.alert === 'function') {
        try { Sound.alert(); } catch (e) { /* 没声卡就靠后面两条 */ }
    }

    // 2. 窗口在后台：系统通知 + 任务栏闪烁
    if (document.hasFocus()) return;

    if (Store.settings.notifyFlash !== false && window.host && window.host.setFlash) {
        window.host.setFlash(true).catch(() => { });
    }
    if (Store.settings.notifyDesktop === false || !('Notification' in window)) return;

    const where = ev.appLabel
        || (ev.app && window.AppRules ? AppRules.label(ev.app) : '')
        || '某个软件';
    const sec = Number(ev.seconds) || 0;
    const dur = sec >= 60 ? `${Math.round(sec / 60)} 分钟` : `${Math.max(1, sec)} 秒`;

    try {
        const n = new Notification(T('AI 判为娱乐，等你决定'), {
            // 通知里把两个选项写出来：用户可能只看到通知、不点开应用，
            // 至少要让他知道「这里有一件事等我回答」
            body: T('你在 {app} 待了 {dur}。算一次分心吗？点开应用选「算」或「不算」。',
                { app: where, dur }),
            silent: true,   // 提示音刚响过，这里再来一声是二重奏
            tag: 'ai-fun-' + ev.id,
            icon: 'build/icon.png',
        });
        n.onclick = () => {
            if (window.host && window.host.focusWindow) window.host.focusWindow().catch(() => { });
            try { window.focus(); } catch (e) { }
            try { n.close(); } catch (e) { }
        };
    } catch (e) { /* 勿扰模式 / 组策略禁了通知，前面两条还在 */ }
}

/**
 * 画 / 撤 ask 档那个弹窗。
 *
 * 不自动消失：它是二选一的动作，自动消失等于把选项一起收走。
 * 但它不是模态：没有遮罩，底下的「暂停 / 结束这一场」还能点——
 * 一条待确认的问题不该把人锁在界面里。
 */
function refreshAiFunBar() {
    const old = document.getElementById('ai-fun-bar');
    if (old) old.remove();

    if (Store.settings.aiFunMode !== 'ask') return;

    const pending = Store.data.distractions
        .filter((d) => d.aiPending && d.day === Store.todayKey() && !aiFunMuted.has(d.id))
        .slice(-1)[0];
    if (!pending) return;

    const where = pending.appLabel
        || (pending.app && window.AppRules ? AppRules.label(pending.app) : '')
        || '某个软件';
    const sec = Number(pending.seconds) || 0;
    const dur = sec >= 60 ? T('{n} 分钟', { n: Math.round(sec / 60) }) : T('{n} 秒', { n: sec });

    const bar = document.createElement('div');
    bar.id = 'ai-fun-bar';
    bar.className = 'ai-ask-bar';
    bar.setAttribute('data-id', pending.id);
    bar.innerHTML = `<button type="button" class="ai-ask-x" onclick="dismissAiFunBar()"
                title="${T('先不决定，留在记录里')}">×</button>`
        + `<div class="ai-ask-title">${T('AI 判为娱乐，等你决定')}</div>`
        + `<div class="ai-ask-body">${T('你在 {app} 待了 {dur}。算一次分心吗？', {
            app: `<b>${escapeHTML(where)}</b>`, dur,
        })}</div>`
        + `<div class="ai-ask-actions">`
        + `<button type="button" class="mini-btn ai-ask-primary" onclick="answerAiFun('${pending.id}',1)">${T('算')}</button>`
        + `<button type="button" class="mini-btn" onclick="answerAiFun('${pending.id}',0)">${T('不算')}</button>`
        + `</div>`;
    document.body.appendChild(bar);
}

/** 先不决定：收起弹窗，记录留在「等你决定」里，随时能补答 */
function dismissAiFunBar() {
    const bar = document.getElementById('ai-fun-bar');
    const id = bar && bar.getAttribute('data-id');
    if (id) aiFunMuted.add(id);
    if (bar) bar.remove();
}

function clearAiFunBar() {
    const bar = document.getElementById('ai-fun-bar');
    if (bar) bar.remove();
}

/**
 * 回答「算不算」。记录行里那两个按钮也走这里。
 *
 * @param {string} id
 * @param {number|boolean} count 1/true = 计入
 */
function answerAiFun(id, count) {
    const ev = Store.resolveAiFun(id, Boolean(count));
    if (!ev) { refreshAiFunBar(); return; }

    renderDistractionLog();
    renderDailyStats();
    refreshAiFunBar();
    toast(count ? T('已计入分心') : T('已标记为不计入'));
}

/** 播放方式：单曲 / 列表 / 顺序停 / 随机 */
function onSoundPlayModeChange(sel) {
    const mode = sel.value;
    Store.settings.soundPlayMode = mode;
    Store.save();
    if (window.Sound) Sound.setPlayMode(mode);
    renderTrackList();
}

function prevTrack() {
    if (!window.Sound || !Sound.count) { speak(T('还没有导入音频。')); return; }
    Sound.prev();
    syncSoundControls();
}

function nextTrack() {
    if (!window.Sound || !Sound.count) { speak(T('还没有导入音频。')); return; }
    Sound.next();
    syncSoundControls();
}

/** 导入本地音频文件（可多选） */
function onAudioFileChange(input) {
    const files = input && input.files;
    if (!files || !files.length || !window.Sound) return;

    // 系统文件选择框会抢焦点。虽然新判定模型已经不把「失焦」当分心，
    // 但对话框进程可能被判成 unknown/other，多留一道保险：选文件期间暂停判定
    if (window.Monitor && Monitor.suspend) Monitor.suspend(60000);

    const r = Sound.attachFiles(files);

    if (!r.added) {
        showModal(T('这些文件放不了'), `<p>${T('选中的 {n} 个文件不是音频，或者格式不被支持。', { n: r.rejected })}</p>
            <p style="font-size:13px;color:var(--ink-2);margin-top:10px;">${T('支持 mp3 / wav / ogg / m4a / aac / flac / opus。')}</p>`);
        input.value = '';
        return;
    }

    const totalMB = Array.from(files).reduce((a, f) => a + (f.size || 0), 0) / 1024 / 1024;
    if (totalMB > 200) {
        showModal(T('文件偏大'), `<p>${T('这批一共 {mb}MB。', { mb: `<b>${totalMB.toFixed(0)}</b>` })}</p>
            <p style="font-size:13px;color:var(--ink-2);margin-top:10px;">${T('能放，但会占内存。建议控制在 200MB 以内，或者换成 128kbps 的 mp3。')}</p>`);
    }

    syncSoundControls();

    // 音律跟着设置走：导完文件如果选的是「本地音频」，播放器就该切到 local。
    // 不入定时不会响（Sound.active 把关），所以不用再手改 Sound.mode 绕过去
    const want = Store.settings.soundMode || 'none';
    if (want !== Sound.mode) Sound.setMode(want);

    if (r.rejected) speak(`${r.added} 首可播放，${r.rejected} 个文件跳过了。`);
    input.value = '';
}

/** 启动时把上次选的音律恢复回来（不放声音，只同步界面与状态） */
function restoreSoundPreference() {
    if (!window.Sound) return;

    // 让播放器反过来通知界面：自动切歌（列表循环/随机/放完一首）时，
    // 之前只有手动点下一首才刷新，列表高亮会停在上一次的位置
    Sound.onChange = () => syncSoundControls();

    const mode = Store.settings.soundMode || 'none';
    const sel = document.getElementById('sound-select');
    if (sel) sel.value = mode;

    const envVol = Store.settings.soundVolume == null ? 0.6 : Store.settings.soundVolume;
    Sound.setVolume(envVol);

    Sound.setPlayMode(Store.settings.soundPlayMode || 'list');
    // 只记模式，不启动播放：页面刚打开时还没有任何用户手势，
    // 这时候 new AudioContext() 会被挂起，控制台还会刷一条黄色警告
    Sound.mode = mode;

    syncSoundControls();
}

// 同一天导两次，原来的文件名一模一样，系统会把后一个存成「…(1)」——
// 一眼分不出哪个是新的。带上时分，各是各的，也不会盖掉早上那份
function fileStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return Store.todayKey() + '_' + p(d.getHours()) + p(d.getMinutes());
}

function exportCSV() {
    if (Store.data.sessions.length === 0) {
        showModal(T('还没有可导出的记录'), '<p>' + T('完成一次专注之后再来，CSV 里一行就是一场。') + '</p>');
        return;
    }
    const a = document.createElement('a');
    // charset 写全：某些系统（用「打开方式」选 Excel）会按 MIME 猜编码，
    // 只写 text/csv 时它可能猜成 GBK，那一屏中文就成了乱码。
    // 文件头本来就有 BOM 兜底，这里再补一道
    a.href = URL.createObjectURL(new Blob([Store.exportCSV()], { type: 'text/csv;charset=utf-8' }));
    a.download = `珞珈专注数据_${fileStamp()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

// ===========================================================================
// JSON 备份的导出与导入（缺口清单第 3、8 条）
//
// 没有云同步，但"换电脑带走数据"这件事不能没有出口。
// CSV 只能出不能进，所以单独给一条完整备份通道。
// ===========================================================================
function exportJSONFile() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([Store.exportJSON()], { type: 'application/json' }));
    a.download = `珞珈专注备份_${fileStamp()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

function pickImportJSON() {
    // 专注中导数据会把正在计时的那条会话搅乱（导入的合并逻辑按 id 去重，
    // 但 recoverZombies 会把它当僵尸收掉）。一句话挡掉，别让用户莫名其妙丢一次专注
    if (isFocusing) {
        showModal(T('专注中不导入'), '<p>' + T('导入会动到正在计时的那一场。等这次结束或中断之后再试。') + '</p>');
        return;
    }
    const input = document.getElementById('import-json-file');
    if (input) { input.value = ''; input.click(); }
}

function onImportFileChange(input) {
    const file = input.files && input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
        try {
            const r = Store.importJSON(String(reader.result), { merge: true });
            renderAll();
            showModal(T('导入完成'), `
                <p>${T('新增 {added} 条专注记录，现在共 {total} 条。', { added: `<b>${r.added}</b>`, total: `<b>${r.total}</b>` })}</p>
                <p style="font-size:12px;color:var(--ink-3);margin-top:8px;">
                    ${T('按 id 去重，同一条记录不会被算两次。设置和主题保持本机的，不会被对方文件覆盖。')}
                </p>`);
        } catch (e) {
            showModal(T('导入失败'), `<p>${escapeHTML(e.message)}</p>
                <p style="font-size:12px;color:var(--ink-3);margin-top:8px;">
                    ${T('只能导入本应用「导出 JSON」生成的备份文件。')}
                </p>`);
        }
        input.value = '';
    };
    reader.onerror = () => {
        showModal(T('导入失败'), '<p>' + T('文件读不出来，可能正被别的程序占用。') + '</p>');
        input.value = '';
    };
    reader.readAsText(file, 'utf-8');
}

// ===========================================================================
// 分享海报（缺口清单第 4 条）
//
// 原来这个按钮只做一件事：把最近的专注填进一个 HTML 弹窗，然后让用户
// 自己截图。名字叫"生成海报"，实际什么都没生成。
//
// 现在用 canvas 真画一张 750×1334（朋友圈竖版比例），toBlob 出 png。
// 不引 html2canvas：那个库 200KB，为了画几个字不值当。
// ===========================================================================
let posterBlobUrl = null;

const POSTER_FONT = '"KaiTi","STKaiti","SimSun",serif';

/** 按宽度折行。逐字测量，中英文都能断 */
function wrapCanvasText(g, text, maxW) {
    const lines = [];
    let line = '';
    for (const ch of String(text)) {
        if (line && g.measureText(line + ch).width > maxW) {
            lines.push(line);
            line = ch;
        } else {
            line += ch;
        }
    }
    if (line) lines.push(line);
    return lines;
}

/** 朱砂方印。偏 6 度，避免看起来像用 Word 画的 */
function drawSeal(g, x, y, size) {
    g.save();
    g.translate(x, y);
    g.rotate(-0.06);
    g.fillStyle = 'rgba(200,75,49,0.92)';
    g.fillRect(0, 0, size, size);
    g.fillStyle = '#f4f1e8';
    g.font = `bold ${Math.round(size * 0.36)}px ${POSTER_FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('珞', size / 2, size / 2 - size * 0.22);
    g.fillText('珈', size / 2, size / 2 + size * 0.24);
    g.restore();
    g.textBaseline = 'alphabetic';
}

function drawPosterCanvas(s) {
    const W = 750;
    const H = 1334;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const cx = W / 2;

    // 纸底
    g.fillStyle = '#f4f1e8';
    g.fillRect(0, 0, W, H);

    // 极淡的墨点。纯色底在手机上会显得发闷，加一点颗粒就有了纸的质感
    g.fillStyle = 'rgba(120,105,85,0.06)';
    for (let i = 0; i < 90; i++) {
        const x = (i * 137) % W;
        const y = (i * 271) % H;
        g.beginPath();
        g.arc(x, y, 1 + (i % 3), 0, Math.PI * 2);
        g.fill();
    }

    // 双层边框：外面细、里面朱砂
    g.strokeStyle = '#d8cbb2';
    g.lineWidth = 1;
    g.strokeRect(28.5, 28.5, W - 57, H - 57);
    g.strokeStyle = '#c84b31';
    g.lineWidth = 2;
    g.strokeRect(44, 44, W - 88, H - 88);

    g.textAlign = 'center';

    // 标题
    g.fillStyle = '#332d26';
    g.font = `bold 58px ${POSTER_FONT}`;
    g.fillText('珞珈 · 专注', cx, 170);

    g.strokeStyle = '#c84b31';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(cx - 72, 198);
    g.lineTo(cx + 72, 198);
    g.stroke();

    g.fillStyle = '#8a8578';
    g.font = `26px ${POSTER_FONT}`;
    g.fillText('修 习 打 卡', cx, 246);

    drawSeal(g, 596, 92, 78);

    // 任务名（最多三行）
    g.fillStyle = '#332d26';
    g.font = `40px ${POSTER_FONT}`;
    const taskLines = wrapCanvasText(g, s.task || '静心修习', 540).slice(0, 3);
    let ty = 400;
    taskLines.forEach((ln) => {
        g.fillText(ln, cx, ty);
        ty += 58;
    });

    // 「本次专注」小标
    g.fillStyle = '#8a8578';
    g.font = `20px ${POSTER_FONT}`;
    g.fillText('本 次 专 注', cx, 580);

    // 大数字 + 单位。先量宽度再整体居中，否则数字位数一变就偏
    const num = String(Math.round(s.minutes || 0));
    const numFont = `bold 148px ${POSTER_FONT}`;
    const unitFont = `36px ${POSTER_FONT}`;
    g.font = numFont;
    const numW = g.measureText(num).width;
    g.font = unitFont;
    const unitW = g.measureText('分钟').width;
    const totalW = numW + 16 + unitW;
    const startX = cx - totalW / 2;

    g.textAlign = 'left';
    g.fillStyle = '#c84b31';
    g.font = numFont;
    g.fillText(num, startX, 760);
    g.fillStyle = '#5a5148';
    g.font = unitFont;
    g.fillText('分钟', startX + numW + 16, 752);
    g.textAlign = 'center';

    // 日期
    const d = s.startedAt ? new Date(s.startedAt) : new Date();
    const dateStr = `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
    g.fillStyle = '#8a8578';
    g.font = `24px ${POSTER_FONT}`;
    g.fillText(dateStr, cx, 840);

    // 分隔线
    g.strokeStyle = '#ddd0b8';
    g.beginPath();
    g.moveTo(110, 890);
    g.lineTo(W - 110, 890);
    g.stroke();

    // 累计数据（全部来自 Store，能被 CSV 核对）
    const total = Store.level().total;
    const streak = Store.data.streak.days || 0;
    g.fillStyle = '#5a5148';
    g.font = `24px ${POSTER_FONT}`;
    g.fillText(`累计专注 ${total} 分钟　·　连续 ${streak} 天`, cx, 946);

    // 分心次数（原始计数，不乘任何系数）
    g.fillStyle = '#8a8578';
    g.font = `22px ${POSTER_FONT}`;
    g.fillText(`这场专注分心 ${s.distractions || 0} 次`, cx, 990);

    // 结语
    g.fillStyle = '#a09585';
    g.font = `22px ${POSTER_FONT}`;
    g.fillText('让专注力变成可见的资产', cx, 1140);

    // 底部：数据来源声明。海报是要发出去的，写清楚它是什么
    g.fillStyle = '#b9b0a2';
    g.font = `18px ${POSTER_FONT}`;
    g.fillText('数据来自本机记录，可导出 CSV 逐条核对', cx, 1240);

    return c;
}

/**
 * 图片预览弹窗。海报和白皮书长图共用这一个——两个弹窗会长得一模一样，
 * 分开写只会多一份要同步维护的样式。
 */
let posterFileName = '';

function previewImageBlob(blob, { title, sub, filename }) {
    if (posterBlobUrl) URL.revokeObjectURL(posterBlobUrl);
    posterBlobUrl = URL.createObjectURL(blob);
    posterFileName = filename || `珞珈专注_${Store.todayKey()}.png`;

    const img = document.getElementById('poster-preview');
    if (img) img.src = posterBlobUrl;
    const t = document.getElementById('poster-title');
    if (t) t.textContent = title || T('修习海报');
    const s = document.getElementById('poster-sub');
    if (s) s.textContent = sub || '';
    const tip = document.getElementById('poster-save-tip');
    if (tip) tip.textContent = '';
    const modal = document.getElementById('poster-modal');
    if (modal) modal.style.display = 'flex';
}

function generatePoster() {
    // 按开始时间取，和「打断后复原」同一个道理：数组顺序不可靠
    const last = Store.data.sessions
        .filter((s) => !s.aborted && s.minutes > 0)
        .sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0))[0];
    if (!last) {
        showModal(T('还没有可以分享的一场'), '<p>' + T('完成一次专注之后，海报里会有这次的任务、时长和分心次数。') + '</p>');
        return;
    }

    let canvas;
    try {
        canvas = drawPosterCanvas(last);
    } catch (e) {
        showModal(T('海报没画出来'), `<p>${escapeHTML(String(e && e.message || e))}</p>`);
        return;
    }

    canvas.toBlob((blob) => {
        if (!blob) {
            showModal(T('图片生成失败'), '<p>' + T('再点一次试试；还不行就重启应用。') + '</p>');
            return;
        }
        previewImageBlob(blob, {
            title: T('修习海报'),
            sub: T('750 × 1334，已按朋友圈竖版比例绘制'),
            filename: `珞珈专注_${Store.todayKey()}.png`,
        });
    }, 'image/png');
}

function savePoster() {
    if (!posterBlobUrl) return;
    const a = document.createElement('a');
    a.href = posterBlobUrl;
    a.download = posterFileName || `珞珈专注_${Store.todayKey()}.png`;
    a.click();

    // Electron 的下载不打对话框，直接落到系统下载文件夹。
    // 不写这一句，用户点完会以为没反应
    const tip = document.getElementById('poster-save-tip');
    if (tip) tip.textContent = T('已保存到系统「下载」文件夹。');
}

function closePoster() {
    const modal = document.getElementById('poster-modal');
    if (modal) modal.style.display = 'none';
}

/**
 * 白皮书长图。750 × 1334，和海报同一套纸底与边框，看起来是一套东西。
 *
 * 为什么要有：写汇报、答辩、发给别人时，一张图比十行表格好用——
 * 而且它是从 annualStats() 画的，和页面上那十一格同源，不会出现两个数。
 * 数据不到 3 天不拦，但图上会写明「样本 x 天」，别让人拿三天的图当两个月用。
 */
function drawLongValue(g, text, unit, cx, y, fontPx) {
    const mainFont = `bold ${fontPx}px ${POSTER_FONT}`;
    const unitFont = `20px ${POSTER_FONT}`;
    g.font = mainFont;
    const w1 = g.measureText(text).width;
    g.font = unitFont;
    const w2 = unit ? g.measureText(unit).width + 8 : 0;

    const start = cx - (w1 + w2) / 2;
    g.textAlign = 'left';
    g.fillStyle = '#332d26';
    g.font = mainFont;
    g.fillText(text, start, y);
    if (unit) {
        g.fillStyle = '#8a8578';
        g.font = unitFont;
        g.fillText(unit, start + w1 + 8, y);
    }
    g.textAlign = 'center';
}

function drawAnnualCanvas(st) {
    const W = 750;
    const H = 1334;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const cx = W / 2;

    g.fillStyle = '#f4f1e8';
    g.fillRect(0, 0, W, H);

    // 和海报同一手法的颗粒纸底
    g.fillStyle = 'rgba(120,105,85,0.06)';
    for (let i = 0; i < 90; i++) {
        const x = (i * 137) % W;
        const y = (i * 271) % H;
        g.beginPath();
        g.arc(x, y, 1 + (i % 3), 0, Math.PI * 2);
        g.fill();
    }

    g.strokeStyle = '#d8cbb2';
    g.lineWidth = 1;
    g.strokeRect(28.5, 28.5, W - 57, H - 57);
    g.strokeStyle = '#c84b31';
    g.lineWidth = 2;
    g.strokeRect(44, 44, W - 88, H - 88);

    g.textAlign = 'center';

    g.fillStyle = '#332d26';
    g.font = `bold 54px ${POSTER_FONT}`;
    g.fillText('修 习 白 皮 书', cx, 148);

    const d = new Date();
    g.fillStyle = '#8a8578';
    g.font = `24px ${POSTER_FONT}`;
    g.fillText(`截至 ${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`, cx, 196);

    drawSeal(g, 596, 92, 78);

    g.strokeStyle = '#ddd0b8';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(110, 232);
    g.lineTo(W - 110, 232);
    g.stroke();

    // 两列六行，12 项刚好排满
    const colX = [228, 522];
    const rowH = 140;
    const top = 318;
    st.cells.forEach((cell, i) => {
        const x = colX[i % 2];
        const y = top + Math.floor(i / 2) * rowH;

        g.fillStyle = '#8a8578';
        g.font = `20px ${POSTER_FONT}`;
        g.fillText(cell.label, x, y);

        const raw = String(cell.value);
        const text = raw.length > 12 ? raw.slice(0, 12) + '…' : raw;
        // 长字符串（日期、域名）缩字号，否则会和右边一列撞上
        const fontPx = text.length > 8 ? 26 : 40;
        drawLongValue(g, text, cell.unit || '', x, y + 48, fontPx);
    });

    const lastCellY = top + Math.floor((st.cells.length - 1) / 2) * rowH;

    g.strokeStyle = '#ddd0b8';
    g.beginPath();
    g.moveTo(110, lastCellY + 86);
    g.lineTo(W - 110, lastCellY + 86);
    g.stroke();

    g.fillStyle = '#8a8578';
    g.font = `20px ${POSTER_FONT}`;
    g.fillText('数字全部由本机会话记录算出，可导出 CSV 逐条核对', cx, lastCellY + 134);
    g.fillStyle = '#b9b0a2';
    g.font = `18px ${POSTER_FONT}`;
    g.fillText('珞珈 · 专注', cx, lastCellY + 172);

    return c;
}

function saveAnnualImage() {
    const st = annualStats();
    if (!st) {
        showModal(T('还没有可以写的数据'), '<p>' + T('白皮书里每一项都来自真实记录。做完一次专注，这里就有东西可存了。') + '</p>');
        return;
    }

    let canvas;
    try {
        canvas = drawAnnualCanvas(st);
    } catch (e) {
        showModal(T('图片没画出来'), `<p>${escapeHTML(String(e && e.message || e))}</p>`);
        return;
    }

    canvas.toBlob((blob) => {
        if (!blob) {
            showModal(T('图片生成失败'), '<p>' + T('再点一次试试；还不行就重启应用。') + '</p>');
            return;
        }
        previewImageBlob(blob, {
            title: T('修习白皮书'),
            sub: T('750 × 1334，数字与上面十一格完全一致'),
            filename: `珞珈专注_白皮书_${Store.todayKey()}.png`,
        });
    }, 'image/png');
}

function annualReport() {
    const card = document.getElementById('annual-card');
    if (!card) return;

    renderAnnual();

    // 先切到数据看板再滚过去。不切的话在别的页滚了个空
    const nav = [...document.querySelectorAll('.nav-btn')]
        .find((b) => (b.getAttribute('onclick') || '').includes('tab-module4'));
    switchTab('tab-module4', nav);

    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    card.style.outline = '2px solid var(--accent)';
    setTimeout(() => { card.style.outline = ''; }, 1600);
}

function clearHistory() {
    // 专注中清空会把正在计时的那条会话一起删掉：endSession 找不到 id，
    // 这一场就白做了，而界面上还在继续计时。和导入一样，先挡住
    if (isFocusing) {
        showModal(T('专注中不清空'), '<p>' + T('清空会把正在计时的那一场一起删掉。等这次结束或中断之后再试。') + '</p>');
        return;
    }
    if (!confirm(T('确定清空所有专注记录？任务和设置会保留，此操作不可撤销。'))) return;
    Store.clearRecords();
    renderAll();
    showModal(T('已清空'), `<p>${T('专注记录、分心记录、复习队列已清空。')}</p>
        <p style="font-size:13px;color:var(--ink-2);margin-top:8px;">${T('任务树、设置和导入的提示词都还在。')}</p>`);
}

// 熬夜提醒。原来只挂在 DOMContentLoaded 上：22:00 打开应用、跨过 23:00 不会弹，
// 而界面承诺的是「23 点后提示」。
//
// 现在挂进 30 秒心跳。但心跳会反复触发，所以要按天去重：
// 用户点过「这就去睡」之后，今天不再弹第二次。跨天自动重置。
// 时间窗单独成函数，方便验证脚本直接判真假，不用改系统时间
function stayUpWindow(hour) {
    return hour >= 23 || hour < 4;
}

function checkStayUpLate() {
    const inWindow = stayUpWindow(new Date().getHours());
    const m = document.getElementById('stayup-modal');
    if (!m) return;

    if (!inWindow) {
        // 白天关掉，避免早上还留着昨晚没关的弹窗
        m.style.display = 'none';
        return;
    }

    const today = Store.todayKey();
    if (Store.settings.stayupDay === today) return;   // 今天已经弹过

    Store.settings.stayupDay = today;
    Store.save();
    m.style.display = 'flex';
}

// 手动记一次分心（第 65 项的入口）
function logDistractionManually() {
    if (!isFocusing) {
        showModal(T('现在没在专注'), '<p>' + T('手动记的分心要挂在某一场上，所以只在计时期间有用。现在没有正在进行的专注。') + '</p>');
        return;
    }
    const ev = Monitor.manual('手动记录分心');
    renderDistractionLog();

    // 记完当场问一句原因。
    //
    // 原来只落一条记录，原因要自己滚到「今日分心记录」里再点「补原因」——
    // 可那个列表里十几条长得一模一样，事后根本分不清哪条是哪次。
    // 刚点完按钮的这几秒是他唯一还记得「刚才在干嘛」的时候。
    // 不选也能关（弹窗底部有「我知道了」），不是强制填表。
    if (ev && ev.id) askDistractionWhy(ev.id);
}

// ===========================================================================
// 设置保存（集中处理，避免每改一个字段就重渲染整页）
// ===========================================================================
function numOr(id, fallback) {
    const el = document.getElementById(id);
    const v = el ? parseInt(el.value, 10) : NaN;
    return Number.isFinite(v) ? v : fallback;
}

// 第 21 轮：这里原来是一个「保存设置」按钮的总入口。取消按钮的理由很直接——
// 它把「改了什么」和「存没存」拆成了两件事，而大多数人改完一个开关就切回去
// 干活，根本不会滚到卡片底下去找按钮。现在每一项自己触发保存，
// 页头那行字给回执（存了、几点存的、哪一项被退回）。
//
// 校验也跟着改了：以前是 alert + return，填错一项后面全不保存，
// 还不说哪一项错了。现在把越界的项退回原值、把原因写在回执上，其余项照存。
const SETTINGS_IDLE_TEXT = '改动即时生效，没有「保存」按钮';
let settingsNoteTimer = 0;

/**
 * 写回执。bad=true 时那行字变红，4 秒后恢复默认文案。
 * 不做 toast、不弹窗：改设置是个高频小动作，弹一次窗就要多点一次「知道了」。
 */
function noteSettingsSaved(msg, bad) {
    const bar = document.querySelector('.settings-bar');
    const txt = document.getElementById('settings-saved');
    if (!txt) return;
    if (bar) bar.classList.toggle('is-bad', !!bad);

    if (bad) {
        txt.textContent = msg;
        return;
    }

    const t = new Date();
    const hh = String(t.getHours()).padStart(2, '0');
    const mm = String(t.getMinutes()).padStart(2, '0');
    txt.textContent = T('已保存 · {h}:{m}', { h: hh, m: mm });

    clearTimeout(settingsNoteTimer);
    settingsNoteTimer = setTimeout(() => {
        const el = document.getElementById('settings-saved');
        const b = document.querySelector('.settings-bar');
        if (b) b.classList.remove('is-bad');
        if (el) el.textContent = SETTINGS_IDLE_TEXT;
    }, 4000);
}

// ---------------------------------------------------------------------------
// 三条音量：环境音 / 提示音 / 语音播报
//
// 2026-12-04 把两个开关并进滑块：拖到 0 就是关。留着一个「开关」加一个
// 「音量」，会出现「开关开着但音量 0」和「开关关着但音量 70」两种自相矛盾
// 的状态，用户没法判断到底会不会响。
//
// 三条分开而不是合成一条，因为三者场合相反：雨声是你主动放着陪自己的，
// 提示音是在你没注意时插进来的，语音走的是系统语音包（可能压根没有）。
// 共用一条的话，把雨声调小会顺带把提醒调哑，人只会以为提醒坏了。
// ---------------------------------------------------------------------------
let alertVolTimer = 0;
let ttsVolTimer = 0;

/**
 * 把百分比画到滑块右边。0 写「关」而不是 0——
 * 「0」在音量条上常被读成「最小值」，这里它真的是关
 */
function paintVol(valId, v) {
    const box = document.getElementById(valId);
    if (!box) return;
    box.textContent = v <= 0 ? T('关') : String(v);
    box.classList.toggle('is-off', v <= 0);
}

function onAlertVolumeChange(el) {
    const v = Math.max(0, Math.min(100, Math.round(Number(el && el.value) || 0)));
    Store.settings.alertVolume = v / 100;
    Store.save();

    paintVol('set-alert-vol-val', v);
    if (window.Sound) Sound.alertVolume = v / 100;

    // 拖的时候不响：滑块一步 5%，拖一次会经过十几个值，
    // 每个都叮一下就成了噪音。停手 260ms 再试听
    clearTimeout(alertVolTimer);
    alertVolTimer = setTimeout(() => previewAlertVolume(true), 260);
}

/**
 * 试听。
 *
 * @param {boolean} [auto] 拖动滑块触发的自动试听。音量 0 时不提示——
 *   用户正往 0 拖，每次经过都弹一句「听不到」很烦
 */
function previewAlertVolume(auto) {
    if (!window.Sound) return;
    const v = Number(Store.settings.alertVolume);
    const vol = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.7;
    Sound.alertVolume = vol;

    if (vol <= 0) {
        if (!auto) toast(T('音量是 0，听不到声音'));
        return;
    }
    try { Sound.alert(); } catch (e) { /* 没声卡就算了 */ }
}

function onTtsVolumeChange(el) {
    const v = Math.max(0, Math.min(100, Math.round(Number(el && el.value) || 0)));
    Store.settings.ttsVolume = v / 100;
    Store.save();
    paintVol('set-tts-vol-val', v);

    // 语音比「叮」长得多（一句两秒），260ms 太短：拖一下会连排三句，
    // 上一句还没说完下一句就来了。停手 700ms 再说
    clearTimeout(ttsVolTimer);
    ttsVolTimer = setTimeout(() => previewTtsVolume(true), 700);
}

function previewTtsVolume(auto) {
    const v = Number(Store.settings.ttsVolume);
    const vol = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.7;
    if (vol <= 0) {
        if (!auto) toast(T('音量是 0，不会开口'));
        return;
    }
    // 探测过、确认没有中文语音包时，别让「试听」变成按了没反应
    if (tts.checked && !tts.available) {
        toast(T('本机没有中文语音包，语音播报不会响'));
        return;
    }
    speak(T('这是语音播报的音量。'));
}

function onEnvVolumeChange(el) {
    const v = Math.max(0, Math.min(100, Math.round(Number(el && el.value) || 0)));
    Store.settings.soundVolume = v / 100;
    Store.save();

    paintVol('sound-vol-val', v);
    if (window.Sound) Sound.setVolume(v / 100);
}

function saveSettings() {
    const s = Store.settings;
    const bad = [];

    // 越界就记一笔、退回旧值，但不中断整场保存：
    // 用户改了三个框、其中一个填错，没道理另外两个也跟着不生效
    const within = (id, cur, lo, hi, msg) => {
        const v = numOr(id, cur);
        if (!(v >= lo && v <= hi)) { bad.push({ id, cur, msg }); return cur; }
        return v;
    };

    // 单次时长不在这里设了：入口只在「入定前确认」那个框里，
    // 选完写回 settings.lastFocusMin。两个入口各写一个字段，
    // 迟早出现「设置写着 25、实际按 45 跑」这种对不上的情况
    s.dailyGoalMin = within('set-goal', s.dailyGoalMin, 30, 600, '每日目标要填 30 到 600 分钟');
    s.breakMin = within('set-break', s.breakMin, 1, 30, '短休息要填 1 到 30 分钟');
    s.longBreakMin = within('set-longbreak', s.longBreakMin, 5, 60, '长休息要填 5 到 60 分钟');
    s.longBreakEvery = within('set-longevery', s.longBreakEvery, 2, 8, '长休息间隔要填 2 到 8 个专注');
    s.sedentaryMin = within('set-sedentary-min', s.sedentaryMin, 20, 180, '久坐提醒间隔要填 20 到 180 分钟');

    // 暂停超时提醒。0 是合法值（不提醒），所以下限从 0 起，不能套「必须大于 0」
    const prevPauseAlert = s.pauseAlertMin == null ? 10 : s.pauseAlertMin;
    s.pauseAlertMin = within('set-pause-alert', prevPauseAlert, 0, 120,
        '暂停提醒要填 0 到 120 分钟（0 表示不提醒）');

    // 长休息比短休息短是没有意义的组合。但这是两项之间的关系，
    // 退回哪一项都像在替用户做主，所以只提示一句，值照存
    if (s.longBreakMin < s.breakMin) {
        bad.push({ id: 'set-longbreak', cur: s.longBreakMin, msg: '长休息比短休息还短，检查一下' });
    }

    const sitEl = document.getElementById('set-sedentary');
    if (sitEl) s.sedentaryWarn = sitEl.checked;

    // 两个旧开关已并进滑块（0 = 关），这里不再读 checkbox
    const ndEl = document.getElementById('set-notify-desktop');
    if (ndEl) s.notifyDesktop = ndEl.checked;
    const nfEl = document.getElementById('set-notify-flash');
    if (nfEl) s.notifyFlash = nfEl.checked;

    // 统计口径。改的是「中断那一场怎么记」，不回算历史记录——
    // 回到过去改口径会让已经看过的数字变，比不统一更让人不信任
    const modeEl = document.getElementById('set-mode');
    if (modeEl) s.mode = ['normal', 'strict', 'gentle'].includes(modeEl.value) ? modeEl.value : 'normal';

    // 色弱配色
    const cbEl = document.getElementById('set-colorblind');
    if (cbEl) s.colorblind = cbEl.value === 'on';
    document.body.dataset.cb = s.colorblind ? 'on' : 'off';

    // 开机自启：写系统注册表，失败也要让用户知道
    const autoEl = document.getElementById('set-autostart');
    if (autoEl && !autoEl.disabled && window.host && window.host.setAutostart) {
        window.host.setAutostart(autoEl.checked).then((r) => {
            if (!r || !r.ok) console.warn('[host] 开机自启没有写成功：', r);
        }).catch(() => { });
    }

    // 防截屏
    const protEl = document.getElementById('set-protect');
    if (protEl) {
        s.contentProtect = protEl.checked;
        if (window.host && window.host.setContentProtection) {
            window.host.setContentProtection(protEl.checked).catch(() => { });
        }
    }

    const batEl = document.getElementById('set-battery');
    if (batEl) s.batteryWarn = batEl.checked;

    // 自定义奖励。留空等于关闭——不要因为用户没填就弹一句"奖励："
    const rewardEl = document.getElementById('set-reward');
    if (rewardEl) s.rewardText = String(rewardEl.value || '').trim().slice(0, 60);
    const rewardEveryEl = document.getElementById('set-reward-every');
    if (rewardEveryEl) {
        const v = parseInt(rewardEveryEl.value, 10);
        s.rewardEvery = Number.isFinite(v) ? Math.min(50, Math.max(2, v)) : 10;
    }

    Store.save();

    // 正在暂停时改了阈值：按新值重算，别等下一次暂停才生效。
    // 只在真的变了才重挂——不然改任何一项设置都会把已经弹出的暂停横幅
    // 清掉、把「只提醒一次」的标记一起重置，变成每改一次设置就催一遍
    if (isFocusing && focusState.paused && s.pauseAlertMin !== prevPauseAlert) {
        armPauseAlert();
    }

    resetSitTimer();
    applyTheme();
    renderAll();                             // Charts.renderAll 在 renderAll 里已经调了

    bad.forEach((b) => {
        const el = document.getElementById(b.id);
        if (el) el.value = b.cur;
    });
    if (bad.length) noteSettingsSaved(bad[0].msg + '（已改回原来的值）', true);
    else noteSettingsSaved();
}

// 设置页的自动保存。挂一个委托就够：
//   · 勾选框、下拉框、颜色——change 即刻
//   · 数字输入框——change 在回车或失焦时触发，不会把「1」「12」「120」当成三次输入
//   · 滑块（图片压暗）自己走 oninput，这里跳过，否则每划一格存一次档
function bindSettingsAutoSave() {
    const pane = document.getElementById('tab-settings');
    if (!pane) return;

    const APPEAR = new Set(['set-quality', 'set-particle', 'set-glass', 'set-fullmotion', 'set-colorblind']);
    pane.addEventListener('change', (e) => {
        const el = e.target;
        if (!el || !el.id || el.type === 'range') return;
        if (APPEAR.has(el.id)) saveAppearance();
        else saveSettings();
    });
}

/** 阈值区那一行回执。和设置页同一个规矩：错了写在按钮旁边，不弹系统对话框 */
function noteThreshold(msg, kind) {
    const el = document.getElementById('threshold-tip');
    if (!el) return;
    el.textContent = msg;
    el.className = 'th-tip' + (kind === 'bad' ? ' is-bad' : kind === 'ok' ? ' is-ok' : '');
}

function saveThresholds() {
    const s = Store.settings;
    const light = numOr('set-light', s.lightDistractSec);
    const heavy = numOr('set-heavy', s.heavyDistractSec);

    if (!(light >= 3 && light <= 120)) { noteThreshold('第一个阈值填 3 到 120 秒。', 'bad'); return; }
    if (heavy <= light) { noteThreshold('浏览器那条要比娱乐那条宽，否则两条线重叠。', 'bad'); return; }

    s.lightDistractSec = light;
    s.heavyDistractSec = heavy;
    Store.save();
    syncAwayHint();
    noteThreshold(`已保存。离开电脑 ${awaySecOf()} 秒记一次。`, 'ok');
}

/** 「离开电脑前」的判定线：至少 5 分钟，且不低于浏览器阈值的五倍。
 *  必须和 monitor.js 的 awayThreshold() 一致——11-22 之前这里是 120 秒 / ×2，
 *  界面写着 2 分钟、实际判定 5 分钟，用户按提示调阈值会觉得没反应 */
function awaySecOf() {
    const heavy = Number(Store.settings.heavyDistractSec) || 60;
    return Math.max(300, Math.round(heavy * 5));
}

function syncAwayHint() {
    const el = document.getElementById('away-sec-hint');
    const sec = awaySecOf();
    if (el) el.innerText = String(sec);
    const m = document.getElementById('away-min-hint');
    if (m) m.innerText = String(Math.round(sec / 60));
}

// 把设置项的值回填到界面（启动时调一次）
function syncSettingsUI() {
    const s = Store.settings;
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
    const check = (id, v) => { const e = document.getElementById(id); if (e) e.checked = !!v; };

    set('set-goal', s.dailyGoalMin);
    set('set-break', s.breakMin);
    set('set-longbreak', s.longBreakMin);
    set('set-longevery', s.longBreakEvery);
    set('set-lang', (window.I18N ? I18N.current() : (s.lang || 'zh-CN')));
    set('set-sedentary-min', s.sedentaryMin);
    set('set-pause-alert', s.pauseAlertMin == null ? 10 : s.pauseAlertMin);
    check('set-sedentary', s.sedentaryWarn !== false);
    set('set-light', s.lightDistractSec);
    set('set-heavy', s.heavyDistractSec);
    syncAiFunModeUI();
    syncAwayHint();
    // 三条音量。老存档没有这些字段时回填默认值——
    // 注意不能把 undefined 当 0，那等于一升级就把人变成静音
    const av = Number.isFinite(s.alertVolume) ? Math.round(s.alertVolume * 100) : 70;
    set('set-alert-vol', av);
    paintVol('set-alert-vol-val', av);

    const tv = Number.isFinite(s.ttsVolume) ? Math.round(s.ttsVolume * 100) : 70;
    set('set-tts-vol', tv);
    paintVol('set-tts-vol-val', tv);

    const envV = Number.isFinite(s.soundVolume) ? Math.round(s.soundVolume * 100) : 60;
    set('sound-vol', envV);
    paintVol('sound-vol-val', envV);
    // 默认开：老版本存下来的数据里没有这两个字段，用 !== false 才不会把它们判成关
    check('set-notify-desktop', s.notifyDesktop !== false);
    check('set-notify-flash', s.notifyFlash !== false);
    set('set-mode', ['normal', 'strict', 'gentle'].includes(s.mode) ? s.mode : 'normal');
    set('set-colorblind', s.colorblind ? 'on' : 'off');
    check('set-protect', s.contentProtect);
    check('set-battery', s.batteryWarn !== false);
    set('set-reward', s.rewardText || '');
    set('set-reward-every', s.rewardEvery || 10);
    document.body.dataset.cb = s.colorblind ? 'on' : 'off';

    // 日夜外观：一个下拉，三选一。回填时同时把说明文字换掉
    syncDayNightHint(dayNightMode());

    // 外观
    check('set-particle', s.particles !== false);
    check('set-glass', s.glass !== false);
    check('set-fullmotion', s.fullMotion !== false);
    set('set-quality', s.quality || 'full');

    // 背景图压暗：滑块位置和那个数字都要跟着存档走，
    // 否则重启后图片压暗了、滑块还停在 55，一动就跳回去
    const dim = Number.isFinite(s.photoDim) ? s.photoDim : 55;
    set('set-photo-dim', dim);
    const dimVal = document.getElementById('bg-dim-val');
    if (dimVal) dimVal.textContent = String(dim);
    document.body.style.setProperty('--photo-dim', dim + '%');

    const phaseEl = document.getElementById('phase-now');
    if (phaseEl && window.Atmosphere) phaseEl.value = T(Atmosphere.phase.label);
}
