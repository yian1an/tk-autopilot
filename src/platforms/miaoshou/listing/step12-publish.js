/**
 * 步骤11-12：关闭编辑面板 + 批量发布
 * 11: 关闭编辑面板 → 处理"未保存修改"警告
 * 12: 选中商品 → 批量发布 → 确认发布 → 关闭结果
 */
const { sleep, progress, dismissSuccessDialogs, scrollToProduct } = require('./helpers');
const { findErrorToast, findSuccessToast, assertDialogOpen, visualCheck } = require('../verifyHelpers');
const progressManager = require('../../../shared/progressManager');

async function step11CloseEditor(page) {
  progress(10, '关闭编辑面板...');
  console.log('[上品] 步骤11: 关闭编辑面板');

  // 优先尝试右上角"×"关闭（流程文档方式）
  const closeBtnPos = await page.evaluate(() => {
    // 找主编辑面板的关闭按钮（右上角×）
    for (const d of document.querySelectorAll('.jx-overlay-dialog, .jx-dialog')) {
      const cls = d.className?.toString() || '';
      if (!cls.includes('collect-box-editor-dialog') && !cls.includes('base-item-edit-dialog')) continue;
      const closeBtn = d.querySelector('.jx-dialog__headerbtn, .jx-overlay-dialog__headerbtn');
      if (closeBtn) {
        const r = closeBtn.getBoundingClientRect();
        if (r.y >= 0 && r.width > 5) {
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), type: 'x-btn' };
        }
      }
    }
    // 兜底：footer "取消"
    const footer = document.querySelector('.collect-box-editor-footer');
    if (footer) {
      for (const b of footer.querySelectorAll('button')) {
        if ((b.textContent || '').trim() !== '取消') continue;
        if (b.offsetParent === null) continue;
        const r = b.getBoundingClientRect();
        if (r.y < 0) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), type: 'cancel-btn' };
      }
    }
    return null;
  });

  if (!closeBtnPos) {
    await page.screenshot({ path: 'debug-listing-step11-error-no-close.png' }).catch(() => {});
    throw new Error('步骤11-编辑面板关闭按钮未找到');
  }
  await page.mouse.click(closeBtnPos.x, closeBtnPos.y);
  console.log('[上品] 步骤11 关闭按钮已点击 (' + closeBtnPos.type + ')');
  await sleep(2000);

  // 处理"未保存修改"警告 — 步骤10已保存到后端，这里是 Vue 前端 dirty 状态残留，直接确认离开
  const handleUnsaved = async () => {
    const warning = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-message-box, .el-dialog, .jx-dialog, [role="dialog"]')) {
        if (getComputedStyle(d).display === 'none') continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('未保存') && !text.includes('还没保存') && !text.includes('确认离开') && !text.includes('放弃修改')) continue;
        const btns = Array.from(d.querySelectorAll('button')).filter(b => b.offsetParent !== null);
        const priority = ['确认离开', '离开', '确定', 'OK', '放弃修改', '放弃'];
        for (const p of priority) {
          for (const b of btns) {
            if ((b.textContent || '').trim() === p) {
              const r = b.getBoundingClientRect();
              return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), btnText: p };
            }
          }
        }
        // 兜底：最后一个按钮
        if (btns.length > 0) {
          const b = btns[btns.length - 1];
          const r = b.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), btnText: (b.textContent || '').trim() };
        }
      }
      return null;
    });
    if (!warning) return false;
    console.log(`[上品] 步骤11 检测到"未保存修改"警告（前端dirty状态残留），点"${warning.btnText}"离开`);
    await page.mouse.click(warning.x, warning.y);
    await sleep(1500);
    return true;
  };
  // 最多处理3次（可能有多层弹窗）
  for (let i = 0; i < 3; i++) {
    if (!(await handleUnsaved())) break;
  }

  await sleep(1000);
  await page.screenshot({ path: 'debug-listing-step11-closed.png' }).catch(() => {});
  console.log('[上品] 步骤11 ✓ 完成');
}

async function step12Publish(page, productIndex) {
  progress(11, '发布商品...');
  console.log('[上品] 步骤12: 批量发布');

  // ── 12.0 确认回到采集箱列表页 ──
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

  // 滚动目标商品行到可见区域
  await scrollToProduct(page, productIndex);

  // ── 12.1 确保商品选中 ──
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

  // ── 12.2 点"批量发布" ──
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
  if (!pubBtnPos) throw new Error('步骤12-"批量发布"按钮未找到');
  console.log('[上品] 12.2 批量发布按钮:', JSON.stringify(pubBtnPos));
  await page.mouse.click(pubBtnPos.x, pubBtnPos.y);
  await sleep(4000);

  await page.screenshot({ path: 'debug-listing-step12-1-publish-popup.png' }).catch(() => {});
  await assertDialogOpen(page, '发布', '步骤12-发布弹窗');

  // 视觉检查
  const vs12 = await visualCheck(page, 'debug-listing-step12-1-publish-popup.png',
    '这是一个商品发布确认弹窗，请判断：(1) 是否有红色错误提示 (2) 是否显示"所有必填项已完成"。严格JSON返回 {"ok":true/false,"issues":[]}');
  if (vs12.ok === false) console.log('[上品] 12.4 视觉检查警告:', JSON.stringify(vs12.issues));

  // ── 12.5 点"确认发布"或"提交发布"（两个文字都匹配） ──
  const submitPos = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, [role="dialog"]')) {
      if (getComputedStyle(d).display === 'none') continue;
      for (const b of d.querySelectorAll('button')) {
        const t = (b.textContent || '').trim();
        if (t !== '确认发布' && t !== '提交发布') continue;
        if (b.disabled) continue;
        const r = b.getBoundingClientRect();
        if (r.y < 0) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: t };
      }
    }
    return null;
  });
  if (!submitPos) throw new Error('步骤12-"确认发布/提交发布"按钮未找到');
  console.log('[上品] 12.5 发布按钮:', submitPos.text, JSON.stringify(submitPos));
  await page.mouse.click(submitPos.x, submitPos.y);
  await sleep(6000);

  await page.screenshot({ path: 'debug-listing-step12-2-result.png' }).catch(() => {});

  // ── 12.6 验证结果 ──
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

  const vs12r = await visualCheck(page, 'debug-listing-step12-2-result.png',
    '判断这张截图是否显示发布成功。严格JSON返回 {"ok":true/false,"issues":[]}');
  if (vs12r.ok === false) console.log('[上品] 12.6 视觉检查结果:', JSON.stringify(vs12r.issues));

  // 关闭结果弹窗（仅关闭成功提示，不碰其他弹窗）
  await dismissSuccessDialogs(page);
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
}

module.exports = { step11CloseEditor, step12Publish };
