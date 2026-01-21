#!/usr/bin/env node
/**
 * 下載命令
 *
 * Usage: npm run download -- --source <source> [--limit <n>]
 */

import { runDownload } from '../download.js';

function parseArgs() {
  const args = process.argv.slice(2);
  const options = { source: null, limit: null };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--source' && args[i + 1]) {
      options.source = args[i + 1];
      i++;
    } else if (args[i] === '--limit' && args[i + 1]) {
      options.limit = parseInt(args[i + 1], 10);
      i++;
    }
  }

  return options;
}

async function main() {
  const { source, limit } = parseArgs();

  if (!source) {
    console.error('Usage: npm run download -- --source <source> [--limit <n>]');
    console.error('Example: npm run download -- --source gaiconf --limit 10');
    process.exit(1);
  }

  console.log(`開始下載 ${source}...`);
  if (limit) {
    console.log(`限制: ${limit} 篇`);
  }
  console.log('');

  try {
    const result = await runDownload(source, { limit });

    console.log('');
    console.log('='.repeat(40));
    console.log(`處理: ${result.processed} 篇`);
    console.log(`成功: ${result.success} 篇`);
    console.log(`失敗: ${result.failed} 篇`);

    if (result.processed === 0) {
      console.log('');
      console.log('沒有待下載的文章');
    }
  } catch (e) {
    console.error(`錯誤: ${e.message}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('錯誤:', e.message);
  process.exit(1);
});
