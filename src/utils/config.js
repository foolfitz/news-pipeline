/**
 * 設定檔載入工具
 */

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = path.join(__dirname, '../../configs');
const COOKIES_DIR = path.join(__dirname, '../../cookies');

/**
 * 載入來源設定檔
 * @param {string} source - 來源 ID (如 'gaiconf', 'medium')
 * @returns {Promise<object>} 設定物件
 */
export async function loadConfig(source) {
  const configPath = path.join(CONFIG_DIR, `${source}.json`);

  try {
    const content = await fs.readFile(configPath, 'utf-8');
    const config = JSON.parse(content);

    // 設定預設值
    return {
      name: source,
      displayName: config.displayName || source,
      baseUrl: config.baseUrl || '',

      auth: {
        type: 'none',
        cookieFile: null,
        loginUrl: null,
        ...config.auth,
      },

      extract: {
        method: 'readability',
        selector: null,
        waitFor: 2000,
        waitForSelector: null,
        ...config.extract,
      },

      clean: {
        removeSelectors: [],
        keepImages: true,
        ...config.clean,
      },

      output: {
        filenameFrom: 'title',
        removeEmoji: true,
        removeSpecialChars: true,
        frontmatter: true,
        downloadImages: false,
        ...config.output,
      },

      ...config,
    };
  } catch (e) {
    if (e.code === 'ENOENT') {
      throw new Error(`設定檔不存在: configs/${source}.json`);
    }
    throw new Error(`載入設定檔失敗: ${e.message}`);
  }
}

/**
 * 載入 cookies
 * @param {string} source - 來源 ID
 * @returns {Promise<object[]>} cookies 陣列 (Playwright 格式)
 */
export async function loadCookies(source) {
  const cookiePath = path.join(COOKIES_DIR, `${source}.json`);

  try {
    const content = await fs.readFile(cookiePath, 'utf-8');
    return JSON.parse(content);
  } catch (e) {
    if (e.code === 'ENOENT') {
      throw new Error(`Cookies 不存在: cookies/${source}.json，請先執行 npm run login -- --source ${source}`);
    }
    throw new Error(`載入 cookies 失敗: ${e.message}`);
  }
}

/**
 * 儲存 cookies
 * @param {string} source - 來源 ID
 * @param {object[]} cookies - cookies 陣列 (Playwright 格式)
 */
export async function saveCookies(source, cookies) {
  await fs.mkdir(COOKIES_DIR, { recursive: true });
  const cookiePath = path.join(COOKIES_DIR, `${source}.json`);
  await fs.writeFile(cookiePath, JSON.stringify(cookies, null, 2), 'utf-8');
}

/**
 * 列出所有可用的來源設定
 * @returns {Promise<string[]>} 來源 ID 陣列
 */
export async function listSources() {
  try {
    const files = await fs.readdir(CONFIG_DIR);
    return files
      .filter(f => f.endsWith('.json') && !f.startsWith('_'))
      .map(f => f.replace('.json', ''));
  } catch {
    return [];
  }
}

/**
 * 取得輸出目錄路徑
 * @param {string} source - 來源 ID
 * @returns {string} 輸出目錄絕對路徑
 */
export function getOutputDir(source) {
  return path.join(__dirname, '../../data/output', source);
}

/**
 * 檢查 cookies 過期狀態
 * @param {object[]} cookies - cookies 陣列
 * @returns {{hasExpired: boolean, expiringSoon: boolean, soonestExpiry: number|null}}
 */
function checkCookiesExpiry(cookies) {
  const now = Math.floor(Date.now() / 1000);
  const oneHour = 60 * 60;

  let soonestExpiry = null;
  let hasExpired = false;
  let expiringSoon = false;

  for (const cookie of cookies) {
    if (cookie.expires && cookie.expires > 0) {
      const expiryTime = Math.floor(cookie.expires);

      if (expiryTime < now) {
        hasExpired = true;
      } else if (expiryTime < now + oneHour) {
        expiringSoon = true;
      }

      if (!soonestExpiry || expiryTime < soonestExpiry) {
        soonestExpiry = expiryTime;
      }
    }
  }

  return { hasExpired, expiringSoon, soonestExpiry };
}

/**
 * 創建新的來源配置檔
 * @param {object} options - 配置選項
 * @param {string} options.source - 來源 ID (如 'nytimes', 'bbc')
 * @param {string} options.displayName - 顯示名稱
 * @param {string} options.baseUrl - 網站根網址
 * @param {string} options.authType - 認證類型 ('none' | 'cookies')
 * @param {string} options.extractMethod - 提取方法 ('readability' | 'selector' | 'full')
 * @param {string} options.extractSelector - CSS 選擇器 (當 method='selector' 時)
 * @param {number} options.waitFor - 等待時間 (毫秒)
 * @returns {Promise<object>} 創建結果
 */
export async function createSourceConfig(options) {
  const {
    source,
    displayName,
    baseUrl,
    authType = 'none',
    extractMethod = 'readability',
    extractSelector = null,
    waitFor = 2000,
  } = options;

  try {
    // 驗證必填參數
    if (!source || typeof source !== 'string') {
      return {
        success: false,
        error: '缺少必要參數: source (來源 ID)',
      };
    }

    if (!baseUrl || typeof baseUrl !== 'string') {
      return {
        success: false,
        error: '缺少必要參數: baseUrl (網站根網址)',
      };
    }

    // 驗證來源 ID 格式（只允許小寫字母、數字、連字號）
    if (!/^[a-z0-9-]+$/.test(source)) {
      return {
        success: false,
        error: '來源 ID 只能包含小寫字母、數字和連字號',
      };
    }

    // 驗證 URL
    try {
      new URL(baseUrl);
    } catch {
      return {
        success: false,
        error: '無效的 baseUrl 格式',
      };
    }

    // 檢查來源是否已存在
    const configPath = path.join(CONFIG_DIR, `${source}.json`);
    try {
      await fs.access(configPath);
      return {
        success: false,
        error: `來源 ${source} 已存在，請使用不同的名稱`,
        existingConfigPath: `configs/${source}.json`,
      };
    } catch {
      // 檔案不存在，可以繼續
    }

    // 建立配置物件
    const config = {
      name: source,
      displayName: displayName || source,
      baseUrl,
      auth: {
        type: authType,
      },
      extract: {
        method: extractMethod,
        waitFor,
      },
      output: {
        filenameFrom: 'title',
        removeEmoji: true,
        frontmatter: true,
      },
    };

    // 如果需要 cookies 認證，加入 loginUrl
    if (authType === 'cookies') {
      config.auth.cookieFile = `./cookies/${source}.json`;
      config.auth.loginUrl = `${baseUrl}/login`;
    }

    // 如果使用 selector 提取，加入選擇器
    if (extractMethod === 'selector' && extractSelector) {
      config.extract.selector = extractSelector;
    }

    // 確保 configs 目錄存在
    await fs.mkdir(CONFIG_DIR, { recursive: true });

    // 寫入配置檔
    await fs.writeFile(
      configPath,
      JSON.stringify(config, null, 2) + '\n',
      'utf-8'
    );

    return {
      success: true,
      source,
      configPath: `configs/${source}.json`,
      config,
      message: `已成功創建來源配置: ${displayName || source}`,
      nextSteps: authType === 'cookies'
        ? [
            `1. 執行登入: npm run login -- --source ${source}`,
            `2. 新增 URL: npm run add-urls -- --source ${source} --url "YOUR_URL"`,
            `3. 開始下載: npm run download -- --source ${source}`,
          ]
        : [
            `1. 新增 URL: npm run add-urls -- --source ${source} --url "YOUR_URL"`,
            `2. 開始下載: npm run download -- --source ${source}`,
          ],
    };
  } catch (e) {
    return {
      success: false,
      error: `創建配置失敗: ${e.message}`,
    };
  }
}

/**
 * 從 URL 偵測對應的來源
 * @param {string} url - 文章 URL
 * @returns {Promise<object>} 偵測結果
 */
export async function detectSourceFromUrl(url) {
  try {
    // 解析 URL
    const urlObj = new URL(url);
    const hostname = urlObj.hostname;

    // 取得所有已配置的來源
    const sources = await listSources();

    // 逐一比對
    for (const sourceId of sources) {
      try {
        const config = await loadConfig(sourceId);

        // 比對 baseUrl
        if (config.baseUrl) {
          const baseUrlObj = new URL(config.baseUrl);
          const baseHostname = baseUrlObj.hostname;

          // 完全匹配或子域名匹配
          if (hostname === baseHostname || hostname.endsWith(`.${baseHostname}`)) {
            return {
              found: true,
              source: sourceId,
              displayName: config.displayName,
              baseUrl: config.baseUrl,
              requiresAuth: config.auth?.type !== 'none',
              message: `已找到匹配的來源: ${config.displayName}`,
            };
          }
        }
      } catch (e) {
        // 忽略個別來源的載入錯誤
        continue;
      }
    }

    // 未找到匹配的來源
    return {
      found: false,
      hostname,
      message: `未找到匹配的來源配置`,
      suggestion: `您可以為 ${hostname} 創建新的來源配置`,
      configExample: {
        name: hostname.replace(/\./g, '-'),
        displayName: hostname,
        baseUrl: `https://${hostname}`,
        auth: {
          type: 'none',
        },
      },
    };
  } catch (e) {
    return {
      error: true,
      message: `無效的 URL: ${e.message}`,
    };
  }
}

/**
 * 檢查登入狀態
 * @param {string} source - 來源 ID
 * @returns {Promise<object>} 登入狀態資訊
 */
export async function checkLoginStatus(source) {
  try {
    // 載入設定
    const config = await loadConfig(source);

    // 如果不需要認證，直接返回
    if (!config.auth || config.auth.type === 'none') {
      return {
        requiresAuth: false,
        hasCookies: false,
        cookiesValid: true,
        needsLogin: false,
        message: '此來源不需要登入',
      };
    }

    // 檢查 cookies
    if (config.auth.type === 'cookies') {
      const cookiePath = path.join(COOKIES_DIR, `${source}.json`);

      try {
        // 檢查檔案是否存在
        await fs.access(cookiePath);

        // 載入並檢查 cookies
        const cookies = await loadCookies(source);
        const { hasExpired, expiringSoon, soonestExpiry } = checkCookiesExpiry(cookies);

        if (hasExpired) {
          return {
            requiresAuth: true,
            hasCookies: true,
            cookiesValid: false,
            needsLogin: true,
            expiresAt: soonestExpiry ? new Date(soonestExpiry * 1000).toISOString() : null,
            message: 'Cookies 已過期，需要重新登入',
          };
        }

        if (expiringSoon) {
          return {
            requiresAuth: true,
            hasCookies: true,
            cookiesValid: true,
            needsLogin: false,
            expiresAt: soonestExpiry ? new Date(soonestExpiry * 1000).toISOString() : null,
            message: `Cookies 即將過期（${new Date(soonestExpiry * 1000).toLocaleString()}），建議稍後重新登入`,
          };
        }

        return {
          requiresAuth: true,
          hasCookies: true,
          cookiesValid: true,
          needsLogin: false,
          expiresAt: soonestExpiry ? new Date(soonestExpiry * 1000).toISOString() : null,
          message: 'Cookies 有效',
        };
      } catch (e) {
        if (e.code === 'ENOENT') {
          return {
            requiresAuth: true,
            hasCookies: false,
            cookiesValid: false,
            needsLogin: true,
            message: 'Cookies 不存在，需要登入',
            loginCommand: `npm run login -- --source ${source}`,
          };
        }
        throw e;
      }
    }

    // 其他認證類型
    return {
      requiresAuth: true,
      hasCookies: false,
      cookiesValid: false,
      needsLogin: true,
      message: `不支援的認證類型: ${config.auth.type}`,
    };
  } catch (e) {
    return {
      error: true,
      message: e.message,
    };
  }
}
