const { chromium } = require('playwright-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const path = require('path');
const os = require('os');

chromium.use(StealthPlugin());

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
      headless: false,
      proxy: { server: 'http://127.0.0.1:7890' },
      viewport: { width: 1400, height: 900 },
      args: ['--no-first-run', '--no-default-browser-check']
    });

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
    return { connected: !!browserContext };
  }
};
