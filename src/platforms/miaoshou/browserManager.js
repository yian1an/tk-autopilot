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
const { config } = require('../../utils/configLoader');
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

    console.log(
      '[妙手浏览器] 启动中，用户数据目录:', USER_DATA_DIR,
      config.proxy ? `(代理: ${config.proxy.host}:${config.proxy.port})` : '(直连)'
    );
    const launchOpts = {
      channel: 'chrome',              // 默认走 Playwright 自动定位的系统 Chrome（Mac/Windows/Linux 通用，Chromium 无法正常渲染 TinyMCE）
      headless: false,
      viewport: { width: 1400, height: 900 },
      args: [
        '--no-first-run', '--no-default-browser-check',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-extensions',
        '--js-flags=--max-old-space-size=1024',
        '--disable-session-crashed-bubble',
        '--disable-infobars',
        '--hide-crash-restore-bubble',
      ]
    };
    // 用户在 .env 显式指定 Chrome 可执行文件路径时优先使用（覆盖 channel 自动检测）
    if (process.env.CHROME_PATH) {
      launchOpts.executablePath = process.env.CHROME_PATH;
      delete launchOpts.channel;
      console.log('[妙手浏览器] 使用自定义 Chrome 路径:', process.env.CHROME_PATH);
    }
    if (config.proxy) launchOpts.proxy = { server: config.proxy.server };
    browserContext = await chromium.launchPersistentContext(USER_DATA_DIR, launchOpts);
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
