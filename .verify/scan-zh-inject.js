// 注入到渲染进程里跑：扫一遍当前可见 DOM，返回所有含汉字的文本/属性。
// 单独放一个文件，是为了避开「模板字符串里再套正则」的转义坑——
// 在 .js 文件里写的 /\u4e00-\u9fa5/ 就是它本身，不用数几层反斜杠。
(function () {
    const CJK = /[\u4e00-\u9fa5]/;
    const out = [];

    function desc(el) {
        if (!el || !el.tagName) return '?';
        const id = el.id ? '#' + el.id : '';
        const cls = (typeof el.className === 'string' && el.className)
            ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
            : '';
        return el.tagName.toLowerCase() + id + cls;
    }

    function push(kind, el, text) {
        const t = String(text || '').replace(/\s+/g, ' ').trim();
        if (!t || !CJK.test(t)) return;
        out.push(kind + '\t' + desc(el) + '\t' + t);
    }

    function visible(el) {
        if (!el) return false;
        const s = getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden';
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
        const p = n.parentElement;
        if (!p) continue;
        const tag = p.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style' || tag === 'noscript') continue;
        if (!visible(p)) continue;
        push('text', p, n.nodeValue);
    }

    document.querySelectorAll('[placeholder],[title],[aria-label]').forEach(function (el) {
        if (!visible(el)) return;
        ['placeholder', 'title', 'aria-label'].forEach(function (a) {
            const v = el.getAttribute(a);
            if (v) push(a, el, v);
        });
    });

    document.querySelectorAll('option').forEach(function (o) {
        push('option', o.parentElement || o, o.textContent);
    });

    return out;
})()
