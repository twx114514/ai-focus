// 一次性调试：把采样脚本的异常打出来。
const { PS_SCRIPT } = require('../lib/foreground.js');
const { spawn } = require('child_process');

let s = PS_SCRIPT.replace('__INTERVAL__', '3000');
// 把静默的 catch 改成打印异常，并去掉「可见」检查
s = s.replace(
    "[Console]::Out.WriteLine([char]9 + [char]9 + [char]9 + [char]9 + [char]9 + '0' + [char]9 + '0' + [char]9 + '0')",
    "[Console]::Out.WriteLine('ERR: ' + $_.Exception.Message)");
s = s.replace('[FocusFG]::IsWindowVisible($self) -and -not [FocusFG]::IsIconic($self)', '$true');
s = s.replace('        $line = $name',
    "        [Console]::Out.WriteLine('FR=' + $fr.Left + ',' + $fr.Right + ' SR=' + $sr.Left + ',' + $sr.Right + ' SW=' + $sw + ' SH=' + $sh + ' SS=' + $screenShare + ' COVER=' + $cover)\n        $line = $name");

const enc = Buffer.from(s, 'utf16le').toString('base64');
const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc], { windowsHide: true });
c.stdout.setEncoding('utf8');
let n = 0;
c.stdout.on('data', (d) => {
    process.stdout.write(d);
    if (++n >= 2) { c.kill(); process.exit(0); }
});
c.stderr.on('data', (d) => process.stdout.write('[err] ' + d));
setTimeout(() => { c.kill(); process.exit(0); }, 9000);
