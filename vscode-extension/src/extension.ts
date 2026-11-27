import * as vscode from 'vscode';
import * as fs from 'fs';
import {
  AnchorStore,
  AnchorLocation,
  describePath,
  anchorToUri,
  locationToUri,
} from './store';
import { DecorationManager } from './decorations';
import { AnchorTreeProvider, AnchorNode, DirNode, FileNode } from './tree';
import { DirBrowser } from './browser';

/** 可打锚点的资源 scheme：本地文件 + InterSystems 的 isfs 虚拟文件系统。 */
const ANCHORABLE = new Set(['file', 'isfs', 'isfs-readonly']);

export function activate(context: vscode.ExtensionContext): void {
  const store = new AnchorStore(context);
  const decorations = new DecorationManager(store, context.extensionUri);
  const treeProvider = new AnchorTreeProvider(store);

  const tree = vscode.window.createTreeView('irisAnchor.anchors', {
    treeDataProvider: treeProvider,
    showCollapseAll: true,
  });

  // 上下文键：驱动标题栏星标 / 右键菜单在「添加」与「移除」之间切换
  const updateContext = (): void => {
    const ed = vscode.window.activeTextEditor;
    if (ed && ANCHORABLE.has(ed.document.uri.scheme)) {
      const loc = describePath(ed.document.uri);
      void vscode.commands.executeCommand('setContext', 'irisAnchor.fileAnchored', store.hasFile(loc));
      void vscode.commands.executeCommand(
        'setContext',
        'irisAnchor.lineAnchored',
        store.hasLine(loc, ed.selection.active.line)
      );
    } else {
      void vscode.commands.executeCommand('setContext', 'irisAnchor.fileAnchored', false);
      void vscode.commands.executeCommand('setContext', 'irisAnchor.lineAnchored', false);
    }
  };

  context.subscriptions.push(
    tree,

    vscode.commands.registerCommand('irisAnchor.addFile', () => addFileAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.removeFile', () => removeFileAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.addLine', () => addLineAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.removeLine', () => removeLineAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.toggleLine', () => toggleLineAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.clearAll', () => clearAll(store)),

    // 资源管理器右键添加锚点（本地文件/目录、isfs 远程类/目录都支持）
    vscode.commands.registerCommand('irisAnchor.addFromExplorer', (arg: unknown) => {
      const uris: vscode.Uri[] = (Array.isArray(arg) ? arg : [arg]).filter(
        (u): u is vscode.Uri => u instanceof vscode.Uri
      );
      void Promise.all(uris.map((u) => addAnchorFromUri(store, u)));
    }),

    // 树节点跳转、删除与目录浏览
    // 注意：view/item/context 菜单命令收到的参数是「树元素」本身，不是命令 arguments。
    vscode.commands.registerCommand('irisAnchor.gotoAnchor', (id: string) => gotoAnchor(store, id)),
    vscode.commands.registerCommand('irisAnchor.gotoFile', (args: AnchorLocation) => gotoFile(store, args)),
    vscode.commands.registerCommand('irisAnchor.removeAnchor', (el: AnchorNode) => {
      if (el && el.anchor) store.remove(el.anchor.id);
    }),
    vscode.commands.registerCommand('irisAnchor.removeFileAll', (el: FileNode) => {
      if (el) store.removeByFile({ folder: el.folder, relPath: el.relPath, uri: el.uri });
    }),
    vscode.commands.registerCommand('irisAnchor.removeDirAll', (el: DirNode) => {
      if (el) store.removeByDir({ folder: el.folder, relPath: el.dirPath, uri: el.uri });
    }),
    vscode.commands.registerCommand('irisAnchor.browseDir', (el: DirNode) => {
      if (el && !el.uri) {
        DirBrowser.createOrShow(
          context,
          locationToUri({ folder: el.folder, relPath: el.dirPath }).fsPath
        );
      }
    }),

    // 编辑器 / 文档事件：刷新上下文键与 gutter 图标
    vscode.window.onDidChangeActiveTextEditor(() => {
      updateContext();
      decorations.refresh();
    }),
    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor === vscode.window.activeTextEditor) updateContext();
    }),
    vscode.window.onDidChangeVisibleTextEditors(() => decorations.refresh()),
    vscode.workspace.onDidOpenTextDocument(() => decorations.refresh()),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!ANCHORABLE.has(e.document.uri.scheme)) return;
      const loc = describePath(e.document.uri);
      store.shiftLines(loc, e.contentChanges);
      decorations.refresh();
      updateContext();
    }),

    store.onChange(() => {
      decorations.refresh();
      updateContext();
    }),

    decorations
  );

  updateContext();
  decorations.refresh();
}

// ---------------------------------------------------------------- 命令实现

function activeFileEditor(): vscode.TextEditor | undefined {
  const ed = vscode.window.activeTextEditor;
  if (!ed || !ANCHORABLE.has(ed.document.uri.scheme)) {
    void vscode.window.showWarningMessage('请先打开一个可锚定的文件再添加锚点');
    return undefined;
  }
  return ed;
}

function addFileAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  if (store.hasFile(loc)) {
    void vscode.window.showInformationMessage('该文件已有锚点');
    return;
  }
  store.add(loc, null);
  void vscode.window.setStatusBarMessage(`已添加文件锚点：${loc.relPath.split('/').pop()}`, 2000);
}

function removeFileAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  store.removeByLocation(loc, null);
  void vscode.window.setStatusBarMessage(`已移除文件锚点：${loc.relPath.split('/').pop()}`, 2000);
}

function addLineAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  if (store.hasLine(loc, line)) {
    void vscode.window.showInformationMessage('该行已有锚点');
    return;
  }
  store.add(loc, line);
  void vscode.window.setStatusBarMessage(`已在第 ${line + 1} 行添加锚点`, 2000);
}

function removeLineAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  store.removeByLocation(loc, line);
  void vscode.window.setStatusBarMessage(`已移除第 ${line + 1} 行锚点`, 2000);
}

function toggleLineAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  if (store.hasLine(loc, line)) {
    store.removeByLocation(loc, line);
  } else {
    store.add(loc, line);
  }
}

/** 资源管理器右键：按文件 / 目录分别添加文件锚点或目录锚点（本地与 isfs 通用）。 */
async function addAnchorFromUri(store: AnchorStore, uri: vscode.Uri): Promise<void> {
  if (!ANCHORABLE.has(uri.scheme)) {
    void vscode.window.showWarningMessage('仅支持给本地文件/目录或 isfs 资源添加锚点');
    return;
  }
  let isDir = false;
  if (uri.scheme === 'file') {
    try {
      isDir = fs.statSync(uri.fsPath).isDirectory();
    } catch {
      void vscode.window.showWarningMessage(`路径不存在：${uri.fsPath}`);
      return;
    }
  } else {
    try {
      const st = await vscode.workspace.fs.stat(uri);
      isDir = (st.type & vscode.FileType.Directory) !== 0;
    } catch {
      void vscode.window.showWarningMessage(`无法访问资源：${uri.toString()}`);
      return;
    }
  }

  const loc = describePath(uri);
  const name = loc.relPath.split('/').pop() || loc.relPath;
  if (isDir) {
    if (store.hasDir(loc)) {
      void vscode.window.showInformationMessage('该目录已有锚点');
      return;
    }
    store.addDir(loc);
    void vscode.window.setStatusBarMessage(`已添加目录锚点：${name}`, 2000);
  } else {
    if (store.hasFile(loc)) {
      void vscode.window.showInformationMessage('该文件已有锚点');
      return;
    }
    store.add(loc, null);
    void vscode.window.setStatusBarMessage(`已添加文件锚点：${name}`, 2000);
  }
}

function clearAll(store: AnchorStore): void {
  const n = store.list().length;
  if (!n) {
    void vscode.window.showInformationMessage('当前没有锚点');
    return;
  }
  store.clear();
  void vscode.window.showInformationMessage(`已清空 ${n} 个锚点`);
}

async function uriExists(uri: vscode.Uri): Promise<boolean> {
  if (uri.scheme === 'file') return fs.existsSync(uri.fsPath);
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

async function gotoAnchor(store: AnchorStore, id: string): Promise<void> {
  const a = store.get(id);
  if (!a) return;
  const uri = anchorToUri(a);
  if (!(await uriExists(uri))) {
    const choice = await vscode.window.showWarningMessage(
      `锚点指向的资源已不存在：${a.relPath}`,
      '移除该锚点'
    );
    if (choice === '移除该锚点') store.remove(id);
    return;
  }
  const doc = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc, { preview: false });
  if (a.line !== null) {
    const line = Math.min(a.line, Math.max(0, doc.lineCount - 1));
    editor.selection = new vscode.Selection(line, 0, line, 0);
    editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenter);
  }
}

async function gotoFile(store: AnchorStore, args: AnchorLocation): Promise<void> {
  const uri = locationToUri(args);
  if (!(await uriExists(uri))) {
    void vscode.window.showWarningMessage(`资源已不存在：${args.relPath}`);
    return;
  }
  // 有锚点则跳到第一个（文件锚点优先，其次最小行号），否则只打开文件
  const anchors = store
    .forUri(uri)
    .sort((a, b) => (a.line ?? -1) - (b.line ?? -1));
  if (anchors.length) {
    await gotoAnchor(store, anchors[0].id);
    return;
  }
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc, { preview: false });
}

export function deactivate(): void {
  /* 无需要清理的全局状态 */
}
