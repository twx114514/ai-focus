// ===========================================================================
// 预加载脚本（Preload）—— 主进程和页面之间的"传达室"
//
// 页面（渲染进程）不能直接 require('electron')，因为 nodeIntegration 是关的。
// 想在页面里跟主进程说话，必须经过这里，由 contextBridge 递一个口子出去。
// ===========================================================================

const { contextBridge, ipcRenderer, webUtils } = require('electron');

// 只递出去四个方法。
// 千万不要写 exposeInMainWorld('ipc', ipcRenderer) ——
// 那等于把整个通信通道交给页面，页面就能调用主进程的任何能力，比泄露 Key 更糟。
contextBridge.exposeInMainWorld('ai', {
    /**
     * 调用大模型
     * @param {Array<{role: string, content: string}>} messages
     * @returns {Promise<string>} 模型返回的文本
     */
    chat: (messages) => ipcRenderer.invoke('ai:chat', messages),

    /** 查询当前状态：mode / providerId / model / hasKey / source，永远拿不到 Key 本身 */
    status: () => ipcRenderer.invoke('ai:status'),

    /** 可选的大模型厂商列表（智谱 / DeepSeek / Kimi / 通义 / 硅基流动 / 本地 Ollama / 自定义） */
    providers: () => ipcRenderer.invoke('ai:providers'),

    /**
     * 切换厂商或模型
     * @param {string} id      厂商 id
     * @param {string} [model] 模型名，留空用该厂商默认
     * @param {string} [baseUrl] 只有 id 为 'custom' 时必填
     */
    setProvider: (id, model, baseUrl) => ipcRenderer.invoke('ai:set-provider', id, model, baseUrl),

    /** 保存用户自己填的 Key（加密存盘，成功返回 {ok:true}） */
    saveKey: (key, providerId) => ipcRenderer.invoke('ai:save-key', key, providerId),

    /** 清除已保存的 Key（默认清当前厂商的） */
    clearKey: (providerId) => ipcRenderer.invoke('ai:clear-key', providerId),
});

// 读本地文件：给「长文速读」用。
// 页面拿不到任意路径，只有两条路：弹窗选（pick）、或者把文件拖进来（pathOf）。
// 不提供「列目录」，所以这个口子开不出扫盘能力
contextBridge.exposeInMainWorld('doc', {
    /** 弹系统文件对话框，返回 { canceled, file? } */
    pick: () => ipcRenderer.invoke('doc:pick'),

    /** 读并解析，返回 { ok, kind, text | dataUrl, message? } */
    read: (filePath) => ipcRenderer.invoke('doc:read', filePath),

    /**
     * 拖进来的 File → 磁盘路径。
     * Electron 32 起 File.path 被移除（它会泄露真实路径），官方替代是
     * webUtils.getPathForFile。File 对象不离开页面，只有路径字符串过去
     */
    pathOf: (file) => {
        try { return webUtils.getPathForFile(file) || ''; } catch (e) { return ''; }
    },
});

// 系统能力：只读，不含任何输入内容
contextBridge.exposeInMainWorld('system', {
    /** 距离上一次键鼠操作过去了多少秒。只返回数字，不返回按了什么 */
    idle: () => ipcRenderer.invoke('system:idle'),
});

// 网页哨兵：浏览器扩展推过来的网页信息
contextBridge.exposeInMainWorld('webSentinel', {    /** 取今天的全部上报（最多 2000 条；应用关掉再开也在，按天存盘） */
    recent: () => ipcRenderer.invoke('web:recent'),

    /**
     * 订阅新上报。返回一个取消订阅函数，页面卸载时调用，避免回调越挂越多
     * @param {(item: object) => void} cb
     */
    onReport: (cb) => {
        const handler = (_event, item) => cb(item);
        ipcRenderer.on('web:report', handler);
        return () => ipcRenderer.removeListener('web:report', handler);
    },

    /** 接收端是否起来了。端口被占用时 ok=false，界面要提示 */
    status: () => ipcRenderer.invoke('web:status'),

    /** 订阅端口状态变化（启动失败发生在窗口创建之前，所以两边都要有） */
    onStatus: (cb) => {
        const handler = (_event, st) => cb(st);
        ipcRenderer.on('web:status', handler);
        return () => ipcRenderer.removeListener('web:status', handler);
    },

    /** 开关「用 AI 判断认不出的站点」。Key 在主进程，这里只递一个布尔 */
    setAiClassify: (on) => ipcRenderer.invoke('web:ai', !!on),

    /**
     * 告诉主进程「现在是否在入定」。
     *
     * 只有 true 期间，扩展推过来的东西才会被收下；暂停和结束都会关掉。
     * 不关的话，装一次扩展就等于让它全天记录你上过哪些网站——
     * 那不是专注助手该知道的事
     * @param {boolean} on
     */
    setFocus: (on) => ipcRenderer.invoke('web:focus', !!on),

    /**
     * 订阅「当前标签页是什么」的心跳（30 秒一条，只进内存、不落盘）。
     * 分心判定靠它把「打开 Edge」写成「Edge · bilibili.com」
     * @param {(p: {host: string, title: string, category: string, at: number}) => void} cb
     */
    onPresence: (cb) => {
        const handler = (_event, p) => cb(p);
        ipcRenderer.on('web:presence', handler);
        return () => ipcRenderer.removeListener('web:presence', handler);
    },

    /** 查 AI 判定的现状：开关、有没有可用 Key、缓存了多少个域名 */
    aiStatus: () => ipcRenderer.invoke('web:ai-status'),

    /**
     * 订阅 AI 判定结果。主进程回填完今天的记录后发出来，
     * 界面据此把对应的 neutral 行改成学习/娱乐
     * @param {(payload: {host: string, category: 'work'|'play'}) => void} cb
     */
    onClassified: (cb) => {
        const handler = (_event, p) => cb(p);
        ipcRenderer.on('web:classified', handler);
        return () => ipcRenderer.removeListener('web:classified', handler);
    },
});

// 宿主能力：快捷键、常亮、自启、防截屏、系统主题、电源事件。
// 全部是"页面自己做不到"的事，方法名和返回结构都尽量直白，
// 失败时返回 {ok:false, reason}，不抛异常——抛了页面还得包 try/catch
contextBridge.exposeInMainWorld('host', {
    /** 两个全局快捷键注册成功没有：{focus, break} */
    shortcutStatus: () => ipcRenderer.invoke('host:shortcut-status'),

    /** 订阅 Ctrl+Alt+F（开始/暂停）。返回取消订阅函数 */
    onHotkeyFocus: (cb) => {
        const handler = () => cb();
        ipcRenderer.on('host:hotkey-focus', handler);
        return () => ipcRenderer.removeListener('host:hotkey-focus', handler);
    },

    /** 订阅 Ctrl+Alt+B（开始休息） */
    onHotkeyBreak: (cb) => {
        const handler = () => cb();
        ipcRenderer.on('host:hotkey-break', handler);
        return () => ipcRenderer.removeListener('host:hotkey-break', handler);
    },

    /** 专注期间阻止熄屏：setAwake(true) 开，setAwake(false) 关 */
    setAwake: (on) => ipcRenderer.invoke('host:awake', !!on),

    /** 开机自启：读状态 / 写状态。开发模式下返回 {ok:false, reason:'dev'} */
    autostartStatus: () => ipcRenderer.invoke('host:autostart-status'),
    setAutostart: (on) => ipcRenderer.invoke('host:autostart', !!on),

    /** 防截屏：开启后截图/录屏里这个窗口是黑的 */
    setContentProtection: (on) => ipcRenderer.invoke('host:protect', !!on),

    /**
     * 自定义背景图。图片文件在 userData 里，页面只拿 dataURL：
     *   getWallpaper()   启动时取回上次选的那张，没有则 dataUrl=null
     *   pickWallpaper()  开系统文件框选一张，缩到 1920 宽后存下
     *   clearWallpaper() 删掉，回到纯色纸面
     */
    getWallpaper: () => ipcRenderer.invoke('host:wallpaper-get'),
    pickWallpaper: () => ipcRenderer.invoke('host:wallpaper-pick'),
    clearWallpaper: () => ipcRenderer.invoke('host:wallpaper-clear'),

    /**
     * 「关于」：版本号、数据目录、Electron 版本。
     * 交付给别人时，第一个问题就是「数据存在哪、怎么备份」，
     * 这个路径只有主进程知道
     */
    about: () => ipcRenderer.invoke('host:about'),

    /** 在资源管理器里打开数据目录（备份 = 把这个文件夹拷走） */
    openDataDir: () => ipcRenderer.invoke('host:open-data-dir'),

    /**
     * 彻底退出。
     *
     * 页面里的按钮不能直接 window.close()：那个走的是窗口的 close 事件，
     * 而 close 被「收进托盘」接管了——点了没反应。必须让主进程置 isQuitting
     * 再 app.quit()，才走得干净（注销快捷键、关端口、冲盘）
     */
    quit: () => ipcRenderer.invoke('host:quit'),

    /** 只收起窗口，不退出。点 × 时选「后台运行」走这条 */
    hide: () => ipcRenderer.invoke('host:hide'),

    /** 把界面语言告诉主进程：托盘菜单要跟着换文案 */
    setLang: (lang) => ipcRenderer.invoke('host:set-lang', String(lang || 'zh-CN')),

    /**
     * 订阅「用户点了窗口 ×」。
     *
     * 主进程拦下了真正的关闭，让页面来决定：后台运行还是退出。
     * 返回取消订阅函数，页面卸载时调用
     */
    onAskClose: (cb) => {
        const handler = () => cb();
        ipcRenderer.on('host:ask-close', handler);
        return () => ipcRenderer.removeListener('host:ask-close', handler);
    },

    /** 系统当前是不是深色 */
    systemTheme: () => ipcRenderer.invoke('host:system-theme'),

    /** 订阅系统深浅色变化（用户在外面切了 Windows 主题） */
    onSystemTheme: (cb) => {
        const handler = (_e, st) => cb(st);
        ipcRenderer.on('host:system-theme', handler);
        return () => ipcRenderer.removeListener('host:system-theme', handler);
    },

    /** 订阅「拔掉电源」事件。只通知，不读电量百分比——Electron 没有这个接口 */
    onBattery: (cb) => {
        const handler = () => cb();
        ipcRenderer.on('host:on-battery', handler);
        return () => ipcRenderer.removeListener('host:on-battery', handler);
    },

    /** 任务栏闪烁：setFlash(true) 一直闪到窗口获得焦点 */
    setFlash: (on) => ipcRenderer.invoke('host:flash', !!on),

    /** 把窗口叫到前面并停掉闪烁（点系统通知时用） */
    focusWindow: () => ipcRenderer.invoke('host:focus-window'),

    /**
     * 问一次「这个软件算什么用途」。
     *
     * 只发产品名 / 厂商 / 文件描述，不发窗口标题——标题里有文件名和聊天对象名。
     * 主进程只可能回 study 或 null：娱乐那条线由关键词表把关，
     * 模型不被允许把东西判成 fun（那会进分心次数，等于扣分）。
     *
     * @param {{product: string, company?: string, desc?: string}} p
     * 返回 fun 只代表「模型觉得像娱乐」，页面会写成标注，不据此扣分。
     * @returns {Promise<{category: 'study'|'fun'|null, cached?: boolean, reason?: string}>}
     */
    classifyApp: (p) => ipcRenderer.invoke('app:ai-classify', p || {}),

    /**
     * 用系统默认浏览器打开白名单页面（目前只有教务：key='edu'）。
     * 这里传的是 key，不是网址——网址留在主进程，页面拿不到，
     * 也就不存在「渲染层被注入后开任意网页」这条路
     * @param {'edu'} key
     * @returns {Promise<{ok: boolean, url?: string, reason?: string}>}
     */
    openUrl: (key) => ipcRenderer.invoke('host:open-url', key),

    /**
     * 扩展目录。'open' 在资源管理器里打开，'copy' 把路径写进剪贴板。
     * 返回 { ok, dir, copied?, reason? } —— 页面拿不到「任意目录」，
     * 这里只有扩展这一个固定路径
     * @param {'open'|'copy'} action
     */
    extPath: (action) => ipcRenderer.invoke('host:ext-path', action),

    /**
     * 把「这一场入定的状态」告诉主进程，托盘菜单靠它决定显示什么。
     *
     * 只传文字和布尔，不传任务内容以外的东西：
     *   { focusing: boolean, paused: boolean, task: string, left: string }
     * left 是形如 "12:34" 的剩余时间，托盘 tooltip 用它。
     */
    setFocusState: (st) => ipcRenderer.invoke('host:focus-state', st || {}),

    /** 订阅托盘里的「开始 / 暂停 / 继续」 */
    onTrayToggle: (cb) => {
        const handler = () => cb();
        ipcRenderer.on('tray:toggle', handler);
        return () => ipcRenderer.removeListener('tray:toggle', handler);
    },

    /** 订阅托盘里的「结束本场入定」 */
    onTrayEnd: (cb) => {
        const handler = () => cb();
        ipcRenderer.on('tray:end', handler);
        return () => ipcRenderer.removeListener('tray:end', handler);
    },
});

// 前台窗口：每 2 秒一个样本，只有"进程名 + 窗口标题"，没有内容、没有按键。
// 只在专注期间由页面开启，停止时立刻杀掉采样子进程。
contextBridge.exposeInMainWorld('foreground', {
    start: () => ipcRenderer.invoke('fg:start'),
    stop: () => ipcRenderer.invoke('fg:stop'),
    status: () => ipcRenderer.invoke('fg:status'),

    /** 订阅样本。返回取消订阅函数，和 webSentinel.onReport 同一种写法 */
    onSample: (cb) => {
        const handler = (_event, s) => cb(s);
        ipcRenderer.on('fg:sample', handler);
        return () => ipcRenderer.removeListener('fg:sample', handler);
    },
});
