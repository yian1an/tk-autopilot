/**
 * 步骤7：物流信息
 * 物流信息Tab → 重量单位切G → 填重量 → 填长宽高 → 检查COD开关
 */
const { sleep, progress, clickTab, getSpecsByCategory, clearAndType } = require('./helpers');

async function step7Logistics(page) {
  progress(6, '设置物流信息...');
  console.log('[上品] 步骤7: 物流信息');

  // 先从"基本信息"Tab读类目（更稳定，避免受物流Tab的DOM变化影响）
  await clickTab(page, '基本信息');
  await sleep(1500);
  const { categoryText, specs, matched, matchedKey } = await getSpecsByCategory(page);
  // 软警告：类目读不到或未匹配 → 使用 default（80g/12×15×2），继续流程
  // 返回的 warning 字段让上层 runStep 标记"已完成但有警告"，前端显示黄色
  let warning = null;
  if (!categoryText) {
    warning = '未读到类目字段，使用default规格';
    console.log('[上品] 步骤7 警告:', warning);
  } else if (!matched) {
    warning = `类目"${categoryText}"在配置中未匹配到，使用default规格`;
    console.log('[上品] 步骤7 警告:', warning);
  }

  await clickTab(page, '物流信息');
  await sleep(2000);
  console.log('[上品] 品类规格:', JSON.stringify(specs), 'matched=', matched, 'matchedKey=', matchedKey);

  // 滚动到物流信息区域
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.scroll-menu-pane__label, label, h3')) {
      if ((el.textContent || '').trim() === '物流信息' && el.children.length < 3) {
        el.scrollIntoView({ block: 'start' });
        return;
      }
    }
  });
  await sleep(1500);

  // ── 7.1 重量单位切 G + 填数值 ──
  const weightFieldPos = await page.evaluate(() => {
    for (const fi of document.querySelectorAll('.jx-form-item, .el-form-item')) {
      const label = fi.querySelector('.jx-form-item__label, label');
      if (!label) continue;
      if (!(label.textContent || '').includes('包裹重量')) continue;
      const inputs = Array.from(fi.querySelectorAll('input[type="text"]:not(.jx-select__input), input[type="number"], input:not([type])'))
        .filter(i => i.offsetParent !== null);
      const valInput = inputs[0];
      const select = fi.querySelector('.jx-select, .el-select');
      const selLabel = select?.querySelector('.jx-select__selected-label, .el-input__inner');
      const curUnit = (selLabel?.textContent || selLabel?.value || '').trim().toUpperCase();
      const valRect = valInput?.getBoundingClientRect();
      const selRect = select?.getBoundingClientRect();
      return {
        valX: valInput ? Math.round(valRect.x + valRect.width / 2) : null,
        valY: valInput ? Math.round(valRect.y + valRect.height / 2) : null,
        selX: select ? Math.round(selRect.x + selRect.width / 2) : null,
        selY: select ? Math.round(selRect.y + selRect.height / 2) : null,
        curUnit,
        curVal: valInput?.value || ''
      };
    }
    return null;
  });
  console.log('[上品] 7.1 重量字段:', JSON.stringify(weightFieldPos));

  if (!weightFieldPos) {
    await page.screenshot({ path: 'debug-listing-step7-error-no-weight.png' }).catch(() => {});
    throw new Error('步骤7-包裹重量字段未找到');
  }

  {
    // 单位不是G则切换
    if (weightFieldPos.curUnit !== 'G' && weightFieldPos.selX !== null) {
      console.log('[上品] 7.1 当前单位', weightFieldPos.curUnit, '→ 切换为 G');
      await page.mouse.click(weightFieldPos.selX, weightFieldPos.selY);
      await sleep(1000);
      const gPos = await page.evaluate(() => {
        for (const dd of document.querySelectorAll('.jx-select-dropdown, .el-select-dropdown')) {
          if (getComputedStyle(dd).display === 'none') continue;
          for (const it of dd.querySelectorAll('.jx-select-dropdown__item, .el-select-dropdown__item, li')) {
            if ((it.textContent || '').trim().toUpperCase() === 'G') {
              const r = it.getBoundingClientRect();
              return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
            }
          }
        }
        return null;
      });
      if (!gPos) {
        await page.screenshot({ path: 'debug-listing-step7-error-no-g.png' }).catch(() => {});
        throw new Error('步骤7-重量单位下拉中G选项未找到');
      }
      await page.mouse.click(gPos.x, gPos.y);
      await sleep(800);
      console.log('[上品] 7.1 已选 G 单位');
    } else {
      console.log('[上品] 7.1 单位已是 G ✓');
    }

    // 填重量
    if (weightFieldPos.valX !== null) {
      await clearAndType(page, weightFieldPos.valX, weightFieldPos.valY, specs.weight);
      console.log('[上品] 7.1 重量 →', specs.weight);
    }
  }

  await sleep(800);

  // ── 7.2 包裹尺寸（长宽高） ──
  const sizeFields = await page.evaluate(() => {
    for (const fi of document.querySelectorAll('.jx-form-item, .el-form-item')) {
      const label = fi.querySelector('.jx-form-item__label, label');
      if (!label) continue;
      if (!(label.textContent || '').includes('包裹尺寸')) continue;
      const inputs = Array.from(fi.querySelectorAll('input'))
        .filter(i => i.offsetParent !== null && !['hidden','radio','checkbox'].includes(i.type) && !i.classList.contains('jx-select__input'));
      return inputs.slice(0, 3).map(i => {
        const r = i.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      });
    }
    return [];
  });
  console.log('[上品] 7.2 尺寸字段:', JSON.stringify(sizeFields));

  if (sizeFields.length < 3) {
    await page.screenshot({ path: 'debug-listing-step7-error-no-size.png' }).catch(() => {});
    throw new Error(`步骤7-尺寸输入框不足3个, 实际${sizeFields.length}个`);
  }
  const values = [specs.length, specs.width, specs.height];
  for (let k = 0; k < 3; k++) {
    await clearAndType(page, sizeFields[k].x, sizeFields[k].y, values[k]);
  }
  console.log('[上品] 7.2 尺寸 →', values.join('x'));

  await sleep(500);

  // ── 7.3 检查 COD（货到付款）开关（流程文档新增） ──
  const codState = await page.evaluate(() => {
    for (const fi of document.querySelectorAll('.jx-form-item, .el-form-item')) {
      const label = fi.querySelector('.jx-form-item__label, label');
      if (!label) continue;
      const lt = (label.textContent || '').trim();
      if (!lt.includes('COD') && !lt.includes('货到付款')) continue;
      const sw = fi.querySelector('.jx-switch, .el-switch');
      if (!sw) continue;
      const isOn = sw.classList.contains('is-checked');
      if (isOn) return { on: true };
      const r = sw.getBoundingClientRect();
      if (r.y < 0 || r.width < 10) return { on: false, noCoord: true };
      return { on: false, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    }
    return null;
  });
  if (codState) {
    if (codState.on) {
      console.log('[上品] 7.3 COD 已开启 ✓');
    } else if (codState.x) {
      await page.mouse.click(codState.x, codState.y);
      await sleep(800);
      console.log('[上品] 7.3 COD 已点击开启');
    } else {
      console.log('[上品] 7.3 警告: COD 开关坐标异常');
    }
  } else {
    console.log('[上品] 7.3 COD 开关未找到（可能此品类无COD选项），跳过');
  }

  // ── 7.4 验证 ──
  const step7Verify = await page.evaluate(() => {
    for (const fi of document.querySelectorAll('.jx-form-item, .el-form-item')) {
      const label = fi.querySelector('.jx-form-item__label, label');
      const lt = label ? (label.textContent || '').trim() : '';
      if (!lt.includes('包裹重量')) continue;
      const inp = fi.querySelector('input:not(.jx-select__input)');
      const sel = fi.querySelector('.jx-select__selected-label, .el-input__inner');
      return { weight: inp?.value || '', unit: ((sel?.textContent || sel?.value) || '').trim() };
    }
    return null;
  });
  console.log('[上品] 7.4 验证物流:', JSON.stringify(step7Verify));

  await page.screenshot({ path: 'debug-listing-step7.png' }).catch(() => {});
  console.log('[上品] 步骤7 ✓ 完成', warning ? `(带警告: ${warning})` : '');
  return { warning };
}

module.exports = step7Logistics;
