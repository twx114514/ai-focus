// 一次性文案审计：抽出所有含中文的字符串字面量，按文件、按长度排序
// 不是测试脚本，跑完即可删
const fs = require('fs');
const path = require('path');

const files = ['js/main.js', 'js/store.js', 'js/charts.js', 'js/monitor.js', 'js/webreport.js',
    'js/audio.js', 'js/ai-panel.js', 'js/prompts.js', 'js/atmosphere.js', 'js/apprules.js'];
const root = path.join(__dirname, '..');

const seen = new Map();
for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const lines = src.split(/\r?\n/);
    const re = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
    lines.forEach((line, i) => {
        // 跳过整行注释
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        let m;
        re.lastIndex = 0;
        while ((m = re.exec(line))) {
            const s = m[2];
            if (!/[\u4e00-\u9fa5]/.test(s)) continue;
            if (/[\u4e00-\u9fa5]/.test(s) === false) continue;
            const clean = s.replace(/\\n/g, ' ').trim();
            if (clean.length < 6) continue;
            if (seen.has(clean)) continue;
            seen.set(clean, `${f}:${i + 1}`);
        }
    });
}

const rows = [...seen.entries()].map(([s, where]) => ({ s, where }))
    .sort((a, b) => b.s.length - a.s.length);

let out = '';
for (const r of rows) out += `[${r.s.length}] ${r.where} | ${r.s}\n`;
fs.writeFileSync(path.join(__dirname, '_text-audit.txt'), out, 'utf8');
console.log('条数', rows.length, '最长', rows[0].s.length);
