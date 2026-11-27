// 探针：自定义背景图到底长什么样
//
// 选图那一步要走系统文件框，脚本点不了。这里跳过对话框，
// 直接拿一张真实的位图（就是本窗口自己的截图）喂给 applyWallpaper()，
// 验的是后半段：CSS 铺满、压暗层、卡片文字还看不看得清。
//
// 用法：env -u ELECTRON_RUN_AS_NODE npx electron .verify/probe-wallpaper.js
const { app, BrowserWindow, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-wall-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (code) => win.webContents.executeJavaScript(code);

    // 主进程那条管线（缩放 → JPEG → 落盘）单独验一遍：
    // 选图那一步要真点对话框，脚本点不了，但最容易出错的其实是编码这一段
    const iconPath = path.join(ROOT, 'build', 'icon.png');
    if (fs.existsSync(iconPath)) {
        const src = nativeImage.createFromPath(iconPath);
        const big = src.resize({ width: 1920, quality: 'good' });
        const jpg = big.toJPEG(82);
        const back = nativeImage.createFromBuffer(jpg);
        console.log('PIPELINE', JSON.stringify({
            from: src.getSize(), to: back.getSize(), kb: Math.round(jpg.length / 1024),
            jpegMagic: jpg[0] === 0xff && jpg[1] === 0xd8,
        }));
    }

    // 素材要在页面里画出来，不能拿本窗口的截图：
    // 同一张页面盖在同一个页面上，像素级对齐，什么都看不出来（第一次就栽在这）
    await js(`switchTab('tab-settings', document.querySelector('.nav-btn-gear')); 'ok'`);
    win.showInactive();
    await new Promise((r) => setTimeout(r, 600));
    const dataUrl = await js(`(function(){
        const c = document.createElement('canvas');
        c.width = 1200; c.height = 800;
        const g = c.getContext('2d');
        const lg = g.createLinearGradient(0, 0, c.width, c.height);
        lg.addColorStop(0, '#1b4a67');
        lg.addColorStop(0.5, '#c2543d');
        lg.addColorStop(1, '#d8b26a');
        g.fillStyle = lg; g.fillRect(0, 0, c.width, c.height);
        g.fillStyle = 'rgba(255,255,255,0.85)';
        for (let i = 0; i < 40; i++) {
            g.beginPath();
            g.arc(Math.random() * c.width, Math.random() * c.height, 6 + Math.random() * 24, 0, Math.PI * 2);
            g.fill();
        }
        return c.toDataURL('image/png');
    })()`);
    console.log('素材', Math.round(dataUrl.length / 1024), 'KB');

    const dims = [0, 55, 80];
    for (const d of dims) {
        const state = await js(`(function(){
            applyWallpaper(${JSON.stringify(dataUrl)}, ${d});
            return {
                hasClass: document.body.classList.contains('has-photo'),
                dim: document.body.style.getPropertyValue('--photo-dim'),
                bg: getComputedStyle(document.body).backgroundImage.slice(0, 80),
            };
        })()`);
        console.log('DIM', d, JSON.stringify(state));
        await new Promise((r) => setTimeout(r, 500));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(OUT, 'wallpaper-dim-' + d + '.png'), img.toPNG());
    }

    // 夜间下同一张图
    await js(`(function(){
        applyWallpaper(${JSON.stringify(dataUrl)}, 55);
        const sel = document.getElementById('set-daynight');
        sel.value = 'night'; onDayNightChange(sel);
    })()`);
    await new Promise((r) => setTimeout(r, 900));
    const night = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'wallpaper-night.png'), night.toPNG());

    // 去掉图片应该完全回到纯色纸
    const cleared = await js(`(function(){
        applyWallpaper(null, 55);
        return {
            hasClass: document.body.classList.contains('has-photo'),
            bg: getComputedStyle(document.body).backgroundImage.indexOf('url(') >= 0,
        };
    })()`);
    console.log('CLEARED', JSON.stringify(cleared));

    app.exit(0);
});
