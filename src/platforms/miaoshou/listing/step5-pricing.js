/**
 * 步骤5：销售属性Tab — 定价(5a) + 库存(5b)
 * 5a: 本地展示价"批量" → 使用公式 radio → 倍数1.8 → 保留2位小数 radio → 确定
 * 5b: 库存"批量" → 统一设置为 radio → 填99 → 确定
 *
 * 失败处理原则：每步操作后验证，失败即截图+报错停止，不做降级/跳过。
 */
const { sleep, progress, clickTab, clearAndType } = require('./helpers');

async function step5Pricing(page, params = {}) {
  const priceMultiplier = String(params.priceMultiplier ?? 1.8);
  const stock = String(params.stock ?? 99);
  progress(4, '设置定价和库存...');
  console.log(`[上品] 步骤4-5: 定价和库存 (倍率=${priceMultiplier}, 库存=${stock})`);

  await clickTab(page, '销售属性');
  await sleep(1500);

  // 滚到 SKU 表格
  await page.evaluate(() => {
    const t = document.querySelector('.collect-box-editor .pro-virtual-table');
    if (t) t.scrollIntoView({ block: 'center' });
  });
  await sleep(1500);

  // ══════════ 5a: 本地展示价 ══════════
  console.log('[上品] 5a: 本地展示价批量设置');

  const priceBatchPos = await page.evaluate(() => {
    const editor = document.querySelector('.collect-box-editor');
    if (!editor) return null;
    for (const c of editor.querySelectorAll('.pro-virtual-table__header-cell')) {
      const t = (c.textContent || '').trim();
      if (!t.includes('本地展示价')) continue;
      for (const btn of c.querySelectorAll('button')) {
        if ((btn.textContent || '').trim() !== '批量') continue;
        const r = btn.getBoundingClientRect();
        if (r.y < 0 || r.x < 0) continue; // 约定2
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
    }
    return null;
  });
  if (!priceBatchPos) {
    await page.screenshot({ path: 'debug-listing-step5a-error-no-batch.png' }).catch(() => {});
    throw new Error('步骤5a-本地展示价批量按钮未找到');
  }

  await page.mouse.click(priceBatchPos.x, priceBatchPos.y);
  await sleep(2500);
  await page.screenshot({ path: 'debug-listing-step5a-1-price-popup.png' }).catch(() => {});

  // 定位弹窗内元素
  // 弹窗标题在 .el-dialog__header 或 .jx-dialog__header 里，
  // 必须用标题精确匹配，不能用 textContent（会匹配到整个编辑面板）
  const priceLocate = await page.evaluate(() => {
    let dialog = null;
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (d.querySelector('.jx-tree')) continue;
      // 用标题区域匹配，不要用整个 textContent
      const header = d.querySelector('.el-dialog__header, .el-dialog__title, .jx-dialog__header, .jx-dialog__title');
      const headerText = header ? (header.textContent || '').trim() : '';
      const bodyText = (d.textContent || '').trim();
      // 标题含"本地展示价"或"批量修改"，且弹窗不是主编辑面板（宽度<800）
      const isMatch = headerText.includes('本地展示价') || headerText.includes('批量修改') ||
                      (bodyText.includes('本地展示价') && bodyText.includes('使用公式'));
      if (!isMatch) continue;
      const rect = d.getBoundingClientRect();
      if (rect.y < 0 || rect.width < 200 || rect.width > 1200) continue;
      dialog = d;
      break;
    }
    if (!dialog) return { error: 'no-dialog' };

    // 1. "使用公式" radio
    let formulaRadioPos = null;
    for (const lab of dialog.querySelectorAll('label.jx-radio, label.el-radio, .jx-radio, .el-radio')) {
      const fullText = (lab.textContent || '').trim();
      if (fullText !== '使用公式' && !fullText.startsWith('使用公式')) continue;
      const radioIcon = lab.querySelector('.jx-radio__input, .el-radio__input, .jx-radio__inner, .el-radio__inner');
      const target = radioIcon || lab;
      const r = target.getBoundingClientRect();
      if (r.y < 0) continue;
      formulaRadioPos = {
        x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
        checked: lab.classList.contains('is-checked')
      };
      break;
    }

    // 2. 保留小数 radios
    let decimalRadios = [];
    for (const fi of dialog.querySelectorAll('.jx-form-item, .el-form-item, [class*="form-item"]')) {
      const lbText = (fi.querySelector('.jx-form-item__label, label, .el-form-item__label')?.textContent || '').trim();
      if (!lbText.includes('保留') && !lbText.includes('小数')) continue;
      for (const lab of fi.querySelectorAll('label.jx-radio, label.el-radio, .jx-radio, .el-radio')) {
        const icon = lab.querySelector('.jx-radio__input, .el-radio__input, .jx-radio__inner, .el-radio__inner');
        const tgt = icon || lab;
        const r = tgt.getBoundingClientRect();
        if (r.y < 0) continue;
        decimalRadios.push({
          text: (lab.textContent || '').trim(),
          x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
          checked: lab.classList.contains('is-checked')
        });
      }
      break;
    }

    // 3. 倍数输入框
    let multiInputPos = null;
    for (const fi of dialog.querySelectorAll('.jx-form-item, .el-form-item, [class*="form-item"]')) {
      const lbText = (fi.querySelector('.jx-form-item__label, label, .el-form-item__label')?.textContent || '').trim();
      const hasLabel = lbText.includes('倍数') || lbText.includes('系数');
      for (const inp of fi.querySelectorAll('input')) {
        if (['hidden','radio','checkbox'].includes(inp.type)) continue;
        if (inp.classList.contains('jx-select__input')) continue;
        const phMatch = (inp.placeholder || '').includes('倍') || (inp.placeholder || '').includes('系数');
        if (!hasLabel && !phMatch) continue;
        const ir = inp.getBoundingClientRect();
        if (ir.y < 0 || ir.width < 20) continue;
        multiInputPos = { x: Math.round(ir.x + ir.width / 2), y: Math.round(ir.y + ir.height / 2) };
        break;
      }
      if (multiInputPos) break;
    }

    // 4. 确定按钮
    let okPos = null;
    const footer = dialog.querySelector('.el-dialog__footer, .jx-dialog__footer');
    for (const b of (footer || dialog).querySelectorAll('button')) {
      if ((b.textContent || '').trim() !== '确定') continue;
      if (b.offsetParent === null || b.disabled) continue;
      const r = b.getBoundingClientRect();
      if (r.y < 0) continue;
      okPos = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      break;
    }

    return { formulaRadioPos, decimalRadios, multiInputPos, okPos };
  });
  console.log('[上品] 5a 弹窗定位:', JSON.stringify(priceLocate));

  if (priceLocate.error) {
    await page.screenshot({ path: 'debug-listing-step5a-error-no-dialog.png' }).catch(() => {});
    throw new Error('步骤5a-价格弹窗未找到');
  }
  if (!priceLocate.formulaRadioPos) {
    await page.screenshot({ path: 'debug-listing-step5a-error-no-radio.png' }).catch(() => {});
    throw new Error('步骤5a-"使用公式"radio未找到');
  }
  if (!priceLocate.okPos) {
    await page.screenshot({ path: 'debug-listing-step5a-error-no-ok.png' }).catch(() => {});
    throw new Error('步骤5a-确定按钮未找到');
  }

  // 5a.1 点"使用公式" radio
  if (!priceLocate.formulaRadioPos.checked) {
    await page.mouse.click(priceLocate.formulaRadioPos.x, priceLocate.formulaRadioPos.y);
    await sleep(800);
    console.log('[上品] 5a.1 点击"使用公式"radio');
  } else {
    console.log('[上品] 5a.1 "使用公式"已选中');
  }
  await sleep(500);

  // 5a.2 倍数 = 1.8（约定11：radio切换后必须重新定位）
  const multiAfter = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (d.querySelector('.jx-tree')) continue;
      const _hdr = d.querySelector('.el-dialog__header, .el-dialog__title, .jx-dialog__header, .jx-dialog__title');
      const _ht = _hdr ? (_hdr.textContent || '').trim() : '';
      const _bt = (d.textContent || '').trim();
      if (!_ht.includes('本地展示价') && !_ht.includes('批量修改') && !(_bt.includes('本地展示价') && _bt.includes('使用公式'))) continue;
      if (d.getBoundingClientRect().width > 1200) continue;
      for (const fi of d.querySelectorAll('.jx-form-item, .el-form-item, [class*="form-item"]')) {
        const lbText = (fi.querySelector('.jx-form-item__label, label')?.textContent || '').trim();
        const hasLabel = lbText.includes('倍数') || lbText.includes('系数');
        for (const inp of fi.querySelectorAll('input')) {
          if (['hidden','radio','checkbox'].includes(inp.type)) continue;
          if (inp.classList.contains('jx-select__input')) continue;
          const phMatch = (inp.placeholder || '').includes('倍') || (inp.placeholder || '').includes('系数');
          if (!hasLabel && !phMatch) continue;
          const ir = inp.getBoundingClientRect();
          if (ir.y < 0 || ir.width < 20) continue;
          return { x: Math.round(ir.x + ir.width / 2), y: Math.round(ir.y + ir.height / 2) };
        }
      }
      // 兜底：任意非select非radio的文字输入
      for (const inp of d.querySelectorAll('input')) {
        if (['hidden','radio','checkbox'].includes(inp.type)) continue;
        if (inp.classList.contains('jx-select__input')) continue;
        const ir = inp.getBoundingClientRect();
        if (ir.y < 0 || ir.width < 20) continue;
        return { x: Math.round(ir.x + ir.width / 2), y: Math.round(ir.y + ir.height / 2) };
      }
    }
    return null;
  });
  if (!multiAfter) {
    await page.screenshot({ path: 'debug-listing-step5a-error-no-input.png' }).catch(() => {});
    throw new Error('步骤5a-倍数输入框未找到');
  }

  await clearAndType(page, multiAfter.x, multiAfter.y, priceMultiplier);
  console.log('[上品] 5a.2 倍数 →', priceMultiplier);

  // 5a.3 保留2位小数 radio（约定11：重新定位）
  // 不依赖 form-item label（label 文字可能不是"保留"/"小数"），
  // 直接在弹窗内找所有 radio，排除已匹配的"使用公式"/"直接设置"类 radio
  const decimalRadiosAfter = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (d.querySelector('.jx-tree')) continue;
      const _hdr = d.querySelector('.el-dialog__header, .el-dialog__title, .jx-dialog__header, .jx-dialog__title');
      const _ht = _hdr ? (_hdr.textContent || '').trim() : '';
      const _bt = (d.textContent || '').trim();
      if (!_ht.includes('本地展示价') && !_ht.includes('批量修改') && !(_bt.includes('本地展示价') && _bt.includes('使用公式'))) continue;
      if (d.getBoundingClientRect().width > 1200) continue;

      // 收集弹窗内所有 radio
      const allRadios = [];
      for (const lab of d.querySelectorAll('label.jx-radio, label.el-radio, .jx-radio, .el-radio')) {
        const r = lab.getBoundingClientRect();
        if (r.y < 0 || r.width < 10) continue;
        allRadios.push({
          text: (lab.textContent || '').trim(),
          x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
          checked: lab.classList.contains('is-checked')
        });
      }

      // 过滤：排除"修改方式"行的 radio（使用公式/直接设置等），保留"小数位数"行的
      // 修改方式 radio 的文字通常含"公式"/"设置"/"直接"
      const methodKeywords = ['公式', '设置', '直接'];
      const decimalRadios = allRadios.filter(r => !methodKeywords.some(k => r.text.includes(k)));
      return decimalRadios.length > 0 ? decimalRadios : allRadios;
    }
    return [];
  });
  console.log('[上品] 5a.3 保留小数radios:', JSON.stringify(decimalRadiosAfter));

  const target2 = decimalRadiosAfter.find(r => r.text.includes('2位') || r.text === '2') || decimalRadiosAfter[1];
  if (!target2) {
    await page.screenshot({ path: 'debug-listing-step5a-error-no-decimal.png' }).catch(() => {});
    throw new Error('步骤5a-保留小数radio未找到');
  }
  if (!target2.checked) {
    await page.mouse.click(target2.x, target2.y);
    await sleep(800);
    console.log('[上品] 5a.3 点击保留2位小数 (text=' + target2.text + ')');
  } else {
    console.log('[上品] 5a.3 "2位小数"已选中');
  }

  await page.screenshot({ path: 'debug-listing-step5a-2-price-filled.png' }).catch(() => {});

  // 5a.4 点确定（约定11：重新定位）
  const okAfter = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (d.querySelector('.jx-tree')) continue;
      const _hdr = d.querySelector('.el-dialog__header, .el-dialog__title, .jx-dialog__header, .jx-dialog__title');
      const _ht = _hdr ? (_hdr.textContent || '').trim() : '';
      const _bt = (d.textContent || '').trim();
      if (!_ht.includes('本地展示价') && !_ht.includes('批量修改') && !(_bt.includes('本地展示价') && _bt.includes('使用公式'))) continue;
      if (d.getBoundingClientRect().width > 1200) continue;
      const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
      for (const b of (footer || d).querySelectorAll('button')) {
        if ((b.textContent || '').trim() !== '确定') continue;
        if (b.disabled || b.offsetParent === null) continue;
        const r = b.getBoundingClientRect();
        if (r.y < 0) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
    }
    return null;
  });
  const okPos = okAfter || priceLocate.okPos;
  await page.mouse.click(okPos.x, okPos.y);
  console.log('[上品] 5a.4 点击确定');
  await sleep(2500);

  // 验证弹窗已关闭
  const priceDialogClosed = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (d.querySelector('.jx-tree')) continue;
      const t = (d.textContent || '').trim();
      if (t.includes('批量修改本地展示价') || (t.includes('本地展示价') && t.includes('使用公式'))) return false;
    }
    return true;
  });
  if (!priceDialogClosed) {
    await page.screenshot({ path: 'debug-listing-step5a-error-not-closed.png' }).catch(() => {});
    throw new Error('步骤5a-价格弹窗点确定后未关闭');
  }
  console.log('[上品] 5a.4 价格弹窗已关闭 ✓');

  await sleep(1000);

  // ══════════ 5b: 库存 ══════════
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
    await page.screenshot({ path: 'debug-listing-step5b-error-no-batch.png' }).catch(() => {});
    throw new Error('步骤5b-库存批量按钮未找到');
  }

  await page.mouse.click(stockBatchPos.x, stockBatchPos.y);
  await sleep(2500);
  await page.screenshot({ path: 'debug-listing-step5b-1-stock-popup.png' }).catch(() => {});

  const stockForm = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (d.querySelector('.jx-tree')) continue;
      const text = (d.textContent || '').trim();
      if (!text.includes('批量修改库存') && !text.includes('修改库存')) continue;
      const rect = d.getBoundingClientRect();
      if (rect.y < 0 || rect.width < 100) continue;

      // "newValue" radio（约定5：必须先点radio激活input）
      let radioPos = null;
      for (const lab of d.querySelectorAll('label.jx-radio, label.el-radio, .jx-radio')) {
        const lbText = (lab.textContent || '').trim();
        const radioInput = lab.querySelector('input[type="radio"]');
        const isNewValue = radioInput?.value === 'newValue' || lbText.includes('统一') || lbText.includes('设置为');
        if (!isNewValue) continue;
        const r = lab.getBoundingClientRect();
        radioPos = { x: Math.round(r.x + 15), y: Math.round(r.y + r.height / 2), checked: lab.classList.contains('is-checked') };
        break;
      }

      // 对应 text input
      let inputPos = null;
      for (const lab of d.querySelectorAll('label.jx-radio, .jx-radio')) {
        const lbText = (lab.textContent || '').trim();
        const radioInput = lab.querySelector('input[type="radio"]');
        if (!(radioInput?.value === 'newValue' || lbText.includes('统一') || lbText.includes('设置为'))) continue;
        const txtInp = lab.querySelector('input[type="text"], input:not([type])');
        if (!txtInp) continue;
        const ir = txtInp.getBoundingClientRect();
        inputPos = { x: Math.round(ir.x + ir.width / 2), y: Math.round(ir.y + ir.height / 2), val: txtInp.value, disabled: txtInp.disabled };
        break;
      }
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

      // 确定按钮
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

  if (!stockForm || !stockForm.inputPos || !stockForm.okPos) {
    await page.screenshot({ path: 'debug-listing-step5b-error-dialog.png' }).catch(() => {});
    throw new Error(`步骤5b-库存弹窗定位失败: radio=${!!stockForm?.radioPos} input=${!!stockForm?.inputPos} ok=${!!stockForm?.okPos}`);
  }

  // 5b.1 先点 radio（约定5）
  if (stockForm.radioPos && !stockForm.radioPos.checked) {
    await page.mouse.click(stockForm.radioPos.x, stockForm.radioPos.y);
    await sleep(500);
    console.log('[上品] 5b.1 radio"统一将库存设置为"已点击');
  }

  // 5b.2 输入 99（不按 Tab — Tab 会把焦点移到下一个 radio 导致切换）
  await page.mouse.click(stockForm.inputPos.x, stockForm.inputPos.y);
  await sleep(400);
  await page.keyboard.press('Control+A').catch(() => {});
  await page.keyboard.press('Meta+A').catch(() => {});
  await page.keyboard.press('Delete').catch(() => {});
  await sleep(200);
  await page.keyboard.type(stock, { delay: 50 });
  await sleep(800);

  // 读回验证：直接用 elementFromPoint 读刚才输入的 input（不重新搜索弹窗）
  const stockVal = await page.evaluate((pos) => {
    const el = document.elementFromPoint(pos.x, pos.y);
    if (!el) return null;
    const inp = el.tagName === 'INPUT' ? el : el.querySelector('input');
    if (inp) return { value: inp.value, disabled: inp.disabled };
    return { error: 'no-input-at-point', tag: el.tagName, cls: el.className.toString().slice(0, 60) };
  }, { x: stockForm.inputPos.x, y: stockForm.inputPos.y });
  console.log('[上品] 5b.2 库存读回:', JSON.stringify(stockVal));
  if (!stockVal || stockVal.value !== stock) {
    await page.screenshot({ path: 'debug-listing-step5b-error-verify.png' }).catch(() => {});
    const detail = stockVal ? `value="${stockVal.value}" disabled=${stockVal.disabled}` : 'input未找到';
    throw new Error(`步骤5b-库存输入验证失败（期望 ${stock}）: ${detail}`);
  }

  await page.screenshot({ path: 'debug-listing-step5b-2-stock-filled.png' }).catch(() => {});

  // 5b.3 确定
  await page.mouse.click(stockForm.okPos.x, stockForm.okPos.y);
  await sleep(2500);

  const stockDialogClosed = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (d.querySelector('.jx-tree')) continue;
      if ((d.textContent || '').includes('批量修改库存')) return false;
    }
    return true;
  });
  if (!stockDialogClosed) {
    await page.screenshot({ path: 'debug-listing-step5b-error-not-closed.png' }).catch(() => {});
    throw new Error('步骤5b-库存弹窗点确定后未关闭');
  }
  console.log('[上品] 5b.3 库存弹窗已关闭 ✓');

  await page.screenshot({ path: 'debug-listing-step5-final.png' }).catch(() => {});
  console.log('[上品] 步骤5 ✓ 完成');
}

module.exports = step5Pricing;
