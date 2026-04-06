const miaoshouBrowser = require('./browserManager');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * 等待并点击弹出对话框中的"确定/确认"按钮
 * 妙手用jx-dialog（Element UI风格），按钮在 .jx-dialog__footer 或 .jx-button--primary 内
 */
async function clickConfirmDialog(page) {
  // 等待对话框出现
  for (let i = 0; i < 10; i++) {
    await sleep(300);
    const found = await page.evaluate(() => {
      // 找visible的对话框（jx-dialog或modal）
      const dialogs = document.querySelectorAll('.jx-dialog, .jx-message-box, [class*="dialog"], [class*="modal"]');
      for (const dialog of dialogs) {
        if (dialog.offsetParent === null) continue; // 不可见
        // 在对话框内找确定按钮
        const buttons = dialog.querySelectorAll('button');
        for (const btn of buttons) {
          const txt = btn.textContent.trim();
          if ((txt === '确定' || txt === '确认' || txt === '确认采集' || txt.includes('确定') || txt.includes('确认')) && btn.offsetParent !== null) {
            // 优先点primary按钮
            if (btn.className.includes('primary') || buttons.length === 1) {
              btn.click();
              return true;
            }
          }
        }
        // 没找到primary，点第一个匹配的
        for (const btn of buttons) {
          const txt = btn.textContent.trim();
          if ((txt === '确定' || txt === '确认') && btn.offsetParent !== null) {
            btn.click();
            return true;
          }
        }
      }
      return false;
    }).catch(() => false);
    if (found) return true;
  }
  return false;
}

module.exports = {

  /**
   * 路径2：在妙手热销榜页面点击商品行右边的"采集"链接
   * @param {Page} hotPage - 热销榜页面（保留状态）
   * @param {Object} product - 商品数据（用于日志）
   * @param {number} rowOnPage - 当前页内行索引
   */
  async collectFromHotList(hotPage, product, rowOnPage) {
    try {
      console.log('[采集] 热销榜采集:', product.title?.slice(0, 30));

      if (!hotPage || hotPage.isClosed()) {
        throw new Error('热销榜页面已关闭，请重新抓取');
      }

      const rows = await hotPage.$$('tr.jx-table__row');
      if (rowOnPage >= rows.length) {
        throw new Error(`行索引${rowOnPage}超出范围(共${rows.length}行)`);
      }

      const row = rows[rowOnPage];
      await row.scrollIntoViewIfNeeded();
      await sleep(500);

      // "采集"按钮在操作列(cell 16)，跟"找同款"在同一区域
      // 通过 evaluate 在行内找精确文本"采集"的可点击元素
      const clicked = await row.evaluate((rowEl) => {
        // 查找操作列里的所有可点击元素，匹配纯文本"采集"
        const candidates = rowEl.querySelectorAll('a, span, button, div');
        for (const el of candidates) {
          const txt = el.textContent.trim();
          if (txt === '采集' && el.offsetParent !== null) {
            el.click();
            return true;
          }
        }
        return false;
      });

      if (!clicked) {
        await hotPage.screenshot({ path: 'debug-collect-btn-notfound.png' }).catch(() => {});
        throw new Error('未找到该行的"采集"按钮');
      }

      await sleep(2000);

      // 等待并点击弹出的"确认"对话框按钮
      // 妙手用Element UI/jx-dialog，按钮文本通常是"确定"或"确认"
      const confirmClicked = await clickConfirmDialog(hotPage);
      if (!confirmClicked) {
        await hotPage.screenshot({ path: 'debug-collect-no-confirm.png' }).catch(() => {});
        console.log('[采集] 警告: 未找到确认对话框（可能不需要确认）');
      } else {
        console.log('[采集] 已点击确认按钮');
      }

      await sleep(2500);

      // 检测结果消息
      const result = await hotPage.evaluate(() => {
        const messages = document.querySelectorAll('.jx-message, .jx-notification, [class*="message"], [class*="notification"]');
        for (const m of messages) {
          const txt = m.textContent.trim();
          if (txt) return { hasMessage: true, text: txt.slice(0, 100) };
        }
        return { hasMessage: false };
      }).catch(() => ({ hasMessage: false }));

      console.log('[采集] 已点击采集:', product.title?.slice(0, 30), result.hasMessage ? `提示: ${result.text}` : '');
      return { success: true, message: result.text || '采集成功' };

    } catch (error) {
      console.error('[采集] 热销榜采集失败:', error.message);
      return { success: false, message: error.message };
    }
  },

  /**
   * 路径1：通过"产品采集"页面粘贴1688链接
   */
  async collectFrom1688Link(product1688Url) {
    let page;
    try {
      console.log('[采集] 1688链接采集:', (product1688Url || '').slice(0, 60));

      const ctx = await miaoshouBrowser.getBrowser();
      if (!ctx) throw new Error('妙手浏览器未启动，请先启动');

      page = await ctx.newPage();
      await page.goto('https://erp.91miaoshou.com/welcome', { timeout: 30000, waitUntil: 'domcontentloaded' });
      await sleep(2000);

      // 检测是否在登录页
      const currentUrl = page.url();
      const hasLoginField = await page.$('input[type="password"]').catch(() => null);
      if (currentUrl.includes('login') || hasLoginField || !currentUrl.includes('welcome')) {
        await page.close().catch(() => {});
        const err = new Error('妙手浏览器已启动，请先在浏览器中登录妙手，登录后再点击采集');
        err.needLogin = true;
        throw err;
      }

      // 步骤a: 点击顶部导航"产品" — 用 evaluate 精确文本匹配
      const productClicked = await page.evaluate(() => {
        const items = document.querySelectorAll('li.nav-item-goods, li[class*="nav-item"][class*="goods"]');
        if (items.length > 0) { items[0].click(); return true; }
        // 备选：通过文本找
        const all = document.querySelectorAll('li, a, div');
        for (const el of all) {
          if (el.textContent.trim() === '产品' && el.children.length <= 2) {
            el.click();
            return true;
          }
        }
        return false;
      });

      if (!productClicked) {
        await page.screenshot({ path: 'debug-collect-nav.png' }).catch(() => {});
        throw new Error('未找到"产品"导航');
      }
      await sleep(1500);

      // 步骤b: 点击"产品采集"
      const collectClicked = await page.evaluate(() => {
        const items = document.querySelectorAll('a, span, li');
        for (const el of items) {
          if (el.textContent.trim() === '产品采集' && el.children.length <= 2) {
            el.click();
            return true;
          }
        }
        return false;
      });

      if (!collectClicked) {
        await page.screenshot({ path: 'debug-collect-dropdown.png' }).catch(() => {});
        throw new Error('未找到"产品采集"菜单项');
      }
      await sleep(4000);

      console.log('[采集] 当前URL:', page.url());
      await page.screenshot({ path: 'debug-collect-page.png' }).catch(() => {});

      // 步骤c: 找输入框 — 妙手用 textarea.jx-textarea__inner
      const linkInput = await page.$('textarea.jx-textarea__inner');
      if (!linkInput) {
        await page.screenshot({ path: 'debug-collect-input.png' }).catch(() => {});
        throw new Error('未找到链接输入框');
      }

      await linkInput.click();
      await linkInput.fill('');
      await linkInput.type(product1688Url, { delay: 30 });
      await sleep(1500);

      // 步骤d: 点击"采集并自动认领"按钮 — class包含 collect-button
      const submitClicked = await page.evaluate(() => {
        // 优先用class选择器
        const collectBtn = document.querySelector('button.collect-button');
        if (collectBtn && !collectBtn.disabled && collectBtn.offsetParent !== null) {
          collectBtn.click();
          return 'class-match';
        }
        // 备选: 文本匹配
        const btns = document.querySelectorAll('button');
        for (const btn of btns) {
          const txt = btn.textContent.trim();
          if (txt === '采集并自动认领' && !btn.disabled && btn.offsetParent !== null) {
            btn.click();
            return 'text-match';
          }
        }
        return null;
      });

      if (!submitClicked) {
        await page.screenshot({ path: 'debug-collect-submit.png' }).catch(() => {});
        throw new Error('未找到"采集并自动认领"按钮或按钮被禁用');
      }
      console.log('[采集] 已点击采集按钮:', submitClicked);

      await sleep(2000);

      // 点击可能弹出的确认对话框
      const confirmClicked = await clickConfirmDialog(page);
      if (confirmClicked) console.log('[采集] 已点击确认对话框');

      await sleep(3000);
      await page.screenshot({ path: 'debug-collect-result.png' }).catch(() => {});

      // 检测结果消息
      const result = await page.evaluate(() => {
        const messages = document.querySelectorAll('.jx-message, .jx-notification, [class*="message"], [class*="notification"]');
        for (const m of messages) {
          const txt = m.textContent.trim();
          if (txt) return { text: txt.slice(0, 100) };
        }
        return { text: '采集请求已发送' };
      });

      console.log('[采集] 1688链接采集完成:', result.text);
      await page.close();
      return { success: true, message: result.text };

    } catch (error) {
      console.error('[采集] 1688链接采集失败:', error.message);
      if (page) await page.close().catch(() => {});
      return { success: false, message: error.message };
    }
  }
};
