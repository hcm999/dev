/* 通用工具：格式化 / DOM / 异步控制 */
(function (global) {
  'use strict';

  var FT = global.FT = global.FT || {};

  /* ---------- DOM ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function show(node, visible) {
    if (!node) return;
    if (visible === undefined) visible = true;
    node.hidden = !visible;
  }

  /* ---------- 地址 ---------- */
  function isAddress(s) { return /^0x[0-9a-fA-F]{40}$/.test(String(s || '').trim()); }
  function shortAddr(a, head, tail) {
    if (!a) return '—';
    head = head || 6; tail = tail || 4;
    if (a.length <= head + tail + 2) return a;
    return a.slice(0, head) + '…' + a.slice(-tail);
  }
  function sameAddr(a, b) { return String(a || '').toLowerCase() === String(b || '').toLowerCase(); }

  /* ---------- 数值 ---------- */
  var SYMBOLS = ['', 'K', 'M', 'B', 'T', 'P'];
  function compact(n) {
    if (n == null || isNaN(n)) return '—';
    var v = Math.abs(n);
    if (v < 1000) {
      if (v === 0) return '0';
      if (v < 0.0001) return v.toPrecision(2);
      return trimNum(v, v < 1 ? 4 : 2);
    }
    var i = Math.floor(Math.log10(v) / 3);
    i = Math.min(i, SYMBOLS.length - 1);
    return trimNum(n / Math.pow(1000, i), 2) + SYMBOLS[i];
  }
  function trimNum(n, digits) {
    var s = Number(n).toFixed(digits);
    if (s.indexOf('.') > -1) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }
  function usd(n, price) {
    if (!price || !n) return '';
    var v = n * price;
    if (v < 0.01) return '<$0.01';
    return '$' + compact(v);
  }
  function pct(n) {
    if (!isFinite(n)) return '0%';
    return (n * 100).toFixed(n < 0.1 ? 1 : 0) + '%';
  }
  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    var p = function (x) { return x < 10 ? '0' + x : '' + x; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function timeAgo(ts) {
    if (!ts) return '';
    var diff = Date.now() - ts;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    return Math.floor(diff / 86400000) + ' 天前';
  }

  /* ---------- 异步 ---------- */
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // 带并发上限的任务执行器，支持取消
  function createPool(concurrency, signal) {
    var active = 0, queue = [];
    function next() {
      if (signal && signal.cancelled) { queue.length = 0; return; }
      while (active < concurrency && queue.length) {
        var job = queue.shift();
        active++;
        Promise.resolve()
          .then(job.fn)
          .then(function (v) { job.resolve(v); }, function (e) { job.reject(e); })
          .then(function () { active--; next(); });
      }
    }
    return function run(fn) {
      return new Promise(function (resolve, reject) {
        if (signal && signal.cancelled) return reject(new Error('cancelled'));
        queue.push({ fn: fn, resolve: resolve, reject: reject });
        next();
      });
    };
  }

  function debounce(fn, wait) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, wait);
    };
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { legacyCopy(text); });
    }
    legacyCopy(text);
    return Promise.resolve();
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }

  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
  }

  FT.util = {
    $: $, $$: $$, el: el, show: show,
    isAddress: isAddress, shortAddr: shortAddr, sameAddr: sameAddr,
    compact: compact, trimNum: trimNum, usd: usd, pct: pct,
    fmtTime: fmtTime, timeAgo: timeAgo,
    sleep: sleep, createPool: createPool, debounce: debounce,
    copyText: copyText, download: download
  };
})(window);
