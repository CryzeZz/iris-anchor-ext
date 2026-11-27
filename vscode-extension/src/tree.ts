/**
 * 侧边栏锚点树。
 *
 * 用 VS Code 原生 TreeView 承载，锚点按「目录 → 文件 → 行锚点」组织成树：
 *   - 目录节点：中间层，可折叠，label 为目录名
 *   - 文件节点：可折叠（有行锚点时），点击跳转到该文件的第一个锚点
 *   - 行锚点叶子：label「第 N 行」+ 行内容摘要
 *
 * 文件级锚点不单独列子节点，而是直接体现在文件节点上（星标图标）。
 * 多工作区文件夹时顶层按文件夹分组；单文件夹时直接展示目录树。
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { Anchor, AnchorStore, resolveAnchorPath } from './store';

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
}
export interface FileNode {
  kind: 'file';
  folder: string;
  relPath: string;
  name: string;
}
export interface AnchorNode {
  kind: 'anchor';
  anchor: Anchor;
  lineText: string;
  missing: boolean;
}
export type TreeNode = GroupNode | DirNode | FileNode | AnchorNode;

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
      case 'dir': {
        const hasAnchor = this.store.list().some(
          (a) => a.folder === el.folder && a.relPath === el.dirPath && a.kind === 'dir'
        );
        return {
          label: el.name,
          collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
          iconPath: hasAnchor ? new vscode.ThemeIcon('star-full') : new vscode.ThemeIcon('folder'),
          contextValue: 'dir',
          tooltip: el.dirPath,
        };
      }
      case 'file': {
        const lineCount = this.store
          .list()
          .filter((a) => a.folder === el.folder && a.relPath === el.relPath && a.kind === 'line')
          .length;
        const hasFileAnchor = this.store.hasFile(el.folder, el.relPath);
        return {
          label: el.name,
          description: lineCount ? `${lineCount} 行` : undefined,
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
            title: '跳转到文件',
            arguments: [{ folder: el.folder, relPath: el.relPath }],
          },
        };
      }
      case 'anchor': {
        const a = el.anchor;
        return {
          label: `第 ${a.line! + 1} 行`,
          description: el.lineText,
          iconPath: new vscode.ThemeIcon('circle-filled'),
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

  /** 某目录（dirPath 相对 folder，'' 表示 folder 根）下的直接子目录与文件。 */
  private childrenOfDir(folder: string, dirPath: string): TreeNode[] {
    const prefix = dirPath ? dirPath + '/' : '';
    const dirs = new Set<string>();
    const files = new Map<string, string>();
    for (const a of this.store.list()) {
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
      nodes.push({ kind: 'dir', folder, dirPath: prefix + d, name: d });
    }
    for (const name of [...files.keys()].sort(byName)) {
      nodes.push({ kind: 'file', folder, relPath: files.get(name)!, name });
    }
    return nodes;
  }

  /** 某文件下的行锚点叶子（文件级锚点不单独成行，按行号升序）。 */
  private anchorsOfFile(el: FileNode): AnchorNode[] {
    const anchors = this.store
      .list()
      .filter((a) => a.folder === el.folder && a.relPath === el.relPath && a.kind === 'line')
      .sort((a, b) => a.line! - b.line!);

    let lines: string[] | null = null;
    if (anchors.length) {
      try {
        lines = fs
          .readFileSync(resolveAnchorPath({ folder: el.folder, relPath: el.relPath }), 'utf8')
          .split('\n');
      } catch {
        lines = null;
      }
    }

    return anchors.map((a) => ({
      kind: 'anchor',
      anchor: a,
      lineText:
        lines && a.line! < lines.length ? lines[a.line!].trim().slice(0, 80) : '',
      missing: !fs.existsSync(resolveAnchorPath(a)),
    }));
  }
}

function folderName(folder: string): string {
  if (!folder) return '无工作区';
  return path.basename(folder);
}
