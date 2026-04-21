/**
 * 妙手上品流程侦察脚本
 * 只看不动：不点任何"确定/发布/保存"按钮
 */
const path = require('path');
const SCREENSHOT_DIR = path.join(__dirname, '..');

async function screenshot(page, name, opts = {}) {
  const p = path.join(SCREENSHOT_DIR, name);
  await page.screenshot({ path: p, ...opts });
  console.log(`📸 ${name}`);
}

async function printElements(page, label, selector, limit = 20) {
  const items = await page.$$(selector);
  console.log(`\n[${label}] 找到 ${items.length} 个元素 (selector: ${selector})`);
  for (let i = 0; i < Math.min(items.length, limit); i++) {
    const tag = await items[i].evaluate(el => el.tagName.toLowerCase());
    const cls = await items[i].evaluate(el => el.className?.toString().slice(0, 100) || '');
    const text = await items[i].evaluate(el => (el.textContent || '').trim().slice(0, 80));
    const type = await items[i].evaluate(el => el.type || '');
    const placeholder = await items[i].evaluate(el => el.placeholder || '');
    const value = await items[i].evaluate(el => el.value || '');
    console.log(`  [${i}] <${tag}> class="${cls}" ${type ? 'type="'+type+'"' : ''} ${placeholder ? 'placeholder="'+placeholder+'"' : ''} ${value ? 'value="'+value.slice(0,50)+'"' : ''} text="${text.slice(0,60)}"`);
  }
}

async function doRecon(page, ctx) {
  // ===== 步骤0：探索导航菜单，找采集箱入口 =====
  console.log('\n========== 步骤0：探索导航找采集箱 ==========');

  // 先悬停"产品"菜单获取子菜单
  const navItems = await page.evaluate(() => {
    const items = document.querySelectorAll('a, .nav-item, .menu-item, li, [class*="nav"], [class*="menu"]');
    const results = [];
    items.forEach(el => {
      const text = (el.textContent || '').trim().slice(0, 40);
      const href = el.href || el.getAttribute('href') || '';
      const cls = el.className?.toString().slice(0, 60) || '';
      const tag = el.tagName?.toLowerCase();
      if (text && (text.includes('产品') || text.includes('采集') || text.includes('TK') || text.includes('tiktok') || text.includes('TikTok'))) {
        results.push({ tag, text, href, class: cls });
      }
    });
    return results;
  });
  console.log('导航中产品/采集相关:');
  navItems.forEach((n, i) => console.log(`  [${i}] <${n.tag}> "${n.text}" href="${n.href}" class="${n.class}"`));

  // 悬停顶部"产品"导航获取下拉菜单
  const productNav = await page.$('a:has-text("产品"), .nav-item:has-text("产品"), [class*="nav"]:has-text("产品")');
  if (productNav) {
    console.log('\n找到"产品"导航，悬停...');
    await productNav.hover();
    await page.waitForTimeout(1500);
    await screenshot(page, 'debug-listing-step0-nav-hover.png');

    // 获取展开的子菜单
    const subMenus = await page.evaluate(() => {
      const items = document.querySelectorAll('a, li, .menu-item, [class*="submenu"], [class*="dropdown"]');
      const results = [];
      items.forEach(el => {
        const text = (el.textContent || '').trim().slice(0, 60);
        const href = el.href || '';
        const visible = el.offsetParent !== null;
        if (visible && text && (text.includes('采集') || text.includes('TK') || text.includes('发布') || text.includes('商品'))) {
          results.push({ text, href, tag: el.tagName?.toLowerCase(), class: el.className?.toString().slice(0, 60) || '' });
        }
      });
      return results;
    });
    console.log('子菜单中采集/TK/发布相关:');
    subMenus.forEach((s, i) => console.log(`  [${i}] <${s.tag}> "${s.text}" href="${s.href}" class="${s.class}"`));
  }

  // 打印所有顶部导航链接
  const allNavLinks = await page.evaluate(() => {
    const nav = document.querySelector('.header, nav, [class*="nav-bar"], [class*="header"]');
    if (!nav) return [];
    const links = nav.querySelectorAll('a');
    return Array.from(links).map(a => ({ text: (a.textContent||'').trim().slice(0,40), href: a.href || '' }));
  });
  console.log('\n所有顶部导航链接:');
  allNavLinks.forEach((l, i) => console.log(`  [${i}] "${l.text}" → ${l.href}`));

  // 打印页面上所有含"采集"或"TK"或"tiktok"的链接
  const collectLinks = await page.evaluate(() => {
    const links = document.querySelectorAll('a[href]');
    return Array.from(links).map(a => ({ text: (a.textContent||'').trim().slice(0,60), href: a.href }))
      .filter(l => l.href.includes('collect') || l.href.includes('tiktok') || l.href.includes('tk_') || l.text.includes('采集') || l.text.includes('TK'));
  });
  console.log('\n所有采集/TK相关链接:');
  collectLinks.forEach((l, i) => console.log(`  [${i}] "${l.text}" → ${l.href}`));

  // ===== 步骤1：导航到采集箱 =====
  console.log('\n========== 步骤1：导航到采集箱 ==========');

  // 尝试直接URL跳转到常见的采集箱路径
  const collectUrls = [
    'https://erp.91miaoshou.com/common_collect_box/index',
    'https://erp.91miaoshou.com/tiktok/collect_box',
    'https://erp.91miaoshou.com/tk_collect_box/index',
    'https://erp.91miaoshou.com/product/collect_box',
  ];

  let foundCollectBox = false;
  for (const url of collectUrls) {
    await page.goto(url, { timeout: 15000, waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(2000);
    const curUrl = page.url();
    const hasTable = await page.$('table, .el-table, [class*="table"]');
    const hasProducts = await page.$('[class*="product"], [class*="goods"], [class*="item"]');
    console.log(`尝试: ${url}`);
    console.log(`  → 实际: ${curUrl}, 有表格: ${!!hasTable}, 有商品: ${!!hasProducts}`);
    if (hasTable || hasProducts) {
      foundCollectBox = true;
      break;
    }
  }

  if (!foundCollectBox) {
    // 通过点击导航菜单进入
    console.log('URL直接跳转未命中，尝试通过导航菜单...');
    await page.goto('https://erp.91miaoshou.com/welcome', { timeout: 15000, waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(2000);

    // 点"产品"菜单
    const prodNav = await page.$('a:has-text("产品")');
    if (prodNav) {
      await prodNav.hover();
      await page.waitForTimeout(1000);

      // 尝试点采集箱子菜单
      let collectItem = await page.$('a:has-text("采集箱")');
      if (!collectItem) collectItem = await page.$('a:has-text("TK采集箱")');
      if (!collectItem) collectItem = await page.$('li:has-text("采集箱")');
      if (collectItem) {
        console.log('找到"采集箱"子菜单，点击...');
        await collectItem.click();
        await page.waitForTimeout(3000);
        foundCollectBox = true;
      } else {
        // 打印"产品"下的所有子菜单
        const subItems = await page.evaluate(() => {
          // 找所有可见的下拉菜单项
          const items = document.querySelectorAll('.dropdown-menu a, .submenu a, [class*="dropdown"] a, [class*="submenu"] a, [class*="pop"] a, ul li a');
          return Array.from(items)
            .filter(a => a.offsetParent !== null)
            .map(a => ({ text: (a.textContent||'').trim().slice(0,40), href: a.href }))
            .filter(a => a.text);
        });
        console.log('"产品"下拉子菜单项:');
        subItems.forEach((s, i) => console.log(`  [${i}] "${s.text}" → ${s.href}`));
      }
    }
  }

  console.log('当前URL:', page.url());
  await screenshot(page, 'debug-listing-step1-collection.png');

  // 分析当前页面结构
  console.log('\n--- 当前页面结构 ---');
  await printElements(page, '表格头', 'th, .el-table__header th, thead th', 10);
  await printElements(page, '复选框', 'input[type="checkbox"], .el-checkbox, .jx-checkbox', 5);
  await printElements(page, '编辑按钮', 'button:has-text("编辑"), a:has-text("编辑")', 5);
  await printElements(page, '批量发布', 'button:has-text("批量"), button:has-text("发布")', 5);

  // 所有可见按钮
  console.log('\n--- 所有可见按钮 ---');
  const btns1 = await page.$$('button');
  for (let i = 0; i < Math.min(btns1.length, 40); i++) {
    const visible = await btns1[i].isVisible().catch(() => false);
    if (!visible) continue;
    const text = await btns1[i].evaluate(el => (el.textContent || '').trim().slice(0, 60));
    const cls = await btns1[i].evaluate(el => el.className?.toString().slice(0, 80) || '');
    if (text) console.log(`  按钮: "${text}" class="${cls}"`);
  }

  // 所有可见链接
  console.log('\n--- 所有可见链接 ---');
  const links1 = await page.$$('a[href]');
  for (let i = 0; i < Math.min(links1.length, 40); i++) {
    const visible = await links1[i].isVisible().catch(() => false);
    if (!visible) continue;
    const text = await links1[i].evaluate(el => (el.textContent || '').trim().slice(0, 60));
    const href = await links1[i].evaluate(el => el.href);
    if (text) console.log(`  链接: "${text}" → ${href}`);
  }

  // ===== 如果有商品列表，找编辑按钮 =====
  let editBtn = await page.$('button:has-text("编辑")');
  if (!editBtn) editBtn = await page.$('a:has-text("编辑")');
  // 也查找操作列
  if (!editBtn) {
    const allLinks = await page.$$('a');
    for (const link of allLinks) {
      const text = await link.evaluate(el => (el.textContent || '').trim());
      const visible = await link.isVisible().catch(() => false);
      if (visible && text === '编辑') { editBtn = link; break; }
    }
  }

  if (!editBtn) {
    console.log('\n⚠️ 当前页面没有找到"编辑"按钮。');
    console.log('请检查截图，可能需要手动导航到正确的采集箱页面。');

    // 额外：打印整个页面的文字内容（前1000字符）
    const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 2000));
    console.log('\n--- 页面文字内容（前2000字）---');
    console.log(bodyText);
    return;
  }

  // ===== 步骤2：进入编辑页面 =====
  console.log('\n========== 步骤2：进入编辑页面 ==========');
  const pagesBefore = ctx.pages().length;
  await editBtn.click();
  await page.waitForTimeout(4000);

  const pagesAfter = ctx.pages().filter(p => !p.isClosed());
  let editPage = page;
  if (pagesAfter.length > pagesBefore) {
    editPage = pagesAfter[pagesAfter.length - 1];
    console.log('编辑在新标签打开:', editPage.url());
  } else {
    console.log('编辑在当前页面:', editPage.url());
  }
  await editPage.waitForTimeout(2000);
  await screenshot(editPage, 'debug-listing-step2-edit-full.png', { fullPage: true });

  // 板块结构
  console.log('\n--- 编辑页面板块 ---');
  const sections = await editPage.evaluate(() => {
    const headers = document.querySelectorAll('h1, h2, h3, h4, .el-form-item__label, label, [class*="title"], [class*="section"]');
    return Array.from(headers).slice(0, 60).map(h => ({
      tag: h.tagName.toLowerCase(),
      class: h.className?.toString().slice(0, 60) || '',
      text: (h.textContent || '').trim().slice(0, 80)
    }));
  });
  sections.forEach((s, i) => console.log(`  [${i}] <${s.tag} class="${s.class}"> "${s.text}"`));

  // ===== 步骤3：产品名称和标题 =====
  console.log('\n========== 步骤3：产品名称和标题 ==========');
  const inputs = await editPage.evaluate(() => {
    const els = document.querySelectorAll('input, textarea');
    return Array.from(els).slice(0, 40).map(inp => ({
      tag: inp.tagName.toLowerCase(), type: inp.type || '', class: inp.className?.toString().slice(0, 80) || '',
      placeholder: inp.placeholder || '', value: (inp.value || '').slice(0, 100), name: inp.name || '', id: inp.id || '',
      label: (() => { const p = inp.closest('.el-form-item, .form-item'); const l = p?.querySelector('label, .el-form-item__label'); return l ? (l.textContent||'').trim().slice(0,40) : ''; })()
    }));
  });
  inputs.forEach((inp, i) => console.log(`  [${i}] <${inp.tag}> type="${inp.type}" label="${inp.label}" placeholder="${inp.placeholder}" value="${inp.value}"`));
  await screenshot(editPage, 'debug-listing-step3-title.png');

  // ===== 步骤4：销售属性/SKU =====
  console.log('\n========== 步骤4：销售属性/SKU ==========');
  const skuKeywords = await editPage.evaluate(() => {
    const text = document.body.innerText;
    return ['销售属性','SKU','sku','规格','颜色','尺寸','尺码','消除水印'].filter(k => text.includes(k));
  });
  console.log('SKU关键字:', skuKeywords);

  const skuEl = await editPage.$(':text("销售属性"), :text("规格")');
  if (skuEl) { await skuEl.scrollIntoViewIfNeeded().catch(() => {}); await editPage.waitForTimeout(500); }
  await screenshot(editPage, 'debug-listing-step4-sku.png');
  await printElements(editPage, '消除水印', 'button:has-text("消除水印"), button:has-text("水印")', 5);

  // ===== 步骤5：SKU列表/定价 =====
  console.log('\n========== 步骤5：SKU列表/定价 ==========');
  const priceKeywords = await editPage.evaluate(() => {
    const text = document.body.innerText;
    return ['展示价','售价','价格','库存','批量','sku列表','SKU列表','本地展示价'].filter(k => text.includes(k));
  });
  console.log('定价关键字:', priceKeywords);

  const priceEl = await editPage.$(':text("sku列表"), :text("SKU列表"), :text("本地展示价"), :text("展示价")');
  if (priceEl) { await priceEl.scrollIntoViewIfNeeded().catch(() => {}); await editPage.waitForTimeout(500); }
  await screenshot(editPage, 'debug-listing-step5-pricing.png');
  await printElements(editPage, '批量按钮', 'button:has-text("批量")', 5);

  // ===== 步骤6：产品图片 =====
  console.log('\n========== 步骤6：产品图片 ==========');
  const imgInfo = await editPage.evaluate(() => {
    const imgs = document.querySelectorAll('img');
    const prodImgs = [];
    imgs.forEach(img => {
      const src = img.src || '';
      if (src.includes('http') && (src.includes('alicdn') || src.includes('miaoshou') || src.includes('oss') || src.includes('tiktok'))) {
        prodImgs.push({ src: src.slice(0,120), width: img.width, height: img.height, class: img.className?.toString().slice(0,40)||'' });
      }
    });
    return { total: imgs.length, products: prodImgs.slice(0, 10) };
  });
  console.log(`总图片:${imgInfo.total} 产品图:${imgInfo.products.length}`);
  imgInfo.products.forEach((img, i) => console.log(`  [${i}] ${img.width}x${img.height} "${img.class}" ${img.src}`));

  const imgEl = await editPage.$(':text("产品图片"), :text("商品图片")');
  if (imgEl) { await imgEl.scrollIntoViewIfNeeded().catch(() => {}); await editPage.waitForTimeout(500); }
  await screenshot(editPage, 'debug-listing-step6-images.png');

  // ===== 步骤7：物流信息 =====
  console.log('\n========== 步骤7：物流信息 ==========');
  const logKeywords = await editPage.evaluate(() => {
    const text = document.body.innerText;
    return ['物流','包裹重量','包裹尺寸','重量','尺寸'].filter(k => text.includes(k));
  });
  console.log('物流关键字:', logKeywords);

  const logEl = await editPage.$(':text("物流信息"), :text("包裹重量"), :text("物流")');
  if (logEl) { await logEl.scrollIntoViewIfNeeded().catch(() => {}); await editPage.waitForTimeout(500); }
  await screenshot(editPage, 'debug-listing-step7-logistics.png');

  // ===== 步骤8：多国家售卖 =====
  console.log('\n========== 步骤8：多国家售卖 ==========');
  const countryKeywords = await editPage.evaluate(() => {
    const text = document.body.innerText;
    return ['多国家','国家','美国','英国','东南亚','售卖','跨境'].filter(k => text.includes(k));
  });
  console.log('国家关键字:', countryKeywords);

  const switches = await editPage.evaluate(() => {
    const sws = document.querySelectorAll('.el-switch, .jx-switch, [class*="switch"]');
    return Array.from(sws).slice(0, 10).map(sw => ({
      class: sw.className?.toString().slice(0, 60) || '',
      checked: sw.classList?.contains('is-checked') || false,
      label: (() => { const p = sw.closest('.el-form-item, div'); return p ? (p.textContent||'').trim().slice(0,60) : ''; })()
    }));
  });
  switches.forEach((s, i) => console.log(`  开关[${i}] class="${s.class}" checked=${s.checked} label="${s.label}"`));

  const countryEl = await editPage.$(':text("多国家"), :text("国家售卖")');
  if (countryEl) { await countryEl.scrollIntoViewIfNeeded().catch(() => {}); await editPage.waitForTimeout(500); }
  await screenshot(editPage, 'debug-listing-step8-countries.png');

  // ===== 步骤9：底部按钮 =====
  console.log('\n========== 步骤9：底部按钮 ==========');
  await editPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await editPage.waitForTimeout(1000);

  const bottomBtns = await editPage.evaluate(() => {
    const btns = document.querySelectorAll('button');
    return Array.from(btns).filter(b => b.offsetParent !== null && (b.textContent||'').trim())
      .slice(-20).map(b => ({ class: b.className?.toString().slice(0,80)||'', text: (b.textContent||'').trim().slice(0,60), disabled: b.disabled }));
  });
  bottomBtns.forEach((b, i) => console.log(`  [${i}] "${b.text}" class="${b.class}" disabled=${b.disabled}`));
  await screenshot(editPage, 'debug-listing-step9-bottom.png');

  // ===== 步骤10：店铺切换 =====
  console.log('\n========== 步骤10：店铺切换 ==========');
  const shopKeywords = await editPage.evaluate(() => {
    const text = document.body.innerText;
    return ['店铺','选择店铺','shop','店铺模式'].filter(k => text.toLowerCase().includes(k));
  });
  console.log('店铺关键字:', shopKeywords);

  const shopSelects = await editPage.evaluate(() => {
    const sels = document.querySelectorAll('select, .el-select, .jx-select, [class*="shop"], [class*="store"]');
    return Array.from(sels).slice(0, 10).map(s => ({
      tag: s.tagName.toLowerCase(), class: s.className?.toString().slice(0,80)||'', text: (s.textContent||'').trim().slice(0,100)
    }));
  });
  shopSelects.forEach((s, i) => console.log(`  [${i}] <${s.tag} class="${s.class}"> "${s.text}"`));

  await editPage.evaluate(() => window.scrollTo(0, 0));
  await editPage.waitForTimeout(500);
  await screenshot(editPage, 'debug-listing-step10-shops.png');

  console.log('\n========== 截图文件列表 ==========');
  const names = ['step0-nav-hover','step1-collection','step2-edit-full','step3-title','step4-sku','step5-pricing','step6-images','step7-logistics','step8-countries','step9-bottom','step10-shops'];
  names.forEach(n => console.log(`  debug-listing-${n}.png`));

  console.log('\n✅ 侦察完成！编辑页保持打开，未做任何修改。');
}

module.exports = { doRecon };
