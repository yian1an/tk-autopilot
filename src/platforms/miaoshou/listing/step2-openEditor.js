/**
 * 步骤2：打开编辑面板
 * 滚动到商品行 → 点"编辑"按钮 → 等待面板渲染 → 关闭干扰弹窗
 */
const { sleep, progress, scrollToProduct, closeGuidePopup, safeClick } = require('./helpers');

// 定位编辑按钮：先滚动商品行到可见区域，再返回按钮坐标
async function locateEditBtn(page, productIndex) {
  await scrollToProduct(page, productIndex);

  return page.evaluate((idx) => {
    const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
    if (idx >= views.length) return { error: 'view-out-of-range', total: views.length };
    const row = views[idx];
    for (const b of row.querySelectorAll('button, a')) {
      if ((b.textContent || '').trim() !== '编辑') continue;
      const r = b.getBoundingClientRect();
      if (r.y < 0 || r.x < 0 || r.width < 5) continue;
      return {
        x: Math.round(r.x + r.width / 2),
        y: Math.round(r.y + r.height / 2),
        title: (row.textContent || '').trim().slice(0, 60)
      };
    }
    return { error: 'no-edit-btn' };
  }, productIndex);
}

// 检查编辑面板是否已打开，同时关闭干扰弹窗
async function checkEditorOpen(page) {
  return page.evaluate(() => {
    const editor = document.querySelector('.collect-box-editor');
    let panelOpen = false;
    if (editor) {
      const rect = editor.getBoundingClientRect();
      panelOpen = rect.width > 500 && rect.height > 300;
    }

    // 关闭"选择编辑站点"弹窗
    for (const d of document.querySelectorAll('.el-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if ((d.textContent || '').includes('选择编辑站点')) {
        for (const b of d.querySelectorAll('button')) {
          if ((b.textContent || '').trim() === '取消') { b.click(); break; }
        }
      }
    }

    // 关闭广告弹窗
    for (const el of document.querySelectorAll('.el-dialog, .jx-dialog, [class*="ad-"], [class*="banner"], [class*="notice"]')) {
      if (getComputedStyle(el).display === 'none') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 800 || rect.height > 600) continue;
      if (el.querySelector('.scroll-menu-nav') || el.querySelector('.collect-box-editor')) continue;
      const closeBtn = el.querySelector('.el-dialog__headerbtn, .close-btn, [class*="close"]');
      if (closeBtn) { closeBtn.click(); break; }
    }

    return panelOpen;
  });
}

async function step2OpenEditor(page, productIndex) {
  progress(2, '打开编辑面板...');
  console.log('[上品] 步骤2: 打开编辑, productIndex=' + productIndex);

  // ── 2.0 前置：确保商品已选中 ──
  const stillChecked = await page.evaluate((idx) => {
    const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
    const cb = views[idx]?.querySelector('.jx-checkbox');
    return cb?.classList.contains('is-checked') || false;
  }, productIndex);
  if (!stillChecked) {
    console.log('[上品] 2.0 重新选中商品');
    await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      const cb = views[idx]?.querySelector('.jx-checkbox');
      if (cb && !cb.classList.contains('is-checked')) cb.click();
    }, productIndex);
    await sleep(500);
  }

  // ── 2.1 滚动到商品行 + 点击"编辑"按钮 ──
  const editBtnPos = await locateEditBtn(page, productIndex);
  if (editBtnPos.error) {
    await page.screenshot({ path: 'debug-listing-step2-error-locate.png' }).catch(() => {});
    throw new Error('步骤2-编辑按钮未找到: ' + editBtnPos.error);
  }
  console.log('[上品] 2.1 编辑按钮定位:', JSON.stringify(editBtnPos));
  await safeClick(page, editBtnPos.x, editBtnPos.y, '编辑');
  await page.screenshot({ path: 'debug-listing-step2-clicked.png' }).catch(() => {});

  // ── 2.2 等待编辑面板打开（轮询，最多30秒） ──
  // 轮询过程中检测新手指南弹窗：若弹窗拦截了编辑按钮点击，关闭后需重新点击
  console.log('[上品] 2.2 等待编辑面板打开...');
  let editorOpen = false;
  const waitStart = Date.now();
  while (Date.now() - waitStart < 30000) {
    // 1. 检查编辑面板
    if (await checkEditorOpen(page)) { editorOpen = true; break; }
    // 2. 检查新手指南弹窗 — 关闭后重新点击编辑按钮
    const guideVisible = await page.evaluate(() => !!document.querySelector('.novice-guide-dialog'));
    if (guideVisible) {
      await closeGuidePopup(page);
      console.log('[上品] 2.2 新手指南已关闭，重新点击编辑按钮');
      const retryPos = await locateEditBtn(page, productIndex);
      if (!retryPos.error) {
        await safeClick(page, retryPos.x, retryPos.y, '编辑');
        console.log('[上品] 2.2 编辑按钮已重新点击:', JSON.stringify(retryPos));
      }
    }
    await sleep(500);
  }

  if (!editorOpen) {
    await page.screenshot({ path: 'debug-listing-step2-error.png' }).catch(() => {});
    throw new Error('步骤2-编辑面板30秒后仍未打开');
  }
  console.log('[上品] 2.2 编辑面板已打开 ✓');

  // ── 2.3 等待内容渲染（Tab导航+产品标题） ──
  console.log('[上品] 2.3 等待编辑面板内容渲染...');
  let editorContentReady = false;
  const edStart = Date.now();
  while (Date.now() - edStart < 30000) {
    const st = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return null;
      const hasTabs = editor.querySelectorAll('.scroll-menu-nav__item').length >= 3;
      const hasTitleInput = !!editor.querySelector('.jx-form-item input[value]');
      const hasLoading = !!editor.querySelector('.el-loading-mask, .jx-loading, .is-loading');
      return { hasTabs, hasTitleInput, hasLoading };
    });
    if (st && st.hasTabs && !st.hasLoading) {
      editorContentReady = true;
      console.log('[上品] 2.3 编辑面板已渲染:', JSON.stringify(st));
      break;
    }
    await sleep(1500);
  }
  if (!editorContentReady) {
    await page.screenshot({ path: 'debug-listing-step2-error-not-ready.png' }).catch(() => {});
    throw new Error('步骤2-编辑面板内容30秒后仍未就绪');
  }
  await sleep(1000);

  await page.screenshot({ path: 'debug-listing-step2-final.png' }).catch(() => {});
  console.log('[上品] 步骤2 ✓ 完成');
}

module.exports = step2OpenEditor;
