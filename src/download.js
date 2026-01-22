/**
 * 下載模組 - 核心下載邏輯
 */

import { chromium } from 'playwright';
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import TurndownService from 'turndown';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { spawn, execSync } from 'child_process';

import { loadConfig, loadCookies, getOutputDir } from './utils/config.js';
import { titleToFilename, urlToFilename } from './utils/filename.js';
import { getPendingArticles, updateArticle, saveDB, closeDB } from './utils/db.js';

// Turndown 設定
const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
});

// 保留 code block 的語法高亮
turndown.addRule('fencedCodeBlock', {
  filter: (node) => {
    return node.nodeName === 'PRE' && node.querySelector('code');
  },
  replacement: (content, node) => {
    const code = node.querySelector('code');
    const className = code?.className || '';
    const lang = className.match(/language-(\w+)/)?.[1] || '';
    const text = code?.textContent || content;
    return `\n\`\`\`${lang}\n${text}\n\`\`\`\n`;
  },
});

/**
 * 從頁面提取內容
 */
async function extractContent(page, url, config) {
  const html = await page.content();

  // 移除 style 標籤以避免 JSDOM CSS 解析錯誤
  const cleanHtml = html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');

  if (config.extract.method === 'readability') {
    const dom = new JSDOM(cleanHtml, { url });

    // 移除不需要的元素
    if (config.clean?.removeSelectors?.length > 0) {
      for (const selector of config.clean.removeSelectors) {
        dom.window.document.querySelectorAll(selector).forEach((el) => el.remove());
      }
    }

    const reader = new Readability(dom.window.document);
    const article = reader.parse();

    if (!article) {
      return null;
    }

    const markdown = turndown.turndown(article.content);

    return {
      title: article.title,
      content_html: article.content,
      content_md: markdown,
    };
  } else if (config.extract.method === 'selector' && config.extract.selector) {
    const dom = new JSDOM(cleanHtml, { url });
    const element = dom.window.document.querySelector(config.extract.selector);

    if (!element) {
      return null;
    }

    // 移除不需要的元素
    if (config.clean?.removeSelectors?.length > 0) {
      for (const selector of config.clean.removeSelectors) {
        element.querySelectorAll(selector).forEach((el) => el.remove());
      }
    }

    const title =
      dom.window.document.querySelector('title')?.textContent ||
      dom.window.document.querySelector('h1')?.textContent ||
      'Untitled';

    const markdown = turndown.turndown(element.innerHTML);

    return {
      title: title.trim(),
      content_html: element.innerHTML,
      content_md: markdown,
    };
  }

  // method === 'full'
  const dom = new JSDOM(cleanHtml, { url });
  const title = dom.window.document.querySelector('title')?.textContent || 'Untitled';
  const body = dom.window.document.body;

  const markdown = turndown.turndown(body.innerHTML);

  return {
    title: title.trim(),
    content_html: body.innerHTML,
    content_md: markdown,
  };
}

/**
 * 產生 Markdown 檔案內容（含 frontmatter）
 */
function generateMarkdown(article, config) {
  const { title, url, source, content_md, downloaded_at, summary } = article;

  if (!config.output.frontmatter) {
    return `# ${title}\n\n${content_md}`;
  }

  const frontmatter = [
    '---',
    `title: "${title.replace(/"/g, '\\"')}"`,
    `url: "${url}"`,
    `source: "${source}"`,
    `downloaded_at: "${downloaded_at}"`,
  ];

  if (summary) {
    frontmatter.push(`summary: "${summary.replace(/"/g, '\\"')}"`);
  }

  frontmatter.push('---', '');

  return frontmatter.join('\n') + '\n' + content_md;
}

/**
 * 檢查頁面是否顯示付費牆或登入牆
 * @param {string} html - 頁面 HTML
 * @param {string} source - 來源 ID
 * @returns {{blocked: boolean, reason: string|null}}
 */
function checkPaywall(html, source) {
  const paywallIndicators = {
    mainichi: [
      'この記事は有料記事です',
      '会員登録',
      'ログインしてください',
      '続きを読むには',
    ],
    // 可以為其他來源加入指標
  };

  const indicators = paywallIndicators[source] || paywallIndicators.mainichi;

  for (const indicator of indicators) {
    if (html.includes(indicator)) {
      return { blocked: true, reason: indicator };
    }
  }

  return { blocked: false, reason: null };
}

/**
 * 下載單篇文章
 */
async function downloadArticle(page, article, config) {
  const { id, url, source } = article;

  const waitUntil = config.extract.waitUntil || 'networkidle';
  const timeout = config.extract.timeout || 30000;
  await page.goto(url, { waitUntil, timeout });

  // 檢查是否遇到 Cloudflare 驗證頁面
  const title = await page.title();
  if (title.includes('Just a moment') || title.includes('Checking your browser')) {
    console.log('    ⏳ 偵測到 Cloudflare 驗證，請在瀏覽器中完成人機驗證...');
    // 等待頁面標題改變（驗證完成後會跳轉）
    await page.waitForFunction(
      () => !document.title.includes('Just a moment') && !document.title.includes('Checking your browser'),
      { timeout: 120000 } // 最多等 2 分鐘
    );
    console.log('    ✓ Cloudflare 驗證完成');
    // 驗證完成後再等待一下讓頁面完全載入
    await page.waitForTimeout(2000);
  }

  // 等待頁面載入
  if (config.extract.waitForSelector) {
    await page.waitForSelector(config.extract.waitForSelector, { timeout: 10000 });
  } else if (config.extract.waitFor) {
    await page.waitForTimeout(config.extract.waitFor);
  }

  // 檢查是否遇到付費牆或登入牆
  const html = await page.content();
  const { blocked, reason } = checkPaywall(html, source);

  if (blocked) {
    throw new Error(`遇到付費牆或登入限制: "${reason}"。請確認 cookies 有效且帳號有訂閱權限`);
  }

  // 提取內容
  const content = await extractContent(page, url, config);

  if (!content) {
    throw new Error('無法解析內容');
  }

  const downloaded_at = new Date().toISOString();

  // 產生檔名
  const filename =
    config.output.filenameFrom === 'url'
      ? urlToFilename(url)
      : titleToFilename(content.title, {
          removeEmoji: config.output.removeEmoji,
          removeSpecialChars: config.output.removeSpecialChars,
        });

  // 輸出 Markdown 檔案
  const outputDir = getOutputDir(source);
  await fs.mkdir(outputDir, { recursive: true });

  const articleData = {
    title: content.title,
    url,
    source,
    content_md: content.content_md,
    downloaded_at,
    summary: null,
  };

  const markdown = generateMarkdown(articleData, config);
  const outputPath = path.join(outputDir, filename);
  await fs.writeFile(outputPath, markdown, 'utf-8');

  // 更新資料庫
  await updateArticle(id, {
    title: content.title,
    filename,
    content_html: content.content_html,
    content_md: content.content_md,
    status: 'downloaded',
    downloaded_at,
    error: null,
  });

  return { title: content.title, filename };
}

/**
 * 檢查 cookies 是否過期
 * @param {object[]} cookies - cookies 陣列
 * @returns {{expired: boolean, expiringSoon: boolean, soonestExpiry: number|null}}
 */
function checkCookiesExpiry(cookies) {
  const now = Math.floor(Date.now() / 1000); // 當前時間 (秒)
  const oneHour = 60 * 60;

  let soonestExpiry = null;
  let hasExpired = false;
  let expiringSoon = false;

  for (const cookie of cookies) {
    // 忽略 session cookies (expires: -1)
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

  return {
    expired: hasExpired,
    expiringSoon,
    soonestExpiry,
  };
}

// 取得系統 Chrome user data 路徑
function getChromeUserDataDir() {
  const platform = os.platform();
  const homeDir = os.homedir();

  if (platform === 'linux') {
    return path.join(homeDir, '.config/google-chrome');
  } else if (platform === 'darwin') {
    return path.join(homeDir, 'Library/Application Support/Google/Chrome');
  } else if (platform === 'win32') {
    return path.join(homeDir, 'AppData/Local/Google/Chrome/User Data');
  }

  return null;
}

// 啟動 Chrome 並連接（用於繞過 Cloudflare）
async function launchAndConnectChrome(profileDir = 'Default', cookies = []) {
  const originalUserDataDir = getChromeUserDataDir();
  const tempUserDataDir = path.join(os.tmpdir(), 'news-pipeline-chrome-profile');

  const platform = os.platform();
  let chromeCmd;
  if (platform === 'linux') {
    chromeCmd = 'google-chrome';
  } else if (platform === 'darwin') {
    chromeCmd = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  } else if (platform === 'win32') {
    chromeCmd = 'chrome.exe';
  }

  // 複製原始 profile 到臨時目錄（保留瀏覽器指紋，繞過 Cloudflare）
  const originalProfilePath = path.join(originalUserDataDir, profileDir);
  const tempProfilePath = path.join(tempUserDataDir, profileDir);

  console.log('複製 Chrome profile 以繞過 Cloudflare...');
  try {
    execSync(`mkdir -p "${tempUserDataDir}"`, { stdio: 'ignore' });
    execSync(`rsync -a --delete --exclude='Cache' --exclude='Code Cache' --exclude='GPUCache' --exclude='Service Worker' --exclude='File System' "${originalProfilePath}/" "${tempProfilePath}/"`, { stdio: 'ignore' });
    const localStateSrc = path.join(originalUserDataDir, 'Local State');
    const localStateDst = path.join(tempUserDataDir, 'Local State');
    execSync(`cp "${localStateSrc}" "${localStateDst}" 2>/dev/null || true`, { stdio: 'ignore' });
  } catch (e) {
    console.log(`警告: 無法複製 profile，將使用空白 profile`);
  }

  // 啟動 Chrome 參數
  const chromeArgs = [
    `--remote-debugging-port=9222`,
    `--user-data-dir=${tempUserDataDir}`,
    `--profile-directory=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
  ];

  const chromeProcess = spawn(chromeCmd, chromeArgs, {
    detached: true,
    stdio: 'ignore',
  });
  chromeProcess.unref();

  // 等待 Chrome 啟動
  let browser = null;
  console.log('等待 Chrome 啟動...');

  for (let i = 0; i < 30; i++) {
    try {
      await new Promise((r) => setTimeout(r, 1000));
      browser = await chromium.connectOverCDP('http://localhost:9222');
      console.log('✓ 已連接到 Chrome');
      break;
    } catch (e) {
      // 繼續等待
    }
  }

  if (!browser) {
    throw new Error('無法連接到 Chrome，請確認已關閉所有 Chrome 視窗');
  }

  // 取得 context 並加入 cookies
  const contexts = browser.contexts();
  const context = contexts[0] || await browser.newContext();

  if (cookies.length > 0) {
    await context.addCookies(cookies);
  }

  return { browser, context };
}

/**
 * 執行下載
 * @param {string} source - 來源 ID
 * @param {object} options - 選項
 * @param {number} options.limit - 下載數量限制
 * @returns {Promise<{processed: number, success: number, failed: number}>}
 */
export async function runDownload(source, options = {}) {
  const { limit = null } = options;

  // 載入設定
  const config = await loadConfig(source);

  // 取得待下載文章
  const articles = await getPendingArticles(source, 'pending', limit);

  if (articles.length === 0) {
    return { processed: 0, success: 0, failed: 0 };
  }

  // 載入 cookies
  let cookies = [];
  if (config.auth.type === 'cookies') {
    try {
      cookies = await loadCookies(source);
      console.log(`已載入 ${cookies.length} 個 cookies`);

      // 檢查 cookies 過期狀態
      const { expired, expiringSoon, soonestExpiry } = checkCookiesExpiry(cookies);

      if (expired) {
        console.warn('⚠️  警告: 部分 cookies 已過期');
        console.warn(`   請執行重新登入: npm run login -- --source ${source}`);
        console.warn('');
      } else if (expiringSoon && soonestExpiry) {
        const expiryDate = new Date(soonestExpiry * 1000);
        console.warn(`⚠️  警告: 部分 cookies 將在 ${expiryDate.toLocaleString()} 過期`);
        console.warn(`   建議稍後重新登入: npm run login -- --source ${source}`);
        console.warn('');
      }
    } catch (e) {
      console.error(`錯誤: ${e.message}`);
      throw e;
    }
  }

  // 啟動瀏覽器
  let browser, context, page;
  const useConnect = config.browser?.useConnect === true;

  if (useConnect) {
    // 使用系統 Chrome profile（繞過 Cloudflare）
    const result = await launchAndConnectChrome('Default', cookies);
    browser = result.browser;
    context = result.context;
    const existingPages = context.pages();
    page = existingPages.length > 0 ? existingPages[0] : await context.newPage();
  } else {
    // 使用 Playwright 內建瀏覽器
    const headless = config.browser?.headless !== false; // 預設 true
    browser = await chromium.launch({ headless });
    context = await browser.newContext();

    if (cookies.length > 0) {
      await context.addCookies(cookies);
    }

    page = await context.newPage();
  }

  let success = 0;
  let failed = 0;

  for (let i = 0; i < articles.length; i++) {
    const article = articles[i];
    const progress = `[${i + 1}/${articles.length}]`;

    console.log(`${progress} 處理: ${article.url}`);

    try {
      const result = await downloadArticle(page, article, config);
      console.log(`  ✓ ${result.filename}`);
      success++;
    } catch (e) {
      console.error(`  ✗ ${e.message}`);
      await updateArticle(article.id, {
        status: 'error',
        error: e.message,
      });
      failed++;
    }

    // 每處理一篇就儲存
    await saveDB();
  }

  await browser.close();
  await closeDB();

  return { processed: articles.length, success, failed };
}
