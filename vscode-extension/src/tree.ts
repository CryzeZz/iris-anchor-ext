/**
 * 侧边栏锚点树。
 *
 * 用 VS Code 原生 TreeView 承载，锚点按「目录 → 文件 → 行锚点」组织成树：
 *   - 目录节点：中间层，可折叠，label 为目录名
 *   - 文件节点：可折叠（有行锚点时），点击跳转到该文件的第一个锚点
 *   - 行锚点叶子：label「第 N 行」+ 行内容摘要
 *
 * 文件级 / 目录级锚点不单独列子节点，而是体现在节点图标上（星标）。
 * 本地文件与远程资源（如 isfs://）统一处理：远程资源按 folder=scheme 分组。
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { Anchor, AnchorStore, locationToUri } from './store';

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
        const anchors = this.store.forUri(locationToUri(locFor(el.folder, el.dirPath)));
        const hasAnchor = anchors.some((a) => a.kind === 'dir');
        return {
          label: el.name,
          collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
          iconPath: hasAnchor ? new vscode.ThemeIcon('star-full') : new vscode.ThemeIcon('folder'),
          // 远程目录（isfs）不给本地磁盘浏览按钮，只保留删除
          contextValue: isSchemeFolder(el.folder) ? 'dir-remote' : 'dir',
          tooltip: el.dirPath,
        };
      }
      case 'file': {
        const anchors = this.store.forUri(locationToUri(locFor(el.folder, el.relPath)));
        const lineCount = anchors.filter((a) => a.kind === 'line').length;
        const hasFileAnchor = anchors.some((a) => a.kind === 'file');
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
            arguments: [{ folder: el.folder, relPath: el.relPath, uri: el.uri }],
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
    const anchors = this.store
      .forUri(uri)
      .filter((a) => a.kind === 'line')
      .sort((a, b) => a.line! - b.line!);

    let lines: string[] | null = null;
    if (anchors.length) {
      try {
        const text = await readText(uri);
        lines = text.split('\n');
      } catch {
        lines = null;
      }
    }
    const missing = !(await exists(uri));

    return anchors.map((a) => ({
      kind: 'anchor',
      anchor: a,
      lineText: lines && a.line! < lines.length ? lines[a.line!].trim().slice(0, 80) : '',
      missing,
    }));
  }
}

function folderName(folder: string): string {
  if (!folder) return '无工作区';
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
