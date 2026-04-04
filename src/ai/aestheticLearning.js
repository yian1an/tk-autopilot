const { getDb, saveToFile } = require('../db/database');
const config = require('../../config/default.json');
const axios = require('axios');

module.exports = {

  // 记录用户的通过/跳过行为
  async recordAction(productData, action) {
    try {
      const db = getDb();
      db.run(
        `INSERT INTO user_preferences
          (product_id, product_title, product_image, product_price, product_category, action, vision_score, vision_detail, rule_score)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          String(productData.id || ''),
          productData.title || '',
          productData.imageUrl || productData.image_url || '',
          productData.price || productData.cost_price || 0,
          productData.category || '时尚配饰',
          action,
          productData.visionScore || null,
          productData.visionDetail ? JSON.stringify(productData.visionDetail) : null,
          productData.ruleScore || productData.filter_score || null,
        ]
      );
      saveToFile();

      console.log(`[审美学习] 记录: ${action} - ${(productData.title || '').slice(0, 30)}`);

      // 每记录10条数据自动更新一次审美画像
      const countResult = db.exec('SELECT COUNT(*) as c FROM user_preferences');
      const count = countResult.length > 0 ? countResult[0].values[0][0] : 0;
      if (count % 10 === 0 && count >= 10) {
        console.log('[审美学习] 累计', count, '条记录，开始更新审美画像...');
        await this.updateProfile();
      }
    } catch (err) {
      console.error('[审美学习] 记录失败:', err.message);
    }
  },

  // 获取用户历史数据统计
  getStats() {
    try {
      const db = getDb();
      const total = db.exec('SELECT COUNT(*) FROM user_preferences');
      const approved = db.exec("SELECT COUNT(*) FROM user_preferences WHERE action='approve'");
      const skipped = db.exec("SELECT COUNT(*) FROM user_preferences WHERE action='skip'");
      const avgApproved = db.exec("SELECT AVG(vision_score) FROM user_preferences WHERE action='approve' AND vision_score IS NOT NULL");
      const avgSkipped = db.exec("SELECT AVG(vision_score) FROM user_preferences WHERE action='skip' AND vision_score IS NOT NULL");

      return {
        total: total.length > 0 ? total[0].values[0][0] : 0,
        approved: approved.length > 0 ? approved[0].values[0][0] : 0,
        skipped: skipped.length > 0 ? skipped[0].values[0][0] : 0,
        avgApprovedScore: Math.round((avgApproved.length > 0 ? avgApproved[0].values[0][0] : 0) || 0),
        avgSkippedScore: Math.round((avgSkipped.length > 0 ? avgSkipped[0].values[0][0] : 0) || 0),
      };
    } catch {
      return { total: 0, approved: 0, skipped: 0, avgApprovedScore: 0, avgSkippedScore: 0 };
    }
  },

  // 获取正反例
  getExamples() {
    try {
      const db = getDb();
      const posResult = db.exec("SELECT product_title, product_price, product_category, vision_score, vision_detail FROM user_preferences WHERE action='approve' ORDER BY created_at DESC LIMIT 50");
      const negResult = db.exec("SELECT product_title, product_price, product_category, vision_score, vision_detail FROM user_preferences WHERE action='skip' ORDER BY created_at DESC LIMIT 50");

      const toRows = (result) => {
        if (!result || result.length === 0) return [];
        const { columns, values } = result[0];
        return values.map(row => {
          const obj = {};
          columns.forEach((col, i) => { obj[col] = row[i]; });
          return obj;
        });
      };

      return { positives: toRows(posResult), negatives: toRows(negResult) };
    } catch {
      return { positives: [], negatives: [] };
    }
  },

  // 用AI分析用户审美偏好画像
  async updateProfile() {
    const examples = this.getExamples();
    if (examples.positives.length < 5) {
      console.log('[审美学习] 通过数据不足5条，暂不生成画像');
      return null;
    }

    try {
      const response = await axios.post(config.qwen.apiUrl, {
        model: 'qwen3-vl-flash',
        messages: [
          {
            role: 'system',
            content: `你是一个用户审美偏好分析专家。根据用户通过（喜欢）和跳过（不喜欢）的商品数据，分析用户的审美偏好。

请严格按以下JSON格式返回，不要返回其他内容：
{
  "preferredStyles": ["风格1", "风格2", "风格3"],
  "preferredColors": ["颜色1", "颜色2"],
  "preferredPriceRange": {"min": 数字, "max": 数字},
  "preferredCategories": ["品类1", "品类2"],
  "avoidStyles": ["不喜欢的风格1", "不喜欢的风格2"],
  "aestheticKeywords": ["关键词1", "关键词2", "关键词3"],
  "summary": "一段话总结用户的审美偏好"
}`
          },
          {
            role: 'user',
            content: `以下是用户的选品历史：

【通过（喜欢）的商品】：
${examples.positives.map(p => `- ${p.product_title} | ¥${p.product_price} | 视觉分:${p.vision_score || '无'}`).join('\n')}

【跳过（不喜欢）的商品】：
${examples.negatives.map(p => `- ${p.product_title} | ¥${p.product_price} | 视觉分:${p.vision_score || '无'}`).join('\n')}

请分析这个用户的审美偏好。`
          }
        ],
        max_tokens: 800
      }, {
        headers: {
          'Authorization': `Bearer ${config.qwen.apiKey}`,
          'Content-Type': 'application/json'
        },
        timeout: 30000,
        proxy: false
      });

      const content = response.data.choices[0].message.content;
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const profile = JSON.parse(jsonMatch[0]);
        const db = getDb();
        const sampleCount = examples.positives.length + examples.negatives.length;
        db.run('DELETE FROM aesthetic_profile');
        db.run('INSERT INTO aesthetic_profile (profile_data, sample_count) VALUES (?, ?)',
          [JSON.stringify(profile), sampleCount]);
        saveToFile();

        console.log('[审美学习] 画像更新成功，基于', sampleCount, '条数据');
        console.log('[审美学习] 偏好风格:', profile.preferredStyles?.join(', '));
        console.log('[审美学习] 偏好总结:', profile.summary?.slice(0, 80));
        return profile;
      }
    } catch (error) {
      console.error('[审美学习] 画像更新失败:', error.message);
    }
    return null;
  },

  // 获取当前审美画像
  getProfile() {
    try {
      const db = getDb();
      const result = db.exec('SELECT profile_data, sample_count, updated_at FROM aesthetic_profile ORDER BY updated_at DESC LIMIT 1');
      if (result.length > 0 && result[0].values.length > 0) {
        const row = result[0].values[0];
        const columns = result[0].columns;
        return {
          ...JSON.parse(row[columns.indexOf('profile_data')]),
          sampleCount: row[columns.indexOf('sample_count')],
          updatedAt: row[columns.indexOf('updated_at')],
        };
      }
    } catch {}
    return null;
  }
};
