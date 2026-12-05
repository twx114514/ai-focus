// ===========================================================================
// store.js —— 数据层。所有功能的地基。
//
// 为什么第一个写它：目前 js/main.js 里的分心次数和分心原因都是 Math.random()
// 生成的。只要这一层不改，上面做多少功能显示的都是假数据。
//
// 设计原则：只存事实，不存推断。
//   事实：某天几点开始、专注了多久、中途切屏几次、每次多久
//   推断：专注度评分、热力图、峰值时段 —— 这些在读取时算，不写进存储
// 这样将来换了算法，历史数据不用重算也不用迁移。
// ===========================================================================

(function (global) {
    'use strict';

    const KEY = 'luojiaStoreV2';
    const LEGACY_KEY = 'luojiaData';

    // -----------------------------------------------------------------------
    // 默认结构
    // -----------------------------------------------------------------------
    function blank() {
        return {
            version: 2,
            sessions: [],       // 专注会话
            tasks: [],          // 任务（树形，parentId 关联）
            distractions: [],   // 分心事件
            commitments: [],    // 入定承诺（第 141 项）
            reviews: [],        // 复盘（第 7、25 项）
            notes: [],          // 闪念 / OCR / 语音记录（第 14、15、36 项）

            // 今日三件事。只存 ids，任务本体还在 tasks 里，
            // 删任务时天然失效（planIds 会过滤掉），不需要级联清理。
            todayPlan: { day: '', ids: [] },

            // 课表。slots 是节次到时间的映射，用户可以整表替换；
            // courses 里 weekday 1=周一 … 7=周日，from/to 是节次。
            timetable: { slots: [], courses: [] },

            // 日程与截止（2026-12-01）。和 timetable 分开存：
            // 课是周期性重复的，日程是单点的，合成一张表两边都算不清
            events: [],
            settings: {
                // 界面语言。只有 zh-CN / en-US 两份；存的是 id 不是名字，
                // 名字会随翻译变，id 不会
                lang: 'zh-CN',
                // 默认一档跟入定确认框里的选项对齐（5/10/15/20/30/45/60/90），
                // 原来写 25 会让头一次打开时多蹦出一个 25 的胶囊
                focusMin: 30,
                breakMin: 5,
                dailyGoalMin: 120,
                weeklyGoalMin: 750,
                lightDistractSec: 15,   // 离开多少秒算一次轻度分心
                heavyDistractSec: 60,   // 多少秒算重度
                // 暂停超过多少分钟提醒一次。0 = 不提醒。
                // 暂停本身是为了「去接个电话」这类正常离开，但它没有终点：
                // 有人一暂停就是一个下午，回来接着跑，实际这一天什么都没记
                pauseAlertMin: 10,
                // 纸面模式：开着时除娱乐/社交外一律不记。
                // 系统无法区分「看纸质书」和「人走了」，这个开关把判断权给用户
                paperMode: false,
                // AI 判站：规则表认不出的站点交给大模型判一次。
                // 没配 Key 时主进程不会发任何请求，所以默认开着也不花钱
                aiSiteClassify: true,
                // AI 判出来的「娱乐」怎么处置（2026-12-05 加）。
                //
                // 三档，差别只在「算不算一次分心」，记录本身三档都写：
                //   label —— 只标注「（AI 判为娱乐）」，不计入分心（默认）
                //   ask   —— 记下来，同时弹一条问你「算吗」，你点了才算
                //   count —— 直接计入分心，弹窗、闪红、进次数
                //
                // 默认 label 的理由：模型是看产品名猜的，猜错一次就扣一次分，
                // 而用户没法解释「为什么这次多了一次分心」。要更严就自己切
                aiFunMode: 'label',
                soundPlayMode: 'list',  // single | list | once | shuffle
                mode: 'normal',         // normal | strict | gentle（第 157、158 项）
                // 三条音量，都是 0~1。2026-12-04 起开关全部并进滑块：
                // 0 就是关，不再单独存 notifySound / ttsWarn 两个布尔。
                //
                // 为什么分三条而不是一条：三者在不同场合出声，调小一个
                // 不该顺带把另一个调哑——雨声是主动放着陪自己的，提示音是
                // 插进来的，语音是另一条通道（系统语音包可能压根没有）。
                soundVolume: 0.6,       // 环境音：雨声 / 本地音乐
                alertVolume: 0.7,       // 分心那两声短响（本地合成，不依赖语音包）
                ttsVolume: 0.7,         // 语音播报（依赖系统中文语音包）
                // 旧字段保留在存档里，只为迁移时有据可查；运行时不读
                ttsWarn: true,
                notifySound: true,
                // 分心的另外两条提示通道（2026-11-22 加）。
                // 语音只覆盖「戴着耳机/开着音箱」这一种情况；人正在浏览器里
                // 刷视频时，应用内画什么他都看不见，只能靠系统通知和任务栏闪
                notifyDesktop: true,    // Windows 通知中心
                notifyFlash: true,      // 任务栏按钮闪烁
                nightMode: false,       // 第 85 项
                highContrast: false,    // 第 109 项
                blueLightAfter: 23,     // 几点后开蓝光过滤（第 73 项）

                // 视觉层（第 81-110 项）。默认值刻意偏保守：
                // 粒子开、动效开，但都不吃性能；毛玻璃开是因为它最出效果。
                sceneKind: 'ink',       // ink | sakura | leaf | rain | snow | star | firefly | none
                particles: true,        // 第 83 项总开关
                autoPhase: true,        // 第 84 项
                glass: true,            // 第 89 项
                fullMotion: true,       // 第 90-92 项
                quality: 'full',        // full | lite

                // 自定义背景图的压暗比例（%）。图片本身不进存档，
                // 存在 userData/wallpaper.jpg，这里只记压多少
                photoDim: 55,

                // 长休息：连续完成 N 个番茄之后，休息从 breakMin 换成 longBreakMin。
                // 4 个一循环是番茄工作法的原始比例，但它对你未必合适，所以可改。
                longBreakMin: 15,
                longBreakEvery: 4,

                // 久坐提醒。只在"没在专注"的时候响——专注的时候起身会打断那一场，
                // 而专注结束后的休息正好是起身的时机。
                sedentaryWarn: true,
                sedentaryMin: 60,

                // AI 聊天风格。builtin:<预设 id> 或 file:<风格库文件名>。
                // 值本身只是"选哪一份提示词"，正文在 js/prompts.js 里解析
                promptStyle: 'builtin:coach',

                // 拆解用哪个科目视角。和 promptStyle 是两个正交维度，
                // 2026-11-25 起一起放进「AI 任务规划与拆解」卡片，两边都要记住
                planSubject: 'general',

                // 上手清单是否被用户手动收起过。只记「收起」这一个动作：
                // 三项做完清单自己就消失了，不需要再记「已完成」
                setupCollapsed: false,
                // 收没收到过浏览器扩展的上报。主进程只保留当天的记录，
                // 所以「装过没有」必须自己记下来，不能靠 recent() 是否为空判断
                extSeen: false,

                // 日程到点提醒的总开关。分开一个，不复用 notifyDesktop：
                // 分心提醒是"你走神了"，日程提醒是"你该交东西了"，
                // 想关掉前者的打扰不该连带把截止提醒一起关掉
                eventRemind: true,
            },
            streak: { lastDay: null, days: 0, cards: 1 },  // 连续打卡（第 142 项）
            badges: [],         // 徽章（第 143、155、156 项）
        };
    }

    let data = blank();
    let dirty = false;

    // -----------------------------------------------------------------------
    // 读写
    // -----------------------------------------------------------------------
    function load() {
        let raw = null;
        try {
            raw = localStorage.getItem(KEY);
        } catch (e) {
            console.warn('[store] 本地存储不可用，数据只存在内存里：', e.message);
        }

        if (raw) {
            try {
                const parsed = JSON.parse(raw);
                // 合并默认值，防止旧版本缺字段导致后续代码读到 undefined
                data = Object.assign(blank(), parsed);
                data.settings = Object.assign(blank().settings, parsed.settings || {});
                data.streak = Object.assign(blank().streak, parsed.streak || {});
                // 两个旧开关并进音量滑块。必须在这里做完并立刻落盘：
                // 迁移只看「旧存档里是不是 false」，而迁移后旧字段被复位成
                // true——不写回去的话，用户下次把音量拖上来，一重启又被打回 0
                if (migrateVolumes(data.settings, parsed.settings || {})) save();
            } catch (e) {
                console.error('[store] 数据损坏，已重置（原数据保留在 ' + KEY + '.broken）');
                try { localStorage.setItem(KEY + '.broken', raw); } catch (_) { }
                data = blank();
            }
        } else {
            migrateLegacy();
        }

        // 每次启动都调用。启动这一刻不可能有"正在进行的专注"——
        // 上一个进程已经没了，所以所有 endedAt 为空的记录都是僵尸。
        recoverZombies();
        // 启动时补一次。原来 checkBadges 只在结束一场、打卡之后调用，
        // 于是「新加一个徽章」对老用户永远不生效——历史记录明明够了，
        // 界面上却一直是未解锁，得再专注一场才会点亮
        checkBadges();
        // 启动补发的那一批不弹提示：一次开机连弹八条「你获得了…」，
        // 比不弹更像假的。只有这一局里新解锁的才值得说一声
        pendingBadges = [];
        return data;
    }

    // -----------------------------------------------------------------------
    // 音量迁移（2026-12-04）
    //
    // 上一版是两个独立开关（notifySound 提示音、ttsWarn 语音播报）加一个
    // 只管「叮」的 alertVolume。这一版把开关并进滑块，0 就是关。
    //
    // 迁移只做一件事：旧存档里显式关掉的，音量置 0。
    // 「关掉」是不想听，不是「音量很小」——给他留 30% 等于把他关掉的又打开。
    // -----------------------------------------------------------------------
    function migrateVolumes(s, old) {
        let changed = false;
        if (old.notifySound === false) { s.alertVolume = 0; changed = true; }
        if (old.ttsWarn === false) { s.ttsVolume = 0; changed = true; }
        // 复位旧字段。之后它们只是历史痕迹，不参与任何判断——
        // 不复位的话，每次启动都会把用户后来调上去的音量再压回 0
        if (s.notifySound !== true) { s.notifySound = true; changed = true; }
        if (s.ttsWarn !== true) { s.ttsWarn = true; changed = true; }
        return changed;
    }

    // -----------------------------------------------------------------------
    // 僵尸会话回收（缺口清单第 1 条）
    //
    // 专注开始时先写一条 session，结束时才补 minutes。如果用户直接关窗口
    // 或者任务管理器结束进程，endSession 永远不执行，留下一条 minutes=0、
    // endedAt=null 的记录。攒几十条之后，漏斗图"计划投入"虚高、"实际执行"
    // 不涨，看起来像是在偷懒——而实际上只是应用没被正常关闭。
    //
    // 判定：启动时 endedAt 仍为空 → 必然是被强杀的，标为中断、0 分钟。
    // 保留这条记录而不是删除，因为它仍然说明"那一刻你真的开始过"。
    // -----------------------------------------------------------------------
    function recoverZombies() {
        let n = 0;
        data.sessions.forEach((s) => {
            if (s.endedAt) return;
            s.endedAt = s.startedAt || new Date().toISOString();
            s.minutes = 0;
            s.aborted = true;
            s.recovered = true;   // 和用户主动中断区分开，便于排查
            n += 1;
        });
        if (n > 0) {
            save();
            console.warn(`[store] 回收 ${n} 条未正常结束的记录（已标记为中断，0 分钟）`);
        }
        return n;
    }

    // 把老版本的 luojiaData 搬过来。搬完不删旧的，万一搬错了还能回退
    function migrateLegacy() {
        let old = null;
        try { old = JSON.parse(localStorage.getItem(LEGACY_KEY)); } catch (_) { }
        if (!old || !Array.isArray(old.history)) return;

        const today = dayKey(new Date());
        old.history.forEach((h) => {
            data.sessions.push({
                id: uid(),
                taskId: null,
                task: h.task || '未命名',
                plannedMin: 25,
                minutes: Number(h.minutes) || 25,
                startedAt: null,
                endedAt: null,
                day: today,               // 老数据没有日期，只能归到今天
                distractions: 0,
                migrated: true,
            });
        });
        if (old.deepFocus) {
            // 老数据的分心次数是随机的，不迁移。只在设置里记一笔总数备查
            data.settings._legacyDeepFocus = old.deepFocus;
        }
        save();
    }

    function save() {
        try {
            localStorage.setItem(KEY, JSON.stringify(data));
            dirty = false;
        } catch (e) {
            console.error('[store] 保存失败，可能是存储空间满了：', e.message);
        }
    }

    function uid() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }

    // -----------------------------------------------------------------------
    // 时间工具
    // -----------------------------------------------------------------------
    function dayKey(d) {
        const x = d instanceof Date ? d : new Date(d);
        return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    }

    function todayKey() { return dayKey(new Date()); }

    // -----------------------------------------------------------------------
    // 会话（专注记录）
    // -----------------------------------------------------------------------
    function startSession({ taskId = null, task = '静心修习', plannedMin = 25 } = {}) {
        const s = {
            id: uid(),
            taskId,
            task,
            plannedMin,
            startedAt: new Date().toISOString(),
            endedAt: null,
            day: todayKey(),
            minutes: 0,
            distractions: 0,
            aborted: false,
        };
        data.sessions.push(s);
        save();
        return s;
    }

    function endSession(id, { minutes, aborted = false, reason = '' } = {}) {
        const s = data.sessions.find((x) => x.id === id);
        if (!s) return null;
        s.endedAt = new Date().toISOString();

        // 统计口径在这里落地，别在显示层打折——显示层打折会让 CSV 和界面两个数
        let m = Math.max(0, Math.round(minutes || 0));
        const mode = data.settings.mode || 'normal';
        if (aborted) {
            // 严苛：中断这一场当没发生，一分钟都不记
            if (mode === 'strict') m = 0;
            // 佛系：中断也按当初计划的时长计入。这会让数字变好看，
            // 是用户自己选的，所以照办——但 UI 上要标出来
            else if (mode === 'gentle') m = Math.max(m, Math.round(s.plannedMin || 0));
        }
        s.minutes = m;
        s.aborted = aborted;
        // 中断原因。空字符串 = 用户没选，不是"没中断"。
        if (reason) s.reason = reason;
        // 只有真正完成才计入打卡
        if (!aborted) bumpStreak();
        // 徽章不能等下次打卡。bumpStreak 里也调了 checkBadges，但它遇到
        // 「今天已经打过卡」会直接 return——于是同一天的第二场、第五场专注
        // 无论破了什么纪录都不亮，要等到明天或重启才补上。
        // 这不是延迟，是「当场该给你的东西没给」，成就的价值就在当场
        checkBadges();
        save();
        return s;
    }

    /** 中断原因通常是结束之后才选的，所以单独给一个补写入口 */
    function setSessionReason(id, reason) {
        const s = data.sessions.find((x) => x.id === id);
        if (!s) return null;
        s.reason = String(reason || '').slice(0, 20);
        save();
        return s;
    }

    // -----------------------------------------------------------------------
    // 分心事件（这是"真数据"和原来随机数的分界线）
    // -----------------------------------------------------------------------
    function addDistraction({ sessionId = null, kind = 'switch', detail = '', seconds = 0,
        app = '', appTitle = '', appLabel = '', category = '', site = '',
        counted, level, aiPending } = {}) {
        // 只有「真的走神」才计入 session.distractions。
        // idle（离开电脑前）、study（切到 Word/PDF 学习）、quiet（前台是自己在看纸）
        // 这三类只是记录，不往「分心次数」里加——把纸质工作和查资料算成污点，
        // 用户第一次看到就会不信任这份报告。
        const isCounted = counted == null
            ? (kind === 'switch' || kind === 'manual')
            : Boolean(counted);

        const ev = {
            id: uid(),
            sessionId,
            at: new Date().toISOString(),
            day: todayKey(),
            kind,                      // switch | idle | study | browser | manual
            counted: isCounted,
            // 打扰级别。界面靠它决定「只闪一下」还是「发通知 + 说话」。
            // 2026-11-22 之前这个字段根本没落库，monitor 传进来的 level 被丢掉，
            // 界面拿到的 ev.level 永远是 undefined，语音因此从来没响过
            level: level === 'heavy' ? 'heavy' : 'light',
            detail,
            seconds: Math.round(seconds),
            // 以下三项靠前台窗口采样拿到。采不到（没 PowerShell、被杀软拦）时为空，
            // 界面要能接受"只知道切走了、不知道去哪"这种记录
            app: String(app || '').slice(0, 60),
            appTitle: String(appTitle || '').slice(0, 120),
            // 给人看的软件名（「星河影音」），和进程名（xinghe）分开存。
            // 不存它，界面只能拿进程名兜底，记录里就会冒出「· xinghe」
            appLabel: String(appLabel || '').slice(0, 60),
            category: String(category || ''),
            // 具体网站（只有装网页哨兵、且当时在浏览器里才有）。
            // 有它，「分心去了 Edge」才能写成「分心去了 bilibili.com」
            site: String(site || '').slice(0, 80),
        };
        // 「AI 判为娱乐，等你决定算不算」。有这个标记的记录 counted 一定是
        // false，等 resolveAiFun 回答。不写成 counted 的三态：界面上到处是
        // counted === false 的判断，多一个中间值会把那些地方全弄错
        if (aiPending) ev.aiPending = true;
        data.distractions.push(ev);

        const s = sessionId && data.sessions.find((x) => x.id === sessionId);
        if (s && isCounted) s.distractions += 1;

        save();
        return ev;
    }

    /**
     * 回答「AI 判为娱乐，算不算分心」。
     *
     * @param {string} id
     * @param {boolean} count  true = 计入，false = 不算
     * @returns {object|null} 答过 / 不是待定记录时返回 null
     *
     * 为什么要有：ask 模式下记录先生成（counted=false），人再决定。
     * 决定之前它已经写进日志了——不给这条回头路，用户只有「提前关掉 AI」
     * 和「忍着被扣分」两个选择。
     */
    function resolveAiFun(id, count) {
        const ev = data.distractions.find((x) => x.id === id);
        if (!ev || !ev.aiPending) return null;

        delete ev.aiPending;
        const want = Boolean(count);
        if (want !== ev.counted) {
            ev.counted = want;
            const s = ev.sessionId && data.sessions.find((x) => x.id === ev.sessionId);
            if (s) {
                s.distractions += want ? 1 : -1;
                // 老存档、导入的会话没有准确的起点，减不到负数
                if (s.distractions < 0) s.distractions = 0;
            }
        }
        save();
        return ev;
    }

    /**
     * 更新一条已有记录的时长。
     * 为什么要这个：分心是「持续」的，人可能一去半小时不回来。
     * 只在开始时记一条 15 秒，报告里就成了「分心 15 秒」——真实是 30 分钟。
     * 所以采样每轮把当前这条的 seconds 刷新成已持续时长。
     */
    function touchDistraction(id, seconds) {
        const ev = data.distractions.find((x) => x.id === id);
        if (!ev) return null;
        const v = Math.max(0, Math.round(seconds || 0));
        if (v === ev.seconds) return ev;
        ev.seconds = v;
        save();
        return ev;
    }

    /**
     * 把一条分心记录升到「重度」。
     * 为什么单独一个函数：升级要能触发一次界面回调（说话 + 强通知），
     * 而 touchDistraction 每 5 秒都可能调一次，不能让它每次都喊。
     */
    function escalateDistraction(id, seconds) {
        const ev = data.distractions.find((x) => x.id === id);
        if (!ev) return null;
        let changed = false;
        if (ev.level !== 'heavy') { ev.level = 'heavy'; changed = true; }
        const v = Math.max(0, Math.round(seconds || 0));
        if (v !== ev.seconds) { ev.seconds = v; changed = true; }
        if (changed) save();
        return ev;
    }

    /**
     * 给一条分心记录补原因。
     *
     * 为什么要有：中断（整场停下）一直能让用户选原因，单次走神没有——
     * 于是「中断归因」有一堆理由，「分心去向」只有地点没有理由，
     * 用户只知道「我去了 B 站 12 次」，不知道「这 12 次是累了还是被勾走的」。
     *
     * 不强制、可改、可不填：逼着填表，下一次他就不记了。
     *
     * 白名单之外也收——用户 2026-12-04 提的「补原因应当允许自行输入」。
     * 五个选项覆盖不了「室友一直在说话」「手机弹窗」这类具体原因，
     * 而写不进去的理由等于没记。只做长度截断，不做白名单校验。
     */
    const DISTRACT_WHY = ['想歇一下', '被勾走了', '查资料查偏了', '被人叫走', '说不清'];
    // 一个标签最多 12 字。汇总那行是「想歇一下 3 · 被勾走了 2」，
    // 再长就把整行撑破；用户真需要写长句，那是日记不是标签
    const WHY_MAX = 12;

    function setDistractionWhy(id, why) {
        const ev = data.distractions.find((x) => x.id === id);
        if (!ev) return null;
        // 传空串 = 清掉标签（界面上那个「清掉这个标签」走的就是这条路）
        const v = String(why == null ? '' : why).trim().slice(0, WHY_MAX);
        if (v === (ev.why || '')) return ev;

        // 事件发生的那天之后再补，day 不变。归因看的是「这件事属于哪天」，
        // 不是「哪天标的」
        ev.why = v;
        if (v) ev.whyAt = new Date().toISOString();
        else delete ev.whyAt;
        save();
        return ev;
    }

    /**
     * 按原因汇总。只统计 counted 的（真的走神），中性记录没有归因的意义。
     * 返回 tagged/total 两组数：分母是「有几次走神」，分子是「标了几次」，
     * 界面要能说出「还有几条没标」，不然汇总看着像全部
     *
     * days 传 0 表示全部；day 传日期串表示只看那一天（两个可以叠加，
     * 「今天」用 day 而不是 days=1——滚动 24 小时会把昨天晚上的算进来）
     */
    function distractionReasons(days = 0, day = '') {
        const from = days > 0 ? Date.now() - days * 86400000 : 0;
        const cnt = new Map();
        let total = 0;
        let tagged = 0;
        data.distractions.forEach((d) => {
            if (d.counted === false) return;
            if (day && d.day !== day) return;
            if (from && !(Date.parse(d.at) >= from)) return;
            total += 1;
            if (!d.why) return;
            tagged += 1;
            cnt.set(d.why, (cnt.get(d.why) || 0) + 1);
        });
        return {
            items: [...cnt.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([why, count]) => ({ why, count })),
            tagged,
            total,
        };
    }

    // -----------------------------------------------------------------------
    // 分心去向统计：按分类汇总今天/最近 N 天，给"你的分心 62% 去了短视频"用
    // -----------------------------------------------------------------------
    function distractionBreakdown(days = 7) {
        const from = Date.now() - days * 86400000;
        const out = {};
        let total = 0;
        data.distractions.forEach((d) => {
            // counted === false 的是「学习软件」「离开电脑前」这类中性记录，
            // 不该出现在「分心去向」里。旧数据没这个字段，按分心处理
            if (d.counted === false) return;
            const t = Date.parse(d.at);
            if (!(t >= from)) return;
            const key = d.category || 'unknown';
            out[key] = (out[key] || 0) + 1;
            total += 1;
        });
        return { total, byCategory: out };
    }

    // 最常去的几个地方：有扩展报的域名就用域名，没有就退回进程名。
    //
    // 这里**不能按 detail 聚合**。detail 是给人看的整句（「切到 B站 42 秒」），
    // 里面带着秒数，每次都不一样——按它分组等于每次都算一条新的，
    // 所谓 Top 3 会退化成「最近三条」，而且每条都是 1 次。
    function topPlaces(days = 7, limit = 3) {
        const from = Date.now() - days * 86400000;
        const map = new Map();
        data.distractions.forEach((d) => {
            if (d.counted === false) return;   // 中性记录（学习软件、离开电脑）不进这一栏
            const t = Date.parse(d.at);
            if (!(t >= from)) return;

            const site = String(d.site || '').trim();
            const app = String(d.app || '').trim();
            const key = site || app;
            if (!key) return;

            const cur = map.get(key) || { key, site, app, count: 0, seconds: 0, category: d.category || '' };
            cur.count += 1;
            cur.seconds += d.seconds || 0;
            if (!cur.category && d.category) cur.category = d.category;
            map.set(key, cur);
        });
        // 次数相同的按停留时长排，再相同按名字，保证每次渲染顺序稳定
        return Array.from(map.values())
            .sort((a, b) => b.count - a.count || b.seconds - a.seconds || a.key.localeCompare(b.key))
            .slice(0, limit);
    }

    // -----------------------------------------------------------------------
    // 任务（树形）
    // -----------------------------------------------------------------------
    // estMin 可以是 null：null 就是「没估过」，不是「0 分钟」，也不是「25 分钟」。
    //
    // 原来这里默认 25，界面上那个「25′」看起来像算出来的，其实是写死的。
    // 拿它去开专注更糟：用户点「专注」就按 25 起，等于程序替他估了一个他
    // 从没给过的数。没有依据的数字比没有数字更可疑，所以宁可留空。
    function addTask({ title, parentId = null, estMin = null, subject = 'general' } = {}) {
        const n = Number(estMin);
        const t = {
            id: uid(),
            title: String(title || '').trim() || '未命名任务',
            parentId,
            estMin: Number.isFinite(n) && n > 0 ? Math.round(n) : null,
            subject,
            status: 'todo',            // todo | doing | done
            createdAt: new Date().toISOString(),
            doneAt: null,
        };
        data.tasks.push(t);
        save();
        return t;
    }

    function updateTask(id, patch) {
        const t = data.tasks.find((x) => x.id === id);
        if (!t) return null;
        Object.assign(t, patch);
        if (patch.status === 'done' && !t.doneAt) t.doneAt = new Date().toISOString();
        if (patch.status && patch.status !== 'done') t.doneAt = null;
        save();
        return t;
    }

    function removeTask(id) {
        // 连子任务一起删，避免留下孤儿节点
        const stack = [id];
        const kill = new Set();
        while (stack.length) {
            const cur = stack.pop();
            kill.add(cur);
            data.tasks.filter((t) => t.parentId === cur).forEach((c) => stack.push(c.id));
        }
        data.tasks = data.tasks.filter((t) => !kill.has(t.id));
        // 复习排期跟着任务走。原来只删任务不清复习，队列里会积一堆
        // 「已删除任务」，点「已复习」还会继续往后排——看得见、消不掉的垃圾。
        data.reviews = data.reviews.filter((r) => !kill.has(r.taskId));
        save();
    }

    // -----------------------------------------------------------------------
    // 今日三件事
    //
    // 只保存任务 id，任务本体仍然在 tasks 里。任务被删掉之后，
    // planIds() 会把它过滤掉——比在 removeTask 里再补一段级联清理干净。
    // 跨天不写盘，读取时比对日期返回空数组，第二天自然就是空的。
    // -----------------------------------------------------------------------
    function planIds() {
        const p = data.todayPlan || {};
        if (p.day !== todayKey()) return [];
        return (p.ids || []).filter((id) => data.tasks.some((t) => t.id === id));
    }

    function planTasks() {
        return planIds()
            .map((id) => data.tasks.find((t) => t.id === id))
            .filter(Boolean);
    }

    function addToPlan(taskId) {
        const ids = planIds();
        if (ids.includes(taskId)) return { ok: true, already: true, ids };
        if (ids.length >= 3) return { ok: false, reason: 'full', ids };
        data.todayPlan = { day: todayKey(), ids: ids.concat(taskId) };
        save();
        return { ok: true, ids: data.todayPlan.ids };
    }

    function removeFromPlan(taskId) {
        data.todayPlan = { day: todayKey(), ids: planIds().filter((x) => x !== taskId) };
        save();
        return data.todayPlan.ids;
    }

    function togglePlan(taskId) {
        return planIds().includes(taskId) ? removeFromPlan(taskId) : addToPlan(taskId);
    }

    function taskTree() {
        const byParent = new Map();
        data.tasks.forEach((t) => {
            const k = t.parentId || '__root__';
            if (!byParent.has(k)) byParent.set(k, []);
            byParent.get(k).push(t);
        });
        const build = (pid, depth) => (byParent.get(pid) || [])
            .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
            .map((t) => ({ ...t, depth, children: build(t.id, depth + 1) }));
        return build('__root__', 0);
    }

    // -----------------------------------------------------------------------
    // 统计（全部实时算，不落盘）
    // -----------------------------------------------------------------------
    function sessionsOfDay(day) {
        return data.sessions.filter((s) => s.day === day && !s.aborted);
    }

    function statsOfDay(day) {
        const list = sessionsOfDay(day);
        const minutes = list.reduce((a, s) => a + s.minutes, 0);
        const distractions = list.reduce((a, s) => a + (s.distractions || 0), 0);
        // 原来这里有个 quality（专注度评分），扣分系数是 45 秒/次，那个数字
        // 没有任何研究依据——"被打断后 23 分钟才能恢复"测的是深度工作被打断，
        // 不是切 3 秒标签页。硬套会让一次误触扣光整场。
        //
        // 现在只给不含权重的原始指标：每专注 1 小时发生多少次分心。
        // 这个数字可以被 CSV 逐条核对，也可以两周后自己回归出权重。
        const distractPerHour = minutes > 0
            ? Math.round((distractions / (minutes / 60)) * 10) / 10
            : 0;
        return {
            minutes,
            count: list.length,
            distractions,
            distractPerHour,
        };
    }

    function statsRange(days) {
        const out = [];
        const now = new Date();
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
            const k = dayKey(d);
            out.push({ day: k, label: `${d.getMonth() + 1}/${d.getDate()}`, ...statsOfDay(k) });
        }
        return out;
    }

    // 原来这里还有一个 topDistractions()，按 detail 整句分组。
    // 已删：detail 带秒数，分组必然失效（详见 topPlaces 上方注释）。

    // 峰值时段：按小时聚合真实会话分钟数
    function peakHours() {
        const buckets = new Array(24).fill(0);
        data.sessions.forEach((s) => {
            if (!s.startedAt || s.aborted) return;
            const h = new Date(s.startedAt).getHours();
            buckets[h] += s.minutes || 0;
        });
        return buckets;
    }

    // -----------------------------------------------------------------------
    // 最佳专注时段：不只是"哪个小时坐得久"，还要看"哪个小时坐得住"
    //
    // peakHours() 只累计分钟数，会被"下午磨了两小时"这种数据骗过去。
    // 这里加上中断率：靠缩短时长来换总分钟数的时段，评分会被压下去。
    // 评分 = 累计分钟 × (1 − 中断率 × 0.5)。中断率只扣一半权重，
    // 因为"开始得多"本身也是好事，不该被一刀切否掉。
    // -----------------------------------------------------------------------
    function focusHourStats() {
        const buckets = Array.from({ length: 24 }, () => ({ min: 0, count: 0, aborted: 0 }));
        data.sessions.forEach((s) => {
            if (!s.startedAt) return;
            const h = new Date(s.startedAt).getHours();
            buckets[h].count += 1;
            buckets[h].min += s.minutes || 0;
            if (s.aborted) buckets[h].aborted += 1;
        });
        return buckets;
    }

    function bestFocusHours(limit = 3) {
        const buckets = focusHourStats();
        const rows = [];
        buckets.forEach((v, h) => {
            if (!v.count || !v.min) return;
            const abortRate = v.count ? v.aborted / v.count : 0;
            rows.push({
                hour: h,
                min: v.min,
                count: v.count,
                abortRate,
                score: v.min * (1 - abortRate * 0.5),
            });
        });
        rows.sort((a, b) => b.score - a.score);
        return rows.slice(0, limit);
    }

    // 科目分布
    //
    // 原来只有「通用 / 理科 / 文科」三个桶。用户的原话是：
    // 「只是搞文理科和通用的话，大部分学生也不会同时用多种」——三个桶里
    // 通常只有一个有值，这张图等于在说「你是理科生」，没有信息量。
    //
    // 现在按具体课程聚合：任务上挂了科目就用科目，只有「通用」时才去
    // 任务标题里找课表里的课程名。「做完高数第三章」能归到「高等数学」，
    // 归不上的老实记「未归类」——不猜。
    function subjectBreakdown() {
        const map = new Map();
        // 规则表摊一次，别对每条会话重算
        const rules = courseRules();
        data.sessions.forEach((s) => {
            const t = s.taskId && data.tasks.find((x) => x.id === s.taskId);
            const subj = String((t && t.subject) || 'general');
            // 已经标了理科/文科/某门课的，尊重它；只有「通用」才去标题里找。
            // 反过来（先按标题猜、猜不到再看 subject）会把用户明确标过的
            // 「理科」拆成好几门课，那是在覆盖他的选择
            const key = subj !== 'general'
                ? subj
                : (matchCourse(t && t.title, rules) || 'general');
            map.set(key, (map.get(key) || 0) + (s.minutes || 0));
        });
        return [...map.entries()]
            .filter(([, v]) => v > 0)
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value);
    }

    // 碎片时间：单次不足 10 分钟的会话合计（第 131 项）
    function fragmentStats() {
        const short = data.sessions.filter((s) => s.minutes > 0 && s.minutes < 10 && !s.aborted);
        return {
            count: short.length,
            minutes: short.reduce((a, s) => a + s.minutes, 0),
        };
    }

    // -----------------------------------------------------------------------
    // 周报
    //
    // 关键在"同期对比"：本周只过了三天，拿它跟上周整周比，永远显示退步，
    // 这种数字除了打击人没有任何信息量。所以上周只取到"上周的此刻"。
    // -----------------------------------------------------------------------
    function weekReport() {
        const now = new Date();
        const dow = (now.getDay() + 6) % 7;          // 0 = 周一
        const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow, 0, 0, 0, 0);
        const startCur = monday.getTime();
        const sinceMonday = Date.now() - startCur;
        const startPrev = startCur - 7 * 86400000;

        const collect = (from, to) => {
            const list = data.sessions.filter((s) => {
                const t = new Date(s.startedAt || 0).getTime();
                return t >= from && t < to;
            });
            const done = list.filter((s) => !s.aborted);
            const minutes = list.reduce((a, s) => a + (s.minutes || 0), 0);
            const aborted = list.length - done.length;
            // 分小时累计，用来看"这周哪个时段最坐得住"
            const byHour = new Map();
            done.forEach((s) => {
                const h = new Date(s.startedAt).getHours();
                byHour.set(h, (byHour.get(h) || 0) + (s.minutes || 0));
            });
            let best = null;
            byHour.forEach((min, h) => {
                if (!best || min > best.min) best = { hour: h, min };
            });
            return {
                minutes,
                // 有记录的天数。"这周 4 天" 比 "这周 7 场" 更接近人的说法：
                // 一天坐三场和三天各坐一场，感受完全不同
                days: new Set(list.map((s) => s.day)).size,
                count: list.length,
                doneCount: done.length,
                aborted,
                abortRate: list.length ? aborted / list.length : 0,
                avgMin: done.length ? Math.round(done.reduce((a, s) => a + (s.minutes || 0), 0) / done.length) : 0,
                longest: list.reduce((m, s) => Math.max(m, s.minutes || 0), 0),
                bestHour: best,
            };
        };

        const cur = collect(startCur, Date.now());
        const prev = collect(startPrev, startPrev + sinceMonday);

        // 对比口径：上周没有数据时不写百分比，避免"增长 300%"这种噪音
        let deltaPct = null;
        if (prev.minutes > 0) {
            deltaPct = Math.round(((cur.minutes - prev.minutes) / prev.minutes) * 100);
        }
        return {
            cur,
            prev,
            deltaPct,
            isNew: prev.minutes === 0 && cur.minutes === 0,
            // 本周已过天数（含今天），用来判断样本够不够
            daysPassed: dow + 1,
        };
    }

    // -----------------------------------------------------------------------
    // 成长页「今日一句」下面那块本周数据
    //
    // 为什么拿数据接在语录下面，而不是再找更多句子：
    // 同一张卡左边是等级、连续、成就，全在回答「我练得怎么样」；
    // 语录在回答「你该立志」。两句并排放在一起，卡片自己跟自己不搭。
    // 语录留作题记（117 条，四个月不重），数据块接下面，这张卡才自洽。
    //
    // 返回结构化字段而不是拼好的句子：界面要把两个数字做成大字，
    // 拼成字符串再拆开就等于把排版逻辑埋进数据层
    // -----------------------------------------------------------------------
    function weekLine() {
        const w = weekReport();
        const c = w.cur;

        // 空态写「—」不写 0：一周零分钟不是"成绩是零"，是"还没开始"，
        // 摆两个 0 在那儿只会让人不想再打开
        if (c.minutes === 0) {
            return { days: '—', dur: '—', sub: (window.I18N ? I18N.t('坐下来 25 分钟，这里就有话说') : '坐下来 25 分钟，这里就有话说'), tone: 'idle' };
        }

        const h = Math.floor(c.minutes / 60);
        const m = c.minutes % 60;
        // 时长要跟着界面语言走：这里是拼出来的，字典整段匹配管不到
        const tr = (k, v) => (window.I18N ? I18N.t(k, v) : k);
        const dur = h
            ? tr('{h} 小时', { h }) + (m ? ' ' + tr('{n} 分', { n: m }) : '')
            : tr('{n} 分钟', { n: m });
        const days = c.days || 0;

        let sub;
        if (w.deltaPct === null) {
            // 上周同期一条记录都没有，百分比会变成「增长 300%」这种噪音
            sub = c.bestHour
                ? `你 ${c.bestHour.hour}–${c.bestHour.hour + 1} 点最坐得住`
                : `最长一场 ${c.longest} 分钟`;
        } else if (w.deltaPct === 0) {
            sub = (window.I18N ? I18N.t('和上周同期持平') : '和上周同期持平');
        } else if (w.deltaPct > 0) {
            sub = window.I18N ? I18N.t('比上周同期多 {n}%', { n: w.deltaPct }) : `比上周同期多 ${w.deltaPct}%`;
        } else {
            sub = window.I18N ? I18N.t('比上周同期少 {n}%', { n: Math.abs(w.deltaPct) }) : `比上周同期少 ${Math.abs(w.deltaPct)}%`;
        }

        // 一天没缺的时候说这句。它比再报一遍百分比有分量，
        // 所以放在最后覆盖前面算出来的 sub
        if (days >= w.daysPassed && w.daysPassed >= 3) {
            sub = (window.I18N ? I18N.t('一天都没落下') : '一天都没落下');
        }

        return { days, dur, sub, tone: 'ok' };
    }

    // -----------------------------------------------------------------------
    // 课表
    //
    // 节次表默认按国内大学最常见的作息，用户可以在设置里整表替换
    //（很多学校上午 8:00 上课、下午 14:00，但也有 8:30 / 13:30 的）。
    // 周次只做三件事：区间、单周、双周——这三样覆盖了绝大多数教务系统导出。
    // -----------------------------------------------------------------------
    // 节次作息。2026-11-22 换成武大真实作息（13 节）。
    //
    // 原来那张是 11 节、8:55 起第二节的通用表，拿武大的课一比就全错位：
    // 武大 8:50 上第二节，应用以为还在第一节（8:45 已经下课）；
    // 10:40 是第四节，应用以为第三节还没结束。于是「现在正在上哪门课」
    // 这个功能在真实课表上是错的——不是显示不准，是整块判断失效。
    //
    // 每节 45 分钟，课间 5 分钟；第 2→3 节、第 10→11 节各留 15 分钟大课间，
    // 第 8→9 节留 10 分钟。晚上 11-13 节是武大特有的四节连排。
    const DEFAULT_SLOTS = [
        { no: 1, start: '08:00', end: '08:45' },
        { no: 2, start: '08:50', end: '09:35' },
        { no: 3, start: '09:50', end: '10:35' },
        { no: 4, start: '10:40', end: '11:25' },
        { no: 5, start: '11:30', end: '12:15' },
        { no: 6, start: '14:05', end: '14:50' },
        { no: 7, start: '14:55', end: '15:40' },
        { no: 8, start: '15:45', end: '16:30' },
        { no: 9, start: '16:40', end: '17:25' },
        { no: 10, start: '17:30', end: '18:15' },
        { no: 11, start: '18:30', end: '19:15' },
        { no: 12, start: '19:20', end: '20:05' },
        { no: 13, start: '20:10', end: '20:55' },
    ];

    const toMin = (hm) => {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || '').trim());
        return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };

    function ttSlots() {
        const t = data.timetable || {};
        return (t.slots && t.slots.length) ? t.slots : DEFAULT_SLOTS;
    }

    function ttCourses() {
        return (data.timetable && data.timetable.courses) || [];
    }

    // -----------------------------------------------------------------------
    // 从任务标题里认课程
    //
    // 只为了让「科目分布」这张图有粒度，不参与任何判定，所以宁可少认：
    // 认错了会在图上多出一块错的时间，比认不出来更糟。
    // -----------------------------------------------------------------------

    // 常见课的简称。任务标题里写的是「高数作业」，课表里写的是「高等数学」，
    // 不搭这座桥就永远对不上。只收最常见的十几门，长尾靠下面的学科词兜
    const COURSE_SHORT = {
        '高等数学': ['高数'],
        '线性代数': ['线代'],
        '概率论与数理统计': ['概统', '概率'],
        '大学物理': ['大物'],
        '大学英语': ['大英'],
        '马克思主义基本原理': ['马原'],
        '毛泽东思想和中国特色社会主义理论体系概论': ['毛概'],
        '思想道德与法治': ['思修'],
        '中国近现代史纲要': ['近代史'],
    };

    // 学科词。课名里含哪个，那个词就能当别名用。
    // 不用「取末两字」是因为「信号与系统」会变成「系统」，
    // 然后「操作系统」的作业全被算到它头上
    const SUBJECT_WORDS = [
        '数学', '物理', '化学', '英语', '力学', '电路', '结构', '统计',
        '程序', '信号', '经济', '管理', '哲学', '历史', '法律', '写作',
        '设计', '实验', '体育', '政治', '地理', '生物', '会计', '营销',
        '网络', '数据库', '软件', '硬件', '机械', '材料', '建筑', '医学',
        '心理', '教育', '金融', '贸易', '审计', '传播', '土木', '电气',
        '自动化', '通信',
    ];

    const COURSE_PREFIX = ['高等', '大学', '基础', '现代', '新编', '实用', '综合'];

    /**
     * 一门课可能被写成哪几种样子。
     *
     * 全称、去掉「高等/大学/基础」这类前缀、内置简称、课名里的学科词。
     * @returns {string[]}
     */
    function courseAliases(name) {
        const n = String(name || '').trim();
        if (!n) return [];
        const out = new Set([n]);

        COURSE_PREFIX.forEach((p) => {
            if (n.length > p.length + 2 && n.indexOf(p) === 0) out.add(n.slice(p.length));
        });
        (COURSE_SHORT[n] || []).forEach((a) => out.add(a));
        SUBJECT_WORDS.forEach((w) => { if (n.indexOf(w) >= 0) out.add(w); });

        return [...out].filter((a) => a.length >= 2);
    }

    /**
     * 把课表摊成一张「别名 → 课名」的规则表，长的排前面。
     *
     * 摊一次比每个任务重算一次便宜得多：科目分布要对几百条会话跑匹配，
     * 每次都重新生成别名，卡的是切页那一下的手感。
     */
    function courseRules() {
        const rules = [];
        ttCourses().forEach((c) => {
            const name = String((c && c.name) || '');
            if (!name) return;
            courseAliases(name).forEach((a) => rules.push({ course: name, alias: a.toLowerCase() }));
        });
        // 长别名优先：先认「高等数学」，再认「数学」
        rules.sort((a, b) => b.alias.length - a.alias.length);
        return rules;
    }

    /**
     * 标题里提到的是哪门课。没提到返回 ''。
     *
     * @param {string} title
     * @param {Array} [rules] 预先摊好的规则表（批量匹配时传进来省重复计算）
     */
    function matchCourse(title, rules) {
        const t = String(title || '').toLowerCase();
        if (!t) return '';
        const list = rules || courseRules();
        for (let i = 0; i < list.length; i++) {
            if (t.indexOf(list[i].alias) >= 0) return list[i].course;
        }
        return '';
    }

    function inferCourse(title) {
        return matchCourse(title);
    }

    /** 第几教学周。没设学期开始日期就返回 null，表示不做周次过滤 */
    function currentWeekNo() {
        const start = data.timetable && data.timetable.termStart;
        if (!start) return null;
        const t0 = new Date(String(start) + 'T00:00:00').getTime();
        if (!Number.isFinite(t0)) return null;
        const diff = Date.now() - t0;
        if (diff < 0) return 0;
        return Math.floor(diff / (7 * 86400000)) + 1;
    }

    /**
     * 周次匹配。支持：
     *   "1-16"        连续
     *   "1-8,10-16"   中间断一周（国庆、考试周）
     *   "1-16单"      单周       "1-16双"  双周
     *   "1-8,10-16单" 前段每周、后段只上单周   ← 2026-11-22 新增，原来做不到
     *   "3,5,7"       只在某几周
     *   "每周" / "全周" / 留空
     *
     * 2026-11-22 重写。原来「单」「双」是整串的全局标记：
     * 写 `1-8,10-16单`，1-8 那一段也被当成单周算，第 2、4、6、8 周的课直接消失。
     * 教务系统里「前八周每周、后面改单周」这种排法很常见，
     * 一门心思用全局标记去套，等于把那门课后半学期的课全藏了。
     * 现在按逗号切段，每段自己带单双标记，命中哪段算哪段。
     */
    function weekInRange(spec, wk) {
        const s = String(spec == null ? '' : spec).trim();
        if (!s || s === '每周' || s === '全周' || s === 'all') return true;
        if (wk == null) return true;

        const W = Number(wk);
        if (!Number.isFinite(W)) return true;

        // 逗号 / 顿号 / 分号 / 空格都当分隔符。教务导出常见 "1-8, 10-16周"
        const segs = s.split(/[,，、;；\s]+/).filter(Boolean);
        if (!segs.length) return true;

        for (let i = 0; i < segs.length; i++) {
            const seg = segs[i];
            const odd = /单/.test(seg);
            const even = /双/.test(seg);

            const m = /(\d+)\s*[-~—－至到]\s*(\d+)/.exec(seg);
            let hit;
            if (m) {
                const a = Number(m[1]);
                const b = Number(m[2]);
                hit = W >= Math.min(a, b) && W <= Math.max(a, b);
            } else {
                const one = /(\d+)/.exec(seg);
                if (!one) continue;
                hit = Number(one[1]) === W;
            }
            if (!hit) continue;
            if (odd && W % 2 === 0) continue;
            if (even && W % 2 === 1) continue;
            return true;
        }
        return false;
    }

    /** 某一刻正在上的课。传 null 表示现在。 */
    function courseAt(when) {
        const d = when || new Date();
        const wd = ((d.getDay() + 6) % 7) + 1;      // 1=周一 … 7=周日
        const hm = d.getHours() * 60 + d.getMinutes();
        const wk = currentWeekNo();
        const slots = ttSlots();

        return ttCourses().find((c) => {
            if (Number(c.weekday) !== wd) return false;
            if (!weekInRange(c.weeks, wk)) return false;
            const from = slots.find((s) => Number(s.no) === Number(c.from));
            const to = slots.find((s) => Number(s.no) === Number(c.to)) || from;
            if (!from || !to) return false;
            const a = toMin(from.start);
            const b = toMin(to.end);
            if (a == null || b == null) return false;
            return hm >= a && hm < b;
        }) || null;
    }

    /** 今天还有哪些课（按开始时间排序），用来在侧边显示"今天有 4 节课" */
    function todayCourses(when) {
        const d = when || new Date();
        const wd = ((d.getDay() + 6) % 7) + 1;
        const wk = currentWeekNo();
        const slots = ttSlots();
        return ttCourses()
            .filter((c) => Number(c.weekday) === wd && weekInRange(c.weeks, wk))
            .map((c) => {
                const from = slots.find((s) => Number(s.no) === Number(c.from));
                return { ...c, start: from ? from.start : '' };
            })
            .sort((a, b) => (toMin(a.start) || 0) - (toMin(b.start) || 0));
    }

    function addCourse(input) {
        const c = {
            id: uid(),
            name: String(input.name || '').slice(0, 40) || '未命名课程',
            weekday: Math.min(7, Math.max(1, Number(input.weekday) || 1)),
            from: Math.min(20, Math.max(1, Number(input.from) || 1)),
            to: Math.min(20, Math.max(1, Number(input.to) || Number(input.from) || 1)),
            place: String(input.place || '').slice(0, 40),
            teacher: String(input.teacher || '').slice(0, 20),
            weeks: String(input.weeks || '').slice(0, 40),
        };
        if (c.to < c.from) c.to = c.from;
        if (!data.timetable) data.timetable = { slots: [], courses: [] };
        data.timetable.courses.push(c);
        save();
        return c;
    }

    function removeCourse(id) {
        if (!data.timetable) return;
        data.timetable.courses = data.timetable.courses.filter((c) => c.id !== id);
        save();
    }

    /**
     * 改一门课的字段。只给要改的键，没给的保持原样。
     *
     * 存在的理由：跨度是抓取脚本从教务页面上读的，读错时（三节的课写成两节）
     * 用户只能整张课表重新导一遍，而重导多半还是错的。给一个当场改节次的入口，
     * 比修脚本更快，也不会因为改版再犯一次。
     */
    function updateCourse(id, patch) {
        if (!data.timetable) return null;
        const c = data.timetable.courses.find((x) => x.id === id);
        if (!c) return null;
        const p = patch || {};
        if (p.name != null) c.name = String(p.name).slice(0, 40) || c.name;
        if (p.weekday != null) c.weekday = Math.min(7, Math.max(1, Number(p.weekday) || c.weekday));
        if (p.from != null) c.from = Math.min(20, Math.max(1, Number(p.from) || c.from));
        if (p.to != null) c.to = Math.min(20, Math.max(1, Number(p.to) || c.to));
        if (p.place != null) c.place = String(p.place).slice(0, 40);
        if (p.teacher != null) c.teacher = String(p.teacher).slice(0, 20);
        if (p.weeks != null) c.weeks = String(p.weeks).slice(0, 40);
        if (c.to < c.from) c.to = c.from;
        save();
        return c;
    }

    /** 导入整张课表：覆盖而不是追加，否则同一份文件导两次就全重了 */
    function replaceCourses(list) {
        if (!data.timetable) data.timetable = { slots: [], courses: [] };
        data.timetable.courses = (list || []).map((input) => ({
            id: uid(),
            name: String(input.name || '未命名课程').slice(0, 40),
            weekday: Math.min(7, Math.max(1, Number(input.weekday) || 1)),
            from: Math.min(20, Math.max(1, Number(input.from) || 1)),
            to: Math.min(20, Math.max(1, Number(input.to) || Number(input.from) || 1)),
            place: String(input.place || '').slice(0, 40),
            teacher: String(input.teacher || '').slice(0, 20),
            weeks: String(input.weeks || '').slice(0, 40),
        }));
        data.timetable.courses.forEach((c) => { if (c.to < c.from) c.to = c.from; });
        save();
        return data.timetable.courses.length;
    }

    function setTermStart(dateStr) {
        if (!data.timetable) data.timetable = { slots: [], courses: [] };
        data.timetable.termStart = String(dateStr || '');
        save();
    }

    // -----------------------------------------------------------------------
    // 日程与截止（2026-12-01）
    //
    // 课表回答「每周几第几节有课」，这里回答「哪一天之前要做完什么」。
    // 故意不并成一张表：课是周期性重复的（第 1-16 周，每周二），日程是单点的
    // （这周五交报告）。混在一起，周视图每个格子都会塞进待办，两边都看不清。
    //
    // 存事实：日期、时间、提前多久提醒。剩下的（还剩几天、逾期多久、
    // 该不该现在提醒）全部读取时算——和 sessions 一样，不存推断值，
    // 将来改提醒策略不用迁移历史数据。
    // -----------------------------------------------------------------------
    // 提醒由「提前几天」和「那天几点」两件事决定。
    //
    // 2026-12-01 之前只有「提前 N 分钟」一个下拉，整天事件还被写死 8:00——
    // 用户要的「提前一周的晚上八点提醒我交材料」表达不出来。分钟偏移也
    // 天然错：提前一天是 1440，跨月跨年还得自己数。
    // 2026-12-02：天数不再只给 1/2/3/7/14 几档，用户要自己填。
    // 下拉只留三种语义：不提醒、当天、自定天数（选第三种才让人填数字）。
    // remindDays 存的一直是数字，所以模型没变，变的只是入口。
    const REMIND_DAY_CHOICES = [
        { v: -1, label: '不提醒' },
        { v: 0, label: '当天' },
        { v: -2, label: '自定天数' },
    ];

    /** 选「自定天数」时下拉的值。和 remindDays 的存储值分开，免得 -2 写进数据 */
    const REMIND_CUSTOM = -2;
    const REMIND_DAY_MIN = 1;
    const REMIND_DAY_MAX = 365;
    const DEFAULT_REMIND_DAYS = 3;

    const DEFAULT_REMIND_CLOCK = '08:00';

    function events() {
        if (!Array.isArray(data.events)) data.events = [];
        migrateEventRemind();
        return data.events;
    }

    function pad2(n) { return String(n).padStart(2, '0'); }

    /**
     * 旧记录（只有 remind 分钟偏移）转成新的 remindDays + remindClock。
     *
     * 幂等：已经有 remindClock 的直接跳过。放在 events() 里做，是因为
     * 所有读路径都从这里过——不需要在启动流程里另外记得调一次。
     */
    function migrateEventRemind() {
        let touched = 0;
        data.events.forEach((ev) => {
            if (!ev || (ev.remindDays != null && ev.remindClock)) return;
            const old = Number(ev.remind);
            let days = 0;
            let clock = DEFAULT_REMIND_CLOCK;

            if (Number.isFinite(old) && old < 0) {
                days = -1;
            } else if (Number.isFinite(old) && old > 0 && ev.time) {
                // 「提前 30 分钟」这类：先算出绝对时刻，再反解成「几天 + 几点」，
                // 这样迁移后的显示仍是原来那个时间点，不会因为换算法往前跳一天
                const due = eventDue(ev);
                if (due) {
                    const at = new Date(due.getTime() - old * 60000);
                    clock = pad2(at.getHours()) + ':' + pad2(at.getMinutes());
                    const sameDay = new Date(`${ev.date}T00:00`).getTime();
                    const atDay = new Date(`${dayKey(at)}T00:00`).getTime();
                    days = Math.max(0, Math.round((sameDay - atDay) / 86400000));
                }
            }
            // 全天事件（没填时间）旧的固定 8:00，正好等于新默认值

            ev.remindDays = days;
            ev.remindClock = clock;
            delete ev.remind;
            touched += 1;
        });
        if (touched) save();
    }

    /** 校验提醒设置。返回 null 表示没问题，否则是一句给人看的话 */
    function checkRemind(ev) {
        const days = Number(ev && ev.remindDays);
        if (!Number.isFinite(days) || days < 0) return null;
        const clock = String((ev && ev.remindClock) || DEFAULT_REMIND_CLOCK);
        // 提醒晚于截止，等于没提醒。同一天的才需要判；提前几天的提醒
        // 本来就在截止之前，怎么设都到得了
        if (days === 0 && ev.time && /^\d{2}:\d{2}$/.test(clock) && clock >= ev.time) {
            const raw = `提醒时刻 ${clock} 不早于截止时间 ${ev.time}，到点提醒会被跳过。`;
            return window.I18N
                ? I18N.t('提醒时刻 {clock} 不早于截止时间 {time}，到点提醒会被跳过。', { clock, time: ev.time })
                : raw;
        }
        return null;
    }

    /** 截止时刻。只填日期不填时间 = 当天 23:59 前，这是"截止"的通行读法 */
    function eventDue(ev) {
        if (!ev || !ev.date) return null;
        const d = new Date(ev.time ? `${ev.date}T${ev.time}` : `${ev.date}T23:59`);
        return Number.isFinite(d.getTime()) ? d : null;
    }

    /**
     * 提醒时刻 = 截止日往前推 N 天的那一天的 remindClock。
     *
     * 为什么不再对全天事件特殊处理：以前没有「几点提醒」这一项，只能
     * 替他定 8:00；现在时间是他自己选的，再强行改回 8:00 就是抢方向盘。
     * 默认值仍在表单上给 8:00，但那是默认，不是规则。
     */
    function eventRemindAt(ev) {
        if (!ev || !ev.date) return null;
        const days = Number(ev.remindDays);
        if (days < 0) return null;                         // -1 = 不提醒
        const clock = /^\d{2}:\d{2}$/.test(String(ev.remindClock || ''))
            ? ev.remindClock
            : DEFAULT_REMIND_CLOCK;
        const d = new Date(`${ev.date}T${clock}`);
        if (!Number.isFinite(d.getTime())) return null;
        // 减天数用 setDate，不用 -N*86400000：夏令时那天没有 24 小时
        d.setDate(d.getDate() - (Number.isFinite(days) ? days : 0));
        return d;
    }

    /**
     * 提醒天数归一化。
     *
     * 界面下拉用 -2 表示「自定天数」，那个值只是入口状态、不该落盘。
     * 负数一律当「不提醒」，正数夹到 365 天以内——填 9999 天等于永远不提醒，
     * 但页面上还写着"已开启提醒"，比不提醒更误导。
     */
    function normRemindDays(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return 0;
        const d = Math.round(n);
        if (d < 0) return -1;
        return Math.min(REMIND_DAY_MAX, d);
    }

    function addEvent(input) {
        const t = String((input && input.title) || '').trim();
        const date = String((input && input.date) || '').slice(0, 10);
        // 日期格式不合法就不写。宁可返回 null 让界面提示，
        // 也不要存一条 due 永远算不出来的记录——那种记录既排不进列表，也提醒不了
        if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

        const time = String((input && input.time) || '');
        const daysIn = Number(input && input.remindDays);
        const clockIn = String((input && input.remindClock) || '');
        const ev = {
            id: uid(),
            title: t.slice(0, 60),
            date,
            time: /^\d{2}:\d{2}$/.test(time) ? time : '',
            remindDays: Number.isFinite(daysIn) ? normRemindDays(daysIn) : 0,
            remindClock: /^\d{2}:\d{2}$/.test(clockIn) ? clockIn : DEFAULT_REMIND_CLOCK,
            note: String((input && input.note) || '').slice(0, 120),
            done: false,
            createdAt: new Date().toISOString(),
            firedAt: null,          // 提醒过的时间戳。去重靠它，不靠内存标记
        };
        events().push(ev);
        save();
        return ev;
    }

    function updateEvent(id, patch) {
        const ev = events().find((x) => x.id === id);
        if (!ev) return null;
        const p = patch || {};
        if (p.title != null) {
            const t = String(p.title).trim().slice(0, 60);
            if (t) ev.title = t;
        }
        if (p.date != null && /^\d{4}-\d{2}-\d{2}$/.test(String(p.date).slice(0, 10))) {
            ev.date = String(p.date).slice(0, 10);
        }
        if (p.time != null) {
            const s = String(p.time);
            ev.time = /^\d{2}:\d{2}$/.test(s) ? s : '';
        }
        if (p.remindDays != null && Number.isFinite(Number(p.remindDays))) {
            ev.remindDays = normRemindDays(p.remindDays);
        }
        if (p.remindClock != null) {
            const c = String(p.remindClock);
            ev.remindClock = /^\d{2}:\d{2}$/.test(c) ? c : DEFAULT_REMIND_CLOCK;
        }
        if (p.note != null) ev.note = String(p.note).slice(0, 120);
        if (p.done != null) {
            ev.done = !!p.done;
            if (ev.done) ev.doneAt = new Date().toISOString();
        }
        // 改了时间、提前天数或提醒时刻，之前那条"提醒过了"的记录就失效了——
        // 不重置的话，改完时间不会再提醒一次，看起来像提醒坏了
        if (p.date != null || p.time != null || p.remindDays != null || p.remindClock != null) {
            ev.firedAt = null;
        }
        save();
        return ev;
    }

    function removeEvent(id) {
        data.events = events().filter((x) => x.id !== id);
        save();
    }

    /** 今天到期、还没勾掉的件数。今日诊断和卡片标题都用它，算法只有一份 */
    function eventsToday() {
        const today = todayKey();
        return events().filter((e) => !e.done && e.date === today);
    }

    function eventsOverdue() {
        const now = Date.now();
        return events()
            .filter((e) => {
                if (e.done) return false;
                const due = eventDue(e);
                return due && due.getTime() < now;
            })
            // 按截止时刻正序：逾期里最该先说出口的是"最早就该做完的那件"
            .sort((a, b) => eventDue(a).getTime() - eventDue(b).getTime());
    }

    // -----------------------------------------------------------------------
    // 打卡与等级（第 142、144 项）
    // -----------------------------------------------------------------------
    function bumpStreak() {
        const today = todayKey();
        if (data.streak.lastDay === today) return;

        const y = new Date();
        y.setDate(y.getDate() - 1);
        const yesterday = dayKey(y);

        // 断签：昨天没打卡，连续天数归零（第 142 项的核心）
        data.streak.days = data.streak.lastDay === yesterday ? data.streak.days + 1 : 1;
        data.streak.lastDay = today;

        // 每连续 7 天补发一张补签卡。不给补充渠道的话，初始那张用完就永远没有了，
        // 界面上的「补签」会变成一块死掉的石头
        if (data.streak.days > 0 && data.streak.days % 7 === 0) {
            data.streak.cards = (data.streak.cards || 0) + 1;
        }
        checkBadges();
    }

    /** 两个日期键之间相差几天（b − a），只按日历算，不管时分秒 */
    function dayDiff(a, b) {
        const pa = new Date(String(a) + 'T00:00:00');
        const pb = new Date(String(b) + 'T00:00:00');
        const n = Math.round((pb - pa) / 86400000);
        return Number.isFinite(n) ? n : 0;
    }

    /**
     * 补签卡当前能不能用，以及为什么不能。
     *
     * 一张卡只补一天——这句是全部规则的地基。原来没写死这条，导致
     * 断签三天的人点一下，连续天数从 5 直接跳 6：中间那两天根本没记录，
     * 数字是凭空接上去的。补签能把「漏了一天」修好，修不了「空了一周」。
     *
     * 所以只有一种情况可补：lastDay 正好是前天，空窗恰好一天。
     */
    function streakCardState() {
        const cards = data.streak.cards || 0;
        const last = data.streak.lastDay || null;
        const today = todayKey();

        const y = new Date(); y.setDate(y.getDate() - 1);
        const d2 = new Date(); d2.setDate(d2.getDate() - 2);
        const yesterday = dayKey(y);
        const before = dayKey(d2);

        if (cards <= 0) return { cards, canUse: false, why: 'no-card', missed: 0, lastDay: last };
        if (!last) return { cards, canUse: false, why: 'no-record', missed: 0, lastDay: last };
        if (last === today) return { cards, canUse: false, why: 'today-done', missed: 0, lastDay: last };
        if (last === yesterday) return { cards, canUse: false, why: 'no-gap', missed: 0, lastDay: last };
        if (last === before) return { cards, canUse: true, why: '', missed: 1, lastDay: last };

        // 空窗 ≥ 2 天：一张卡补不回来，得先重新开始
        return {
            cards, canUse: false, why: 'gap-too-long',
            missed: Math.max(2, dayDiff(last, today) - 1), lastDay: last,
        };
    }

    /**
     * 用一张补签卡把断掉的连续接回来。
     *
     *   - 今天已经打过卡 → 不用补，返回 today-done
     *   - 昨天本来就打过 → 没断，返回 no-gap，不浪费卡
     *   - 只空了一天（前天打过） → 扣一张、把昨天标成已打卡、再按今天打一次卡，
     *     连续天数当场 +1，用户能立刻看见效果
     *   - 空了两天以上 → 返回 gap-too-long，一张卡补不上，不扣卡
     */
    function useStreakCard() {
        const st = streakCardState();
        if (!st.canUse) {
            return { ok: false, reason: st.why, missed: st.missed, cards: st.cards };
        }

        data.streak.cards -= 1;
        const d = new Date();
        d.setDate(d.getDate() - 1);
        data.streak.lastDay = dayKey(d);
        bumpStreak();       // 昨天补上了，今天这一格也顺手点亮
        save();
        return { ok: true, cards: data.streak.cards, days: data.streak.days };
    }

    // 成就目录。名字、条件、进度全在这一处，UI 只负责画。
    //
    // 原来名字表在 main.js 里又抄了一份，两边不同步就只能靠人肉记着——
    // 加一个徽章要改两个地方，漏一个就是不显示。
    //
    // have / want 是给界面算进度的：未解锁时显示「7 / 10」，比一个 ??? 有用。
    // unit 只在单位不是「次」时写，省得每一行都拖一个「次」。
    function badgeCatalog() {
        const done = data.sessions.filter((s) => !s.aborted && s.minutes > 0);
        const total = data.sessions.reduce((a, s) => a + (s.aborted ? 0 : s.minutes), 0);
        const days = data.streak.days || 0;
        const hourOf = (s) => (s.startedAt ? new Date(s.startedAt).getHours() : -1);
        const longest = done.reduce((a, s) => Math.max(a, s.minutes || 0), 0);
        const clean = done.filter((s) => s.minutes >= 45 && !(s.distractions > 0)).length;

        // ---- 2026-11-30 新增四枚徽章的取数 ----
        // 一天里最多完成了几场。用它而不是「总场次」：总量奖励的是时间投入，
        // 单日峰值奖励的是「今天真的坐下来过」——后者更接近这个应用想让人做到的事
        const perDay = {};
        done.forEach((s) => { if (s.day) perDay[s.day] = (perDay[s.day] || 0) + 1; });
        const dayBest = Object.keys(perDay).reduce((a, k) => Math.max(a, perDay[k]), 0);

        // 勾掉的任务数。只看 done 状态，不看有没有开过专注——
        // 任务是「事」，专注是「方法」，用别的方法做完的也算做完
        const tasksDone = (data.tasks || []).filter((t) => t.status === 'done').length;

        // 归座：先有过一次主动中断，之后又完成过一场。
        // 只认主动中断（aborted 且不是崩溃回收）：进程被杀不算「放弃了」，
        // 把它算进来，这枚徽章就成了「电脑崩过」奖。
        //
        // 判「之后」按 sessions 里的先后位置，不按时间戳：结束和下一场开始
        // 可能落在同一毫秒里（结束→立刻开始是最常见的一串动作），那时
        // startedAt > endedAt 为假，明明归座了却不算数
        const abortIdx = data.sessions.findIndex(
            (s) => s.aborted && !s.recovered && s.endedAt);
        const comeback = abortIdx >= 0
            ? data.sessions.slice(abortIdx + 1)
                .filter((s) => !s.aborted && s.minutes > 0).length
            : 0;

        return [
            { id: 'first', name: '初入门径', desc: '完成第一次专注', have: done.length, want: 1 },
            { id: 'ten', name: '十次入定', desc: '累计完成 10 次专注', have: done.length, want: 10 },
            { id: 'fifty', name: '五十次入定', desc: '累计完成 50 次专注', have: done.length, want: 50 },
            { id: 'streak3', name: '三日不辍', desc: '连续打卡 3 天', have: days, want: 3, unit: '天' },
            { id: 'streak7', name: '七日精进', desc: '连续打卡 7 天', have: days, want: 7, unit: '天' },
            { id: 'streak21', name: '廿一日成习', desc: '连续打卡 21 天', have: days, want: 21, unit: '天' },
            { id: 'total10h', name: '十时之功', desc: '累计专注满 10 小时', have: total, want: 600, unit: '分钟' },
            { id: 'total100h', name: '百时之基', desc: '累计专注满 100 小时', have: total, want: 6000, unit: '分钟' },
            { id: 'clean45', name: '心无旁骛', desc: '45 分钟以上、中途零分心', have: clean, want: 1 },
            { id: 'deep90', name: '长坐一场', desc: '单场专注满 90 分钟', have: longest, want: 90, unit: '分钟' },
            // id 沿用旧的 early：改 id 等于把老用户已经拿到的「晨钟」牌子抹掉
            // （旧数据里存的是 early，catalog 里找不到就不显示）
            { id: 'early', name: '晨钟', desc: '早上 5–8 点开始过一场', have: done.filter((s) => hourOf(s) >= 5 && hourOf(s) < 8).length, want: 1 },
            { id: 'night', name: '夜读', desc: '晚上 10 点后开始过一场', have: done.filter((s) => hourOf(s) >= 22).length, want: 1 },

            // ---- 2026-11-30 新增。挑的都是「另一种进步」，不是把现有门槛再调高一遍 ----
            { id: 'task10', name: '事了十件', desc: '勾掉 10 件任务', have: tasksDone, want: 10, unit: '件' },
            { id: 'daybest4', name: '一日四番', desc: '一天里完成 4 场专注', have: dayBest, want: 4, unit: '场' },
            { id: 'clean10', name: '十场不扰', desc: '45 分钟以上、零分心累计 10 场', have: clean, want: 10, unit: '场' },
            { id: 'comeback', name: '归座', desc: '中断过一次之后，又坐下来完成了一场', have: comeback, want: 1 },
        ];
    }

    // 本次运行中刚解锁、还没告诉用户的徽章。为什么不用 data.badges 直接比——
    // 启动时会补发一次（老用户新增徽章时），那批不能弹提示：一开机弹八条
    // 「你获得了…」，看起来像个假庆祝动画。只有运行时解锁的才值得说一声
    let pendingBadges = [];

    function checkBadges() {
        // 只数"真正完成"的场次。原来数的是 sessions.length，里面混着被强杀的
        // 僵尸记录（0 分钟、aborted），开过一次就算一次，徽章就成了白送
        const fresh = [];
        badgeCatalog().forEach((b) => {
            if (b.have >= b.want && !data.badges.includes(b.id)) {
                data.badges.push(b.id);
                fresh.push(b);
            }
        });
        if (fresh.length) pendingBadges = pendingBadges.concat(fresh);
        return fresh;
    }

    /** 取走「刚解锁」的徽章。取过就没了，所以界面可以放心在每次刷新时调用 */
    function takeNewBadges() {
        const out = pendingBadges;
        pendingBadges = [];
        return out;
    }

    // 等级：按累计真实分钟数分档
    function level() {
        const total = data.sessions.reduce((a, s) => a + (s.aborted ? 0 : s.minutes), 0);
        const tiers = [
            { name: '初学', min: 0 },
            { name: '入门', min: 300 },
            { name: '精进', min: 1200 },
            { name: '沉潜', min: 3000 },
            { name: '通明', min: 6000 },
        ];
        let cur = tiers[0];
        let next = null;
        tiers.forEach((t, i) => {
            if (total >= t.min) { cur = t; next = tiers[i + 1] || null; }
        });
        return {
            total,
            name: cur.name,
            nextName: next ? next.name : null,
            toNext: next ? next.min - total : 0,
        };
    }

    // -----------------------------------------------------------------------
    // 导出
    // -----------------------------------------------------------------------
    function exportCSV() {
        // 第 20 轮加「中断原因」：数据看板那张「中断归因」图在导出的表里核对不了，
        // 和「每一行都能对上」这句话矛盾。加在最后一列，前七列的位置不动
        const rows = [['日期', '开始时间', '任务', '计划分钟', '实际分钟', '分心次数', '是否中断', '中断原因']];
        data.sessions.forEach((s) => {
            rows.push([
                s.day,
                fmtClock(s.startedAt),
                s.task,
                s.plannedMin,
                s.minutes,
                s.distractions || 0,
                // 崩溃回收的记录也标着 aborted，但它不是用户主动中断的。
                // 混成同一个「是」，用户会在 CSV 里看到一串「中断、0 分钟」，
                // 却想不起来自己哪次中断过——那看起来就像导出坏了
                s.aborted ? (s.recovered ? '异常退出' : '是') : '否',
                // 空 = 用户没选原因（或根本没中断），相邻那列已经说明是哪种情况
                s.reason || '',
            ]);
        });
        // \uFEFF 不能删，删了 Excel 打开中文全是乱码。
        // 行尾必须是 \r\n：只给 \n 时 Excel 和不少表格工具会把整份文件读成一行
        return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    }

    // 24 小时制的 HH:MM:SS。
    //
    // 原来是 toLocaleTimeString('zh-CN')：这台机器上吐「09:05:03」没问题，
    // 但系统区域设成英文时它会吐「9:05:03 AM」，那一列就变成文本，
    // Excel 里既排不了序也算不了时长。手写三位补零，不受区域设置影响
    function fmtClock(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        const p = (n) => String(n).padStart(2, '0');
        return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    }

    function csvCell(v) {
        // 格内换行在 CSV 规范里合法（用引号裹住即可），但一条记录会因此在
        // 文本编辑器里断成两行、在按行读的脚本里错位。任务名是用户随手输的，
        // 里面常有换行，压成空格：信息不丢，结构不坏
        const s = String(v == null ? '' : v).replace(/\r\n|\r|\n/g, ' ');
        return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }

    function clearAll() {
        data = blank();
        save();
    }

    // 「清空数据」按钮真正该做的事：只清历史记录，任务和设置留着。
    // 原来这里调的是 blank()，把任务树、设置、打卡一起抹了——而按钮的
    // confirm 文案写的是「任务和设置会保留」，点完发现任务全没了，只能重录。
    function clearRecords() {
        data.sessions = [];
        data.distractions = [];
        data.commitments = [];
        data.reviews = [];
        data.notes = [];
        // 打卡与徽章都是从 sessions 推出来的，记录清了它们就没有依据，一起归零
        data.streak = blank().streak;
        data.badges = [];
        save();
    }

    function exportJSON() {
        return JSON.stringify(data, null, 2);
    }

    // -----------------------------------------------------------------------
    // 导入（缺口清单第 3、8 条）
    //
    // 为什么不做云同步：一台服务器 + 一个账号体系 + 隐私政策，成本远大于收益，
    // 而"换电脑带走数据"这个需求，一个 JSON 文件就解决了。
    //
    // 两种模式：
    //   replace —— 整份覆盖（换机器恢复备份）
    //   merge   —— 按 id 去重合并（两台机器各自记了一段，合起来看）
    // -----------------------------------------------------------------------
    // events 也进合并清单：日程是"我答应过自己要做的事"，
    // 换电脑时丢了比丢几条专注记录更难受
    const ARRAY_FIELDS = ['sessions', 'tasks', 'distractions', 'commitments', 'reviews', 'notes', 'events'];

    function importJSON(text, { merge = true } = {}) {
        let parsed;
        try {
            // 记事本另存为 UTF-8 会在开头加 BOM（\uFEFF），JSON.parse 见到它直接报错。
            // 用户只会看到"这不是一个合法的 JSON 文件"，而文件其实完全正常
            parsed = JSON.parse(String(text).replace(/^\uFEFF/, ''));
        } catch (e) {
            throw new Error('PARSE: 这不是一个合法的 JSON 文件');
        }
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) {
            throw new Error('SHAPE: 文件里没有 sessions 数组，不像本应用导出的备份');
        }

        const before = data.sessions.length;
        let added = 0;

        if (merge) {
            ARRAY_FIELDS.forEach((f) => {
                if (!Array.isArray(parsed[f])) return;
                const seen = new Set(data[f].map((x) => x && x.id).filter(Boolean));
                parsed[f].forEach((item) => {
                    if (!item || typeof item !== 'object') return;
                    if (item.id && seen.has(item.id)) return;
                    data[f].push(item);
                    if (item.id) seen.add(item.id);
                    if (f === 'sessions') added += 1;
                });
            });
            // 设置不合并：两边的偏好可能冲突，谁导入的听谁的太随意，
            // 保持本机设置不动，避免"导入一份备份把我主题改了"
        } else {
            const fresh = Object.assign(blank(), parsed);
            ARRAY_FIELDS.forEach((f) => { if (!Array.isArray(fresh[f])) fresh[f] = []; });
            fresh.settings = Object.assign(blank().settings, parsed.settings || {});
            fresh.streak = Object.assign(blank().streak, parsed.streak || {});
            data = fresh;
            added = data.sessions.length;
        }

        // 外来记录可能不带 endedAt（在另一台机器上强退时留下的）。
        // 这里只收拾"刚导进来的这批"，不碰本机正在进行的会话
        const incoming = Array.isArray(parsed.sessions) ? parsed.sessions : [];
        incoming.forEach((s) => {
            if (s && !s.endedAt) {
                s.endedAt = s.startedAt || new Date().toISOString();
                s.minutes = 0;
                s.aborted = true;
                s.recovered = true;
            }
        });
        // 导进来的记录可能一次跨过好几个门槛（累计时长、连续天数）。
        // 不在这里补一次，徽章要等到下一次专注才亮，中间那段时间
        // 界面上明明写着「累计 12 小时」却没给「十时之功」
        checkBadges();
        // 但补发的不弹提示：一次导入弹出八条「你获得了」很像假庆祝
        pendingBadges = [];
        save();

        return {
            added: merge ? added : data.sessions.length,
            total: data.sessions.length,
            before,
        };
    }

    // -----------------------------------------------------------------------
    global.Store = {
        load, save, uid, dayKey, todayKey,
        startSession, endSession, addDistraction, touchDistraction, escalateDistraction,
        setDistractionWhy, distractionReasons, DISTRACT_WHY, resolveAiFun,
        addTask, updateTask, removeTask, taskTree,
        statsOfDay, statsRange, sessionsOfDay,
        topPlaces, peakHours, subjectBreakdown, fragmentStats, weekReport, weekLine,
        courseAliases, courseRules, matchCourse, inferCourse,
        focusHourStats, bestFocusHours, distractionBreakdown,
        bumpStreak, useStreakCard, streakCardState, dayDiff, level, badgeCatalog,
        takeNewBadges,
        planIds, planTasks, addToPlan, removeFromPlan, togglePlan,
        setSessionReason,
        ttSlots, ttCourses, currentWeekNo, weekInRange, courseAt, todayCourses,
        addCourse, removeCourse, updateCourse, replaceCourses, setTermStart,
        events, addEvent, updateEvent, removeEvent, eventDue, eventRemindAt,
        eventsToday, eventsOverdue, checkRemind,
        REMIND_DAY_CHOICES, DEFAULT_REMIND_CLOCK,
        REMIND_CUSTOM, REMIND_DAY_MIN, REMIND_DAY_MAX, DEFAULT_REMIND_DAYS,
        exportCSV, exportJSON, clearAll, clearRecords,
        importJSON, recoverZombies,
        get data() { return data; },
        get settings() { return data.settings; },
    };
})(window);
