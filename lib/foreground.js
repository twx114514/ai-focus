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
//   "进程名<TAB>标题<TAB>产品名<TAB>文件描述<TAB>公司名<TAB>被本应用盖住的比例"
// 前三段之后是 exe 自带的版本信息，用来兜住规则表没覆盖的软件（WPS、Outlook…）。
// 读一次约 5ms，相对 2 秒的采样间隔可以忽略。
//
// 最后那段是 2026-12-04 加的。用户报：「B 站没最小化，专注应用置顶挡住浏览器，
// 仍然判定正在看 B 站」。原因是 GetForegroundWindow 只回答"谁有焦点"，
// 不回答"你看得见谁"——鼠标停在应用上没点，焦点还在浏览器，于是照样记 B 站。
// 这段算的是前台窗口有多大比例被本应用窗口盖住：盖满了，屏幕上就是应用。
//
// 为什么整个矩形比较都放在 PowerShell 里做：DPI。PowerShell 进程默认不是
// DPI 感知的，GetWindowRect 拿到的是缩放后的虚拟坐标；而 Electron 的
// getBounds() 是 DIP。两边直接比会错开一截（125% 缩放下差 20%）。
// 两个窗口都在 PS 里量，同一套坐标系，比例是准的。
//
// 2026-12-04 第二轮：矩形相交是错的方向。
// 原来用「前台窗口矩形 ∩ 应用窗口矩形」算覆盖率，但窗口被别的窗口盖住时
// 矩形还在——应用窗口缩到浏览器后面，矩形照样跟浏览器重叠 55%，于是
// 明明在看 B 站却被判成「屏幕上是应用」，整段不记。用户看到的正是
// 「有时候看 B 站他不记录」。
// 现在改成 WindowFromPoint 九点采样：每个点问一次「这一格最上层是谁」，
// 命中的窗口向上找顶层，等于应用才算。这个判据天然带 z-order。
//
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
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X, Y; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int pid);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
    [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMon, ref MONITORINFO mi);
    // 这个点是「最上层」的窗口——不是「谁占据这块矩形」，是「谁真的盖在这儿」。
    // 光比矩形会算错：窗口被别的窗口盖住时，矩形还在，但人看不见
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
    // GA_ROOT = 2。命中的多半是渲染子窗口，要比就比顶层窗口
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);
    public static string Title(IntPtr h) {
        int len = GetWindowTextLength(h);
        if (len <= 0) return "";
        StringBuilder sb = new StringBuilder(len + 2);
        GetWindowText(h, sb, sb.Capacity);
        return sb.ToString();
    }
}
"@ | Out-Null

# 本应用自己的窗口。打包版进程名是 AI-Focus，开发时是 electron。
# 每轮重查而不是缓存 hwnd：窗口关掉再开句柄就变了，缓存会一直比一个死句柄
function Get-SelfWindow {
    foreach ($n in @('AI-Focus', 'electron')) {
        $p = Get-Process -Name $n -ErrorAction SilentlyContinue |
             Where-Object { $_.MainWindowHandle -ne 0 } |
             Select-Object -First 1
        if ($p -ne $null) { return $p.MainWindowHandle }
    }
    return [IntPtr]::Zero
}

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

        # 前台窗口被本应用盖住多少。只在前台不是自己、且自己窗口可见且没最小化时算
        #
        # 三个数一起算，因为单看一个都不够：
        #   cover      前台窗口被盖住的面积比例 —— 最直接，但要求应用窗口比前台大
        #   centerHit  前台窗口的中心点是否落在应用窗口里 —— 视频主体被挡住
        #   screenShare 应用窗口占它所在显示器工作区的比例 —— 防止小悬浮窗误判
        # 判定规则在页面侧（monitor.js 的 isCovered），这里只提供事实
        $cover = 0
        $centerHit = 0
        $screenShare = 0
        $self = Get-SelfWindow
        if ($self -ne [IntPtr]::Zero -and $self -ne $h -and
            [FocusFG]::IsWindowVisible($self) -and -not [FocusFG]::IsIconic($self)) {
            $fr = New-Object FocusFG+RECT
            $sr = New-Object FocusFG+RECT
            if ([FocusFG]::GetWindowRect($h, [ref]$fr) -and [FocusFG]::GetWindowRect($self, [ref]$sr)) {
                $fw = $fr.Right - $fr.Left
                $fh = $fr.Bottom - $fr.Top
                if ($fw -gt 0 -and $fh -gt 0) {
                    # 九点采样。0.2 / 0.5 / 0.8 避开窗口边框——
                    # 边框常被阴影和圆角占掉，落在那儿会算成「没盖住」
                    $hits = 0
                    $total = 0
                    for ($ix = 0; $ix -lt 3; $ix++) {
                        for ($iy = 0; $iy -lt 3; $iy++) {
                            $pt = New-Object FocusFG+POINT
                            $pt.X = [int]($fr.Left + $fw * (0.2 + 0.3 * $ix))
                            $pt.Y = [int]($fr.Top + $fh * (0.2 + 0.3 * $iy))
                            $w = [FocusFG]::WindowFromPoint($pt)
                            if ($w -eq [IntPtr]::Zero) { continue }   # 那个点是桌面，不算
                            $total++
                            if ([FocusFG]::GetAncestor($w, 2) -eq $self) {
                                $hits++
                                if ($ix -eq 1 -and $iy -eq 1) { $centerHit = 1 }
                            }
                        }
                    }
                    if ($total -gt 0) { $cover = [Math]::Round($hits / $total, 2) }

                    $sw = $sr.Right - $sr.Left
                    $sh = $sr.Bottom - $sr.Top
                    # 显示器工作区。不用 System.Windows.Forms.Screen：
                    # 它要 STA 线程，而采样脚本跑在 MTA 下，FromHandle 直接返回空，
                    # 结果 screenShare 永远是 0（2026-12-04 实测踩到）。
                    # MonitorFromWindow + GetMonitorInfo 是纯 user32，MTA 也能用
                    $mi = New-Object FocusFG+MONITORINFO
                    $mi.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($mi)
                    $hMon = [FocusFG]::MonitorFromWindow($self, 2)   # 2 = DEFAULTTONEAREST
                    if ($sw -gt 0 -and $sh -gt 0 -and [FocusFG]::GetMonitorInfo($hMon, [ref]$mi)) {
                        $ww = $mi.rcWork.Right - $mi.rcWork.Left
                        $wh = $mi.rcWork.Bottom - $mi.rcWork.Top
                        if ($ww -gt 0 -and $wh -gt 0) {
                            $screenShare = [Math]::Round(($sw * $sh) / ($ww * $wh), 2)
                        }
                    }
                }
            }
        }

        $line = $name + [char]9 + $title + [char]9 + $prod + [char]9 + $desc + [char]9 + $comp + [char]9 + $cover + [char]9 + $centerHit + [char]9 + $screenShare
        [Console]::Out.WriteLine($line)
        [Console]::Out.Flush()
    } catch {
        [Console]::Out.WriteLine([char]9 + [char]9 + [char]9 + [char]9 + [char]9 + '0' + [char]9 + '0' + [char]9 + '0')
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
    let last = { app: '', title: '', meta: null, cover: 0, centerHit: false, screenShare: 0, at: 0 };
    let buf = '';

    function handleLine(line) {
        // 六段：进程名 / 标题 / 产品名 / 文件描述 / 公司名 / 被本应用盖住的比例。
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

        // 0~1。老脚本/读不到时是 0，等于「没有证据说被挡住」，
        // 判定退回原来的样子——不能因为读不到就当盖住了
        const rawCover = Number(parts[5]);
        const cover = Number.isFinite(rawCover) ? Math.max(0, Math.min(1, rawCover)) : 0;

        // 前台窗口中心点是否被盖住（0/1），以及应用窗口占屏比例。
        // 两个老字段缺省时都按「没有证据」处理
        const centerHit = parts[6] === '1';
        const rawShare = Number(parts[7]);
        const screenShare = Number.isFinite(rawShare) ? Math.max(0, Math.min(1, rawShare)) : 0;

        last = { app, title, meta, cover, centerHit, screenShare, at: Date.now() };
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
