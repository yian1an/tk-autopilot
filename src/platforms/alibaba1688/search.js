/**
 * 1688 RPA 网页抓取 + 图片下载
 *
 * - 通过 browserManager.getBrowser() 获取全局有头浏览器
 * - 搜索时 newPage，搜完 page.close，绝不 browser.close
 * - 遇到验证码返回错误信息，让用户自己在浏览器窗口操作
 * - 抓取商品后在浏览器内下载图片到本地
 */

const browserManager = require('./browserManager');
const fs = require('fs');
const path = require('path');

const IMAGES_DIR = path.join(__dirname, '../../../public/images/products');
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

async function searchProducts(keyword, options = {}) {
  const { page: pageNum = 1, noCache = false, maxPages = 1 } = options;
  const cacheKey = `search:${keyword}:${pageNum}:${maxPages}`;
  if (maxPages === 1 && !noCache) {
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.time < CACHE_TTL) {
      console.log('[RPA] 缓存命中:', keyword);
      return cached.data;
    }
  }

  const searchUrl = `https://s.1688.com/selloffer/offer_search.htm?charset=utf8&keywords=${encodeURIComponent(keyword)}&beginPage=${pageNum}`;

  // Step 1
  browserManager.setProgress(1, 'running', '正在启动搜索引擎...');
  const ctx = await browserManager.getBrowser();

  if (!ctx) {
    browserManager.setProgress(0, 'error', '请先启动1688浏览器');
    const err = new Error('请先点击右上角"启动1688"按钮启动浏览器');
    err.needBrowser = true;
    throw err;
  }

  // 随机延迟防检测
  await sleep(1000 + Math.random() * 2000);

  let page;
  try {
    // Step 2
    browserManager.setProgress(2, 'running', `正在搜索"${keyword}"...`);
    page = await ctx.newPage();
    await page.goto(searchUrl, { waitUntil: 'networkidle', timeout: 45000 });
    await sleep(2000);

    // 验证码检查：如果被拦截，返回错误让用户自己去浏览器窗口操作
    if (await isBlocked(page)) {
      await page.close(); page = null;
      console.log('[RPA] 检测到验证码/登录页，请在1688浏览器窗口中完成验证');
      browserManager.setProgress(2, 'error', '需要人工验证');
      const err = new Error('请在1688浏览器窗口中完成登录/验证，然后重新搜索');
      err.needVerification = true;
      throw err;
    }

    // Step 3: 多页抓取（滚动 + 点击下一页按钮）
    browserManager.setProgress(3, 'running', '正在加载搜索结果...');

    const allItems = [];
    const seenIds = new Set();

    // 如果指定了起始页（pageNum > 1），先跳转到那一页
    if (pageNum > 1) {
      console.log('[RPA] 跳转到起始页:', pageNum);
      const jumped = await jumpToPage(page, pageNum);
      console.log('[RPA] 跳转结果:', jumped);
      await sleep(2500);
    }

    for (let physPage = 0; physPage < maxPages; physPage++) {
      // 滚动加载当前页所有商品
      let prevCount = 0;
      let stableCount = 0;
      for (let i = 0; i < 20; i++) {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await sleep(700 + Math.random() * 300);
        const cardCount = await page.evaluate(() => document.querySelectorAll('[data-renderkey][class*="search-offer"]').length).catch(() => 0);
        if (cardCount > prevCount) { prevCount = cardCount; stableCount = 0; }
        else { stableCount++; if (stableCount >= 3) break; }
      }
      console.log(`[RPA] 第${physPage + 1}页滚动后商品数:`, prevCount);

      browserManager.setProgress(2, 'running', `抓取第${physPage + 1}页 (累计${allItems.length})`);

      // 提取本页商品
      const pageItems = await extractProducts(page);
      let newCount = 0;
      for (const it of pageItems) {
        if (!seenIds.has(it.id)) { seenIds.add(it.id); allItems.push(it); newCount++; }
      }
      console.log(`[RPA] 第${physPage + 1}页抓到 ${pageItems.length}, 新增 ${newCount}, 累计 ${allItems.length}`);

      // 如果不是最后一页，尝试点击"下一页"
      if (physPage < maxPages - 1) {
        const navOk = await goToNextPage(page);
        if (!navOk) {
          console.log('[RPA] 找不到下一页按钮，停止');
          break;
        }
        await sleep(2500);
      }
    }

    // Step 4: 提取数据
    browserManager.setProgress(4, 'running', '正在分析商品数据...');

    const items = allItems;
    console.log(`[RPA] 多页抓取完成，共 ${items.length} 条结果`);
    // 调试：打印第一个card的完整信息
    const debugInfo = await page.evaluate(() => window.__debugCardInfo || null).catch(() => null);
    if (debugInfo) {
      console.log('[RPA-DEBUG] card结构:');
      console.log('  tag:', debugInfo.tag, 'cls:', debugInfo.cls);
      console.log('  ownHref:', debugInfo.ownHref);
      console.log('  data属性:', JSON.stringify(debugInfo.dataAttrs));
      console.log('  内部href:', JSON.stringify(debugInfo.innerHrefs));
      console.log('  data-href:', JSON.stringify(debugInfo.innerDataHrefs));
    }
    if (items.length > 0) {
      console.log('[RPA] 提取到的sourceUrl样本:', items[0].sourceUrl);
    }
    items.slice(0, 3).forEach((item, i) => {
      console.log(`[RPA]   ${i + 1}. "${item.title.slice(0, 40)}" | ¥${item.price} | ${item.supplierName.slice(0, 20)}`);
    });

    // 图片下载（不阻塞搜索结果返回）
    downloadImagesBackground(items);

    await page.close();

    const result = { total: items.length, items };
    if (items.length > 0 && maxPages === 1) cache.set(cacheKey, { time: Date.now(), data: result });
    return result;
  } catch (err) {
    console.error('[RPA ERROR]', err.message);
    if (page) await page.close().catch(() => {});
    throw err;
  }
}

async function getRecommendations() {
  const cacheKey = 'recommend';
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) return cached.data;

  browserManager.setProgress(1, 'running', '正在启动搜索引擎...');
  const ctx = await browserManager.getBrowser();

  if (!ctx) {
    const err = new Error('请先点击右上角"启动1688"按钮启动浏览器');
    err.needBrowser = true;
    throw err;
  }

  await sleep(1000 + Math.random() * 1000);

  let page;
  try {
    browserManager.setProgress(2, 'running', '正在获取推荐商品...');
    page = await ctx.newPage();
    await page.goto('https://www.1688.com', { waitUntil: 'networkidle', timeout: 30000 });

    browserManager.setProgress(3, 'running', '正在加载推荐结果...');
    for (let i = 0; i < 8; i++) {
      await page.evaluate(() => window.scrollBy(0, 700));
      await sleep(500 + Math.random() * 500);
    }

    browserManager.setProgress(4, 'running', '正在分析商品数据...');
    const items = await extractProducts(page);
    downloadImagesBackground(items);
    await page.close();

    const result = { total: items.length, items };
    if (items.length > 0) cache.set(cacheKey, { time: Date.now(), data: result });
    return result;
  } catch (err) {
    if (page) await page.close().catch(() => {});
    throw err;
  }
}

// ===== 辅助函数 =====

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/**
 * 跳转到指定页（用底部"到页 X 确定"输入框）
 */
async function jumpToPage(page, targetPage) {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(1500);

  return await page.evaluate((target) => {
    // 找页码输入框（type=text/number 在分页区域内）
    const paginationContainer = document.querySelector('.space-common-pagination, .pagination-container, [class*="paging"]');
    if (!paginationContainer) return { success: false, reason: 'no pagination' };
    const input = paginationContainer.querySelector('input[type="text"], input[type="number"], input.fui-paging-jumper');
    if (!input) return { success: false, reason: 'no jumper input' };

    // 触发Vue事件
    input.focus();
    input.value = String(target);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));

    // 找"确定"按钮
    const buttons = paginationContainer.querySelectorAll('button, a, span');
    for (const btn of buttons) {
      if (btn.textContent.trim() === '确定' && btn.offsetParent !== null) {
        btn.click();
        return { success: true, target };
      }
    }

    // 备选：按Enter
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    return { success: true, target, method: 'enter' };
  }, targetPage);
}

/**
 * 点击1688搜索结果页底部的"下一页"按钮
 * 1688分页可能用：a.fui-next, .fui-paging-next, button:has-text("下一页"), .next-page 等
 */
async function goToNextPage(page) {
  // 先滚到底部确保分页元素可见
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(1500);

  const result = await page.evaluate(() => {
    // 调试：收集所有可能的分页相关元素
    const debugItems = [];
    // 找页面底部1500px以内的所有 a/button/span/div
    const docHeight = document.body.scrollHeight;
    const all = document.querySelectorAll('a, button, span, div, li');
    for (const el of all) {
      const rect = el.getBoundingClientRect();
      const absTop = rect.top + window.scrollY;
      // 只看底部最后1500px范围内的可见元素
      if (absTop < docHeight - 1500) continue;
      if (el.offsetParent === null) continue;
      const txt = el.textContent.trim();
      if (!txt || txt.length > 30) continue;
      // 收集页码、下一页、>等
      if (/^\d+$/.test(txt) || txt.includes('下一页') || txt.includes('上一页') || txt === '>' || txt === '<' || txt.includes('Next') || txt.includes('Prev') || txt.includes('页')) {
        debugItems.push({
          tag: el.tagName,
          cls: el.className.toString().slice(0, 80),
          text: txt.slice(0, 30),
        });
      }
    }
    window.__paginationDebug = debugItems.slice(0, 30);

    // 1688用的是 .fui-page-item，找当前页+1的页码点击
    const currentEl = document.querySelector('.fui-current.fui-page-item');
    if (currentEl) {
      const currentPage = parseInt(currentEl.textContent.trim()) || 1;
      const nextPage = currentPage + 1;
      const allPageItems = document.querySelectorAll('.fui-page-item');
      for (const item of allPageItems) {
        const pageNum = parseInt(item.textContent.trim());
        if (pageNum === nextPage && !item.classList.contains('fui-current')) {
          item.scrollIntoView({ block: 'center' });
          item.click();
          return { success: true, type: 'page-item', text: String(nextPage) };
        }
      }
      return { success: false, reason: `没找到第${nextPage}页`, currentPage };
    }
    return { success: false, reason: 'no .fui-current found', debug: debugItems.slice(0, 10) };
  });

  console.log('[RPA] 点击下一页:', JSON.stringify(result).slice(0, 500));
  return result.success;
}

async function isBlocked(page) {
  try {
    const url = page.url();
    const title = await page.title();
    if (url.includes('_____tmd_____') || url.includes('punish')) return true;
    if (title.includes('验证码') || title.includes('拦截')) return true;
    if (url.includes('login.taobao.com') || url.includes('login.1688.com')) return true;
    return false;
  } catch { return true; }
}

/**
 * 后台下载图片到本地（不阻塞搜索结果返回）
 * 只对成功下载的图片设置 localImagePath
 */
function downloadImagesBackground(items) {
  if (!fs.existsSync(IMAGES_DIR)) fs.mkdirSync(IMAGES_DIR, { recursive: true });

  const toDownload = items.filter(item => item.imageUrl && !fs.existsSync(path.join(IMAGES_DIR, item.id + '.jpg')));
  if (toDownload.length === 0) {
    // 对已存在的本地文件设置路径
    items.forEach(item => {
      if (fs.existsSync(path.join(IMAGES_DIR, item.id + '.jpg'))) {
        item.localImagePath = '/api/local-image/' + item.id;
      }
    });
    return;
  }

  // 异步下载，不await，不阻塞搜索返回
  const startTime = Date.now();
  Promise.allSettled(toDownload.map(async (item) => {
    try {
      const resp = await fetch(item.imageUrl, {
        headers: { 'Referer': 'https://www.1688.com/', 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) return;
      const buffer = await resp.arrayBuffer();
      if (buffer.byteLength > 1000) { // 至少1KB才是真实图片
        fs.writeFileSync(path.join(IMAGES_DIR, item.id + '.jpg'), Buffer.from(buffer));
      }
    } catch {}
  })).then(results => {
    const success = results.filter(r => r.status === 'fulfilled').length;
    console.log(`[图片下载] 成功: ${success}/${toDownload.length} 耗时: ${Date.now() - startTime}ms`);
  });

  // 对已存在的本地文件设置路径
  items.forEach(item => {
    if (fs.existsSync(path.join(IMAGES_DIR, item.id + '.jpg'))) {
      item.localImagePath = '/api/local-image/' + item.id;
    }
  });
}

/**
 * 提取商品数据 — 含图片URL预处理
 */
async function extractProducts(page) {
  return page.evaluate(() => {
    const results = [];
    let cards = document.querySelectorAll('a.search-offer-wrapper:not(.cardui-adOffer), div.search-offer-wrapper:not(.cardui-adOffer)');
    if (cards.length === 0) cards = document.querySelectorAll('[data-renderkey][class*="search-offer"]');

    // 调试：第一个card的完整信息
    if (cards.length > 0) {
      const first = cards[0];
      const debug = {
        tag: first.tagName,
        cls: first.className.slice(0, 100),
        ownHref: first.tagName === 'A' ? (first.href || '') : '',
        dataAttrs: {},
        innerHrefs: [],
        innerDataHrefs: []
      };
      // 收集所有data-* 属性
      for (const attr of first.attributes) {
        if (attr.name.startsWith('data-')) debug.dataAttrs[attr.name] = String(attr.value).slice(0, 100);
      }
      // 收集所有内部链接
      first.querySelectorAll('a[href]').forEach(a => debug.innerHrefs.push(a.href.slice(0, 150)));
      first.querySelectorAll('[data-href]').forEach(a => debug.innerDataHrefs.push(String(a.getAttribute('data-href')).slice(0, 150)));
      window.__debugCardInfo = debug;
    }

    cards.forEach(card => {
      // 收集卡片所有href + data-href
      const allHrefs = [];
      if (card.tagName === 'A' && card.href) allHrefs.push(card.href);
      if (card.getAttribute('data-href')) allHrefs.push(card.getAttribute('data-href'));
      card.querySelectorAll('a[href], [data-href]').forEach(a => {
        if (a.href) allHrefs.push(a.href);
        const dh = a.getAttribute('data-href');
        if (dh) allHrefs.push(dh);
      });

      // 真实offerId的来源（按优先级）：
      // 1. similar_search.html?offerIds=xxx 中的 offerIds 参数（最可靠）
      // 2. detail.1688.com/offer/xxx.html 直接链接（如果有）
      let offerId = '';
      for (const href of allHrefs) {
        // similar_search 链接格式：?offerIds=794796332912&...
        const sm = href.match(/[?&]offerIds=(\d+)/);
        if (sm) { offerId = sm[1]; break; }
        // 直接的detail链接
        const dm = href.match(/detail\.1688\.com\/offer\/(\d+)\.html/);
        if (dm) { offerId = dm[1]; break; }
      }
      // 如果找不到，跳过这个卡片
      if (!offerId) return;

      const realSourceUrl = 'https://detail.1688.com/offer/' + offerId + '.html';

      const titleEl = card.querySelector('.title-text');
      const title = titleEl?.textContent?.trim()?.replace(/\s+/g, ' ') || '';
      if (!title || title.length < 3) return;

      // 图片URL（多来源、优先级）
      let imageUrl = '';
      const imgEl = card.querySelector('img.main-img, .offer-img-wrapper img, img[src*="cbu01"], img[src*="alicdn"]');
      if (imgEl) {
        imageUrl = imgEl.src || imgEl.getAttribute('data-src') || imgEl.getAttribute('data-lazy-src') || imgEl.getAttribute('data-origin') || '';
      }
      if (!imageUrl) {
        // 尝试背景图
        const bgEl = card.querySelector('[style*="background-image"]');
        if (bgEl) {
          const m = bgEl.style.backgroundImage.match(/url\(["']?([^"')]+)/);
          if (m) imageUrl = m[1];
        }
      }
      // URL修复
      if (imageUrl.startsWith('//')) imageUrl = 'https:' + imageUrl;
      // 替换缩略图为大图
      imageUrl = imageUrl.replace(/_\d+x\d+\.jpg/g, '_400x400.jpg');
      imageUrl = imageUrl.replace(/\.search\./g, '.').replace(/\.summ\./g, '.');
      // 验证
      if (imageUrl && !imageUrl.startsWith('http')) imageUrl = '';

      // 价格
      let price = 0;
      const pm = card.querySelector('.offer-price-row .text-main');
      if (pm) price = parseFloat(pm.textContent.trim()) || 0;
      if (!price) { const hp = card.querySelector('.price-item .text-main'); if (hp) price = parseFloat(hp.textContent.trim()) || 0; }
      if (!price) { const m = (card.textContent||'').match(/¥\s*(\d+\.?\d*)/); if (m) price = parseFloat(m[1]) || 0; }

      // 供应商
      const shopEl = card.querySelector('.offer-shop-row .desc-text');
      const supplierName = shopEl?.textContent?.trim() || '';

      // 标签 + 回头率
      const tags = []; let sales = 0;
      card.querySelectorAll('.offer-tag-row .desc-text').forEach(el => {
        const t = el.textContent?.trim();
        if (!t || t.length < 2 || t.length > 15) return;
        if (t.includes('回头率')) { const m = t.match(/(\d+)/); if (m) sales = parseInt(m[1]); }
        else tags.push(t);
      });

      // 描述
      const descTexts = [];
      card.querySelectorAll('.offer-desc-row .desc-text').forEach(el => {
        const t = el.textContent?.trim();
        if (t && t.length > 0 && t.length < 15) descTexts.push(t);
      });

      results.push({
        id: offerId, title, imageUrl, price, sales, rating: 4.5, minOrder: 1,
        supplierName, category: descTexts.join(' / '),
        tags: [...new Set(tags)].slice(0, 4),
        sourceUrl: realSourceUrl, // 直接用真实href（已去掉query）
      });
    });
    return results;
  });
}

module.exports = { searchProducts, getRecommendations };
