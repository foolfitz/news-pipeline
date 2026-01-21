#!/usr/bin/env node
/**
 * 新增 URLs 命令
 *
 * Usage:
 *   npm run add-urls -- --source <source> --file urls.txt
 *   npm run add-urls -- --source <source> --url "https://..."
 */

import fs from 'fs/promises';
import { addUrls } from '../utils/db.js';
import { loadConfig } from '../utils/config.js';

function parseArgs() {
  const args = process.argv.slice(2);
  const options = { source: null, file: null, url: null };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--source' && args[i + 1]) {
      options.source = args[i + 1];
      i++;
    } else if (args[i] === '--file' && args[i + 1]) {
      options.file = args[i + 1];
      i++;
    } else if (args[i] === '--url' && args[i + 1]) {
      options.url = args[i + 1];
      i++;
    }
  }

  return options;
}

async function main() {
  const { source, file, url } = parseArgs();

  if (!source) {
    console.error('Usage:');
    console.error('  npm run add-urls -- --source <source> --file urls.txt');
    console.error('  npm run add-urls -- --source <source> --url "https://..."');
    process.exit(1);
  }

  if (!file && !url) {
    console.error('錯誤: 請提供 --file 或 --url 參數');
    process.exit(1);
  }

  // 驗證設定檔存在
  try {
    await loadConfig(source);
  } catch (e) {
    console.error(`錯誤: ${e.message}`);
    process.exit(1);
  }

  // 收集 URLs
  let urls = [];

  if (url) {
    urls.push(url);
  }

  if (file) {
    try {
      const content = await fs.readFile(file, 'utf-8');
      const fileUrls = content
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));
      urls.push(...fileUrls);
    } catch (e) {
      console.error(`錯誤: 無法讀取檔案 ${file}: ${e.message}`);
      process.exit(1);
    }
  }

  if (urls.length === 0) {
    console.error('錯誤: 沒有有效的 URL');
    process.exit(1);
  }

  // 新增到資料庫
  const added = await addUrls(source, urls);

  console.log(`來源: ${source}`);
  console.log(`輸入: ${urls.length} 個 URL`);
  console.log(`新增: ${added} 個 (已存在的會跳過)`);
}

main().catch((e) => {
  console.error('錯誤:', e.message);
  process.exit(1);
});
