// ===========================================================================
// 网页哨兵 —— 页面侧展示
//
// 数据从哪来：浏览器扩展 → 本机 127.0.0.1:47823 → 主进程 → 这里。
// 页面自己拿不到别的浏览器的信息，这是唯一通路。
//
// 这个文件只做展示，不改任何业务数据：
//   网页时长不进专注会话、不扣专注度。理由是两个数据源的时间轴对不齐
//   （你在浏览器里看 3 分钟，可能同时应用窗口是前台），硬合并会算出
//   一天 30 小时的荒唐数字。
// ===========================================================================
(function () {
    'use strict';

    // 全天记录，上限与主进程一致（2000）。
    // 早先这里是 50，且实时新增时会 pop 到 50——那意味着应用开着用一上午后，
    // 只要来一条新记录，items 就被砍回 50 条，上面"学习 X 小时"的汇总会
    // 突然变小。数字自己是会变的，但一天之内不该缩水
    let items = [];
    let unsubscribe = null;
    let unsubStatus = null;
    let unsubAi = null;
    let unsubPresence = null;
    const MAX_ITEMS = 2000;

    // 最近一次「当前标签页是什么」的心跳（30 秒一条，只进内存）。
    //
    // 和 items 的区别：items 是「看完了才结算」的停留记录，一条对应一段过去；
    // presence 是「此刻正在看」，用来在分心发生的那一刻就知道去了哪个站。
    // 没有它，专注助手只能写「打开 Edge」——因为它知道的只有进程名。
    let presence = null;
    const PRESENCE_TTL = 90000;   // 心跳 30 秒一条，宽到 90 秒；再久就不可信了

    // 同站记录的合并窗口。
    //
    // 扩展在「浏览器失焦」时会结算一条——切到应用看一眼、点一下别的窗口，
    // 都算一次失焦。于是看五分钟 B 站会变成五条「5 秒 / 6 秒 / 15 秒」，
    // 用户看到的就是「时间记录很奇怪」。
    //
    // 判据：同一个站、两条记录的时间差在 2 分钟以内 → 还是同一次连续观看。
    // 2 分钟是「看一眼别处就回来」和「真的走了」之间的界：接水、回消息都在
    // 这个范围内；真走了多半超过两分钟
    const MERGE_GAP = 120000;

    const LABEL = {
        work: { text: '学习', cls: 'is-work' },
        play: { text: '娱乐', cls: 'is-play' },
        neutral: { text: '中性', cls: 'is-neutral' },
    };

    /** 记录上显示的站名：能认出 B站 就别显示 bilibili.com */
    function hostName(h) {
        const raw = String(h || '');
        const nice = (window.AppRules && AppRules.siteName) ? AppRules.siteName(raw) : '';
        return nice || raw;
    }

    /** 两条记录能不能算同一段连续观看 */
    function sameRun(a, b) {
        if (!a || !b) return false;
        if (a.kind === 'binge' || b.kind === 'binge') return false;
        if (!a.host || !b.host) return false;
        if (String(a.host).toLowerCase() !== String(b.host).toLowerCase()) return false;
        const ta = Date.parse(a.at || '') || 0;
        const tb = Date.parse(b.at || '') || 0;
        if (!ta || !tb) return false;
        return Math.abs(ta - tb) <= MERGE_GAP;
    }

    /**
     * 把旧的一条并进新的那条。
     *
     * 代表用「新的」：标题、时间戳都是最新的，时长相加。
     * 分类取更确定的那个——neutral 被 play/work 覆盖，因为扩展对 B 站这种
     * 明确站点本来就该给 play，给 neutral 只是没认出来
     */
    function absorbInto(oldItem, newItem) {
        newItem.seconds = (Number(newItem.seconds) || 0) + (Number(oldItem.seconds) || 0);
        if (!newItem.title && oldItem.title) newItem.title = oldItem.title;
        if (newItem.category === 'neutral' && oldItem.category !== 'neutral') {
            newItem.category = oldItem.category;
        }
        return newItem;
    }

    /**
     * 把一批记录按「连续观看」压一遍。
     *
     * 输入是时间倒序（新的在前）。启动时读回来的历史也是碎的——扩展在
     * 上一次运行里已经把同一次观看切成好几条了，不压一遍，卡片一打开
     * 就是一堆几秒的行
     */
    function compact(list) {
        const out = [];
        for (let i = 0; i < list.length; i++) {
            const it = list[i];
            const head = out[0];
            if (head && sameRun(head, it)) out[0] = absorbInto(it, head);
            else out.push(it);
        }
        return out;
    }

    function fmtSeconds(s) {
        if (s < 60) return s + ' 秒';
        const m = Math.floor(s / 60);
        if (m < 60) return m + ' 分钟';
        return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
    }

    function esc(s) {
        return String(s).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        }[c]));
    }

    // 连续刷：扩展在"同一娱乐站连续待满 15 分钟"时发来一条 kind=binge。
    // 它比单次停留更有意义——B 站连看十条视频，每条都不到 90 秒阈值，
    // 但人已经在那儿泡了一小时。
    function handleBinge(item) {
        const host = item.host || '娱乐站';
        const mins = item.minutes || Math.round((item.seconds || 0) / 60);
        // 显示用站名：记录里写「连续刷 B站」，别把域名摆到人眼前。
        // site 字段仍然存域名——Top3 按域名聚合，站名会让两个写法分裂成两行
        const nice = (window.AppRules && AppRules.siteName && AppRules.siteName(host)) || host;

        // 记进分心记录，让"今日分心 Top3"和行为报告都能看见它
        if (window.Store && typeof Store.addDistraction === 'function') {
            // 连续刷几乎总发生在专注中，要挂到当前会话上——
            // 不挂的话，结束弹窗里「本次分心 N 次」少算这一笔
            const sid = (typeof isFocusing !== 'undefined' && isFocusing
                && typeof focusState !== 'undefined' && focusState)
                ? focusState.sessionId : null;
            Store.addDistraction({
                kind: 'binge',
                sessionId: sid,
                // detail 是给人看的整句，不带分钟数，免得连着刷两次读起来像两条不同的事
                detail: '连续刷 ' + nice,
                seconds: item.seconds || mins * 60,
                // 域名单独放 site：Top3 按 site 优先聚合。
                // 早先塞进 app，结果「最常去哪儿」里出现 bilibili.com 这种域名，
                // 渲染时还会被 AppRules.label 当成进程名再回显一遍
                site: host,
                app: '',
                appTitle: item.title || '',
                category: 'play',   // 和扩展、主进程同一套词：work / play / neutral
            });
            if (typeof renderDistractionLog === 'function') renderDistractionLog();
            if (typeof renderTop3 === 'function') renderTop3();
        }

        // 提醒一次就够，不要每次 alarm 都弹。
        //
        // 但要过三道闸，否则就会变成「我在查单词，它弹窗说我刷了 15 分钟」：
        //
        // ① 只在专注期间弹。不在专注时用户没请你管他刷多久——一个常驻
        //    后台的程序突然评价你怎么用电脑，是越界，不是贴心。
        // ② 窗口标题里得真能看到那个站。这是三道闸里最新鲜的证据：
        //    前台采样 2 秒一次，而心跳 30 秒一条、扩展的 service worker
        //    睡着时还会漏报。标题明确写着「必应词典」，就说明人不在 B 站。
        // ③ 心跳也不能说他在别处。
        //
        // ②③ 都只拦「明确不是」，判断不出来就照旧弹——宁可偶尔多一句，
        // 也不能把真该提醒的时候吞掉。
        const hostKey = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
        // 暂停也算「不在这一场里」：用户按下暂停就是宣告这段时间不算，
        // 那段时间他刷什么都没理由再弹一句。分心判定那边早就停了，
        // 这条提醒走的是另一条路，得单独挡
        const paused = (typeof focusState !== 'undefined' && focusState && focusState.paused);
        const focusing = (typeof isFocusing !== 'undefined') && isFocusing && !paused;

        const fg = (window.Monitor && typeof Monitor.lastForeground === 'function')
            ? Monitor.lastForeground() : null;
        const inTitle = (window.AppRules && typeof AppRules.titleMentionsSite === 'function')
            ? AppRules.titleMentionsSite(fg && fg.title, host) : null;

        // 用 presenceNow 而不是 latest()：latest() 在没有心跳时会退回
        // 「最近结算的停留记录」，而那条记录正是切走时才写的，
        // 拿它问「现在还在吗」，答案永远是「还在」
        const here = (window.WebSentinel && typeof WebSentinel.presenceNow === 'function')
            ? WebSentinel.presenceNow() : null;
        const sameHost = (here && here.host) ? hostKey(here.host) === hostKey(host) : null;

        if (focusing && inTitle !== false && sameHost !== false && typeof showModal === 'function') {
            showModal('已经刷了 ' + mins + ' 分钟',
                '<p>你在 <b>' + esc(nice) + '</b> 连续待了 ' + mins + ' 分钟。</p>'
                + '<p style="margin-top:10px;color:var(--ink-2);">'
                + '算法推荐流没有终点，你不主动停，它不会停。'
                + '起身喝口水，回来把刚才那件事做完——只要 15 分钟。</p>');
        }
    }

    function renderList() {
        const box = document.getElementById('web-report-list');
        if (!box) return;

        if (!items.length) {
            const tip = '专注期间上过的网站会出现在这里。';
            box.innerHTML = '<p class="empty-tip">' + (window.I18N ? I18N.t(tip) : tip) + '</p>';
            return;
        }

        const rows = items.slice(0, 20).map((it) => {
            const lb = LABEL[it.category] || LABEL.neutral;
            // ai 标记不能省：用户看到「娱乐」但规则表里没有这个站，
            // 得知道这是模型判的，判错了好去关掉开关
            const ai = it.ai ? '<span class="web-ai" title="由 AI 判断，不是规则表命中">AI</span>' : '';
            return `<div class="web-row">
                <span class="web-badge ${lb.cls}">${it.kind === 'binge' ? '连续' : lb.text}</span>
                <span class="web-host">${esc(hostName(it.host))}</span>
                <span class="web-title">${ai}${esc(it.title).slice(0, 40)}</span>
                <span class="web-time">${fmtSeconds(it.seconds)}</span>
            </div>`;
        }).join('');

        // 记录能攒一整天了，一条条全铺出来会把卡片撑得老长。
        // 但只显示 20 条又不说明，用户会以为后面的丢了
        const more = items.length > 20
            ? `<p class="web-more">今日共 ${items.length} 条，这里只显示最近 20 条</p>`
            : '';

        box.innerHTML = rows + more;
    }

    function renderSummary() {
        const box = document.getElementById('web-summary');
        if (!box) return;

        if (!items.length) {
            box.innerHTML = '';
            return;
        }

        const sum = { work: 0, play: 0, neutral: 0 };
        const byHost = {};
        items.forEach((it) => {
            // binge 是「同一段停留」的里程碑，不是额外停留：那 15 分钟已经随
            // 逐条上报计入过了。两边相加会让娱乐时长凭空翻倍
            //（实测：真实 15 分钟，面板显示 30 分钟）
            const isBinge = it.kind === 'binge';
            if (!isBinge) sum[it.category] = (sum[it.category] || 0) + it.seconds;
            if (it.category === 'play') {
                byHost[it.host] = (byHost[it.host] || 0) + (isBinge ? 0 : it.seconds);
            }
        });

        const top = Object.keys(byHost).sort((a, b) => byHost[b] - byHost[a])[0];

        box.innerHTML = `
            <div class="web-sum-item"><span>学习</span><b class="c-green">${fmtSeconds(sum.work)}</b></div>
            <div class="web-sum-item"><span>娱乐</span><b class="c-red">${fmtSeconds(sum.play)}</b></div>
            <div class="web-sum-item"><span>中性</span><b>${fmtSeconds(sum.neutral)}</b></div>
            <div class="web-sum-item"><span>娱乐最多</span><b class="c-red">${top ? esc(hostName(top)) : '—'}</b></div>
        `;
    }

    function renderAll() {
        renderList();
        renderSummary();
    }

    /**
     * 此刻在看的网页。给 Monitor 用。
     *
     * 优先用心跳；没有心跳时退到「最近结算的那条」，但要够新——
     * 半小时前看的 B 站不能拿来解释现在的分心。
     *
     * @param {number} [nowMs] 便于测试注入
     * @returns {{host: string, title: string, category: string, at: number}|null}
     */
    function latest(nowMs) {
        const now = Number(nowMs) || Date.now();

        if (presence && now - presence.at <= PRESENCE_TTL) return presence;

        // items 按时间倒序（新记录 unshift 进来），第一条就是最近的一段停留
        for (let i = 0; i < items.length; i++) {
            const it = items[i];
            if (!it || !it.host || it.kind === 'binge') continue;
            const at = Date.parse(it.at || '') || 0;
            if (at && now - at <= PRESENCE_TTL) {
                return { host: it.host, title: it.title, category: it.category, at };
            }
            break;   // 最新那条都不新鲜，后面的更旧
        }
        return null;
    }

    /**
     * 此刻的页面心跳，只看心跳本身，不看历史记录。
     *
     * 和 latest() 只差一处，但那一处很要命：latest() 在没有心跳时会退到
     * 「最近结算的那条停留记录」——而那条记录恰恰是**切走的那一刻**才写的。
     * 拿它判断「现在还在不在那个站」，答案永远是「还在」，于是
     * 「连续刷」提醒就在用户已经切去查单词之后照样弹出来。
     *
     * @returns {object|null} 心跳过期或压根没有 → null（表示「不知道」）
     */
    function presenceNow(nowMs) {
        const now = Number(nowMs) || Date.now();
        return (presence && now - presence.at <= PRESENCE_TTL) ? presence : null;
    }

    function setPresence(p) {
        if (!p || !p.host) { presence = null; return; }
        presence = {
            host: String(p.host || ''),
            title: String(p.title || ''),
            category: ['work', 'play', 'neutral'].includes(p.category) ? p.category : 'neutral',
            at: Number(p.at) || Date.now(),
        };
    }

    // 端口占用提示（缺口清单第 9 条）。
    // 以前端口冲突只写进终端日志，用户看到的是"扩展装了但卡片一直空"，
    // 没有任何线索指向真正的原因
    function renderStatus(st) {
        const box = document.getElementById('web-status');
        if (!box) return;

        if (!st || st.ok) {
            box.style.display = 'none';
            box.innerHTML = '';
            return;
        }

        box.style.display = 'block';
        box.innerHTML = `${esc(st.message || '网页哨兵未启动')}。
            先关掉占用端口的程序，再重启本应用。<br>
            查是谁占着：<code>netstat -ano | findstr ${esc(String(st.port))}</code>`;
    }

    async function init() {
        // 不是 Electron 环境（比如直接用浏览器打开 index.html）时，静默跳过。
        // 不跳过的话会抛 TypeError，把后面别的初始化全带崩
        if (!window.webSentinel) return;

        try {
            items = await window.webSentinel.recent();
        } catch (e) {
            items = [];
        }
        items = compact(items);
        // 今天有记录 = 扩展确实在跑。主进程只保留当天的，所以「装过没有」
        // 只能在这里落一个标记，给上手清单用
        if (items.length && typeof markExtSeen === 'function') markExtSeen();
        renderAll();

        // 端口状态：先拉一次（起始状态发生在窗口创建之前），再订阅后续变化
        if (window.webSentinel.status) {
            try { renderStatus(await window.webSentinel.status()); } catch (_) { }
        }
        if (window.webSentinel.onStatus) {
            unsubStatus = window.webSentinel.onStatus(renderStatus);
        }

        unsubscribe = window.webSentinel.onReport((item) => {
            // 同一次连续观看不要拆成好几条：扩展在浏览器失焦时就结算一条，
            // 切到应用看一眼回来，卡片上就多一行「6 秒」
            const head = items[0];
            if (head && sameRun(head, item)) {
                items[0] = absorbInto(head, item);
            } else {
                items.unshift(item);
                if (items.length > MAX_ITEMS) items.length = MAX_ITEMS;
            }
            if (typeof markExtSeen === 'function') markExtSeen();
            renderAll();
            if (item.kind === 'binge') handleBinge(item);
        });

        // 心跳不进列表、不进汇总，只更新「当下在哪」。它的全部用途是让
        // 分心记录能写出具体站点，以及在纸质模式下认出娱乐站
        if (window.webSentinel.onPresence) {
            unsubPresence = window.webSentinel.onPresence(setPresence);
        }

        // AI 判定结果回来得比上报晚几秒（要发请求）。它改的是已经画出来的行，
        // 所以必须整片重画，不能只 append
        if (window.webSentinel.onClassified) {
            unsubAi = window.webSentinel.onClassified((p) => {
                if (!p || !p.host || !p.category) return;
                const host = String(p.host).toLowerCase().replace(/^www\./, '');
                let changed = false;
                items.forEach((it) => {
                    if (it.category !== 'neutral') return;
                    if (String(it.host || '').toLowerCase().replace(/^www\./, '') !== host) return;
                    it.category = p.category;
                    it.ai = true;
                    changed = true;
                });
                if (changed) renderAll();
            });
        }

        window.addEventListener('beforeunload', () => {
            if (unsubscribe) unsubscribe();
            if (unsubStatus) unsubStatus();
            if (unsubAi) unsubAi();
            if (unsubPresence) unsubPresence();
        });
    }

    document.addEventListener('DOMContentLoaded', init);

    // 内部函数也挂出去，供验证脚本直接测合并规则——
    // 通过 IPC 造五条碎片再断言 DOM，测的是事件链路，不是这条规则
    window.WebSentinel = {
        renderAll, latest, presenceNow, setPresence,
        _compact: compact, _sameRun: sameRun, _hostName: hostName,
    };
})();
