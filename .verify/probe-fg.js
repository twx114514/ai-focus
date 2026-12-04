// 探针：确认 foreground 的采样脚本本身能跑、输出是八段。
// 用法：node .verify/probe-fg.js [--ignore-visible]
//   --ignore-visible 去掉「应用窗口必须可见」这道检查，用来验证几何计算本身
//   （应用收进托盘时窗口是 hide 的，正常路径不会算，没法验证 screenShare）
const { PS_SCRIPT } = require('../lib/foreground.js');
const { spawn } = require('child_process');

let script = PS_SCRIPT.replace('__INTERVAL__', '1000');
if (process.argv.includes('--ignore-visible')) {
    script = script.replace(
        '[FocusFG]::IsWindowVisible($self) -and -not [FocusFG]::IsIconic($self)',
        '$true');
}
// 把「自己」当成前台窗口，验证九点采样与显示器工作区计算是否真的在跑。
// 期望：cover=1、centerHit=1、screenShare 约等于该窗口占屏比。
// 应用收进托盘时窗口坐标在屏幕外，正常路径量不出数，只能这样验几何
if (process.argv.includes('--self-is-foreground')) {
    script = script.replace('$self = Get-SelfWindow', '$self = $h');
    script = script.replace('$self -ne $h -and', '$true -and');
}
const enc = Buffer.from(script, 'utf16le').toString('base64');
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
