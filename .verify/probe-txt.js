const { app, BrowserWindow } = require('electron');
const path = require('path'); const fs = require('fs');
const ROOT = path.join(__dirname, '..');
app.whenReady().then(async () => {
  const tmp = path.join(__dirname, '.udata-pt-' + Date.now());
  fs.mkdirSync(tmp, { recursive: true }); app.setPath('userData', tmp);
  const win = new BrowserWindow({ width: 1280, height: 900, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(ROOT,'preload.js'), offscreen: true, backgroundThrottling: false }});
  await win.loadFile(path.join(ROOT,'index.html'));
  await new Promise(r=>setTimeout(r,1500));
  const js = c => win.webContents.executeJavaScript(c).catch(e=>({__err:String(e.message||e)}));
  await js(`(function(){ Store.settings.lang='en-US'; Store.settings.stayupDay=Store.todayKey(); Store.save(); I18N.init(); return 1; })()`);
  for (const wait of [0, 300, 1200]) {
    await new Promise(r=>setTimeout(r,wait));
    const out = await js(`(function(){
      const b=document.querySelectorAll('.nav-btn')[1];
      return { tc: b.textContent, it: b.innerText, html: b.innerHTML.slice(0,120) };
    })()`);
    console.log('wait',wait, JSON.stringify(out));
  }
  app.exit(0);
});
