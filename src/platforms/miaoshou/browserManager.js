const path = require('path');
const os = require('os');

// stealth 插件开关 —— 设为 true 启用反检测，但可能导致 TinyMCE 编辑器白屏
const USE_STEALTH = false;

let chromium;
if (USE_STEALTH) {
  chromium = require('playwright-extra').chromium;
  const StealthPlugin = require('puppeteer-extra-plugin-stealth');
  chromium.use(StealthPlugin());
} else {
  chromium = require('playwright').chromium;
}

// 妙手专用的用户数据目录，跟1688完全隔离
const USER_DATA_DIR = path.join(os.homedir(), '.tk-autopilot-miaoshou-data');
let browserContext = null;

module.exports = {
  async launch() {
    if (browserContext) {
      try {
        const pages = browserContext.pages();
        if (pages) return browserContext;
      } catch (e) {
        browserContext = null;
      }
    }

    console.log('[妙手浏览器] 启动中，用户数据目录:', USER_DATA_DIR);
    browserContext = await chromium.launchPersistentContext(USER_DATA_DIR, {
      channel: 'chrome',              // 使用系统安装的Chrome（Chromium无法正常渲染TinyMCE）
      headless: false,
      proxy: { server: 'http://127.0.0.1:7897' },
      viewport: { width: 1400, height: 900 },
      args: [
        '--no-first-run', '--no-default-browser-check',
        '--disable-dev-shm-usage',     // 防止共享内存不足崩溃
        '--disable-gpu',                // 减少GPU内存占用
        '--disable-extensions',         // 禁用扩展
        '--js-flags=--max-old-space-size=1024',  // 限制JS堆内存1GB
        '--disable-session-crashed-bubble',  // 禁用"恢复页面"提示条
        '--disable-infobars',           // 禁用信息栏
        '--hide-crash-restore-bubble',  // 隐藏崩溃恢复气泡
      ]
    });
    // 用户手动关闭整个浏览器窗口时，清空引用
    browserContext.on('close', () => {
      console.log('[妙手浏览器] 浏览器已关闭');
      browserContext = null;
    });
    // 任何 page 关闭后检查：如果没有可见页面了，主动关闭 context
    const checkAllClosed = async () => {
      if (!browserContext) return;
      try {
        const alive = browserContext.pages().filter(p => !p.isClosed());
        if (alive.length === 0) {
          console.log('[妙手浏览器] 所有页面已关闭，自动收尾');
          const ctx = browserContext;
          browserContext = null;
          await ctx.close().catch(() => {});
        }
      } catch { browserContext = null; }
    };
    browserContext.on('page', p => p.on('close', checkAllClosed));

    const page = await browserContext.newPage();
    await page.goto('https://erp.91miaoshou.com/', { timeout: 60000, waitUntil: 'domcontentloaded' }).catch(() => {});
    console.log('[妙手浏览器] 已打开妙手，请手动登录（输入账号密码+数字验证码）');

    return browserContext;
  },

  async getBrowser() {
    if (!browserContext) return null;
    try {
      const pages = browserContext.pages();
      if (pages) return browserContext;
    } catch (e) {
      browserContext = null;
    }
    return null;
  },

  async closeBrowser() {
    if (browserContext) {
      await browserContext.close().catch(() => {});
      browserContext = null;
      console.log('[妙手浏览器] 已关闭');
    }
  },

  getStatus() {
    if (!browserContext) return { connected: false };
    try {
      const pages = browserContext.pages().filter(p => !p.isClosed());
      // 没有任何可见页面 = 用户已手动关闭所有窗口
      if (pages.length === 0) {
        const ctx = browserContext;
        browserContext = null;
        ctx.close().catch(() => {});
        return { connected: false };
      }
      return { connected: true };
    } catch {
      browserContext = null;
      return { connected: false };
    }
  }
};
