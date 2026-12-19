const assert = require('node:assert');
const api = require('./youtube-downloader.user.js');

// 1. 文件名清洗
assert.strictEqual(api.sanitizeFilename('a/b:c*d?e"f<g>h|i\\j'), 'a b c d e f g h i j');
assert.strictEqual(api.sanitizeFilename(''), 'youtube-video');

// 2. mime -> 扩展名
assert.strictEqual(api.extFromMime('video/mp4; codecs="avc1"'), 'mp4');
assert.strictEqual(api.extFromMime('audio/mp4; codecs="mp4a"'), 'm4a');
assert.strictEqual(api.extFromMime('video/webm'), 'webm');

// 3. 从 HTML 解析 playerResponse（标题里带花括号和引号，验证括号配平）
const pr = {
  videoDetails: { videoId: 'abc123', title: '标题 {带括号} "引号"' },
  streamingData: {
    formats: [
      { itag: 18, url: 'https://x/360', qualityLabel: '360p', height: 360, bitrate: 500000, mimeType: 'video/mp4', contentLength: '1048576' },
      { itag: 22, url: 'https://x/720', qualityLabel: '720p', height: 720, bitrate: 2000000, mimeType: 'video/mp4', contentLength: '5242880' },
      { itag: 99, signatureCipher: 's=xxx', qualityLabel: '1080p', height: 1080, mimeType: 'video/mp4' }, // 加密，应被过滤
    ],
    adaptiveFormats: [
      { itag: 137, url: 'https://x/v1080', qualityLabel: '1080p', height: 1080, bitrate: 4000000, mimeType: 'video/mp4' },
      { itag: 140, url: 'https://x/a', bitrate: 128000, mimeType: 'audio/mp4' },
    ],
  },
};
const html = `<script>var ytInitialPlayerResponse = ${JSON.stringify(pr)};var meta={};</script>`;
const parsed = api.parsePlayerResponseFromHtml(html);
assert.strictEqual(parsed.videoDetails.title, '标题 {带括号} "引号"');
assert.strictEqual(api.parsePlayerResponseFromHtml('<html>nope</html>'), null);

// 4. 格式收集：过滤加密、排序（progressive 高清优先，其次仅视频、仅音频）
const formats = api.collectFormats(parsed);
assert.strictEqual(formats.length, 4);
assert.deepStrictEqual(formats.map(f => f.itag), [22, 18, 137, 140]);
assert.strictEqual(formats[0].kind, 'progressive');
assert.strictEqual(formats[3].kind, 'audio');
assert.strictEqual(formats[3].ext, 'm4a');
assert.ok(api.formatLabel(formats[0]).includes('720p'));
assert.ok(api.formatLabel(formats[0]).includes('5.0 MB'));
assert.deepStrictEqual(api.collectFormats(null), []);
assert.deepStrictEqual(api.collectFormats({}), []);

// 5. 诊断计数：分清「全加密」和「没读到数据」
assert.deepStrictEqual(api.summarizeFormats(parsed),
  { total: 5, direct: 4, ciphered: 1, playability: '' });
assert.deepStrictEqual(api.summarizeFormats(null),
  { total: 0, direct: 0, ciphered: 0, playability: '' });
assert.strictEqual(api.summarizeFormats({ playabilityStatus: { status: 'LOGIN_REQUIRED' } }).playability,
  'LOGIN_REQUIRED');

// 6. 面板定位：普通页按钮在上方 -> 向下展开；Shorts 悬浮按钮在右下角 -> 向上展开且不越界
const below = api.computePanelPosition({ left: 100, top: 120, bottom: 156 }, 1280, 900);
assert.strictEqual(below.placement, 'below');
assert.strictEqual(below.top, 164);
const shortsBtn = { left: 1100, top: 768, bottom: 804 }; // bottom:96px 的悬浮按钮
const above = api.computePanelPosition(shortsBtn, 1280, 900);
assert.strictEqual(above.placement, 'above');
assert.strictEqual(above.bottom, 900 - 768 + 8);
assert.ok(above.left + 360 <= 1280 - 8);
assert.ok(above.maxHeight <= shortsBtn.top - 16);

console.log('ALL TESTS PASSED (6 groups)');
