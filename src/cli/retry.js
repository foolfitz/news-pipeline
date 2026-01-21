#!/usr/bin/env node
/**
 * 重試錯誤命令 - 將 error 狀態的文章重設為 pending
 *
 * Usage: npm run retry -- --source <source>
 */

import { retryErrors, closeDB } from '../utils/db.js';

function parseArgs() {
  const args = process.argv.slice(2);
  const options = { source: null };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--source' && args[i + 1]) {
      options.source = args[i + 1];
      i++;
    }
  }

  return options;
}

async function main() {
  const { source } = parseArgs();

  if (!source) {
    console.error('Usage: npm run retry -- --source <source>');
    process.exit(1);
  }

  const count = await retryErrors(source);

  if (count > 0) {
    console.log(`已將 ${count} 篇文章從 error 重設為 pending`);
  } else {
    console.log('沒有 error 狀態的文章');
  }

  await closeDB();
}

main().catch((e) => {
  console.error('錯誤:', e.message);
  process.exit(1);
});
