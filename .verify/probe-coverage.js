// 覆盖率实测：本机「有窗口」的进程，规则表 vs 规则表+版本信息，各能判出多少。
//
// 为什么只统计有窗口的：全量进程列表里 90% 是从不当前台的系统服务
// （csrss、dwm、audiodg、各种 Host），它们出现在统计里只会把覆盖率压成个位数，
// 而用户永远不会"切到"它们。有窗口 = 用户真的会用鼠标点过去。
const { execFileSync } = require('child_process');
const A = require('../js/apprules');

const ps = `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
foreach ($p in (Get-Process | Where-Object { $_.MainWindowHandle -ne 0 })) {
  $prod=""; $desc=""; $comp=""
  try {
    $vi = $p.MainModule.FileVersionInfo
    if ($vi -ne $null) {
      if ($vi.ProductName) { $prod = $vi.ProductName }
      if ($vi.FileDescription) { $desc = $vi.FileDescription }
      if ($vi.CompanyName) { $comp = $vi.CompanyName }
    }
  } catch { }
  $prod = $prod -replace "[\\r\\n\\t]", " "
  $desc = $desc -replace "[\\r\\n\\t]", " "
  $comp = $comp -replace "[\\r\\n\\t]", " "
  [Console]::Out.WriteLine($p.ProcessName + [char]9 + $prod + [char]9 + $desc + [char]9 + $comp)
}
`;

const encoded = Buffer.from(ps, 'utf16le').toString('base64');
const exe = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const out = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8', timeout: 30000,
});

const seen = new Set();
const rows = [];
out.trim().split('\n').forEach((line) => {
    const p = line.replace(/\r$/, '').split('\t');
    const app = (p[0] || '').trim();
    if (!app) return;
    const meta = { product: (p[1] || '').trim(), desc: (p[2] || '').trim(), company: (p[3] || '').trim() };
    const key = app + '|' + meta.product;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ app, meta });
});

let ruleHit = 0;
const added = [];
const stillOther = [];

rows.forEach(({ app, meta }) => {
    const before = A.categorize(app, '', null);
    const after = A.categorize(app, '', meta);
    const ruleCanTell = before !== 'other' && before !== 'unknown';
    if (ruleCanTell) { ruleHit += 1; return; }
    if (after !== 'other' && after !== 'unknown') {
        added.push({ app, after, product: meta.product, desc: meta.desc });
    } else {
        stillOther.push({ app, product: meta.product });
    }
});

console.log(`进程去重后：${rows.length}`);
console.log(`规则表判得出：${ruleHit}  (${(ruleHit / rows.length * 100).toFixed(0)}%)`);
console.log(`版本信息补上：${added.length}  (${(added.length / rows.length * 100).toFixed(0)}%)`);
console.log(`仍然判不出：${stillOther.length}\n`);

console.log('--- 版本信息补上的（人工核对有没有判错的）---');
added.forEach((x) => console.log(`  ${x.after.padEnd(6)} ${x.app}  ←  ${x.product || x.desc}`));
console.log(`\n--- 仍然判不出的 ---`);
stillOther.forEach((x) => console.log(`  ${x.app}${x.product ? '  ←  ' + x.product : ''}`));
