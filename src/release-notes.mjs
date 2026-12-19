/**
 * [INPUT]: 无。发布时由维护者改写。
 * [OUTPUT]: releaseNotes 给出当前版本号与「新增」「修复」两组条目。
 * [POS]: whats-new.mjs 在更新后首次打开时显示这份内容。version 必须等于 Info.plist 与 windows/page-bundle.mjs 的版本，tests/whats-new.test.mjs 校验三者一致。
 *        GitHub Release 的说明沿用同样的两节。平台专属条目加「（Windows）」或「（macOS）」前缀。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export const releaseNotes = {
  version: '1.1.5',
  added: [],
  fixed: [
    '播放页右侧显示播放列表时，滑到评论区后界面卡死。',
    '收起播放页后，播放列表仍留在首页右侧。',
    '滑向评论区时，播放列表要等完全进入评论区才消失。',
  ],
};
