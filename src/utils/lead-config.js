/**
 * 引言配置檢查工具
 * 檢查來源是否已配置引言提取規則
 */

import { getPendingArticles } from './db.js';

/**
 * 檢查引言配置狀態
 * @param {string} source - 來源 ID
 * @param {object} config - 來源配置
 * @returns {Promise<object>} 配置狀態
 */
export async function checkLeadConfig(source, config) {
  // 檢查是否已配置引言提取
  const hasLeadConfig = config.extract?.lead?.enabled && config.extract?.lead?.prompt;

  if (hasLeadConfig) {
    return {
      needsSetup: false,
      configured: true,
      prompt: config.extract.lead.prompt
    };
  }

  // 檢查是否有已下載的樣本文章
  const samples = await getPendingArticles(source, 'downloaded', 5);

  return {
    needsSetup: true,
    configured: false,
    sampleCount: samples.length,
    hasSamples: samples.length > 0
  };
}

/**
 * 驗證引言提取配置的有效性
 * @param {object} leadConfig - 引言配置
 * @returns {object} 驗證結果
 */
export function validateLeadConfig(leadConfig) {
  if (!leadConfig) {
    return {
      valid: false,
      error: '缺少引言配置'
    };
  }

  if (!leadConfig.enabled) {
    return {
      valid: false,
      error: '引言提取未啟用'
    };
  }

  if (!leadConfig.prompt || leadConfig.prompt.trim().length === 0) {
    return {
      valid: false,
      error: '缺少引言提取提示詞'
    };
  }

  return {
    valid: true
  };
}
