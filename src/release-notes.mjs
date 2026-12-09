/**
 * [INPUT]: 无。发布时由维护者改写。
 * [OUTPUT]: releaseNotes 给出当前版本号与「新增」「修复」两组条目。
 * [POS]: whats-new.mjs 在更新后首次打开时显示这份内容。version 必须等于 Info.plist 与 windows/page-bundle.mjs 的版本，tests/whats-new.test.mjs 校验三者一致。
 *        GitHub Release 的说明沿用同样的两节。平台专属条目加「（Windows）」或「（macOS）」前缀。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export const releaseNotes = {
  version: '1.1.4',
  added: [
    '歌词字号可在歌名旁的「更多」菜单中调为更小、小、标准、大或特大。',
    '中日韩逐字歌词效果优化。',
    '更新后首次打开网易云时显示本次更新内容。',
  ],
  fixed: [
    '逐词歌词的字形抬升不再一顿一顿，在高刷新率屏幕上也连续顺滑。',
    '（macOS）窗口按钮不能跟随系统深浅色切换。',
  ],
};
