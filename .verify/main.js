const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

// 绝不能写进真实用户的 localStorage —— 用独立的临时 profile。
// 每次跑都用新的时间戳目录，绝不删除旧目录：递归删除会被沙箱的
// 批量删除保护拦下（SAFE_DELETE_BULK_CONFIRM_REQUIRED）。
const UDATA = path.join(__dirname, '.udata-' + Date.now());
fs.mkdirSync(UDATA, { recursive: true });
app.setPath('userData', UDATA);

const ROOT = path.join(__dirname, '..');
const logs = [];
let win;

async function shot(name) {
  // 每次都先把弹窗收掉：23 点之后「子时已到」会自动弹，会挡住整页
  await win.webContents.executeJavaScript(
    "(function(){var a=document.querySelectorAll('.modal-overlay');" +
    "for(var i=0;i<a.length;i++){a[i].style.display='none';}return a.length;})()"
  );
  await new Promise(r => setTimeout(r, 260));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, name), img.toPNG());
}

const js = (code) => win.webContents.executeJavaScript(code);

app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1440, height: 900, show: true,
    backgroundColor: '#f4f1e8',
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on('console-message', (e, level, message) => {
    if (level >= 2) logs.push('[' + level + '] ' + String(message).slice(0, 200));
  });

  await win.loadFile(path.join(ROOT, 'index.html'));
  await new Promise(r => setTimeout(r, 2400));

  await shot('01-day.png');

  // 夜间 + 樱花
  await js("(function(){document.body.classList.add('night-mode');" +
    "if(window.Atmosphere){Atmosphere.setKind('sakura');Atmosphere.phase=ATMO_PHASES[3];Atmosphere.applyPhase(document.body,true);}return 1;})()");
  await new Promise(r => setTimeout(r, 1600));
  await shot('02-night-sakura.png');

  // 专注态：黄昏 + 细雨 + 点香
  await js("(function(){document.body.classList.remove('night-mode');" +
    "if(window.Atmosphere){Atmosphere.setKind('rain');Atmosphere.phase=ATMO_PHASES[2];Atmosphere.applyPhase(document.body,true);}" +
    "if(window.Incense){Incense.lit(true);Incense.update(0.5);}" +
    "document.body.classList.add('is-focusing');" +
    "var t=document.getElementById('focus-time-text');if(t)t.innerText='12:30';" +
    "var c=document.getElementById('focus-progress-circle');if(c)c.style.strokeDashoffset='283';return 1;})()");
  await new Promise(r => setTimeout(r, 1500));
  await shot('03-focus.png');

  // 空状态看板
  await js("(function(){document.body.classList.remove('is-focusing');" +
    "if(window.Incense)Incense.lit(false);" +
    "if(window.Charts)Charts.renderAll();" +
    "var ps=document.querySelectorAll('.tab-pane');for(var i=0;i<ps.length;i++)ps[i].classList.remove('active');" +
    "var ns=document.querySelectorAll('.nav-btn');for(var i=0;i<ns.length;i++)ns[i].classList.remove('active');" +
    "document.getElementById('tab-module4').classList.add('active');" +
    "document.querySelectorAll('.nav-btn')[2].classList.add('active');return 1;})()");
  await new Promise(r => setTimeout(r, 900));
  await shot('04-board-empty.png');

  // 注入五天真实记录，看图表是否读真数据
  await js("(function(){" +
    "function mk(off,task,min,dists){var d=new Date();d.setDate(d.getDate()-off);" +
    "var s=Store.startSession({task:task,plannedMin:min});s.day=Store.dayKey(d);" +
    "for(var i=0;i<dists;i++){Store.addDistraction({sessionId:s.id,kind:'switch',detail:'切到聊天软件',seconds:40});}" +
    "Store.endSession(s.id,{minutes:min});}" +
    "mk(0,'复习高数',25,2);mk(0,'背单词',25,0);mk(1,'线代第三章',50,3);" +
    "mk(2,'英语阅读',30,1);mk(3,'电路原理',45,2);mk(4,'写代码',25,0);" +
    "Store.save();renderAll();return 1;})()");
  await new Promise(r => setTimeout(r, 2000));
  await shot('05-board-data.png');

  // 夜间看板
  await js("(function(){document.body.classList.add('night-mode');if(window.Charts)Charts.renderAll();return 1;})()");
  await new Promise(r => setTimeout(r, 1800));
  await shot('06-board-night.png');

  // 外观面板（浅色）
  await js("(function(){document.body.classList.remove('night-mode');" +
    "var ps=document.querySelectorAll('.tab-pane');for(var i=0;i<ps.length;i++)ps[i].classList.remove('active');" +
    "var ns=document.querySelectorAll('.nav-btn');for(var i=0;i<ns.length;i++)ns[i].classList.remove('active');" +
    "document.getElementById('tab-module5').classList.add('active');" +
    "document.querySelectorAll('.nav-btn')[3].classList.add('active');" +
    "setTimeout(function(){var el=document.getElementById('scene-picker');if(el)el.scrollIntoView({block:'center'});},100);return 1;})()");
  await new Promise(r => setTimeout(r, 1300));
  await shot('07-appearance.png');

  // 网页哨兵：验证脚本没有真实扩展，直接往渲染进程推三条，看排版
  await js("(function(){document.getElementById('tab-module2').classList.add('active');" +
    "document.getElementById('tab-module5').classList.remove('active');" +
    "var ns=document.querySelectorAll('.nav-btn');for(var i=0;i<ns.length;i++)ns[i].classList.remove('active');" +
    "ns[1].classList.add('active');return 1;})()");
  win.webContents.send('web:report', { host: 'bilibili.com', title: '哔哩哔哩 (゜-゜)つロ 干杯~-bilibili', category: 'play', reason: '娱乐站黑名单', seconds: 412, at: new Date().toISOString() });
  win.webContents.send('web:report', { host: 'github.com', title: 'electron/electron: Build cross-platform desktop apps', category: 'work', reason: '学习站白名单', seconds: 1840, at: new Date().toISOString() });
  win.webContents.send('web:report', { host: 'zhihu.com', title: '为什么大学生普遍注意力不集中？ - 知乎', category: 'neutral', reason: '无法判断', seconds: 96, at: new Date().toISOString() });
  await new Promise(r => setTimeout(r, 900));
  await shot('08-websentinel.png');

  console.log('=== 页面错误 ===');
  if (!logs.length) console.log('（无）');
  logs.forEach((l) => console.log(l));
  app.quit();
});

app.on('window-all-closed', () => app.quit());
