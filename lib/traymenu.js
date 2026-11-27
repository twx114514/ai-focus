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

/** 菜单首行那行灰字：现在在不在入定、还剩多久 */
function statusText(st) {
    const s = normState(st);
    if (!s.focusing) return '未开始入定';
    const t = s.task ? ` · ${s.task}` : '';
    if (s.paused) return `已暂停${t}`;
    return `专注中${t}${s.left ? ' · 剩 ' + s.left : ''}`;
}

/**
 * @param {object} state 渲染层报上来的专注状态
 * @param {{show:Function, toggle:Function, end:Function, quit:Function}} act
 * @returns {Array} Menu.buildFromTemplate 的模板
 */
function template(state, act) {
    const s = normState(state);
    const a = act || {};
    return [
        { label: statusText(s), enabled: false },
        { type: 'separator' },
        { label: '显示主窗口', click: a.show },
        {
            // 没在入定 = 开始一场（会打开窗口让你先确认时长）；
            // 在入定 = 暂停 / 继续
            label: s.focusing ? (s.paused ? '继续' : '暂停') : '开始入定',
            click: a.toggle,
        },
        {
            label: '结束本场入定',
            enabled: s.focusing,
            click: a.end,
        },
        { type: 'separator' },
        { label: '退出', click: a.quit },
    ];
}

module.exports = { template, statusText };
