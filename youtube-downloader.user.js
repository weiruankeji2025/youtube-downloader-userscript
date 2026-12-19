// ==UserScript==
// @name         YouTube 视频下载（自有/授权内容）
// @namespace    https://example.local/youtube-downloader
// @version      0.4.0
// @homepageURL  https://github.com/weiruankeji2025/youtube-downloader-userscript
// @updateURL    https://raw.githubusercontent.com/weiruankeji2025/youtube-downloader-userscript/main/youtube-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/weiruankeji2025/youtube-downloader-userscript/main/youtube-downloader.user.js
// @description  在 YouTube 播放页添加下载按钮，列出页面已提供的直链格式。仅用于你拥有或已获授权下载的内容。
// @author       小艺
// @match        https://www.youtube.com/watch*
// @match        https://www.youtube.com/shorts/*
// @match        https://m.youtube.com/watch*
// @match        https://m.youtube.com/shorts/*
// @grant        unsafeWindow
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @connect      *.googlevideo.com
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---------- 纯函数（可在 Node 里单测） ----------
  function sanitizeFilename(name) {
    return String(name || 'youtube-video')
      .replace(/[\\/:*?\"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'youtube-video';
  }

  function extFromMime(mimeType) {
    const mime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    const map = {
      'video/mp4': 'mp4',
      'video/webm': 'webm',
      'video/3gpp': '3gp',
      'audio/mp4': 'm4a',
      'audio/webm': 'webm',
      'audio/ogg': 'ogg',
    };
    return map[mime] || 'bin';
  }

  // 从页面 HTML 里抠出 ytInitialPlayerResponse 的 JSON（括号配平，处理字符串内括号）。
  // 页面里这个名字可能先出现在别处，逐个出现位置尝试，优先取带视频数据的那个。
  function parsePlayerResponseFromHtml(html) {
    const marker = 'ytInitialPlayerResponse';
    const text = String(html || '');
    let fallback = null;
    for (let at = text.indexOf(marker); at >= 0; at = text.indexOf(marker, at + marker.length)) {
      const start = text.indexOf('{', at);
      if (start < 0) break;
      let depth = 0, inStr = false, esc = false;
      for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
        } else if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) {
          try {
            const obj = JSON.parse(text.slice(start, i + 1));
            if (obj && (obj.streamingData || obj.videoDetails)) return obj;
            if (!fallback) fallback = obj;
          } catch { /* 继续找下一个出现位置 */ }
          break;
        }
      }
    }
    return fallback;
  }

  // 只收页面直接给出 url 的格式；signatureCipher 加密的跳过（不做解密/绕过）
  function collectFormats(playerResponse) {
    const sd = (playerResponse && playerResponse.streamingData) || {};
    const out = [];
    const push = (f, kind) => {
      if (!f || !f.url) return;
      out.push({
        itag: f.itag,
        kind, // progressive | video | audio
        qualityLabel: f.qualityLabel || (f.height ? f.height + 'p' : ''),
        height: f.height || 0,
        bitrate: f.bitrate || f.averageBitrate || 0,
        mimeType: f.mimeType || '',
        ext: extFromMime(f.mimeType),
        contentLength: Number(f.contentLength || 0),
        url: f.url,
      });
    };
    (sd.formats || []).forEach((f) => push(f, 'progressive'));
    (sd.adaptiveFormats || []).forEach((f) => {
      const mime = String(f.mimeType || '');
      push(f, mime.startsWith('audio/') ? 'audio' : 'video');
    });
    const rank = { progressive: 0, video: 1, audio: 2 };
    return out.sort((a, b) =>
      rank[a.kind] - rank[b.kind] || b.height - a.height || b.bitrate - a.bitrate);
  }

  function formatLabel(f) {
    const kindText = { progressive: '视频+音频', video: '仅视频', audio: '仅音频' }[f.kind];
    const size = f.contentLength ? ' · ' + (f.contentLength / 1048576).toFixed(1) + ' MB' : '';
    const q = f.qualityLabel || (f.bitrate ? Math.round(f.bitrate / 1000) + ' kbps' : '');
    return [kindText, q, f.ext.toUpperCase()].filter(Boolean).join(' · ') + size;
  }

  // 诊断计数：让一次实测就能分清「没读到数据」还是「格式全被加密」
  function summarizeFormats(playerResponse) {
    const sd = (playerResponse && playerResponse.streamingData) || {};
    const all = [...(sd.formats || []), ...(sd.adaptiveFormats || [])];
    return {
      total: all.length,
      direct: all.filter((f) => f && f.url).length,
      ciphered: all.filter((f) => f && !f.url && f.signatureCipher).length,
      playability: (playerResponse && playerResponse.playabilityStatus &&
        playerResponse.playabilityStatus.status) || '',
    };
  }

  // 面板定位：按钮下方放不下时改到上方（Shorts 悬浮按钮在右下角，
  // 若仍向下展开，格式列表会超出屏幕够不着）。maxHeight 保证面板不越界。
  function computePanelPosition(rect, viewportWidth, viewportHeight) {
    const panelWidth = Math.min(360, Math.max(240, viewportWidth - 16));
    const left = Math.max(8, Math.min(rect.left, viewportWidth - panelWidth - 8));
    const spaceBelow = viewportHeight - rect.bottom - 16;
    const spaceAbove = rect.top - 16;
    const cap = Math.floor(viewportHeight * 0.6);
    if (spaceBelow >= 240 || spaceBelow >= spaceAbove) {
      return { left, top: rect.bottom + 8, maxHeight: Math.max(120, Math.min(cap, spaceBelow)), placement: 'below' };
    }
    const maxHeight = Math.max(120, Math.min(cap, spaceAbove));
    // 用 bottom 定位，面板内容少时也贴着按钮上方，不会悬空一大截
    return { left, bottom: viewportHeight - rect.top + 8, maxHeight, placement: 'above' };
  }

  const api = { sanitizeFilename, extFromMime, parsePlayerResponseFromHtml, collectFormats, formatLabel, summarizeFormats, computePanelPosition };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  if (typeof document === 'undefined') return;

  // ---------- 浏览器部分 ----------
  const BTN_ID = 'yt-dl-btn';
  const PANEL_ID = 'yt-dl-panel';

  function currentVideoId() {
    const u = new URL(location.href);
    if (u.pathname.startsWith('/shorts/')) return u.pathname.split('/')[2] || '';
    return u.searchParams.get('v') || '';
  }

  // 网页版给出的直链现在会被 googlevideo 拒（403，PO token 校验）。
  // 改向 YouTube 播放接口以 VR 客户端身份请求格式，该客户端的直链可直接拉取；
  // 失败时回退到页面数据。
  async function innertubePlayerResponse(vid) {
    if (!vid) return null;
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-YouTube-Client-Name': '28',
          'X-YouTube-Client-Version': '1.60.19',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'ANDROID_VR',
              clientVersion: '1.60.19',
              deviceMake: 'Oculus',
              deviceModel: 'Quest 3',
              androidSdkVersion: 32,
              osName: 'Android',
              osVersion: '12L',
              hl: 'zh-CN',
              gl: 'US',
              utcOffsetMinutes: 480,
            },
          },
          videoId: vid,
          playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS' } },
          racyCheckOk: true,
          contentCheckOk: true,
        }),
      });
      if (!res.ok) return null;
      const pr = await res.json();
      return pr && pr.streamingData ? pr : null;
    } catch { return null; }
  }

  async function getPlayerResponse() {
    const vid = currentVideoId();
    const match = (pr) => pr && pr.videoDetails && pr.videoDetails.videoId === vid && pr.streamingData;
    // SPA 跳转后播放器数据可能稍晚才更新，先等一等
    for (let i = 0; i < 15; i++) {
      const fromWindow = (typeof unsafeWindow !== 'undefined' && unsafeWindow.ytInitialPlayerResponse) || null;
      if (match(fromWindow)) return fromWindow;
      if (i === 0 && fromWindow && !vid) return fromWindow;
      await new Promise((r) => setTimeout(r, 200));
    }
    // 再拉页面 HTML 解析：当前地址和电脑版地址都试
    const urls = [location.href];
    if (vid) urls.push('https://www.youtube.com/watch?v=' + encodeURIComponent(vid));
    for (const u of urls) {
      try {
        const html = await fetch(u, { credentials: 'include', cache: 'no-store' }).then((r) => r.text());
        const pr = parsePlayerResponseFromHtml(html);
        if (match(pr) || (pr && pr.streamingData)) return pr;
      } catch { /* 试下一个地址 */ }
    }
    const fromWindow = (typeof unsafeWindow !== 'undefined' && unsafeWindow.ytInitialPlayerResponse) || null;
    return fromWindow && fromWindow.videoDetails && fromWindow.videoDetails.videoId === vid ? fromWindow : null;
  }

  const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function download(format, title, statusEl) {
    const name = sanitizeFilename(title) +
      (format.qualityLabel ? ' [' + format.qualityLabel + ']' : '') + '.' + format.ext;
    const say = (t) => { if (statusEl) statusEl.textContent = t; };

    // 电脑端：GM_download 直接下载
    if (!IS_IOS && typeof GM_download === 'function') {
      say('正在下载 ' + name + ' …');
      GM_download({
        url: format.url, name, saveAs: true,
        onload: () => say('下载完成：' + name),
        onerror: () => say('下载失败，换个格式或刷新页面再试。'),
      });
      return;
    }

    // 手机端：Stay 没有可用的 GM_download，直链在 Safari 打开是白屏；
    // 整文件经扩展消息传递又会丢数据，Range 请求头会被 googlevideo 拒（403）。
    // 策略：先用页面 fetch 流式拉取（分片读、拼装），失败再用扩展请求
    // 带 range 查询参数分片拉取，最后用系统分享面板保存到相册/文件。
    const showSave = (blob) => {
      const file = new File([blob], name, { type: blob.type || format.mimeType || 'video/mp4' });
      const blobUrl = URL.createObjectURL(blob);
      if (!statusEl) return;
      statusEl.replaceChildren();
      const done = document.createElement('div');
      done.textContent = '下载完成（' + (blob.size / 1048576).toFixed(1) + ' MB），点下面保存：';
      statusEl.appendChild(done);
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        const b = document.createElement('button');
        b.textContent = '保存视频（分享面板里选「存储视频」）';
        b.style.cssText = 'display:block;width:100%;padding:10px;margin-top:8px;border:0;' +
          'border-radius:10px;background:#f00;color:#fff;font-size:15px;font-weight:600;cursor:pointer';
        b.onclick = async () => {
          try { await navigator.share({ files: [file], title: name }); }
          catch (e) { if (!e || e.name !== 'AbortError') say('保存失败：' + (e && e.message ? e.message : e)); }
        };
        statusEl.appendChild(b);
      }
      const a = document.createElement('a');
      a.href = blobUrl; a.download = name;
      a.textContent = '下载到「文件」App';
      a.style.cssText = 'display:block;text-align:center;padding:10px;margin-top:8px;' +
        'border:1px solid #ddd;border-radius:10px;color:#06c;text-decoration:none;font-size:15px';
      statusEl.appendChild(a);
    };
    const progress = (received) => say('正在下载 ' + name + ' … ' +
      (format.contentLength ? Math.min(100, Math.round(received / format.contentLength * 100)) + '%'
                            : (received / 1048576).toFixed(1) + ' MB'));

    const pageFetch = async () => {
      const res = await fetch(format.url, { credentials: 'include' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (!res.body || !res.body.getReader) {
        const blob = await res.blob();
        if (!blob.size) throw new Error('空文件');
        return blob;
      }
      const reader = res.body.getReader();
      const parts = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        received += value.length;
        progress(received);
      }
      if (!received) throw new Error('空文件');
      return new Blob(parts, { type: format.mimeType || 'video/mp4' });
    };

    const gmChunked = () => new Promise((resolve, reject) => {
      const xhr = typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
      if (!xhr) return reject(new Error('管理器不支持'));
      const total = format.contentLength || 0;
      const CHUNK = 4 * 1048576;
      const parts = [];
      let received = 0;
      const fetchChunk = (start, attempt) => {
        const end = total ? Math.min(start + CHUNK, total) - 1 : start + CHUNK - 1;
        const url = format.url + (format.url.includes('?') ? '&' : '?') +
          'range=' + start + '-' + end;
        xhr({
          method: 'GET', url, responseType: 'arraybuffer',
          onload: (res) => {
            const buf = res && res.response;
            const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf)
              : (ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : null);
            const status = res && res.status;
            if (!bytes || !bytes.length || (status && status >= 400)) {
              if (attempt < 2) return fetchChunk(start, attempt + 1);
              return reject(new Error('HTTP ' + (status || '未知')));
            }
            if (status === 200 && start === 0 && total && bytes.length >= total) {
              return resolve(new Blob([bytes], { type: format.mimeType || 'video/mp4' }));
            }
            parts.push(bytes);
            received += bytes.length;
            progress(received);
            if (total && received < total) return fetchChunk(received, 0);
            if (!total && bytes.length === CHUNK) return fetchChunk(received, 0);
            resolve(new Blob(parts, { type: format.mimeType || 'video/mp4' }));
          },
          onerror: () => (attempt < 2 ? fetchChunk(start, attempt + 1) : reject(new Error('网络错误'))),
          ontimeout: () => (attempt < 2 ? fetchChunk(start, attempt + 1) : reject(new Error('超时'))),
        });
      };
      fetchChunk(0, 0);
    });

    say('正在下载 ' + name + ' … 0%');
    pageFetch()
      .catch((e1) => gmChunked().catch((e2) => {
        throw new Error('页面拉取 ' + e1.message + '；扩展拉取 ' + e2.message);
      }))
      .then(showSave)
      .catch((e) => say('下载失败（' + e.message + '）。刷新页面重新点下载，或换个视频试试。'));
  }
  function closePanel() { document.getElementById(PANEL_ID)?.remove(); }

  async function showPanel(btn) {
    closePanel();
    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.style.cssText = 'position:fixed;z-index:99999;background:#fff;color:#111;' +
      'border:1px solid #ddd;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.25);' +
      'padding:10px;min-width:260px;max-height:60vh;overflow:auto;font-size:14px';
    const pos = computePanelPosition(btn.getBoundingClientRect(), window.innerWidth, window.innerHeight);
    panel.style.left = pos.left + 'px';
    if (pos.placement === 'above') panel.style.bottom = pos.bottom + 'px';
    else panel.style.top = pos.top + 'px';
    panel.style.maxHeight = pos.maxHeight + 'px';
    panel.textContent = '正在读取格式…';
    document.body.appendChild(panel);
    setTimeout(() => document.addEventListener('click', function h(e) {
      if (!panel.contains(e.target) && e.target !== btn) { closePanel(); document.removeEventListener('click', h); }
    }), 0);

    try {
      const pr = (await innertubePlayerResponse(currentVideoId())) || (await getPlayerResponse());
      const title = pr?.videoDetails?.title || document.title.replace(/ - YouTube$/, '');
      const formats = collectFormats(pr);
      panel.replaceChildren();
      const head = document.createElement('div');
      head.textContent = title;
      head.style.cssText = 'font-weight:600;margin-bottom:8px;max-width:340px';
      panel.appendChild(head);
      if (!formats.length) {
        const s = summarizeFormats(pr);
        const tip = document.createElement('div');
        tip.textContent = s.total
          ? `这个视频没有可直接下载的直链：页面共给出 ${s.total} 个格式，其中 ${s.ciphered} 个被加密、0 个直链。换个视频再试，或把这行字截图发我。`
          : `没读到这个视频的格式数据${s.playability ? '（播放状态：' + s.playability + '）' : ''}，可能是直播、需要登录/年龄验证，或页面还没加载完。刷新后再试，仍不行把这行字截图发我。`;
        tip.style.maxWidth = '320px';
        panel.appendChild(tip);
        return;
      }
      formats.forEach((f) => {
        const item = document.createElement('button');
        item.textContent = '⬇ ' + formatLabel(f);
        item.style.cssText = 'display:block;width:100%;text-align:left;padding:8px;' +
          'border:0;background:transparent;cursor:pointer;border-radius:8px';
        item.onmouseenter = () => (item.style.background = '#f0f0f0');
        item.onmouseleave = () => (item.style.background = 'transparent');
        item.onclick = () => download(f, title, status);
        panel.appendChild(item);
      });
      const status = document.createElement('div');
      status.style.cssText = 'color:#333;font-size:13px;margin-top:8px;max-width:320px';
      panel.appendChild(status);
      const note = document.createElement('div');
      note.textContent = '提示：“仅视频/仅音频”为分离轨道，需要自行合并。';
      note.style.cssText = 'color:#666;font-size:12px;margin-top:8px';
      panel.appendChild(note);
    } catch (e) {
      panel.textContent = '读取失败：' + (e && e.message ? e.message : e);
    }
  }

  function injectButton() {
    if (!currentVideoId() || document.getElementById(BTN_ID)) return;
    const host =
      document.querySelector('#actions #menu') ||
      document.querySelector('ytd-watch-metadata #actions') ||
      document.querySelector('#top-level-buttons-computed') ||
      document.querySelector('h1.ytd-watch-metadata')?.parentElement;
    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.textContent = '⬇ 下载';
    btn.style.cssText = 'margin-left:8px;padding:8px 14px;border:0;border-radius:18px;' +
      'background:#f00;color:#fff;cursor:pointer;font-size:14px;font-weight:600';
    btn.onclick = () => showPanel(btn);
    if (host) { host.appendChild(btn); return; }
    // Shorts / 手机版 m.youtube.com 没有常规标题区时，用右下角悬浮按钮兜底
    btn.style.cssText += ';position:fixed;right:16px;bottom:96px;z-index:99999;margin:0;box-shadow:0 4px 16px rgba(0,0,0,.3)';
    document.body.appendChild(btn);
  }

  injectButton();
  new MutationObserver(() => injectButton()).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('yt-navigate-finish', () => { closePanel(); injectButton(); });
})();
