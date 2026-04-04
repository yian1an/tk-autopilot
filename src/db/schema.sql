-- TK Autopilot 数据库表结构
-- 使用 SQLite，开发阶段轻量方案

-- 用户表
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    miaoshou_cookie TEXT,                -- 妙手平台登录Cookie，用于RPA操作
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 候选商品表（从1688等渠道采集的商品）
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL DEFAULT '1688',  -- 商品来源平台
    source_url TEXT,                      -- 源商品链接
    title TEXT NOT NULL,                  -- 商品标题（原文）
    image_url TEXT,                       -- 主图URL
    cost_price REAL,                      -- 采购成本价（人民币）
    status TEXT DEFAULT 'pending',        -- pending / approved / rejected / listed
    filter_score INTEGER DEFAULT 0,       -- AI选品评分 0-100
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 选品过滤规则表
CREATE TABLE IF NOT EXISTS filter_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    rule_name TEXT NOT NULL,              -- 规则名称
    min_price REAL,                       -- 最低采购价
    max_price REAL,                       -- 最高采购价
    min_sales INTEGER,                    -- 最低月销量
    categories TEXT,                      -- 目标类目（JSON数组）
    keywords TEXT,                        -- 关键词过滤（JSON数组）
    max_competitors INTEGER DEFAULT 50,   -- 最大竞品数量阈值
    threshold INTEGER DEFAULT 60,        -- AI推荐阈值 0-100
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 上品记录表（已上架到TikTok Shop的商品）
CREATE TABLE IF NOT EXISTS listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    shop_name TEXT,                       -- 店铺名称
    market TEXT DEFAULT 'US',             -- 目标市场（US/UK/MY等）
    title_translated TEXT,               -- 翻译后的商品标题
    selling_price REAL,                  -- 售卖价格（目标市场货币）
    status TEXT DEFAULT 'draft',         -- draft / listing / active / failed
    listed_at DATETIME,
    FOREIGN KEY (product_id) REFERENCES products(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 任务队列表（异步任务：采集、翻译、上品等）
CREATE TABLE IF NOT EXISTS task_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    task_type TEXT NOT NULL,              -- scrape / translate / list / filter
    payload TEXT,                         -- 任务参数（JSON）
    status TEXT DEFAULT 'pending',       -- pending / running / completed / failed
    result TEXT,                         -- 任务结果（JSON）
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 用户审美偏好记录（每次通过/跳过记录一条）
CREATE TABLE IF NOT EXISTS user_preferences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id TEXT NOT NULL,
    product_title TEXT,
    product_image TEXT,
    product_price REAL,
    product_category TEXT,
    action TEXT NOT NULL,               -- approve / skip
    vision_score INTEGER,
    vision_detail TEXT,                  -- JSON
    rule_score INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- AI 生成的用户审美画像
CREATE TABLE IF NOT EXISTS aesthetic_profile (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_data TEXT NOT NULL,           -- JSON：风格偏好、颜色偏好等
    sample_count INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_products_score ON products(filter_score);
CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status);
CREATE INDEX IF NOT EXISTS idx_task_queue_status ON task_queue(status);
CREATE INDEX IF NOT EXISTS idx_user_preferences_action ON user_preferences(action);
CREATE INDEX IF NOT EXISTS idx_user_preferences_product ON user_preferences(product_id);
