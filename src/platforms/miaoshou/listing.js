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
// 关闭所有次要弹窗（toast/confirm/提示），但绝不关主编辑面板
// 主编辑面板标识：class含collect-box-editor-dialog 或 base-item-edit-dialog，
// 或包含 .scroll-menu-nav（Tab导航）+ .collect-box-editor-left（店铺树侧栏）
async function closeAllDialogs(page) {
  await page.evaluate(() => {
    // 判断是否为主编辑面板
    const isMainEditor = (el) => {
      const cls = el.className?.toString() || '';
      if (cls.includes('collect-box-editor-dialog') || cls.includes('base-item-edit-dialog')) return true;
      // 结构特征：有Tab导航 + 编辑器内容区
      if (el.querySelector('.scroll-menu-nav') && el.querySelector('.collect-box-editor')) return true;
      // 或者尺寸够大（主面板 1360x860）
      const r = el.getBoundingClientRect();
      if (r.width >= 1200 && r.height >= 700) return true;
      return false;
    };

    for (const d of document.querySelectorAll('[role="dialog"], .el-dialog, .jx-overlay-dialog, .el-message-box, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (isMainEditor(d)) continue; // 跳过主编辑面板

      // 额外排除：包含 .jx-tree 的 jx-dialog 是国家编辑弹窗，也不关（由专门的逻辑关）
      if (d.classList.contains('jx-dialog') && d.querySelector('.jx-tree')) continue;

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

// 软检测：只记录错误，不抛出
async function softCheckError(page, context) {
  try {
    await checkForError(page, context);
    return null;
  } catch (e) {
    console.error('[上品] 软错误 [' + context + ']:', e.message);
    // 关闭可能残留的错误弹窗
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-message-box')) {
        if (getComputedStyle(d).display === 'none') continue;
        for (const b of d.querySelectorAll('button')) { b.click(); break; }
      }
    }).catch(() => {});
    await sleep(500);
    return e.message;
  }
}

// 检测成功提示
async function checkForSuccess(page) {
  return page.evaluate(() => {
    for (const m of document.querySelectorAll('.el-message--success, .jx-message--success')) {
      if (m.offsetParent !== null) return (m.textContent || '').trim().slice(0, 100);
    }
    for (const m of document.querySelectorAll('.el-message, .jx-message')) {
      if (m.offsetParent === null) continue;
      const t = (m.textContent || '').trim();
      if (t.includes('成功')) return t.slice(0, 100);
    }
    return null;
  });
}

// 在国家编辑弹窗内找指定列的"批量"按钮坐标
// columnKeyword: "仓库" 或 "库存"（排除字）
// excludeKeyword: 需要排除的文字（如找"库存"时排除"仓库"）
async function findBatchBtnInCountryDialog(page, columnKeyword, excludeKeyword) {
  return page.evaluate((args) => {
    const { col, excl } = args;
    // 定位国家编辑弹窗：唯一特征是内部有 .jx-tree
    for (const d of document.querySelectorAll('.jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (!d.querySelector('.jx-tree')) continue;
      const body = d.querySelector('.jx-dialog__body');
      if (!body) continue;
      // 在body范围内找header-cell
      for (const h of body.querySelectorAll('.pro-virtual-table__header-cell')) {
        const hText = (h.textContent || '').trim();
        if (!hText.includes(col)) continue;
        if (excl && hText.includes(excl) && !hText.startsWith(col)) continue;
        // 更严格：列标题必须以col开头（避免"仓库 同步 批量"也匹配到"库存 批量"里）
        if (excl === '仓库') {
          // 找"库存"时，排除"仓库"列
          if (hText.includes('仓库')) continue;
        }
        for (const btn of h.querySelectorAll('button')) {
          if ((btn.textContent || '').trim() !== '批量') continue;
          const r = btn.getBoundingClientRect();
          if (r.y < 0 || r.x < 0) continue;
          return {
            x: Math.round(r.x + r.width / 2),
            y: Math.round(r.y + r.height / 2),
            headerText: hText.slice(0, 30)
          };
        }
      }
      return { error: 'column-not-found', column: col };
    }
    return { error: 'country-dialog-not-found' };
  }, { col: columnKeyword, excl: excludeKeyword });
}

// 关闭国家编辑弹窗（点取消）
async function closeCountryDialogCancel(page) {
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('.jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (!d.querySelector('.jx-tree')) continue;
      const footer = d.querySelector('.jx-dialog__footer');
      if (!footer) continue;
      for (const b of footer.querySelectorAll('button')) {
        if ((b.textContent || '').trim() === '取消') { b.click(); return; }
      }
    }
  });
  await sleep(2000);
}

// 为当前店铺的多国家售卖设置库存99
// 前提：已在多国家售卖Tab，且国家开关已开启
//
// 关键原理：国家编辑弹窗是一个独特的 jx-dialog，识别特征：
//   - 内部有 .jx-tree（左侧店铺树，主编辑面板没有）
//   - 尺寸约 1200x638
//
// 完整流程（每个国家）：
//   Step 1: 设仓库 - 点仓库列"批量" → "批量设置仓库"弹窗 → 选下拉第一项 → 确定
//   Step 2: 设库存 - 点库存列"批量" → "批量修改库存"弹窗 → 填99 → 确定
//   Step 3: 点国家编辑弹窗底部"确定"保存
async function setCountryStock99(page) {
  const countryCount = await page.evaluate(() => {
    for (const t of document.querySelectorAll('.jx-table')) {
      if (!(t.textContent || '').includes('店铺名称')) continue;
      return t.querySelectorAll('.jx-table__row').length;
    }
    return 0;
  });
  console.log('[上品] setCountryStock99: 国家数量', countryCount);

  for (let i = 0; i < countryCount; i++) {
    // 点击该行的"编辑"按钮
    const editClicked = await page.evaluate((idx) => {
      for (const t of document.querySelectorAll('.jx-table')) {
        if (!(t.textContent || '').includes('店铺名称')) continue;
        const rows = t.querySelectorAll('.jx-table__row');
        if (idx >= rows.length) return 'index-out-of-range';
        const row = rows[idx];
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
    await sleep(5000);
    await page.screenshot({ path: `debug-listing-country-${i}-0-open.png` }).catch(() => {});

    // ============ Step 1: 设仓库 ============
    console.log('[上品] 国家', i, 'Step 1: 设仓库');
    const whPos = await findBatchBtnInCountryDialog(page, '仓库', null);
    console.log('[上品] 仓库批量按钮:', JSON.stringify(whPos));

    if (whPos.error) {
      console.log('[上品] 跳过此国家: 仓库批量按钮未找到');
      await closeCountryDialogCancel(page);
      continue;
    }

    await page.mouse.click(whPos.x, whPos.y);
    await sleep(2500);
    await page.screenshot({ path: `debug-listing-country-${i}-1-wh-dialog.png` }).catch(() => {});

    // "批量设置仓库" 是一个独立的 jx-dialog（size 500x199，class含has-head）
    // 内含 .jx-select 下拉框 + 取消/确定
    // 需要：点击下拉 → 选第一个option → 点确定
    const whSelectPos = await page.evaluate(() => {
      // 找"批量设置仓库"弹窗
      for (const d of document.querySelectorAll('.jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('批量设置仓库')) continue;
        const rect = d.getBoundingClientRect();
        if (rect.y < 0) continue;
        // 找.jx-select下拉框
        const select = d.querySelector('.jx-select');
        if (!select) return { error: 'no-select' };
        const sr = select.getBoundingClientRect();
        // 找"确定"按钮坐标
        let okX = null, okY = null;
        const footer = d.querySelector('.jx-dialog__footer');
        if (footer) {
          for (const b of footer.querySelectorAll('button')) {
            if ((b.textContent || '').trim() === '确定') {
              const br = b.getBoundingClientRect();
              okX = Math.round(br.x + br.width / 2);
              okY = Math.round(br.y + br.height / 2);
              break;
            }
          }
        }
        return {
          selectX: Math.round(sr.x + sr.width / 2),
          selectY: Math.round(sr.y + sr.height / 2),
          okX, okY
        };
      }
      return { error: 'wh-dialog-not-found' };
    });
    console.log('[上品] 仓库下拉位置:', JSON.stringify(whSelectPos));

    if (whSelectPos.error) {
      console.log('[上品] 跳过此国家: 仓库下拉弹窗未找到');
      await closeCountryDialogCancel(page);
      continue;
    }

    // 点击仓库下拉
    await page.mouse.click(whSelectPos.selectX, whSelectPos.selectY);
    await sleep(1500);
    await page.screenshot({ path: `debug-listing-country-${i}-2-wh-dropdown.png` }).catch(() => {});

    // 定位第一个下拉选项坐标（不在evaluate里点击，而是用mouse.click）
    const optionPos = await page.evaluate(() => {
      for (const dd of document.querySelectorAll('.jx-select-dropdown, .el-select-dropdown')) {
        if (getComputedStyle(dd).display === 'none') continue;
        const rect = dd.getBoundingClientRect();
        if (rect.y < 0) continue;
        const items = dd.querySelectorAll('.jx-select-dropdown__item, .el-select-dropdown__item, li');
        for (const it of items) {
          if (it.classList.contains('is-disabled')) continue;
          const ir = it.getBoundingClientRect();
          if (ir.y < 0 || ir.width < 10) continue;
          return {
            x: Math.round(ir.x + ir.width / 2),
            y: Math.round(ir.y + ir.height / 2),
            text: (it.textContent || '').trim().slice(0, 30)
          };
        }
      }
      return null;
    });
    console.log('[上品] 仓库选项定位:', JSON.stringify(optionPos));

    if (optionPos) {
      // 真实鼠标点击 —— Vue的change事件会正常触发
      await page.mouse.click(optionPos.x, optionPos.y);
      await sleep(1000);
    } else {
      console.log('[上品] 警告: 未找到仓库选项');
    }

    // 点击"确定"
    if (whSelectPos.okX !== null) {
      await page.mouse.click(whSelectPos.okX, whSelectPos.okY);
      await sleep(2000);
    }
    await page.screenshot({ path: `debug-listing-country-${i}-3-wh-done.png` }).catch(() => {});

    // ============ Step 2: 设库存 ============
    console.log('[上品] 国家', i, 'Step 2: 设库存');
    const stockPos = await findBatchBtnInCountryDialog(page, '库存', '仓库');
    console.log('[上品] 库存批量按钮:', JSON.stringify(stockPos));

    if (stockPos.error) {
      console.log('[上品] 跳过此国家: 库存批量按钮未找到');
      await closeCountryDialogCancel(page);
      continue;
    }

    await page.mouse.click(stockPos.x, stockPos.y);
    await sleep(2500);
    await page.screenshot({ path: `debug-listing-country-${i}-4-stock-dialog.png` }).catch(() => {});

    // "批量修改库存" 弹窗定位 —— 找弹窗内可输入框和确定按钮的精确坐标
    // 关键：不在evaluate里直接设值/点击（Vue v-model不响应），而是返回坐标让playwright
    // 用真实鼠标/键盘事件操作（Vue完整监听）
    const stockDialogPos = await page.evaluate(() => {
      // 找标题含"批量修改库存"的弹窗（el-dialog或jx-dialog），排除国家编辑弹窗
      const candidates = document.querySelectorAll('.el-dialog, .jx-dialog');
      for (const d of candidates) {
        if (getComputedStyle(d).display === 'none') continue;
        if (d.querySelector('.jx-tree')) continue; // 国家编辑弹窗
        const text = (d.textContent || '').trim();
        if (!text.includes('批量修改库存') && !text.includes('修改库存')) continue;
        const rect = d.getBoundingClientRect();
        if (rect.y < 0 || rect.x < 0 || rect.width < 100) continue;

        // 找第一个可见、可输入的文本/数字框
        let inputPos = null;
        for (const inp of d.querySelectorAll('input')) {
          if (['hidden','radio','checkbox'].includes(inp.type)) continue;
          const ir = inp.getBoundingClientRect();
          if (ir.y < 0 || ir.width < 30) continue;
          // 排除下拉搜索框等（通常是小的select input）
          if (inp.classList.contains('jx-select__input')) continue;
          inputPos = {
            x: Math.round(ir.x + ir.width / 2),
            y: Math.round(ir.y + ir.height / 2),
            w: Math.round(ir.width),
            cls: inp.className?.toString().slice(0, 60) || '',
            currentVal: inp.value
          };
          break;
        }

        // 找确定按钮
        let okPos = null;
        const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
        const btnSource = footer || d;
        for (const b of btnSource.querySelectorAll('button')) {
          if ((b.textContent || '').trim() !== '确定') continue;
          if (b.offsetParent === null) continue;
          const br = b.getBoundingClientRect();
          if (br.y < 0) continue;
          okPos = {
            x: Math.round(br.x + br.width / 2),
            y: Math.round(br.y + br.height / 2)
          };
          break;
        }

        return {
          dialogCls: d.className?.toString().slice(0, 80) || '',
          inputPos, okPos
        };
      }
      return null;
    });
    console.log('[上品] 库存弹窗定位:', JSON.stringify(stockDialogPos));

    if (stockDialogPos && stockDialogPos.inputPos && stockDialogPos.okPos) {
      // 关键：如果输入框本来就是99，Vue会检测到"值未变化"，点确定不关弹窗
      // 所以需要先输入一个不同的值（98），再改为99，确保Vue的dirty flag被标记
      const currentVal = stockDialogPos.inputPos.currentVal;
      console.log('[上品] 库存输入框当前值:', currentVal);

      // 真实鼠标点击聚焦输入框
      await page.mouse.click(stockDialogPos.inputPos.x, stockDialogPos.inputPos.y);
      await sleep(300);

      // 清空已有值
      await page.keyboard.press('Control+A').catch(() => {});
      await page.keyboard.press('Meta+A').catch(() => {});
      await page.keyboard.press('Delete').catch(() => {});
      await sleep(200);

      if (String(currentVal || '').trim() === '99') {
        // 原值已是99：先输入98触发dirty，再改为99
        console.log('[上品] 库存原值已是99，用98→99强制触发change');
        await page.keyboard.type('98', { delay: 50 });
        await sleep(300);
        await page.keyboard.press('Control+A').catch(() => {});
        await page.keyboard.press('Meta+A').catch(() => {});
        await page.keyboard.press('Delete').catch(() => {});
        await sleep(200);
        await page.keyboard.type('99', { delay: 50 });
      } else {
        // 原值不是99：直接输入
        await page.keyboard.type('99', { delay: 50 });
      }

      await sleep(300);
      // Tab触发 blur → 表单验证运行 → 确定按钮启用
      await page.keyboard.press('Tab').catch(() => {});
      await sleep(500);
      await page.screenshot({ path: `debug-listing-country-${i}-4b-stock-filled.png` }).catch(() => {});

      // 诊断：验证前——打印所有input的当前值和OK按钮disabled状态
      const preClick = await page.evaluate(() => {
        for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          if (d.querySelector('.jx-tree')) continue;
          const text = (d.textContent || '').trim();
          if (!text.includes('批量修改库存') && !text.includes('修改库存')) continue;
          const inputs = Array.from(d.querySelectorAll('input')).filter(i => i.type !== 'hidden' && i.offsetParent !== null).map(i => ({
            type: i.type, val: i.value, cls: i.className?.slice(0, 40) || ''
          }));
          const okBtn = Array.from(d.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '确定');
          return {
            inputs,
            okDisabled: okBtn ? okBtn.disabled : null,
            okAriaDisabled: okBtn ? okBtn.getAttribute('aria-disabled') : null,
            okCls: okBtn ? okBtn.className?.slice(0, 80) || '' : null
          };
        }
        return null;
      });
      console.log('[上品] 确定前状态:', JSON.stringify(preClick));

      // 真实鼠标点击确定按钮（第一次尝试）
      await page.mouse.click(stockDialogPos.okPos.x, stockDialogPos.okPos.y);
      await sleep(2000);
      console.log('[上品] 库存OK点击1 at', stockDialogPos.okPos);

      // 检查弹窗是否已关闭
      let stillOpen = await page.evaluate(() => {
        for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          if (d.querySelector('.jx-tree')) continue;
          const text = (d.textContent || '').trim();
          if (text.includes('批量修改库存') || text.includes('修改库存')) return true;
        }
        return false;
      });

      // 兜底1：按Enter键（许多表单支持Enter提交）
      if (stillOpen) {
        console.log('[上品] 弹窗未关，尝试Enter');
        await page.mouse.click(stockDialogPos.inputPos.x, stockDialogPos.inputPos.y);
        await sleep(200);
        await page.keyboard.press('Enter');
        await sleep(2000);
        stillOpen = await page.evaluate(() => {
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            const text = (d.textContent || '').trim();
            if (text.includes('批量修改库存') || text.includes('修改库存')) return true;
          }
          return false;
        });
      }

      // 兜底2：重新定位OK按钮坐标再点一次（防止坐标过期）
      if (stillOpen) {
        console.log('[上品] 弹窗仍未关，重新定位OK再点');
        const freshOkPos = await page.evaluate(() => {
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            const text = (d.textContent || '').trim();
            if (!text.includes('批量修改库存') && !text.includes('修改库存')) continue;
            const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
            const btnSource = footer || d;
            for (const b of btnSource.querySelectorAll('button')) {
              if ((b.textContent || '').trim() !== '确定') continue;
              if (b.disabled || b.offsetParent === null) continue;
              const r = b.getBoundingClientRect();
              if (r.y < 0) continue;
              return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), disabled: false };
            }
          }
          return null;
        });
        if (freshOkPos) {
          await page.mouse.click(freshOkPos.x, freshOkPos.y);
          await sleep(2500);
          console.log('[上品] 库存OK点击2 at', freshOkPos);
        }
        stillOpen = await page.evaluate(() => {
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            const text = (d.textContent || '').trim();
            if (text.includes('批量修改库存') || text.includes('修改库存')) return true;
          }
          return false;
        });
      }

      // 兜底3：ESC（万不得已，放弃这次设置）
      if (stillOpen) {
        console.log('[上品] 警告: 库存弹窗仍未关闭，按ESC放弃');
        await page.keyboard.press('Escape');
        await sleep(1000);
      }
    } else {
      console.log('[上品] 跳过库存设置: 弹窗定位失败', JSON.stringify(stockDialogPos));
    }

    await page.screenshot({ path: `debug-listing-country-${i}-5-stock-done.png` }).catch(() => {});

    // ============ Step 3: 保存国家编辑弹窗 ============
    console.log('[上品] 国家', i, 'Step 3: 保存');
    // 定位国家编辑弹窗的确定按钮坐标，用真实鼠标点击
    const saveOkPos = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (!d.querySelector('.jx-tree')) continue;
        const footer = d.querySelector('.jx-dialog__footer');
        if (!footer) continue;
        for (const b of footer.querySelectorAll('button')) {
          if ((b.textContent || '').trim() !== '确定') continue;
          const r = b.getBoundingClientRect();
          if (r.y < 0) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return null;
    });
    if (saveOkPos) {
      await page.mouse.click(saveOkPos.x, saveOkPos.y);
      console.log('[上品] 国家', i, '保存确定已点击', saveOkPos);
    } else {
      console.log('[上品] 警告: 国家编辑弹窗确定按钮未找到');
    }
    await sleep(3000);
    await page.screenshot({ path: `debug-listing-country-${i}-6-saved.png` }).catch(() => {});

    // 关闭可能的"保存成功"提示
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
          const stockCell = cells[4];
          return { stock: stockCell ? (stockCell.textContent || '').trim() : '?', status: cells[2] ? (cells[2].textContent || '').trim() : '?' };
        });
      }
      return [];
    });
    console.log('[上品] 多国家库存验证:', JSON.stringify(stockCheck));

    // 点击"保存并同步到其他店铺"
    await page.evaluate(() => {
      for (const b of document.querySelectorAll('button')) {
        if ((b.textContent || '').trim().includes('保存并同步到其他店铺') && b.offsetParent !== null) {
          b.click(); return;
        }
      }
    });
    await sleep(3500);
    await page.screenshot({ path: 'debug-listing-step9-1-sync-popup.png' }).catch(() => {});

    // 在"同步产品信息"弹窗中：两个"全选"都勾上，然后点"确定"
    // 弹窗结构：上半"选择要同步的店铺" + 下半"选择要同步的信息"，每段有独立"全选"
    const syncClickResult = await page.evaluate(() => {
      // 找包含"同步"的最上层弹窗
      let syncDialog = null;
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('同步产品信息') && !text.includes('同步到')) continue;
        if (d.querySelector('.jx-tree')) continue; // 排除国家编辑弹窗
        const rect = d.getBoundingClientRect();
        if (rect.y < 0 || rect.width < 200) continue;
        syncDialog = d;
      }
      if (!syncDialog) return { error: 'sync-dialog-not-found' };

      // 点击所有含"全选"文字的checkbox（可能有多个）
      const allCheckedBoxes = [];
      for (const cb of syncDialog.querySelectorAll('.jx-checkbox, .el-checkbox, label')) {
        const text = (cb.textContent || '').trim();
        if (!text.includes('全选') && !text.includes('全部')) continue;
        if (text.length > 20) continue; // 避免误选到整段文字
        const wasChecked = cb.classList.contains('is-checked');
        if (!wasChecked) cb.click();
        allCheckedBoxes.push({ text: text.slice(0, 20), wasChecked });
      }

      return { checkedCount: allCheckedBoxes.length, boxes: allCheckedBoxes };
    });
    console.log('[上品] 同步弹窗全选:', JSON.stringify(syncClickResult));
    await sleep(1500);
    await page.screenshot({ path: 'debug-listing-step9-2-after-select-all.png' }).catch(() => {});

    // 点确定
    const syncConfirmed = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('同步产品信息') && !text.includes('同步到')) continue;
        if (d.querySelector('.jx-tree')) continue;
        const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
        const btns = footer ? footer.querySelectorAll('button') : d.querySelectorAll('button');
        for (const b of btns) {
          if ((b.textContent || '').trim() === '确定' && b.offsetParent !== null) {
            b.click(); return 'clicked';
          }
        }
      }
      return 'no-dialog';
    });
    console.log('[上品] 同步确定:', syncConfirmed);
    await sleep(6000); // 等同步完成（可能比较慢）
    await page.screenshot({ path: 'debug-listing-step9-3-after-confirm.png' }).catch(() => {});

    // 软检测错误，不抛出
    const step9Err = await softCheckError(page, '保存并同步');
    const step9Success = await checkForSuccess(page);
    if (step9Success) console.log('[上品] 步骤9成功提示:', step9Success);
    if (step9Err) console.log('[上品] 步骤9有错误但继续:', step9Err);

    // 关闭残留弹窗/提示
    await closeAllDialogs(page);
    await sleep(1000);
    await page.screenshot({ path: 'debug-listing-step9-4-done.png' }).catch(() => {});

    // ============ 步骤10：切换其他店铺设多国家售卖 ============
    progress(9, '设置其他店铺...');
    console.log('[上品] 步骤10: 其他店铺');

    // 切到店铺模式（展开左侧店铺列表）
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('button, a, span, div')) {
        if ((el.textContent || '').trim() === '店铺模式' && el.offsetParent !== null) { el.click(); return; }
      }
    });
    await sleep(2000);
    await page.screenshot({ path: 'debug-listing-step10-0-shops.png' }).catch(() => {});

    // 获取店铺列表
    const shopList = await page.evaluate(() => {
      const items = document.querySelectorAll('.shop-item:not(.shop-item-dot), .claim-shop-item');
      return Array.from(items).map((el, idx) => ({
        idx,
        text: (el.textContent || '').trim().slice(0, 30),
        active: el.classList.contains('is-active')
      }));
    });
    console.log('[上品] 店铺列表:', JSON.stringify(shopList));

    const otherShops = shopList.filter(s => !s.active);
    for (let si = 0; si < otherShops.length; si++) {
      const shop = otherShops[si];
      console.log('[上品] 切换到店铺', si + 1, '/', otherShops.length, ':', shop.text);

      // 点击店铺
      await page.evaluate((idx) => {
        const items = document.querySelectorAll('.shop-item:not(.shop-item-dot), .claim-shop-item');
        if (idx < items.length) items[idx].click();
      }, shop.idx);
      await sleep(3000);
      await page.screenshot({ path: `debug-listing-step10-${si + 1}-shop-switched.png` }).catch(() => {});

      // 切到多国家售卖Tab
      await clickTab(page, '多国家售卖');
      await sleep(1500);

      // 开启所有未开启的开关
      await page.evaluate(() => {
        for (const t of document.querySelectorAll('.jx-table')) {
          if (!(t.textContent || '').includes('店铺名称')) continue;
          for (const sw of t.querySelectorAll('.jx-switch:not(.is-checked)')) sw.click();
        }
      });
      await sleep(3500);

      // 设置每个国家的仓库和库存
      try {
        await setCountryStock99(page);
      } catch (e) {
        console.log('[上品] 店铺', shop.text, 'setCountryStock99 失败:', e.message);
      }
      await sleep(1500);

      // 点击"保存修改"（不是"保存并同步到其他店铺"）
      const saveClicked = await page.evaluate(() => {
        const footer = document.querySelector('.collect-box-editor-footer');
        if (!footer) return 'no-footer';
        for (const b of footer.querySelectorAll('button')) {
          const t = (b.textContent || '').trim();
          if (t === '保存修改') { b.click(); return 'clicked'; }
        }
        return 'no-save-btn';
      });
      console.log('[上品] 店铺', shop.text, '保存修改:', saveClicked);
      await sleep(5000);
      await page.screenshot({ path: `debug-listing-step10-${si + 1}-saved.png` }).catch(() => {});

      // 软检测结果
      const err = await softCheckError(page, `店铺${shop.text}保存`);
      const success = await checkForSuccess(page);
      if (success) console.log('[上品] 店铺', shop.text, '保存成功:', success);
      if (err) console.log('[上品] 店铺', shop.text, '保存有错误但继续:', err);

      // 关闭残留提示
      await closeAllDialogs(page);
      await sleep(1500);
    }

    // 切回合并编辑
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('button, a, span, div')) {
        if ((el.textContent || '').trim() === '合并编辑' && el.offsetParent !== null) { el.click(); return; }
      }
    });
    await sleep(1500);
    await page.screenshot({ path: 'debug-listing-step10-done.png' }).catch(() => {});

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
    await sleep(2500);
    await page.screenshot({ path: 'debug-listing-step11-closed.png' }).catch(() => {});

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
    await sleep(800);

    // 点批量发布
    await page.evaluate(() => {
      const bar = document.querySelector('.sticky-operate-box, .collect-box-batch-operate-group-v2');
      if (!bar) return;
      for (const b of bar.querySelectorAll('button')) {
        if ((b.textContent || '').trim() === '批量发布') { b.click(); return; }
      }
    });
    await sleep(3500);

    await page.screenshot({ path: 'debug-listing-step12-1-publish-popup.png' }).catch(() => {});

    // 点"提交发布"
    const submitClicked = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, [role="dialog"]')) {
        if (getComputedStyle(d).display === 'none') continue;
        for (const b of d.querySelectorAll('button')) {
          if ((b.textContent || '').trim() === '提交发布') { b.click(); return 'clicked'; }
        }
      }
      return 'no-btn';
    });
    console.log('[上品] 提交发布:', submitClicked);
    await sleep(6000);

    await page.screenshot({ path: 'debug-listing-step12-2-result.png' }).catch(() => {});

    // 检测发布结果
    const publishErr = await softCheckError(page, '批量发布');
    const publishSuccess = await checkForSuccess(page);
    if (publishSuccess) console.log('[上品] 发布成功:', publishSuccess);
    if (publishErr) console.log('[上品] 发布有错误:', publishErr);

    // 关闭结果弹窗
    await closeAllDialogs(page);
    await sleep(1000);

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
