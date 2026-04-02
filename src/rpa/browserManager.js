const { chromium } = require('playwright-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
chromium.use(StealthPlugin());
const path = require('path');
const os = require('os');

const USER_DATA_DIR = path.join(os.homedir(), '.tk-autopilot-1688-data');
let browserContext = null;
let progressData = { step: 0, status: 'idle', message: '' };

module.exports = {
  // 启动浏览器（有头，用户可见）
  async launch() {
    // 防止重复启动——如果已有浏览器实例且没关闭，直接返回
    if (browserContext) {
      try {
        // 检查浏览器是否还活着
        const pages = browserContext.pages();
        if (pages) return browserContext;
      } catch (e) {
        // 浏览器已崩溃，清空引用继续启动新的
        browserContext = null;
      }
    }

    console.log('[浏览器] 正在启动...');
    browserContext = await chromium.launchPersistentContext(USER_DATA_DIR, {
      headless: false,
      proxy: { server: 'http://127.0.0.1:7890' },
      viewport: { width: 1280, height: 800 },
      args: ['--no-first-run', '--no-default-browser-check']
    });

    const page = await browserContext.newPage();
    await page.goto('https://www.1688.com', { timeout: 30000 }).catch(() => {});
    console.log('[浏览器] 已启动并打开1688');

    return browserContext;
  },

  // 获取浏览器（不自动启动，未启动时返回null）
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

  // 检查浏览器是否在运行
  getStatus() {
    return { connected: !!browserContext };
  },

  // 搜索进度
  setProgress(step, status, message) {
    progressData = { step, status, message };
  },

  getProgress() {
    return progressData;
  }
};
