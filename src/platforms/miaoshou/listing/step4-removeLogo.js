/**
 * 步骤4：消除水印（Logo消除）
 * 4a: 描述图消除水印 — 暂跳过（"批量翻译/处理图片"按钮待定位）
 * 4b: SKU图消除水印（销售属性Tab → 全选 → 消除水印 → 智能消除弹窗）
 * 4c: 主图消除水印（产品图片Tab → 全选 → 消除水印 → 智能消除弹窗）
 */
const { sleep, progress, clickTab, dismissSuccessDialogs } = require('./helpers');

// 默认智能消除弹窗要勾选的 checkbox 文字
const DEFAULT_WATERMARK_OPTIONS = ['去除水印', '去除logo'];

async function step4RemoveLogo(page, params = {}) {
  const watermarkOptions = Array.isArray(params.watermarkOptions) && params.watermarkOptions.length > 0
    ? params.watermarkOptions
    : DEFAULT_WATERMARK_OPTIONS;
  progress(4, '消除水印...');
  console.log('[上品] 步骤4: 消除水印 options=', JSON.stringify(watermarkOptions));

  await step4a_descWatermark(page, watermarkOptions);
  await step4b_skuWatermark(page, watermarkOptions);
  await step4c_mainImageWatermark(page, watermarkOptions);

  await page.screenshot({ path: 'debug-listing-step4-done.png' }).catch(() => {});
  console.log('[上品] 步骤4 ✓ 完成');
}

// ── 通用：处理"智能消除"弹窗 → 勾选选项 → 开始消除 → 等待完成 ──
// 弹窗容器：通过 span.jx-dialog__title 文字="智能消除" 向上找 .jx-dialog
// checkbox：label.jx-checkbox.pro-checkbox，文字在 span.jx-checkbox__label
// targets: 要勾选的 checkbox 文字数组（可能是 ['去除水印', '去除logo'] 或用户自定义）
async function handleSmartRemovalDialog(page, label, targets = DEFAULT_WATERMARK_OPTIONS) {
  // 1. 等待"智能消除"弹窗出现（最多8秒）
  let dialogFound = false;
  for (let wait = 0; wait < 16; wait++) {
    dialogFound = await page.evaluate(() => {
      for (const title of document.querySelectorAll('span.jx-dialog__title')) {
        if ((title.textContent || '').trim() === '智能消除') {
          const r = title.getBoundingClientRect();
          if (r.width > 0) return true;
        }
      }
      return false;
    });
    if (dialogFound) break;
    await sleep(500);
  }
  if (!dialogFound) {
    await page.screenshot({ path: `debug-listing-${label}-no-dialog.png` }).catch(() => {});
    throw new Error(`${label}-点击消除水印后未弹出智能消除弹窗`);
  }
  console.log(`[上品] ${label}: 智能消除弹窗已打开`);
  await page.screenshot({ path: `debug-listing-${label}-dialog.png` }).catch(() => {});

  // 2. 勾选传入的 targets（默认"去除水印"+"去除logo"）
  for (const targetText of targets) {
    const cbInfo = await page.evaluate((txt) => {
      // 通过 span.jx-checkbox__label 的文字定位
      for (const span of document.querySelectorAll('span.jx-checkbox__label')) {
        if (!(span.textContent || '').trim().includes(txt)) continue;
        const lab = span.closest('label.jx-checkbox');
        if (!lab) continue;
        const checked = lab.classList.contains('is-checked');
        if (checked) return { alreadyChecked: true };
        const r = lab.getBoundingClientRect();
        if (r.width < 5) continue;
        return { x: Math.round(r.x + 10), y: Math.round(r.y + r.height / 2) };
      }
      return { error: 'not-found' };
    }, targetText);

    if (cbInfo.alreadyChecked) {
      console.log(`[上品] ${label}: "${targetText}" 已勾选`);
    } else if (cbInfo.error) {
      console.log(`[上品] ${label}: 未找到 "${targetText}" checkbox`);
    } else {
      await page.mouse.click(cbInfo.x, cbInfo.y);
      await sleep(500);
      // 验证勾选成功
      const verified = await page.evaluate((txt) => {
        for (const span of document.querySelectorAll('span.jx-checkbox__label')) {
          if (!(span.textContent || '').trim().includes(txt)) continue;
          const lab = span.closest('label.jx-checkbox');
          return lab ? lab.classList.contains('is-checked') : false;
        }
        return false;
      }, targetText);
      if (verified) {
        console.log(`[上品] ${label}: 已勾选 "${targetText}" ✓`);
      } else {
        console.log(`[上品] ${label}: ⚠️ "${targetText}" 勾选验证失败`);
      }
    }
  }
  await sleep(300);

  // 3. 点击"开始消除"按钮（通过title向上找dialog容器，在容器内找按钮）
  const startBtnPos = await page.evaluate(() => {
    for (const title of document.querySelectorAll('span.jx-dialog__title')) {
      if ((title.textContent || '').trim() !== '智能消除') continue;
      const dialog = title.closest('.jx-dialog, .el-dialog, [role="dialog"]');
      if (!dialog) continue;
      for (const b of dialog.querySelectorAll('button')) {
        const text = (b.textContent || '').trim();
        if (text.includes('开始消除')) {
          const r = b.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: text.slice(0, 30) };
        }
      }
    }
    return null;
  });

  if (!startBtnPos) {
    await page.screenshot({ path: `debug-listing-${label}-no-start-btn.png` }).catch(() => {});
    throw new Error(`${label}-智能消除弹窗中未找到"开始消除"按钮`);
  }

  await page.mouse.click(startBtnPos.x, startBtnPos.y);
  console.log(`[上品] ${label}: 已点击"${startBtnPos.text}"`);
  await sleep(2000);

  // 4. 轮询等待"消除结果预览"弹窗出现（最多120秒）
  console.log(`[上品] ${label}: 等待消除处理...`);
  for (let wait = 0; wait < 60; wait++) {
    await sleep(2000);
    const elapsed = (wait + 1) * 2;

    const status = await page.evaluate(() => {
      // 检查"消除结果预览"弹窗
      for (const title of document.querySelectorAll('span.jx-dialog__title')) {
        const t = (title.textContent || '').trim();
        if (t === '消除结果预览' && title.getBoundingClientRect().width > 0) {
          return { status: 'preview' };
        }
      }

      // 检查积分不足
      for (const d of document.querySelectorAll('.el-message-box, .el-dialog, .jx-dialog')) {
        if (getComputedStyle(d).display === 'none') continue;
        const text = (d.textContent || '').trim();
        const titleEl = d.querySelector('span.jx-dialog__title');
        if (titleEl && (titleEl.textContent || '').trim() === '智能消除') continue;
        if (text.includes('积分不足') || text.includes('余额不足')) {
          for (const b of d.querySelectorAll('button')) {
            const bt = (b.textContent || '').trim();
            if (bt === '关闭' || bt === '确定' || bt === '知道了' || bt === '取消') {
              const r = b.getBoundingClientRect();
              return { status: 'no-credits', closeX: Math.round(r.x + r.width / 2), closeY: Math.round(r.y + r.height / 2), text: text.slice(0, 60) };
            }
          }
        }
      }

      // 智能消除弹窗还在 = 仍在处理
      for (const title of document.querySelectorAll('span.jx-dialog__title')) {
        if ((title.textContent || '').trim() === '智能消除' && title.getBoundingClientRect().width > 0) {
          return { status: 'processing' };
        }
      }

      // 什么弹窗都没有
      return { status: 'idle' };
    });

    if (status.status === 'preview') {
      console.log(`[上品] ${label}: "消除结果预览"弹窗已出现`);
      break;
    }
    if (status.status === 'no-credits') {
      console.log(`[上品] ${label}: 积分不足:`, status.text);
      if (status.closeX) { await page.mouse.click(status.closeX, status.closeY); await sleep(1000); }
      throw new Error(`${label}-积分不足，无法消除水印`);
    }
    if (status.status === 'processing') {
      if (elapsed % 10 === 0) console.log(`[上品] ${label}: 等待消除处理...${elapsed}s`);
    }
    if (status.status === 'idle') {
      if (elapsed % 10 === 0) console.log(`[上品] ${label}: 等待消除处理...${elapsed}s`);
      if (wait > 5) {
        // 弹窗都消失了但没看到预览，可能已经静默完成
        console.log(`[上品] ${label}: 弹窗已关闭，处理可能已完成`);
        return;
      }
    }

    if (wait === 59) {
      await page.screenshot({ path: `debug-listing-${label}-timeout.png` }).catch(() => {});
      throw new Error(`${label}-等待消除结果预览120秒超时`);
    }
  }

  // 5. 点击"确认并保存"
  await page.screenshot({ path: `debug-listing-${label}-preview.png` }).catch(() => {});
  const confirmSavePos = await page.evaluate(() => {
    for (const title of document.querySelectorAll('span.jx-dialog__title')) {
      if ((title.textContent || '').trim() !== '消除结果预览') continue;
      const dialog = title.closest('.jx-dialog, .el-dialog, [role="dialog"]');
      if (!dialog) continue;
      for (const b of dialog.querySelectorAll('button')) {
        const text = (b.textContent || '').trim();
        if (text.includes('确认并保存') || text.includes('确认保存')) {
          const r = b.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: text.slice(0, 20) };
        }
      }
      // 兜底：footer 中的确定/确认按钮
      for (const b of dialog.querySelectorAll('button')) {
        const text = (b.textContent || '').trim();
        if (text === '确定' || text === '确认') {
          const r = b.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text };
        }
      }
    }
    return null;
  });

  if (!confirmSavePos) {
    await page.screenshot({ path: `debug-listing-${label}-no-confirm-save.png` }).catch(() => {});
    throw new Error(`${label}-消除结果预览弹窗中未找到"确认并保存"按钮`);
  }

  await page.mouse.click(confirmSavePos.x, confirmSavePos.y);
  console.log(`[上品] ${label}: 已点击"${confirmSavePos.text}"`);
  await sleep(3000);

  // 6. 等待预览弹窗关闭
  for (let wait = 0; wait < 10; wait++) {
    const stillOpen = await page.evaluate(() => {
      for (const title of document.querySelectorAll('span.jx-dialog__title')) {
        if ((title.textContent || '').trim() === '消除结果预览' && title.getBoundingClientRect().width > 0) return true;
      }
      return false;
    });
    if (!stillOpen) break;
    await sleep(1000);
  }

  // 关闭可能出现的成功提示弹窗
  await dismissSuccessDialogs(page);
  await sleep(500);
  console.log(`[上品] ${label}: 消除完成 ✓`);
}

// ── 4a: 描述图消除水印 ──
async function step4a_descWatermark(page, watermarkOptions = DEFAULT_WATERMARK_OPTIONS) {
  console.log('[上品] 4a: 描述图消除水印');

  // 1. 点击"基本信息"Tab
  await clickTab(page, '基本信息');
  await sleep(2000);

  // 2. 找"批量翻译/处理图片"按钮（button 文字匹配）
  const batchBtnPos = await page.evaluate(() => {
    for (const b of document.querySelectorAll('button')) {
      if (!(b.textContent || '').trim().includes('批量翻译')) continue;
      const r = b.getBoundingClientRect();
      if (r.width > 0 && r.y > 0 && !b.disabled) {
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: (b.textContent || '').trim().slice(0, 30) };
      }
    }
    return null;
  });

  if (!batchBtnPos) {
    console.log('[上品] 4a: 未找到"批量翻译/处理图片"按钮，跳过');
    return;
  }

  console.log(`[上品] 4a: 按钮坐标=(${batchBtnPos.x}, ${batchBtnPos.y}), 文字="${batchBtnPos.text}"`);
  await page.mouse.click(batchBtnPos.x, batchBtnPos.y);
  console.log('[上品] 4a: 已点击"批量翻译/处理图片"');

  // 3. 轮询等待弹窗出现（最多10秒）
  let batchDialogOpen = false;
  for (let wait = 0; wait < 20; wait++) {
    await sleep(500);
    batchDialogOpen = await page.evaluate(() => {
      for (const title of document.querySelectorAll('span.jx-dialog__title')) {
        const t = (title.textContent || '').trim();
        if ((t.includes('批量翻译') || t.includes('处理图片')) && title.getBoundingClientRect().width > 0) return true;
      }
      return false;
    });
    if (batchDialogOpen) break;
  }
  if (!batchDialogOpen) {
    console.log('[上品] 4a: "批量翻译/处理图片"弹窗未打开，跳过');
    await page.screenshot({ path: 'debug-listing-step4a-no-batch-dialog.png' }).catch(() => {});
    return;
  }
  await page.screenshot({ path: 'debug-listing-step4a-batch-dialog.png' }).catch(() => {});

  // 4. 检查弹窗内是否有图片，没有就跳过
  const hasImages = await page.evaluate(() => {
    for (const title of document.querySelectorAll('span.jx-dialog__title')) {
      const t = (title.textContent || '').trim();
      if (!(t.includes('批量翻译') || t.includes('处理图片'))) continue;
      const dialog = title.closest('.jx-dialog, .el-dialog, [role="dialog"]');
      if (!dialog) continue;
      const imgs = dialog.querySelectorAll('img');
      return imgs.length > 0;
    }
    return false;
  });
  if (!hasImages) {
    console.log('[上品] 4a: 描述区域无图片，跳过消除水印');
    // 关闭弹窗
    const closeBtn = await page.evaluate(() => {
      for (const title of document.querySelectorAll('span.jx-dialog__title')) {
        const t = (title.textContent || '').trim();
        if (!(t.includes('批量翻译') || t.includes('处理图片'))) continue;
        const dialog = title.closest('.jx-dialog, .el-dialog, [role="dialog"]');
        if (!dialog) continue;
        const btn = dialog.querySelector('.jx-dialog__headerbtn, .el-dialog__headerbtn');
        if (btn) {
          const r = btn.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return null;
    });
    if (closeBtn) { await page.mouse.click(closeBtn.x, closeBtn.y); await sleep(1000); }
    return;
  }

  // 5. 在弹窗内找并点击"消除水印"按钮
  const watermarkBtnPos = await page.evaluate(() => {
    for (const title of document.querySelectorAll('span.jx-dialog__title')) {
      const t = (title.textContent || '').trim();
      if (!(t.includes('批量翻译') || t.includes('处理图片'))) continue;
      const dialog = title.closest('.jx-dialog, .el-dialog, [role="dialog"]');
      if (!dialog) continue;
      for (const b of dialog.querySelectorAll('button, a, span')) {
        const text = (b.textContent || '').trim();
        const cls = b.className?.toString() || '';
        if (!(text.includes('消除水印') || cls.includes('elimination'))) continue;
        const r = b.getBoundingClientRect();
        if (r.width < 5) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: text.slice(0, 20) };
      }
    }
    return null;
  });

  if (!watermarkBtnPos) {
    console.log('[上品] 4a: 弹窗内未找到"消除水印"按钮，跳过');
    await page.screenshot({ path: 'debug-listing-step4a-no-watermark-btn.png' }).catch(() => {});
    return;
  }

  await page.mouse.click(watermarkBtnPos.x, watermarkBtnPos.y);
  console.log('[上品] 4a: 已点击弹窗内"消除水印"');
  await sleep(1000);

  // 6-10. 复用智能消除弹窗处理（勾选 → 开始消除 → 等待预览 → 确认并保存）
  await handleSmartRemovalDialog(page, '4a', watermarkOptions);

  // 11. 回到"批量翻译/处理图片"弹窗，点击"保存"
  await sleep(2000);
  const saveBtnPos = await page.evaluate(() => {
    for (const title of document.querySelectorAll('span.jx-dialog__title')) {
      const t = (title.textContent || '').trim();
      if (!(t.includes('批量翻译') || t.includes('处理图片'))) continue;
      const dialog = title.closest('.jx-dialog, .el-dialog, [role="dialog"]');
      if (!dialog) continue;
      // 找 footer 内的"保存"按钮
      for (const b of dialog.querySelectorAll('button')) {
        const text = (b.textContent || '').trim();
        if (text === '保存' || text === '确定保存') {
          const r = b.getBoundingClientRect();
          if (r.width < 5) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text };
        }
      }
    }
    return null;
  });

  if (saveBtnPos) {
    await page.mouse.click(saveBtnPos.x, saveBtnPos.y);
    console.log(`[上品] 4a: 已点击"${saveBtnPos.text}"`);
    await sleep(3000);

    // 等待弹窗关闭
    for (let wait = 0; wait < 10; wait++) {
      const stillOpen = await page.evaluate(() => {
        for (const title of document.querySelectorAll('span.jx-dialog__title')) {
          const t = (title.textContent || '').trim();
          if ((t.includes('批量翻译') || t.includes('处理图片')) && title.getBoundingClientRect().width > 0) return true;
        }
        return false;
      });
      if (!stillOpen) break;
      await sleep(1000);
    }
  } else {
    console.log('[上品] 4a: 未找到"保存"按钮，尝试关闭弹窗');
    // 点右上角 × 关闭
    const closeBtn = await page.evaluate(() => {
      for (const title of document.querySelectorAll('span.jx-dialog__title')) {
        const t = (title.textContent || '').trim();
        if (!(t.includes('批量翻译') || t.includes('处理图片'))) continue;
        const dialog = title.closest('.jx-dialog, .el-dialog, [role="dialog"]');
        if (!dialog) continue;
        const btn = dialog.querySelector('.jx-dialog__headerbtn, .el-dialog__headerbtn');
        if (btn) {
          const r = btn.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return null;
    });
    if (closeBtn) { await page.mouse.click(closeBtn.x, closeBtn.y); await sleep(1000); }
  }

  await dismissSuccessDialogs(page);
  await page.screenshot({ path: 'debug-listing-step4a-done.png' }).catch(() => {});
  console.log('[上品] 4a: 描述图消除水印 ✓');
}

// ── 4b: SKU图消除水印 ──
async function step4b_skuWatermark(page, watermarkOptions = DEFAULT_WATERMARK_OPTIONS) {
  console.log('[上品] 4b: SKU图消除水印');

  // 1. 点击"销售属性"Tab
  await clickTab(page, '销售属性');
  await sleep(2000);

  // 2. 滚动到 SKU 图片区域
  const skuAreaFound = await page.evaluate(() => {
    const area = document.querySelector('.sku-picture-list');
    if (!area) return false;
    area.scrollIntoView({ block: 'center', behavior: 'instant' });
    return true;
  });
  if (!skuAreaFound) {
    console.log('[上品] 4b: 未找到SKU图片区域(.sku-picture-list)，跳过');
    return;
  }
  await sleep(1000);

  // 3. 点击"全选"checkbox
  const selectAllPos = await page.evaluate(() => {
    const header = document.querySelector('.sku-picture-header');
    if (!header) return { error: 'no-sku-picture-header' };
    const cb = header.querySelector('.jx-checkbox, .el-checkbox');
    if (!cb) return { error: 'no-checkbox-in-header' };
    cb.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = cb.getBoundingClientRect();
    return { x: Math.round(r.x + 10), y: Math.round(r.y + r.height / 2), checked: cb.classList.contains('is-checked') };
  });
  if (selectAllPos.error) {
    console.log('[上品] 4b: SKU全选定位失败:', selectAllPos.error);
    return;
  }
  if (!selectAllPos.checked) {
    await page.mouse.click(selectAllPos.x, selectAllPos.y);
    console.log('[上品] 4b: 已点击全选');
    await sleep(500);
  } else {
    console.log('[上品] 4b: 全选已是选中状态');
  }

  // 4. 等待"消除水印"按钮变为 enabled
  let watermarkBtnPos = null;
  for (let wait = 0; wait < 10; wait++) {
    watermarkBtnPos = await page.evaluate(() => {
      const header = document.querySelector('.sku-picture-header');
      const searchIn = header || document.querySelector('.sku-picture-list') || document;
      for (const b of searchIn.querySelectorAll('button, a, span')) {
        const cls = b.className?.toString() || '';
        const text = (b.textContent || '').trim();
        if (!(cls.includes('J_intelligentEliminationBtn') || text.includes('消除水印'))) continue;
        const disabled = b.disabled || b.classList.contains('is-disabled') || b.getAttribute('aria-disabled') === 'true';
        if (disabled) return { disabled: true };
        b.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = b.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: text.slice(0, 20) };
      }
      return { error: 'not-found' };
    });
    if (watermarkBtnPos && !watermarkBtnPos.disabled && !watermarkBtnPos.error) break;
    if (watermarkBtnPos?.error) break;
    await sleep(500);
  }

  if (!watermarkBtnPos || watermarkBtnPos.error) {
    console.log('[上品] 4b: 未找到"消除水印"按钮，跳过');
    return;
  }
  if (watermarkBtnPos.disabled) {
    console.log('[上品] 4b: "消除水印"按钮仍为disabled，跳过');
    await page.screenshot({ path: 'debug-listing-step4b-btn-disabled.png' }).catch(() => {});
    return;
  }

  // 5. 点击"消除水印" → 弹出智能消除弹窗
  await page.mouse.click(watermarkBtnPos.x, watermarkBtnPos.y);
  console.log('[上品] 4b: 已点击"消除水印"');
  await sleep(1000);

  // 6. 处理智能消除弹窗 → 等待完成
  await handleSmartRemovalDialog(page, '4b', watermarkOptions);

  await page.screenshot({ path: 'debug-listing-step4b-done.png' }).catch(() => {});
  console.log('[上品] 4b: SKU图消除水印 ✓');
}

// ── 4c: 主图消除水印 ──
async function step4c_mainImageWatermark(page, watermarkOptions = DEFAULT_WATERMARK_OPTIONS) {
  console.log('[上品] 4c: 主图消除水印');

  // 1. 点击"产品图片"Tab
  await clickTab(page, '产品图片');
  await sleep(2000);

  // 2. 全选图片：先在 header 内找 checkbox，找不到就找 .select-all-checkbox 或"选中前"文字
  const selectAllPos = await page.evaluate(() => {
    // 方式1：header 内的 checkbox
    const header = document.querySelector('.product-pucture-header, .product-picture-header');
    if (header) {
      const cb = header.querySelector('.jx-checkbox, .el-checkbox');
      if (cb) {
        cb.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = cb.getBoundingClientRect();
        return { x: Math.round(r.x + 10), y: Math.round(r.y + r.height / 2), checked: cb.classList.contains('is-checked') };
      }
    }
    // 方式2：.select-all-checkbox
    const selectAllCb = document.querySelector('label.select-all-checkbox');
    if (selectAllCb) {
      selectAllCb.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = selectAllCb.getBoundingClientRect();
      return { x: Math.round(r.x + 10), y: Math.round(r.y + r.height / 2), checked: selectAllCb.classList.contains('is-checked') };
    }
    // 方式3：包含"选中前"文字的 label.jx-checkbox
    for (const lab of document.querySelectorAll('label.jx-checkbox')) {
      const text = (lab.textContent || '').trim();
      if (text.includes('选中前') || text.includes('全选')) {
        lab.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = lab.getBoundingClientRect();
        if (r.width > 0) return { x: Math.round(r.x + 10), y: Math.round(r.y + r.height / 2), checked: lab.classList.contains('is-checked') };
      }
    }
    return { error: 'no-select-all-found' };
  });

  if (selectAllPos.error) {
    console.log('[上品] 4c: 主图全选定位失败:', selectAllPos.error);
    await page.screenshot({ path: 'debug-listing-step4c-no-selectall.png' }).catch(() => {});
    return;
  }
  if (!selectAllPos.checked) {
    await page.mouse.click(selectAllPos.x, selectAllPos.y);
    console.log('[上品] 4c: 已点击全选');
    await sleep(500);
  } else {
    console.log('[上品] 4c: 全选已是选中状态');
  }

  // 3. 找"消除水印"按钮（在 .product-pucture-header .operation-bar 内，class 含 intelligent-elimination-btn）
  let watermarkBtnPos = null;
  for (let wait = 0; wait < 10; wait++) {
    watermarkBtnPos = await page.evaluate(() => {
      // 优先在 header 的 operation-bar 内找
      const header = document.querySelector('.product-pucture-header, .product-picture-header');
      const searchAreas = [
        header?.querySelector('.operation-bar'),
        header,
        document.querySelector('.product-picture-list, .product-pucture-list'),
      ].filter(Boolean);
      for (const area of searchAreas) {
        for (const b of area.querySelectorAll('button, a, span')) {
          const cls = b.className?.toString() || '';
          const text = (b.textContent || '').trim();
          if (!(cls.includes('intelligent-elimination-btn') || cls.includes('J_intelligentEliminationBtn') || text.includes('消除水印'))) continue;
          const disabled = b.disabled || b.classList.contains('is-disabled') || b.getAttribute('aria-disabled') === 'true';
          if (disabled) return { disabled: true };
          b.scrollIntoView({ block: 'center', behavior: 'instant' });
          const r = b.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: text.slice(0, 20) };
        }
      }
      return { error: 'not-found' };
    });
    if (watermarkBtnPos && !watermarkBtnPos.disabled && !watermarkBtnPos.error) break;
    if (watermarkBtnPos?.error) break;
    await sleep(500);
  }

  if (!watermarkBtnPos || watermarkBtnPos.error) {
    console.log('[上品] 4c: 未找到"消除水印"按钮，跳过');
    return;
  }
  if (watermarkBtnPos.disabled) {
    console.log('[上品] 4c: "消除水印"按钮仍为disabled，跳过');
    await page.screenshot({ path: 'debug-listing-step4c-btn-disabled.png' }).catch(() => {});
    return;
  }

  // 4. 点击"消除水印" → 弹出智能消除弹窗
  await page.mouse.click(watermarkBtnPos.x, watermarkBtnPos.y);
  console.log('[上品] 4c: 已点击"消除水印"');
  await sleep(1000);

  // 5. 处理智能消除弹窗 → 等待完成
  await handleSmartRemovalDialog(page, '4c', watermarkOptions);

  await page.screenshot({ path: 'debug-listing-step4c-done.png' }).catch(() => {});
  console.log('[上品] 4c: 主图消除水印 ✓');
}

module.exports = step4RemoveLogo;
