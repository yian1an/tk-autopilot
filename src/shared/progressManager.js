const progressData = {};

module.exports = {
  // platform: '1688' 或 'miaoshou'
  setProgress(platform, step, status, message) {
    progressData[platform] = { step, status, message, updatedAt: Date.now() };
  },

  getProgress(platform) {
    if (platform) {
      return progressData[platform] || { step: 0, status: 'idle', message: '' };
    }
    // 没指定平台就返回最近更新的那个
    let latest = { step: 0, status: 'idle', message: '', platform: null };
    for (const [p, data] of Object.entries(progressData)) {
      if (!latest.updatedAt || data.updatedAt > latest.updatedAt) {
        latest = { ...data, platform: p };
      }
    }
    return latest;
  },

  clearProgress(platform) {
    if (platform) {
      delete progressData[platform];
    } else {
      Object.keys(progressData).forEach(k => delete progressData[k]);
    }
  }
};
