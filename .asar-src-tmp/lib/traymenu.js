// ===========================================================================
// 托盘菜单的样子 —— 只算「该显示哪些项、哪些能点」，不碰 Electron
//
// 托盘菜单里最要紧的是两件事：
//   1. 现在到底在不在入定（不然用户看着「开始入定」不敢点，怕开第二场）
//   2. 「结束本场」在没入定时必须是灰的，不能点了没反应
//
// 这两条都是纯逻辑，所以抽出来单独测。主进程只负责把返回的数组丢给
// Menu.buildFromTemplate，并在 click 里调对应的动作。
// ===========================================================================

function normState(st) {
    const s = st || {};
    return {
        focusing: !!s.focusing,
        paused: !!s.paused,
        task: String(s.task || '').slice(0, 40),
        left: String(s.left || '').slice(0, 12),
    };
}

// 托盘菜单也要跟界面语言走：英文界面里右键托盘冒出一串中文很奇怪。
// 主进程拿不到 Store（数据在渲染进程的 localStorage），所以由页面把语言推过来
const WORDS = {
    'zh-CN': {
        idle: '未开始入定', paused: '已暂停', focusing: '专注中', left: '剩 ',
        show: '显示主窗口', resume: '继续', pause: '暂停', start: '开始入定',
        end: '结束本场入定', quit: '退出', tip: '珞珈 · 专注',
    },
    'en-US': {
        idle: 'Not focusing', paused: 'Paused', focusing: 'Focusing', left: 'left ',
        show: 'Show window', resume: 'Resume', pause: 'Pause', start: 'Start a session',
        end: 'End this session', quit: 'Quit', tip: 'Luojia Focus',
    },
};

function words(lang) {
    return WORDS[lang === 'en-US' ? 'en-US' : 'zh-CN'];
}

/** 菜单首行那行灰字：现在在不在入定、还剩多久 */
function statusText(st, lang) {
    const s = normState(st);
    const w = words(lang);
    if (!s.focusing) return w.idle;
    const t = s.task ? ` · ${s.task}` : '';
    if (s.paused) return `${w.paused}${t}`;
    return `${w.focusing}${t}${s.left ? ' · ' + w.left + s.left : ''}`;
}

/**
 * @param {object} state 渲染层报上来的专注状态
 * @param {{show:Function, toggle:Function, end:Function, quit:Function}} act
 * @returns {Array} Menu.buildFromTemplate 的模板
 */
function template(state, act, lang) {
    const s = normState(state);
    const a = act || {};
    const w = words(lang);
    return [
        { label: statusText(s, lang), enabled: false },
        { type: 'separator' },
        { label: w.show, click: a.show },
        {
            // 没在入定 = 开始一场（会打开窗口让你先确认时长）；
            // 在入定 = 暂停 / 继续
            label: s.focusing ? (s.paused ? w.resume : w.pause) : w.start,
            click: a.toggle,
        },
        {
            label: w.end,
            enabled: s.focusing,
            click: a.end,
        },
        { type: 'separator' },
        { label: w.quit, click: a.quit },
    ];
}

module.exports = { template, statusText, words };
