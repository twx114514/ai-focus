// ===========================================================================
// 界面语言（2026-12-01）
//
// 为什么 key 直接用中文原文，不用 nav.focus 这种语义键：
//   这个应用只有一份中文原文，而且中文原文就在代码里。用原文当键，
//   改一句中文就是改一个键，字典跟着改一行，不存在"键改了值没改"的错位；
//   也不用维护一张 300 多行的映射表。代价是同词多义只能选一个译法，
//   对这个体量的界面可以接受——真撞上了再拆成 data-i18n 显式键。
//
// 翻译分三层，从硬到软：
//   1. t()：动态拼接的文案（"已加入日程：12月3日"），必须显式调，能处理插值
//   2. data-i18n：需要指定译法的元素，优先级最高
//   3. 文本节点兜底：整段文字和字典里的某条完全一样就替换。
//      混在 <b> 之间的散句靠它，静态页面靠它，动态插入的固定短句也靠它
//
// 切语言用整页 reload：界面上有几十处在闭包里存了字符串、有正在跑的定时器，
// 原地重画要么漏、要么把计时打断。reload 一次 200 毫秒，换的是确定性。
// ===========================================================================
(function () {
    'use strict';

    const LANGS = [
        { id: 'zh-CN', name: '简体中文' },
        { id: 'en-US', name: 'English' },
    ];
    const SUPPORTED = LANGS.map((x) => x.id);

    // 英语词典由 js/lang/en-US.js 先加载，挂到 window.I18N_EN
    const DICTS = {
        'en-US': (typeof window !== 'undefined' && window.I18N_EN) || {},
    };

    let lang = 'zh-CN';
    let applying = false;
    let lastRun = 0;
    let pending = null;

    const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

    function current() { return lang; }
    function isEnglish() { return lang === 'en-US'; }

    /**
     * 取词。查不到就原样返回中文——这是刻意的：
     * 漏翻的地方露出中文，比露出 nav.focus 这种键名好排查得多
     * @param {string} key 中文原文
     * @param {Object} [vars] 插值，写 {n: 3}
     */
    function t(key, vars) {
        const raw = key == null ? '' : String(key);
        const table = DICTS[lang];
        let out = (table && table[norm(raw)] != null) ? table[norm(raw)] : raw;
        if (vars) {
            out = out.replace(/\{(\w+)\}/g, (m, name) => (vars[name] != null ? String(vars[name]) : m));
        }
        return out;
    }

    /** 属性上也能翻：title / placeholder / aria-label / alt */
    const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];

    function applyAttrs(scope) {
        const list = scope.querySelectorAll('[title], [placeholder], [aria-label], [alt]');
        list.forEach((el) => {
            ATTRS.forEach((a) => {
                if (!el.hasAttribute(a)) return;
                const v = el.getAttribute(a);
                const key = norm(v);
                const table = DICTS[lang];
                if (table && table[key] != null && table[key] !== v) el.setAttribute(a, table[key]);
            });
        });
    }

    /** 显式键：<span data-i18n="保存">保存</span> */
    function applyKeys(scope) {
        scope.querySelectorAll('[data-i18n]').forEach((el) => {
            const k = el.getAttribute('data-i18n');
            if (!k) return;
            const next = t(k);
            if (el.textContent !== next) el.textContent = next;
        });
    }

    /**
     * 文本节点兜底：整段和字典某条完全一致才换。
     *
     * 只做"整段匹配"、不做"句内替换"，是因为后者会把
     * "已载入 3 首 · 点这里换一批"这种半句翻掉，剩下半句留着中文，
     * 变成中英夹花——那比全中文还难读。这类拼接文案必须走 t()。
     */
    function applyTextNodes(scope) {
        const table = DICTS[lang];
        if (!table) return;
        const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                const p = node.parentNode;
                if (!p) return NodeFilter.FILTER_REJECT;
                const tag = (p.nodeName || '').toUpperCase();
                if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA') {
                    return NodeFilter.FILTER_REJECT;
                }
                // 已经有 data-i18n 的交给上一道，别翻两遍
                if (p.hasAttribute && p.hasAttribute('data-i18n')) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            },
        });
        const hits = [];
        let n;
        while ((n = walker.nextNode())) {
            const key = norm(n.nodeValue);
            if (!key) continue;
            if (table[key] == null) continue;
            if (table[key] === key) continue;
            hits.push([n, table[key]]);
        }
        hits.forEach(([node, val]) => { node.nodeValue = val; });
    }

    /**
     * 把一片 DOM 翻一遍。
     * @param {Element|Document} [root]
     * @param {boolean} [force] 跳过节流（切语言时用）
     */
    function apply(root, force) {
        if (lang === 'zh-CN') return;      // 中文是原文，什么都不做
        const scope = root || document.body;
        if (!scope) return;
        const now = Date.now();
        if (!force && now - lastRun < 250) {
            // 节流不能"直接丢掉"。丢掉的那次往往正是最后一批插入的文案
            // （renderAll 紧跟在 init 之后跑，正好落在窗口里），
            // 结果是界面一半英文一半中文，而且不会自己好
            if (!pending) {
                pending = setTimeout(() => {
                    pending = null;
                    apply(document.body, true);
                }, 260);
            }
            return;
        }
        lastRun = now;

        applying = true;
        try {
            applyKeys(scope);
            applyAttrs(scope);
            applyTextNodes(scope);
            if (scope === document.body && document.title) {
                const t0 = norm(document.title);
                const table = DICTS[lang];
                if (table && table[t0] != null) document.title = table[t0];
            }
        } finally {
            applying = false;
        }
    }

    /**
     * 起一个观察器，把后来插进来的固定短句也翻掉。
     *
     * 它不负责拼接文案（那些走 t()），只负责"动态渲染里复用了字典里的原句"
     * 这一类——比如分组标题、按钮文案、空状态提示。没有它，切到英文之后
     * 随便点一下界面就会冒出中文块。
     */
    let observer = null;
    function watch() {
        if (observer || lang === 'zh-CN' || typeof MutationObserver === 'undefined') return;
        observer = new MutationObserver(() => {
            if (applying) return;
            apply(document.body, false);
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    function setLang(next, opts) {
        const id = SUPPORTED.indexOf(next) === -1 ? 'zh-CN' : next;
        if (window.Store && Store.settings) {
            Store.settings.lang = id;
            Store.save();
        }
        lang = id;
        document.documentElement.setAttribute('lang', id);
        // 下拉跟着走：不 reload 的那条路径（测试、以后的即时切换）也要对得上
        const sel = document.getElementById('set-lang');
        if (sel) sel.value = id;
        // 托盘菜单也要换
        if (window.host && typeof window.host.setLang === 'function') {
            try { window.host.setLang(id); } catch (e) { }
        }
        if (id === 'zh-CN') {
            // 回中文只能靠重载：已经翻成英文的文本节点没有留底
            if (!(opts && opts.noReload)) location.reload();
            return;
        }
        apply(document.body, true);
        watch();
        if (!(opts && opts.noReload)) location.reload();
    }

    function init() {
        const saved = (window.Store && Store.settings && Store.settings.lang) || 'zh-CN';
        lang = SUPPORTED.indexOf(saved) === -1 ? 'zh-CN' : saved;
        document.documentElement.setAttribute('lang', lang);
        if (lang !== 'zh-CN') {
            apply(document.body, true);
            watch();
        }
    }

    window.I18N = {
        LANGS, SUPPORTED,
        t, apply, setLang, init,
        current, isEnglish,
    };
})();
