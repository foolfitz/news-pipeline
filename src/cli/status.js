#!/usr/bin/env node
/**
 * 狀態查詢命令
 *
 * Usage:
 *   npm run status
 *   npm run status -- --source <source>
 */

import { getStats, closeDB } from '../utils/db.js';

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

  const stats = await getStats(source);

  if (Object.keys(stats).length === 0) {
    console.log('沒有任何文章記錄');
    await closeDB();
    return;
  }

  console.log('');
  console.log('='.repeat(60));

  for (const [sourceName, counts] of Object.entries(stats)) {
    console.log(`\n來源: ${sourceName}`);
    console.log('-'.repeat(40));
    console.log(`  pending:     ${String(counts.pending || 0).padStart(5)}`);
    console.log(`  downloaded:  ${String(counts.downloaded || 0).padStart(5)}`);
    console.log(`  cleaned:     ${String(counts.cleaned || 0).padStart(5)}`);
    console.log(`  summarized:  ${String(counts.summarized || 0).padStart(5)}`);
    console.log(`  done:        ${String(counts.done || 0).padStart(5)}`);
    console.log(`  error:       ${String(counts.error || 0).padStart(5)}`);
    console.log('-'.repeat(40));
    console.log(`  total:       ${String(counts.total || 0).padStart(5)}`);
  }

  console.log('\n' + '='.repeat(60));

  await closeDB();
}

main().catch((e) => {
  console.error('錯誤:', e.message);
  process.exit(1);
});
