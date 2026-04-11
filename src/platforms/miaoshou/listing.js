const miaoshouBrowser = require('./browserManager');
const progressManager = require('../../shared/progressManager');
const axios = require('axios');
const config = require(require('path').join(__dirname, '../../../config/default.json'));
const verifyHelpers = require('./verifyHelpers');
const {
  verifyInputValue, assertDialogOpen, assertDialogClosed,
  findErrorToast, findSuccessToast, visualCheck, clickAndVerify
} = verifyHelpers;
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

    // "批量修改库存" 弹窗定位 —— 找radio、input和确定按钮的精确坐标
    // 重要：弹窗有3个radio（统一设置为/增加/减少），每个对应一个text input
    // 必须先点对应radio激活，相邻input才从disabled变为可输入
    const stockDialogPos = await page.evaluate(() => {
      const candidates = document.querySelectorAll('.el-dialog, .jx-dialog');
      for (const d of candidates) {
        if (getComputedStyle(d).display === 'none') continue;
        if (d.querySelector('.jx-tree')) continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('批量修改库存') && !text.includes('修改库存')) continue;
        const rect = d.getBoundingClientRect();
        if (rect.y < 0 || rect.x < 0 || rect.width < 100) continue;

        // 找"newValue" radio的可见 label/span 位置（而不是隐藏的<input type=radio>）
        let radioPos = null;
        for (const lab of d.querySelectorAll('label.jx-radio, label.el-radio, .jx-radio, .el-radio')) {
          // 匹配"统一"或"设置为"或包含radio input value=newValue
          const labText = (lab.textContent || '').trim();
          const radioInput = lab.querySelector('input[type="radio"]');
          const isNewValue = radioInput?.value === 'newValue' ||
                             labText.includes('统一') || labText.includes('设置为');
          if (!isNewValue) continue;
          const r = lab.getBoundingClientRect();
          if (r.y < 0 || r.width < 20) continue;
          radioPos = {
            // 点label的左上区域，避免点到内部的input反而被遮住
            x: Math.round(r.x + 15),
            y: Math.round(r.y + r.height / 2),
            checked: lab.classList.contains('is-checked')
          };
          break;
        }

        // 找所有可见的 type=text input，带上位置、父radio label
        const allInputs = [];
        for (const inp of d.querySelectorAll('input')) {
          if (['hidden','radio','checkbox'].includes(inp.type)) continue;
          if (inp.classList.contains('jx-select__input')) continue;
          const ir = inp.getBoundingClientRect();
          if (ir.y < 0 || ir.width < 20) continue;
          // 检查是否在"newValue" radio的label里
          const parentLabel = inp.closest('label.jx-radio, label.el-radio, .jx-radio, .el-radio');
          const parentText = parentLabel ? (parentLabel.textContent || '').trim() : '';
          const inNewValueRadio = parentLabel?.querySelector('input[type="radio"]')?.value === 'newValue' ||
                                  parentText.includes('统一') || parentText.includes('设置为');
          allInputs.push({
            x: Math.round(ir.x + ir.width / 2),
            y: Math.round(ir.y + ir.height / 2),
            w: Math.round(ir.width),
            val: inp.value,
            disabled: inp.disabled,
            cls: inp.className?.toString().slice(0, 60) || '',
            inNewValueRadio
          });
        }
        // 优先选择在 newValue radio 内的
        const inputPos = allInputs.find(i => i.inNewValueRadio) || allInputs[0] || null;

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
          radioPos, inputPos, okPos, allInputs
        };
      }
      return null;
    });
    console.log('[上品] 库存弹窗定位:', JSON.stringify(stockDialogPos));

    if (stockDialogPos && stockDialogPos.inputPos && stockDialogPos.okPos) {
      // ---- 关键步骤：先点 "统一将库存设置为" radio，激活对应input ----
      if (stockDialogPos.radioPos && !stockDialogPos.radioPos.checked) {
        console.log('[上品] 先点击"统一将库存设置为"radio:', JSON.stringify(stockDialogPos.radioPos));
        await page.mouse.click(stockDialogPos.radioPos.x, stockDialogPos.radioPos.y);
        await sleep(500);
      }

      // 重新读取input的disabled状态，确认radio选中后input启用了
      const inputEnabled = await page.evaluate(() => {
        for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          if (d.querySelector('.jx-tree')) continue;
          const text = (d.textContent || '').trim();
          if (!text.includes('修改库存')) continue;
          // 找第一个在statement"newValue"下的 text input
          for (const lab of d.querySelectorAll('label.jx-radio, .jx-radio')) {
            const parentText = (lab.textContent || '').trim();
            const radioInput = lab.querySelector('input[type="radio"]');
            if (!(radioInput?.value === 'newValue' || parentText.includes('统一') || parentText.includes('设置为'))) continue;
            const txtInp = lab.querySelector('input[type="text"], input:not([type])');
            if (txtInp) return { disabled: txtInp.disabled, val: txtInp.value };
          }
          // 兜底
          for (const inp of d.querySelectorAll('input[type="text"], input:not([type])')) {
            if (inp.classList.contains('jx-select__input')) continue;
            return { disabled: inp.disabled, val: inp.value };
          }
        }
        return null;
      });
      console.log('[上品] radio点击后 input 状态:', JSON.stringify(inputEnabled));

      const currentVal = stockDialogPos.inputPos.val || '';
      console.log('[上品] 库存输入框当前值:', currentVal);

      // 真实鼠标点击聚焦输入框
      await page.mouse.click(stockDialogPos.inputPos.x, stockDialogPos.inputPos.y);
      await sleep(400);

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

      // ---- 验证99是否真的填进去了 ----
      const afterTypeVal = await page.evaluate(() => {
        for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          if (d.querySelector('.jx-tree')) continue;
          if (!(d.textContent || '').includes('修改库存')) continue;
          // 找 newValue radio 下的 text input
          for (const lab of d.querySelectorAll('label.jx-radio, .jx-radio')) {
            const pText = (lab.textContent || '').trim();
            const r = lab.querySelector('input[type="radio"]');
            if (!(r?.value === 'newValue' || pText.includes('统一') || pText.includes('设置为'))) continue;
            const txtInp = lab.querySelector('input[type="text"], input:not([type])');
            if (txtInp) return { val: txtInp.value, disabled: txtInp.disabled };
          }
        }
        return null;
      });
      console.log('[上品] 输入99后读回:', JSON.stringify(afterTypeVal));

      // 如果还是空值，说明keyboard.type没落到正确的input
      // 兜底方案：用 setter + dispatchEvent 强填
      if (!afterTypeVal || afterTypeVal.val !== '99') {
        console.log('[上品] keyboard.type未成功，改用setter强填');
        await page.evaluate(() => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            if (!(d.textContent || '').includes('修改库存')) continue;
            for (const lab of d.querySelectorAll('label.jx-radio, .jx-radio')) {
              const pText = (lab.textContent || '').trim();
              const r = lab.querySelector('input[type="radio"]');
              if (!(r?.value === 'newValue' || pText.includes('统一') || pText.includes('设置为'))) continue;
              const txtInp = lab.querySelector('input[type="text"], input:not([type])');
              if (txtInp && !txtInp.disabled) {
                setter.call(txtInp, '99');
                txtInp.dispatchEvent(new Event('input', { bubbles: true }));
                txtInp.dispatchEvent(new Event('change', { bubbles: true }));
                txtInp.dispatchEvent(new Event('blur', { bubbles: true }));
                return;
              }
            }
          }
        });
        await sleep(500);
      }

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
  // 进度更新（只设置状态，不加延迟 — 前端用更短的轮询间隔捕捉）
  const progress = (step, msg) => progressManager.setProgress('listing', step, 'running', msg);

  try {
    // ============ 步骤1：选择店铺 ============
    progress(1, '选择店铺...');
    console.log('[上品] 步骤1: 选择店铺');

    // 等待虚拟滚动表格加载
    await page.waitForSelector('.vue-recycle-scroller__item-view', { timeout: 15000 });
    await sleep(2500);

    // ---- 1.1 选中商品checkbox ----
    const cbClicked = await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      if (idx >= views.length) return { error: 'index-out-of-range', total: views.length };
      const view = views[idx];
      const cb = view.querySelector('.jx-checkbox');
      if (!cb) return { error: 'no-checkbox' };
      if (!cb.classList.contains('is-checked')) { cb.click(); return { ok: true }; }
      return { ok: true, note: 'already-checked' };
    }, productIndex);
    if (cbClicked?.error) throw new Error('步骤1-商品选中失败: ' + cbClicked.error + (cbClicked.total != null ? ', 共' + cbClicked.total + '行' : ''));
    console.log('[上品] 1.1 商品checkbox:', JSON.stringify(cbClicked));
    await sleep(700);

    // 验证商品已选中
    const cbVerified = await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      const cb = views[idx]?.querySelector('.jx-checkbox');
      return cb?.classList.contains('is-checked') || false;
    }, productIndex);
    if (!cbVerified) throw new Error('步骤1-商品checkbox点击后仍未选中');
    console.log('[上品] 1.1 验证: 商品已选中 ✓');

    // ---- 1.2 点击顶部工具栏"选择店铺" ----
    await page.screenshot({ path: 'debug-listing-step1-1-before.png' }).catch(() => {});

    const shopBtnInfo = await page.evaluate(() => {
      const bar = document.querySelector('.sticky-operate-box, .collect-box-batch-operate-group-v2');
      if (!bar) return { error: 'no-toolbar' };
      for (const b of bar.querySelectorAll('button')) {
        const t = (b.textContent || '').trim();
        if (t !== '选择店铺') continue;
        const r = b.getBoundingClientRect();
        if (r.y < 0 || r.width < 10) continue;
        return {
          x: Math.round(r.x + r.width / 2),
          y: Math.round(r.y + r.height / 2),
          disabled: b.disabled || b.getAttribute('aria-disabled') === 'true'
        };
      }
      return { error: 'no-shop-btn' };
    });
    if (shopBtnInfo.error) throw new Error('步骤1-顶部"选择店铺"按钮未找到: ' + shopBtnInfo.error);
    if (shopBtnInfo.disabled) throw new Error('步骤1-"选择店铺"按钮被禁用，商品可能未正确选中');
    console.log('[上品] 1.2 选择店铺按钮定位:', JSON.stringify(shopBtnInfo));

    // 用真实鼠标点击
    await page.mouse.click(shopBtnInfo.x, shopBtnInfo.y);
    await sleep(2500);

    // 验证弹窗打开
    await assertDialogOpen(page, '店铺', '步骤1-选择店铺弹窗');

    // ---- 1.3 弹窗中选中所有店铺 ----
    // 妙手的"选择店铺"弹窗不使用传统checkbox，而是可点击的店铺卡片
    // 需要找到所有店铺卡片并逐个点击
    await page.screenshot({ path: 'debug-listing-step1-2-dialog.png' }).catch(() => {});

    // 先探测弹窗中可点击的店铺元素
    const shopItems = await page.evaluate(() => {
      // 找选择店铺弹窗
      let shopDialog = null;
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, .jx-overlay-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('选择店铺') && !text.includes('店铺名称')) continue;
        if (d.querySelector('.jx-tree')) continue;
        if (d.querySelector('.collect-box-editor')) continue; // 排除主编辑面板
        const rect = d.getBoundingClientRect();
        // 店铺选择弹窗通常居中且不超过全屏
        if (rect.width > 1300 || rect.height > 800) continue;
        shopDialog = d;
        break;
      }
      if (!shopDialog) return { error: 'no-shop-dialog' };

      // 尝试多种选择器找店铺卡片
      const selectors = [
        '.shop-item-card',
        '.shop-card',
        '[class*="shop-item"]:not(.shop-item-dot)',
        '[class*="shop-card"]',
        '[class*="store-item"]',
        '[class*="store-card"]'
      ];
      for (const sel of selectors) {
        const els = shopDialog.querySelectorAll(sel);
        if (els.length >= 2) {
          const items = Array.from(els).map((el, i) => {
            const r = el.getBoundingClientRect();
            return {
              i,
              text: (el.textContent || '').trim().slice(0, 30),
              cls: el.className?.toString().slice(0, 80) || '',
              x: Math.round(r.x + r.width / 2),
              y: Math.round(r.y + r.height / 2),
              visible: r.y > 0 && r.width > 10,
              selected: el.classList.contains('is-selected') || el.classList.contains('active') || el.classList.contains('is-checked')
            };
          }).filter(it => it.visible);
          if (items.length >= 2) return { selector: sel, items };
        }
      }

      // 兜底：找body里所有可见的、看起来像店铺卡片的元素
      // 店铺名关键词：Eaaasy Beauty, Glitz Pooop, DazzleNookkk, SweetDew Jewelry
      const candidates = [];
      for (const el of shopDialog.querySelectorAll('div, span, li, button, a')) {
        const text = (el.textContent || '').trim();
        if (text.length < 3 || text.length > 40) continue;
        // 店铺名通常是英文字符+空格
        if (!/[A-Za-z]{4,}/.test(text)) continue;
        // 排除按钮
        const tag = el.tagName.toLowerCase();
        const cls = el.className?.toString() || '';
        if (cls.includes('button') || cls.includes('title') || cls.includes('tab')) continue;
        // 元素必须有自己的边界（非纯文本节点包装器）
        const r = el.getBoundingClientRect();
        if (r.width < 60 || r.height < 20 || r.y < 0) continue;
        // 只要自身就有shop名文字的元素（不是包含子元素）
        const ownText = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
        if (ownText.length === 0) continue;
        candidates.push({
          tag, cls: cls.slice(0, 80), text: text.slice(0, 30),
          x: Math.round(r.x + r.width / 2),
          y: Math.round(r.y + r.height / 2),
          visible: true
        });
      }
      // 去重同坐标
      const seen = new Set();
      const unique = candidates.filter(c => {
        const k = c.x + ',' + c.y;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (unique.length > 0) return { selector: 'fallback', items: unique };

      return { error: 'no-shop-items', dialogText: (shopDialog.textContent || '').trim().slice(0, 300) };
    });

    console.log('[上品] 1.3 店铺项探测:', JSON.stringify(shopItems).slice(0, 500));
    if (shopItems.error) {
      await page.screenshot({ path: 'debug-listing-step1-3-noshops.png' }).catch(() => {});
      throw new Error('步骤1.3-店铺项未找到: ' + shopItems.error);
    }

    // 逐个点击店铺卡片
    const totalShops = shopItems.items.length;
    console.log('[上品] 1.3 找到', totalShops, '个店铺项，开始逐个点击');
    for (let k = 0; k < totalShops; k++) {
      const item = shopItems.items[k];
      if (item.selected) {
        console.log(`[上品] 1.3 [${k + 1}/${totalShops}] 已选中: ${item.text}`);
        continue;
      }
      await page.mouse.click(item.x, item.y);
      await sleep(200);
      console.log(`[上品] 1.3 [${k + 1}/${totalShops}] 点击: ${item.text}`);
    }
    await sleep(1000);
    await page.screenshot({ path: 'debug-listing-step1-3-after-select.png' }).catch(() => {});

    // 验证：再读一次页面，确认"已选"状态变化
    const afterSelect = await page.evaluate((sel) => {
      let shopDialog = null;
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, .jx-overlay-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('选择店铺') && !text.includes('店铺名称')) continue;
        if (d.querySelector('.jx-tree')) continue;
        if (d.querySelector('.collect-box-editor')) continue;
        const rect = d.getBoundingClientRect();
        if (rect.width > 1300 || rect.height > 800) continue;
        shopDialog = d;
        break;
      }
      if (!shopDialog) return { error: 'dialog-gone' };
      // 统计 selected/active/checked
      const selectedCount = shopDialog.querySelectorAll(
        '.is-selected, [class*="selected"]:not([class*="unselected"]), .active, .is-checked, .is-active'
      ).length;
      // 也看看tab上的计数
      const tabText = (shopDialog.textContent || '').match(/已选[^\d]*(\d+)|\((\d+)\s*\/\s*\d+\)/);
      return {
        selectedCount,
        tabCounter: tabText ? tabText[0] : null,
        fullText: (shopDialog.textContent || '').trim().slice(0, 200)
      };
    });
    console.log('[上品] 1.3 验证:', JSON.stringify(afterSelect));

    // 如果"已选"计数仍是0，说明点击没生效
    if (afterSelect.tabCounter && /^\(?已选[^\d]*0|\(0\s*\/\s*\d+\)/.test(afterSelect.tabCounter)) {
      throw new Error('步骤1.3-点击店铺后已选数仍为0: ' + afterSelect.tabCounter);
    }

    // ---- 1.4 点弹窗"确定" ----
    const confirmBtnInfo = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (!(d.textContent || '').includes('店铺')) continue;
        if (d.querySelector('.jx-tree')) continue;
        const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
        const source = footer || d;
        for (const b of source.querySelectorAll('button')) {
          const t = (b.textContent || '').trim();
          if (t !== '确定') continue;
          const r = b.getBoundingClientRect();
          if (r.y < 0 || b.disabled) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return { error: 'no-confirm-btn' };
    });
    if (confirmBtnInfo.error) throw new Error('步骤1-弹窗"确定"按钮未找到: ' + confirmBtnInfo.error);
    console.log('[上品] 1.4 确定按钮:', JSON.stringify(confirmBtnInfo));
    await page.mouse.click(confirmBtnInfo.x, confirmBtnInfo.y);
    await sleep(3000);

    // ---- 1.5 错误检测 ----
    const step1Err = await findErrorToast(page);
    if (step1Err) {
      await page.screenshot({ path: 'debug-listing-step1-error.png' }).catch(() => {});
      throw new Error('步骤1-出现错误提示: ' + step1Err);
    }
    const step1Success = await findSuccessToast(page);
    if (step1Success) console.log('[上品] 1.5 成功提示:', step1Success);

    // 关闭残留提示弹窗（不会影响主页面）
    await closeAllDialogs(page);
    await sleep(800);

    // ---- 1.6 关键等待：产品真正就绪（非加载中状态） ----
    // 妙手后台需要几秒匹配类目，在此期间商品行会显示"加载中"等占位文字
    // 判断条件（全部满足才算就绪）：
    //   A. 行文字不含加载关键词（加载中/处理中/匹配中/分类中/请稍候/Loading/...）
    //   B. 行文字连续 2 次轮询保持一致（稳定 = 不再更新）
    //   C. "编辑"按钮可见且未禁用
    console.log('[上品] 1.6 等待产品就绪（预发布类目加载完成）...');

    const LOADING_KEYWORDS = ['加载中', '处理中', '匹配中', '分类中', '请稍候', '载入中', '获取中', 'Loading', 'loading', '...'];
    let prevText = '';
    let stableCount = 0;
    let isReady = false;
    const maxWait = 60000; // 最多等60秒
    const startWait = Date.now();
    let lastState = null;

    while (Date.now() - startWait < maxWait) {
      const state = await page.evaluate((idx) => {
        const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
        if (idx >= views.length) return { error: 'out-of-range' };
        const row = views[idx];
        const text = (row.textContent || '').trim();
        // 检查编辑按钮可用性
        let editBtnReady = false;
        for (const b of row.querySelectorAll('button, a')) {
          if ((b.textContent || '').trim() !== '编辑') continue;
          const disabled = b.disabled || b.getAttribute('aria-disabled') === 'true' || (b.className || '').toString().includes('is-disabled');
          if (!disabled && b.offsetParent !== null) { editBtnReady = true; break; }
        }
        // 检查是否有spinner/loading图标
        const hasLoadingIcon = !!row.querySelector('.el-loading-mask, .jx-loading, [class*="loading"]:not([class*="loaded"]), .is-loading');
        return { text: text.slice(0, 200), editBtnReady, hasLoadingIcon };
      }, productIndex);

      if (state?.error) throw new Error('步骤1.6-商品行消失: ' + state.error);
      lastState = state;

      // 条件A: 不含加载关键词
      const hasLoadingText = LOADING_KEYWORDS.some(kw => state.text.includes(kw));
      // 条件B: 文字稳定
      const isStable = state.text === prevText;
      // 条件C: 编辑按钮可用
      const btnOk = state.editBtnReady;
      // 条件D: 无 loading 图标
      const noLoadingIcon = !state.hasLoadingIcon;

      if (!hasLoadingText && isStable && btnOk && noLoadingIcon) {
        stableCount++;
        if (stableCount >= 2) {
          isReady = true;
          console.log('[上品] 1.6 产品已就绪:', state.text.slice(0, 100));
          break;
        }
      } else {
        stableCount = 0;
      }

      prevText = state.text;
      const elapsed = Math.floor((Date.now() - startWait) / 1000);
      console.log(`[上品] 1.6 [${elapsed}s] 等待... loadingText=${hasLoadingText} stable=${isStable} btnOk=${btnOk} noIcon=${noLoadingIcon} text="${state.text.slice(0, 60)}"`);
      await sleep(2000);
    }

    if (!isReady) {
      await page.screenshot({ path: 'debug-listing-step1-6-timeout.png' }).catch(() => {});
      console.log('[上品] 1.6 警告: 60秒后产品仍未就绪，最后状态:', JSON.stringify(lastState));
      // 不 throw —— 继续尝试步骤2，让后续验证来决定是否真失败
    }

    await sleep(1500);

    await page.screenshot({ path: 'debug-listing-step1-final.png' }).catch(() => {});

    // 视觉检查步骤1结果（Qwen-VL看截图）- 只在明显失败时报警
    const vs1 = await visualCheck(page, 'debug-listing-step1-final.png',
      '页面上是否有红色错误弹窗提示？只关心错误弹窗，不要关心下拉框。严格JSON返回 {"ok":true/false,"issues":[]}');
    if (vs1.ok === false && vs1.issues?.length > 0) {
      console.log('[上品] 1.6 视觉检查发现问题:', JSON.stringify(vs1.issues).slice(0, 200));
    }

    console.log('[上品] 步骤1 ✓ 完成');

    // ============ 步骤2：点击编辑 ============
    progress(2, '打开编辑面板...');
    console.log('[上品] 步骤2: 打开编辑');

    // ---- 前置检查：商品必须已选中 ----
    const stillChecked = await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      const cb = views[idx]?.querySelector('.jx-checkbox');
      return cb?.classList.contains('is-checked') || false;
    }, productIndex);
    if (!stillChecked) {
      // 步骤1之后商品可能被取消选中，重新点一下
      console.log('[上品] 2.0 重新选中商品');
      await page.evaluate((idx) => {
        const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
        const cb = views[idx]?.querySelector('.jx-checkbox');
        if (cb && !cb.classList.contains('is-checked')) cb.click();
      }, productIndex);
      await sleep(500);
    }

    // ---- 2.1 点击"编辑"按钮 ----
    const editClicked = await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      if (idx >= views.length) return { error: 'view-out-of-range' };
      for (const b of views[idx].querySelectorAll('button, a')) {
        if ((b.textContent || '').trim() === '编辑' && b.offsetParent !== null) {
          b.click();
          return { ok: true };
        }
      }
      return { error: 'no-edit-btn' };
    }, productIndex);
    if (editClicked.error) throw new Error('步骤2-编辑按钮未找到: ' + editClicked.error);
    console.log('[上品] 2.1 已点击编辑');
    await sleep(8000); // 编辑面板加载较慢

    // ---- 2.2 关闭"选择编辑站点"弹窗 ----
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

    // ---- 2.3 验证编辑面板已打开 + 等待内容渲染 ----
    const editorOpen = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return false;
      const rect = editor.getBoundingClientRect();
      return rect.width > 500 && rect.height > 300;
    });
    if (!editorOpen) {
      await page.screenshot({ path: 'debug-listing-step2-error.png' }).catch(() => {});
      throw new Error('步骤2-编辑面板未打开');
    }
    console.log('[上品] 2.3 验证: 编辑面板已打开 ✓');

    // ---- 2.4 等待编辑面板内容完全渲染（有产品标题+Tab导航） ----
    console.log('[上品] 2.4 等待编辑面板内容渲染...');
    let editorContentReady = false;
    const edStart = Date.now();
    while (Date.now() - edStart < 30000) {
      const st = await page.evaluate(() => {
        const editor = document.querySelector('.collect-box-editor');
        if (!editor) return null;
        const hasTabs = editor.querySelectorAll('.scroll-menu-nav__item').length >= 3;
        const hasTitleInput = !!editor.querySelector('.jx-form-item input[value]');
        // 检查是否有loading遮罩
        const hasLoading = !!editor.querySelector('.el-loading-mask, .jx-loading, .is-loading');
        return { hasTabs, hasTitleInput, hasLoading };
      });
      if (st && st.hasTabs && !st.hasLoading) {
        editorContentReady = true;
        console.log('[上品] 2.4 编辑面板已渲染:', JSON.stringify(st));
        break;
      }
      await sleep(1500);
    }
    if (!editorContentReady) {
      console.log('[上品] 2.4 警告: 编辑面板内容未完全就绪');
    }
    await sleep(1000);

    await page.screenshot({ path: 'debug-listing-step2-final.png' }).catch(() => {});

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
    await sleep(1500);

    // 滚到SKU表格
    await page.evaluate(() => {
      const t = document.querySelector('.collect-box-editor .pro-virtual-table');
      if (t) t.scrollIntoView({ block: 'center' });
    });
    await sleep(1500);

    // ==================== 5a: 本地展示价 ====================
    // 流程：点"本地展示价"列的"批量" → 弹窗 → 修改方式=使用公式 → 倍数=1.8 → 保留2位小数 → 确定
    console.log('[上品] 5a: 本地展示价批量设置');

    // 定位"本地展示价"列的批量按钮坐标（严格限定在编辑面板内，屏幕内）
    const priceBatchPos = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return null;
      for (const c of editor.querySelectorAll('.pro-virtual-table__header-cell')) {
        const t = (c.textContent || '').trim();
        if (!t.includes('本地展示价')) continue;
        for (const btn of c.querySelectorAll('button')) {
          if ((btn.textContent || '').trim() !== '批量') continue;
          const r = btn.getBoundingClientRect();
          if (r.y < 0 || r.x < 0) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return null;
    });
    if (!priceBatchPos) {
      console.log('[上品] 5a 警告: 本地展示价批量按钮未找到, 跳过');
    } else {
      await page.mouse.click(priceBatchPos.x, priceBatchPos.y);
      await sleep(2500);
      await page.screenshot({ path: 'debug-listing-step5a-1-price-popup.png' }).catch(() => {});

      // 探测"批量修改本地展示价"弹窗内的表单字段
      const priceForm = await page.evaluate(() => {
        for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          if (d.querySelector('.jx-tree')) continue;
          const text = (d.textContent || '').trim();
          if (!text.includes('本地展示价') && !text.includes('批量修改')) continue;
          const rect = d.getBoundingClientRect();
          if (rect.y < 0 || rect.width < 200) continue;

          // 找每个form-item，记录label和相邻的select/input坐标
          const fields = [];
          for (const fi of d.querySelectorAll('.jx-form-item, .el-form-item, [class*="form-item"]')) {
            const label = fi.querySelector('label, .jx-form-item__label, .el-form-item__label');
            const lbText = label ? (label.textContent || '').trim().slice(0, 20) : '';
            const select = fi.querySelector('.jx-select, .el-select');
            const input = fi.querySelector('input[type="text"]:not(.jx-select__input), input[type="number"], input:not([type])');
            const f = { label: lbText };
            if (select) {
              const sr = select.getBoundingClientRect();
              f.select = {
                x: Math.round(sr.x + sr.width / 2),
                y: Math.round(sr.y + sr.height / 2),
                current: (select.querySelector('.jx-select__selected-label, .el-input__inner, input')?.value ||
                          select.querySelector('.jx-select__selected-label, .el-input__inner')?.textContent || '').trim()
              };
            }
            if (input) {
              const ir = input.getBoundingClientRect();
              f.input = {
                x: Math.round(ir.x + ir.width / 2),
                y: Math.round(ir.y + ir.height / 2),
                val: input.value,
                ph: input.placeholder || ''
              };
            }
            if (f.select || f.input) fields.push(f);
          }

          // 找确定按钮
          let okPos = null;
          const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
          for (const b of (footer || d).querySelectorAll('button')) {
            if ((b.textContent || '').trim() !== '确定' || b.offsetParent === null) continue;
            const br = b.getBoundingClientRect();
            if (br.y < 0) continue;
            okPos = { x: Math.round(br.x + br.width / 2), y: Math.round(br.y + br.height / 2) };
            break;
          }

          return { fields, okPos };
        }
        return null;
      });
      console.log('[上品] 5a 价格弹窗字段:', JSON.stringify(priceForm));

      if (priceForm && priceForm.okPos) {
        // ---- 5a.1 修改方式 = 使用公式 ----
        const modeField = priceForm.fields.find(f => f.label.includes('修改方式'));
        if (modeField && modeField.select) {
          await page.mouse.click(modeField.select.x, modeField.select.y);
          await sleep(1200);
          // 点"使用公式"选项
          const formulaClicked = await page.evaluate(() => {
            for (const dd of document.querySelectorAll('.jx-select-dropdown, .el-select-dropdown')) {
              if (getComputedStyle(dd).display === 'none') continue;
              for (const it of dd.querySelectorAll('.jx-select-dropdown__item, .el-select-dropdown__item, li')) {
                const t = (it.textContent || '').trim();
                if (t === '使用公式' || t.includes('使用公式')) {
                  const r = it.getBoundingClientRect();
                  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: t };
                }
              }
            }
            return null;
          });
          if (formulaClicked) {
            await page.mouse.click(formulaClicked.x, formulaClicked.y);
            await sleep(1000);
            console.log('[上品] 5a.1 修改方式 → 使用公式 ✓');
          } else {
            console.log('[上品] 5a.1 警告: 使用公式选项未找到（可能默认已选）');
            await page.keyboard.press('Escape').catch(() => {});
          }
        }

        await sleep(500);

        // ---- 5a.2 倍数 = 1.8 ----
        // 重新读 form 字段，因为切了下拉后字段可能多/变
        const priceFormAfter = await page.evaluate(() => {
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            if (!(d.textContent || '').includes('本地展示价') && !(d.textContent || '').includes('批量修改')) continue;
            const rect = d.getBoundingClientRect();
            if (rect.y < 0) continue;

            const fields = [];
            for (const fi of d.querySelectorAll('.jx-form-item, .el-form-item')) {
              const label = fi.querySelector('label, .jx-form-item__label');
              const lbText = label ? (label.textContent || '').trim().slice(0, 20) : '';
              const inp = fi.querySelector('input[type="text"]:not(.jx-select__input), input[type="number"], input:not([type])');
              if (inp) {
                const ir = inp.getBoundingClientRect();
                if (ir.width < 20) continue;
                fields.push({
                  label: lbText,
                  x: Math.round(ir.x + ir.width / 2),
                  y: Math.round(ir.y + ir.height / 2),
                  ph: inp.placeholder || '',
                  val: inp.value
                });
              }
            }
            return fields;
          }
          return [];
        });
        // 找"倍数"输入框 — label含"倍数"或placeholder含"倍数"
        const multiField = priceFormAfter.find(f => f.label.includes('倍数')) ||
                           priceFormAfter.find(f => f.ph.includes('倍数')) ||
                           priceFormAfter.find(f => f.label.includes('系数'));
        if (multiField) {
          await page.mouse.click(multiField.x, multiField.y);
          await sleep(300);
          await page.keyboard.press('Control+A').catch(() => {});
          await page.keyboard.press('Meta+A').catch(() => {});
          await page.keyboard.press('Delete').catch(() => {});
          await sleep(200);
          await page.keyboard.type('1.8', { delay: 50 });
          await sleep(300);
          await page.keyboard.press('Tab').catch(() => {});
          await sleep(500);
          console.log('[上品] 5a.2 倍数 → 1.8 ✓');
        } else {
          console.log('[上品] 5a.2 警告: 倍数输入框未找到, fields:', JSON.stringify(priceFormAfter));
        }

        // ---- 5a.3 保留小数 = 2位 ----
        const decimalDropdown = await page.evaluate(() => {
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            if (!(d.textContent || '').includes('本地展示价') && !(d.textContent || '').includes('批量修改')) continue;
            for (const fi of d.querySelectorAll('.jx-form-item, .el-form-item')) {
              const label = fi.querySelector('label, .jx-form-item__label');
              const lbText = label ? (label.textContent || '').trim() : '';
              if (!lbText.includes('保留') && !lbText.includes('小数')) continue;
              const sel = fi.querySelector('.jx-select, .el-select');
              if (sel) {
                const r = sel.getBoundingClientRect();
                return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: lbText };
              }
            }
          }
          return null;
        });
        if (decimalDropdown) {
          await page.mouse.click(decimalDropdown.x, decimalDropdown.y);
          await sleep(1000);
          const decimalOption = await page.evaluate(() => {
            for (const dd of document.querySelectorAll('.jx-select-dropdown, .el-select-dropdown')) {
              if (getComputedStyle(dd).display === 'none') continue;
              for (const it of dd.querySelectorAll('.jx-select-dropdown__item, .el-select-dropdown__item, li')) {
                const t = (it.textContent || '').trim();
                if (t.includes('2位') || t === '保留2位小数' || t === '2') {
                  const r = it.getBoundingClientRect();
                  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
                }
              }
            }
            return null;
          });
          if (decimalOption) {
            await page.mouse.click(decimalOption.x, decimalOption.y);
            await sleep(1000);
            console.log('[上品] 5a.3 保留小数 → 2位 ✓');
          } else {
            console.log('[上品] 5a.3 警告: 2位小数选项未找到');
            await page.keyboard.press('Escape').catch(() => {});
          }
        } else {
          console.log('[上品] 5a.3 警告: 保留小数下拉未找到');
        }

        await page.screenshot({ path: 'debug-listing-step5a-2-price-filled.png' }).catch(() => {});

        // ---- 5a.4 点确定 ----
        await page.mouse.click(priceForm.okPos.x, priceForm.okPos.y);
        await sleep(2500);

        // 验证弹窗已关闭
        const priceDialogClosed = await page.evaluate(() => {
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            const t = (d.textContent || '').trim();
            if (t.includes('批量修改本地展示价') || (t.includes('本地展示价') && t.includes('修改方式'))) return false;
          }
          return true;
        });
        if (priceDialogClosed) {
          console.log('[上品] 5a.4 价格弹窗已关闭 ✓');
        } else {
          console.log('[上品] 5a.4 警告: 价格弹窗未关闭, 按ESC');
          await page.keyboard.press('Escape');
          await sleep(500);
        }
        await softCheckError(page, '5a-本地展示价');
      } else {
        console.log('[上品] 5a 警告: 价格弹窗未找到确定按钮, 跳过');
      }
    }

    await sleep(1000);

    // ==================== 5b: 库存 ====================
    // 流程：点"库存"列的"批量" → 弹窗 → "统一将库存设置为"框输入99 → 确定
    console.log('[上品] 5b: 库存批量设置');

    const stockBatchPos = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return null;
      for (const c of editor.querySelectorAll('.pro-virtual-table__header-cell')) {
        const t = (c.textContent || '').trim();
        if (!t.startsWith('库存') || t.includes('总库存')) continue;
        for (const btn of c.querySelectorAll('button')) {
          if ((btn.textContent || '').trim() !== '批量') continue;
          const r = btn.getBoundingClientRect();
          if (r.y < 0 || r.x < 0) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return null;
    });

    if (!stockBatchPos) {
      console.log('[上品] 5b 警告: 库存批量按钮未找到, 跳过');
    } else {
      await page.mouse.click(stockBatchPos.x, stockBatchPos.y);
      await sleep(2500);
      await page.screenshot({ path: 'debug-listing-step5b-1-stock-popup.png' }).catch(() => {});

      // 这个库存弹窗和国家编辑里的同型，用同样的处理方式：radio → input → type 99 → OK
      const stockForm = await page.evaluate(() => {
        for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
          if (getComputedStyle(d).display === 'none') continue;
          if (d.querySelector('.jx-tree')) continue;
          const text = (d.textContent || '').trim();
          if (!text.includes('批量修改库存') && !text.includes('修改库存')) continue;
          const rect = d.getBoundingClientRect();
          if (rect.y < 0 || rect.width < 100) continue;

          // 找"newValue" radio
          let radioPos = null;
          for (const lab of d.querySelectorAll('label.jx-radio, label.el-radio, .jx-radio')) {
            const lbText = (lab.textContent || '').trim();
            const radioInput = lab.querySelector('input[type="radio"]');
            const isNewValue = radioInput?.value === 'newValue' ||
                               lbText.includes('统一') || lbText.includes('设置为');
            if (!isNewValue) continue;
            const r = lab.getBoundingClientRect();
            radioPos = {
              x: Math.round(r.x + 15),
              y: Math.round(r.y + r.height / 2),
              checked: lab.classList.contains('is-checked')
            };
            break;
          }

          // 找newValue radio 对应的 text input
          let inputPos = null;
          for (const lab of d.querySelectorAll('label.jx-radio, .jx-radio')) {
            const lbText = (lab.textContent || '').trim();
            const radioInput = lab.querySelector('input[type="radio"]');
            if (!(radioInput?.value === 'newValue' || lbText.includes('统一') || lbText.includes('设置为'))) continue;
            const txtInp = lab.querySelector('input[type="text"], input:not([type])');
            if (!txtInp) continue;
            const ir = txtInp.getBoundingClientRect();
            inputPos = {
              x: Math.round(ir.x + ir.width / 2),
              y: Math.round(ir.y + ir.height / 2),
              val: txtInp.value,
              disabled: txtInp.disabled
            };
            break;
          }
          // 兜底：弹窗内第一个非radio text input
          if (!inputPos) {
            for (const inp of d.querySelectorAll('input')) {
              if (['hidden','radio','checkbox'].includes(inp.type)) continue;
              if (inp.classList.contains('jx-select__input')) continue;
              const ir = inp.getBoundingClientRect();
              if (ir.width < 30 || ir.y < 0) continue;
              inputPos = { x: Math.round(ir.x + ir.width / 2), y: Math.round(ir.y + ir.height / 2), val: inp.value, disabled: inp.disabled };
              break;
            }
          }

          // 找确定按钮
          let okPos = null;
          const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
          for (const b of (footer || d).querySelectorAll('button')) {
            if ((b.textContent || '').trim() !== '确定' || b.offsetParent === null) continue;
            const br = b.getBoundingClientRect();
            if (br.y < 0) continue;
            okPos = { x: Math.round(br.x + br.width / 2), y: Math.round(br.y + br.height / 2) };
            break;
          }

          return { radioPos, inputPos, okPos };
        }
        return null;
      });
      console.log('[上品] 5b 库存弹窗定位:', JSON.stringify(stockForm));

      if (stockForm && stockForm.inputPos && stockForm.okPos) {
        // 5b.1 先点"统一将库存设置为"radio（如果未选中）
        if (stockForm.radioPos && !stockForm.radioPos.checked) {
          await page.mouse.click(stockForm.radioPos.x, stockForm.radioPos.y);
          await sleep(500);
          console.log('[上品] 5b.1 radio"统一将库存设置为"已点击');
        }

        // 5b.2 聚焦input并输入99
        await page.mouse.click(stockForm.inputPos.x, stockForm.inputPos.y);
        await sleep(400);
        await page.keyboard.press('Control+A').catch(() => {});
        await page.keyboard.press('Meta+A').catch(() => {});
        await page.keyboard.press('Delete').catch(() => {});
        await sleep(200);
        await page.keyboard.type('99', { delay: 50 });
        await sleep(500);
        await page.keyboard.press('Tab').catch(() => {});
        await sleep(500);

        // 读回验证
        const stockVal = await page.evaluate(() => {
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            if (!(d.textContent || '').includes('修改库存')) continue;
            for (const lab of d.querySelectorAll('label.jx-radio, .jx-radio')) {
              const pt = (lab.textContent || '').trim();
              const ri = lab.querySelector('input[type="radio"]');
              if (!(ri?.value === 'newValue' || pt.includes('统一') || pt.includes('设置为'))) continue;
              const inp = lab.querySelector('input[type="text"], input:not([type])');
              if (inp) return inp.value;
            }
          }
          return null;
        });
        console.log('[上品] 5b.2 库存读回:', stockVal);

        // 兜底 setter
        if (stockVal !== '99') {
          console.log('[上品] 5b.2 keyboard.type未成功，改用setter强填');
          await page.evaluate(() => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
              if (getComputedStyle(d).display === 'none') continue;
              if (d.querySelector('.jx-tree')) continue;
              if (!(d.textContent || '').includes('修改库存')) continue;
              for (const lab of d.querySelectorAll('label.jx-radio, .jx-radio')) {
                const pt = (lab.textContent || '').trim();
                const ri = lab.querySelector('input[type="radio"]');
                if (!(ri?.value === 'newValue' || pt.includes('统一') || pt.includes('设置为'))) continue;
                const inp = lab.querySelector('input[type="text"], input:not([type])');
                if (inp && !inp.disabled) {
                  setter.call(inp, '99');
                  inp.dispatchEvent(new Event('input', { bubbles: true }));
                  inp.dispatchEvent(new Event('change', { bubbles: true }));
                  inp.dispatchEvent(new Event('blur', { bubbles: true }));
                  return;
                }
              }
            }
          });
          await sleep(500);
        }

        await page.screenshot({ path: 'debug-listing-step5b-2-stock-filled.png' }).catch(() => {});

        // 5b.3 点确定
        await page.mouse.click(stockForm.okPos.x, stockForm.okPos.y);
        await sleep(2500);

        // 验证弹窗关闭
        const stockDialogClosed = await page.evaluate(() => {
          for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
            if (getComputedStyle(d).display === 'none') continue;
            if (d.querySelector('.jx-tree')) continue;
            if ((d.textContent || '').includes('批量修改库存')) return false;
          }
          return true;
        });
        if (stockDialogClosed) {
          console.log('[上品] 5b.3 库存弹窗已关闭 ✓');
        } else {
          console.log('[上品] 5b.3 警告: 库存弹窗未关闭, 按ESC');
          await page.keyboard.press('Escape');
          await sleep(500);
        }
        await softCheckError(page, '5b-库存');
      } else {
        console.log('[上品] 5b 警告: 库存弹窗定位失败');
      }
    }

    await page.screenshot({ path: 'debug-listing-step5-final.png' }).catch(() => {});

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

    // ---- 8.0 前置检查：编辑面板必须打开 ----
    const editorOpenStep8 = await page.evaluate(() => !!document.querySelector('.collect-box-editor'));
    if (!editorOpenStep8) throw new Error('步骤8-编辑面板已关闭，无法设置多国家');

    // ---- 8.1 切到"多国家售卖"Tab并滚动到该区域 ----
    await clickTab(page, '多国家售卖');
    await sleep(2000);
    // 强制滚动到多国家售卖标签
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('.scroll-menu-pane__label, h3, h4, label, span, div')) {
        const t = (el.textContent || '').trim();
        if (t === '多国家售卖' && el.children.length < 3) {
          el.scrollIntoView({ block: 'start', behavior: 'instant' });
          return;
        }
      }
    });
    await sleep(1500);

    // ---- 8.2 诊断：找所有包含"店铺名称"的表格，宽松选择器 ----
    const multiCountryState = await page.evaluate(() => {
      const tables = [];
      for (const t of document.querySelectorAll('.jx-table, .el-table, .pro-virtual-table, table')) {
        if (!(t.textContent || '').includes('店铺名称')) continue;
        const rect = t.getBoundingClientRect();
        const rowCount = t.querySelectorAll('.jx-table__row, .el-table__row, tbody tr, .pro-virtual-table__row').length;
        tables.push({
          tag: t.tagName.toLowerCase(),
          cls: t.className?.toString().slice(0, 80) || '',
          rowCount,
          visible: rect.width > 10 && rect.height > 10
        });
      }
      // 检查多国家label是否存在
      let mcLabelFound = false;
      for (const el of document.querySelectorAll('.scroll-menu-pane__label, h3, label')) {
        if ((el.textContent || '').trim() === '多国家售卖') { mcLabelFound = true; break; }
      }
      return { tables, mcLabelFound };
    });
    console.log('[上品] 8.2 多国家状态:', JSON.stringify(multiCountryState));
    await page.screenshot({ path: 'debug-listing-step8-area.png' }).catch(() => {});

    // ---- 8.3 判断 ----
    const validTables = multiCountryState.tables.filter(t => t.visible && t.rowCount > 0);

    if (validTables.length === 0) {
      // 无可操作的多国家表格：区域存在但空（该产品无多国家店铺配置）或Tab切换失败
      console.log('[上品] 8.3 多国家区域无可用店铺表格，跳过步骤8');
    } else {
      console.log('[上品] 8.3 找到有效多国家表格，开始设置');
      try {
        await setCountryStock99(page);
      } catch (e) {
        console.log('[上品] 8.3 setCountryStock99 出错但继续:', e.message);
      }

      // 验证
      await sleep(1500);
      const countryStocks = await page.evaluate(() => {
        for (const t of document.querySelectorAll('.jx-table, .el-table')) {
          if (!(t.textContent || '').includes('店铺名称')) continue;
          return Array.from(t.querySelectorAll('.jx-table__row, .el-table__row')).map(r => {
            const cells = Array.from(r.querySelectorAll('td'));
            return {
              shop: cells[0]?.textContent?.trim().slice(0, 30) || '',
              stock: cells[4]?.textContent?.trim() || '?',
              status: cells[2]?.textContent?.trim() || '?'
            };
          });
        }
        return [];
      });
      console.log('[上品] 8.4 验证: 国家库存', JSON.stringify(countryStocks));
    }

    await page.screenshot({ path: 'debug-listing-step8-final.png' }).catch(() => {});

    // ============ 步骤9：保存并同步到其他店铺 ============
    progress(8, '保存并同步到其他店铺...');
    console.log('[上品] 步骤9: 保存并同步');

    // ---- 9.0 前置检查：编辑面板必须仍打开 ----
    const editorOpenStep9 = await page.evaluate(() => !!document.querySelector('.collect-box-editor'));
    if (!editorOpenStep9) throw new Error('步骤9-编辑面板已关闭（可能被closeAllDialogs误关）');

    // ---- 9.1 点击"保存并同步到其他店铺"按钮（坐标精确定位） ----
    const syncBtnPos = await page.evaluate(() => {
      for (const b of document.querySelectorAll('button')) {
        if (!(b.textContent || '').trim().includes('保存并同步到其他店铺')) continue;
        if (b.offsetParent === null || b.disabled) continue;
        const r = b.getBoundingClientRect();
        if (r.y < 0 || r.width < 10) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      return null;
    });
    if (!syncBtnPos) throw new Error('步骤9-"保存并同步到其他店铺"按钮未找到');
    console.log('[上品] 9.1 同步按钮定位:', JSON.stringify(syncBtnPos));
    await page.mouse.click(syncBtnPos.x, syncBtnPos.y);
    await sleep(4000);
    await page.screenshot({ path: 'debug-listing-step9-1-sync-popup.png' }).catch(() => {});

    // ---- 9.2 验证：同步弹窗已打开 ----
    await assertDialogOpen(page, '同步', '步骤9-同步弹窗');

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

    // ---- 12.0 前置检查：必须回到采集箱列表页 ----
    const backOnList = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      const scroller = document.querySelector('.vue-recycle-scroller__item-view');
      return {
        editorClosed: !editor || getComputedStyle(editor).display === 'none',
        listVisible: !!scroller
      };
    });
    console.log('[上品] 12.0 页面状态:', JSON.stringify(backOnList));
    if (!backOnList.listVisible) throw new Error('步骤12-采集箱列表不可见');

    // ---- 12.1 确保商品选中 ----
    const reSelect = await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      if (idx >= views.length) return { error: 'out-of-range' };
      const cb = views[idx].querySelector('.jx-checkbox');
      if (!cb) return { error: 'no-checkbox' };
      if (!cb.classList.contains('is-checked')) cb.click();
      return { checked: cb.classList.contains('is-checked') };
    }, productIndex);
    if (reSelect.error) throw new Error('步骤12-商品选中失败: ' + reSelect.error);
    await sleep(800);

    // ---- 12.2 点击"批量发布" ----
    const pubBtnPos = await page.evaluate(() => {
      const bar = document.querySelector('.sticky-operate-box, .collect-box-batch-operate-group-v2');
      if (!bar) return null;
      for (const b of bar.querySelectorAll('button')) {
        if ((b.textContent || '').trim() !== '批量发布') continue;
        if (b.disabled) continue;
        const r = b.getBoundingClientRect();
        if (r.y < 0) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      return null;
    });
    if (!pubBtnPos) throw new Error('步骤12-"批量发布"按钮未找到或禁用（商品可能没选中）');
    console.log('[上品] 12.2 批量发布按钮:', JSON.stringify(pubBtnPos));
    await page.mouse.click(pubBtnPos.x, pubBtnPos.y);
    await sleep(4000);

    await page.screenshot({ path: 'debug-listing-step12-1-publish-popup.png' }).catch(() => {});

    // ---- 12.3 验证：发布弹窗已打开 ----
    await assertDialogOpen(page, '发布', '步骤12-发布弹窗');

    // ---- 12.4 视觉检查发布弹窗（看有没有红色错误） ----
    const vs12 = await visualCheck(page, 'debug-listing-step12-1-publish-popup.png',
      '这是一个商品发布确认弹窗，请判断：(1) 是否有红色错误提示 (2) 是否显示"所有必填项已完成"。严格JSON返回 {"ok":true/false,"issues":[]}');
    if (vs12.ok === false) console.log('[上品] 12.4 视觉检查警告:', JSON.stringify(vs12.issues));

    // ---- 12.5 点击"提交发布" ----
    const submitPos = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, [role="dialog"]')) {
        if (getComputedStyle(d).display === 'none') continue;
        for (const b of d.querySelectorAll('button')) {
          if ((b.textContent || '').trim() !== '提交发布') continue;
          if (b.disabled) continue;
          const r = b.getBoundingClientRect();
          if (r.y < 0) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return null;
    });
    if (!submitPos) throw new Error('步骤12-"提交发布"按钮未找到');
    console.log('[上品] 12.5 提交发布按钮:', JSON.stringify(submitPos));
    await page.mouse.click(submitPos.x, submitPos.y);
    await sleep(6000);

    await page.screenshot({ path: 'debug-listing-step12-2-result.png' }).catch(() => {});

    // ---- 12.6 验证发布结果 ----
    const publishErr = await findErrorToast(page);
    const publishSuccess = await findSuccessToast(page);
    if (publishErr) {
      console.log('[上品] 12.6 发布错误:', publishErr);
      throw new Error('步骤12-发布失败: ' + publishErr);
    }
    if (publishSuccess) {
      console.log('[上品] 12.6 发布成功:', publishSuccess);
    } else {
      console.log('[上品] 12.6 未检测到明确的成功/错误提示');
    }

    // 视觉检查发布结果
    const vs12r = await visualCheck(page, 'debug-listing-step12-2-result.png',
      '判断这张截图是否显示发布成功。严格JSON返回 {"ok":true/false,"issues":[]}');
    if (vs12r.ok === false) console.log('[上品] 12.6 视觉检查结果:', JSON.stringify(vs12r.issues));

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
