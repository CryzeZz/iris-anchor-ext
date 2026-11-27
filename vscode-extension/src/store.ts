/**
 * 锚点存储。
 *
 * 锚点按「当前工作区 / 打开的文件夹」作用域保存，落在 VS Code 的 workspaceState 里
 * （随工作区隔离、重启后仍在，但不写进用户的 git 仓库，避免污染项目目录）。
 *
 * 每条锚点要么指向整个文件（line 为 null），要么指向某一行（line 为 0 起）。
 * 路径用「工作区根路径 + 相对路径」记录，工作区移动后锚点仍能解析；
 * 不在任何工作区文件夹里的文件退化为绝对路径。
 */

import * as vscode from 'vscode';
import * as path from 'path';

export interface Anchor {
  id: string;
  /** 所在工作区文件夹的绝对路径；无工作区时为空串 */
  folder: string;
  /** 相对该文件夹的路径（POSIX 分隔）；无工作区时为绝对路径 */
  relPath: string;
  /** 0 起的行号；null 表示整个文件 */
  line: number | null;
  /** 简短备注（预留，暂不写入） */
  note: string;
  createdAt: number;
}

const STORE_KEY = 'irisAnchor.anchors';

export class AnchorStore {
  private anchors: Anchor[] = [];
  private listeners = new Set<() => void>();

  constructor(private ctx: vscode.ExtensionContext) {
    this.anchors = this.ctx.workspaceState.get<Anchor[]>(STORE_KEY, []);
  }

  /** 数据变化时回调（用于刷新面板、装饰器与上下文键）。返回解除订阅的 Disposable。 */
  onChange(fn: () => void): vscode.Disposable {
    this.listeners.add(fn);
    return new vscode.Disposable(() => this.listeners.delete(fn));
  }

  list(): Anchor[] {
    return [...this.anchors];
  }

  get(id: string): Anchor | undefined {
    return this.anchors.find((a) => a.id === id);
  }

  has(folder: string, relPath: string, line: number | null): boolean {
    return this.anchors.some((a) => a.folder === folder && a.relPath === relPath && a.line === line);
  }

  hasFile(folder: string, relPath: string): boolean {
    return this.has(folder, relPath, null);
  }

  hasLine(folder: string, relPath: string, line: number): boolean {
    return this.has(folder, relPath, line);
  }

  /** 添加锚点；同一位置已有则原样返回，不做重复插入。 */
  add(folder: string, relPath: string, line: number | null, note = ''): Anchor {
    const existing = this.anchors.find(
      (a) => a.folder === folder && a.relPath === relPath && a.line === line
    );
    if (existing) return existing;
    const anchor: Anchor = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      folder,
      relPath,
      line,
      note,
      createdAt: Date.now(),
    };
    this.anchors.push(anchor);
    this.emit();
    return anchor;
  }

  remove(id: string): boolean {
    const before = this.anchors.length;
    this.anchors = this.anchors.filter((a) => a.id !== id);
    if (this.anchors.length !== before) {
      this.emit();
      return true;
    }
    return false;
  }

  removeByLocation(folder: string, relPath: string, line: number | null): boolean {
    const before = this.anchors.length;
    this.anchors = this.anchors.filter(
      (a) => !(a.folder === folder && a.relPath === relPath && a.line === line)
    );
    if (this.anchors.length !== before) {
      this.emit();
      return true;
    }
    return false;
  }

  /** 删除某个文件的全部锚点（文件锚点 + 行锚点），返回删除数量。 */
  removeByFile(folder: string, relPath: string): number {
    const before = this.anchors.length;
    this.anchors = this.anchors.filter((a) => !(a.folder === folder && a.relPath === relPath));
    const removed = before - this.anchors.length;
    if (removed) this.emit();
    return removed;
  }

  /** 删除某个目录（相对 folder）下所有锚点，返回删除数量。 */
  removeByDir(folder: string, dirPath: string): number {
    const prefix = dirPath + '/';
    const before = this.anchors.length;
    this.anchors = this.anchors.filter(
      (a) => !(a.folder === folder && a.relPath.startsWith(prefix))
    );
    const removed = before - this.anchors.length;
    if (removed) this.emit();
    return removed;
  }

  clear(): void {
    if (!this.anchors.length) return;
    this.anchors = [];
    this.emit();
  }

  /**
   * 文档被编辑后，修正该文件行锚点的行号。
   *
   * 只处理「改动位置之后的锚点整体平移」这一最常见情形；落在改动区间内的锚点粘到
   * 区间起点，改动区间内其余行的情况不精确追踪（见 DEVELOPMENT.md 的已知限制）。
   * 返回是否发生了行号改动。
   */
  shiftLines(
    folder: string,
    relPath: string,
    changes: readonly vscode.TextDocumentContentChangeEvent[]
  ): boolean {
    const targets = this.anchors.filter(
      (a) => a.folder === folder && a.relPath === relPath && a.line !== null
    );
    if (!targets.length) return false;

    // 从下往上处理，避免上面的改动影响下面锚点行号的坐标
    const sorted = [...changes].sort((a, b) => b.range.start.line - a.range.start.line);
    let changed = false;
    for (const ch of sorted) {
      const startLine = ch.range.start.line;
      const endLine = ch.range.end.line;
      const inserted = ch.text.split('\n').length - 1;
      const delta = inserted - (endLine - startLine);
      if (delta === 0) continue;
      for (const a of targets) {
        const old = a.line!;
        let next = old;
        if (old > endLine) {
          next = old + delta;
        } else if (old >= startLine && old <= endLine) {
          next = startLine;
        }
        if (next !== old) {
          a.line = next;
          changed = true;
        }
      }
    }
    if (changed) this.emit();
    return changed;
  }

  private emit(): void {
    void this.ctx.workspaceState.update(STORE_KEY, this.anchors);
    for (const fn of this.listeners) fn();
  }
}

// ---------------------------------------------------------------- 路径工具

/** 把文档 URI 折算成「工作区文件夹 + 相对路径」。 */
export function describePath(uri: vscode.Uri): { folder: string; relPath: string } {
  const f = vscode.workspace.getWorkspaceFolder(uri);
  if (f) {
    const rel = path.relative(f.uri.fsPath, uri.fsPath);
    return { folder: f.uri.fsPath, relPath: rel.split(path.sep).join('/') };
  }
  return { folder: '', relPath: uri.fsPath };
}

/** 把「文件夹 + 相对路径」解析回绝对路径。 */
export function resolveAnchorPath(a: Pick<Anchor, 'folder' | 'relPath'>): string {
  return a.folder ? path.join(a.folder, ...a.relPath.split('/')) : a.relPath;
}
