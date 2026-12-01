const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path'); const fs = require('fs');
const ROOT = path.join(__dirname, '..');
ipcMain.handle('host:about', () => ({ version: '1.1.0', electron: '45.2.1', dataDir: 'C://Users//demo//AppData//Roaming//ai-focus' }));
ipcMain.handle('host:shortcut-status', () => ({ focus: true, break: true }));
ipcMain.handle('host:autostart-status', () => ({ ok: true, enabled: false }));
ipcMain.handle('host:wallpaper-get', () => ({ dataUrl: null }));
ipcMain.handle('host:system-theme', () => ({ dark: false }));
ipcMain.handle('host:classify-ignore', () => ({}));
app.whenReady().then(async () => {
  const tmp = path.join(__dirname, '.udata-en-' + Date.now());
  fs.mkdirSync(tmp, { recursive: true }); app.setPath('userData', tmp);
  const win = new BrowserWindow({ width: 1280, height: 900, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(ROOT,'preload.js'), offscreen: true, backgroundThrottling: false }});
  await win.loadFile(path.join(ROOT,'index.html'));
  await new Promise(r=>setTimeout(r,1200));
  const js = c => win.webContents.executeJavaScript(c).catch(e=>({__err:String(e.message||e)}));
  const shot = async (n) => { fs.writeFileSync(path.join(__dirname,n), (await win.capturePage()).toPNG()); console.log('shot', n); };

  await js(`(function(){
    Store.settings.stayupDay = Store.todayKey();
    Store.settings.dayNight = 'day';
    Store.settings.lang = 'en-US';
    Store.save();
    const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display='none';
    return 1;
  })()`);
  // 用 init 之后的路径：直接 apply 一遍，不 reload
  const left = await js(`(function(){
    I18N.init(); applyTheme();
    // 造几条数据，看列表区
    Store.data.events.length = 0;
    const k=(n)=>{const d=new Date();d.setDate(d.getDate()+n);return Store.dayKey(d);};
    Store.addEvent({title:'Submit circuits lab report', date: Store.todayKey(), time:'23:59', remindDays:0, remindClock:'20:00'});
    Store.addEvent({title:'Sign up for CET-6', date: k(-1), time:'09:00', remindDays:-1, remindClock:'08:00'});
    renderAll();
    return {
      nav: [...document.querySelectorAll('.nav-btn')].map(b=>b.textContent.replace(/[ ]+/g," ").trim()),
      brief: document.getElementById('daily-brief').innerText.slice(0,150),
    };
  })()`);
  console.log('NAV', JSON.stringify(left.nav));
  console.log('BRIEF', JSON.stringify(left.brief));
  await new Promise(r=>setTimeout(r,500));
  await shot('140-en-module1.png');

  await js(`(function(){
    const b=[...document.querySelectorAll('.nav-btn')].find(x=>/Timetable/.test(x.textContent));
    if(b) switchTab('tab-timetable', b);
    renderEvents();
    document.getElementById('event-card').scrollIntoView({block:'start'});
    return 1;
  })()`);
  await new Promise(r=>setTimeout(r,500));
  await shot('141-en-timetable.png');

  for (const [i, name] of [[1,'143-en-guard'],[2,'144-en-dashboard'],[3,'145-en-growth']]) {
    await js(`(function(){
      const btns=[...document.querySelectorAll('.nav-btn')];
      switchTab(['tab-module1','tab-module2','tab-module4','tab-module5'][${i}], btns[${i}]);
      window.scrollTo(0,0);
      return 1;
    })()`);
    await new Promise(r=>setTimeout(r,600));
    await shot(name + '.png');
  }

  await js(`(function(){
    const b=[...document.querySelectorAll('.nav-btn')].find(x=>/Settings/.test(x.textContent));
    if(b) switchTab('tab-settings', b);
    document.getElementById('set-lang').scrollIntoView({block:'center'});
    return 1;
  })()`);
  await new Promise(r=>setTimeout(r,400));
  await shot('142-en-settings.png');
  app.exit(0);
});
