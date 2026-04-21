/**
 * 步骤9：保存并同步到其他店铺
 * 点按钮 → 同步弹窗 → 两个"全选" → 确定
 */
const { sleep, progress, dismissSuccessDialogs, checkForSuccess } = require('./helpers');
const { assertDialogOpen } = require('../verifyHelpers');

async function step9SyncShops(page) {
  progress(8, '保存并同步到其他店铺...');
  console.log('[上品] 步骤9: 保存并同步');

  // 编辑面板必须打开
  const editorOpen = await page.evaluate(() => !!document.querySelector('.collect-box-editor'));
  if (!editorOpen) throw new Error('步骤9-编辑面板已关闭');

  // ── 9.1 点"保存并同步到其他店铺" ──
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

  // ── 9.2 同步弹窗 ──
  await assertDialogOpen(page, '同步', '步骤9-同步弹窗');

  const syncLocate = await page.evaluate(() => {
    let syncDialog = null;
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (!text.includes('同步产品信息') && !text.includes('同步到')) continue;
      if (d.querySelector('.jx-tree')) continue;
      const rect = d.getBoundingClientRect();
      if (rect.y < 0 || rect.width < 200) continue;
      syncDialog = d;
    }
    if (!syncDialog) return { error: 'sync-dialog-not-found' };

    // 约定6：精确文字 === "全选"
    const checkboxPositions = [];
    for (const el of syncDialog.querySelectorAll('label, span, div')) {
      const ownText = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent.trim())
        .join('').trim();
      if (ownText !== '全选') continue;
      const host = el.closest('label.jx-checkbox, label.el-checkbox, label');
      if (!host) continue;
      const r = host.getBoundingClientRect();
      if (r.y < 0 || r.x < 0 || r.width < 10) continue;
      checkboxPositions.push({
        x: Math.round(r.x + 10),
        y: Math.round(r.y + r.height / 2),
        checked: host.classList.contains('is-checked')
      });
    }

    let okPos = null;
    const footer = syncDialog.querySelector('.el-dialog__footer, .jx-dialog__footer');
    for (const b of (footer || syncDialog).querySelectorAll('button')) {
      if ((b.textContent || '').trim() !== '确定') continue;
      if (b.offsetParent === null || b.disabled) continue;
      const r = b.getBoundingClientRect();
      if (r.y < 0) continue;
      okPos = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      break;
    }

    return { checkboxPositions, okPos };
  });
  console.log('[上品] 9.2 同步弹窗定位:', JSON.stringify(syncLocate));
  if (syncLocate.error) throw new Error('步骤9-同步弹窗定位失败: ' + syncLocate.error);

  // 点每个全选 checkbox
  for (let k = 0; k < syncLocate.checkboxPositions.length; k++) {
    const cb = syncLocate.checkboxPositions[k];
    if (cb.checked) {
      console.log(`[上品] 9.2 全选[${k + 1}]已选中`);
      continue;
    }
    await page.mouse.click(cb.x, cb.y);
    await sleep(500);
    console.log(`[上品] 9.2 全选[${k + 1}] 点击`);
  }
  await sleep(1000);
  await page.screenshot({ path: 'debug-listing-step9-2-after-select-all.png' }).catch(() => {});

  // 点确定
  if (!syncLocate.okPos) throw new Error('步骤9-"确定"按钮未找到');
  await page.mouse.click(syncLocate.okPos.x, syncLocate.okPos.y);
  console.log('[上品] 9.2 同步确定');
  await sleep(6000);
  await page.screenshot({ path: 'debug-listing-step9-3-after-confirm.png' }).catch(() => {});

  const step9Success = await checkForSuccess(page);
  if (step9Success) console.log('[上品] 步骤9成功提示:', step9Success);

  await dismissSuccessDialogs(page);
  await sleep(1000);
  await page.screenshot({ path: 'debug-listing-step9-4-done.png' }).catch(() => {});
  console.log('[上品] 步骤9 ✓ 完成');
}

module.exports = step9SyncShops;
