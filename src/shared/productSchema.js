// 统一商品格式，不管来自哪个平台都转成这个格式
module.exports = {
  // 将1688的原始数据转为统一格式
  normalize1688Product(raw) {
    return {
      id: raw.id || raw.offerId || '',
      title: raw.title || '',
      imageUrl: raw.imageUrl || raw.image || '',
      price: parseFloat(raw.price) || 0,
      sales: raw.sales || raw.monthSales || 0,
      rating: raw.rating || 0,
      supplierName: raw.supplierName || raw.shopName || '',
      productUrl: raw.productUrl || raw.link || '',
      category: raw.category || '',
      tags: raw.tags || [],
      source: '1688',
      ruleScore: raw.ruleScore || null,
      visionScore: raw.visionScore || null,
      visionDetail: raw.visionDetail || null,
      recommendation: raw.recommendation || null,
      summary: raw.summary || null,
      localImagePath: raw.localImagePath || null
    };
  },

  normalizeMiaoshouProduct(raw) {
    return {
      id: 'ms_' + (raw.rank || Date.now()),
      title: raw.title || '',
      imageUrl: raw.imageUrl || '',
      price: parseFloat(raw.price) || 0,
      sales: raw.totalSales || raw.dailySales || 0,
      dailySales: raw.dailySales || 0,
      rating: 0,
      supplierName: '',
      productUrl: raw.productUrl || '',
      category: '时尚配件',
      tags: [],
      source: 'miaoshou',
      rank: raw.rank || 0,
      gmv: raw.gmv || '',
      ruleScore: null,
      visionScore: null,
      visionDetail: null,
      recommendation: null,
      summary: null,
      localImagePath: null
    };
  }
};
