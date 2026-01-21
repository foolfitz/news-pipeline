/**
 * 下載模組 - 核心下載邏輯
 */

import { chromium } from 'playwright';
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import TurndownService from 'turndown';
import fs from 'fs/promises';
import path from 'path';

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

  if (config.extract.method === 'readability') {
    const dom = new JSDOM(html, { url });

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
    const dom = new JSDOM(html, { url });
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
  const dom = new JSDOM(html, { url });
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

  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });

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
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();

  if (cookies.length > 0) {
    await context.addCookies(cookies);
  }

  const page = await context.newPage();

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
