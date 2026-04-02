/**
 * 定价策略引擎
 *
 * 职责：
 * - 基于1688采购价计算各市场建议售价
 * - 考虑：采购成本 × 汇率 × 加价倍率
 * - 支持市场：马来西亚(MY)、泰国(TH)、新加坡(SG)
 * - 计算预估利润率
 */

const config = require('../../config/default.json');

// 市场配置：汇率（人民币→目标货币）、平台佣金率、运费估算
const MARKETS = {
  MY: {
    name: '马来西亚',
    flag: '\u{1F1F2}\u{1F1FE}',
    currency: 'RM',
    exchangeRate: 0.65,      // 1 CNY ≈ 0.65 MYR
    commissionRate: 0.05,    // TikTok Shop 佣金 5%
    shippingCost: 3.50,      // 预估运费（MYR）
  },
  TH: {
    name: '泰国',
    flag: '\u{1F1F9}\u{1F1ED}',
    currency: '\u0E3F',
    exchangeRate: 4.90,      // 1 CNY ≈ 4.90 THB
    commissionRate: 0.05,
    shippingCost: 25,        // 预估运费（THB）
  },
  SG: {
    name: '新加坡',
    flag: '\u{1F1F8}\u{1F1EC}',
    currency: 'S$',
    exchangeRate: 0.19,      // 1 CNY ≈ 0.19 SGD
    commissionRate: 0.06,
    shippingCost: 1.20,      // 预估运费（SGD）
  },
};

/**
 * 计算单个商品在所有市场的定价
 * @param {number} costPriceCNY - 1688采购价（人民币）
 * @param {number} markup - 加价倍率（默认从配置读取）
 * @returns {object} { MY: { sellingPrice, profitMargin, ... }, TH: {...}, SG: {...} }
 */
function calculatePricing(costPriceCNY, markup) {
  const multiplier = markup || config.pricing.defaultMarkup;
  const result = {};

  for (const [code, market] of Object.entries(MARKETS)) {
    const costInLocal = costPriceCNY * market.exchangeRate;
    const rawPrice = costInLocal * multiplier;
    // 凑整：向上取整到好看的价格
    const sellingPrice = roundPrice(rawPrice, code);
    const commission = sellingPrice * market.commissionRate;
    const profit = sellingPrice - costInLocal - commission - market.shippingCost;
    const profitMargin = sellingPrice > 0 ? (profit / sellingPrice) * 100 : 0;

    result[code] = {
      market: market.name,
      flag: market.flag,
      currency: market.currency,
      costInLocal: Number(costInLocal.toFixed(2)),
      sellingPrice: Number(sellingPrice.toFixed(2)),
      commission: Number(commission.toFixed(2)),
      shippingCost: market.shippingCost,
      profit: Number(profit.toFixed(2)),
      profitMargin: Number(profitMargin.toFixed(1)),
    };
  }

  return result;
}

/**
 * 价格凑整（让价格看起来更专业）
 */
function roundPrice(price, marketCode) {
  if (marketCode === 'TH') {
    // 泰铢凑整到 9 结尾
    return Math.ceil(price / 10) * 10 - 1;
  }
  // MYR / SGD 凑到 .90
  return Math.ceil(price) - 0.10;
}

module.exports = { calculatePricing, MARKETS };
