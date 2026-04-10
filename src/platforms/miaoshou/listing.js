const miaoshouBrowser = require('./browserManager');
const progressManager = require('../../shared/progressManager');
const axios = require('axios');
const config = require(require('path').join(__dirname, '../../../config/default.json'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 品类重量尺寸对照表
const CATEGORY_SPECS = {
  '手镯': { weight: 80, length: 12, width: 15, height: 2 },
  '手链': { weight: 80, length: 12, width: 15, height: 2 },
  '耳环': { weight: 80, length: 12, width: 15, height: 2 },
  '项链': { weight: 80, length: 12, width: 15, height: 2 },
  '戒指': { weight: 80, length: 12, width: 15, height: 2 },
  '发饰': { weight: 120, length: 12, width: 15, height: 2 },
  '假发': { weight: 200, length: 15, width: 15, height: 5 },
  '帽子': { weight: 200, length: 25, width: 30, height: 15 },
  '手表': { weight: 200, length: 12, width: 12, height: 10 },
  '围巾': { weight: 200, length: 25, width: 30, height: 3 },
  '钥匙扣': { weight: 80, length: 12, width: 15, height: 2 },
  '发箍': { weight: 150, length: 25, width: 25, height: 5 },
  'default': { weight: 80, length: 12, width: 15, height: 2 }
};

// 根据商品标题判断品类并返回对应的重量尺寸
function getSpecsByTitle(title) {
  for (const [keyword, specs] of Object.entries(CATEGORY_SPECS)) {
    if (keyword !== 'default' && title.includes(keyword)) {
      return specs;
    }
  }
  return CATEGORY_SPECS['default'];
}

// 用Qwen AI检测标题中的店铺名并返回清理后的标题
async function cleanShopNameFromText(text) {
  try {
    const response = await axios.post(config.qwen.apiUrl, {
      model: 'qwen3-vl-flash',
      messages: [{
        role: 'system',
        content: '你是一个电商标题清理助手。用户给你一段商品标题或描述文字，你需要找出其中疑似店铺名/品牌名的词并删除。判断标准：与产品本身无关的、全大写的、像品牌名/店铺名的词，通常在标题开头。只返回清理后的文字，不要解释。如果没有需要删除的内容，原样返回。'
      }, {
        role: 'user',
        content: text
      }],
      max_tokens: 500
    }, {
      headers: { 'Authorization': 'Bearer ' + config.qwen.apiKey, 'Content-Type': 'application/json' },
      timeout: 15000,
      proxy: false
    });
    const cleaned = response.data.choices[0].message.content.trim();
    if (cleaned && cleaned.length > 0) {
      console.log('[上品] 标题清理:', text.slice(0, 30), '→', cleaned.slice(0, 30));
      return cleaned;
    }
    return text;
  } catch (e) {
    console.error('[上品] 标题清理失败:', e.message);
    return text;
  }
}

// evaluate辅助：在页面内点击匹配文字的元素
async function evalClick(page, selector, textMatch) {
  return page.evaluate(({ sel, txt }) => {
    for (const el of document.querySelectorAll(sel)) {
      if (txt && !(el.textContent || '').trim().includes(txt)) continue;
      if (el.offsetParent === null && el.type !== 'checkbox') continue;
      el.click();
      return (el.textContent || '').trim().slice(0, 50);
    }
    return null;
  }, { sel: selector, txt: textMatch });
}

// evaluate辅助：关闭所有可见弹窗
async function closeAllDialogs(page) {
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('[role="dialog"], .el-dialog, .jx-overlay-dialog, .el-message-box')) {
      if (getComputedStyle(d).display === 'none') continue;
      for (const b of d.querySelectorAll('button')) {
        const t = (b.textContent || '').trim();
        if (t === '取消' || t === '知道了' || t === '关闭' || t === '确定') { b.click(); break; }
      }
    }
  });
  await sleep(500);
}

// evaluate辅助：点击Tab
async function clickTab(page, tabName) {
  await page.evaluate((name) => {
    for (const t of document.querySelectorAll('.scroll-menu-nav__item')) {
      if ((t.textContent || '').trim().includes(name)) { t.click(); return; }
    }
  }, tabName);
  await sleep(1500);
}

// 检测页面上的错误提示
async function checkForError(page, context) {
  const errorText = await page.evaluate(() => {
    // el-message 错误提示（顶部横幅）
    for (const m of document.querySelectorAll('.el-message--error, .jx-message--error')) {
      if (m.offsetParent !== null) return (m.textContent || '').trim().slice(0, 100);
    }
    // el-message-box 错误弹窗
    for (const d of document.querySelectorAll('.el-message-box')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (text.includes('有误') || text.includes('失败') || text.includes('错误')) return text.slice(0, 100);
    }
    return null;
  });
  if (errorText) {
    console.error('[上品] 检测到错误 [' + context + ']:', errorText);
    // 关闭错误弹窗
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-message-box')) {
        if (getComputedStyle(d).display === 'none') continue;
        for (const b of d.querySelectorAll('button')) { b.click(); break; }
      }
    });
    await sleep(500);
    throw new Error(context + ': ' + errorText);
  }
}

// 为当前店铺的多国家售卖设置库存99
// 前提：已在多国家售卖Tab，且国家开关已开启
async function setCountryStock99(page) {
  const countryCount = await page.evaluate(() => {
    const tables = document.querySelectorAll('.jx-table');
    for (const t of tables) {
      if (!(t.textContent || '').includes('店铺名称')) continue;
      return t.querySelectorAll('.jx-table__row').length;
    }
    return 0;
  });
  console.log('[上品] setCountryStock99: 国家数量', countryCount);

  for (let i = 0; i < countryCount; i++) {
    // 点击该行的"编辑"按钮（不检查offsetParent，因为按钮可能被滚动隐藏）
    const editClicked = await page.evaluate((idx) => {
      const tables = document.querySelectorAll('.jx-table');
      for (const t of tables) {
        if (!(t.textContent || '').includes('店铺名称')) continue;
        const rows = t.querySelectorAll('.jx-table__row');
        if (idx >= rows.length) return 'index-out-of-range';
        const row = rows[idx];
        // 检查该行开关是否开启
        const sw = row.querySelector('.jx-switch');
        if (sw && !sw.classList.contains('is-checked')) return 'switch-off';
        for (const b of row.querySelectorAll('button')) {
          if ((b.textContent || '').trim() === '编辑') { b.click(); return 'clicked'; }
        }
        return 'no-edit-btn';
      }
      return 'no-table';
    }, i);
    console.log('[上品] 国家', i, '编辑:', editClicked);
    if (editClicked !== 'clicked') continue;
    await sleep(5000); // 等弹窗加载（国家编辑弹窗内容多，需要更长时间）

    await page.screenshot({ path: `debug-listing-country-edit-${i}.png` }).catch(() => {});

    // 在jx-dialog中找"库存"列的"批量"按钮
    // 关键：不检查offsetParent（虚拟表格头的按钮可能检测不到可见性）
    // 从最后一个jx-dialog开始找（最上层）
    const batchClicked = await page.evaluate(() => {
      const dialogs = Array.from(document.querySelectorAll('.jx-dialog')).reverse();
      for (const d of dialogs) {
        if (getComputedStyle(d).display === 'none') continue;
        const body = d.querySelector('.jx-dialog__body');
        if (!body) continue;

        // 方法1：遍历所有header-cell，找包含"库存"文字且有button的
        for (const h of body.querySelectorAll('.pro-virtual-table__header-cell')) {
          const hText = (h.textContent || '').trim();
          if (hText.includes('库存') && !hText.includes('仓库')) {
            // 找这个cell内的所有button
            for (const btn of h.querySelectorAll('button')) {
              if ((btn.textContent || '').trim() === '批量') {
                btn.click();
                return { method: 1, headerText: hText };
              }
            }
          }
        }

        // 方法2：找所有文字为"批量"的button，看它的父级header-cell是否包含"库存"
        for (const btn of body.querySelectorAll('button')) {
          if ((btn.textContent || '').trim() !== '批量') continue;
          const cell = btn.closest('.pro-virtual-table__header-cell, th');
          if (cell && (cell.textContent || '').includes('库存') && !(cell.textContent || '').includes('仓库')) {
            btn.click();
            return { method: 2 };
          }
        }

        // 方法3：直接用XPath或text匹配最后一个"批量"按钮（库存是最后一列）
        const allBtns = Array.from(body.querySelectorAll('button')).filter(b => (b.textContent || '').trim() === '批量');
        if (allBtns.length > 0) {
          // 库存通常是最后一个"批量"按钮
          const lastBatch = allBtns[allBtns.length - 1];
          lastBatch.click();
          return { method: 3, totalBatchBtns: allBtns.length };
        }
      }
      return null;
    });
    console.log('[上品] 库存批量按钮:', JSON.stringify(batchClicked));
    await sleep(2000);

    await page.screenshot({ path: `debug-listing-country-batch-${i}.png` }).catch(() => {});

    if (batchClicked) {
      // "批量修改库存"弹窗是el-dialog，由Vue teleport到body下的el-dialog__wrapper中
      // 它不在jx-dialog内部，而是一个独立的顶层el-dialog
      // 从截图确认结构：标题"批量修改库存"，radio"统一将库存设置为"，一个输入框，取消/确定按钮

      // 等弹窗渲染（el-dialog可能需要动画时间）
      await sleep(1000);

      let filled = await page.evaluate(() => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;

        // 策略1：搜索所有el-dialog__wrapper，找包含"批量修改库存"的
        for (const wrapper of document.querySelectorAll('.el-dialog__wrapper')) {
          const style = getComputedStyle(wrapper);
          if (style.display === 'none') continue;
          const dialog = wrapper.querySelector('.el-dialog');
          if (!dialog) continue;
          const title = (dialog.querySelector('.el-dialog__header')?.textContent || '').trim();
          if (!title.includes('批量修改库存') && !title.includes('修改库存')) continue;
          // 找输入框
          const body = dialog.querySelector('.el-dialog__body');
          if (!body) continue;
          for (const inp of body.querySelectorAll('input')) {
            if (inp.type === 'hidden' || inp.type === 'radio' || inp.type === 'checkbox') continue;
            setter.call(inp, '99');
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            inp.dispatchEvent(new Event('change', { bubbles: true }));
            // 点确定
            const footer = dialog.querySelector('.el-dialog__footer');
            if (footer) {
              for (const b of footer.querySelectorAll('button')) {
                if ((b.textContent || '').trim() === '确定') { b.click(); break; }
              }
            }
            return { type: 'el-dialog-wrapper', title };
          }
        }

        // 策略2：搜索所有可见el-dialog（不通过wrapper）
        for (const d of document.querySelectorAll('.el-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          const title = (d.querySelector('.el-dialog__header')?.textContent || '').trim();
          if (!title.includes('库存') && !title.includes('批量修改')) continue;
          const body = d.querySelector('.el-dialog__body');
          if (!body) continue;
          for (const inp of body.querySelectorAll('input')) {
            if (inp.type === 'hidden' || inp.type === 'radio' || inp.type === 'checkbox') continue;
            setter.call(inp, '99');
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            for (const b of d.querySelectorAll('button')) {
              if ((b.textContent || '').trim() === '确定') { b.click(); break; }
            }
            return { type: 'el-dialog', title };
          }
        }

        // 策略3：找popover/popper（某些版本可能用popover）
        for (const p of document.querySelectorAll('.el-popover, .jx-popper')) {
          if (getComputedStyle(p).display === 'none') continue;
          const text = (p.textContent || '').trim();
          if (text.length < 3 || text.length > 300) continue;
          const inputs = p.querySelectorAll('input');
          if (inputs.length === 0) continue;
          for (const inp of inputs) {
            if (inp.type === 'text' || inp.type === 'number' || !inp.type) {
              setter.call(inp, '99');
              inp.dispatchEvent(new Event('input', { bubbles: true }));
              break;
            }
          }
          for (const b of p.querySelectorAll('button')) {
            if (['确定', '应用'].includes((b.textContent || '').trim())) { b.click(); break; }
          }
          return { type: 'popover' };
        }

        // 策略4：暴力搜索——找页面上所有可见的、最近出现的数字输入框
        const allInputs = document.querySelectorAll('input');
        for (const inp of allInputs) {
          if (inp.type === 'hidden' || inp.type === 'radio' || inp.type === 'checkbox') continue;
          if (!inp.offsetParent) continue;
          const rect = inp.getBoundingClientRect();
          // 在屏幕中间区域（弹窗位置）的输入框
          if (rect.x > 300 && rect.x < 900 && rect.y > 100 && rect.y < 500 && rect.width > 50) {
            // 检查附近是否有"库存"文字
            const parent = inp.closest('.el-dialog, .el-dialog__body, [class*="batch"], [class*="dialog"]');
            if (parent && (parent.textContent || '').includes('库存')) {
              setter.call(inp, '99');
              inp.dispatchEvent(new Event('input', { bubbles: true }));
              // 找附近的确定按钮
              for (const b of (parent.querySelectorAll('button') || [])) {
                if ((b.textContent || '').trim() === '确定') { b.click(); break; }
              }
              return { type: 'brute-force' };
            }
          }
        }

        return null;
      });
      console.log('[上品] 库存填入99:', JSON.stringify(filled));
      await sleep(3000);
    }

    await page.screenshot({ path: `debug-listing-country-after-${i}.png` }).catch(() => {});

    // 点jx-dialog的"确定"关闭国家编辑弹窗
    await page.evaluate(() => {
      const dialogs = Array.from(document.querySelectorAll('.jx-dialog')).reverse();
      for (const d of dialogs) {
        if (getComputedStyle(d).display === 'none') continue;
        const footer = d.querySelector('.jx-dialog__footer');
        if (!footer) continue;
        for (const b of footer.querySelectorAll('button')) {
          if ((b.textContent || '').trim() === '确定') { b.click(); return; }
        }
      }
    });
    await sleep(3000);
    await closeAllDialogs(page);
    await sleep(1000);
  }
}

/**
 * 单个商品全自动上品流程
 * @param {Page} page - 妙手采集箱页面
 * @param {number} productIndex - 商品在当前页的行索引
 */
async function listOneProduct(page, productIndex) {
  const progress = (step, msg) => progressManager.setProgress('listing', step, 'running', msg);

  try {
    // ============ 步骤1：选择店铺 ============
    progress(1, '选择店铺...');
    console.log('[上品] 步骤1: 选择店铺');

    // 等待虚拟滚动表格加载
    await page.waitForSelector('.vue-recycle-scroller__item-view', { timeout: 15000 }).catch(() => {});
    await sleep(2000);

    // 选中商品checkbox
    const cbClicked = await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      if (idx >= views.length) return { error: 'index-out-of-range', total: views.length };
      const view = views[idx];
      const cb = view.querySelector('.jx-checkbox');
      if (!cb) return { error: 'no-checkbox' };
      if (!cb.classList.contains('is-checked')) { cb.click(); return { ok: true }; }
      return { ok: true, note: 'already-checked' };
    }, productIndex);
    if (cbClicked?.error) throw new Error('未找到商品行或checkbox: ' + cbClicked.error + (cbClicked.total != null ? ', 共' + cbClicked.total + '行' : '') + ', index=' + productIndex);
    console.log('[上品] checkbox:', JSON.stringify(cbClicked));
    await sleep(500);

    // 点击顶部工具栏"选择店铺"
    const shopClicked = await page.evaluate(() => {
      const bar = document.querySelector('.sticky-operate-box, .collect-box-batch-operate-group-v2');
      if (!bar) return null;
      for (const b of bar.querySelectorAll('button')) {
        if ((b.textContent || '').trim() === '选择店铺') { b.click(); return true; }
      }
      return null;
    });
    if (!shopClicked) console.log('[上品] 警告: 未找到顶部"选择店铺"按钮');
    await sleep(2000);

    // 弹窗中全选 + 确定
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (!(d.textContent || '').includes('店铺')) continue;
        // 全选
        for (const cb of d.querySelectorAll('.jx-checkbox, .el-checkbox')) {
          const t = (cb.textContent || '').trim();
          if ((t.includes('全选') || t.includes('选择所有')) && !cb.classList.contains('is-checked')) {
            cb.click(); break;
          }
        }
      }
    });
    await sleep(500);
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (!(d.textContent || '').includes('店铺')) continue;
        for (const b of d.querySelectorAll('button')) {
          if ((b.textContent || '').trim() === '确定') { b.click(); return; }
        }
      }
    });
    await sleep(2000);

    // 关闭可能的提示弹窗
    await closeAllDialogs(page);
    await page.screenshot({ path: 'debug-listing-step1.png' }).catch(() => {});

    // ============ 步骤2：点击编辑 ============
    progress(2, '打开编辑面板...');
    console.log('[上品] 步骤2: 打开编辑');

    await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      if (idx >= views.length) return;
      for (const b of views[idx].querySelectorAll('button, a')) {
        if ((b.textContent || '').trim() === '编辑' && b.offsetParent !== null) { b.click(); return; }
      }
    }, productIndex);
    await sleep(6000);

    // 关闭"选择编辑站点"弹窗
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if ((d.textContent || '').includes('选择编辑站点')) {
          for (const b of d.querySelectorAll('button')) {
            if ((b.textContent || '').trim() === '取消') { b.click(); return; }
          }
        }
      }
    });
    await sleep(2000);
    await page.screenshot({ path: 'debug-listing-step2.png' }).catch(() => {});

    // ============ 步骤3：基本信息Tab - 清理标题和描述 ============
    progress(3, '清理标题和描述...');
    console.log('[上品] 步骤3: 清理标题和描述');

    await clickTab(page, '基本信息');

    // 3a: 读取并清理产品标题
    const currentTitle = await page.evaluate(() => {
      const fis = document.querySelectorAll('.jx-form-item');
      for (const fi of fis) {
        const label = fi.querySelector('.jx-form-item__label');
        if (!label || !(label.textContent || '').includes('产品标题')) continue;
        const input = fi.querySelector('input.jx-input__inner');
        return input ? input.value : null;
      }
      return null;
    });

    let productTitle = currentTitle || '';
    if (currentTitle && currentTitle.length > 5) {
      const cleanedTitle = await cleanShopNameFromText(currentTitle);
      if (cleanedTitle !== currentTitle) {
        await page.evaluate((newTitle) => {
          const fis = document.querySelectorAll('.jx-form-item');
          for (const fi of fis) {
            const label = fi.querySelector('.jx-form-item__label');
            if (!label || !(label.textContent || '').includes('产品标题')) continue;
            const input = fi.querySelector('input.jx-input__inner');
            if (!input) continue;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, newTitle);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return;
          }
        }, cleanedTitle);
        productTitle = cleanedTitle;
        await sleep(500);
        console.log('[上品] 标题已清理');
      }
    }

    // 3b: 清理产品描述中的文字（TinyMCE iframe）
    const descCleaned = await (async () => {
      try {
        const frames = page.frames();
        for (const f of frames) {
          const isEditor = await f.evaluate(() =>
            document.body?.id?.includes('tinymce') || document.body?.contentEditable === 'true'
          ).catch(() => false);
          if (!isEditor) continue;

          const textContent = await f.evaluate(() => {
            const text = document.body.innerText?.trim() || '';
            return text;
          });
          if (textContent.length < 5) continue;

          const cleaned = await cleanShopNameFromText(textContent);
          if (cleaned !== textContent) {
            // 替换文字节点，保留图片
            await f.evaluate((args) => {
              const [oldText, newText] = args;
              const html = document.body.innerHTML;
              document.body.innerHTML = html.replace(oldText, newText);
            }, [textContent, cleaned]);
            console.log('[上品] 描述已清理');
            return true;
          }
        }
      } catch (e) { console.log('[上品] 描述清理跳过:', e.message); }
      return false;
    })();

    await page.screenshot({ path: 'debug-listing-step3.png' }).catch(() => {});

    // ============ 步骤4-5：销售属性Tab - 定价和库存 ============
    progress(4, '设置定价和库存...');
    console.log('[上品] 步骤4-5: 定价和库存');

    await clickTab(page, '销售属性');

    // 滚到SKU表格
    await page.evaluate(() => {
      const t = document.querySelector('.collect-box-editor .pro-virtual-table');
      if (t) t.scrollIntoView({ block: 'center' });
    });
    await sleep(1000);

    // 5a: 本地展示价批量设置
    const priceClicked = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return null;
      const cells = editor.querySelectorAll('.pro-virtual-table__header-cell');
      for (const c of cells) {
        if ((c.textContent || '').includes('本地展示价')) {
          const btn = c.querySelector('button');
          if (btn) { btn.click(); return true; }
        }
      }
      return null;
    });
    if (priceClicked) {
      await sleep(2000);
      await page.screenshot({ path: 'debug-listing-step4-price-popup.png' }).catch(() => {});

      // 在弹窗中操作（弹窗是el-dialog "批量修改本地展示价"）
      // 找到弹窗内的确定按钮，先截图看结构，然后点确定
      await page.evaluate(() => {
        // 找到"批量修改本地展示价"弹窗
        for (const d of document.querySelectorAll('.el-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          const title = (d.querySelector('.el-dialog__header')?.textContent || '').trim();
          if (!title.includes('批量修改') && !title.includes('本地展示价')) continue;

          // 默认修改方式通常已经是"修改定价模板"或"使用公式"
          // 点确定应用当前设置
          for (const b of d.querySelectorAll('button')) {
            if ((b.textContent || '').trim() === '确定') { b.click(); return; }
          }
        }
      });
      await sleep(2000);
      console.log('[上品] 本地展示价批量已应用');
      await checkForError(page, '本地展示价设置');
    }

    // 5b: 库存批量设为99
    const stockClicked = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return null;
      const cells = editor.querySelectorAll('.pro-virtual-table__header-cell');
      for (const c of cells) {
        const t = (c.textContent || '').trim();
        if (t.startsWith('库存') && !t.includes('总库存')) {
          const btn = c.querySelector('button');
          if (btn) { btn.click(); return true; }
        }
      }
      return null;
    });
    if (stockClicked) {
      await sleep(2000);
      await page.screenshot({ path: 'debug-listing-step5-stock-popup.png' }).catch(() => {});

      // 在弹窗中填99并确定
      await page.evaluate(() => {
        for (const d of document.querySelectorAll('.el-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          const title = (d.querySelector('.el-dialog__header')?.textContent || '').trim();
          if (!title.includes('库存') && !title.includes('批量修改')) continue;

          // 找到输入框填99
          const inputs = d.querySelectorAll('input.jx-input__inner, input.el-input__inner');
          for (const inp of inputs) {
            if (inp.type === 'text' || inp.type === 'number' || !inp.type) {
              const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
              setter.call(inp, '99');
              inp.dispatchEvent(new Event('input', { bubbles: true }));
              break;
            }
          }

          // 点确定
          for (const b of d.querySelectorAll('button')) {
            if ((b.textContent || '').trim() === '确定') { b.click(); return; }
          }
        }
      });
      await sleep(2000);
      console.log('[上品] 库存已设为99');
      await checkForError(page, '库存设置');
    }

    await page.screenshot({ path: 'debug-listing-step5.png' }).catch(() => {});

    // ============ 步骤6：产品图片Tab（跳过logo消除，第二期） ============
    progress(5, '检查产品图片...(logo消除待第二期)');
    console.log('[上品] 步骤6: 产品图片（跳过logo消除）');

    // ============ 步骤7：物流信息Tab ============
    progress(6, '设置物流信息...');
    console.log('[上品] 步骤7: 物流信息');

    await clickTab(page, '物流信息');

    const specs = getSpecsByTitle(productTitle);
    console.log('[上品] 品类规格:', JSON.stringify(specs));

    // 设置包裹重量、单位、尺寸
    await page.evaluate((sp) => {
      const fis = document.querySelectorAll('.jx-form-item');
      for (const fi of fis) {
        const label = fi.querySelector('.jx-form-item__label, label');
        if (!label) continue;
        const lt = (label.textContent || '').trim();

        if (lt.includes('包裹重量')) {
          const inp = fi.querySelector('input.jx-input__inner');
          if (inp) {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(inp, String(sp.weight));
            inp.dispatchEvent(new Event('input', { bubbles: true }));
          }
          // 点击单位下拉选G
          const select = fi.querySelector('.jx-select');
          if (select) {
            const trigger = select.querySelector('.jx-select__trigger, .jx-input') || select;
            trigger.click();
          }
        }

        if (lt.includes('包裹尺寸')) {
          const inputs = fi.querySelectorAll('input.jx-input__inner');
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          if (inputs[0]) { setter.call(inputs[0], String(sp.length)); inputs[0].dispatchEvent(new Event('input', { bubbles: true })); }
          if (inputs[1]) { setter.call(inputs[1], String(sp.width)); inputs[1].dispatchEvent(new Event('input', { bubbles: true })); }
          if (inputs[2]) { setter.call(inputs[2], String(sp.height)); inputs[2].dispatchEvent(new Event('input', { bubbles: true })); }
        }
      }
    }, specs);
    await sleep(1000);

    // 选G单位
    await page.evaluate(() => {
      const items = document.querySelectorAll('.jx-select-dropdown__item');
      for (const it of items) {
        if ((it.textContent || '').trim() === 'G' && it.offsetParent !== null) {
          it.click(); return;
        }
      }
    });
    await sleep(500);
    // 关闭下拉
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(500);

    await page.screenshot({ path: 'debug-listing-step7.png' }).catch(() => {});

    // ============ 步骤8：多国家售卖Tab ============
    progress(7, '设置多国家售卖...');
    console.log('[上品] 步骤8: 多国家售卖');

    await clickTab(page, '多国家售卖');

    // 8a: 开启所有未开启的国家开关
    const switchResults = await page.evaluate(() => {
      const tables = document.querySelectorAll('.jx-table');
      for (const t of tables) {
        if (!(t.textContent || '').includes('售卖')) continue;
        const rows = t.querySelectorAll('.jx-table__row');
        const results = [];
        for (const row of rows) {
          const sw = row.querySelector('.jx-switch');
          if (!sw) { results.push({ switchFound: false }); continue; }
          const wasOn = sw.classList.contains('is-checked');
          if (!wasOn) sw.click();
          results.push({ wasOn, toggled: !wasOn });
        }
        return results;
      }
      return [];
    });
    console.log('[上品] 国家开关:', JSON.stringify(switchResults));
    await sleep(3000); // 等待开关生效，编辑按钮出现

    // 8b: 逐个国家点编辑设库存99
    const countryCount = switchResults.length;
    for (let i = 0; i < countryCount; i++) {
      console.log('[上品] 设置第', i + 1, '个国家库存');

      // 点击该行的"编辑"按钮
      const editClicked = await page.evaluate((idx) => {
        const tables = document.querySelectorAll('.jx-table');
        for (const t of tables) {
          if (!(t.textContent || '').includes('售卖')) continue;
          const rows = t.querySelectorAll('.jx-table__row');
          if (idx >= rows.length) return null;
          for (const b of rows[idx].querySelectorAll('button')) {
            if ((b.textContent || '').trim() === '编辑' && b.offsetParent !== null) {
              b.click(); return true;
            }
          }
        }
        return null;
      }, i);
      if (!editClicked) {
        console.log('[上品] 警告: 第', i + 1, '个国家未找到编辑按钮');
        continue;
      }
      await sleep(4000); // 等弹窗加载

      // 在jx-dialog中找"库存"列的"批量"按钮并点击
      const batchClicked = await page.evaluate(() => {
        // 找最上层的jx-dialog（国家编辑弹窗）
        const dialogs = document.querySelectorAll('.jx-dialog');
        for (const d of Array.from(dialogs).reverse()) {
          if (getComputedStyle(d).display === 'none') continue;
          const body = d.querySelector('.jx-dialog__body');
          if (!body) continue;
          // 找表头中"库存"列的"批量"按钮
          const headers = body.querySelectorAll('.pro-virtual-table__header-cell');
          for (const h of headers) {
            const text = (h.textContent || '').trim();
            if (text.includes('库存') && text.includes('批量')) {
              const btn = h.querySelector('button');
              if (btn) { btn.click(); return 'clicked-header'; }
            }
          }
          // 也找独立的"批量"按钮
          for (const b of body.querySelectorAll('button')) {
            const t = (b.textContent || '').trim();
            if (t === '批量' && b.offsetParent !== null) {
              // 检查附近有"库存"文字
              const parent = b.closest('.pro-virtual-table__header-cell, th, [class*="header"]');
              if (parent && (parent.textContent || '').includes('库存')) {
                b.click(); return 'clicked-btn';
              }
            }
          }
        }
        return null;
      });
      console.log('[上品] 库存批量按钮:', batchClicked);
      await sleep(2000);

      if (batchClicked) {
        // 在popover中输入99并确定
        await page.evaluate(() => {
          // 找popover/popper
          const popovers = document.querySelectorAll('.el-popover, .jx-popper, [class*="popover"], [class*="popper"]');
          for (const p of popovers) {
            if (getComputedStyle(p).display === 'none') continue;
            const text = (p.textContent || '').trim();
            if (text.length < 3 || text.length > 300) continue;
            // 找输入框填99
            const inputs = p.querySelectorAll('input');
            for (const inp of inputs) {
              if (inp.type === 'text' || inp.type === 'number' || !inp.type) {
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(inp, '99');
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                break;
              }
            }
            // 找确定按钮
            for (const b of p.querySelectorAll('button')) {
              const t = (b.textContent || '').trim();
              if (t === '确定' || t === '应用') { b.click(); break; }
            }
            break;
          }
        });
        await sleep(2000);
        console.log('[上品] 库存已设为99');
      }

      // 点击jx-dialog的"确定"保存
      await page.evaluate(() => {
        const dialogs = document.querySelectorAll('.jx-dialog');
        for (const d of Array.from(dialogs).reverse()) {
          if (getComputedStyle(d).display === 'none') continue;
          const body = d.querySelector('.jx-dialog__body');
          if (!body) continue;
          const footer = d.querySelector('.jx-dialog__footer');
          if (!footer) continue;
          for (const b of footer.querySelectorAll('button')) {
            if ((b.textContent || '').trim() === '确定') { b.click(); return; }
          }
        }
      });
      await sleep(3000);

      // 关闭可能的提示弹窗
      await closeAllDialogs(page);
      await sleep(1000);
    }

    await page.screenshot({ path: 'debug-listing-step8.png' }).catch(() => {});

    // ============ 步骤9：保存并同步到其他店铺 ============
    progress(8, '保存并同步到其他店铺...');
    console.log('[上品] 步骤9: 保存并同步');

    // 先验证多国家库存（切回多国家Tab确认）
    await clickTab(page, '多国家售卖');
    const stockCheck = await page.evaluate(() => {
      const tables = document.querySelectorAll('.jx-table');
      for (const t of tables) {
        if (!(t.textContent || '').includes('售卖')) continue;
        const rows = t.querySelectorAll('.jx-table__row');
        return Array.from(rows).map(r => {
          const cells = Array.from(r.querySelectorAll('td'));
          const stockCell = cells[4]; // 总库存列
          return { stock: stockCell ? (stockCell.textContent || '').trim() : '?', status: cells[2] ? (cells[2].textContent || '').trim() : '?' };
        });
      }
      return [];
    });
    console.log('[上品] 多国家库存验证:', JSON.stringify(stockCheck));

    // 如果库存仍为0，重新执行步骤8
    const needsRetry = stockCheck.some(c => c.stock === '0' && c.status.includes('售卖'));
    if (needsRetry) {
      console.log('[上品] 库存为0，重新尝试设置...');
      await setCountryStock99(page);
      await sleep(2000);
    }

    // 点击"保存并同步到其他店铺"
    await page.evaluate(() => {
      for (const b of document.querySelectorAll('button')) {
        if ((b.textContent || '').trim().includes('保存并同步到其他店铺') && b.offsetParent !== null) {
          b.click(); return;
        }
      }
    });
    await sleep(3000);

    await page.screenshot({ path: 'debug-listing-step9-sync-popup.png' }).catch(() => {});

    // 全选 + 确定（如果有弹窗）
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog, [role="dialog"], .jx-overlay-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (!(d.textContent || '').includes('同步') && !(d.textContent || '').includes('选择')) continue;
        for (const cb of d.querySelectorAll('.jx-checkbox, .el-checkbox')) {
          if ((cb.textContent || '').includes('全选') && !cb.classList.contains('is-checked')) cb.click();
        }
        for (const b of d.querySelectorAll('button')) {
          if ((b.textContent || '').trim() === '确定') { b.click(); return; }
        }
      }
    });
    await sleep(5000);

    // 检查错误
    await checkForError(page, '保存并同步');
    await closeAllDialogs(page);

    await page.screenshot({ path: 'debug-listing-step9.png' }).catch(() => {});

    // ============ 步骤10：切换其他店铺设多国家售卖 ============
    progress(9, '设置其他店铺...');
    console.log('[上品] 步骤10: 其他店铺');

    // 切到店铺模式
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('button, a, span, div')) {
        if ((el.textContent || '').trim() === '店铺模式' && el.offsetParent !== null) { el.click(); return; }
      }
    });
    await sleep(2000);

    const shopCount = await page.evaluate(() => {
      const items = document.querySelectorAll('.shop-item:not(.shop-item-dot), .claim-shop-item');
      return items.length;
    });

    for (let si = 0; si < shopCount; si++) {
      const isActive = await page.evaluate((idx) => {
        const items = document.querySelectorAll('.shop-item:not(.shop-item-dot), .claim-shop-item');
        if (idx >= items.length) return true;
        return items[idx].classList.contains('is-active');
      }, si);
      if (isActive) continue;

      const shopName = await page.evaluate((idx) => {
        const items = document.querySelectorAll('.shop-item:not(.shop-item-dot), .claim-shop-item');
        return idx < items.length ? (items[idx].textContent || '').trim().slice(0, 30) : '';
      }, si);
      console.log('[上品] 切换到店铺:', shopName);

      await page.evaluate((idx) => {
        const items = document.querySelectorAll('.shop-item:not(.shop-item-dot), .claim-shop-item');
        if (idx < items.length) items[idx].click();
      }, si);
      await sleep(2000);

      // 切到多国家售卖Tab
      await clickTab(page, '多国家售卖');

      // 开启开关 + 设库存
      await page.evaluate(() => {
        const tables = document.querySelectorAll('.jx-table');
        for (const t of tables) {
          if (!(t.textContent || '').includes('售卖')) continue;
          for (const sw of t.querySelectorAll('.jx-switch:not(.is-checked)')) sw.click();
        }
      });
      await sleep(3000);

      // 设置库存99（与步骤8相同逻辑）
      await setCountryStock99(page);

      // 保存修改
      await page.evaluate(() => {
        const footer = document.querySelector('.collect-box-editor-footer');
        if (!footer) return;
        for (const b of footer.querySelectorAll('button')) {
          if ((b.textContent || '').trim() === '保存修改') { b.click(); return; }
        }
      });
      await sleep(3000);
      await checkForError(page, '其他店铺保存');
      await closeAllDialogs(page);
    }

    // 切回合并编辑
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('button, a, span, div')) {
        if ((el.textContent || '').trim() === '合并编辑' && el.offsetParent !== null) { el.click(); return; }
      }
    });
    await sleep(1500);

    await page.screenshot({ path: 'debug-listing-step10.png' }).catch(() => {});

    // ============ 步骤11：关闭编辑面板 ============
    progress(10, '关闭编辑面板...');
    console.log('[上品] 步骤11: 关闭编辑面板');

    await page.evaluate(() => {
      for (const b of document.querySelectorAll('button')) {
        const t = (b.textContent || '').trim();
        if (t === '取消' && b.offsetParent !== null && !b.closest('[role="dialog"]') && !b.closest('.el-dialog') && !b.closest('.el-message-box')) {
          b.click(); return;
        }
      }
    });
    await sleep(2000);

    // ============ 步骤12：批量发布 ============
    progress(11, '发布商品...');
    console.log('[上品] 步骤12: 批量发布');

    // 确保商品选中
    await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      if (idx >= views.length) return;
      const cb = views[idx].querySelector('.jx-checkbox');
      if (cb && !cb.classList.contains('is-checked')) cb.click();
    }, productIndex);
    await sleep(500);

    // 点批量发布
    await page.evaluate(() => {
      const bar = document.querySelector('.sticky-operate-box, .collect-box-batch-operate-group-v2');
      if (!bar) return;
      for (const b of bar.querySelectorAll('button')) {
        if ((b.textContent || '').trim() === '批量发布') { b.click(); return; }
      }
    });
    await sleep(3000);

    await page.screenshot({ path: 'debug-listing-step12-publish.png' }).catch(() => {});

    // 点"提交发布"
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog, [role="dialog"]')) {
        if (getComputedStyle(d).display === 'none') continue;
        for (const b of d.querySelectorAll('button')) {
          if ((b.textContent || '').trim() === '提交发布') { b.click(); return; }
        }
      }
    });
    await sleep(5000);

    await page.screenshot({ path: 'debug-listing-step12-result.png' }).catch(() => {});

    // 关闭结果弹窗
    await closeAllDialogs(page);

    // 取消选中
    await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      if (idx >= views.length) return;
      const cb = views[idx].querySelector('.jx-checkbox.is-checked');
      if (cb) cb.click();
    }, productIndex);
    await sleep(500);

    progressManager.setProgress('listing', 12, 'done', '上品完成');
    console.log('[上品] 全部完成');
    return { success: true, message: '上品完成' };

  } catch (error) {
    console.error('[上品] 失败:', error.message);
    await page.screenshot({ path: 'debug-listing-error.png' }).catch(() => {});
    progressManager.setProgress('listing', 0, 'error', '上品失败: ' + error.message);
    return { success: false, message: error.message };
  }
}

module.exports = { listOneProduct, getSpecsByTitle, cleanShopNameFromText, CATEGORY_SPECS };
