/**
 * 数据库操作封装
 *
 * 职责：
 * - 初始化 SQLite 数据库连接（sql.js，纯JS实现）
 * - 执行 schema.sql 建表
 * - 提供 CRUD 操作的通用方法
 * - 自动持久化到磁盘
 */

const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');
const logger = require('../utils/logger');

const DB_PATH = path.join(__dirname, '../../data/tk-autopilot.db');
let db = null;

/**
 * 初始化数据库：加载或创建文件、执行建表语句
 */
async function initDatabase() {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const buffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  db.run('PRAGMA foreign_keys = ON');

  const schema = fs.readFileSync(
    path.join(__dirname, 'schema.sql'),
    'utf-8'
  );
  db.run(schema);

  // 兼容旧数据库：确保 products 表有 source 列
  try { db.run('ALTER TABLE products ADD COLUMN source TEXT NOT NULL DEFAULT \'1688\''); } catch (e) { /* 列已存在 */ }
  try { db.run("ALTER TABLE user_preferences ADD COLUMN source TEXT DEFAULT '1688'"); } catch (e) { /* 列已存在 */ }

  saveToFile();
  logger.info('数据库表结构已同步');
  return db;
}

/**
 * 持久化数据库到磁盘
 */
function saveToFile() {
  if (!db) return;
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

/**
 * 获取数据库实例
 */
function getDb() {
  if (!db) throw new Error('数据库未初始化，请先调用 initDatabase()');
  return db;
}

module.exports = { initDatabase, getDb, saveToFile };
