// ===========================================================================
// ttparse.js —— 把「从教务系统里直接复制出来的原始文本」读成课表
//
// 为什么要有这个文件：
//
//   main.js 里原来那个 parseTimetable() 只认一种格式——
//   课程名,星期,开始节,结束节,地点,教师,周次。
//   这是「已经人工整理好」的表。可用户从教务系统复制出来的东西不是这样：
//
//     高等数学(上)		[01-16周][星期一][第1-2节][文理学部教三楼201]	张伟
//
//   或者整页课表复制出来是一张网格。要求用户把 10 门课 × 7 个字段手工
//   重排一遍，工作量比直接在应用里手填还大——那这个功能就等于不存在。
//
//   所以这里不按固定列序解析，而是「在一行里找语义」：
//   星期长什么样、节次长什么样、周次长什么样，找到就挖掉，剩下的当课名。
//   列序错了不影响，因为根本没用到列序。
//
// 三条降级路线（按可靠性从高到低）：
//   1. 网格：能认出表头（一行里 ≥3 个星期），就按行列还原单元格
//   2. 行内：一行里同时有星期和节次，直接成条
//   3. 汇总：连续几行拼成一块（课名\n地点\n教师\n周一第1-2节 这种竖排）
//   三条都不成的行，不静默丢弃，放进 failed 交给界面显示，
//   让用户自己看一眼是哪里不对——宽容解析一定会认错，认错必须看得见。
// ===========================================================================
(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.TtParse = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    const WD_CN = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
    const WD_EN = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };

    // 默认节次表，和 Store.DEFAULT_SLOTS 一致。解析器保持纯函数，
    // 验证脚本才能不起窗口直接跑
    const SLOTS = [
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

    /** 时间点 → 节次。容差 25 分钟，够跨大课间 */
    function slotOf(hm, mode, slots) {
        const list = slots || SLOTS;
        const t = toMin(hm);
        if (t == null) return null;
        const key = mode === 'end' ? 'end' : 'start';
        let best = null;
        let bestDiff = Infinity;
        list.forEach((s) => {
            const d = Math.abs(toMin(s[key]) - t);
            if (d < bestDiff) { bestDiff = d; best = s.no; }
        });
        return bestDiff <= 25 ? best : null;
    }

    // -----------------------------------------------------------------------
    // 归一化
    //
    // 教务系统里拷出来的字，全角数字（１－２节）、全角括号（单）、
    // 各种连接号（－–—～）混着来。不先统一，后面每个正则都要写两套，
    // 而且总有漏的写法。统一一次，后面只认半角。
    // -----------------------------------------------------------------------
    function normalize(raw) {
        let s = String(raw == null ? '' : raw);
        s = s.replace(/\r\n?/g, '\n');
        // 全角数字 ０-９ 与全角字母
        s = s.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g,
            (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
        // 全角括号、逗号、分号、冒号
        s = s.replace(/\uFF08/g, '(').replace(/\uFF09/g, ')')
            .replace(/\uFF0C/g, ',').replace(/\uFF1B/g, ';').replace(/\uFF1A/g, ':');
        // 全角空格
        s = s.replace(/\u3000/g, ' ');
        // 零宽字符与 BOM：从网页复制时经常夹带，肉眼不可见但会让匹配失败
        s = s.replace(/[\u200B-\u200D\uFEFF]/g, '');
        // 连接号统一成 -
        s = s.replace(/[－–—−~～]/g, '-');
        return s;
    }

    // -----------------------------------------------------------------------
    // 各要素识别
    //
    // 每个 find* 都返回 { 值..., at, len }，at/len 用来把命中的片段从行里
    // 挖掉——挖掉之后剩下的才是课名。挖除顺序很重要：
    //   先挖「周次」（1-16周 带"周"字，最不容易误认）
    //   再挖「时间」（带冒号，不会误认）
    //   最后挖「节次」（裸数字区间最危险，必须等前两个都挖完）
    // -----------------------------------------------------------------------

    function findWeekday(s) {
        let m = /(?:周|星期|礼拜)\s*([一二三四五六日天])/.exec(s);
        if (m) return { wd: WD_CN[m[1]], at: m.index, len: m[0].length };
        m = /(?:周|星期|礼拜)\s*([1-7])(?!\d)/.exec(s);
        if (m) return { wd: Number(m[1]), at: m.index, len: m[0].length };
        m = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/i.exec(s);
        if (m) return { wd: WD_EN[m[1].toLowerCase()], at: m.index, len: m[0].length };
        return null;
    }

    /** 一行里所有的星期（表头检测用） */
    function allWeekdays(s) {
        const out = [];
        const re = /(?:周|星期|礼拜)\s*([一二三四五六日天1-7])(?!\d)/g;
        let m;
        while ((m = re.exec(s)) !== null) {
            const v = WD_CN[m[1]] || Number(m[1]);
            if (v >= 1 && v <= 7) out.push(v);
        }
        return out;
    }

    function findWeeks(s) {
        // 1-16周 / 01-16周 / 第1-16周 / 1-16周(单) / 1~16周 双周
        let m = /第?\s*(\d{1,2})\s*-+\s*(\d{1,2})\s*周\s*[（(]?\s*(单|双)?\s*[)）]?\s*(单|双)?/.exec(s);
        if (m) {
            const tail = m[3] || m[4] || '';
            return { weeks: `${Number(m[1])}-${Number(m[2])}${tail}`, at: m.index, len: m[0].length };
        }
        // 第3周 / 3周(单)
        m = /第?\s*(\d{1,2})\s*周\s*[（(]?\s*(单|双)\s*[)）]?/.exec(s);
        if (m) return { weeks: `${Number(m[1])}${m[2]}`, at: m.index, len: m[0].length };
        // 单周 / 双周 单独出现，没有区间
        m = /(单|双)\s*周/.exec(s);
        if (m) return { weeks: m[1], at: m.index, len: m[0].length };
        return null;
    }

    function findTimeRange(s, slots) {
        const m = /(\d{1,2}):(\d{2})\s*-+\s*(\d{1,2}):(\d{2})/.exec(s);
        if (!m) return null;
        const a = slotOf(`${m[1]}:${m[2]}`, 'start', slots);
        const b = slotOf(`${m[3]}:${m[4]}`, 'end', slots);
        if (!a) return null;
        return { from: a, to: b || a, at: m.index, len: m[0].length };
    }

    /**
     * 节次。按可靠性排：带"节"字的 > 带"第"字的 > 裸区间。
     * 裸区间放最后并且限定 1..20——不然教室号 "201" 和年份 "2026" 都会被吃进来。
     */
    function findSlots(s) {
        // 第1-2节 / 1-2节 / 第1至2节
        let m = /第?\s*(\d{1,2})\s*(?:-+|至|到)\s*(\d{1,2})\s*节/.exec(s);
        if (m) return { from: Number(m[1]), to: Number(m[2]), at: m.index, len: m[0].length };

        // 第1、2、3节 / 第1,2节 —— 取首尾
        m = /第?\s*(\d{1,2}(?:\s*[,、]\s*\d{1,2})+)\s*节/.exec(s);
        if (m) {
            const nums = m[1].split(/[,、]/).map((x) => Number(x.trim())).filter((x) => x > 0);
            if (nums.length) {
                const a = Math.min.apply(null, nums);
                const b = Math.max.apply(null, nums);
                return { from: a, to: b, at: m.index, len: m[0].length };
            }
        }

        // 第3节 / 3节
        m = /第\s*(\d{1,2})\s*节/.exec(s);
        if (m) return { from: Number(m[1]), to: Number(m[1]), at: m.index, len: m[0].length };
        m = /(\d{1,2})\s*节/.exec(s);
        if (m) return { from: Number(m[1]), to: Number(m[1]), at: m.index, len: m[0].length };

        return null;
    }

    /** 裸区间 1-2：只在行里已经确认是课表行（有星期）时才用 */
    function findBareRange(s) {
        const re = /(?<!\d)(\d{1,2})\s*-+\s*(\d{1,2})(?!\d)/g;
        let m;
        while ((m = re.exec(s)) !== null) {
            const a = Number(m[1]);
            const b = Number(m[2]);
            if (a >= 1 && b <= 20 && a <= b) return { from: a, to: b, at: m.index, len: m[0].length };
        }
        return null;
    }

    /** 从 s 里挖掉 [at, at+len)，用空格补位，保持其余片段位置不乱 */
    function cut(s, hit) {
        if (!hit) return s;
        return s.slice(0, hit.at) + ' ' + s.slice(hit.at + hit.len);
    }

    /** 清掉挖空后留下的空括号、连续标点、首尾空白 */
    function tidy(s) {
        let out = String(s || '');
        // 只剩空壳的方括号（里面的周次/星期/节次被挖走了）直接删掉
        for (let i = 0; i < 3; i++) out = out.replace(/[\[(【]\s*[\])】]/g, ' ');
        // 带内容的方括号只是标签容器，去壳留字
        out = out.replace(/[\[【]\s*([^\[\]【】]{1,30})\s*[\]】]/g, '$1');
        return out
            .replace(/[^\S\t]{2,}/g, ' ')      // 压空格，但绝不碰 tab——tab 是列分隔符
            .replace(/[\s]*[|、,;]+[\s]*(?=[|、,;])/g, ' ')
            .replace(/^[\s\-|、,;:]+|[\s\-|、,;:]+$/g, '')
            .trim();
    }

    // -----------------------------------------------------------------------
    // 字段分类：剩下的文本里哪段是课名、哪段是地点、哪段是教师
    //
    // 这里必然有猜错的。所以只给"不影响课表显示"的三个字段做猜测
    // （地点、教师、周次），课名和星期节次认错会直接导致格子错位，
    // 那两个字段的识别做得保守一些。
    // -----------------------------------------------------------------------
    // 教室写法比想象中杂：教三201、教三楼108、文理学部教三楼201、外语楼201、1区101。
    // 「教」后面常常是中文数字（教三），不是阿拉伯数字——只写 教\d 会把武大
    // 最常见的写法整片漏掉
    const PLACE_HINT = /(楼|室|馆|厅|场|中心|基地|机房|栋|校区|号|教[一二三四五六七八九十\d]|[一二三四五六七八九十\d]区)/;
    const NAME_HINT = /(学|论|程|原理|设计|技术|基础|导论|思想|理论|分析|实验|实践|英语|数学|物理|化学|体育|写作|概论)/;

    function looksPlace(f) {
        if (f.length > 30) return false;
        if (!/[\dA-Za-z]/.test(f)) return false;
        return PLACE_HINT.test(f);
    }

    function looksTeacher(f) {
        if (!/^[\u4e00-\u9fa5]{2,4}$/.test(f)) return false;
        if (NAME_HINT.test(f)) return false;
        return true;
    }

    function splitFields(s) {
        return String(s || '')
            .split(/\t+|\s{2,}|[|]+|[,;]+/)
            .map((x) => x.trim())
            .filter(Boolean);
    }

    /** 从若干文本碎片里凑出一门课 */
    function build(frags, wd, from, to, weeks) {
        let fields = [];
        frags.forEach((f) => splitFields(f).forEach((x) => fields.push(x)));
        if (!fields.length) return null;

        // 整段没有分隔符、但中间有单个空格（"信号与系统 教二210 陈刚"）。
        // 中文课名里几乎不出现空格，所以这里按空格再切一次是安全的
        if (fields.length === 1 && /\s/.test(fields[0]) && fields[0].length >= 6) {
            const more = fields[0].split(/\s+/).filter(Boolean);
            if (more.length >= 2) fields = more;
        }

        // 只剩一段：它就是课名，不再猜地点和教师。
        // 单段文本判「像不像人名」太容易误伤——「线性代数」四个汉字会被当成人名，
        // 于是整门课没了名字
        if (fields.length === 1) {
            return {
                name: fields[0].slice(0, 40),
                weekday: wd,
                from: Math.max(1, from || 1),
                to: Math.max(1, to || from || 1),
                place: '',
                teacher: '',
                weeks: String(weeks || '').slice(0, 40),
            };
        }

        const places = [];
        const teachers = [];
        const names = [];
        fields.forEach((f, idx) => {
            if (looksPlace(f)) places.push(f);
            // 第一位永远是课名，不参与教师判定
            else if (idx > 0 && looksTeacher(f)) teachers.push(f);
            else names.push(f);
        });

        // 课名：优先带课程关键词的，否则取最长的那段
        let name = '';
        const hinted = names.filter((f) => NAME_HINT.test(f));
        const pool = hinted.length ? hinted : names;
        pool.forEach((f) => { if (f.length > name.length) name = f; });
        if (!name && places.length) name = places.shift();
        if (!name) return null;

        // 地点：取最长的地点样字段
        let place = '';
        places.forEach((f) => { if (f.length > place.length) place = f; });

        // 教师：取最后一个像人名的（教师通常排在最后）
        const teacher = teachers.length ? teachers[teachers.length - 1] : '';

        return {
            name: name.slice(0, 40),
            weekday: wd,
            from: Math.max(1, from || 1),
            to: Math.max(1, to || from || 1),
            place: place.slice(0, 40),
            teacher: teacher.slice(0, 20),
            weeks: String(weeks || '').slice(0, 40),
        };
    }

    // -----------------------------------------------------------------------
    // 单行分析
    // -----------------------------------------------------------------------
    function dissect(line, opts) {
        const slots = (opts && opts.slots) || SLOTS;
        let s = line;
        const out = { wd: null, from: null, to: null, weeks: '', rest: '' };

        const w = findWeeks(s);
        if (w) { out.weeks = w.weeks; s = cut(s, w); }

        const t = findTimeRange(s, slots);
        if (t) { out.from = t.from; out.to = t.to; s = cut(s, t); }

        if (out.from == null) {
            const sl = findSlots(s);
            if (sl) { out.from = sl.from; out.to = sl.to; s = cut(s, sl); }
        }

        const d = findWeekday(s);
        if (d) { out.wd = d.wd; s = cut(s, d); }

        // 裸区间（1-2）只在已经有星期的前提下才敢用，
        // 否则一行 "教三201-202" 也会被当成第 201 到 202 节
        if (out.from == null && out.wd) {
            const br = findBareRange(s);
            if (br) { out.from = br.from; out.to = br.to; s = cut(s, br); }
        }

        out.rest = tidy(s);
        return out;
    }

    // -----------------------------------------------------------------------
    // 网格模式：整页课表复制出来是一张表
    //
    // 关键是先认表头（一行里 ≥3 个星期），有了表头才知道第几列是周几。
    // 表头之后，含节次的行是"行头"，它下面那些不含节次的行是同一行的续行
    // ——单元格里的课名、地点、教师被换行切碎了，得按 tab 位置拼回去。
    // -----------------------------------------------------------------------
    function findHeader(lines) {
        for (let i = 0; i < Math.min(lines.length, 6); i++) {
            const wds = allWeekdays(lines[i]);
            if (wds.length >= 3) return i;
        }
        return -1;
    }

    function parseGrid(lines, hi, opts) {
        const courses = [];
        const failed = [];
        const headerCells = lines[hi].split('\t');

        // 第几列 → 周几
        const colWd = [];
        headerCells.forEach((cell, idx) => {
            const d = findWeekday(cell);
            if (d) colWd[idx] = d.wd;
        });
        if (!Object.keys(colWd).length) return { courses, failed };

        // 把「含节次的行」当行头，行头到下个行头之间按 tab 位置合并
        let rowSlot = null;
        let acc = null;       // 当前行的单元格累积
        const width = Math.max(headerCells.length, 1);

        const flush = () => {
            if (!acc || !rowSlot) return;
            Object.keys(colWd).forEach((k) => {
                const idx = Number(k);
                const text = String(acc[idx] || '').trim();
                if (!text) return;
                const d = dissect(text, opts);
                const c = build([d.rest], colWd[idx], rowSlot.from, rowSlot.to, d.weeks);
                if (c) courses.push(c);
                else failed.push(text);
            });
        };

        for (let i = hi + 1; i < lines.length; i++) {
            const raw = lines[i];
            if (!raw || !raw.replace(/\s/g, '')) continue;

            // 注意：这里**不能** trim 整行。行首的空 tab 代表"这一列是空的"，
            // 一旦连它一起 trim 掉，后面所有格子整体左移一格，周三的课会跑到周二。
            const cells = raw.split('\t').map((x) => x.trim());

            // 节次通常在左边第一列（有的学校把上课时间也塞在同一列）
            let slotHit = null;
            let slotCol = -1;
            for (let k = 0; k < Math.min(2, cells.length); k++) {
                if (!cells[k]) continue;
                const h = findSlots(cells[k]) || findTimeRange(cells[k], (opts || {}).slots);
                if (h) { slotHit = h; slotCol = k; break; }
            }
            // 左边没有，就整行找一次（复制成"一行一门课"的表格）
            if (!slotHit) {
                const joined = cells.filter(Boolean).join(' ');
                const h = findSlots(joined) || findTimeRange(joined, (opts || {}).slots);
                if (h) { slotHit = h; slotCol = -1; }
            }

            if (slotHit) {
                flush();
                acc = new Array(width).fill('');
                rowSlot = slotHit;
                cells.forEach((cell, idx) => {
                    if (!cell || idx === slotCol) return;
                    acc[idx] = cell;
                });
            } else {
                if (!acc) acc = new Array(width).fill('');
                cells.forEach((cell, idx) => {
                    if (!cell) return;
                    // 用 tab 拼，不用空格——空格拼完就再也分不出哪段是课名、哪段是地点
                    acc[idx] = acc[idx] ? acc[idx] + '\t' + cell : cell;
                });
            }
        }
        flush();

        return { courses, failed };
    }

    // -----------------------------------------------------------------------
    // 松散模式：不是整张表，而是一行一门课（或者一门课竖着排几行）
    //
    // 分组的办法不是"攒够一门就切"，而是先找锚点：
    //   「带星期或节次的行」就是一门课的开始。
    // 然后按位置归属——
    //   第一个锚之前的行 → 归第一个锚（课名常常写在时间上面）
    //   锚之后、下一个锚之前的行 → 归这个锚（地点、教师常常写在时间下面）
    //
    // 为什么不用"离哪个锚更近就归谁"：真实数据里一门课是
    //     线性代数 / 星期二第5-6节 / 教三楼108 / 赵敏
    // 「赵敏」离下一门课的时间行只隔一行，按距离会挂到下一门课上去。
    // 而"锚之后全归它"是符合课表书写习惯的：时间行之后紧接着的就是这门课的信息。
    // -----------------------------------------------------------------------
    function parseLoose(lines, opts) {
        const courses = [];
        const failed = [];

        const isNoise = (line) =>
            /^[-=_*~\s]+$/.test(line) ||
            (/^(课程|节次|时间|星期|周次|备注|上课时间|上课地点|教师|任课教师)\b/.test(line) &&
                !findWeekday(line));

        const clean = lines.filter((x) => x && !isNoise(x));

        const groups = [];      // [{ texts: [...] }]
        let pending = [];       // 还没归属的行
        let cur = null;

        clean.forEach((line) => {
            const d = dissect(line, opts);
            const isAnchor = d.wd != null || d.from != null;

            if (isAnchor) {
                cur = { texts: pending.concat([line]), extra: 0 };
                pending = [];
                groups.push(cur);
                return;
            }

            if (!cur) { pending.push(line); return; }

            // 锚之后只收「地点 / 教师」这类信息行，以及紧跟锚的第一行。
            //
            // 不加这个限制会出事：一门课排成
            //     线性代数 / 星期二第5-6节 / 教三楼108 / 赵敏
            //     概率论与数理统计 / 星期四第1-2节 / 教二楼210
            // 「概率论与数理统计」写在它自己的时间行**上面**，如果无脑往当前组塞，
            // 它会被当成「线性代数」的别名，第二门课整门消失。
            const rest = d.rest;
            const looksInfo = !!rest && (looksPlace(rest) || looksTeacher(rest));

            if (cur.extra < 1 || looksInfo) {
                cur.texts.push(line);
                cur.extra += 1;
            } else {
                pending.push(line);
            }
        });

        // 从头到尾没出现过锚点的行，全是废行，如实上报
        pending.forEach((x) => failed.push(x));

        groups.forEach((g) => {
            let wd = null;
            let from = null;
            let to = null;
            let weeks = '';
            const frags = [];

            g.texts.forEach((line) => {
                const d = dissect(line, opts);
                if (wd == null && d.wd != null) wd = d.wd;
                if (from == null && d.from != null) { from = d.from; to = d.to; }
                if (!weeks && d.weeks) weeks = d.weeks;
                if (d.rest) frags.push(d.rest);
            });

            if (wd == null || from == null) {
                g.texts.forEach((x) => failed.push(x));
                return;
            }

            const c = build(frags, wd, from, to, weeks);
            if (c) courses.push(c);
            else g.texts.forEach((x) => failed.push(x));
        });

        return { courses, failed };
    }

    /**
     * @param {string} text 从教务系统复制出来的任意文本
     * @param {{slots?: Array}} [opts]
     * @returns {{courses: Array, failed: string[], mode: string}}
     */
    function parse(text, opts) {
        const rawLines = normalize(text).split('\n');
        const lines = rawLines.map((x) => x.trim());

        const hi = findHeader(lines);
        if (hi >= 0) {
            // 网格模式必须吃未 trim 的行：行首的 tab 是列位置的一部分
            const g = parseGrid(rawLines, hi, opts);
            // 网格没能还原出课，退回松散模式（可能表头认错了）
            if (g.courses.length) {
                return { courses: dedupe(g.courses), failed: g.failed, mode: 'grid' };
            }
        }

        const loose = parseLoose(lines.filter(Boolean), opts);
        return { courses: dedupe(loose.courses), failed: loose.failed, mode: 'line' };
    }

    /** 同一门课重复出现的（矩阵里同一格被复制两次、导出重复）只留一条 */
    function dedupe(list) {
        const seen = new Set();
        return list.filter((c) => {
            const k = [c.name, c.weekday, c.from, c.to, c.weeks].join('|');
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
    }

    return { parse, normalize, dissect, findWeekday, findSlots, findWeeks, splitFields, SLOTS };
});
