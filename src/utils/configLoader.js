/**
 * configLoader — 环境变量 → config 单例的注入与校验
 *
 * 职责：
 * 1. 读取 process.env 并合并到 config/default.json 加载的对象上
 *    （Node 模块缓存让所有 require 拿到同一对象，因此其它文件不需要改动 import）
 * 2. 启动校验：QWEN_API_KEY 缺失则打印提示并退出
 * 3. 代理可选：未配置时保持 config.proxy = null，调用方按需走代理或直连
 * 4. getStatus() 给前端 /api/system/config-status 返回展示用的状态（不暴露 key）
 */

const path = require('path');
const config = require(path.join(__dirname, '../../config/default.json'));

// ── 1. 注入环境变量 ─────────────────────────────────────────
config.qwen = config.qwen || {};
config.qwen.apiKey = process.env.QWEN_API_KEY || '';

config.alibaba = config.alibaba || {};
config.alibaba.appKey      = process.env.ALIBABA_APP_KEY      || config.alibaba.appKey      || '';
config.alibaba.appSecret   = process.env.ALIBABA_APP_SECRET   || config.alibaba.appSecret   || '';
config.alibaba.accessToken = process.env.ALIBABA_ACCESS_TOKEN || config.alibaba.accessToken || '';

config.deepseek = {
  apiKey: process.env.DEEPSEEK_API_KEY || '',
};

// 代理：兼容多种格式（http://host:port / host:port），未设置则 null
config.proxy = parseProxy(process.env.HTTP_PROXY || process.env.HTTPS_PROXY || '');


/**
 * 把代理字符串解析成多种用法的对象，给 axios + Playwright 复用。
 * 入参示例：'http://127.0.0.1:7897' 或 '127.0.0.1:7897'
 * 出参：null（未配置）或 { server, host, port, axios }
 */
function parseProxy(url) {
  if (!url || !url.trim()) return null;
  const stripped = url.trim().replace(/^https?:\/\//, '');
  const [host, portStr] = stripped.split(':');
  const port = parseInt(portStr, 10);
  if (!host || !port) return null;
  return {
    server: `http://${host}:${port}`,                       // Playwright launch options
    host, port,                                              // 原始值
    axios: { protocol: 'http', host, port },                 // axios { proxy: ... }
  };
}


// ── 2. 启动校验 ─────────────────────────────────────────────
function validateOnBoot() {
  const missing = [];
  if (!config.qwen.apiKey || /sk-your/i.test(config.qwen.apiKey)) {
    missing.push('QWEN_API_KEY');
  }
  if (missing.length === 0) return;

  console.error('\n══════════════════════════════════════════════════');
  console.error('  ❌ 启动失败：缺少必需的环境变量');
  console.error('══════════════════════════════════════════════════');
  for (const k of missing) console.error(`    · ${k}`);
  console.error('\n  请按以下步骤配置：');
  console.error('    1. 项目根目录复制模板：');
  console.error('         cp .env.example .env');
  console.error('    2. 编辑 .env 填入你的 API Key');
  console.error('    3. 重新启动服务：node server.js');
  console.error('\n  Qwen API Key 申请地址：');
  console.error('    https://bailian.console.aliyun.com/cn-beijing?tab=model#/api-key');
  console.error('══════════════════════════════════════════════════\n');
  process.exit(1);
}


// ── 3. 给前端展示用的状态（不暴露 key 值）────────────────────
function getStatus() {
  const qwenOk = config.qwen.apiKey && !/sk-your/i.test(config.qwen.apiKey);
  const alibabaOk =
    config.alibaba.appKey &&
    config.alibaba.appSecret &&
    config.alibaba.accessToken &&
    !/your/i.test(config.alibaba.appKey);
  const deepseekOk = config.deepseek.apiKey && !/sk-your/i.test(config.deepseek.apiKey);
  return {
    qwen:     qwenOk     ? 'configured' : 'missing',
    alibaba:  alibabaOk  ? 'configured' : 'unused',     // 当前项目未启用
    deepseek: deepseekOk ? 'configured' : 'unused',     // 预留
    proxy:    config.proxy ? `${config.proxy.host}:${config.proxy.port}` : null,
    proxyEnabled: !!config.proxy,
  };
}


module.exports = { config, validateOnBoot, getStatus, parseProxy };
