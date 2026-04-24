/**
 * 步骤8：多国家售卖Tab（当前店铺）
 * 开启售卖开关 → 每个国家点"编辑" → 设仓库(条件) → 设库存99 → 保存
 *
 * 失败处理原则：每步操作后验证，失败即截图+报错停止，不做降级/跳过。
 */
const { sleep, progress, clickTab, dismissSuccessDialogs, findBatchBtnInCountryDialog } = require('./helpers');

// ── 单个国家的库存设置（也被 step10 复用） ──
// stock: 目标库存数字或字符串，默认 99（保留旧行为）
async function setCountryStock99(page, stock = 99) {
  const stockStr = String(stock);
  // 点击"多国家售卖"Tab确保区域可见
  await clickTab(page, '多国家售卖');
  await sleep(1000);

  const countryCount = await page.evaluate(() => {
    for (const t of document.querySelectorAll('.jx-table')) {
      if (!(t.textContent || '').includes('店铺名称')) continue;
      return t.querySelectorAll('.jx-table__row').length;
    }
    return 0;
  });
  console.log('[上品] setCountryStock99: 国家数量', countryCount);
  if (countryCount === 0) throw new Error('多国家售卖-国家数量为0');

  for (let i = 0; i < countryCount; i++) {
    // 点击该行"编辑"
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

    // 开关未开启 → 跳过该国家（合法：有些国家可能不需要售卖）
    if (editClicked === 'switch-off') {
      console.log('[上品] 国家', i, '开关未开启，跳过');
      continue;
    }
    if (editClicked !== 'clicked') {
      await page.screenshot({ path: `debug-listing-country-${i}-error.png` }).catch(() => {});
      throw new Error(`国家${i}-编辑操作失败: ${editClicked}`);
    }
    await sleep(5000);
    await page.screenshot({ path: `debug-listing-country-${i}-0-open.png` }).catch(() => {});

    // ── Step 1: 设仓库（仅在仓库列为空时） ──
    console.log('[上品] 国家', i, 'Step 1: 检查仓库');
    const warehouseEmpty = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (!d.querySelector('.jx-tree')) continue;
        for (const row of d.querySelectorAll('.pro-virtual-table__row, .jx-table__row, tr')) {
          const cells = row.querySelectorAll('td, .pro-virtual-table__cell');
          for (const cell of cells) {
            const text = (cell.textContent || '').trim();
            if (text.length > 2 && !text.includes('编辑') && !text.includes('批量')) {
              return false;
            }
          }
        }
        return true;
      }
      return true;
    });

    if (warehouseEmpty) {
      console.log('[上品] 国家', i, '仓库列为空，需要批量设仓库');
      const whPos = await findBatchBtnInCountryDialog(page, '仓库', null);
      if (whPos.error) {
        await page.screenshot({ path: `debug-listing-country-${i}-wh-error.png` }).catch(() => {});
        throw new Error(`国家${i}-仓库批量按钮未找到: ${whPos.error}`);
      }
      console.log('[上品] 仓库批量按钮:', JSON.stringify(whPos));

      await page.mouse.click(whPos.x, whPos.y);
      await sleep(2500);
      await page.screenshot({ path: `debug-listing-country-${i}-1-wh-dialog.png` }).catch(() => {});

      // 诊断：打印所有可见弹窗中包含"仓库"的按钮信息
      await page.screenshot({ path: `debug-step8-warehouse-${i}.png` }).catch(() => {});
      const whDiag = await page.evaluate(() => {
        const results = [];
        for (const d of document.querySelectorAll('.jx-dialog, .el-dialog, [role="dialog"]')) {
          const style = getComputedStyle(d);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const text = (d.textContent || '').trim();
          if (!text.includes('仓库')) continue;
          const rect = d.getBoundingClientRect();
          const btns = Array.from(d.querySelectorAll('button')).map(b => {
            const br = b.getBoundingClientRect();
            return {
              text: (b.textContent || '').trim().slice(0, 20),
              x: Math.round(br.x + br.width / 2), y: Math.round(br.y + br.height / 2),
              disabled: b.disabled, visible: b.offsetParent !== null,
              inFooter: !!b.closest('.jx-dialog__footer, .el-dialog__footer')
            };
          });
          results.push({
            cls: d.className.toString().slice(0, 60),
            rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
            hasSelect: !!d.querySelector('.jx-select, .el-select'),
            buttons: btns
          });
        }
        return results;
      });
      console.log(`[上品] 仓库弹窗诊断(国家${i}):`, JSON.stringify(whDiag, null, 2));

      // "批量设置仓库"弹窗：点下拉 → 选第一项 → 确定
      const whSelectPos = await page.evaluate(() => {
        for (const d of document.querySelectorAll('.jx-dialog, .el-dialog, [role="dialog"]')) {
          const style = getComputedStyle(d);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          if (!d.textContent.includes('批量设置仓库')) continue;
          const select = d.querySelector('.jx-select, .el-select');
          if (!select) return { error: 'no-select' };
          const sr = select.getBoundingClientRect();
          let okX = null, okY = null;
          const footer = d.querySelector('.jx-dialog__footer, .el-dialog__footer');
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
          // 兜底：在整个弹窗中找"确定"按钮
          if (!okX) {
            for (const b of d.querySelectorAll('button')) {
              if ((b.textContent || '').trim() === '确定' && b.offsetParent !== null) {
                const br = b.getBoundingClientRect();
                okX = Math.round(br.x + br.width / 2);
                okY = Math.round(br.y + br.height / 2);
                break;
              }
            }
          }
          return { selectX: Math.round(sr.x + sr.width / 2), selectY: Math.round(sr.y + sr.height / 2), okX, okY };
        }
        return { error: 'wh-dialog-not-found' };
      });
      if (whSelectPos.error) {
        await page.screenshot({ path: `debug-listing-country-${i}-wh-dialog-error.png` }).catch(() => {});
        throw new Error(`国家${i}-批量设置仓库弹窗定位失败: ${whSelectPos.error}`);
      }
      if (!whSelectPos.okX) {
        await page.screenshot({ path: `debug-listing-country-${i}-wh-ok-error.png` }).catch(() => {});
        throw new Error(`国家${i}-批量设置仓库确定按钮未找到`);
      }

      await page.mouse.click(whSelectPos.selectX, whSelectPos.selectY);
      await sleep(1500);

      const optionPos = await page.evaluate(() => {
        for (const dd of document.querySelectorAll('.jx-select-dropdown, .el-select-dropdown')) {
          if (getComputedStyle(dd).display === 'none') continue;
          const rect = dd.getBoundingClientRect();
          if (rect.y < 0) continue;
          for (const it of dd.querySelectorAll('.jx-select-dropdown__item, .el-select-dropdown__item, li')) {
            if (it.classList.contains('is-disabled')) continue;
            const ir = it.getBoundingClientRect();
            if (ir.y < 0 || ir.width < 10) continue;
            return { x: Math.round(ir.x + ir.width / 2), y: Math.round(ir.y + ir.height / 2), text: (it.textContent || '').trim().slice(0, 30) };
          }
        }
        return null;
      });
      if (!optionPos) {
        await page.screenshot({ path: `debug-listing-country-${i}-wh-option-error.png` }).catch(() => {});
        throw new Error(`国家${i}-仓库下拉选项未找到`);
      }

      await page.mouse.click(optionPos.x, optionPos.y);
      await sleep(1000);
      console.log('[上品] 仓库选项:', optionPos.text);

      await page.mouse.click(whSelectPos.okX, whSelectPos.okY);
      await sleep(2000);
      await page.screenshot({ path: `debug-listing-country-${i}-3-wh-done.png` }).catch(() => {});
    } else {
      console.log('[上品] 国家', i, '仓库列已有内容，跳过仓库设置');
    }

    // ── Step 2: 设库存 ──
    console.log('[上品] 国家', i, 'Step 2: 设库存');
    const stockPos = await findBatchBtnInCountryDialog(page, '库存', '仓库');
    if (stockPos.error) {
      await page.screenshot({ path: `debug-listing-country-${i}-stock-error.png` }).catch(() => {});
      throw new Error(`国家${i}-库存批量按钮未找到: ${stockPos.error}`);
    }
    console.log('[上品] 库存批量按钮:', JSON.stringify(stockPos));

    await page.mouse.click(stockPos.x, stockPos.y);
    await sleep(2500);

    // ---- 诊断1：弹窗打开后，打印所有可见dialog的radio和input ----
    await page.screenshot({ path: 'debug-stock-dialog-opened.png' }).catch(() => {});
    const diagAfterOpen = await page.evaluate(() => {
      const results = [];
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (d.querySelector('.jx-tree')) continue;
        const rect = d.getBoundingClientRect();
        if (rect.height < 50 || rect.width > 1200) continue;
        results.push({
          cls: d.className.toString().slice(0, 60),
          text: (d.textContent || '').slice(0, 60),
          rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
          radios: Array.from(d.querySelectorAll('label.jx-radio, .jx-radio')).map(r => ({
            text: (r.textContent || '').trim().slice(0, 30),
            checked: r.classList.contains('is-checked'),
            x: Math.round(r.getBoundingClientRect().x), y: Math.round(r.getBoundingClientRect().y)
          })),
          inputs: Array.from(d.querySelectorAll('input')).filter(i => !['hidden','radio','checkbox'].includes(i.type) && !i.classList.contains('jx-select__input')).map(i => ({
            value: i.value, disabled: i.disabled,
            x: Math.round(i.getBoundingClientRect().x), y: Math.round(i.getBoundingClientRect().y),
            w: Math.round(i.getBoundingClientRect().width)
          }))
        });
      }
      return results;
    });
    console.log('[上品] 库存弹窗诊断(打开后):', JSON.stringify(diagAfterOpen));

    // 找"统一设置为" radio 和确定按钮
    // 取最后一个可见的库存弹窗（旧弹窗可能残留在DOM中）
    const stockDialogPos = await page.evaluate(() => {
      let result = null;
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        const style = getComputedStyle(d);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (d.querySelector('.jx-tree')) continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('批量修改库存') && !text.includes('修改库存')) continue;
        const rect = d.getBoundingClientRect();
        if (rect.y < 0 || rect.x < 0 || rect.width < 100 || rect.width > 1200 || rect.height < 50) continue;

        let radioPos = null;
        for (const lab of d.querySelectorAll('label.jx-radio, label.el-radio, .jx-radio, .el-radio')) {
          const labText = (lab.textContent || '').trim();
          const radioInput = lab.querySelector('input[type="radio"]');
          if (!(radioInput?.value === 'newValue' || labText.includes('统一') || labText.includes('设置为'))) continue;
          const r = lab.getBoundingClientRect();
          if (r.y < 0 || r.width < 20) continue;
          radioPos = { x: Math.round(r.left + 15), y: Math.round(r.top + r.height / 2) };
          break;
        }

        let okPos = null;
        const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
        for (const b of (footer || d).querySelectorAll('button')) {
          if ((b.textContent || '').trim() !== '确定') continue;
          if (b.offsetParent === null) continue;
          const br = b.getBoundingClientRect();
          if (br.y < 0) continue;
          okPos = { x: Math.round(br.left + br.width / 2), y: Math.round(br.top + br.height / 2) };
          break;
        }

        // 不 return，继续遍历取最后一个（最新的弹窗）
        result = { radioPos, okPos };
      }
      return result;
    });

    if (!stockDialogPos || !stockDialogPos.radioPos || !stockDialogPos.okPos) {
      await page.screenshot({ path: `debug-listing-country-${i}-stock-dialog-error.png` }).catch(() => {});
      throw new Error(`国家${i}-库存弹窗定位失败: radio=${!!stockDialogPos?.radioPos} ok=${!!stockDialogPos?.okPos}`);
    }
    console.log('[上品] 库存弹窗定位:', JSON.stringify(stockDialogPos));

    // 1. 强制点击"统一将库存设置为" radio
    await page.mouse.click(stockDialogPos.radioPos.x, stockDialogPos.radioPos.y);
    await sleep(1000);

    // ---- 诊断2：点击radio后，打印input状态 ----
    await page.screenshot({ path: 'debug-stock-after-radio.png' }).catch(() => {});
    const diagAfterRadio = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (d.querySelector('.jx-tree')) continue;
        if (!(d.textContent || '').includes('修改库存')) continue;
        if (d.getBoundingClientRect().width > 1200) continue;
        return {
          radios: Array.from(d.querySelectorAll('label.jx-radio, .jx-radio')).map(r => ({
            text: (r.textContent || '').trim().slice(0, 30),
            checked: r.classList.contains('is-checked')
          })),
          inputs: Array.from(d.querySelectorAll('input')).filter(i => !['hidden','radio','checkbox'].includes(i.type) && !i.classList.contains('jx-select__input')).map(i => ({
            value: i.value, disabled: i.disabled,
            x: Math.round(i.getBoundingClientRect().x), y: Math.round(i.getBoundingClientRect().y),
            w: Math.round(i.getBoundingClientRect().width)
          }))
        };
      }
      return null;
    });
    console.log('[上品] 库存弹窗诊断(radio后):', JSON.stringify(diagAfterRadio));

    // 2. 重新定位 input（约定11）
    // 取最后一个可见库存弹窗内第一个 disabled=false 的 text input
    const inputPos = await page.evaluate(() => {
      let lastDialog = null;
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        const style = getComputedStyle(d);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (d.querySelector('.jx-tree')) continue;
        if (!(d.textContent || '').includes('修改库存')) continue;
        const dr = d.getBoundingClientRect();
        if (dr.width > 1200 || dr.y < 0 || dr.height < 50) continue;
        lastDialog = d;
      }
      if (!lastDialog) return null;
      for (const inp of lastDialog.querySelectorAll('input')) {
        if (['hidden', 'radio', 'checkbox'].includes(inp.type)) continue;
        if (inp.classList.contains('jx-select__input')) continue;
        if (inp.disabled) continue;
        const r = inp.getBoundingClientRect();
        if (r.y < 0 || r.width < 20 || r.height < 5) continue;
        return {
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
          val: inp.value,
          rect: { left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }
        };
      }
      return null;
    });
    if (!inputPos) {
      await page.screenshot({ path: `debug-listing-country-${i}-stock-input-error.png` }).catch(() => {});
      throw new Error(`国家${i}-点击radio后库存input未激活`);
    }
    console.log('[上品] 库存input:', JSON.stringify(inputPos));

    // 3. 输入 99 — 先尝试 mouse.click + keyboard.type，失败则用 DOM setter 兜底
    // 方式A: mouse.click 聚焦 + keyboard.type
    await page.mouse.click(inputPos.x, inputPos.y);
    await sleep(400);

    // 确认焦点是否命中 input
    const focusCheck = await page.evaluate((pos) => {
      const el = document.elementFromPoint(pos.x, pos.y);
      if (!el) return { hit: false, error: 'no-element' };
      if (el.tagName === 'INPUT') return { hit: true };
      return { hit: false, tag: el.tagName, cls: el.className.toString().slice(0, 60) };
    }, { x: inputPos.x, y: inputPos.y });
    console.log('[上品] 库存input焦点检查:', JSON.stringify(focusCheck));

    if (focusCheck.hit) {
      await page.keyboard.press('Control+A').catch(() => {});
      await page.keyboard.press('Meta+A').catch(() => {});
      await page.keyboard.press('Delete').catch(() => {});
      await sleep(200);
      await page.keyboard.type(stockStr, { delay: 50 });
      await sleep(500);
    }

    // 读回验证
    await page.screenshot({ path: 'debug-stock-after-input.png' }).catch(() => {});
    let afterTypeVal = await page.evaluate((pos) => {
      const el = document.elementFromPoint(pos.x, pos.y);
      if (!el) return null;
      const inp = el.tagName === 'INPUT' ? el : el.querySelector('input');
      return inp ? inp.value : null;
    }, { x: inputPos.x, y: inputPos.y });

    // 方式B: 如果 keyboard.type 失败，用 DOM setter 直接设值
    if (afterTypeVal !== stockStr) {
      console.log('[上品] keyboard.type 未成功(值=' + afterTypeVal + ')，改用 DOM setter');
      await page.evaluate((targetVal) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        let targetDialog = null;
        for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
          const style = getComputedStyle(d);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          if (d.querySelector('.jx-tree')) continue;
          if (!(d.textContent || '').includes('修改库存')) continue;
          if (d.getBoundingClientRect().height < 50) continue;
          targetDialog = d;
        }
        if (!targetDialog) return;
        for (const inp of targetDialog.querySelectorAll('input')) {
          if (['hidden', 'radio', 'checkbox'].includes(inp.type)) continue;
          if (inp.classList.contains('jx-select__input')) continue;
          if (inp.disabled) continue;
          setter.call(inp, targetVal);
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          return;
        }
      }, stockStr);
      await sleep(500);

      afterTypeVal = await page.evaluate((pos) => {
        const el = document.elementFromPoint(pos.x, pos.y);
        if (!el) return null;
        const inp = el.tagName === 'INPUT' ? el : el.querySelector('input');
        return inp ? inp.value : null;
      }, { x: inputPos.x, y: inputPos.y });
      console.log('[上品] DOM setter 后读回:', afterTypeVal);
    }

    if (afterTypeVal !== stockStr) {
      await page.screenshot({ path: `debug-listing-country-${i}-stock-verify-error.png` }).catch(() => {});
      throw new Error(`国家${i}-库存输入验证失败: 期望"${stockStr}", 实际"${afterTypeVal}"`);
    }
    console.log('[上品] 库存输入验证通过 ✓');

    // 4. 点确定
    await page.mouse.click(stockDialogPos.okPos.x, stockDialogPos.okPos.y);
    await sleep(2000);

    // 验证弹窗已关闭（检查是否有可见的库存弹窗）
    const stillOpen = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        const style = getComputedStyle(d);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (d.querySelector('.jx-tree')) continue;
        const rect = d.getBoundingClientRect();
        if (rect.height < 50) continue; // 残留的隐藏弹窗
        if ((d.textContent || '').includes('修改库存')) return true;
      }
      return false;
    });
    if (stillOpen) {
      await page.screenshot({ path: `debug-listing-country-${i}-stock-close-error.png` }).catch(() => {});
      throw new Error(`国家${i}-库存弹窗点确定后未关闭`);
    }

    await page.screenshot({ path: `debug-listing-country-${i}-5-stock-done.png` }).catch(() => {});

    // ── Step 3: 保存国家编辑弹窗 ──
    console.log('[上品] 国家', i, 'Step 3: 保存');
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
    if (!saveOkPos) {
      await page.screenshot({ path: `debug-listing-country-${i}-save-error.png` }).catch(() => {});
      throw new Error(`国家${i}-保存确定按钮未找到`);
    }
    await page.mouse.click(saveOkPos.x, saveOkPos.y);
    console.log('[上品] 国家', i, '保存确定已点击');
    await sleep(3000);

    // 关闭"保存成功"提示弹窗（仅关闭含"成功"文字的，不碰其他弹窗）
    await dismissSuccessDialogs(page);
    await sleep(1000);

    // 关闭国家编辑弹窗（含 .jx-tree，closeAllDialogs 会跳过它）
    // 点右上角"×"关闭
    const countryDialogClosed = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        if (!d.querySelector('.jx-tree')) continue;
        const closeBtn = d.querySelector('.jx-dialog__headerbtn');
        if (closeBtn) {
          const r = closeBtn.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
          }
        }
      }
      return null; // 弹窗已经不在了
    });
    if (countryDialogClosed) {
      await page.mouse.click(countryDialogClosed.x, countryDialogClosed.y);
      console.log('[上品] 国家', i, '编辑弹窗已关闭');
      await sleep(1500);
    }

    await page.screenshot({ path: `debug-listing-country-${i}-6-saved.png` }).catch(() => {});
  }
}

async function step8Countries(page, params = {}) {
  const stock = params.stock ?? 99;
  progress(7, '设置多国家售卖...');
  console.log('[上品] 步骤8: 多国家售卖, stock=' + stock);

  const editorOpen = await page.evaluate(() => !!document.querySelector('.collect-box-editor'));
  if (!editorOpen) throw new Error('步骤8-编辑面板已关闭');

  // 点击"多国家售卖"Tab导航，妙手会自动滚动到该区域
  await clickTab(page, '多国家售卖');
  await sleep(2000);

  // 逐个开启未开启的开关（每个开关先 scrollIntoView 再点击，确保在视口内）
  const totalSwitches = await page.evaluate(() => {
    for (const t of document.querySelectorAll('.jx-table')) {
      if (!(t.textContent || '').includes('店铺名称')) continue;
      return t.querySelectorAll('.jx-switch').length;
    }
    return 0;
  });
  console.log(`[上品] 8.1 国家开关总数: ${totalSwitches}`);

  let openedCount = 0;
  for (let swIdx = 0; swIdx < totalSwitches; swIdx++) {
    const swPos = await page.evaluate((idx) => {
      for (const t of document.querySelectorAll('.jx-table')) {
        if (!(t.textContent || '').includes('店铺名称')) continue;
        const switches = t.querySelectorAll('.jx-switch');
        if (idx >= switches.length) return null;
        const sw = switches[idx];
        if (sw.classList.contains('is-checked')) return { skip: true };
        sw.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = sw.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      return null;
    }, swIdx);
    if (!swPos || swPos.skip) continue;
    console.log(`[上品] 8.1 开关${swIdx} 坐标: (${swPos.x}, ${swPos.y})`);
    if (swPos.y < 0 || swPos.y > 900) {
      console.log(`[上品] 8.1 ⚠️ 开关${swIdx} y=${swPos.y} 不在视口内！`);
    }
    await page.mouse.click(swPos.x, swPos.y);
    openedCount++;
    await sleep(400);
  }
  if (openedCount > 0) {
    console.log(`[上品] 8.1 已开启 ${openedCount} 个开关`);
    await sleep(3000);
  }

  await page.screenshot({ path: 'debug-listing-step8-area.png' }).catch(() => {});

  // 设置每个国家的库存（失败直接报错，不吞异常）
  await setCountryStock99(page, stock);

  await page.screenshot({ path: 'debug-listing-step8-final.png' }).catch(() => {});
  console.log('[上品] 步骤8 ✓ 完成');
}

module.exports = step8Countries;
module.exports.setCountryStock99 = setCountryStock99;
