const axios = require('axios');
// 通过 configLoader 读取，env 注入后的 config 单例（不直接 require json）
const { config } = require('../utils/configLoader');
const aestheticLearning = require('./aestheticLearning');

const API_KEY = config.qwen.apiKey;
const API_URL = config.qwen.apiUrl;
const MODEL = config.qwen.model;

/**
 * 下载图片并转为base64 data URL
 * 1688/alicdn有防盗链，Qwen API无法直接下载，需要我们代理下载
 */
async function imageToBase64(url) {
  const resp = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 15000,
    maxRedirects: 5,
    headers: {
      'Referer': 'https://www.1688.com/',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    },
    // 代理可选：HTTP_PROXY 设置时走代理，否则直连
    proxy: config.proxy ? config.proxy.axios : false,
  });
  const base64 = Buffer.from(resp.data).toString('base64');
  const contentType = resp.headers['content-type'] || 'image/jpeg';
  return `data:${contentType};base64,${base64}`;
}

async function analyzeProductImage(imageUrl, productTitle, category) {
  try {
    console.log('[视觉AI] 开始评估:', productTitle.slice(0, 30));

    // 先下载图片转base64，绕过防盗链
    let imgContent;
    try {
      imgContent = await imageToBase64(imageUrl);
    } catch (dlErr) {
      console.error('[视觉AI] 图片下载失败:', dlErr.message);
      return null;
    }

    // 获取审美画像，增强评估提示
    let profilePrompt = '';
    try {
      const profile = aestheticLearning.getProfile();
      if (profile && profile.preferredStyles) {
        profilePrompt = `\n\n【用户审美偏好参考】
偏好风格: ${(profile.preferredStyles || []).join('、')}
偏好颜色: ${(profile.preferredColors || []).join('、')}
偏好价格: ¥${profile.preferredPriceRange?.min || '?'}-${profile.preferredPriceRange?.max || '?'}
回避风格: ${(profile.avoidStyles || []).join('、')}
审美关键词: ${(profile.aestheticKeywords || []).join('、')}
请结合以上用户偏好进行评估，符合偏好的适当加分，不符合的适当减分。`;
      }
    } catch (e) { /* 无画像，跳过 */ }

    const response = await axios.post(API_URL, {
      model: MODEL,
      messages: [
        {
          role: 'system',
          content: `你是一个东南亚跨境电商选品专家，专门评估时尚配饰（手镯、耳环、项链、发饰、手机链等）的外观是否适合东南亚市场（马来西亚、泰国、新加坡）。

你需要从以下5个维度评分（每项1-10分）：
1. 颜值吸引力：整体外观是否好看、精致、有质感
2. 东南亚适配度：配色、风格是否符合东南亚消费者审美（偏好：金色、彩色、夸张款式、民族风、可爱风）
3. 图片质量：商品图拍摄是否清晰、背景干净、展示到位
4. 差异化：款式是否有特色，不是烂大街的基础款
5. 社交媒体潜力：这个商品放在TikTok上是否容易吸引点击

totalScore的计算方式：5个维度分数相加 × 2，满分100分。

请严格按以下JSON格式返回，不要返回任何其他内容，不要用markdown代码块包裹：
{"scores":{"appearance":8,"seaFit":7,"imageQuality":9,"uniqueness":6,"socialPotential":8},"totalScore":76,"summary":"一句话总结","recommendation":"推荐/观望/不推荐"}`
        },
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: { url: imgContent }
            },
            {
              type: 'text',
              text: `商品标题：${productTitle}\n品类：${category || '时尚配饰'}\n请评估这个商品。${profilePrompt}`
            }
          ]
        }
      ],
      max_tokens: 500
    }, {
      headers: {
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Type': 'application/json'
      },
      timeout: 30000,
      proxy: false
    });

    const content = response.data.choices[0].message.content;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const result = JSON.parse(jsonMatch[0]);
      console.log('[视觉AI] 评分完成:', productTitle.slice(0, 20), '→', result.totalScore, '分,', result.recommendation);
      return result;
    }
    throw new Error('AI返回格式异常: ' + content.slice(0, 100));
  } catch (error) {
    console.error('[视觉AI] 评分失败:', error.message);
    return null;
  }
}

module.exports = { analyzeProductImage };
