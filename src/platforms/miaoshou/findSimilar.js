const miaoshouBrowser = require('./browserManager');
const progressManager = require('../../shared/progressManager');
const axios = require('axios');
const path = require('path');
const config = require(path.join(__dirname, '../../../config/default.json'));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * 下载图片转base64（走代理）
 */
async function imageToBase64(url) {
  const resp = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 15000,
    maxRedirects: 5,
    headers: {
      'Referer': 'https://www.1688.com/',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    },
    proxy: { protocol: 'http', host: '127.0.0.1', port: 7890 },
  });
  const base64 = Buffer.from(resp.data).toString('base64');
  const contentType = resp.headers['content-type'] || 'image/jpeg';
  return `data:${contentType};base64,${base64}`;
}

/**
 * 用 Qwen-VL 对比两张商品图片是否同一款
 */
async function compareImages(img1Url, img2Url) {
  try {
    let b64_1, b64_2;
    try { b64_1 = await imageToBase64(img1Url); } catch (e) {
      console.error('[找同款] 图片1下载失败:', e.message);
      return { identical: false, confidence: 0, reason: '图片1下载失败' };
    }
    try { b64_2 = await imageToBase64(img2Url); } catch (e) {
      console.error('[找同款] 图片2下载失败:', e.message);
      return { identical: false, confidence: 0, reason: '图片2下载失败' };
    }

    const response = await axios.post(config.qwen.apiUrl, {
      model: config.qwen.model,
      messages: [{
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: b64_1 } },
          { type: 'image_url', image_url: { url: b64_2 } },
          { type: 'text', text: '这两张图片展示的是否是完全同一款产品？请从外观、款式、颜色、细节、材质五个方面逐一对比。注意：相似但有任何明显细节不同就不算相同。请严格按以下JSON格式返回，不要返回其他内容：{"identical": true或false, "confidence": 1到10的整数, "differences": ["不同点1", "不同点2"], "reason": "一句话总结"}' }
        ]
      }],
      max_tokens: 400
    }, {
      headers: { 'Authorization': 'Bearer ' + config.qwen.apiKey, 'Content-Type': 'application/json' },
      timeout: 30000,
      proxy: false
    });

    const content = response.data.choices[0].message.content;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
    return { identical: false, confidence: 0, reason: 'AI返回格式异常' };
  } catch (error) {
    console.error('[找同款] AI对比失败:', error.message);
    return { identical: false, confidence: 0, reason: '对比失败: ' + error.message };
  }
}

/**
 * 对一个妙手商品执行"找同款"
 * @param {Page} hotPage - 妙手热销榜页面
 * @param {Object} product - 商品数据
 * @param {number} rowIndexOnPage - 当前页内的行索引（0-19）
 */
async function findSimilarForProduct(hotPage, product, rowIndexOnPage) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('超时60s')), 60000);
  });

  try {
    const result = await Promise.race([
      _doFindSimilar(hotPage, product, rowIndexOnPage),
      timeout
    ]);
    clearTimeout(timer);
    return result;
  } catch (e) {
    clearTimeout(timer);
    console.error('[找同款] 超时或失败:', product.title?.slice(0, 20), '-', e.message);
    // 清理：关掉除hotPage以外的所有tab
    try {
      const pages = hotPage.context().pages();
      for (const p of pages) {
        if (p !== hotPage && !p.isClosed()) await p.close().catch(() => {});
      }
    } catch (cleanupErr) {}
    return { status: 'error', error: e.message };
  }
}

async function _doFindSimilar(hotPage, product, rowIndexOnPage) {
  console.log(`[找同款] 开始: ${product.title?.slice(0, 30)}`);

  // 检查页面是否还活着
  if (hotPage.isClosed()) {
    console.log('[找同款] hotPage已关闭');
    return { status: 'error', error: 'page closed' };
  }

  let newPage = null;
  try {
    const rows = await hotPage.$$('tr.jx-table__row');
    if (rowIndexOnPage >= rows.length) {
      console.log(`[找同款] 行索引${rowIndexOnPage}超出范围(共${rows.length}行)`);
      return { status: 'error', error: '行索引超出范围' };
    }

    const row = rows[rowIndexOnPage];
    await row.scrollIntoViewIfNeeded();
    await sleep(500);

    // 找到行内的"找同款"按钮
    const findBtn = await row.$('button[aria-haspopup="menu"]');
    if (!findBtn) {
      console.log(`[找同款] 未找到"找同款"按钮`);
      return { status: 'error', error: '未找到找同款按钮' };
    }

    // hover触发下拉菜单
    await findBtn.hover();
    await sleep(2000);

    // 点击visible的"1688同款"选项
    let item1688 = await hotPage.$('.jx-dropdown-menu__item:visible:has-text("1688同款")');
    if (!item1688) {
      const allItems = await hotPage.$$('.jx-dropdown-menu__item:has-text("1688同款")');
      item1688 = allItems.length > 0 ? allItems[allItems.length - 1] : null;
    }
    if (!item1688) {
      console.log(`[找同款] 下拉菜单中未找到"1688同款"`);
      // 点击空白处关闭下拉菜单
      await hotPage.mouse.click(10, 10);
      await sleep(500);
      return { status: 'error', error: '未找到1688同款选项' };
    }

    // 记录当前页面数，点击后检测新tab
    const pagesBefore = hotPage.context().pages().length;
    await item1688.click();
    await sleep(3000);

    const pagesAfter = hotPage.context().pages();
    if (pagesAfter.length > pagesBefore) {
      newPage = pagesAfter[pagesAfter.length - 1];
    }

    if (!newPage) {
      console.log(`[找同款] 没有弹出新窗口`);
      return { status: 'error', error: '没有弹出同款结果窗口' };
    }

    // 等待同款结果页加载
    await newPage.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await sleep(5000);

    console.log(`[找同款] 同款页URL: ${newPage.url().slice(0, 80)}`);

    // 内容在aibuy.1688.com的iframe里
    let frame = newPage.frames().find(f => f.url().includes('aibuy.1688.com'));
    if (!frame) {
      await sleep(10000);
      frame = newPage.frames().find(f => f.url().includes('aibuy.1688.com'));
      if (!frame) {
        console.log('[找同款] iframe未找到');
        await newPage.close().catch(() => {});
        newPage = null;
        return { status: 'error', error: 'iframe未加载' };
      }
    }

    // 等待ant-table加载
    await frame.waitForSelector('.ant-table-row', { timeout: 15000 }).catch(() => {});
    await sleep(2000);

    // 抓取前4个同款商品
    const similarProducts = await frame.evaluate(() => {
      const items = [];
      const rows = document.querySelectorAll('tr.ant-table-row');
      for (let i = 0; i < Math.min(4, rows.length); i++) {
        const row = rows[i];
        const cells = row.querySelectorAll('td');
        if (cells.length < 3) continue;
        const img = cells[1]?.querySelector('img');
        let imageUrl = img ? (img.src || '') : '';
        if (imageUrl.startsWith('//')) imageUrl = 'https:' + imageUrl;
        const titleText = cells[1]?.textContent?.trim() || '';
        const title = titleText.replace(/￥[\d.]+/g, '').trim().slice(0, 100);
        const priceMatch = titleText.match(/￥([\d.]+)/);
        const price = priceMatch ? '￥' + priceMatch[1] : '';
        const supplier = cells[2]?.textContent?.trim() || '';
        const link = cells[1]?.querySelector('a[href]');
        const sourceUrl = link ? link.href : '';
        if (title.length > 2 && imageUrl) {
          items.push({ imageUrl, title, price, supplier, sourceUrl });
        }
      }
      return items;
    });

    console.log(`[找同款] 找到 ${similarProducts.length} 个同款候选`);

    // 关闭新tab（只关新tab，不动hotPage）
    await newPage.close().catch(() => {});
    newPage = null;

    if (similarProducts.length === 0) {
      return { status: 'no_match', matches: [] };
    }

    // 用Qwen-VL逐个对比
    const matches = [];
    for (let i = 0; i < similarProducts.length; i++) {
      const similar = similarProducts[i];
      console.log(`[找同款] AI对比 ${i + 1}/${similarProducts.length}: ${similar.title?.slice(0, 20)}`);

      if (!product.imageUrl || !similar.imageUrl) {
        matches.push({ ...similar, comparison: { identical: false, confidence: 0, reason: '图片缺失' }, matchStatus: 'no_match' });
        continue;
      }

      const comparison = await compareImages(product.imageUrl, similar.imageUrl);
      console.log(`[找同款] → confidence=${comparison.confidence}, identical=${comparison.identical}`);

      let matchStatus;
      if (comparison.confidence >= 8) matchStatus = 'auto_match';
      else if (comparison.confidence >= 4) matchStatus = 'need_confirm';
      else matchStatus = 'no_match';

      matches.push({ ...similar, comparison, matchStatus });

      if (matchStatus === 'auto_match') {
        console.log(`[找同款] 高置信匹配，跳过剩余`);
        break;
      }
      await sleep(1000);
    }

    const autoMatch = matches.find(m => m.matchStatus === 'auto_match');
    const needConfirm = matches.filter(m => m.matchStatus === 'need_confirm');

    if (autoMatch) return { status: 'auto_match', bestMatch: autoMatch, matches };
    if (needConfirm.length > 0) return { status: 'need_confirm', matches };
    return { status: 'no_match', matches };

  } catch (error) {
    console.error(`[找同款] 失败:`, error.message);
    // 确保新tab被关闭
    if (newPage && !newPage.isClosed()) await newPage.close().catch(() => {});
    return { status: 'error', error: error.message };
  }
}

/**
 * 批量找同款（处理翻页）
 */
async function batchFindSimilar(products, hotPage) {
  const results = [];
  const ITEMS_PER_PAGE = 20;

  for (let i = 0; i < products.length; i++) {
    // 检查页面是否还活着
    if (hotPage.isClosed()) {
      console.log('[找同款] hotPage已关闭，停止批量处理');
      // 剩余的标记为error
      for (let j = i; j < products.length; j++) {
        results.push({ product: products[j], findResult: { status: 'error', error: 'page closed' } });
      }
      break;
    }

    // 计算当前应该在第几页、页内第几行
    const targetPage = Math.floor(i / ITEMS_PER_PAGE) + 1;
    const rowOnPage = i % ITEMS_PER_PAGE;

    // 如果需要翻到新的一页（不是第一页的第一行）
    if (rowOnPage === 0 && i > 0) {
      console.log(`[找同款] 翻到第 ${targetPage} 页...`);
      const nextBtn = await hotPage.$('.jx-pagination .btn-next:not([disabled])').catch(() => null);
      if (nextBtn) {
        await nextBtn.click();
        await sleep(4000); // 等数据加载
      } else {
        console.log('[找同款] 找不到下一页按钮，停止');
        for (let j = i; j < products.length; j++) {
          results.push({ product: products[j], findResult: { status: 'error', error: '无法翻页' } });
        }
        break;
      }
    }

    progressManager.setProgress('miaoshou', 6, 'running', `找同款中... (${i + 1}/${products.length}) ${products[i].title?.slice(0, 15)}`);
    const result = await findSimilarForProduct(hotPage, products[i], rowOnPage);
    results.push({ product: products[i], findResult: result });
    await sleep(2000);
  }

  const autoMatched = results.filter(r => r.findResult?.status === 'auto_match').length;
  const needConfirm = results.filter(r => r.findResult?.status === 'need_confirm').length;
  const noMatch = results.filter(r => !r.findResult || r.findResult.status === 'no_match' || r.findResult.status === 'error').length;

  console.log(`[找同款] 批量完成: 自动匹配${autoMatched}, 需确认${needConfirm}, 无同款${noMatch}`);
  progressManager.setProgress('miaoshou', 7, 'done', `找同款完成: ${autoMatched}个匹配, ${needConfirm}个待确认`);

  return results;
}

module.exports = { findSimilarForProduct, batchFindSimilar, compareImages };
