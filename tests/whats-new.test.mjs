/**
 * [INPUT]: src/release-notes.mjs、src/Info.plist 与 windows/page-bundle.mjs 的版本号。
 * [OUTPUT]: 校验更新说明的版本与两个平台的构建版本一致，且每节条目为非空字符串。
 * [POS]: build.zsh 的单元测试之一。发布时漏改更新说明会在构建期失败，而不是在用户机器上静默不弹。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { releaseNotes } from '../src/release-notes.mjs';
import { VERSION as windowsVersion } from '../windows/page-bundle.mjs';

test('更新说明的版本与 macOS、Windows 构建版本一致', async () => {
  const plist = await readFile(new URL('../src/Info.plist', import.meta.url), 'utf8');
  const macVersion = plist.match(/<key>CFBundleShortVersionString<\/key><string>([^<]+)<\/string>/)[1];
  assert.equal(releaseNotes.version, macVersion);
  assert.equal(releaseNotes.version, windowsVersion);
});

test('更新说明至少有一条，每条为非空文字', () => {
  const items = [...releaseNotes.added, ...releaseNotes.fixed];
  assert(items.length > 0);
  for (const item of items) assert(typeof item === 'string' && item.trim());
});
