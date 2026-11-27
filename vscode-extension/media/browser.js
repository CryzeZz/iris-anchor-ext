(function () {
  const vscode = acquireVsCodeApi();

  const els = {
    up: document.getElementById('up'),
    filter: document.getElementById('filter'),
    count: document.getElementById('count'),
    crumb: document.getElementById('crumb'),
    tbody: document.getElementById('tbody'),
    empty: document.getElementById('empty'),
    table: document.getElementById('table'),
  };

  const state = {
    path: '',
    parent: '',
    entries: [],
    sortKey: 'name',
    sortAsc: true,
    filter: '',
  };

  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'list') {
      state.path = m.path || '';
      state.parent = m.parent || '';
      state.entries = m.entries || [];
      els.crumb.textContent = state.path;
      els.up.disabled = !state.parent || state.parent === state.path;
      render();
    }
  });

  function render() {
    let list = state.entries.slice();
    const kw = state.filter.trim().toLowerCase();
    if (kw) list = list.filter((x) => x.name.toLowerCase().includes(kw));

    list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // 目录始终在前
      let cmp = 0;
      if (state.sortKey === 'name') cmp = a.name.localeCompare(b.name);
      else if (state.sortKey === 'size') cmp = a.size - b.size;
      else cmp = a.mtime - b.mtime;
      return state.sortAsc ? cmp : -cmp;
    });

    els.count.textContent = list.length + ' 项';
    els.empty.style.display = list.length ? 'none' : 'block';
    els.tbody.innerHTML = list.map(rowHtml).join('');
  }

  function rowHtml(x) {
    const icon = x.isDir ? '<span class="icon">🗀</span>' : '<span class="icon">🗋</span>';
    return (
      '<tr data-path="' + esc(x.name) + '" data-dir="' + (x.isDir ? '1' : '0') + '">' +
      '<td>' + icon + esc(x.name) + '</td>' +
      '<td>' + fmtTime(x.mtime) + '</td>' +
      '<td class="size">' + (x.isDir ? '' : fmtSize(x.size)) + '</td>' +
      '</tr>'
    );
  }

  // 行点击：目录进入下层，文件打开
  els.tbody.addEventListener('click', (e) => {
    const tr = e.target.closest('tr');
    if (!tr) return;
    const name = tr.dataset.path;
    const isDir = tr.dataset.dir === '1';
    const full = joinPath(state.path, name);
    if (isDir) vscode.postMessage({ type: 'navigate', path: full });
    else vscode.postMessage({ type: 'open', path: full });
  });

  // 表头排序
  document.querySelectorAll('th.sortable').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      if (state.sortKey === key) state.sortAsc = !state.sortAsc;
      else {
        state.sortKey = key;
        state.sortAsc = true;
      }
      updateArrows();
      render();
    });
  });

  els.filter.addEventListener('input', () => {
    state.filter = els.filter.value;
    render();
  });

  els.up.addEventListener('click', () => {
    vscode.postMessage({ type: 'up' });
  });

  vscode.postMessage({ type: 'ready' });

  function updateArrows() {
    document.querySelectorAll('th.sortable').forEach((th) => {
      const arrow = th.querySelector('.arrow');
      if (th.dataset.key === state.sortKey) {
        arrow.textContent = state.sortAsc ? '▲' : '▼';
      } else {
        arrow.textContent = '';
      }
    });
  }

  function joinPath(base, name) {
    // 处理 Windows 盘符与分隔符
    return base + (base.endsWith('/') || base.endsWith('\\') ? '' : pathSep(base)) + name;
  }
  function pathSep(base) {
    return base.includes('\\') ? '\\' : '/';
  }

  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB';
  }

  function fmtTime(t) {
    if (!t) return '';
    const d = new Date(t);
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return (
      d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
    );
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
})();
