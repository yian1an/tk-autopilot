/**
 * TK Autopilot - Express 主服务入口
 *
 * 职责：
 * - 启动 Express HTTP 服务
 * - 挂载静态文件服务 (public/)
 * - 挂载 API 路由 (/api)
 * - 初始化数据库连接
 */

// 1. 加载 .env（必须在 require 任何业务模块之前）
require('dotenv').config();

// 2. 注入 env → config 单例 + 启动前校验必需环境变量
const { validateOnBoot } = require('./src/utils/configLoader');
validateOnBoot();

const express = require('express');
const path = require('path');
const cors = require('cors');
const { initDatabase } = require('./src/db/database');
const browserManager = require('./src/platforms/alibaba1688/browserManager');
const miaoshouBrowser = require('./src/platforms/miaoshou/browserManager');
const apiRoutes = require('./src/api/routes');
const logger = require('./src/utils/logger');

const app = express();
const PORT = process.env.PORT || 3000;

// 中间件
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 静态文件服务
app.use(express.static(path.join(__dirname, 'public')));

// API 路由
app.use('/api', apiRoutes);

// SPA fallback - 所有非API请求返回 index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 清理过期图片（3天前）
function cleanupImages() {
  const dir = path.join(__dirname, 'public/images/products');
  try {
    if (!require('fs').existsSync(dir)) return;
    const files = require('fs').readdirSync(dir);
    const now = Date.now();
    const THREE_DAYS = 3 * 24 * 60 * 60 * 1000;
    let count = 0, totalSize = 0;
    files.forEach(f => {
      const fp = path.join(dir, f);
      const stat = require('fs').statSync(fp);
      if (now - stat.mtimeMs > THREE_DAYS) {
        totalSize += stat.size;
        require('fs').unlinkSync(fp);
        count++;
      }
    });
    console.log(`[清理] 删除过期图片: ${count} 张，释放: ${(totalSize / 1024 / 1024).toFixed(1)} MB`);
  } catch (err) {
    console.log('[清理] 图片清理跳过:', err.message);
  }
}

// 启动服务
async function start() {
  try {
    cleanupImages();
    await initDatabase();
    logger.info('数据库初始化完成');

    app.listen(PORT, () => {
      logger.info(`TK Autopilot 服务已启动: http://localhost:${PORT}`);
    });
  } catch (err) {
    logger.error('服务启动失败', err);
    process.exit(1);
  }
}

start();

// 优雅关闭：退出时关闭浏览器
process.on('SIGINT', async () => {
  logger.info('正在关闭...');
  await browserManager.close();
  await miaoshouBrowser.closeBrowser();
  process.exit(0);
});
process.on('SIGTERM', async () => {
  await browserManager.close();
  await miaoshouBrowser.closeBrowser();
  process.exit(0);
});
