// 探针：真实跑一次前台采样，确认 PowerShell 输出了 5 段（含版本信息）。
// check-apprules 测的是"给了 meta 会怎么判"，这里测"meta 到底拿不拿得到"。
const { createForegroundWatcher } = require('../lib/foreground');
const A = require('../js/apprules');

const samples = [];
const w = createForegroundWatcher({
    intervalMs: 600,
    onSample: (s) => samples.push(s),
});
w.start();

setTimeout(() => {
    w.stop();
    console.log('采样条数：' + samples.length);
    let withMeta = 0;
    const seen = new Set();
    for (const s of samples) {
        const m = s.meta || {};
        const has = Boolean(m.product || m.desc || m.company);
        if (has) withMeta += 1;
        const key = s.app + '|' + (m.product || '');
        if (seen.has(key)) continue;
        seen.add(key);
        const c = A.categorize(s.app, s.title, s.meta);
        console.log(`  ${s.app}  →  ${c}${has ? '' : '（无版本信息）'}`);
        if (has) console.log(`      product=${m.product} | desc=${m.desc}`);
    }
    console.log(`带版本信息的样本：${withMeta}/${samples.length}`);
    process.exit(withMeta > 0 ? 0 : 1);
}, 5000);
