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
      category = '时尚配件',
      rankType = '热销榜',
      timeRange = '天榜',
      maxItems = 100
    } = options;

    console.log(`[妙手选品] 开始抓取 ${country} ${category} ${rankType}-${timeRange} 前${maxItems}名`);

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
      // step1 loaded

      // Step 2: 确认已在TikTok热销页面
      progressManager.setProgress('miaoshou', 2, 'running', '正在进入TikTok热销...');
      if (!page.url().includes('selecting_products_tiktok')) {
        console.log('[妙手选品] 未到达热销页，尝试菜单导航...');
        // 点击左侧"TikTok热销"菜单
        const menuItem = await page.$('li.J_CommonEchotik, span.J_navBarCommonEchotik');
        if (menuItem) { await menuItem.click(); await sleep(3000); }
      }
      // step2 loaded

      // 等待页面完全渲染（等option-item出现）
      await page.waitForSelector('div.option-item', { timeout: 15000 }).catch(() => {});
      await sleep(3000);

      // Step 3: 设置筛选条件
      progressManager.setProgress('miaoshou', 3, 'running', `正在筛选 ${country} - ${category}...`);

      // 截图：筛选前
      await page.screenshot({ path: 'debug-before-filter.png' }).catch(() => {});

      // 辅助函数：用坐标点击（更可靠）
      async function clickByCoord(el) {
        const box = await el.boundingBox();
        if (box) {
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          return true;
        }
        return false;
      }

      // 所有筛选项都是 div.option-item 结构
      async function clickOptionItem(label, value) {
        const result = await page.evaluate(({ value }) => {
          const items = document.querySelectorAll('div.option-item');
          // 收集所有option-item的文本用于调试
          const allTexts = [];
          for (const item of items) {
            const spans = item.querySelectorAll('span');
            const texts = [...spans].map(s => s.textContent.trim()).filter(t => t);
            const itemText = texts.join('|');
            allTexts.push(itemText);
            // 检查任意span是否包含目标文本
            for (const span of spans) {
              if (span.textContent.trim() === value) {
                if (item.classList.contains('active')) {
                  return { clicked: false, alreadyActive: true, allTexts: allTexts.slice(0, 5) };
                }
                item.click();
                return { clicked: true, alreadyActive: false };
              }
            }
          }
          return { clicked: false, alreadyActive: false, totalItems: items.length, firstTexts: allTexts.slice(0, 10) };
        }, { value });
        await sleep(2000);
        if (result.alreadyActive) {
          console.log(`[妙手选品] ${label}选择: ${value} (已选中，跳过)`);
        } else if (result.clicked) {
          console.log(`[妙手选品] ${label}选择: ${value}`);
        } else {
          console.log(`[妙手选品] ${label}选择失败: 未找到"${value}"，共${result.totalItems}个option-item`);
          if (result.firstTexts) console.log(`[妙手选品] 可选项:`, result.firstTexts.join(', '));
        }
        return result.clicked || result.alreadyActive;
      }

      // 3a: 选择站点（国家）
      await clickOptionItem('站点', country);

      // 3b: 选择类目
      await clickOptionItem('类目', category);

      // 3c: 选择榜单类型 — jx-radio-button
      try {
        await page.evaluate((target) => {
          const btns = document.querySelectorAll('.jx-radio-button__inner');
          for (const btn of btns) {
            if (btn.textContent.trim() === target) { btn.click(); return; }
          }
        }, rankType);
        await sleep(1000);
        console.log('[妙手选品] 榜单选择:', rankType);
      } catch (e) {
        console.log('[妙手选品] 榜单选择异常:', e.message);
      }

      // 3d: 选择时间范围
      try {
        await page.evaluate((target) => {
          const btns = document.querySelectorAll('.jx-radio-button__inner');
          for (const btn of btns) {
            if (btn.textContent.trim() === target) { btn.click(); return; }
          }
        }, timeRange);
        await sleep(2000);
        console.log('[妙手选品] 时间选择:', timeRange);
      } catch (e) {
        console.log('[妙手选品] 时间选择异常:', e.message);
      }

      // 截图：筛选后
      await page.screenshot({ path: 'debug-after-filter.png' }).catch(() => {});
      console.log('[妙手选品] 筛选条件已设置，截图已保存');

      // 等待数据加载
      await sleep(5000);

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

      // extraction complete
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
