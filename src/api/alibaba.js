/**
 * 1688 开放平台 API 封装
 *
 * 职责：
 * - 调用 1688 分销 API 搜索商品
 * - API签名：urlPath + 参数按key排序拼接 + HMAC-SHA1
 * - 未配置凭证或API失败时自动降级为 Mock 数据
 */

const crypto = require('crypto');
const config = require('../../config/default.json');
const logger = require('../utils/logger');

const { appKey, appSecret, accessToken, apiUrl } = config.alibaba;
const isMockMode = !appKey || !appSecret;

if (isMockMode) {
  logger.info('1688 API: Mock 模式（未配置 appKey）');
} else {
  logger.info(`1688 API: 真实模式 appKey=${appKey}`);
}

// ===== 1688 API 签名 =====

/**
 * 1688 开放平台签名算法
 * 签名过程：urlPath + 所有参数按key字典序拼接值 → HMAC-SHA1(appSecret) → hex大写
 * @param {string} urlPath - API路径，如 "param2/1/com.alibaba.fenxiao/product.keywords.search/8900788"
 * @param {object} params - 请求参数（不含 _aop_signature）
 */
function sign(urlPath, params) {
  // 按key字典序排列，拼接 key+value
  const sorted = Object.keys(params).sort();
  const paramStr = sorted.map(k => k + params[k]).join('');
  // 待签名字符串 = urlPath + 参数串
  const toSign = urlPath + paramStr;
  const hmac = crypto.createHmac('sha1', appSecret);
  hmac.update(toSign, 'utf8');
  return hmac.digest('hex').toUpperCase();
}

/**
 * 搜索商品 - com.alibaba.fenxiao/product.keywords.search
 */
async function searchProducts(keyword, options = {}) {
  const { page = 1, pageSize = 20, priceStart, priceEnd } = options;

  // Mock fallback
  if (isMockMode) {
    return mockSearch(keyword, { page, pageSize });
  }

  try {
    const result = await apiKeywordSearch(keyword, { page, pageSize, priceStart, priceEnd });
    if (result && result.items && result.items.length > 0) {
      return result;
    }
    // 空结果也返回
    return result || { total: 0, items: [] };
  } catch (err) {
    logger.error('1688 API 调用失败，降级为 Mock 数据', err.message);
    return mockSearch(keyword, { page, pageSize });
  }
}

/**
 * 调用 1688 关键词搜索 API
 * 1688分销API要求业务参数以 param=JSON 格式传递
 */
async function apiKeywordSearch(keyword, { page, pageSize, priceStart, priceEnd }) {
  const apiNamespace = 'com.alibaba.fenxiao';
  const apiName = 'product.keywords.search';
  const apiVersion = '1';
  const urlPath = `param2/${apiVersion}/${apiNamespace}/${apiName}/${appKey}`;

  // 业务参数打包为 JSON
  const paramObj = {
    keywords: keyword || '饰品',
    pageNum: page,
    pageSize: pageSize,
  };
  if (priceStart != null && priceStart !== '') paramObj.priceStart = Number(priceStart);
  if (priceEnd != null && priceEnd !== '') paramObj.priceEnd = Number(priceEnd);

  // 请求参数（access_token + param JSON）
  const params = {
    access_token: accessToken,
    param: JSON.stringify(paramObj),
  };

  // 生成签名
  params._aop_signature = sign(urlPath, params);

  const url = `${apiUrl}/${urlPath}`;
  const body = new URLSearchParams(params).toString();

  logger.info(`1688 API 请求: keyword="${keyword}", page=${page}, pageSize=${pageSize}`);

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
    },
    body,
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }

  const data = await response.json();

  // 检查错误
  if (data.error_code || data.errorCode) {
    const errMsg = data.error_message || data.errorMessage || data.error_code || 'Unknown';
    logger.error(`1688 API 错误: ${errMsg}`, data);
    throw new Error(`1688 API: ${errMsg}`);
  }

  // 解析结果
  return normalizeSearchResult(data);
}

/**
 * 标准化搜索结果
 * 1688 分销API实际返回结构：
 * {
 *   result: {
 *     success: true,
 *     result: [ { offerId, subject, offerImage, offerPrice, companyInfo, ... } ],
 *     pageInfo: { currentPage, pageSize, totalPage, totalRecords }
 *   }
 * }
 */
function normalizeSearchResult(raw) {
  const wrapper = raw.result || raw;
  const productList = wrapper.result || wrapper.products || wrapper.data || [];
  const pageInfo = wrapper.pageInfo || {};
  const total = pageInfo.totalRecords || wrapper.totalCount || wrapper.total || productList.length;

  const items = (Array.isArray(productList) ? productList : []).map(normalizeProduct);

  logger.info(`1688 API 返回: ${items.length} 个商品, 总计 ${total}`);
  return { total, items };
}

/**
 * 标准化单个商品数据
 * 将 1688 API 字段映射为内部统一格式
 */
function normalizeProduct(raw) {
  // 图片提取
  let imageUrl = '';
  if (raw.offerImage) {
    // offerImage 可能是对象 { imageUrl: '...' } 或字符串数组
    if (typeof raw.offerImage === 'string') {
      imageUrl = raw.offerImage;
    } else if (raw.offerImage.imageUrl) {
      imageUrl = raw.offerImage.imageUrl;
    } else if (Array.isArray(raw.offerImage.images)) {
      imageUrl = raw.offerImage.images[0] || '';
    }
  }
  if (!imageUrl && raw.imageUrl) {
    imageUrl = raw.imageUrl;
  }
  // 确保 https
  if (imageUrl && imageUrl.startsWith('//')) {
    imageUrl = 'https:' + imageUrl;
  }

  // 价格提取 - 优先取分销价(consignPrice)，其次普通价
  let price = 0;
  if (raw.offerPrice) {
    // consignPrice 是分销价（代发价），price 是零售价
    price = parseFloat(raw.offerPrice.consignPrice || raw.offerPrice.price || 0);
  }
  if (!price && raw.price) {
    price = parseFloat(raw.price);
  }

  // 供应商信息
  let supplierName = '';
  let city = '';
  if (raw.companyInfo) {
    supplierName = raw.companyInfo.companyName || '';
    city = raw.companyInfo.city || '';
  }
  if (!supplierName && raw.supplierName) {
    supplierName = raw.supplierName;
  }

  // 服务标签
  const tags = [];
  if (raw.offerTradeServiceInfo) {
    const services = Array.isArray(raw.offerTradeServiceInfo)
      ? raw.offerTradeServiceInfo
      : [raw.offerTradeServiceInfo];
    services.forEach(s => {
      if (typeof s === 'string') tags.push(s);
      else if (s.serviceName) tags.push(s.serviceName);
      else if (s.name) tags.push(s.name);
    });
  }
  if (raw.tags && Array.isArray(raw.tags)) {
    tags.push(...raw.tags);
  }

  // 质量评分
  let rating = 0;
  if (raw.qualityEvaluation) {
    rating = parseFloat(raw.qualityEvaluation.compositeScore || 0);
  }
  if (!rating) {
    rating = parseFloat(raw.rating || 0);
  }
  // 1688质量分通常是 0-5，如果为0给默认值
  if (rating <= 0) rating = 4.5;
  if (rating > 5) rating = (rating / 20).toFixed(1); // 如果是百分制转5分制

  // 月销量
  let sales = 0;
  if (raw.monthSold != null) sales = parseInt(raw.monthSold) || 0;
  else if (raw.sales != null) sales = parseInt(raw.sales) || 0;
  else if (raw.quantitySumMonth != null) sales = parseInt(raw.quantitySumMonth) || 0;

  const offerId = String(raw.offerId || raw.id || '');

  return {
    id: offerId,
    title: raw.subject || raw.title || '',
    imageUrl,
    price,
    minOrder: parseInt(raw.minOrder || raw.beginAmount || 1),
    sales,
    rating: Number(parseFloat(rating).toFixed(1)),
    supplierName: city ? `${supplierName} · ${city}` : supplierName,
    category: raw.categoryName || raw.category || '',
    tags: tags.slice(0, 4), // 最多4个标签
    sourceUrl: offerId ? `https://detail.1688.com/offer/${offerId}.html` : '',
  };
}

/**
 * 获取商品详情
 */
async function getProductDetail(productId) {
  if (isMockMode) {
    return MOCK_PRODUCTS.find(p => p.id === productId) || null;
  }
  // 真实API暂用搜索ID查找
  return null;
}

/**
 * 图片搜索同款
 */
async function searchByImage(imageUrl) {
  if (isMockMode) {
    const count = 5 + Math.floor(Math.random() * 4);
    const shuffled = [...MOCK_PRODUCTS].sort(() => Math.random() - 0.5);
    return { total: count, items: shuffled.slice(0, count) };
  }
  // 真实图搜API待接入
  return { total: 0, items: [] };
}

// ===== Mock 数据 =====

const MOCK_PRODUCTS = [
  { id: '688001', title: '波西米亚风编织手链 多层串珠手镯 民族风手饰女', imageUrl: '/images/placeholder.svg', price: 3.80, minOrder: 10, sales: 12500, rating: 4.8, supplierName: '义乌锦绣饰品厂', category: '手链', tags: ['一件代发', '包邮', '超级工厂'], sourceUrl: 'https://detail.1688.com/offer/688001.html' },
  { id: '688002', title: '925银针珍珠耳环 法式优雅耳钉 防过敏高级感耳饰', imageUrl: '/images/placeholder.svg', price: 5.20, minOrder: 5, sales: 28900, rating: 4.9, supplierName: '青岛诗琳饰品有限公司', category: '耳饰', tags: ['一件代发', '7天无理由', '超级工厂'], sourceUrl: 'https://detail.1688.com/offer/688002.html' },
  { id: '688003', title: '钛钢蛇骨项链 欧美嘻哈风粗链条 不掉色锁骨链', imageUrl: '/images/placeholder.svg', price: 8.50, minOrder: 3, sales: 8700, rating: 4.7, supplierName: '广州潮邦首饰批发', category: '项链', tags: ['一件代发', '48小时发货'], sourceUrl: 'https://detail.1688.com/offer/688003.html' },
  { id: '688004', title: '韩版大肠发圈套装 丝绒缎面发绳 扎头绳发饰女', imageUrl: '/images/placeholder.svg', price: 1.20, minOrder: 50, sales: 56000, rating: 4.6, supplierName: '义乌美思达发饰', category: '发饰', tags: ['一件代发', '包邮', '爆款'], sourceUrl: 'https://detail.1688.com/offer/688004.html' },
  { id: '688005', title: '小众设计亚克力手机链 Y2K风手机挂绳 串珠手机装饰', imageUrl: '/images/placeholder.svg', price: 2.80, minOrder: 20, sales: 34200, rating: 4.8, supplierName: '东莞创意数码配件', category: '手机配饰', tags: ['一件代发', '包邮', '新品'], sourceUrl: 'https://detail.1688.com/offer/688005.html' },
  { id: '688006', title: '复古宫廷风珍珠发夹 鲨鱼夹抓夹 气质盘发神器', imageUrl: '/images/placeholder.svg', price: 4.50, minOrder: 10, sales: 19800, rating: 4.7, supplierName: '浙江美饰源工厂', category: '发饰', tags: ['超级工厂', '48小时发货'], sourceUrl: 'https://detail.1688.com/offer/688006.html' },
  { id: '688007', title: '不锈钢情侣戒指 简约磨砂指环 钛钢不掉色尾戒', imageUrl: '/images/placeholder.svg', price: 6.80, minOrder: 5, sales: 15600, rating: 4.9, supplierName: '温州恒达饰品厂', category: '戒指', tags: ['一件代发', '7天无理由', '超级工厂'], sourceUrl: 'https://detail.1688.com/offer/688007.html' },
  { id: '688008', title: '天然水晶能量手串 紫水晶粉晶黑曜石 转运珠手链', imageUrl: '/images/placeholder.svg', price: 12.00, minOrder: 3, sales: 7800, rating: 4.8, supplierName: '东海水晶工艺品', category: '手链', tags: ['一件代发', '产地直供'], sourceUrl: 'https://detail.1688.com/offer/688008.html' },
  { id: '688009', title: '网红爆款蝴蝶结耳环 甜酷风耳坠 ins小众设计耳饰', imageUrl: '/images/placeholder.svg', price: 2.50, minOrder: 20, sales: 41000, rating: 4.5, supplierName: '义乌潮流饰品城', category: '耳饰', tags: ['一件代发', '包邮', '爆款'], sourceUrl: 'https://detail.1688.com/offer/688009.html' },
  { id: '688010', title: '多巴胺彩色串珠项链 Y2K甜美拼色 夏日海滩项链', imageUrl: '/images/placeholder.svg', price: 4.20, minOrder: 10, sales: 23500, rating: 4.7, supplierName: '广州番禺珠宝城', category: '项链', tags: ['一件代发', '包邮', '新品'], sourceUrl: 'https://detail.1688.com/offer/688010.html' },
  { id: '688011', title: '糖果色亚克力手镯 宽版树脂开口手环 复古手饰', imageUrl: '/images/placeholder.svg', price: 3.50, minOrder: 20, sales: 18200, rating: 4.6, supplierName: '东莞华艺塑胶制品', category: '手链', tags: ['一件代发', '48小时发货'], sourceUrl: 'https://detail.1688.com/offer/688011.html' },
  { id: '688012', title: '高级感锆石耳线 长款流苏耳环 气质百搭耳饰女', imageUrl: '/images/placeholder.svg', price: 7.80, minOrder: 5, sales: 9400, rating: 4.9, supplierName: '青岛明珠饰品', category: '耳饰', tags: ['7天无理由', '超级工厂'], sourceUrl: 'https://detail.1688.com/offer/688012.html' },
  { id: '688013', title: '个性朋克风手机壳挂链 金属十字架手机绳 潮酷配饰', imageUrl: '/images/placeholder.svg', price: 5.60, minOrder: 10, sales: 11300, rating: 4.5, supplierName: '深圳数码配件源头厂', category: '手机配饰', tags: ['一件代发', '包邮'], sourceUrl: 'https://detail.1688.com/offer/688013.html' },
  { id: '688014', title: '法式复古丝带蝴蝶结发卡 少女心顶夹 日系发饰', imageUrl: '/images/placeholder.svg', price: 2.00, minOrder: 30, sales: 38700, rating: 4.7, supplierName: '义乌蜜蜂饰品', category: '发饰', tags: ['一件代发', '包邮', '爆款'], sourceUrl: 'https://detail.1688.com/offer/688014.html' },
  { id: '688015', title: '18K金色叠戴戒指套装 极简细圈 冷淡风食指戒女', imageUrl: '/images/placeholder.svg', price: 9.90, minOrder: 5, sales: 6200, rating: 4.8, supplierName: '广州白云饰品批发', category: '戒指', tags: ['超级工厂', '7天无理由'], sourceUrl: 'https://detail.1688.com/offer/688015.html' },
  { id: '688016', title: '可爱卡通软陶耳环 水果花朵耳钉 甜系少女耳饰', imageUrl: '/images/placeholder.svg', price: 1.80, minOrder: 50, sales: 52000, rating: 4.4, supplierName: '义乌创意手工坊', category: '耳饰', tags: ['一件代发', '包邮', '爆款'], sourceUrl: 'https://detail.1688.com/offer/688016.html' },
  { id: '688017', title: '极简钛钢双层脚链 不掉色蛇骨链 海滩度假脚饰', imageUrl: '/images/placeholder.svg', price: 5.50, minOrder: 10, sales: 14100, rating: 4.6, supplierName: '温州不锈钢饰品厂', category: '手链', tags: ['一件代发', '48小时发货'], sourceUrl: 'https://detail.1688.com/offer/688017.html' },
  { id: '688018', title: '珍珠花朵手机挂件 少女心手机壳装饰链 可爱挂饰', imageUrl: '/images/placeholder.svg', price: 3.20, minOrder: 20, sales: 27600, rating: 4.7, supplierName: '义乌小商品城', category: '手机配饰', tags: ['一件代发', '包邮', '新品'], sourceUrl: 'https://detail.1688.com/offer/688018.html' },
  { id: '688019', title: '韩式ins风金属盘发器 U型发簪 气质发钗丸子头神器', imageUrl: '/images/placeholder.svg', price: 4.80, minOrder: 10, sales: 16900, rating: 4.8, supplierName: '浙江金华饰品', category: '发饰', tags: ['超级工厂', '产地直供'], sourceUrl: 'https://detail.1688.com/offer/688019.html' },
  { id: '688020', title: '欧美夸张金属耳环 大圆圈耳圈 几何设计感耳饰', imageUrl: '/images/placeholder.svg', price: 6.50, minOrder: 10, sales: 21300, rating: 4.6, supplierName: '广州海珠饰品城', category: '耳饰', tags: ['一件代发', '包邮', '超级工厂'], sourceUrl: 'https://detail.1688.com/offer/688020.html' },
];

function mockSearch(keyword, { page, pageSize }) {
  let results = [...MOCK_PRODUCTS];
  if (keyword) {
    // 拆词模糊匹配：任一字词命中即可
    const chars = [...new Set(keyword.toLowerCase().replace(/\s+/g, ''))];
    results = results.map(p => {
      const text = (p.title + p.category + p.tags.join('')).toLowerCase();
      const hits = chars.filter(c => text.includes(c)).length;
      return { ...p, _hits: hits };
    })
    .filter(p => p._hits > 0)
    .sort((a, b) => b._hits - a._hits);
  }
  const total = results.length;
  const start = (page - 1) * pageSize;
  const items = results.slice(start, start + pageSize).map(({ _hits, ...p }) => p);
  return { total, page, pageSize, items };
}

/**
 * Mock fallback - 直接返回模拟数据
 */
function mockFallback(keyword) {
  return mockSearch(keyword, { page: 1, pageSize: 20 });
}

module.exports = { searchProducts, getProductDetail, searchByImage, mockFallback, isMockMode };
