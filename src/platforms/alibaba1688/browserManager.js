const { chromium } = require('playwright-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
chromium.use(StealthPlugin());
const path = require('path');
const os = require('os');
const progressManager = require('../../shared/progressManager');
const { config } = require('../../utils/configLoader');

const USER_DATA_DIR = path.join(os.homedir(), '.tk-autopilot-1688-data');
let browserContext = null;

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

    console.log('[浏览器] 正在启动...', config.proxy ? `(代理: ${config.proxy.host}:${config.proxy.port})` : '(直连)');
    const launchOpts = {
      headless: false,
      viewport: { width: 1280, height: 800 },
      args: ['--no-first-run', '--no-default-browser-check']
    };
    // 用户在 .env 显式指定 Chrome 可执行文件路径时使用
    if (process.env.CHROME_PATH) {
      launchOpts.executablePath = process.env.CHROME_PATH;
      console.log('[浏览器] 使用自定义 Chrome 路径:', process.env.CHROME_PATH);
    }
    if (config.proxy) launchOpts.proxy = { server: config.proxy.server };
    browserContext = await chromium.launchPersistentContext(USER_DATA_DIR, launchOpts);
    browserContext.on('close', () => {
      console.log('[浏览器] 1688浏览器已关闭');
      browserContext = null;
    });
    const checkAllClosed = async () => {
      if (!browserContext) return;
      try {
        const alive = browserContext.pages().filter(p => !p.isClosed());
        if (alive.length === 0) {
          console.log('[浏览器] 1688所有页面已关闭，自动收尾');
          const ctx = browserContext;
          browserContext = null;
          await ctx.close().catch(() => {});
        }
      } catch { browserContext = null; }
    };
    browserContext.on('page', p => p.on('close', checkAllClosed));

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
    if (!browserContext) return { connected: false };
    try {
      const pages = browserContext.pages().filter(p => !p.isClosed());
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
  },

  // 关闭浏览器
  async close() {
    if (browserContext) {
      await browserContext.close().catch(() => {});
      browserContext = null;
    }
  },

  // 搜索进度（委托给 progressManager）
  setProgress(step, status, message) {
    progressManager.setProgress('1688', step, status, message);
  },

  getProgress() {
    return progressManager.getProgress('1688');
  }
};
