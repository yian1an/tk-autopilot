const miaoshouBrowser = require('./browserManager');
const progressManager = require('../../shared/progressManager');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 直接URL，跳过菜单导航
const TIKTOK_HOT_URL = 'https://erp.91miaoshou.com/common/selecting_products_tiktok';

module.exports = {
  /**
   * 抓取妙手TikTok热销榜商品
   */
  async fetchHotProducts(options = {}) {
    const {
      country = '马来西亚',
      rankType = '热销榜',
      timeRange = '天榜',
      maxItems = 100
    } = options;

    console.log(`[妙手选品] 开始抓取 ${country} ${rankType}-${timeRange} 前${maxItems}名`);

    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) {
      progressManager.setProgress('miaoshou', 0, 'error', '请先启动妙手浏览器');
      const err = new Error('请先启动妙手浏览器并完成登录');
      err.needBrowser = true;
      throw err;
    }

    let page;

    try {
      // Step 1: 直接打开TikTok热销页面URL
      progressManager.setProgress('miaoshou', 1, 'running', '正在打开妙手热销榜...');
      page = await ctx.newPage();
      await page.goto(TIKTOK_HOT_URL, { timeout: 60000, waitUntil: 'domcontentloaded' });
      await sleep(3000);

      // 检测是否在登录页
      const currentUrl = page.url();
      if (currentUrl.includes('login') || await page.$('input[type="password"]').catch(() => null)) {
        progressManager.setProgress('miaoshou', 1, 'needLogin', '请在妙手浏览器中完成登录');
        console.log('[妙手选品] 检测到需要登录，等待用户手动登录...');
        for (let i = 0; i < 36; i++) {
          await sleep(5000);
          const url = page.url();
          if (!url.includes('login')) { console.log('[妙手选品] 登录成功'); break; }
          if (i === 35) throw new Error('登录超时（3分钟），请登录后重试');
          console.log('[妙手选品] 等待登录...', (i + 1) * 5, '秒');
        }
        // 登录后重新导航到热销页
        await page.goto(TIKTOK_HOT_URL, { timeout: 60000, waitUntil: 'domcontentloaded' });
        await sleep(3000);
      }

      console.log('[妙手选品] 当前URL:', page.url());
      await page.screenshot({ path: 'debug-miaoshou-step1.png' }).catch(() => {});

      // Step 2: 确认已在TikTok热销页面
      progressManager.setProgress('miaoshou', 2, 'running', '正在进入TikTok热销...');
      if (!page.url().includes('selecting_products_tiktok')) {
        console.log('[妙手选品] 未到达热销页，尝试菜单导航...');
        // 点击左侧"TikTok热销"菜单
        const menuItem = await page.$('li.J_CommonEchotik, span.J_navBarCommonEchotik');
        if (menuItem) { await menuItem.click(); await sleep(3000); }
      }
      await page.screenshot({ path: 'debug-miaoshou-step2.png' }).catch(() => {});

      // Step 3: 设置筛选条件
      progressManager.setProgress('miaoshou', 3, 'running', `正在筛选 ${country} - 时尚配件...`);

      // 3a: 选择站点（国家）— 精确匹配文本
      try {
        await page.click(`span:text-is("${country}")`);
        await sleep(2000);
        console.log('[妙手选品] 已选择站点:', country);
      } catch {
        console.log('[妙手选品] 站点选择失败，尝试备选选择器...');
        const countryEl = await page.$(`span:has-text("${country}")`);
        if (countryEl) { await countryEl.click(); await sleep(2000); }
        else { console.log('[妙手选品] 未找到站点:', country); }
      }

      // 3b: 选择类目 "时尚配件" — div.option-item 内的 span
      try {
        await page.click('div.option-item:has-text("时尚配件")');
        await sleep(2000);
        console.log('[妙手选品] 已选择类目: 时尚配件');
      } catch {
        console.log('[妙手选品] 类目选择失败，尝试精确文本匹配...');
        try {
          await page.click('span:text-is("时尚配件")');
          await sleep(2000);
          console.log('[妙手选品] 已选择类目: 时尚配件(备选)');
        } catch {
          console.log('[妙手选品] 类目选择全部失败');
          await page.screenshot({ path: 'debug-miaoshou-category-fail.png' }).catch(() => {});
        }
      }

      // 3c: 选择榜单类型 — jx-radio-button
      try {
        await page.click(`.jx-radio-button__inner:text-is("${rankType}")`);
        await sleep(1000);
        console.log('[妙手选品] 已选择榜单:', rankType);
      } catch {
        const rankEl = await page.$(`span.jx-radio-button__inner:has-text("${rankType}")`);
        if (rankEl) { await rankEl.click(); await sleep(1000); }
      }

      // 3d: 选择时间范围
      try {
        await page.click(`.jx-radio-button__inner:text-is("${timeRange}")`);
        await sleep(2000);
        console.log('[妙手选品] 已选择时间:', timeRange);
      } catch {
        const timeEl = await page.$(`span.jx-radio-button__inner:has-text("${timeRange}")`);
        if (timeEl) { await timeEl.click(); await sleep(2000); }
      }

      console.log('[妙手选品] 筛选条件已设置');
      await page.screenshot({ path: 'debug-miaoshou-step3.png' }).catch(() => {});

      // 等待数据加载
      await sleep(5000);

      // 保存调试HTML
      const fs = require('fs');
      const path = require('path');
      const debugHtml = await page.content();
      fs.writeFileSync(path.join(__dirname, '../../../debug-miaoshou-hot.html'), debugHtml);
      console.log('[妙手选品] 调试HTML已保存, 大小:', debugHtml.length);

      // Step 4: 抓取商品列表
      progressManager.setProgress('miaoshou', 4, 'running', '正在抓取热销商品...');

      let allProducts = [];
      const itemsPerPage = 20;
      const totalPages = Math.ceil(maxItems / itemsPerPage);

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        console.log(`[妙手选品] 正在抓取第 ${pageNum}/${totalPages} 页...`);
        progressManager.setProgress('miaoshou', 4, 'running', `正在抓取热销商品... (第${pageNum}/${totalPages}页)`);

        await sleep(2000);

        // 用 jx-table__row 提取数据
        const products = await page.evaluate(() => {
          const items = [];
          const rows = document.querySelectorAll('tr.jx-table__row');

          rows.forEach((row, index) => {
            try {
              const cells = row.querySelectorAll('td');
              if (cells.length < 10) return;

              // cell 0: checkbox, cell 1: 排名, cell 2: 标题+图片, cell 3: 价格
              // cell 4: 预估GMV, cell 5: 总GMV, cell 6: 日销量, cell 7: 总销量
              // cell 14: 店铺名

              const rank = parseInt(cells[1]?.textContent?.trim()) || (index + 1);

              const imgEl = cells[2]?.querySelector('img');
              const imageUrl = imgEl ? (imgEl.src || '') : '';

              // 标题：cell 2 里最长的文本块
              let title = '';
              const textNodes = cells[2]?.querySelectorAll('span, a, div, p') || [];
              textNodes.forEach(n => {
                const t = n.textContent.trim();
                if (t.length > title.length && t.length < 200 && !t.includes('采集') && !t.includes('找同款')) title = t;
              });

              // 价格
              const priceText = cells[3]?.textContent?.trim() || '';
              const price = parseFloat(priceText.replace(/[^0-9.]/g, '')) || 0;

              // 预估GMV
              const gmv = cells[4]?.textContent?.trim() || '';

              // 日销量 — 解析 K/M 后缀
              function parseNum(text) {
                if (!text) return 0;
                text = text.trim().replace(/,/g, '');
                const m = text.match(/([\d.]+)\s*([KkMm万])?/);
                if (!m) return parseInt(text) || 0;
                let n = parseFloat(m[1]);
                if (m[2] === 'K' || m[2] === 'k') n *= 1000;
                if (m[2] === 'M' || m[2] === 'm') n *= 1000000;
                if (m[2] === '万') n *= 10000;
                return Math.round(n);
              }

              const dailySales = parseNum(cells[6]?.textContent);
              const totalSales = parseNum(cells[7]?.textContent);

              // 店铺
              const supplierName = cells[14]?.textContent?.trim() || '';

              if (title && title.length > 2) {
                items.push({ rank, title: title.slice(0, 150), imageUrl, price, dailySales, totalSales, gmv, supplierName, source: 'miaoshou' });
              }
            } catch (e) {}
          });

          return items;
        });

        console.log(`[妙手选品] 第${pageNum}页抓到 ${products.length} 条`);
        allProducts = allProducts.concat(products);

        if (allProducts.length >= maxItems) break;

        // 翻页 — jx-pagination
        if (pageNum < totalPages) {
          const nextBtn = await page.$('.jx-pagination .btn-next:not([disabled])');
          if (nextBtn) {
            await nextBtn.click();
            await sleep(3000);
          } else {
            console.log('[妙手选品] 找不到下一页按钮或已到最后一页');
            break;
          }
        }
      }

      allProducts = allProducts.slice(0, maxItems);

      console.log(`[妙手选品] 抓取完成，共 ${allProducts.length} 条商品`);
      progressManager.setProgress('miaoshou', 5, 'done', `抓取完成，共${allProducts.length}条商品`);

      await page.screenshot({ path: 'debug-miaoshou-step4.png' }).catch(() => {});
      await page.close();
      return { total: allProducts.length, items: allProducts };

    } catch (error) {
      console.error('[妙手选品] 抓取失败:', error.message);
      progressManager.setProgress('miaoshou', 5, 'error', '抓取失败: ' + error.message);
      if (page) await page.close().catch(() => {});
      throw error;
    }
  }
};
