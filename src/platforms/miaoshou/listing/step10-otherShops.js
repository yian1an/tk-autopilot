/**
 * 步骤10：切换其他店铺设多国家售卖
 * 店铺模式 → 遍历每个非当前店铺 → 多国家Tab → 开开关 → setCountryStock99 → 保存修改
 */
const { sleep, progress, clickTab, checkForSuccess, dismissSuccessDialogs } = require('./helpers');
const { setCountryStock99 } = require('./step8-countries');

async function step10OtherShops(page, params = {}) {
  const stock = params.stock ?? 99;
  progress(9, '设置其他店铺...');
  console.log('[上品] 步骤10: 其他店铺, stock=' + stock);

  // ── 10.1 点"店铺模式" ──
  const shopModePos = await page.evaluate(() => {
    for (const el of document.querySelectorAll('button, a, span, div')) {
      if ((el.textContent || '').trim() !== '店铺模式') continue;
      if (el.offsetParent === null) continue;
      const r = el.getBoundingClientRect();
      if (r.y < 0 || r.width < 10 || r.height < 10) continue;
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    }
    return null;
  });
  if (!shopModePos) {
    await page.screenshot({ path: 'debug-listing-step10-error-no-shopmode.png' }).catch(() => {});
    throw new Error('步骤10-店铺模式按钮未找到');
  }
  await page.mouse.click(shopModePos.x, shopModePos.y);
  console.log('[上品] 10.1 店铺模式已点击');
  await sleep(2500);
  await page.screenshot({ path: 'debug-listing-step10-0-shops.png' }).catch(() => {});

  // ── 10.2 获取店铺列表 ──
  // 诊断：打印左侧面板所有可点击元素的完整信息
  const panelDiag = await page.evaluate(() => {
    const editor = document.querySelector('.collect-box-editor, .jx-dialog');
    if (!editor) return { error: 'no editor' };

    const leftPanel = editor.querySelector('.collect-box-editor-left, .scroll-menu-nav, [class*="shop-list"], [class*="shop-column"]');
    if (!leftPanel) {
      const allShopEls = editor.querySelectorAll('[class*="shop"], [class*="claim"]');
      return {
        error: 'no left panel found',
        shopElements: Array.from(allShopEls).map(el => ({
          tag: el.tagName,
          class: el.className.toString().slice(0, 80),
          text: (el.textContent || '').trim().slice(0, 30),
          isActive: el.classList.contains('is-active')
        }))
      };
    }

    const items = leftPanel.querySelectorAll('*');
    return {
      leftPanelClass: leftPanel.className.toString().slice(0, 80),
      children: Array.from(items).filter(el => {
        const text = (el.textContent || '').trim();
        return text.length > 0 && text.length < 50;
      }).map(el => ({
        tag: el.tagName,
        class: el.className.toString().slice(0, 80),
        text: (el.textContent || '').trim().slice(0, 30),
        isShopItem: el.classList.contains('shop-item'),
        isClaimShopItem: el.classList.contains('claim-shop-item'),
        isShopItemDot: el.classList.contains('shop-item-dot'),
        isActive: el.classList.contains('is-active') || el.classList.contains('active'),
        matchedBySelector: el.matches('.shop-item:not(.shop-item-dot), .claim-shop-item')
      }))
    };
  });
  console.log('[上品] 10.2 左侧面板诊断(完整):', JSON.stringify(panelDiag, null, 2));

  const shopList = await page.evaluate(() => {
    const editor = document.querySelector('.collect-box-editor');
    if (!editor) return [];
    // 只匹配真正的店铺项，排除"选择店铺""合并编辑"等链接
    const items = editor.querySelectorAll('.shop-item:not(.shop-item-dot), .claim-shop-item');
    return Array.from(items).filter(el => {
      const text = (el.textContent || '').trim();
      // 排除非店铺项（底部链接）
      if (text === '选择店铺' || text === '合并编辑' || text === '店铺模式') return false;
      return true;
    }).map((el, idx) => {
      const r = el.getBoundingClientRect();
      return {
        idx, text: (el.textContent || '').trim().slice(0, 30),
        active: el.classList.contains('is-active') || el.classList.contains('active'),
        cls: el.className.toString().slice(0, 60),
        x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
        visible: r.y > 0 && r.width > 10
      };
    }).filter(s => s.visible);
  });
  console.log('[上品] 10.2 店铺列表:', JSON.stringify(shopList));

  if (shopList.length === 0) {
    await page.screenshot({ path: 'debug-listing-step10-no-shops.png' }).catch(() => {});
    throw new Error('步骤10-左侧店铺列表为空，可能"店铺模式"未生效');
  }

  const otherShops = shopList.filter(s => !s.active);
  console.log('[上品] 10.2 需处理的其他店铺数:', otherShops.length);

  if (otherShops.length === 0) {
    console.log('[上品] 10.2 所有店铺都是active状态，无需切换');
  }

  for (let si = 0; si < otherShops.length; si++) {
    const shop = otherShops[si];

    // 硬性检查：跳过非店铺项（防止误点"合并编辑""选择店铺"等链接）
    if (/合并编辑|选择店铺|店铺模式/.test(shop.text)) {
      console.log(`[上品] 10.3 跳过非店铺项: "${shop.text}"`);
      continue;
    }

    console.log(`[上品] 10.3 [${si + 1}/${otherShops.length}] 切换到店铺:`, shop.text);

    // 点击前再次验证元素的 textContent，防止坐标漂移点到错误元素
    const clickSafe = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return { safe: false, reason: 'no-element' };
      const text = (el.textContent || '').trim();
      if (/合并编辑|选择店铺|店铺模式/.test(text)) return { safe: false, reason: text };
      // 也检查父元素
      const pText = (el.parentElement?.textContent || '').trim();
      if (pText === '合并编辑' || pText === '选择店铺') return { safe: false, reason: pText };
      return { safe: true };
    }, { x: shop.x, y: shop.y });

    if (!clickSafe.safe) {
      console.log(`[上品] 10.3 坐标处元素不安全，跳过: "${clickSafe.reason}"`);
      continue;
    }

    await page.mouse.click(shop.x, shop.y);
    await sleep(3000);
    await page.screenshot({ path: `debug-listing-step10-${si + 1}-shop-switched.png` }).catch(() => {});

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
    console.log(`[上品] 10.3 国家开关总数: ${totalSwitches}`);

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
      console.log(`[上品] 10.3 开关${swIdx} 坐标: (${swPos.x}, ${swPos.y})`);
      if (swPos.y < 0 || swPos.y > 900) {
        console.log(`[上品] 10.3 ⚠️ 开关${swIdx} y=${swPos.y} 不在视口内！`);
      }
      await page.mouse.click(swPos.x, swPos.y);
      openedCount++;
      await sleep(800);
    }
    if (openedCount > 0) {
      console.log(`[上品] 10.3 已开启 ${openedCount} 个开关`);
      await sleep(2000);
    }

    // 设置国家库存（失败直接报错，不吞异常）
    await setCountryStock99(page, stock);
    await sleep(1500);

    // 点"保存修改"（不是"保存并同步"）— 先 scrollIntoView 防止被底部栏遮挡
    const saveBtnPos = await page.evaluate(() => {
      const footer = document.querySelector('.collect-box-editor-footer');
      if (!footer) return null;
      for (const b of footer.querySelectorAll('button')) {
        if ((b.textContent || '').trim() !== '保存修改') continue;
        if (b.disabled || b.offsetParent === null) continue;
        b.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = b.getBoundingClientRect();
        if (r.y < 0) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      return null;
    });
    if (!saveBtnPos) {
      await page.screenshot({ path: `debug-listing-step10-${si + 1}-save-error.png` }).catch(() => {});
      throw new Error(`步骤10-店铺"${shop.text}"保存修改按钮未找到`);
    }
    await sleep(300);
    await page.screenshot({ path: `debug-listing-step10-${si + 1}-save-click.png` }).catch(() => {});
    await page.mouse.click(saveBtnPos.x, saveBtnPos.y);
    console.log(`[上品] 10.3 店铺 ${shop.text} 保存修改已点击, 坐标: (${saveBtnPos.x}, ${saveBtnPos.y})`);

    // 诊断：每200ms扫描所有提示元素，连续20次（4秒），抓取提示的真实class和出现时机
    let saveSuccess = null;
    for (let i = 0; i < 20; i++) {
      await sleep(200);
      const msgs = await page.evaluate(() => {
        const all = document.querySelectorAll('.el-message, .jx-message, [class*="message"], [class*="success"], [class*="toast"]');
        return Array.from(all).filter(m => m.offsetHeight > 0).map(m => ({
          class: m.className.toString().slice(0, 80),
          text: (m.textContent || '').trim().slice(0, 50),
          y: Math.round(m.getBoundingClientRect().y)
        }));
      });
      if (msgs.length > 0) {
        console.log(`[上品] 10.3 提示检测 [${i * 200}ms]:`, JSON.stringify(msgs));
        // 检查是否包含成功提示
        for (const m of msgs) {
          if (m.class.includes('success') || m.text.includes('成功')) {
            saveSuccess = m.text;
          }
        }
      }
    }
    await page.screenshot({ path: `debug-listing-step10-${si + 1}-saved.png` }).catch(() => {});

    if (saveSuccess) {
      console.log(`[上品] 10.3 店铺 ${shop.text} 保存成功:`, saveSuccess);
    } else {
      console.log(`[上品] 10.3 ⚠️ 店铺 ${shop.text} 未检测到"保存成功"提示`);
      await page.screenshot({ path: `debug-listing-step10-${si + 1}-save-no-success.png` }).catch(() => {});
    }

    await dismissSuccessDialogs(page);
    await sleep(1500);
  }

  await page.screenshot({ path: 'debug-listing-step10-done.png' }).catch(() => {});
  console.log('[上品] 步骤10 ✓ 完成');
}

module.exports = step10OtherShops;
