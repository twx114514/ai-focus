// ===========================================================================
// ics.js —— 把教务系统 / 日历导出的 .ics 文件读成课表
//
// 为什么选 ICS 而不是接教务系统接口：
//
//   武大现在有 whuapi、whu-mcp、几个爬虫，都能自动登录拿课表。但它们全都要求
//   用户把教务系统的账号密码交给这个应用，有的还要过验证码。这是要发给别人
//   用的东西——收密码这件事，省下的是一次粘贴，赔上的是「密码存在哪、谁能
//   看到」的全部责任。而且 whuapi 2020 年后就没再更新，教务系统换到
//   bkxk.whu.edu.cn 之后接口早变了，接上去当天就可能废。
//
//   .ics 是标准格式（RFC 5545），油猴脚本「WHU Schedule Export as iCS」、
//   Google 日历、Outlook 导出的都是这个。它不碰账号、不用网络、教务系统
//   改版也不影响，唯一的要求是用户自己先导出一次。
//
// 解析要处理三件真实存在的事：
//   1. 折行（RFC 5545 规定超过 75 字节要折行，续行以空格开头）
//   2. 时间是 UTC（结尾带 Z），要偏移回北京时间
//   3. 重复规则 RRULE：每周 / 单双周 / 到第几周为止
// ===========================================================================
(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.IcsParse = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    // 和 Store.DEFAULT_SLOTS 保持同一张表（武大作息，13 节）。
    // 这里复制一份而不是去读 Store：解析要是纯函数，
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

    // 星期缩写 → 1..7（周一为 1）
    const WEEKDAY = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 7 };

    const pad = (n) => String(n).padStart(2, '0');

    function toMin(hm) {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || '').trim());
        return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    }

    function hmOf(d) {
        return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    /** 所在周的周一（把时分秒抹掉）。周次计算必须按周一归零，否则跨年那几周会算错 */
    function mondayOf(d) {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        const wd = (x.getDay() + 6) % 7;   // 0 = 周一
        x.setDate(x.getDate() - wd);
        return x;
    }

    /** RFC 5545 折行：以空格或 tab 开头的行是上一行的续 */
    function unfold(text) {
        return String(text || '')
            .replace(/\r\n/g, '\n')
            .replace(/\r/g, '\n')
            .replace(/\n[ \t]/g, '');
    }

    /**
     * 拆一行：`DTSTART;TZID=Asia/Shanghai:20260901T080000`
     *   → { name:'DTSTART', params:{TZID:'Asia/Shanghai'}, value:'20260901T080000' }
     */
    function field(line) {
        const i = line.indexOf(':');
        if (i < 0) return null;
        const head = line.slice(0, i);
        const value = line.slice(i + 1);
        const semi = head.indexOf(';');
        const name = (semi < 0 ? head : head.slice(0, semi)).toUpperCase();
        const params = {};
        if (semi >= 0) {
            head.slice(semi + 1).split(';').forEach((p) => {
                const eq = p.indexOf('=');
                if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1);
            });
        }
        return { name, params, value };
    }

    /** ICS 文本转义：\, \; \n \\ */
    function unescape(v) {
        return String(v == null ? '' : v)
            .replace(/\\n/gi, ' ')
            .replace(/\\,/g, ',')
            .replace(/\\;/g, ';')
            .replace(/\\\\/g, '\\')
            .trim();
    }

    /**
     * 20260901T080000 / 20260901T080000Z / 20260901
     * 注意 UTC 那个 Z：武大教务和 Google 日历导出的时间常常带 Z，
     * 直接当本地时间用会差 8 小时——早八变成前一天半夜
     */
    function parseDate(raw) {
        const s = String(raw || '').trim();
        const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?$/.exec(s);
        if (!m) return null;
        return {
            y: +m[1], mo: +m[2], d: +m[3],
            hh: m[4] ? +m[4] : 0,
            mi: m[5] ? +m[5] : 0,
            utc: m[7] === 'Z',
            allDay: !m[4],
        };
    }

    /**
     * 转成本地 Date。
     *
     * 带 Z 的是 UTC，必须先换算成北京时间再读小时数——不换算的话，
     * 08:00Z 会被当成早八，实际是下午四点，整张课表往前挪 8 小时。
     * 这里用 getUTC* 分量重建，而不是给毫秒加 8 小时：后者只在
     * 本机恰好是东八区时才对，换台机器（改时区、出国）就又错一次。
     */
    function toDate(p) {
        if (!p) return null;
        if (!p.utc) return new Date(p.y, p.mo - 1, p.d, p.hh, p.mi);
        const shifted = new Date(Date.UTC(p.y, p.mo - 1, p.d, p.hh, p.mi) + 8 * 3600 * 1000);
        return new Date(
            shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(),
            shifted.getUTCHours(), shifted.getUTCMinutes()
        );
    }

    /** 时间段 → 节次。取时间最接近的那一节，差太远就不认（返回 null） */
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
        // 25 分钟容差：够跨过大课间，又不至于把 12:15 下课认成 14:05 那节
        return bestDiff <= 25 ? best : null;
    }

    function parseRRule(raw) {
        const out = {};
        String(raw || '').split(';').forEach((kv) => {
            const i = kv.indexOf('=');
            if (i > 0) out[kv.slice(0, i).toUpperCase()] = kv.slice(i + 1);
        });
        return out;
    }

    /** DTSTART 是学期第几周。没有学期起点就算不出来 */
    function weekOf(dt, termStart) {
        if (!dt || !termStart) return null;
        const t0 = new Date(String(termStart) + 'T00:00:00');
        if (!Number.isFinite(t0.getTime())) return null;
        const a = mondayOf(dt).getTime();
        const b = mondayOf(t0).getTime();
        return Math.floor((a - b) / (7 * 86400000)) + 1;
    }

    /**
     * 生成周次字符串，格式和手动导入那条一致：`1-16` / `1-16单` / `1-16双`。
     * 单双周判断靠 DTSTART 落在第几周——没有学期起点就判断不了，
     * 退回「全周都显示」并在 warnings 里说清楚。
     */
    function weeksOf(rrule, dt, termStart, warnings) {
        const every = Number(rrule.INTERVAL || 1);
        const firstKnown = weekOf(dt, termStart);

        const until = rrule.UNTIL ? parseDate(rrule.UNTIL) : null;
        const lastKnown = until ? weekOf(toDate(until), termStart) : null;

        const first = firstKnown || 1;
        // 默认 20 周：武大秋季学期在教务系统里就是排到第 20 周
        const last = (lastKnown && lastKnown >= first) ? Math.min(lastKnown, 30) : 20;

        if (every === 2) {
            if (!firstKnown) {
                warnings.push('单双周没法定位起点（没填学期第一周的周一），先按每周显示');
                return `${first}-${last}`;
            }
            return firstKnown % 2 === 1 ? `${first}-${last}单` : `${first}-${last}双`;
        }
        if (every > 2) {
            warnings.push(`有课程是每 ${every} 周一次，这种间隔无法用周次区间表示，按每周处理`);
            return `${first}-${last}`;
        }
        return `${first}-${last}`;
    }

    /** 从 DESCRIPTION 里抠教师名。不同学校写法差很多，认不出就留空 */
    function teacherOf(desc) {
        const m = /(?:教师|老师|授课教师|任课教师)\s*[:：]\s*([^\n,;，；]{1,20})/.exec(String(desc || ''));
        return m ? m[1].trim() : '';
    }

    /** 一个 VEVENT → 若干门课（BYDAY 写了多个星期就展开成多门） */
    function buildCourses(ev, termStart, slots, warnings) {
        if (!ev.summary) return [];

        const start = toDate(ev.start);
        if (!start || !ev.start || ev.start.allDay) {
            warnings.push(`「${ev.summary}」没有具体上课时间，跳过了`);
            return [];
        }

        const end = toDate(ev.end) || new Date(start.getTime() + 45 * 60000);
        const from = slotOf(hmOf(start), 'start', slots);
        if (!from) {
            warnings.push(`「${ev.summary}」的上课时间 ${hmOf(start)} 对不上任何一节课，跳过了`);
            return [];
        }
        const to = slotOf(hmOf(end), 'end', slots) || from;

        const rrule = ev.rrule || {};
        const weeks = weeksOf(rrule, start, termStart, warnings);

        // BYDAY 优先（有的导出把周二、周四合成一个事件），否则用 DTSTART 自己那天
        const days = String(rrule.BYDAY || '')
            .split(',')
            .map((x) => WEEKDAY[x.trim().slice(0, 2).toUpperCase()])
            .filter(Boolean);

        const wds = days.length ? days : [((start.getDay() + 6) % 7) + 1];

        return wds.map((weekday) => ({
            name: ev.summary.slice(0, 40),
            weekday,
            from,
            to: Math.max(from, to),
            place: (ev.location || '').slice(0, 40),
            teacher: teacherOf(ev.description),
            weeks,
        }));
    }

    /**
     * @param {string} text .ics 文件全文
     * @param {{termStart?: string, slots?: Array}} [opts] termStart 形如 '2026-09-07'
     * @returns {{courses: Array, warnings: string[], events: number}}
     */
    function parseICS(text, opts) {
        const termStart = (opts && opts.termStart) || '';
        const slots = (opts && opts.slots) || SLOTS;
        const warnings = [];
        const courses = [];

        const lines = unfold(text).split('\n');
        let cur = null;
        let events = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;

            if (/^BEGIN:VEVENT$/i.test(line)) { cur = {}; events += 1; continue; }
            if (/^END:VEVENT$/i.test(line)) {
                if (cur) {
                    buildCourses(cur, termStart, slots, warnings).forEach((c) => courses.push(c));
                }
                cur = null;
                continue;
            }
            if (!cur) continue;

            const f = field(line);
            if (!f) continue;
            switch (f.name) {
                case 'SUMMARY': cur.summary = unescape(f.value); break;
                case 'LOCATION': cur.location = unescape(f.value); break;
                case 'DESCRIPTION': cur.description = unescape(f.value); break;
                case 'DTSTART': cur.start = parseDate(f.value); break;
                case 'DTEND': cur.end = parseDate(f.value); break;
                case 'RRULE': cur.rrule = parseRRule(f.value); break;
                default: break;
            }
        }

        // 同一门课在导出里常常出现多次（一次正课一次实验），按内容去重。
        // 不去重的话课表格子里会叠出两层字，看起来像重影
        const seen = new Set();
        const unique = courses.filter((c) => {
            const k = `${c.name}|${c.weekday}|${c.from}|${c.to}|${c.weeks}`;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });

        return { courses: unique, warnings, events };
    }

    return { parseICS, parseDate, toDate, slotOf, weeksOf, mondayOf, unfold, SLOTS };
});
