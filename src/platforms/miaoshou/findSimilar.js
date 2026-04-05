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
 * 用 Qwen-VL 对比两张商品图片
 */
async function compareImages(img1Url, img2Url) {
  try {
    let b64_1, b64_2;
    try { b64_1 = await imageToBase64(img1Url); } catch (e) {
      return { identical: false, confidence: 0, reason: '图片1下载失败' };
    }
    try { b64_2 = await imageToBase64(img2Url); } catch (e) {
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
    return { identical: false, confidence: 0, reason: '对比失败: ' + error.message };
  }
}

/**
 * 关闭hotPage以外的所有tab
 */
async function closeExtraTabs(hotPage) {
  try {
    if (hotPage.isClosed()) return;
    const pages = hotPage.context().pages();
    for (const p of pages) {
      if (p !== hotPage && !p.isClosed()) await p.close().catch(() => {});
    }
  } catch {}
}

/**
 * 对一个商品执行找同款（带60秒总超时）
 */
async function findSimilarForProduct(hotPage, product, rowOnPage) {
  return new Promise(async (resolve) => {
    const timer = setTimeout(async () => {
      console.log(`[找同款] 超时60s: ${product.title?.slice(0, 20)}`);
      await closeExtraTabs(hotPage);
      resolve({ status: 'error', error: '超时60s' });
    }, 60000);

    try {
      const result = await _doFindSimilar(hotPage, product, rowOnPage);
      clearTimeout(timer);
      resolve(result);
    } catch (e) {
      clearTimeout(timer);
      console.error(`[找同款] 异常: ${product.title?.slice(0, 20)} - ${e.message}`);
      await closeExtraTabs(hotPage);
      resolve({ status: 'error', error: e.message });
    }
  });
}

async function _doFindSimilar(hotPage, product, rowOnPage) {
  console.log(`[找同款] 开始: ${product.title?.slice(0, 30)}`);

  if (hotPage.isClosed()) return { status: 'error', error: 'page closed' };

  // 先清理残留的tab
  await closeExtraTabs(hotPage);

  const rows = await hotPage.$$('tr.jx-table__row');
  if (rowOnPage >= rows.length) {
    console.log(`[找同款] 行索引${rowOnPage}超出(共${rows.length}行)`);
    return { status: 'error', error: '行索引超出范围' };
  }

  const row = rows[rowOnPage];
  await row.scrollIntoViewIfNeeded();
  await sleep(500);

  // 找行内"找同款"按钮
  const findBtn = await row.$('button[aria-haspopup="menu"]');
  if (!findBtn) return { status: 'error', error: '未找到找同款按钮' };

  // hover触发下拉
  await findBtn.hover();
  await sleep(2000);

  // 找visible的"1688同款"
  let item1688 = await hotPage.$('.jx-dropdown-menu__item:visible:has-text("1688同款")');
  if (!item1688) {
    const allItems = await hotPage.$$('.jx-dropdown-menu__item:has-text("1688同款")');
    item1688 = allItems.length > 0 ? allItems[allItems.length - 1] : null;
  }
  if (!item1688) {
    await hotPage.mouse.click(10, 10); // 关闭下拉菜单
    await sleep(300);
    return { status: 'error', error: '未找到1688同款选项' };
  }

  // 用 waitForEvent 监听新tab + 点击（有10秒超时）
  let newPage;
  try {
    [newPage] = await Promise.all([
      hotPage.context().waitForEvent('page', { timeout: 10000 }),
      item1688.click()
    ]);
  } catch {
    // 没弹出新窗口
    await hotPage.mouse.click(10, 10);
    await sleep(300);
    return { status: 'error', error: '没有弹出同款窗口' };
  }

  try {
    // 等待结果页加载（只等domcontentloaded，不等networkidle，减少内存占用）
    await newPage.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
    await sleep(2000);

    console.log(`[找同款] 同款页: ${newPage.url().slice(0, 60)}`);

    // 找iframe（最多等15秒）
    let frame = null;
    for (let retry = 0; retry < 5; retry++) {
      frame = newPage.frames().find(f => f.url().includes('aibuy.1688.com'));
      if (frame) break;
      await sleep(3000);
    }
    if (!frame) {
      await newPage.close().catch(() => {});
      return { status: 'error', error: 'iframe未加载' };
    }

    // 等ant-table
    await frame.waitForSelector('.ant-table-row', { timeout: 15000 }).catch(() => {});
    await sleep(1000);

    // 抓取同款
    const similarProducts = await frame.evaluate(() => {
      const items = [];
      const rows = document.querySelectorAll('tr.ant-table-row');
      for (let i = 0; i < Math.min(4, rows.length); i++) {
        const cells = rows[i].querySelectorAll('td');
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
        if (title.length > 2 && imageUrl) items.push({ imageUrl, title, price, supplier, sourceUrl });
      }
      return items;
    });

    console.log(`[找同款] ${similarProducts.length}个候选`);

    // 关闭新tab
    await newPage.close().catch(() => {});

    if (similarProducts.length === 0) return { status: 'no_match', matches: [] };

    // AI对比
    const matches = [];
    for (let i = 0; i < similarProducts.length; i++) {
      const similar = similarProducts[i];
      if (!product.imageUrl || !similar.imageUrl) {
        matches.push({ ...similar, comparison: { identical: false, confidence: 0, reason: '图片缺失' }, matchStatus: 'no_match' });
        continue;
      }
      console.log(`[找同款] AI对比 ${i + 1}/${similarProducts.length}`);
      const comparison = await compareImages(product.imageUrl, similar.imageUrl);
      console.log(`[找同款] → conf=${comparison.confidence}`);

      let matchStatus = 'no_match';
      if (comparison.confidence >= 8) matchStatus = 'auto_match';
      else if (comparison.confidence >= 4) matchStatus = 'need_confirm';
      matches.push({ ...similar, comparison, matchStatus });

      if (matchStatus === 'auto_match') break;
      await sleep(500);
    }

    const autoMatch = matches.find(m => m.matchStatus === 'auto_match');
    const needConfirm = matches.filter(m => m.matchStatus === 'need_confirm');
    if (autoMatch) return { status: 'auto_match', bestMatch: autoMatch, matches };
    if (needConfirm.length > 0) return { status: 'need_confirm', matches };
    return { status: 'no_match', matches };

  } catch (error) {
    if (newPage && !newPage.isClosed()) await newPage.close().catch(() => {});
    throw error; // 让外层超时包装处理
  }
}

/**
 * 批量找同款
 */
async function batchFindSimilar(products, hotPage) {
  const results = [];
  const ITEMS_PER_PAGE = 20;

  for (let i = 0; i < products.length; i++) {
    // 检查浏览器是否还活着（不只是page，检查整个context）
    let browserDead = false;
    try {
      if (hotPage.isClosed()) browserDead = true;
      else hotPage.context().pages(); // 如果context崩了这里会抛异常
    } catch { browserDead = true; }

    if (browserDead) {
      console.log('[找同款] 浏览器已崩溃，停止批量处理');
      for (let j = i; j < products.length; j++)
        results.push({ product: products[j], findResult: { status: 'error', error: '浏览器崩溃' } });
      break;
    }

    const rowOnPage = i % ITEMS_PER_PAGE;

    // 翻页
    if (rowOnPage === 0 && i > 0) {
      console.log(`[找同款] 翻到第 ${Math.floor(i / ITEMS_PER_PAGE) + 1} 页...`);
      // 先清理残留tab
      await closeExtraTabs(hotPage);
      const nextBtn = await hotPage.$('.jx-pagination .btn-next:not([disabled])').catch(() => null);
      if (nextBtn) {
        await nextBtn.click();
        await sleep(4000);
      } else {
        console.log('[找同款] 无法翻页，停止');
        for (let j = i; j < products.length; j++)
          results.push({ product: products[j], findResult: { status: 'error', error: '无法翻页' } });
        break;
      }
    }

    progressManager.setProgress('miaoshou', 6, 'running',
      `找同款 (${i + 1}/${products.length}) ${products[i].title?.slice(0, 15)}`);

    const result = await findSimilarForProduct(hotPage, products[i], rowOnPage);
    results.push({ product: products[i], findResult: result });

    console.log(`[找同款] #${i + 1}/${products.length} → ${result.status}`);

    // 确保清理残留tab，减少内存压力
    await closeExtraTabs(hotPage);
    await sleep(1000);
  }

  const autoMatched = results.filter(r => r.findResult?.status === 'auto_match').length;
  const needConfirm = results.filter(r => r.findResult?.status === 'need_confirm').length;
  const noMatch = results.filter(r => !r.findResult || r.findResult.status === 'no_match' || r.findResult.status === 'error').length;

  console.log(`[找同款] 完成: 匹配${autoMatched} 待确认${needConfirm} 无同款${noMatch}`);
  progressManager.setProgress('miaoshou', 7, 'done',
    `找同款完成: ${autoMatched}个匹配, ${needConfirm}个待确认`);

  return results;
}

module.exports = { findSimilarForProduct, batchFindSimilar, compareImages };
