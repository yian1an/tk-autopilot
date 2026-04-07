const miaoshouBrowser = require('./browserManager');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * 等待并点击弹出对话框中的"确定/确认"按钮
 * 妙手用jx-dialog（Element UI风格），按钮在 .jx-dialog__footer 或 .jx-button--primary 内
 */
async function clickConfirmDialog(page) {
  // 等待对话框出现
  for (let i = 0; i < 12; i++) {
    await sleep(400);
    const found = await page.evaluate(() => {
      // 找visible的对话框（jx-dialog或modal）
      const dialogs = document.querySelectorAll('.jx-dialog, .jx-message-box, .jx-overlay-dialog, [class*="dialog"], [class*="modal"]');
      for (const dialog of dialogs) {
        if (dialog.offsetParent === null) continue; // 不可见

        // 收集对话框内所有可见的button
        const buttons = [...dialog.querySelectorAll('button')].filter(b => b.offsetParent !== null && !b.disabled);
        if (buttons.length === 0) continue;

        // 优先匹配文本"确定/确认/我知道了/继续"
        const primaryWords = ['我知道了', '确定', '确认', '继续', '是的', '同意'];
        for (const word of primaryWords) {
          for (const btn of buttons) {
            if (btn.textContent.trim() === word) {
              btn.click();
              return word;
            }
          }
        }

        // 优先按class含primary的按钮
        for (const btn of buttons) {
          if (btn.className.includes('primary')) {
            btn.click();
            return 'primary:' + btn.textContent.trim();
          }
        }

        // 兜底：点最后一个按钮（通常是确认按钮）
        const last = buttons[buttons.length - 1];
        last.click();
        return 'last:' + last.textContent.trim();
      }
      return null;
    }).catch(() => null);
    if (found) {
      console.log('[采集] 点击对话框按钮:', found);
      return true;
    }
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

      // 优先复用已有的91miaoshou tab，没有再新开
      let isReusedTab = false;
      const existingPages = ctx.pages();
      const existingMs = existingPages.find(p => p.url().includes('91miaoshou'));
      if (existingMs) {
        page = existingMs;
        isReusedTab = true;
        console.log('[采集] 复用已有妙手tab, 当前URL:', page.url());
        await page.bringToFront().catch(() => {});
        // 已经在妙手内部页面就不再goto，避免导航闪退
        const curUrl = page.url();
        if (!curUrl.includes('91miaoshou.com') || curUrl.includes('login')) {
          await page.goto('https://erp.91miaoshou.com/welcome', { timeout: 30000, waitUntil: 'domcontentloaded' }).catch(() => {});
        }
        await sleep(2000);
      } else {
        page = await ctx.newPage();
        console.log('[采集] 新开妙手tab');
        await page.goto('https://erp.91miaoshou.com/welcome', { timeout: 30000, waitUntil: 'domcontentloaded' });
        await sleep(3000);
      }

      // 检测是否在登录页
      let curUrl = page.url();
      const hasLoginField = await page.$('input[type="password"]').catch(() => null);
      if (curUrl.includes('login') || hasLoginField) {
        // 不关闭page！用户可能正在输密码
        if (!isReusedTab) await page.close().catch(() => {});
        const err = new Error('妙手浏览器已启动，请先在浏览器中登录妙手，登录后再点击采集');
        err.needLogin = true;
        throw err;
      }

      // 等待顶部导航出现（最多15秒）
      await page.waitForSelector('li.nav-item-goods, li.nav-item-home', { timeout: 15000 }).catch(() => {});
      await sleep(2000);

      // 再次检测——可能等待期间被重定向到登录页
      curUrl = page.url();
      const stillHasLogin = await page.$('input[type="password"]').catch(() => null);
      if (curUrl.includes('login') || stillHasLogin) {
        // 不关闭reused tab！
        if (!isReusedTab) await page.close().catch(() => {});
        const err = new Error('妙手浏览器已启动，请先在浏览器中登录妙手，登录后再点击采集');
        err.needLogin = true;
        throw err;
      }

      // 直接导航到产品采集页（跳过菜单点击的不稳定步骤）
      console.log('[采集] 直接导航到产品采集页...');
      await page.goto('https://erp.91miaoshou.com/common_collect_box/index?fetchType=linkCopy', {
        timeout: 30000,
        waitUntil: 'domcontentloaded'
      });
      await sleep(3000);

      // 等待textarea输入框出现
      await page.waitForSelector('textarea.jx-textarea__inner', { timeout: 15000 }).catch(() => {});

      console.log('[采集] 当前URL:', page.url());
      await page.screenshot({ path: 'debug-collect-1-page.png' }).catch(() => {});
      console.log('[采集] step 1 完成: 进入采集页');

      // 关闭右上角"我知道了"引导tooltip（精确选择器，不使用通用clickConfirmDialog）
      try {
        await page.evaluate(() => {
          // 找包含"我知道了"文本的button并点击
          const btns = document.querySelectorAll('button');
          for (const btn of btns) {
            if (btn.textContent.trim() === '我知道了' && btn.offsetParent !== null) {
              btn.click();
              return true;
            }
          }
          return false;
        });
        await sleep(500);
      } catch {}
      await page.screenshot({ path: 'debug-collect-2-after-dismiss.png' }).catch(() => {});
      console.log('[采集] step 2 完成: 关闭引导');

      // 步骤c: 找输入框 — 妙手用 textarea.jx-textarea__inner
      const linkInput = await page.$('textarea.jx-textarea__inner');
      if (!linkInput) {
        await page.screenshot({ path: 'debug-collect-input.png' }).catch(() => {});
        throw new Error('未找到链接输入框');
      }

      console.log('[采集] step 3 开始: 找到输入框，准备填URL');
      // 用更彻底的方式触发Vue/React的input事件
      await linkInput.click();
      await page.keyboard.press('Control+A').catch(() => {});
      await page.keyboard.press('Meta+A').catch(() => {});
      await page.keyboard.press('Delete').catch(() => {});
      await sleep(200);

      // 用keyboard.type模拟真实键盘输入（最可靠地触发Vue input事件）
      await page.keyboard.type(product1688Url, { delay: 20 });
      await sleep(800);

      // 强制触发input/change事件
      await linkInput.evaluate((el) => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await sleep(800);

      await page.screenshot({ path: 'debug-collect-3-filled.png' }).catch(() => {});

      const filledValue = await linkInput.inputValue().catch(() => '');
      console.log('[采集] step 3 完成: 已填URL =', filledValue.slice(0, 80));
      if (!filledValue.includes('1688')) {
        throw new Error('URL未成功填入输入框');
      }

      // 步骤d: 点击"采集并自动认领"按钮 — 用真实mouse click触发Vue事件
      // 等按钮可点击（不再是disabled）
      let collectBtnHandle = null;
      for (let waitI = 0; waitI < 10; waitI++) {
        collectBtnHandle = await page.$('button.collect-button:not([disabled]):not(.is-disabled)');
        if (collectBtnHandle) break;
        await sleep(500);
      }

      if (!collectBtnHandle) {
        // 看下当前按钮状态
        const btnState = await page.evaluate(() => {
          const b = document.querySelector('button.collect-button');
          return b ? { exists: true, disabled: b.disabled, ariaDisabled: b.getAttribute('aria-disabled'), cls: b.className.slice(0, 100) } : { exists: false };
        });
        console.log('[采集] 采集按钮状态:', JSON.stringify(btnState));
        await page.screenshot({ path: 'debug-collect-4-btn-disabled.png' }).catch(() => {});
        throw new Error('采集按钮一直处于禁用状态: ' + JSON.stringify(btnState));
      }

      // 滚动到按钮并真实点击（触发Vue/React事件）
      await collectBtnHandle.scrollIntoViewIfNeeded();
      await sleep(300);
      // 用 Playwright 的 click() 方法（模拟真实用户点击，包含 hover + mousedown + mouseup）
      await collectBtnHandle.click({ delay: 50, force: true });
      console.log('[采集] 已点击采集按钮 (handle.click force)');

      await sleep(2000);
      await page.screenshot({ path: 'debug-collect-5-after-submit.png' }).catch(() => {});

      // 检测并关闭警告对话框（妙手第一次操作会弹"已确定支持..."），关闭后需要重新点击采集
      const dismissDialog = async () => {
        return await page.evaluate(() => {
          const dialogs = document.querySelectorAll('.jx-dialog, .jx-message-box, .jx-overlay-dialog, [class*="jx-dialog"], [class*="MessageBox"], [class*="modal"]');
          for (const dialog of dialogs) {
            if (dialog.offsetParent === null) continue;
            const buttons = [...dialog.querySelectorAll('button')].filter(b => b.offsetParent !== null && !b.disabled);
            if (buttons.length === 0) continue;
            const targets = ['我知道了', '确定', '确认', '继续'];
            for (const t of targets) {
              for (const btn of buttons) {
                if (btn.textContent.trim() === t) { btn.click(); return t; }
              }
            }
            for (const btn of buttons) {
              if (btn.className.includes('primary')) { btn.click(); return 'primary:' + btn.textContent.trim(); }
            }
          }
          // body 浮层兜底
          const allBtns = document.querySelectorAll('button');
          for (const btn of allBtns) {
            if (btn.textContent.trim() === '我知道了' && btn.offsetParent !== null && !btn.disabled) {
              let parent = btn.parentElement;
              while (parent) {
                const style = window.getComputedStyle(parent);
                if (style.position === 'fixed' || (style.zIndex && parseInt(style.zIndex) > 100)) {
                  btn.click();
                  return 'floating:我知道了';
                }
                parent = parent.parentElement;
              }
            }
          }
          return null;
        }).catch(() => null);
      };

      // 关闭可能的警告对话框
      const firstDlg = await dismissDialog();
      if (firstDlg) {
        console.log('[采集] 关闭首次警告对话框:', firstDlg);
        await sleep(1500);
        // 重新点击采集按钮
        const recBtn = await page.$('button.collect-button:not([disabled]):not(.is-disabled)');
        if (recBtn) {
          const box2 = await recBtn.boundingBox();
          if (box2) {
            await page.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2);
            console.log('[采集] 警告关闭后再次点击采集按钮');
            await sleep(2000);
          }
        }
      }

      // 等待结果：每秒检查对话框 + 结果消息（共15秒）
      let result = { text: '', success: false };
      const initialUrl = page.url();
      for (let i = 0; i < 15; i++) {
        await sleep(1000);

        // 先尝试关闭可能的弹出对话框（"我知道了"等）
        const dlgClicked = await page.evaluate(() => {
          // 找visible的对话框
          const dialogs = document.querySelectorAll('.jx-dialog, .jx-message-box, .jx-overlay-dialog, [class*="jx-dialog"], [class*="MessageBox"], [class*="modal"]');
          for (const dialog of dialogs) {
            if (dialog.offsetParent === null) continue;
            const buttons = [...dialog.querySelectorAll('button')].filter(b => b.offsetParent !== null && !b.disabled);
            if (buttons.length === 0) continue;
            // 优先文本匹配
            const targets = ['我知道了', '确定', '确认', '继续'];
            for (const t of targets) {
              for (const btn of buttons) {
                if (btn.textContent.trim() === t) { btn.click(); return t; }
              }
            }
            // primary class
            for (const btn of buttons) {
              if (btn.className.includes('primary')) { btn.click(); return 'primary:' + btn.textContent.trim(); }
            }
          }
          // 也尝试 body 直接的浮层（妙手某些对话框可能不在标准dialog容器里）
          const allBtns = document.querySelectorAll('button');
          for (const btn of allBtns) {
            if (btn.textContent.trim() === '我知道了' && btn.offsetParent !== null && !btn.disabled) {
              // 检查是否是浮层中的（z-index高或position fixed）
              let parent = btn.parentElement;
              while (parent) {
                const style = window.getComputedStyle(parent);
                if (style.position === 'fixed' || (style.zIndex && parseInt(style.zIndex) > 100)) {
                  btn.click();
                  return 'floating:我知道了';
                }
                parent = parent.parentElement;
              }
            }
          }
          return null;
        }).catch(() => null);
        if (dlgClicked) {
          console.log('[采集] 关闭对话框:', dlgClicked);
          await sleep(1500);
          // 关闭警告对话框后，重新点击采集按钮（force click）
          const recBtn2 = await page.$('button.collect-button:not([disabled]):not(.is-disabled)');
          if (recBtn2) {
            await recBtn2.scrollIntoViewIfNeeded().catch(() => {});
            await recBtn2.click({ delay: 50, force: true }).catch(() => {});
            console.log('[采集] 对话框关闭后重新点击采集按钮 (handle.click force)');
            await sleep(2500);
          }
        }

        const r = await page.evaluate(() => {
          // 过滤无关消息（培训预告、引导提示等固定通知）
          const isIrrelevant = (txt) => {
            if (!txt) return true;
            return txt.includes('培训') || txt.includes('预告') || txt.includes('我知道了')
              || txt.includes('直播') || txt.includes('查看&预约') || txt.includes('Shopee') || txt.includes('AI专题');
          };
          // 1. jx-message toast (Element UI风格 - 真正的成功/失败提示)
          const msgs = document.querySelectorAll('.jx-message, .jx-message__content, [class*="jx-message"]');
          for (const m of msgs) {
            if (m.offsetParent !== null) {
              const txt = m.textContent.trim();
              if (txt && !isIrrelevant(txt)) return { text: txt.slice(0, 100), source: 'jx-message' };
            }
          }
          // 2. notification（不含培训预告）
          const notifs = document.querySelectorAll('.jx-notification, [class*="notification"]');
          for (const n of notifs) {
            if (n.offsetParent !== null) {
              const txt = n.textContent.trim();
              if (txt && !isIrrelevant(txt)) return { text: txt.slice(0, 100), source: 'notification' };
            }
          }
          // 3. 检查textarea是否被清空（成功后通常会清空）
          const ta = document.querySelector('textarea.jx-textarea__inner');
          if (ta && ta.value.trim() === '') {
            return { text: '采集成功（输入框已清空）', source: 'textarea-cleared', cleared: true };
          }
          return null;
        }).catch(() => null);
        if (r) { result.text = r.text; result.source = r.source; if (r.cleared) result.cleared = true; break; }
      }

      await page.screenshot({ path: 'debug-collect-result.png' }).catch(() => {});

      // 判断成功/失败
      if (result.text) {
        if (result.text.includes('失败') || result.text.includes('错误') || result.text.includes('无效')) {
          result.success = false;
        } else {
          result.success = true; // 默认认为采集请求已成功提交
        }
      } else {
        // 没检测到提示——但流程都跑完了（点了采集+关闭警告+重新点击），认为已提交
        result.text = '采集请求已提交，请到妙手采集箱确认';
        result.success = true;
      }

      console.log('[采集] 1688链接采集完成:', result.success ? '成功' : '失败', '-', result.text, 'source:', result.source);
      await sleep(1500);
      // 复用的tab不关闭，避免下次还要重新打开
      if (!isReusedTab) await page.close().catch(() => {});
      return { success: result.success, message: result.text };

    } catch (error) {
      console.error('[采集] 1688链接采集失败:', error.message);
      // 只有新开的tab才关闭
      if (page && !isReusedTab) await page.close().catch(() => {});
      return { success: false, message: error.message };
    }
  }
};
