/**
 * 侧边栏锚点树。
 *
 * 用 VS Code 原生 TreeView 承载，锚点按「目录 → 文件 → 锚点」组织成树：
 *   - 目录节点：中间层，可折叠，label 为目录名
 *   - 文件节点：可折叠（有行锚点时），点击跳转到该文件的第一个锚点
 *   - 锚点叶子：文件锚点（label「文件锚点」）或行锚点（label「第 N 行」+ 行内容摘要）
 *
 * 多工作区文件夹时顶层按文件夹分组；单文件夹时直接展示目录树。
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { Anchor, AnchorStore, resolveAnchorPath } from './store';

interface GroupNode {
  kind: 'group';
  folder: string;
  name: string;
}
interface DirNode {
  kind: 'dir';
  folder: string;
  dirPath: string;
  name: string;
}
interface FileNode {
  kind: 'file';
  folder: string;
  relPath: string;
  name: string;
}
interface AnchorNode {
  kind: 'anchor';
  anchor: Anchor;
  lineText: string;
  missing: boolean;
}
type TreeNode = GroupNode | DirNode | FileNode | AnchorNode;

interface DirEntry {
  dirs: Map<string, DirEntry>;
  files: Map<string, string>;
}

const byName = (a: string, b: string): number => a.localeCompare(b);

export class AnchorTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  constructor(private store: AnchorStore) {
    store.onChange(() => this.refresh());
  }

  refresh(): void {
    this._onDidChange.fire();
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
      case 'dir':
        return {
          label: el.name,
          collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
          iconPath: new vscode.ThemeIcon('folder'),
          contextValue: 'dir',
          tooltip: el.dirPath,
        };
      case 'file':
        return {
          label: el.name,
          collapsibleState: this.fileHasLineAnchor(el)
            ? vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None,
          iconPath: new vscode.ThemeIcon('file'),
          contextValue: 'file',
          tooltip: el.relPath,
          command: {
            command: 'irisAnchor.gotoFile',
            title: '跳转到文件',
            arguments: [{ folder: el.folder, relPath: el.relPath }],
          },
        };
      case 'anchor': {
        const a = el.anchor;
        const isFile = a.line === null;
        return {
          label: isFile ? '文件锚点' : `第 ${a.line! + 1} 行`,
          description: isFile ? '' : el.lineText,
          iconPath: isFile
            ? new vscode.ThemeIcon('star-full')
            : new vscode.ThemeIcon('circle-filled'),
          contextValue: 'anchor',
          tooltip: a.relPath,
          command: {
            command: 'irisAnchor.gotoAnchor',
            title: '跳转到锚点',
            arguments: [a.id],
          },
        };
      }
    }
  }

  async getChildren(el?: TreeNode): Promise<TreeNode[]> {
    if (!el) {
      const folders = [...new Set(this.store.list().map((a) => a.folder))];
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

  private fileHasLineAnchor(el: FileNode): boolean {
    return this.store
      .list()
      .some((a) => a.folder === el.folder && a.relPath === el.relPath && a.line !== null);
  }

  /** 某目录（dirPath 相对 folder，'' 表示 folder 根）下的直接子目录与文件。 */
  private childrenOfDir(folder: string, dirPath: string): TreeNode[] {
    const prefix = dirPath ? dirPath + '/' : '';
    const dirs = new Set<string>();
    const files = new Map<string, string>();
    for (const a of this.store.list()) {
      if (a.folder !== folder || !a.relPath.startsWith(prefix)) continue;
      const rest = a.relPath.slice(prefix.length);
      const idx = rest.indexOf('/');
      if (idx === -1) files.set(rest, a.relPath);
      else dirs.add(rest.slice(0, idx));
    }
    const nodes: TreeNode[] = [];
    for (const d of [...dirs].sort(byName)) {
      nodes.push({ kind: 'dir', folder, dirPath: prefix + d, name: d });
    }
    for (const name of [...files.keys()].sort(byName)) {
      nodes.push({ kind: 'file', folder, relPath: files.get(name)!, name });
    }
    return nodes;
  }

  /** 某文件下的锚点叶子：文件锚点在前，行锚点按行号升序。 */
  private anchorsOfFile(el: FileNode): AnchorNode[] {
    const anchors = this.store
      .list()
      .filter((a) => a.folder === el.folder && a.relPath === el.relPath)
      .sort((a, b) => (a.line ?? -1) - (b.line ?? -1));

    let lines: string[] | null = null;
    if (anchors.some((a) => a.line !== null)) {
      try {
        lines = fs.readFileSync(resolveAnchorPath({ folder: el.folder, relPath: el.relPath }), 'utf8').split('\n');
      } catch {
        lines = null;
      }
    }

    return anchors.map((a) => ({
      kind: 'anchor',
      anchor: a,
      lineText:
        a.line !== null && lines && a.line < lines.length
          ? lines[a.line].trim().slice(0, 80)
          : '',
      missing: !fs.existsSync(resolveAnchorPath(a)),
    }));
  }
}

function folderName(folder: string): string {
  if (!folder) return '无工作区';
  return path.basename(folder);
}
