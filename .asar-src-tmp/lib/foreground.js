// ===========================================================================
// 前台窗口采样 —— 每隔几秒问一次 Windows："现在最前面的是哪个程序"
//
// 为什么需要它：原来只知道"你切走了 3 分钟"，不知道"切去了 B 站还是 Word"。
// 少了后者，注意力报告里最有价值的那句话（"你的分心 62% 去了短视频"）根本写不出来。
//
// 为什么用 PowerShell 而不是原生模块：
//   Electron 没有这个 API；node-ffi / active-win 这类包都要编译，Node 版本一换就废。
//   PowerShell 自带 .NET，能直接 P/Invoke user32.dll 的 GetForegroundWindow，
//   不用装任何东西，代价只是一个常驻子进程（约 40MB）和一次性的 Add-Type 编译（1-2 秒）。
//
// 三条设计约束：
//   1. 只在专注期间跑。没人专注时读前台窗口是纯粹的隐私浪费；
//   2. 读不到就静默降级。PowerShell 被禁、被杀软拦、返回乱码，都不能让主功能挂掉；
//   3. 只拿"进程名 + 窗口标题"，不碰窗口内容、不截屏、不记录按键。
// ===========================================================================

const { spawn } = require('child_process');

// PowerShell 侧只做一件事：每 intervalMs 打一行
//   "进程名<TAB>窗口标题<TAB>产品名<TAB>文件描述<TAB>公司名"
// 后三段是 exe 自带的版本信息，用来兜住规则表没覆盖的软件（WPS、Outlook…）。
// 读一次约 5ms，相对 2 秒的采样间隔可以忽略。
// 注意 $pid 是 PowerShell 的保留变量（当前进程 ID），这里必须换个名字
const PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class FocusFG {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int pid);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
    public static string Title(IntPtr h) {
        int len = GetWindowTextLength(h);
        if (len <= 0) return "";
        StringBuilder sb = new StringBuilder(len + 2);
        GetWindowText(h, sb, sb.Capacity);
        return sb.ToString();
    }
}
"@ | Out-Null

while ($true) {
    try {
        $h = [FocusFG]::GetForegroundWindow()
        $procId = 0
        [void][FocusFG]::GetWindowThreadProcessId($h, [ref]$procId)
        $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
        $name = ""
        if ($p -ne $null) { $name = $p.ProcessName }
        $title = [FocusFG]::Title($h)
        # UWP 应用和部分自绘窗口 GetWindowText 返回空，退回进程的 MainWindowTitle
        if ([string]::IsNullOrWhiteSpace($title) -and $p -ne $null) { $title = $p.MainWindowTitle }
        if ($title -eq $null) { $title = "" }

        # 版本信息。受保护进程（系统服务、跨会话）会抛异常，读不到就留空，
        # 上层退回规则表，不影响判定
        $prod = ""
        $desc = ""
        $comp = ""
        if ($p -ne $null) {
            $vi = $p.MainModule.FileVersionInfo
            if ($vi -ne $null) {
                if ($vi.ProductName) { $prod = $vi.ProductName }
                if ($vi.FileDescription) { $desc = $vi.FileDescription }
                if ($vi.CompanyName) { $comp = $vi.CompanyName }
            }
        }

        # 字段里的制表符/换行会把一行拆成多行，必须清掉
        $title = $title -replace "[\\r\\n\\t]", " "
        $prod = $prod -replace "[\\r\\n\\t]", " "
        $desc = $desc -replace "[\\r\\n\\t]", " "
        $comp = $comp -replace "[\\r\\n\\t]", " "

        $line = $name + [char]9 + $title + [char]9 + $prod + [char]9 + $desc + [char]9 + $comp
        [Console]::Out.WriteLine($line)
        [Console]::Out.Flush()
    } catch {
        [Console]::Out.WriteLine([char]9 + [char]9 + [char]9 + [char]9)
    }
    Start-Sleep -Milliseconds __INTERVAL__
}
`;

/**
 * @param {object} opts
 * @param {number} [opts.intervalMs] 采样间隔，默认 2000ms
 * @param {(s: {app:string,title:string,at:number}) => void} [opts.onSample]
 */
function createForegroundWatcher({ intervalMs = 2000, onSample } = {}) {
    let child = null;
    let stopped = true;
    let restarts = 0;
    let last = { app: '', title: '', meta: null, at: 0 };
    let buf = '';

    function handleLine(line) {
        // 五段：进程名 / 标题 / 产品名 / 文件描述 / 公司名。
        // 老格式只有两段，多出来的段按空处理，不报错
        const parts = line.split('\t');
        const app = (parts[0] || '').trim();
        const title = (parts[1] || '').trim();
        if (!app && !title) return;

        const meta = {
            product: (parts[2] || '').trim(),
            desc: (parts[3] || '').trim(),
            company: (parts[4] || '').trim(),
        };

        last = { app, title, meta, at: Date.now() };
        if (typeof onSample === 'function') {
            try {
                onSample(last);
            } catch (e) {
                // 回调里的错误不能把采样线程带崩
                console.warn('[fg] 回调出错：', e.message);
            }
        }
    }

    function boot() {
        const script = PS_SCRIPT.replace('__INTERVAL__', String(Math.max(500, intervalMs)));
        // EncodedCommand 用 UTF-16LE + base64，绕开引号和多行转义；
        // 也不落盘，不会留下一个可以被别人改的 .ps1
        const encoded = Buffer.from(script, 'utf16le').toString('base64');

        child = spawn('powershell.exe',
            ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
            { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
            buf += chunk;
            let nl;
            while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl).replace(/\r$/, '');
                buf = buf.slice(nl + 1);
                if (line) handleLine(line);
            }
            // 防呆：万一没有换行符却一直涨，别把内存吃光
            if (buf.length > 8192) buf = '';
        });

        child.stderr.on('data', (d) => {
            const msg = String(d).trim();
            if (msg) console.warn('[fg] powershell:', msg.slice(0, 200));
        });

        child.on('exit', (code) => {
            child = null;
            if (stopped) return;
            // 异常退出自动重启，但最多三次，防止在没装 PowerShell 的机器上打转
            if (restarts >= 3) {
                console.warn('[fg] 连续退出 3 次，停止采样（前台应用识别将不可用）');
                stopped = true;
                return;
            }
            restarts += 1;
            setTimeout(() => { if (!stopped) boot(); }, 5000);
        });

        child.on('error', (e) => {
            console.warn('[fg] 启动失败：', e.message);
            stopped = true;
        });
    }

    function start() {
        if (child) return true;
        stopped = false;
        restarts = 0;
        buf = '';
        try {
            boot();
            return true;
        } catch (e) {
            console.warn('[fg] 无法启动采样：', e.message);
            stopped = true;
            return false;
        }
    }

    function stop() {
        stopped = true;
        if (child) {
            try { child.kill(); } catch (e) { /* 已经没了 */ }
            child = null;
        }
        buf = '';
    }

    return {
        start,
        stop,
        get running() { return Boolean(child); },
        get last() { return last; },
    };
}

module.exports = { createForegroundWatcher, PS_SCRIPT };
