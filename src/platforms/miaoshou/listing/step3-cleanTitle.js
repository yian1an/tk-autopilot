/**
 * 步骤3：清理标题和描述
 * 基本信息Tab → Qwen AI 检测并清理店铺名 → TinyMCE iframe 清理描述
 */
const { sleep, progress, clickTab, cleanShopNameFromText } = require('./helpers');

const DEFAULT_DESC = 'All products in this store are shipped from China, with an estimated delivery time of about 12 days. If you have any questions, please contact customer service. Thank you~';

async function step3CleanTitle(page, params = {}) {
  const defaultDesc = (typeof params.defaultDesc === 'string' && params.defaultDesc.trim())
    ? params.defaultDesc
    : DEFAULT_DESC;
  progress(3, '清理标题和描述...');
  console.log('[上品] 步骤3: 清理标题和描述');

  await clickTab(page, '基本信息');

  // ── 3a: 读取并清理产品标题 ──
  // 页面有两个标题字段："产品标题"(空) 和 "产品标题AI生成"(有内容)
  // 取第一个有实际内容的标题 input
  const currentTitle = await page.evaluate(() => {
    let fallback = null;
    for (const fi of document.querySelectorAll('.jx-form-item')) {
      const label = fi.querySelector('.jx-form-item__label');
      if (!label || !(label.textContent || '').includes('产品标题')) continue;
      const input = fi.querySelector('input.jx-input__inner, input[type="text"], input:not([type])');
      if (!input) continue;
      if (input.value && input.value.trim().length > 0) return input.value.trim();
      if (!fallback) fallback = input.value;
    }
    return fallback;
  });
  console.log('[上品] 3a 当前标题:', currentTitle ? currentTitle.slice(0, 80) : '(未找到)');

  let productTitle = currentTitle || '';

  if (!currentTitle) {
    console.log('[上品] 3a 标题读取失败，跳过清理');
  } else if (currentTitle.length <= 5) {
    console.log('[上品] 3a 标题太短(' + currentTitle.length + '字)，跳过清理');
  } else {
    console.log('[上品] 3a 调用Qwen AI清理标题...');
    const cleanedTitle = await cleanShopNameFromText(currentTitle);
    console.log('[上品] 3a AI返回:', cleanedTitle ? cleanedTitle.slice(0, 80) : '(空)');

    if (cleanedTitle === currentTitle) {
      console.log('[上品] 3a AI认为标题无需清理');
    } else {
      // 定位有内容的标题输入框（跟读取时一致，取第一个有值的）
      const titleInputPos = await page.evaluate(() => {
        for (const fi of document.querySelectorAll('.jx-form-item')) {
          const label = fi.querySelector('.jx-form-item__label');
          if (!label || !(label.textContent || '').includes('产品标题')) continue;
          const input = fi.querySelector('input.jx-input__inner, input[type="text"], input:not([type])');
          if (!input || !input.value || input.value.trim().length === 0) continue;
          const r = input.getBoundingClientRect();
          if (r.y < 0) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
        return null;
      });

      if (!titleInputPos) {
        await page.screenshot({ path: 'debug-listing-step3-error-input.png' }).catch(() => {});
        throw new Error('步骤3-标题输入框坐标未找到');
      }

      await page.mouse.click(titleInputPos.x, titleInputPos.y);
      await sleep(200);
      await page.keyboard.press('Control+A').catch(() => {});
      await page.keyboard.press('Meta+A').catch(() => {});
      await page.keyboard.press('Delete').catch(() => {});
      await sleep(150);
      await page.keyboard.type(cleanedTitle, { delay: 10 });
      await sleep(300);
      await page.keyboard.press('Tab').catch(() => {});
      productTitle = cleanedTitle;
      console.log('[上品] 3a 标题已写回:', cleanedTitle.slice(0, 60));
      await sleep(500);
    }
  }

  // ── 3b + 3c: 清理产品描述 + 空白时填默认文字 ──
  // TinyMCE iframe 定位方式：iframe.id 包含 "tinymce" 或 class 包含 "tox-edit-area"
  console.log('[上品] 3b 检查产品描述...');
  const descResult = await page.evaluate(() => {
    // 从主页面找 TinyMCE iframe
    for (const iframe of document.querySelectorAll('iframe')) {
      const id = iframe.id || '';
      const cls = iframe.className?.toString() || '';
      if (!id.includes('tinymce') && !cls.includes('tox-edit-area')) continue;
      try {
        const body = iframe.contentDocument?.body;
        if (!body) continue;
        return {
          found: true,
          iframeId: id,
          innerHTML: body.innerHTML,
          textContent: (body.innerText || '').trim(),
          textOnly: (body.innerText || '').replace(/[\s\n\r\t]/g, '')
        };
      } catch (e) {
        return { found: true, iframeId: id, crossOrigin: true };
      }
    }
    return { found: false };
  });
  console.log('[上品] 3b TinyMCE:', descResult.found ? `id=${descResult.iframeId} 文字长度=${descResult.textOnly?.length}` : '未找到');

  if (descResult.found && !descResult.crossOrigin) {
    const textOnly = descResult.textOnly || '';
    const textContent = descResult.textContent || '';

    if (textOnly.length > 5) {
      // 3b: 有内容 → 调AI清理店铺名
      console.log('[上品] 3b 描述内容:', textContent.slice(0, 80));
      console.log('[上品] 3b 调用Qwen AI清理描述...');
      const cleaned = await cleanShopNameFromText(textContent);
      if (cleaned !== textContent) {
        await page.evaluate((args) => {
          const { iframeId, oldText, newText } = args;
          for (const iframe of document.querySelectorAll('iframe')) {
            if (iframe.id !== iframeId) continue;
            const body = iframe.contentDocument?.body;
            if (body) {
              body.innerHTML = body.innerHTML.replace(oldText, newText);
              body.dispatchEvent(new Event('input', { bubbles: true }));
            }
            break;
          }
        }, { iframeId: descResult.iframeId, oldText: textContent, newText: cleaned });
        console.log('[上品] 3b 描述已清理');
      } else {
        console.log('[上品] 3b 描述无需清理');
      }

      // 3c: 有内容 → 跳过
      console.log('[上品] 3c 产品描述有内容，跳过');
    } else {
      // 3b: 无内容 → 跳过清理
      console.log('[上品] 3b 描述为空白，跳过清理');

      // 3c: 填入默认描述（来自 params.defaultDesc，默认英文模板）
      await page.evaluate((args) => {
        const { iframeId, html } = args;
        for (const iframe of document.querySelectorAll('iframe')) {
          if (iframe.id !== iframeId) continue;
          const body = iframe.contentDocument?.body;
          if (body) {
            body.innerHTML = html;
            body.dispatchEvent(new Event('input', { bubbles: true }));
          }
          break;
        }
      }, { iframeId: descResult.iframeId, html: '<p>' + defaultDesc + '</p>' });
      await sleep(500);

      // 验证写入
      const verifyDesc = await page.evaluate((iframeId) => {
        for (const iframe of document.querySelectorAll('iframe')) {
          if (iframe.id !== iframeId) continue;
          return iframe.contentDocument?.body?.innerText?.trim().slice(0, 60) || '';
        }
        return '';
      }, descResult.iframeId);
      console.log('[上品] 3c 描述为空，已填入默认文字, 验证:', verifyDesc.slice(0, 50));
    }
  } else if (descResult.crossOrigin) {
    console.log('[上品] 3b TinyMCE iframe 跨域，无法操作');
  } else {
    console.log('[上品] 3b 未找到TinyMCE编辑器');
  }

  await page.screenshot({ path: 'debug-listing-step3.png' }).catch(() => {});
  console.log('[上品] 步骤3 ✓ 完成, 最终标题:', productTitle.slice(0, 60));

  return productTitle;
}

module.exports = step3CleanTitle;
