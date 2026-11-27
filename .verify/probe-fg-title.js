// 探针：验证 lib/foreground.js 里的 Title() 对真实窗口句柄有效。
// 前台窗口是桌面时标题为空是正常的，所以这里反过来遍历有窗口的进程来测。
const { execFileSync } = require('child_process');
const { PS_SCRIPT } = require('../lib/foreground');

const head = PS_SCRIPT.split('while ($true)')[0];
const test = head + `
$targets = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 6
foreach ($t in $targets) {
  $title = [FocusFG]::Title($t.MainWindowHandle)
  [Console]::Out.WriteLine($t.ProcessName + [char]9 + $title)
}
`;

const encoded = Buffer.from(test, 'utf16le').toString('base64');
const exe = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const out = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8',
    timeout: 25000,
});

const rows = out.trim().split('\n').filter(Boolean);
console.log('拿到窗口数：' + rows.length);
for (const r of rows) console.log('  ' + r.replace(/\r$/, ''));
const withTitle = rows.filter((r) => r.split('\t')[1] && r.split('\t')[1].trim());
console.log('带标题的窗口：' + withTitle.length);
process.exit(withTitle.length > 0 ? 0 : 1);
