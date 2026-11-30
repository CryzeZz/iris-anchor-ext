import * as vscode from 'vscode';
import * as fs from 'fs';
import {
  Anchor,
  AnchorStore,
  AnchorLocation,
  describePath,
  anchorToUri,
  locationToUri,
  formatTags,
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
    vscode.commands.registerCommand('irisAnchor.filterByTag', () => void filterByTag(store, treeProvider)),
    vscode.commands.registerCommand('irisAnchor.clearFilter', () => {
      treeProvider.setFilter(undefined);
      void vscode.commands.executeCommand('setContext', 'irisAnchor.tagFilterActive', false);
      void vscode.window.setStatusBarMessage(vscode.l10n.t('Anchors view: showing all'), 3000);
    }),

    // 资源管理器右键添加锚点（本地文件/目录、isfs 远程类/目录都支持）。
    // explorer/context 菜单多选时，命令收到 (contextSelection: Uri, allSelections: Uri[]) 两个参数：
    // 第一个是右键命中的项，第二个是当前所有选中项。据此一次添加多个。
    vscode.commands.registerCommand('irisAnchor.addFromExplorer', (contextSelection: unknown, allSelections?: unknown) => {
      void addAnchorsFromExplorer(store, contextSelection, allSelections);
    }),

    // 带标签添加锚点（资源管理器右键、编辑器标题栏、编辑器右键行）
    vscode.commands.registerCommand('irisAnchor.addTaggedFromExplorer', async (contextSelection: unknown, allSelections?: unknown) => {
      const tags = await pickTags(store);
      if (tags === undefined) return;
      await addAnchorsFromExplorer(store, contextSelection, allSelections, tags.length ? tags : undefined);
    }),
    vscode.commands.registerCommand('irisAnchor.addFileTagged', () => void addTaggedFileAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.addLineTagged', () => void addTaggedLineAnchor(store)),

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
    vscode.commands.registerCommand('irisAnchor.editTags', (el: AnchorNode | FileNode | DirNode) => {
      if (el) void editTags(store, el);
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
    void vscode.window.showWarningMessage(
      vscode.l10n.t('Open an anchorable file first, then add an anchor.')
    );
    return undefined;
  }
  return ed;
}

function addFileAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  if (store.hasFile(loc)) {
    void vscode.window.showInformationMessage(vscode.l10n.t('This file is already anchored.'));
    return;
  }
  store.add(loc, null);
  const name = loc.relPath.split('/').pop() || loc.relPath;
  void vscode.window.setStatusBarMessage(
    vscode.l10n.t('Added file anchor: {0}', name),
    2000
  );
}

function removeFileAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  store.removeByLocation(loc, null);
  const name = loc.relPath.split('/').pop() || loc.relPath;
  void vscode.window.setStatusBarMessage(
    vscode.l10n.t('Removed file anchor: {0}', name),
    2000
  );
}

function addLineAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  if (store.hasLine(loc, line)) {
    void vscode.window.showInformationMessage(vscode.l10n.t('This line is already anchored.'));
    return;
  }
  store.add(loc, line);
  void vscode.window.setStatusBarMessage(vscode.l10n.t('Added anchor at line {0}', line + 1), 2000);
}

function removeLineAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const loc = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  store.removeByLocation(loc, line);
  void vscode.window.setStatusBarMessage(vscode.l10n.t('Removed anchor at line {0}', line + 1), 2000);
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

/** 单项添加的结果，供批量汇总使用。 */
type AddOutcome = 'added' | 'exists' | 'invalid' | 'error';

/**
 * 资源管理器右键：按文件 / 目录分别添加文件锚点或目录锚点（本地与 isfs 通用）。
 * `silent` 为 true 时不弹逐项提示，只返回结果，供批量添加汇总。
 */
async function addAnchorFromUri(
  store: AnchorStore,
  uri: vscode.Uri,
  tags?: string[],
  silent = false
): Promise<AddOutcome> {
  if (!ANCHORABLE.has(uri.scheme)) {
    if (!silent) {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('Anchors can only be added to local files/folders or isfs resources.')
      );
    }
    return 'invalid';
  }
  let isDir = false;
  if (uri.scheme === 'file') {
    try {
      isDir = fs.statSync(uri.fsPath).isDirectory();
    } catch {
      if (!silent) {
        void vscode.window.showWarningMessage(vscode.l10n.t('Path does not exist: {0}', uri.fsPath));
      }
      return 'error';
    }
  } else {
    try {
      const st = await vscode.workspace.fs.stat(uri);
      isDir = (st.type & vscode.FileType.Directory) !== 0;
    } catch {
      if (!silent) {
        void vscode.window.showWarningMessage(vscode.l10n.t('Cannot access resource: {0}', uri.toString()));
      }
      return 'error';
    }
  }

  const loc = describePath(uri);
  const name = loc.relPath.split('/').pop() || loc.relPath;
  if (isDir) {
    if (!tags && store.hasDir(loc)) {
      if (!silent) {
        void vscode.window.showInformationMessage(vscode.l10n.t('This folder is already anchored.'));
      }
      return 'exists';
    }
    store.addDir(loc, tags);
    if (!silent) {
      void vscode.window.setStatusBarMessage(
        tags
          ? vscode.l10n.t('Added folder anchor ({0}): {1}', formatTags(tags)!, name)
          : vscode.l10n.t('Added folder anchor: {0}', name),
        2000
      );
    }
  } else {
    if (!tags && store.hasFile(loc)) {
      if (!silent) {
        void vscode.window.showInformationMessage(vscode.l10n.t('This file is already anchored.'));
      }
      return 'exists';
    }
    store.add(loc, null, tags);
    if (!silent) {
      void vscode.window.setStatusBarMessage(
        tags
          ? vscode.l10n.t('Added file anchor ({0}): {1}', formatTags(tags)!, name)
          : vscode.l10n.t('Added file anchor: {0}', name),
        2000
      );
    }
  }
  return 'added';
}

/**
 * 汇总 explorer/context 传入的参数：优先取 allSelections（多选时是所有选中项数组），
 * 否则回退到 contextSelection（右键命中的单个项），并去重。
 */
function collectExplorerUris(contextSelection: unknown, allSelections?: unknown): vscode.Uri[] {
  const raw = Array.isArray(allSelections) && allSelections.length > 0 ? allSelections : [contextSelection];
  const seen = new Set<string>();
  return raw.filter((u): u is vscode.Uri => {
    if (!(u instanceof vscode.Uri)) return false;
    const key = u.toString();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 资源管理器右键批量添加锚点：单项保持原有提示，多项静默逐项添加后统一汇总。 */
async function addAnchorsFromExplorer(
  store: AnchorStore,
  contextSelection: unknown,
  allSelections?: unknown,
  tags?: string[]
): Promise<void> {
  const uris = collectExplorerUris(contextSelection, allSelections);
  if (!uris.length) return;

  if (uris.length === 1) {
    await addAnchorFromUri(store, uris[0], tags);
    return;
  }

  const outcomes = await Promise.all(uris.map((u) => addAnchorFromUri(store, u, tags, true)));
  const added = outcomes.filter((o) => o === 'added').length;
  const exists = outcomes.filter((o) => o === 'exists').length;
  const failed = outcomes.filter((o) => o === 'invalid' || o === 'error').length;

  const parts: string[] = [];
  if (added) parts.push(vscode.l10n.t('Added {0} anchor(s)', added));
  if (exists) parts.push(vscode.l10n.t('Skipped {0} already anchored', exists));
  if (failed) parts.push(vscode.l10n.t('Failed {0}', failed));
  const msg = parts.join(', ');

  if (added) {
    void vscode.window.setStatusBarMessage(msg, 3000);
  } else {
    void vscode.window.showInformationMessage(msg);
  }
}

/**
 * 带标签添加（输入框直录式，无 title 无按钮）：
 * 输入框提示「请勾选标签点确定，或输入内容点确定新增」——
 *   - 勾选标签后回车 → 确认返回；
 *   - 输入文本后回车 → 视作新增：验证标签是否存在，不存在则新增、存在则直接选中，
 *     然后回到选择器继续勾选（标签以勾选态呈现）；
 *   - 既勾选又输入文本时，两者合并。
 * 确认返回选中的标签数组（可能为空数组 = 不带标签）；Esc 取消返回 undefined。
 * @param initial 初始勾选的标签（编辑已有锚点标签时预勾选当前值）。
 */
async function pickTags(store: AnchorStore, initial: string[] = []): Promise<string[] | undefined> {
  let selected: string[] = [...initial];
  for (;;) {
    interface TagPickItem extends vscode.QuickPickItem {
      tag?: string;
    }
    // 已有标签 + 本会话新建的标签（新建的还没被任何锚点使用，需并入列表避免丢失）
    const knownTags = [...new Set([...store.tags(), ...selected])];
    const items: TagPickItem[] = knownTags.map((t) => ({
      label: t,
      tag: t,
      picked: selected.includes(t),
    }));

    const qp = vscode.window.createQuickPick<TagPickItem>();
    qp.canSelectMany = true;
    qp.items = items;
    qp.selectedItems = items.filter((i) => i.tag && selected.includes(i.tag));
    // placeholder 固定不变：动态提示只在创建时设置一次，同轮勾选不会刷新，反而误导
    qp.placeholder = vscode.l10n.t('Check tags and press Enter, or type a new tag and press Enter to add');

    let accepted = false;
    let value = '';
    let chosen: string[] = [];
    const done = new Promise<void>((resolve) => {
      qp.onDidAccept(() => {
        accepted = true;
        // 在 hide/dispose 前捕获输入框文本与勾选状态
        value = qp.value.trim();
        chosen = qp.selectedItems.filter((i) => i.tag).map((i) => i.tag!);
        qp.hide();
      });
      qp.onDidHide(() => resolve());
      qp.show(); // createQuickPick 不会自动显示，必须手动 show（与 showQuickPick 的区别）
    });
    await done;
    qp.dispose();

    if (!accepted) return undefined; // Esc 取消

    // 本轮勾选结果为基础（去重）
    selected = [...new Set(chosen)];
    if (value) {
      // 输入文本回车 → 验证标签是否存在：不存在即视为新增（下一轮进列表、勾选态），
      // 已存在则直接并入选中；二者统一并入 selected 后回到选择器继续勾选
      selected = [...new Set([...selected, value])];
      continue;
    }
    return selected; // 无文本：勾选结果即最终选择（空数组 = 不带标签）
  }
}

/** 从锚点树节点解析出对应锚点（行锚点直接取；文件/目录节点取 kind 匹配的锚点）。 */
function resolveAnchorOfNode(
  store: AnchorStore,
  el: AnchorNode | FileNode | DirNode
): Anchor | undefined {
  if (el.kind === 'anchor') return el.anchor;
  const uri = locationToUri(
    el.kind === 'file'
      ? { folder: el.folder, relPath: el.relPath, uri: el.uri }
      : { folder: el.folder, relPath: el.dirPath, uri: el.uri }
  );
  return store.forUri(uri).find((a) => a.kind === (el.kind === 'file' ? 'file' : 'dir'));
}

/** 修改锚点标签：复用标签选择器并预勾选当前标签，回车即替换（全部取消勾选 = 清空）。 */
async function editTags(store: AnchorStore, el: AnchorNode | FileNode | DirNode): Promise<void> {
  const anchor = resolveAnchorOfNode(store, el);
  if (!anchor) return;
  const tags = await pickTags(store, anchor.tags ?? []);
  if (tags === undefined) return; // Esc 取消
  if (!store.setTags(anchor.id, tags)) return; // 无变化不提示
  const name = anchor.relPath.split('/').pop() || anchor.relPath;
  void vscode.window.setStatusBarMessage(
    tags.length
      ? vscode.l10n.t('Updated tags ({0}): {1}', formatTags(tags)!, name)
      : vscode.l10n.t('Cleared tags: {0}', name),
    2000
  );
}

/** 带标签添加当前文件的文件锚点。 */
async function addTaggedFileAnchor(store: AnchorStore): Promise<void> {
  const ed = activeFileEditor();
  if (!ed) return;
  const tags = await pickTags(store);
  if (tags === undefined) return;
  const loc = describePath(ed.document.uri);
  store.add(loc, null, tags.length ? tags : undefined);
  const name = loc.relPath.split('/').pop() || loc.relPath;
  void vscode.window.setStatusBarMessage(
    tags.length
      ? vscode.l10n.t('Added file anchor ({0}): {1}', formatTags(tags)!, name)
      : vscode.l10n.t('Added file anchor: {0}', name),
    2000
  );
}

/** 带标签添加当前行的行锚点。 */
async function addTaggedLineAnchor(store: AnchorStore): Promise<void> {
  const ed = activeFileEditor();
  if (!ed) return;
  const tags = await pickTags(store);
  if (tags === undefined) return;
  const loc = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  store.add(loc, line, tags.length ? tags : undefined);
  void vscode.window.setStatusBarMessage(
    tags.length
      ? vscode.l10n.t('Added anchor at line {0} ({1})', line + 1, formatTags(tags)!)
      : vscode.l10n.t('Added anchor at line {0}', line + 1),
    2000
  );
}

/** 按标签过滤锚点视图：弹出选择「全部」或某个已有标签。 */
async function filterByTag(store: AnchorStore, treeProvider: AnchorTreeProvider): Promise<void> {
  const tags = store.tags();
  if (!tags.length) {
    void vscode.window.showInformationMessage(
      vscode.l10n.t('No tagged anchors yet. Use "Add Anchor with Tag" to create a tag first.')
    );
    return;
  }
  interface FilterItem extends vscode.QuickPickItem {
    tag?: string;
  }
  const items: FilterItem[] = [
    { label: vscode.l10n.t('All'), description: vscode.l10n.t('Show all anchors') },
    ...tags.map((t) => ({ label: t, tag: t })),
  ];
  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: vscode.l10n.t('Filter anchors by tag'),
  });
  if (!pick) return;
  const tag = pick.tag;
  treeProvider.setFilter(tag);
  void vscode.commands.executeCommand('setContext', 'irisAnchor.tagFilterActive', !!tag);
  void vscode.window.setStatusBarMessage(
    tag
      ? vscode.l10n.t('Anchors view: showing only #{0}', tag)
      : vscode.l10n.t('Anchors view: showing all'),
    3000
  );
}

function clearAll(store: AnchorStore): void {
  const n = store.list().length;
  if (!n) {
    void vscode.window.showInformationMessage(vscode.l10n.t('No anchors to clear.'));
    return;
  }
  store.clear();
  void vscode.window.showInformationMessage(vscode.l10n.t('Cleared {0} anchors.', n));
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
    const removeLabel = vscode.l10n.t('Remove Anchor');
    const choice = await vscode.window.showWarningMessage(
      vscode.l10n.t("The anchor's resource no longer exists: {0}", a.relPath),
      removeLabel
    );
    if (choice === removeLabel) store.remove(id);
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
    void vscode.window.showWarningMessage(
      vscode.l10n.t('Resource no longer exists: {0}', args.relPath)
    );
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
