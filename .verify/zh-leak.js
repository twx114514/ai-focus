// 找出「源码里裸奔的中文界面文案」。
//
// 为什么不再用截图：截图只能看到当前页签、当前数据状态、当前语言分支。
// 上一轮我凭截图和 commit 消息认为 AI 面板已经翻好了，实际 js/ai-panel.js
// 一条都没翻——一打开就是「已连接 智谱 GLM · glm-4-flash」。
//
// 判定规则刻意做得很土：一行里去干净注释，如果还含汉字、且这一行没有 T(，
// 就算可疑。好处是不会误伤、不需要理解语法；代价是跨行模板字符串分辨不了，
// 所以要配合白名单人工确认一遍。宁可多报，不要漏报。
const fs = require('fs');
const path = require('path');

// 这些不算「漏翻」：
//   console.*  —— 日志，用户看不到
//   数据字面量 —— 厂商名、课程示例，渲染时用 T() 再翻，源码里必须留原文
const SKIP_LINE = /^\s*console\.(warn|log|error|info)\(/;

function scanFile(file, allow) {
    // 行尾必须先归一。Windows 检出（core.autocrlf=true）拿到的是 CRLF，
    // 而下面 /\/\/.*$/ 的 $ 在无 /m 时断言「字符串结尾」——行尾留着 \r，
    // $ 就落不到，整行注释剥不掉，于是每一条中文注释都被报成漏翻。
    // 1.2.0 时工作区恰好是 LF，换机器/重新 checkout 之后就成了假红。
    const src = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
    const lines = src.split('\n');
    const hits = [];
    let inBlock = false;

    lines.forEach((raw, idx) => {
        let l = raw;

        // 跨行块注释：进来之后一跳到底
        if (inBlock) {
            const end = l.indexOf('*/');
            if (end < 0) return;
            inBlock = false;
            l = l.slice(end + 2);
        }

        // 单行块注释：/** ... */ 要连头带尾一起切掉（只切前半截会把尾部的字留下）
        const bi = l.indexOf('/*');
        if (bi >= 0) {
            const ei = l.indexOf('*/', bi + 2);
            if (ei < 0) {
                inBlock = true;
                l = l.slice(0, bi);
            } else {
                l = l.slice(0, bi) + l.slice(ei + 2);
            }
        }

        // 行注释
        l = l.replace(/\/\/.*$/, '');

        if (!/[\u4e00-\u9fa5]/.test(l)) return;
        if (l.indexOf('T(') >= 0) return;      // 包过 T() 的算翻过了
        if (SKIP_LINE.test(raw)) return;
        if (allow && allow.some((a) => l.indexOf(a) >= 0)) return;

        hits.push({ line: idx + 1, text: raw.trim() });
    });

    return hits;
}

module.exports = { scanFile };

// 直接 node 跑：把几个前端文件都过一遍，打印结果
if (require.main === module) {
    const ROOT = path.join(__dirname, '..');
    const FILES = ['js/main.js', 'js/ai-panel.js', 'js/charts.js', 'js/store.js', 'js/i18n.js'];
    let total = 0;
    for (const f of FILES) {
        const hits = scanFile(path.join(ROOT, f), ['允许粘贴']);
        total += hits.length;
        console.log(`\n=== ${f}  ${hits.length} 处 ===`);
        hits.slice(0, 40).forEach((h) => console.log(`  ${h.line}: ${h.text}`));
        if (hits.length > 40) console.log(`  …… 还有 ${hits.length - 40} 处`);
    }
    console.log(`\n合计 ${total} 处`);
}
