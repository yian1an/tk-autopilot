/**
 * AI 选品过滤引擎
 *
 * 职责：
 * - 根据用户定义的规则对商品进行多维度评分
 * - 评分维度：价格匹配、销量权重、品类匹配、关键词匹配
 * - 输出 0-100 的综合评分（filter_score）
 * - 支持无规则时使用默认评分
 */

const config = require('../../config/default.json');
const vision = require('./vision');

// 各维度权重（总和 = 1.0）
const WEIGHTS = {
  price: 0.30,
  sales: 0.25,
  category: 0.25,
  keyword: 0.20,
};

/**
 * 对单个商品进行评分
 * @param {object} product - 商品数据
 * @param {object} rules - 过滤规则 { minPrice, maxPrice, minSales, categories, keywords, maxCompetitors }
 * @returns {object} { score, breakdown }
 */
function scoreProduct(product, rules = {}) {
  const breakdown = {};

  // 1. 价格匹配度 (0-100)
  breakdown.price = scorePriceFit(product.price, rules.minPrice, rules.maxPrice);

  // 2. 销量权重 (0-100)
  breakdown.sales = scoreSales(product.sales, rules.minSales);

  // 3. 品类匹配 (0 or 100)
  breakdown.category = scoreCategoryMatch(product.category, rules.categories);

  // 4. 关键词匹配 (0-100)
  breakdown.keyword = scoreKeywordMatch(product.title, rules.keywords);

  // 综合加权评分
  const score = Math.round(
    breakdown.price * WEIGHTS.price +
    breakdown.sales * WEIGHTS.sales +
    breakdown.category * WEIGHTS.category +
    breakdown.keyword * WEIGHTS.keyword
  );

  return { score: Math.min(100, Math.max(0, score)), breakdown };
}

/**
 * 批量评分
 * @param {array} products - 商品列表
 * @param {object} rules - 过滤规则
 * @returns {array} 带评分的商品列表，按分数降序排列
 */
function filterProducts(products, rules = {}) {
  const threshold = rules.threshold ?? config.ai.minFilterScore;

  const scored = products.map(product => {
    const { score, breakdown } = scoreProduct(product, rules);
    return { ...product, filterScore: score, scoreBreakdown: breakdown };
  });

  // 按分数降序排列
  scored.sort((a, b) => b.filterScore - a.filterScore);

  // 标记推荐状态
  return scored.map(item => ({
    ...item,
    recommended: item.filterScore >= threshold,
  }));
}

// ===== 评分子函数 =====

function scorePriceFit(price, minPrice, maxPrice) {
  // 无规则时，基于通用"合理区间"打分（2-15元是配饰甜蜜区间）
  if (minPrice == null && maxPrice == null) {
    if (price >= 2 && price <= 15) return 90;
    if (price >= 1 && price <= 25) return 70;
    return 40;
  }

  const min = minPrice ?? 0;
  const max = maxPrice ?? Infinity;

  if (price >= min && price <= max) {
    // 在区间内，越靠近中位数得分越高
    if (max === Infinity) return 85;
    const mid = (min + max) / 2;
    const range = (max - min) / 2;
    const distance = Math.abs(price - mid) / range;
    return Math.round(100 - distance * 25);
  }

  // 超出区间，根据偏离程度扣分
  if (price < min) {
    const ratio = price / min;
    return Math.round(Math.max(0, ratio * 50));
  }
  if (max !== Infinity) {
    const ratio = max / price;
    return Math.round(Math.max(0, ratio * 50));
  }
  return 30;
}

function scoreSales(sales, minSales) {
  if (sales == null || sales === 0) return 20;

  // 无最低销量要求时，根据绝对值打分
  if (minSales == null || minSales === 0) {
    if (sales >= 30000) return 100;
    if (sales >= 10000) return 90;
    if (sales >= 5000) return 80;
    if (sales >= 1000) return 65;
    if (sales >= 100) return 45;
    return 25;
  }

  // 有最低销量要求
  if (sales >= minSales) {
    const ratio = sales / minSales;
    if (ratio >= 5) return 100;
    if (ratio >= 2) return 90;
    return 75;
  }

  // 未达标
  const ratio = sales / minSales;
  return Math.round(Math.max(0, ratio * 60));
}

function scoreCategoryMatch(productCategory, targetCategories) {
  if (!targetCategories || targetCategories.length === 0) return 80;

  const cats = typeof targetCategories === 'string'
    ? JSON.parse(targetCategories)
    : targetCategories;

  if (cats.length === 0) return 80;

  return cats.some(c => productCategory.includes(c) || c.includes(productCategory))
    ? 100
    : 15;
}

function scoreKeywordMatch(title, keywords) {
  if (!keywords || keywords.length === 0) return 70;

  const kws = typeof keywords === 'string' ? JSON.parse(keywords) : keywords;
  if (kws.length === 0) return 70;

  const titleLower = title.toLowerCase();
  const matched = kws.filter(kw => titleLower.includes(kw.toLowerCase()));
  const matchRatio = matched.length / kws.length;

  if (matchRatio >= 0.8) return 100;
  if (matchRatio >= 0.5) return 80;
  if (matchRatio > 0) return 55;
  return 10;
}

/**
 * 综合评分：视觉AI(60%) + 规则引擎(40%)
 */
async function calculateCombinedScore(product) {
  const { score: ruleScore } = scoreProduct(product);

  let visionResult = null;
  if (product.imageUrl && product.imageUrl.startsWith('http')) {
    visionResult = await vision.analyzeProductImage(
      product.imageUrl,
      product.title || '',
      product.category || '时尚配饰'
    );
  }

  if (visionResult && visionResult.totalScore) {
    const combinedScore = Math.round(visionResult.totalScore * 0.6 + ruleScore * 0.4);
    return {
      totalScore: combinedScore,
      ruleScore: ruleScore,
      visionScore: visionResult.totalScore,
      visionDetail: visionResult.scores,
      recommendation: visionResult.recommendation,
      summary: visionResult.summary
    };
  }

  return {
    totalScore: ruleScore,
    ruleScore: ruleScore,
    visionScore: null,
    visionDetail: null,
    recommendation: null,
    summary: null
  };
}

module.exports = { scoreProduct, filterProducts, calculateCombinedScore };
