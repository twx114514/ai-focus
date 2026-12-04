// 探针：确认 foreground 的 PowerShell 脚本本身能跑、输出是六段。
// 用法：node .verify/probe-fg.js
const { PS_SCRIPT } = require('../lib/foreground.js');
const { spawn } = require('child_process');

const s = PS_SCRIPT.replace('__INTERVAL__', '1000');
const enc = Buffer.from(s, 'utf16le').toString('base64');
const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc], { windowsHide: true });

let lines = 0;
c.stdout.setEncoding('utf8');
c.stdout.on('data', (d) => {
    process.stdout.write(d);
    lines += (d.match(/\n/g) || []).length;
    if (lines >= 3) { c.kill(); process.exit(0); }
});
c.stderr.on('data', (d) => process.stderr.write('[err] ' + d));

setTimeout(() => {
    console.log('\n[超时] 只拿到 ' + lines + ' 行');
    c.kill();
    process.exit(lines > 0 ? 0 : 1);
}, 12000);
