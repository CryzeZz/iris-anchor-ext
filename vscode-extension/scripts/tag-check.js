/**
 * 标签逻辑快速验证（不进 CI，手动跑一次）：
 * 直接复用 out/ 编译产物，模拟 AnchorStore 的标签合并 / 迁移 / 去重语义。
 */
'use strict';
// 用最小 stub 替代 vscode 模块（store.ts 只用到 workspaceState + Uri 的少许能力）
const path = require('path');
const Module = require('module');

const state = new Map();
const stub = {
  workspaceState: {
    get: (k, d) => (state.has(k) ? JSON.parse(state.get(k)) : d),
    update: (k, v) => {
      state.set(k, JSON.stringify(v));
      return Promise.resolve();
    },
  },
  Disposable: class {
    constructor() {}
  },
  Uri: {
    file: (p) => ({ scheme: 'file', fsPath: p, toString: () => 'file:///' + p }),
    parse: (s) => ({ scheme: s.split(':')[0], toString: () => s }),
  },
};
const orig = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'vscode') return 'vscode-stub';
  return orig.call(this, request, ...rest);
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode-stub' || request === 'vscode') return stub;
  return origLoad.call(this, request, parent, isMain);
};

const { AnchorStore } = require(path.join(__dirname, '..', 'out', 'store.js'));

// 最小 Context stub
const ctx = { workspaceState: stub.workspaceState };
const store = new AnchorStore(ctx);

const assert = (cond, msg) => {
  if (!cond) {
    console.error('FAIL', msg);
    process.exitCode = 1;
  } else {
    console.log('PASS', msg);
  }
};

// 1. 新建锚点带多标签
const loc = { folder: 'D:/ws', relPath: 'a/b.cls' };
store.add(loc, null, ['important', 'todo']);
assert(store.hasFile(loc), '多标签文件锚点已创建');
assert(store.get(store.list()[0].id).tags.join(',') === 'important,todo', '标签已保存且排序');

// 2. 已存在锚点 → 合并（而非覆盖）
store.add(loc, null, ['todo', 'archive']);
const merged = store.list()[0].tags;
assert(merged.join(',') === 'archive,important,todo', '重复添加时合并标签而非覆盖: ' + merged.join(','));

// 3. 空数组标签 → 视为无标签（不添加）
store.add({ folder: 'D:/ws', relPath: 'c/d.cls' }, null, []);
assert(store.list().find((a) => a.relPath === 'c/d.cls').tags === undefined, '空标签数组归一化为 undefined');

// 4. tags() 拍平去重排序
const all = store.tags();
assert(all.join(',') === 'archive,important,todo', 'tags() 拍平去重: ' + all.join(','));

// 5. 旧数据迁移：单值 tag → tags 数组
state.set('irisAnchor.anchors', JSON.stringify([
  { id: 'old1', folder: 'D:/ws', relPath: 'x/y.cls', kind: 'file', line: null, tag: 'legacy', createdAt: 1 },
]));
const store2 = new AnchorStore(ctx);
const a = store2.list()[0];
assert(a.tags && a.tags[0] === 'legacy' && a.tag === undefined, '旧单值 tag 迁移成 tags 数组');

// 6. 迁移：无 kind 字段
state.set('irisAnchor.anchors', JSON.stringify([
  { id: 'old2', folder: 'D:/ws', relPath: 'x/z.cls', line: 5, tag: 't', createdAt: 1 },
]));
const store3 = new AnchorStore(ctx);
const a2 = store3.list()[0];
assert(a2.kind === 'line' && a2.tags[0] === 't', '无 kind 的旧数据补 kind=line');

console.log(process.exitCode ? '\n存在失败' : '\n全部通过');
