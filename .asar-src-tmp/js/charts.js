// ===========================================================================
// charts.js —— 数据看板的真实渲染
//
// 原来的六个图表全部是假数据：
//   热力图  Math.random() * 10
//   折线图  [30, 45, 20, 60, 50, 75, ...] 写死
//   漏斗图  [100, 80, 60, 40] 写死
//   雷达图  六维都用同一个 score 加减固定数
//
// 这个文件把它们全部改成从 Store 的真实会话记录里算出来。
//
// 一条原则：算不出来就显示"数据不足"，不编。
// 评委看到的每一个数字，都能在 CSV 导出里找到对应的一行。
// ===========================================================================

(function (global) {
    'use strict';

    const C = {
        red: '#c84b31',       // 朱砂（主色）
        redSoft: '#e0885f',   // 浅朱砂
        redPale: '#e6bda9',   // 极浅朱砂
        blue: '#5470c6',      // 靛蓝（副色）
        green: '#7fa85f',
        yellow: '#d9a04a',
        paper: '#f4f1e8',
        ink: '#5a5148',
    };

    // 统一调色板：朱砂打头。原来第一个是靛蓝，导致单扇区的饼图是一大块蓝，
    // 和整套国风配色脱节。
    const PALETTE = [C.red, C.blue, C.green, C.yellow, C.redSoft, C.redPale];

    // 色弱配色（Okabe-Ito）。红绿型色弱看朱砂和墨绿几乎一样，
    // 只换"更鲜艳的红绿"没用——要换的是明度差和色相距离都够大的那一组。
    // 这组是图形无障碍领域的事实标准，蓝/橙/绿/粉/天蓝/朱红彼此可分。
    const PALETTE_CB = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00'];

    function palette() {
        return document.body.dataset.cb === 'on' ? PALETTE_CB : PALETTE;
    }

    // -----------------------------------------------------------------------
    // 主题感知色板
    // ECharts 的 option 是一份快照，不会跟着 CSS 变量变。所以切夜间模式之后
    // 必须重绘（main.js 的 toggleTheme 会调 Charts.renderAll）。
    // 不这么做的话，深色卡片上会出现一条"深灰网格 + 浅米底"的白天图表。
    // -----------------------------------------------------------------------
    function isNight() { return document.body.classList.contains('night-mode'); }

    // 翻译。这个文件里 T 已经是主题对象，只能用别的名字
    const tr = (s0, v) => (window.I18N ? window.I18N.t(s0, v) : s0);

    const T = {
        axis: () => (isNight() ? '#9b958a' : '#8a8578'),
        axisName: () => (isNight() ? '#b7b2a6' : '#5a5148'),
        splitLine: () => (isNight() ? 'rgba(255,255,255,0.06)' : 'rgba(120,110,95,0.12)'),
        splitArea: () => (isNight() ? ['#1f222a', '#252a33'] : ['#fbf9f4', '#f6f2e9']),
        barIdle: () => (isNight() ? '#3d424e' : '#d9d0bf'),
        subText: () => (isNight() ? '#8b867a' : '#b9b0a2'),
        heat: () => (isNight()
            ? ['#2a2e37', '#4a3a30', '#6d4a34', '#96543a', C.red]
            : [C.paper, '#e8d9b8', C.green, C.blue, C.red]),
    };

    const inst = {};
    const EMPTY = {
        title: {
            text: tr('暂无数据'),
            subtext: tr('完成一次专注后自动生成'),
            left: 'center',
            top: 'center',
            textStyle: { fontSize: 13, color: T.subText(), fontWeight: 'normal' },
            subtextStyle: { fontSize: 11, color: '#cfc6b6' },
        },
    };

    function el(id) { return document.getElementById(id); }

    function use(id) {
        if (!inst[id]) {
            const dom = el(id);
            if (!dom) return null;
            inst[id] = echarts.init(dom);
        }
        return inst[id];
    }

    function hasData() {
        return Store.data.sessions.some((s) => !s.aborted && s.minutes > 0);
    }

    // -----------------------------------------------------------------------
    // 1. 科目分布
    //
    // 这一格原来是「学科时间分布」，只有通用/理科/文科三个桶。用户的原话：
    // 「只是搞文理科和通用的话，大部分学生也不会同时用多种」——三个桶里
    // 通常只有一个有值，图等于在说「你是理科生」。
    //
    // 现在按具体课程聚合（数据在 Store.subjectBreakdown 里算），归不上的
    // 老实写「未归类」。图下方那句 subtext 是口径：告诉人这块「未归类」
    // 是怎么来的，以及怎么让它变小。
    // -----------------------------------------------------------------------
    function renderPie() {
        const c = use('chart-pie');
        if (!c) return;

        if (!hasData()) { c.setOption(EMPTY, true); return; }

        const raw = Store.subjectBreakdown();
        // 课程名是用户自己的数据，不翻；只有四个固定档要翻
        const FIXED = { general: '未归类', science: '理科', liberal: '文科', other: '其他' };
        const label = (k) => (FIXED[k] ? tr(FIXED[k]) : String(k));
        const data = raw
            .filter((d) => d.value > 0)
            .map((d) => ({ name: label(d.name), value: d.value }));

        if (data.length === 0) { c.setOption(EMPTY, true); return; }

        // 只有一块「未归类」时说明课表是空的（或任务名里没有课名）。
        // 这时候饼图没有信息，但也不能空着——把原因写出来，人才知道该做什么
        const allUnknown = data.length === 1 && data[0].name === label('general');

        c.setOption({
            title: {
                text: tr('科目时间分布'),
                subtext: allUnknown
                    ? tr('还没匹配到具体课程。把课表填上，同名课程的任务会自动归过去')
                    : tr('按任务名匹配课表，对不上的记「未归类」'),
                left: 'center',
                top: 0,
                textStyle: { fontSize: 14, color: T.axisName() },
                subtextStyle: { fontSize: 10, color: T.axisName(), opacity: 0.7 },
            },
            tooltip: { trigger: 'item', formatter: tr('{b}：{c} 分钟（{d}%）') },
            // 图例条目多时会换行，两行就把饼图挤扁了。字号和行距都收一点，
            // 五门课以内能压在一行
            legend: { bottom: 0, textStyle: { fontSize: 10.5 }, itemGap: 8, itemWidth: 10, itemHeight: 8 },
            color: palette(),
            series: [{
                type: 'pie',
                radius: ['34%', '60%'],
                center: ['50%', '54%'],
                avoidLabelOverlap: true,
                // 扇区之间留一道底色描边。相邻两块颜色接近时（色弱、
                // 或两个科目占比相近），这条缝是唯一还能分清边界的东西
                itemStyle: {
                    borderWidth: 2,
                    borderColor: isNight() ? '#1f222a' : '#fbf9f4',
                },
                // 只标百分比。名称交给下方图例，两边都写名字会重复一遍
                label: { formatter: '{d}%', fontSize: 11, color: T.axisName() },
                labelLine: { length: 6, length2: 6, lineStyle: { color: T.splitLine() } },
                data,
            }],
        }, true);
    }

    // -----------------------------------------------------------------------
    // 2. 五维雷达
    //
    // 第 22 轮：五个维度统一到「近 7 天」。
    //
    // 第 21 轮是混着来的——持续力/抗扰力/复盘率看全部记录，规律性看近 7 天，
    // 达成率只看今天。当时的理由是「窗口不同是有意的，把窗口标出来就行」，
    // 这个理由站不住：五个数画在同一张雷达图上、等权连成形状，形状被读成
    // 「综合水平」，那时间尺度就必须一致，否则这个形状没有意义。
    //   达成率早上是 0、晚上是 100，同一个人同一天图先塌一角再满格；
    //   全期平均会被几个月前的一次爆发永久抬着，分数越用越不描述现在。
    //
    // 滚动窗会自己遗忘。这是特性：画像该回答「最近的我怎么样」。
    // 想看长期走势，趋势图还在，那里不裁窗口。
    //
    // 不满 7 天时，分母取「应用存在了几天」而不是死除 7，
    // 否则新用户第一周看到的是被 7 除残的图（练了两天、四维只有 28 分）。
    // window 字段会把实际天数写出来，界面上看得见。
    // -----------------------------------------------------------------------
    const RADAR_DAYS = 7;

    /** 本地日期的 YYYY-MM-DD。不能用 ISO 字符串截前 10 位：
     *  那是 UTC，凌晨 0–8 点完成的任务会被算到前一天 */
    function localDayKey(v) {
        const d = v instanceof Date ? v : new Date(v);
        if (isNaN(d.getTime())) return '';
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    /** 应用存在了几天（含今天），上限 RADAR_DAYS。一条痕迹都没有时算 1 天 */
    function radarDayCount() {
        const now = Date.now();
        let first = Infinity;
        const consider = (t) => {
            const v = Number(t);
            if (v > 0 && v <= now && v < first) first = v;
        };
        Store.data.sessions.forEach((s) => consider(new Date(s.startedAt || 0).getTime()));
        Store.data.tasks.forEach((t) => consider(new Date(t.createdAt || 0).getTime()));
        Store.data.distractions.forEach((e) => consider(new Date(e.at || 0).getTime()));
        if (!isFinite(first)) return 1;

        const a = new Date(first);
        a.setHours(0, 0, 0, 0);
        const b = new Date();
        b.setHours(0, 0, 0, 0);
        return Math.max(1, Math.min(RADAR_DAYS, Math.round((b - a) / 86400000) + 1));
    }

    function radarDetail() {
        const range = Store.statsRange(RADAR_DAYS);          // 6 天前 → 今天
        const daySet = new Set(range.map((d) => d.day));
        const dayCount = radarDayCount();
        // 只取「应用已经存在」的那几天。第 3 天看板时前 4 天还没出生，
        // 把它们算进均值等于用一个不存在的自己在拉低分数
        const active = range.slice(RADAR_DAYS - dayCount);
        const activeSet = new Set(active.map((d) => d.day));
        // 窗口只写「近 N 天」。不满 7 天这件事由界面统一提示一次，
        // 不要每行都挂「（不足 7 天）」——五行各折一次行，比不写还乱
        const winLabel = '近 {n} 天';

        const sessions = Store.data.sessions.filter(
            (s) => !s.aborted && s.minutes > 0 && activeSet.has(s.day),
        );
        const totalMin = sessions.reduce((a, s) => a + s.minutes, 0);
        // 分心事件按 day 过滤；老记录可能没写 day 字段，退回用 at 算本地日期
        const dist = Store.data.distractions.filter(
            (e) => activeSet.has(e.day || localDayKey(e.at)),
        );

        // 持续力：平均单场多少分钟，满 45 分钟给 100
        const avgMin = sessions.length ? totalMin / sessions.length : 0;
        const sustain = Math.min(100, Math.round((avgMin / 45) * 100));

        // 抗扰力：平均每专注 1 小时被打断几次。1 次扣 12.5 分，8 次归零
        const totalHours = totalMin / 60;
        const perHour = totalHours > 0 ? dist.length / totalHours : 0;
        const resist = Math.max(0, Math.min(100, Math.round(100 - perHour * 12.5)));

        // 规律性：有记录的天数 ÷ 应用存在的天数（满 7 天就是 ÷7）
        const recent = active.filter((d) => d.minutes > 0).length;
        const regular = Math.round((recent / dayCount) * 100);

        // 达成率：这几天每天的达成率求均值。没开张的那天按 0 算——
        // 只拿「有做事的天」平均，等于把空着的日子从账上抹掉了
        const goal = Store.settings.dailyGoalMin || 120;
        const rateSum = active.reduce((a, d) => a + Math.min(100, (d.minutes / goal) * 100), 0);
        const achieve = active.length ? Math.round(rateSum / active.length) : 0;
        const hit = active.filter((d) => d.minutes >= goal).length;

        // 复盘率：窗口内完成的任务里，真正点过「复习完成」的占几成。
        // 同一个任务复习五轮仍只算一件——分母是任务，不是复习次数。
        // 窗口内一件都没完成时退回全部已完成任务，并在 calc 里写明，
        // 免得「7 天没干活」被读成「复盘率 0」（那是两件事）
        const doneAll = Store.data.tasks.filter((t) => t.status === 'done');
        const doneInRange = doneAll.filter(
            (t) => t.doneAt && activeSet.has(localDayKey(t.doneAt)),
        );
        const reviewBase = doneInRange.length ? doneInRange : doneAll;
        const reviewedIds = new Set(
            Store.data.reviews.filter((r) => r.done).map((r) => r.taskId),
        );
        const reviewed = reviewBase.filter((t) => reviewedIds.has(t.id)).length;
        const review = reviewBase.length > 0
            ? Math.min(100, Math.round((reviewed / reviewBase.length) * 100))
            : 0;

        const fmtH = (m) => (m >= 60
            ? tr('{n} 小时', { n: (m / 60).toFixed(1) })
            : tr('{n} 分钟', { n: Math.round(m) }));

        return [
            {
                days: dayCount, name: tr('持续力'), v: sustain, window: tr(winLabel, { n: dayCount }),
                rule: tr('平均单场分钟 ÷ 45，满 45 分钟给 100'),
                calc: sessions.length
                    ? tr('{n} 场合计 {total}，平均每场 {avg} 分钟', { n: sessions.length, total: fmtH(totalMin), avg: avgMin.toFixed(1) })
                    : tr('这 7 天还没有完成的专注'),
            },
            {
                days: dayCount, name: tr('抗扰力'), v: resist, window: tr(winLabel, { n: dayCount }),
                rule: tr('每专注 1 小时被打断几次；1 次扣 12.5 分，8 次归零'),
                calc: totalHours > 0
                    ? tr('{dur}里记了 {n} 次分心，约 {per} 次/小时', { dur: fmtH(totalMin), n: dist.length, per: perHour.toFixed(1) })
                    : tr('这 7 天还没有有效的专注时长'),
            },
            {
                days: dayCount, name: tr('规律性'), v: regular, window: tr(winLabel, { n: dayCount }),
                rule: tr('有记录的天数 ÷ 天数（满 7 天后固定除以 7）'),
                calc: tr('这 {n} 天里有 {d} 天开过张', { n: dayCount, d: recent }),
            },
            {
                days: dayCount, name: tr('达成率'), v: achieve, window: tr(winLabel, { n: dayCount }),
                rule: tr('每天的达成率求平均；单日最多算 100%，没开张的日子按 0 算'),
                // 不写「日均 ÷ 目标」：单日超目标的部分在分数里被截掉了，
                // 用日均去除会得出一个比图上更大的百分比，两个数并排就是自相矛盾
                calc: tr('{n} 天合计 {total}，{hit} 天到过目标 {goal} 分钟', { n: dayCount, total: fmtH(totalMin), hit, goal }),
            },
            {
                days: dayCount, name: tr('复盘率'), v: review, window: doneInRange.length ? tr(winLabel, { n: dayCount }) : tr('全部已完成任务'),
                rule: tr('点过「复习完成」的任务数 ÷ 已完成任务数'),
                calc: doneInRange.length
                    ? tr('这 {n} 天完成 {done} 件，复习过 {rev} 件', { n: dayCount, done: doneInRange.length, rev: reviewed })
                    : (doneAll.length
                        ? tr('这 {n} 天没完成新任务，按全部 {all} 件算，复习过 {rev} 件', { n: dayCount, all: doneAll.length, rev: reviewed })
                        : tr('还没有完成的任务')),
            },
        ];
    }

    function radarScores() {
        return radarDetail().map((d) => d.v);
    }


    function renderRadar() {
        const c = use('chart-radar');
        if (!c) return;

        if (!hasData()) { c.setOption(EMPTY, true); return; }

        const v = radarScores();
        c.setOption({
            title: { text: tr('五维专注画像'), subtext: tr('由真实记录推算，非测评量表'), left: 'center', textStyle: { fontSize: 14, color: T.axisName() }, subtextStyle: { fontSize: 10, color: T.subText() } },
            tooltip: {},
            radar: {
                center: ['50%', '56%'],
                radius: '58%',
                // 轴名和下面那五行说明是同一批词，必须一起翻，
                // 否则图上是中文、表格里是英文，看起来像两张图
                indicator: [
                    { name: tr('持续力'), max: 100 },
                    { name: tr('抗扰力'), max: 100 },
                    { name: tr('规律性'), max: 100 },
                    { name: tr('达成率'), max: 100 },
                    { name: tr('复盘率'), max: 100 },
                ],
                axisName: { fontSize: 11, color: T.axisName() },
                splitLine: { lineStyle: { color: T.splitLine() } },
                splitArea: { areaStyle: { color: T.splitArea() } },
            },
            series: [{
                type: 'radar',
                data: [{
                    value: v,
                    name: tr('当前'),
                    areaStyle: { color: 'rgba(200, 75, 49, 0.25)' },
                    lineStyle: { color: C.red },
                    itemStyle: { color: C.red },
                }],
            }],
        }, true);
    }

    // -----------------------------------------------------------------------
    // 3. 损耗漏斗
    //    从"计划分钟"往下逐级扣减，每一级都对应一条真实的扣减依据
    // -----------------------------------------------------------------------
    function renderFunnel() {
        const c = use('chart-funnel');
        if (!c) return;

        if (!hasData()) { c.setOption(EMPTY, true); return; }

        const sessions = Store.data.sessions.filter((s) => s.minutes > 0);
        const planned = sessions.reduce((a, s) => a + (s.plannedMin || 25), 0);
        const actual = sessions.reduce((a, s) => a + (s.aborted ? 0 : s.minutes), 0);

        // 分心占用的时间：每次分心按实际离开秒数累加，没有秒数时按 45 秒估
        const distractSec = Store.data.distractions.reduce((a, d) => a + (d.seconds || 45), 0);
        const distractMin = Math.round(distractSec / 60);
        const clean = Math.max(0, actual - distractMin);

        // 只用三层，每层都能在原始数据里对上一行。
        // 原来还有第四层「心流时段 = 净专注 × 0.8」—— 那个 0.8 没有任何依据，
        // 是拍脑袋编的系数。宁可少画一层，不留一个解释不清的数字。
        const data = [
            { value: planned, name: tr('计划投入'), itemStyle: { color: C.redPale } },
            { value: actual, name: tr('实际执行'), itemStyle: { color: C.redSoft } },
            { value: clean, name: tr('净专注'), itemStyle: { color: C.red } },
        ].filter((d) => d.value > 0);

        if (data.length < 2) { c.setOption(EMPTY, true); return; }

        c.setOption({
            title: {
                text: tr('专注力损耗漏斗'),
                subtext: tr('净专注 = 实际执行 − 分心占用 {n} 分钟', { n: distractMin }),
                left: 'center',
                textStyle: { fontSize: 14, color: T.axisName() },
                subtextStyle: { fontSize: 10, color: T.subText() },
            },
            tooltip: { trigger: 'item', formatter: tr('{b}：{c} 分钟') },
            series: [{
                type: 'funnel',
                top: 48,
                bottom: 16,
                left: '10%',
                width: '80%',
                sort: 'descending',
                gap: 3,
                // 三层数值往往很接近（计划 200、实际 200、净 195），
                // 不给 minSize 的话最下一层会缩成一个尖角，看着像出错
                minSize: '46%',
                label: {
                    position: 'inside',
                    fontSize: 11,
                    color: '#fff',
                    formatter: '{b} {c}m',
                },
                data,
            }],
        }, true);
    }

    // -----------------------------------------------------------------------
    // 4. 时段分布（24 小时 → 6 段，真实聚合）
    // -----------------------------------------------------------------------
    function renderPeak() {
        const c = use('chart-peak');
        if (!c) return;

        if (!hasData()) { c.setOption(EMPTY, true); return; }

        const hours = Store.peakHours();
        const slots = [
            { name: '0-4', from: 0, to: 4 },
            { name: '4-8', from: 4, to: 8 },
            { name: '8-12', from: 8, to: 12 },
            { name: '12-18', from: 12, to: 18 },
            { name: '18-22', from: 18, to: 22 },
            { name: '22-24', from: 22, to: 24 },
        ];
        const data = slots.map((s) => {
            let sum = 0;
            for (let h = s.from; h < s.to; h++) sum += hours[h];
            return sum;
        });

        const maxIdx = data.indexOf(Math.max(...data));
        const peakName = data[maxIdx] > 0 ? slots[maxIdx].name : null;

        c.setOption({
            title: {
                text: tr('时段分布'),
                subtext: peakName ? tr('你的高峰在 {h} 点', { h: peakName }) : tr('数据不足'),
                left: 'center',
                textStyle: { fontSize: 14, color: T.axisName() },
                subtextStyle: { fontSize: 10, color: T.subText() },
            },
            tooltip: { trigger: 'axis', formatter: tr('{b}\n{c} 分钟') },
            grid: { top: 56, left: 44, right: 20, bottom: 28 },
            xAxis: {
                type: 'category',
                data: slots.map((s) => s.name),
                axisLabel: { fontSize: 10, color: T.axis() },
                axisLine: { lineStyle: { color: T.splitLine() } },
            },
            yAxis: {
                type: 'value',
                axisLabel: { fontSize: 10, color: T.axis() },
                splitLine: { lineStyle: { color: T.splitLine() } },
            },
            series: [{
                type: 'bar',
                barWidth: '52%',
                data: data.map((v, i) => ({
                    value: v,
                    itemStyle: { color: i === maxIdx ? C.red : T.barIdle(), borderRadius: [4, 4, 0, 0] },
                })),
            }],
        }, true);
    }

    // -----------------------------------------------------------------------
    // 5. 七日热力图（替代 Math.random）
    // -----------------------------------------------------------------------
    function renderHeatmap() {
        const c = use('chart-heatmap');
        if (!c) return;

        if (!hasData()) { c.setOption(EMPTY, true); return; }

        const days = [tr('周一'), tr('周二'), tr('周三'), tr('周四'), tr('周五'), tr('周六'), tr('周日')];
        const slots = ['0-4', '4-8', '8-12', '12-18', '18-22', '22-24'];
        const slotRange = [[0, 4], [4, 8], [8, 12], [12, 18], [18, 22], [22, 24]];

        // 先把每个会话按"星期几 + 时段"落格
        const grid = {};
        let max = 0;
        Store.data.sessions.forEach((s) => {
            if (!s.startedAt || s.aborted || !s.minutes) return;
            const d = new Date(s.startedAt);
            // getDay(): 0=周日，转成 0=周一
            const dow = (d.getDay() + 6) % 7;
            const h = d.getHours();
            const si = slotRange.findIndex(([a, b]) => h >= a && h < b);
            if (si < 0) return;
            const k = `${dow}-${si}`;
            grid[k] = (grid[k] || 0) + s.minutes;
            if (grid[k] > max) max = grid[k];
        });

        const data = [];
        for (let x = 0; x < 7; x++) {
            for (let y = 0; y < slots.length; y++) {
                data.push([x, y, grid[`${x}-${y}`] || 0]);
            }
        }

        c.setOption({
            title: { text: tr('一周专注热力'), left: 'center', textStyle: { fontSize: 14, color: T.axisName() } },
            tooltip: { formatter: (p) => tr('{day} {slot}：{n} 分钟', { day: days[p.value[0]], slot: slots[p.value[1]], n: p.value[2] }) },
            grid: { top: 40, bottom: 52, left: 52, right: 16 },
            xAxis: {
                type: 'category',
                data: days,
                axisLabel: { fontSize: 10, color: T.axis() },
                splitArea: { show: true, areaStyle: { color: T.splitArea() } },
            },
            yAxis: {
                type: 'category',
                data: slots,
                axisLabel: { fontSize: 10, color: T.axis() },
                splitArea: { show: true, areaStyle: { color: T.splitArea() } },
            },
            visualMap: {
                min: 0,
                max: max || 1,
                orient: 'horizontal',
                left: 'center',
                bottom: 4,
                itemWidth: 10,
                itemHeight: 60,
                textStyle: { fontSize: 10, color: T.axis() },
                inRange: { color: T.heat() },
            },
            series: [{ type: 'heatmap', data, emphasis: { itemStyle: { shadowBlur: 8 } } }],
        }, true);
    }

    // -----------------------------------------------------------------------
    // 6. 趋势折线（替代写死的 [30,45,20,...]）
    // -----------------------------------------------------------------------
    function renderLine() {
        const c = use('chart-line');
        if (!c) return;

        if (!hasData()) { c.setOption(EMPTY, true); return; }

        const range = Store.statsRange(14);
        c.setOption({
            title: { text: tr('近 14 天趋势'), left: 'center', textStyle: { fontSize: 14, color: T.axisName() } },
            tooltip: { trigger: 'axis', formatter: tr('{b}\n{c} 分钟') },
            grid: { top: 44, left: 44, right: 20, bottom: 40 },
            xAxis: {
                type: 'category',
                boundaryGap: false,
                data: range.map((d) => d.label),
                axisLabel: { fontSize: 10, interval: 1, color: T.axis() },
                axisLine: { lineStyle: { color: T.splitLine() } },
            },
            yAxis: {
                type: 'value',
                axisLabel: { fontSize: 10, color: T.axis() },
                splitLine: { lineStyle: { color: T.splitLine() } },
            },
            series: [{
                type: 'line',
                smooth: true,
                symbolSize: 5,
                data: range.map((d) => d.minutes),
                // 折线用朱砂，因为它现在是最受关注的那张图；靛蓝留给目标虚线做区分
                lineStyle: { color: C.red, width: 2 },
                itemStyle: { color: C.red },
                areaStyle: {
                    color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                        { offset: 0, color: 'rgba(200,75,49,0.28)' },
                        { offset: 1, color: 'rgba(200,75,49,0.02)' },
                    ]),
                },
                markLine: {
                    silent: true,
                    symbol: 'none',
                    lineStyle: { color: C.blue, type: 'dashed', width: 1 },
                    label: { formatter: tr('日目标'), fontSize: 10, color: C.blue },
                    data: [{ yAxis: Store.settings.dailyGoalMin || 120 }],
                },
            }],
        }, true);
    }

    // -----------------------------------------------------------------------
    function renderAll() {
        // 一条记录都没有时，六张「暂无数据」不如一句话。
        // 这里把图表卡片整体收起（CSS 里 .charts-empty 负责），
        // 换成一个空状态卡 —— 顺带避免了在 0 宽容器里 init ECharts。
        const empty = !hasData();
        document.body.classList.toggle('charts-empty', empty);

        if (empty) {
            Object.keys(inst).forEach((k) => {
                try { inst[k].clear(); } catch (_) { }
            });
            return;
        }

        renderPie(); renderRadar(); renderFunnel(); renderPeak(); renderHeatmap(); renderLine();

        // 统一兜住没显式设色的文字（图例、提示框、普通标签）。
        // 放在最后，不会盖掉各图表自己指定过的颜色。
        Object.values(inst).forEach((c) => {
            try { c.setOption({ textStyle: { color: T.axisName() } }); } catch (_) { }
        });
    }

    function resizeAll() {
        // 容器被收起时宽度是 0，resize 进去会得到一条 0px 的图
        if (document.body.classList.contains('charts-empty')) return;
        Object.values(inst).forEach((c) => { try { c.resize(); } catch (_) { } });
    }

    window.addEventListener('resize', resizeAll);
    // 切回看板 tab 时重算尺寸：隐藏状态下初始化的图表宽度会是 0
    document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(resizeAll, 60); });

    // radarDetail 也导出：看板下方那五行「怎么算的」要读同一份口径
    global.Charts = { renderAll, resizeAll, inst, radarDetail };
})(window);
