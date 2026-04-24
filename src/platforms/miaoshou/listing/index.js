/**
 * 上品流程 — 主编排
 *
 * 三种调用方式：
 *   1. listOneProduct(page, idx)       — 全自动跑完所有步骤
 *   2. runStep(stepNum, page, idx, ctx) — 单步执行（断点式API用）
 *   3. STEP_ORDER                      — 步骤顺序常量，前端自动模式用
 *
 * ctx 是跨步骤共享状态，由路由层持久化：{ productTitle }
 */
const progressManager = require('../../../shared/progressManager');
const { CATEGORY_SPECS, getSpecsByCategory, cleanShopNameFromText } = require('./helpers');

// 步骤模块
const step1SelectShop   = require('./step1-selectShop');
const step2OpenEditor   = require('./step2-openEditor');
const step3CleanTitle   = require('./step3-cleanTitle');
const step4RemoveLogo   = require('./step4-removeLogo');
const step5Pricing      = require('./step5-pricing');
const step7Logistics    = require('./step7-logistics');
const step8Countries    = require('./step8-countries');
const step9SyncShops    = require('./step9-syncShops');
const step10OtherShops  = require('./step10-otherShops');
const { step11CloseEditor, step12Publish } = require('./step12-publish');

// 步骤执行顺序（前端自动模式按此顺序依次调用）
const STEP_ORDER = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12];

// 步骤名称映射
const STEP_NAMES = {
  1: '选择店铺', 2: '打开编辑', 3: '清理标题', 4: '消除水印', 5: '定价和库存',
  7: '物流信息', 8: '多国家售卖', 9: '保存并同步', 10: '其他店铺',
  11: '关闭编辑', 12: '批量发布'
};

// ── 单步执行（同步，等完成后返回结果） ───────────────────────
// ctx.params：{ priceMultiplier, stock, watermarkOptions, defaultDesc }
async function runStep(stepNum, page, productIndex, ctx = {}) {
  const name = STEP_NAMES[stepNum] || `步骤${stepNum}`;
  const params = ctx.params || {};
  progressManager.setProgress('listing', stepNum, 'running', `${name}...`);
  console.log(`[上品] runStep(${stepNum}): ${name}, productIndex=${productIndex}, params=`, JSON.stringify(params));

  try {
    let result = {};
    let stepResult = null;
    switch (stepNum) {
      case 1:  await step1SelectShop(page, productIndex); break;
      case 2:  await step2OpenEditor(page, productIndex); break;
      case 3:  {
        const title = await step3CleanTitle(page, params);
        ctx.productTitle = title;
        result.productTitle = title;
        break;
      }
      case 4:  await step4RemoveLogo(page, params); break;
      case 5:  await step5Pricing(page, params); break;
      case 7:  stepResult = await step7Logistics(page); break;
      case 8:  await step8Countries(page, params); break;
      case 9:  await step9SyncShops(page); break;
      case 10: await step10OtherShops(page, params); break;
      case 11: await step11CloseEditor(page); break;
      case 12: await step12Publish(page, productIndex); break;
      default: throw new Error('未知步骤: ' + stepNum);
    }

    // 步骤可返回 { warning } 表示"完成但有警告"（例如步骤7类目未命中）
    if (stepResult && stepResult.warning) {
      progressManager.setProgress('listing', stepNum, 'warn', `${name} 完成（${stepResult.warning}）`);
      return { success: true, step: stepNum, warning: stepResult.warning, message: `${name} 完成（${stepResult.warning}）`, ...result };
    }
    progressManager.setProgress('listing', stepNum, 'done', `${name} 完成`);
    return { success: true, step: stepNum, message: `${name} 完成`, ...result };
  } catch (error) {
    console.error(`[上品] runStep(${stepNum}) 失败:`, error.message);
    await page.screenshot({ path: `debug-listing-step${stepNum}-error.png` }).catch(() => {});
    progressManager.setProgress('listing', stepNum, 'error', error.message);
    throw error;
  }
}

// ── 全自动流程 ───────────────────────────────────────────
async function listOneProduct(page, productIndex, params = {}) {
  const ctx = { productTitle: '', params };

  try {
    for (const stepNum of STEP_ORDER) {
      await runStep(stepNum, page, productIndex, ctx);
    }
    return { success: true, message: '上品完成' };
  } catch (error) {
    console.error('[上品] 失败:', error.message);
    await page.screenshot({ path: 'debug-listing-error.png' }).catch(() => {});
    progressManager.setProgress('listing', 0, 'error', '上品失败: ' + error.message);
    return { success: false, message: error.message };
  }
}

module.exports = {
  listOneProduct,
  runStep,
  STEP_ORDER,
  STEP_NAMES,
  getSpecsByCategory,
  cleanShopNameFromText,
  CATEGORY_SPECS
};
