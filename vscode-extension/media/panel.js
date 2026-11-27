(function () {
  const vscode = acquireVsCodeApi();

  const els = {
    count: document.getElementById('count'),
    folder: document.getElementById('folder'),
    clear: document.getElementById('clear'),
    list: document.getElementById('list'),
    empty: document.getElementById('empty'),
  };

  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'list') render(m);
  });

  function render(m) {
    const anchors = m.anchors || [];
    els.count.textContent = anchors.length + ' 个锚点';
    els.folder.textContent = m.folder ? '工作区：' + m.folder : '未打开工作区';
    els.empty.style.display = anchors.length ? 'none' : '';
    els.list.innerHTML = anchors.map(itemHtml).join('');
  }

  function itemHtml(a) {
    const isLine = a.line !== null && a.line !== undefined;
    const tag = isLine
      ? '<span class="badge">第 ' + (a.line + 1) + ' 行</span>'
      : '<span class="badge file">文件</span>';
    const note = a.note ? '<span class="note">' + esc(a.note) + '</span>' : '';
    const dir = a.dir ? '<div class="dir">' + esc(a.dir) + '</div>' : '';
    return (
      '<div class="item" data-id="' + esc(a.id) + '">' +
      '<span class="type">' + (isLine ? '◎' : '★') + '</span>' +
      '<div class="main">' +
      '<div class="title"><span class="name">' + esc(a.name) + '</span>' + tag + note + '</div>' +
      dir +
      '<div class="meta">' + relativeTime(a.createdAt) + '</div>' +
      '</div>' +
      '<button class="del" data-act="del" title="删除锚点">×</button>' +
      '</div>'
    );
  }

  document.body.addEventListener('click', (e) => {
    const del = e.target.closest('[data-act="del"]');
    if (del) {
      const item = del.closest('.item');
      if (item) vscode.postMessage({ type: 'remove', id: item.dataset.id });
      return;
    }
    const item = e.target.closest('.item');
    if (item) vscode.postMessage({ type: 'open', id: item.dataset.id });
  });

  els.clear.addEventListener('click', () => vscode.postMessage({ type: 'clear' }));

  vscode.postMessage({ type: 'ready' });

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function relativeTime(t) {
    if (!t) return '';
    const d = Date.now() - t;
    const min = Math.floor(d / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return min + ' 分钟前';
    const h = Math.floor(min / 60);
    if (h < 24) return h + ' 小时前';
    const day = Math.floor(h / 24);
    if (day < 30) return day + ' 天前';
    return new Date(t).toLocaleDateString();
  }
})();
