// ===========================================================================
// 应用识别规则 —— 把"进程名 + 窗口标题"翻译成"你在干什么"
//
// 这份表决定了注意力报告里最有用的一句话能不能写出来：
// "今天 6 次分心，5 次去了 B 站" 比 "今天 6 次分心" 有用十倍。
//
// 两条原则：
//   1. 宁可判 unknown，不要硬猜。判错比不判更伤信任——
//      把"B站看电路课"记成娱乐，用户看到报告第一反应就是卸载。
//   2. 浏览器单独处理。同一个 msedge.exe，可能在看论文也可能在刷视频，
//      只能靠标题里的站点关键字判断，判断不出来就老实说不知道。
//
// 双导出：浏览器里当普通 script 用（window.AppRules），
// 验证脚本里 require 用（module.exports）。同一份规则，不分叉。
// ===========================================================================

(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.AppRules = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {

    // 进程名匹配用：全部小写，去掉 .exe 后再比
    const FUN_APPS = [
        'bilibili', '哔哩哔哩', 'douyin', '抖音', 'kuaishou', '快手',
        'iqiyi', '爱奇艺', 'youku', '优酷', 'qqlive', 'tencentvideo', 'mgtv',
        'netease', 'cloudmusic', 'spotify', 'kugou', 'kuwo',
        'steam', 'wegame', 'epicgames', 'battle.net', 'minecraft',
    ];

    const SOCIAL_APPS = [
        'wechat', 'weixin', 'wecom', 'wxwork', 'qq', 'tim', 'telegram',
        'discord', 'feishu', 'lark', 'dingtalk', 'dingtalk',
    ];

    const STUDY_APPS = [
        'winword', 'word', 'excel', 'powerpnt', 'powerpoint', 'onenote',
        'acrobat', 'acrord32', 'sumatrapdf', 'foxitreader', 'zotero', 'mendeley',
        'code', 'pycharm64', 'idea64', 'clion64', 'webstorm64', 'sublime_text',
        'matlab', 'origin', 'origin64', 'chemdraw', 'multisim', 'proteus',
        'ltspice', 'keil', 'arduino', 'quartus', 'vivado', 'altium',
        'texstudio', 'texworks', 'winedt', 'obsidian', 'typora', 'notion',
        'notepad', 'notepad++', 'xmind', 'anki', 'eudic', 'youdao',
    ];

    const BROWSERS = [
        'chrome', 'msedge', 'firefox', 'opera', 'brave', 'vivaldi',
        '360se', '360chrome', 'qqbrowser', 'sogouexplorer', 'liebao',
    ];

    // -----------------------------------------------------------------------
    // 第三层：可执行文件的版本信息
    //
    // 2026-11-25 加。用户问「应用能不能也用 AI 辅助分类」，结论是不该先用 AI：
    // 每个 exe 里本来就带着 ProductName / FileDescription / CompanyName，
    // Windows 自带，离线，读一次 5ms。WPS、Outlook、Foxit 不用猜，读出来就是名字。
    //
    // 规则表只覆盖约 80 个进程名，而一台电脑装着几十种软件。之前表外的全部落进
    // other＝不记：WPS 写作业、Outlook 收邮件、Origin 画图，全是盲区。这一层补它。
    //
    // 三条自我约束：
    //   1. 只判 study 和 fun，不判 social。social 在 monitor 里是计数的——
    //      用 Outlook 收学校邮件、用飞书开组会，被判成「社交分心」会让人当场卸载。
    //      邮件、会议、办公沟通多数是正事，宁可不记。
    //   2. 只放「一出现就能定性」的产品名，不放 video / player / editor 这类泛词。
    //   3. 必须只命中一类。命中两类说明信息不足，退回 other 比猜更安全。
    //      例子：'EA Origin'（游戏平台）和 'OriginLab'（科学绘图）都含 origin，
    //      所以表里只写 originlab，不写 origin。
    // -----------------------------------------------------------------------
    const META_FUN = [
        'bilibili', '哔哩哔哩', 'douyin', '抖音', 'kuaishou', '快手',
        'iqiyi', '爱奇艺', 'youku', '优酷', 'tencent video', '腾讯视频',
        'mgtv', '芒果', 'netflix', 'potplayer', 'vlc media', 'kmplayer',
        'mpc-hc', 'gom player', 'qqmusic', 'qq音乐', 'cloudmusic', '网易云音乐',
        'kugou', '酷狗', 'kuwo', '酷我', 'spotify', 'steam', 'epic games',
        'wegame', 'battle.net', '暴雪', 'genshin', '原神', 'honkai', '崩坏',
        'minecraft', '我的世界',
    ];

    const META_SOCIAL = [
        'wechat', '微信', 'telegram', 'discord',
    ];

    const META_STUDY = [
        'wps', 'office', 'libreoffice', 'openoffice', 'onlyoffice',
        'acrobat', 'foxit', 'sumatrapdf', 'pdf-xchange',
        'zotero', 'mendeley', 'endnote', 'citavi', 'marginnote',
        'visual studio', 'pycharm', 'intellij', 'eclipse', 'android studio',
        'matlab', 'multisim', 'proteus', 'ltspice', 'altium', 'quartus',
        'vivado', 'keil', 'arduino', 'labview', 'autocad', 'solidworks',
        'catia', 'ansys', 'originlab',
        'obsidian', 'typora', 'notion', 'xmind', 'anki', 'evernote',
        'latex', 'texlive', 'miktex', 'overleaf', 'mathematica',
    ];

    // 浏览器窗口标题里的站点特征。命中即分类
    const TITLE_FUN = [
        'bilibili', '哔哩哔哩', 'b站', '抖音', 'douyin', '快手', 'kuaishou',
        'youtube', 'iqiyi', '爱奇艺', 'youku', '优酷', '腾讯视频', '芒果tv',
        '微博', 'weibo', '小红书', 'xiaohongshu', '知乎', 'zhihu',
        '贴吧', 'tieba', '斗鱼', '虎牙', 'huya', 'douyu', 'twitch',
        'steam', '游戏', '直播',
    ];

    const TITLE_STUDY = [
        'pdf', '论文', '课程', '课件', '讲义', '习题', '题解', '考试',
        'documentation', '文档', 'api reference', 'stack overflow',
        'github', 'gitee', '学习通', '中国大学mooc', 'icourse', 'mooc',
        '知网', 'cnki', '万方', '维普', 'ieee', 'springer', 'sciencedirect',
        '电大', '超星', '尔雅', '雨课堂',
    ];

    // 显示名：报告里出现"bilibili"很奇怪，出现"B站"才像人话
    const LABELS = {
        bilibili: 'B站', douyin: '抖音', kuaishou: '快手',
        iqiyi: '爱奇艺', youku: '优酷', qqlive: '腾讯视频',
        msedge: 'Edge', chrome: 'Chrome', firefox: 'Firefox',
        wechat: '微信', weixin: '微信', wecom: '企业微信', qq: 'QQ', tim: 'TIM',
        winword: 'Word', excel: 'Excel', powerpnt: 'PPT', onenote: 'OneNote',
        acrobat: 'Acrobat', sumatrapdf: 'PDF 阅读器', zotero: 'Zotero',
        code: 'VS Code', pycharm64: 'PyCharm', idea64: 'IDEA', clion64: 'CLion',
        matlab: 'MATLAB', multisim: 'Multisim', proteus: 'Proteus',
        ltspice: 'LTspice', keil: 'Keil', arduino: 'Arduino IDE',
        explorer: '资源管理器', steam: 'Steam', cloudmusic: '网易云音乐',
        netease: '网易云音乐', notepad: '记事本',
    };

    // -----------------------------------------------------------------------
    // 「在哪」的名字
    //
    // 分心记录里写「切到 Chrome（15 秒）」，用户看了还得自己想「我刚才在哪个网站」——
    // 那正是这条记录该替他记住的事。既然窗口标题里写着站名、扩展报着域名，
    // 就不该只停在进程名这一层。
    //
    // 两张表分开写，不是懒：
    //   TITLE_FUN 是用来判断「算不算分心」的，宁可宽（「直播」「游戏」这种词也算）；
    //   SITE_TITLE 是用来起名字的，必须窄——把「直播」当年站名，
    //   记录就会写成「在 Chrome 看 直播」，比不写还糟。
    // -----------------------------------------------------------------------

    /** 域名 → 站名。查不到返回空串，由调用方决定退回域名还是不用 */
    const HOST_NAMES = {
        'bilibili.com': 'B站', 'b23.tv': 'B站', 'bili2233.cn': 'B站',
        'douyin.com': '抖音', 'kuaishou.com': '快手',
        'youtube.com': 'YouTube', 'youtu.be': 'YouTube',
        'iqiyi.com': '爱奇艺', 'youku.com': '优酷',
        'v.qq.com': '腾讯视频', 'mgtv.com': '芒果TV',
        'weibo.com': '微博', 'weibo.cn': '微博',
        'xiaohongshu.com': '小红书', 'xhslink.com': '小红书',
        'zhihu.com': '知乎', 'tieba.baidu.com': '贴吧', 'douban.com': '豆瓣',
        'douyu.com': '斗鱼', 'huya.com': '虎牙', 'twitch.tv': 'Twitch',
        'netflix.com': 'Netflix', 'disneyplus.com': 'Disney+',
        'steamcommunity.com': 'Steam', 'store.steampowered.com': 'Steam',
        'github.com': 'GitHub', 'gitee.com': 'Gitee',
        'stackoverflow.com': 'Stack Overflow',
        'chatgpt.com': 'ChatGPT', 'claude.ai': 'Claude',
        'music.163.com': '网易云音乐', 'qq.com': '腾讯网',
        'mp.weixin.qq.com': '微信公众号',
        'mooc1.chaoxing.com': '学习通', 'icourse163.org': '中国大学MOOC',
        'cnki.net': '知网', 'wanfangdata.com.cn': '万方', 'cqvip.com': '维普',
        'coursera.org': 'Coursera', 'wikipedia.org': '维基百科',
    };

    /** 窗口标题里的站名特征 → 显示名。比 TITLE_FUN 窄，只放能当名字的词 */
    const SITE_TITLE = [
        [['bilibili', '哔哩哔哩', 'b站'], 'B站'],
        [['douyin', '抖音'], '抖音'],
        [['kuaishou', '快手'], '快手'],
        [['youtube'], 'YouTube'],
        [['iqiyi', '爱奇艺'], '爱奇艺'],
        [['youku', '优酷'], '优酷'],
        [['腾讯视频'], '腾讯视频'],
        [['芒果tv'], '芒果TV'],
        [['weibo', '微博'], '微博'],
        [['xiaohongshu', '小红书'], '小红书'],
        [['zhihu', '知乎'], '知乎'],
        [['tieba', '贴吧'], '贴吧'],
        [['douban', '豆瓣'], '豆瓣'],
        [['douyu', '斗鱼'], '斗鱼'],
        [['huya', '虎牙'], '虎牙'],
        [['twitch'], 'Twitch'],
        [['netflix'], 'Netflix'],
        [['steam'], 'Steam'],
        [['github'], 'GitHub'],
        [['gitee'], 'Gitee'],
        [['stack overflow'], 'Stack Overflow'],
        [['知网', 'cnki'], '知网'],
        [['学习通', '超星'], '学习通'],
        [['中国大学mooc', 'icourse'], '中国大学MOOC'],
        [['chatgpt'], 'ChatGPT'],
        [['kimi'], 'Kimi'],
        [['claude'], 'Claude'],
    ];

    // 浏览器挂在自己标题后面的程序名。不清掉，记录就成了
    // 「在 Chrome 看 某某视频 - Google Chrome」，一半是废话
    const BROWSER_SUFFIX = /\s*[-–—|]\s*(google chrome|microsoft[®\s]*edge|mozilla firefox|360安全浏览器|360极速浏览器|qq浏览器|搜狗高速浏览器|brave|vivaldi|opera|chromium)\s*$/i;

    /**
     * 站名 → 用途。
     *
     * 为什么需要它：认出了站名却不定分类，等于白认。原来窗口标题里认出
     * 「B站」只写了 site，category 还是 categorize() 的结论——而它只认
     * TITLE_FUN 关键词表，长尾标题（视频名里没有「bilibili」三个字的那种）
     * 就落在 browser（中性、60 秒、不计数）。用户看到的是
     * 「明明在看 B 站，分心次数不涨」，而换一个浏览器、扩展心跳回来了，
     * 又突然开始记——同一个行为两种结果，全靠心跳碰运气。
     *
     * 分类跟 TITLE_FUN / TITLE_STUDY 保持一致，不另立一套口径
     */
    const SITE_CATEGORY = {
        'B站': 'fun', '抖音': 'fun', '快手': 'fun', 'YouTube': 'fun',
        '爱奇艺': 'fun', '优酷': 'fun', '腾讯视频': 'fun', '芒果TV': 'fun',
        '微博': 'fun', '小红书': 'fun', '知乎': 'fun', '贴吧': 'fun',
        '豆瓣': 'fun', '斗鱼': 'fun', '虎牙': 'fun', 'Twitch': 'fun',
        'Netflix': 'fun', 'Steam': 'fun',
        'GitHub': 'study', 'Gitee': 'study', 'Stack Overflow': 'study',
        '知网': 'study', '学习通': 'study', '中国大学MOOC': 'study',
        'ChatGPT': 'study', 'Kimi': 'study', 'Claude': 'study',
    };

    /** 站名 → 'fun' | 'study'，认不出返回 ''（不猜） */
    function siteCategory(name) {
        return SITE_CATEGORY[String(name || '').trim()] || '';
    }

    // 浏览器自己填的占位标题，不含任何信息
    const JUNK_TITLE = /^(新标签页|新建标签页|无标题|new tab|newtab|about:blank|untitled|loading)/i;

    /**
     * 域名换成站名。
     *
     * @param {string} host 形如 `space.bilibili.com`
     * @returns {string} 认得出返回「B站」这类名字，认不出返回 ''
     */
    function siteName(host) {
        const h = String(host || '').toLowerCase().trim().replace(/^www\./, '');
        if (!h) return '';
        if (HOST_NAMES[h]) return HOST_NAMES[h];
        // 子域名归主站：space.bilibili.com → B站。
        // 按 key 长度从长到短试，否则 news.qq.com 会先被 qq.com 抢走
        const keys = Object.keys(HOST_NAMES).sort((a, b) => b.length - a.length);
        for (let i = 0; i < keys.length; i++) {
            if (h.length > keys[i].length && h.endsWith('.' + keys[i])) return HOST_NAMES[keys[i]];
        }
        return '';
    }

    /**
     * 从窗口标题里认站名。
     *
     * @param {string} title 形如 `【某某】 - 哔哩哔哩 - Google Chrome`
     * @returns {string} 认得出返回站名，认不出返回 ''
     */
    function siteTitle(title) {
        const t = String(title || '').toLowerCase();
        if (!t) return '';
        for (let i = 0; i < SITE_TITLE.length; i++) {
            const keys = SITE_TITLE[i][0];
            for (let j = 0; j < keys.length; j++) {
                if (t.indexOf(keys[j]) >= 0) return SITE_TITLE[i][1];
            }
        }
        return '';
    }

    /**
     * 窗口标题清理成「这一页叫什么」。站名认不出时用。
     *
     * @param {string} title
     * @returns {string} 占位标题（新标签页之类）返回 ''，因为那不算一页
     */
    function pageTitle(title) {
        let t = String(title || '').trim();
        if (!t) return '';
        t = t.replace(BROWSER_SUFFIX, '')
            .replace(/\s+[-–—]\s+\d+\s+tabs?$/i, '')
            .replace(/\s+(and|和)\s+\d+\s+more\s+pages?$/i, '')
            .trim();
        if (!t || JUNK_TITLE.test(t)) return '';
        return t;
    }

    /**
     * 心跳里的「页面标题」和当前窗口标题对不对得上。
     *
     * 为什么需要这一步：扩展只在切标签时报一次，而 MV3 的 service worker
     * 空闲 30 秒就被回收，切走的那一下不一定报得出来（chrome.alarms 最小也是
     * 30 秒）。所以 presence 里可能还留着上一个站的记录，桌面端拿它去判，
     * 就会变成「我在查单词，它却说我刚从 B站走神」。
     *
     * 用「包含」不用相等：窗口标题是「页面标题 - Google Chrome」，
     * 页面标题本身还可能被浏览器截断。取前 10 个字比对够稳，
     * 少一边（扩展没给标题/取不到窗口标题）就不拦，沿用旧行为。
     */
    function webMatchesTitle(siteTitle, winTitle) {
        const a = String(siteTitle || '').trim();
        const b = String(winTitle || '').trim();
        if (!a || !b) return true;
        return b.indexOf(a.slice(0, 10)) >= 0;
    }

    /**
     * 窗口标题里有没有这个站。
     *
     * 「连续刷」提醒的最后一道闸：扩展的报告是延迟送达的，送到时人可能
     * 已经在查单词。词典页的标题里当然没有「B站」——据此就不弹。
     *
     * @returns {boolean|null} true 有 / false 明确没有 / null 判断不了（标题为空）
     */
    function titleMentionsSite(title, host) {
        const t = String(title || '').trim();
        if (!t) return null;           // 没标题 = 不知道，不能当「不在」

        const name = siteName(host);

        // 标题里认出了某个站。认出的是别的站（知乎、词典……），就说明不是它；
        // 认出同一个站（哔哩哔哩 → B站）当然算在
        const named = siteTitle(t);
        if (named) return !name || named === name;

        // 标题里没写成任何已知站名时，退到字面比对
        const lower = t.toLowerCase();
        if (name && t.indexOf(name) >= 0) return true;

        const h = String(host || '').toLowerCase().trim().replace(/^www\./, '');
        if (h && lower.indexOf(h) >= 0) return true;

        // 域名首段也算——「哔哩哔哩」和「bilibili」两种写法都有人用。
        // 短于 4 个字符的不比（qq、tim 这类会撞得离谱）
        const head = h.split('.')[0];
        if (head && head.length >= 4 && lower.indexOf(head) >= 0) return true;

        return false;
    }

    function norm(s) {
        return String(s || '').toLowerCase().replace(/\.exe$/, '').trim();
    }

    // 短词（qq、tim、ad…）必须精确匹配，否则 "qqbrowser" 会被当成 QQ，
    // "wordpad" 会被当成 Word，误判比不判更伤信任
    function hit(list, app) {
        return list.some((k) => (k.length <= 3 ? app === k : app === k || app.indexOf(k) >= 0));
    }

    function titleHit(list, title) {
        const t = String(title || '').toLowerCase();
        if (!t) return false;
        return list.some((k) => t.indexOf(k) >= 0);
    }

    /**
     * 版本信息判定。
     *
     * @param {{product?:string, desc?:string, company?:string}|null} meta
     * @returns {'fun'|'social'|'study'|null} null = 判不出来，交给调用方退回 other
     */
    function metaVerdict(meta) {
        if (!meta) return null;
        const s = [meta.product, meta.desc, meta.company]
            .filter(Boolean).join(' ').toLowerCase();
        if (!s) return null;

        const f = META_FUN.some((k) => s.indexOf(k) >= 0);
        const so = META_SOCIAL.some((k) => s.indexOf(k) >= 0);
        const st = META_STUDY.some((k) => s.indexOf(k) >= 0);

        // 两类以上 = 信息冲突，不猜
        const n = (f ? 1 : 0) + (so ? 1 : 0) + (st ? 1 : 0);
        if (n !== 1) return null;

        if (f) return 'fun';
        if (so) return 'social';
        return 'study';
    }

    /**
     * @param {string} app 进程名
     * @param {string} [title] 窗口标题
     * @param {{product?:string, desc?:string, company?:string}} [meta] 版本信息（第三层兜底）
     * @returns {'fun'|'social'|'study'|'browser'|'other'|'unknown'}
     */
    function categorize(app, title, meta) {
        const a = norm(app);
        if (!a) return 'unknown';

        const isBrowser = hit(BROWSERS, a);
        if (isBrowser) {
            // 浏览器必须看标题，否则"Edge 开了两小时"既可能是论文也可能是短视频。
            // 浏览器不看版本信息：所有浏览器都是浏览器，元数据给不出用途
            if (titleHit(TITLE_FUN, title)) return 'fun';
            if (titleHit(TITLE_STUDY, title)) return 'study';
            return 'browser';
        }

        if (hit(FUN_APPS, a)) return 'fun';
        if (hit(SOCIAL_APPS, a)) return 'social';
        if (hit(STUDY_APPS, a)) return 'study';

        // 自己（应用本身）不算分心，单独归 other
        if (a === 'ai-focus' || a === 'electron') return 'other';

        // 规则表没覆盖 → 看 exe 自带的版本信息。读不到 meta 就还是 other
        const mv = metaVerdict(meta);
        if (mv) return mv;

        return 'other';
    }

    /**
     * 报告里显示的名字。
     *
     * @param {string} app 进程名
     * @param {{product?:string, desc?:string}} [meta] 版本信息。
     *   没有中文名、也不在 LABELS 里的长尾软件，用产品名比用进程名像人话：
     *   「在 wps 里」不如「在 WPS Office 里」。不传就退回进程名，行为与旧版一致。
     */
    function label(app, meta) {
        const a = norm(app);
        if (!a) return '未知程序';
        if (LABELS[a]) return LABELS[a];
        if (meta) {
            const nice = String(meta.product || meta.desc || '').trim();
            // 产品名有时是一整句系统描述（'Microsoft® Windows® Operating System'），
            // 截断到 32 字，再长就把报告挤变形了
            if (nice && nice.length >= 2) return nice.slice(0, 32);
        }
        return app;
    }

    /**
     * 这个进程是不是浏览器。
     *
     * 单独导出是给 monitor 用的：同一个 msedge.exe，光看进程名只能记成
     * 「打开 Edge」；浏览器 + 装了网页哨兵时，才有办法说清是在看论文还是刷视频。
     */
    function isBrowser(app) {
        return hit(BROWSERS, norm(app));
    }

    const CATEGORY_NAMES = {
        fun: '娱乐',
        social: '社交',
        study: '学习',
        browser: '浏览器',
        other: '其他',
        unknown: '未知',
    };

    return {
        categorize, label, isBrowser, metaVerdict, CATEGORY_NAMES,
        siteName, siteTitle, siteCategory, pageTitle, webMatchesTitle, titleMentionsSite,
        FUN_APPS, SOCIAL_APPS, STUDY_APPS, BROWSERS,
        META_FUN, META_SOCIAL, META_STUDY,
    };
});
