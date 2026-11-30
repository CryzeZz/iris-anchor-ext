/**
 * 侧边栏锚点树。
 *
 * 用 VS Code 原生 TreeView 承载，锚点按「目录 → 文件 → 行锚点」组织成树：
 *   - 目录节点：中间层，可折叠，label 为目录名
 *   - 文件节点：可折叠（有行锚点时），点击跳转到该文件的第一个锚点
 *   - 行锚点叶子：label「第 N 行」+ 行内容摘要（仅本地文件；远程资源只显示行号）
 *
 * 文件级 / 目录级锚点不单独列子节点，而是体现在节点图标上（星标）。
 * 本地文件与远程资源（如 isfs://）统一处理：远程资源按 folder=scheme 分组。
 *
 * 支持按标签过滤：setFilter(tag) 只显示带该标签的锚点，传 undefined 显示全部；
 * 带标签的节点在 description 里以 #标签 形式标出。
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { Anchor, AnchorStore, locationToUri, anchorToUri, formatTags } from './store';

export interface GroupNode {
  kind: 'group';
  folder: string;
  name: string;
}
export interface DirNode {
  kind: 'dir';
  folder: string;
  dirPath: string;
  name: string;
  uri?: string;
}
export interface FileNode {
  kind: 'file';
  folder: string;
  relPath: string;
  name: string;
  uri?: string;
}
export interface AnchorNode {
  kind: 'anchor';
  anchor: Anchor;
  lineText: string;
  missing: boolean;
}
export type TreeNode = GroupNode | DirNode | FileNode | AnchorNode;

const byName = (a: string, b: string): number => a.localeCompare(b);

/** folder 是否为 scheme（如 isfs / isfs-readonly），而非文件系统路径。 */
function isSchemeFolder(folder: string): boolean {
  return (
    folder.length > 0 &&
    !folder.includes('/') &&
    !folder.includes('\\') &&
    !/^[A-Za-z]:$/.test(folder)
  );
}

/** 为「folder 下的相对路径」构造位置标识（远程资源补全 uri）。 */
function locFor(folder: string, rel: string): { folder: string; relPath: string; uri?: string } {
  return { folder, relPath: rel, uri: isSchemeFolder(folder) ? folder + '://' + rel : undefined };
}

export class AnchorTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  /** 当前标签过滤；undefined 表示显示全部。 */
  private filterTag: string | undefined;

  constructor(private store: AnchorStore) {
    store.onChange(() => this.refresh());
  }

  refresh(): void {
    this._onDidChange.fire();
  }

  /** 设置标签过滤并刷新树。tag 传 undefined 表示显示全部。 */
  setFilter(tag: string | undefined): void {
    if (this.filterTag === tag) return;
    this.filterTag = tag;
    this.refresh();
  }

  get currentFilter(): string | undefined {
    return this.filterTag;
  }

  /** 应用过滤后的锚点列表（单标签过滤：只要锚点的任一标签命中即保留）。 */
  private visible(): Anchor[] {
    const all = this.store.list();
    const f = this.filterTag;
    return f ? all.filter((a) => !!a.tags?.includes(f)) : all;
  }

  /** 应用过滤后，指向某个资源 URI 的锚点。 */
  private anchorsFor(uri: vscode.Uri): Anchor[] {
    const s = uri.toString();
    return this.visible().filter((a) => anchorToUri(a).toString() === s);
  }

  getTreeItem(el: TreeNode): vscode.TreeItem {
    switch (el.kind) {
      case 'group':
        return {
          label: el.name,
          collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
          iconPath: new vscode.ThemeIcon('root-folder'),
          contextValue: 'group',
        };
      case 'dir': {
        const anchors = this.anchorsFor(locationToUri(locFor(el.folder, el.dirPath)));
        const hasAnchor = anchors.some((a) => a.kind === 'dir');
        const dirTags = anchors.find((a) => a.kind === 'dir')?.tags;
        return {
          label: el.name,
          description: formatTags(dirTags),
          collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
          iconPath: hasAnchor ? new vscode.ThemeIcon('star-full') : new vscode.ThemeIcon('folder'),
          // 远程目录（isfs）不给本地磁盘浏览按钮，只保留删除
          contextValue: isSchemeFolder(el.folder) ? 'dir-remote' : 'dir',
          tooltip: el.dirPath,
        };
      }
      case 'file': {
        const anchors = this.anchorsFor(locationToUri(locFor(el.folder, el.relPath)));
        const lineCount = anchors.filter((a) => a.kind === 'line').length;
        const hasFileAnchor = anchors.some((a) => a.kind === 'file');
        const fileTags = anchors.find((a) => a.kind === 'file')?.tags;
        const description = [
          lineCount ? vscode.l10n.t('{0} lines', lineCount) : undefined,
          formatTags(fileTags),
        ]
          .filter((x): x is string => !!x)
          .join('  ');
        return {
          label: el.name,
          description: description || undefined,
          iconPath: hasFileAnchor
            ? new vscode.ThemeIcon('star-full')
            : new vscode.ThemeIcon('file'),
          collapsibleState: lineCount
            ? vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None,
          contextValue: 'file',
          tooltip: el.relPath,
          command: {
            command: 'irisAnchor.gotoFile',
            title: vscode.l10n.t('Jump to File'),
            arguments: [{ folder: el.folder, relPath: el.relPath, uri: el.uri }],
          },
        };
      }
      case 'anchor': {
        const a = el.anchor;
        const tagLabel = formatTags(a.tags);
        return {
          label: vscode.l10n.t('Line {0}', a.line! + 1),
          description: el.lineText + (tagLabel ? `  ${tagLabel}` : ''),
          iconPath: new vscode.ThemeIcon('circle-filled'),
          contextValue: 'anchor',
          tooltip: a.relPath,
          command: {
            command: 'irisAnchor.gotoAnchor',
            title: vscode.l10n.t('Jump to Anchor'),
            arguments: [a.id],
          },
        };
      }
    }
  }

  async getChildren(el?: TreeNode): Promise<TreeNode[]> {
    if (!el) {
      const folders = [...new Set(this.visible().map((a) => a.folder))];
      if (folders.length <= 1) return this.childrenOfDir(folders[0] ?? '', '');
      return folders.map((f) => ({ kind: 'group', folder: f, name: folderName(f) }));
    }
    switch (el.kind) {
      case 'group':
        return this.childrenOfDir(el.folder, '');
      case 'dir':
        return this.childrenOfDir(el.folder, el.dirPath);
      case 'file':
        return this.anchorsOfFile(el);
      default:
        return [];
    }
  }

  /** 某目录（dirPath 相对 folder，'' 表示 folder 根）下的直接子目录与文件。 */
  private childrenOfDir(folder: string, dirPath: string): TreeNode[] {
    const prefix = dirPath ? dirPath + '/' : '';
    const dirs = new Set<string>();
    const files = new Map<string, string>();
    for (const a of this.visible()) {
      if (a.folder !== folder || !a.relPath.startsWith(prefix)) continue;
      const rest = a.relPath.slice(prefix.length);
      if (a.kind === 'dir') {
        // 目录锚点：本层时它自身是子目录，更深层时它的下一段是子目录
        const idx = rest.indexOf('/');
        dirs.add(idx === -1 ? rest : rest.slice(0, idx));
      } else {
        // 文件 / 行锚点：relPath 是文件，本层直接文件是叶子，更深层则其父目录是子目录
        const idx = rest.indexOf('/');
        if (idx === -1) files.set(rest, a.relPath);
        else dirs.add(rest.slice(0, idx));
      }
    }
    const nodes: TreeNode[] = [];
    for (const d of [...dirs].sort(byName)) {
      const full = prefix + d;
      nodes.push({ kind: 'dir', folder, dirPath: full, name: d, uri: locFor(folder, full).uri });
    }
    for (const name of [...files.keys()].sort(byName)) {
      const rel = files.get(name)!;
      nodes.push({ kind: 'file', folder, relPath: rel, name, uri: locFor(folder, rel).uri });
    }
    return nodes;
  }

  /** 某文件下的行锚点叶子（文件级锚点不单独成行，按行号升序）。 */
  private async anchorsOfFile(el: FileNode): Promise<AnchorNode[]> {
    const uri = locationToUri(locFor(el.folder, el.relPath));
    const anchors = this.anchorsFor(uri)
      .filter((a) => a.kind === 'line')
      .sort((a, b) => a.line! - b.line!);

    // 远程资源（isfs 等）不实时读文件、不探测存在性，避免网络/权限抖动；只显示行号。
    const isRemote = uri.scheme !== 'file';
    let lines: string[] | null = null;
    let missing = false;
    if (!isRemote && anchors.length) {
      try {
        const text = await readText(uri);
        lines = text.split('\n');
      } catch {
        lines = null;
      }
      missing = !(await exists(uri));
    }

    return anchors.map((a) => ({
      kind: 'anchor',
      anchor: a,
      lineText: lines && a.line! < lines.length ? lines[a.line!].trim().slice(0, 80) : '',
      missing,
    }));
  }
}

function folderName(folder: string): string {
  if (!folder) return vscode.l10n.t('No Workspace');
  return isSchemeFolder(folder) ? folder : path.basename(folder);
}

async function readText(uri: vscode.Uri): Promise<string> {
  if (uri.scheme === 'file') return fs.readFileSync(uri.fsPath, 'utf8');
  const bytes = await vscode.workspace.fs.readFile(uri);
  return Buffer.from(bytes).toString('utf8');
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  if (uri.scheme === 'file') return fs.existsSync(uri.fsPath);
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}
