/**
 * 日志工具
 *
 * 职责：
 * - 统一日志输出格式
 * - 按级别（info/warn/error）分类输出
 * - 后续可扩展为写入文件或外部日志服务
 */

const LEVELS = { info: 'INFO', warn: 'WARN', error: 'ERROR' };

function formatTime() {
  return new Date().toISOString();
}

function log(level, message, data) {
  const prefix = `[${formatTime()}] [${level}]`;
  if (data) {
    console.log(`${prefix} ${message}`, data);
  } else {
    console.log(`${prefix} ${message}`);
  }
}

module.exports = {
  info: (msg, data) => log(LEVELS.info, msg, data),
  warn: (msg, data) => log(LEVELS.warn, msg, data),
  error: (msg, data) => log(LEVELS.error, msg, data),
};
