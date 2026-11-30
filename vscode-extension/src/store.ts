/**
 * 锚点存储。
 *
 * 锚点按「当前工作区 / 打开的文件夹」作用域保存，落在 VS Code 的 workspaceState 里
 * （随工作区隔离、重启后仍在，但不写进用户的 git 仓库，避免污染项目目录）。
 *
 * 锚点分三类（kind）：
 *   - file：指向整个文件（line 为 null）
 *   - dir：指向整个目录（line 为 null）
 *   - line：指向文件的某一行（line 为 0 起）
 *
 * 本地文件用「工作区根路径 + 相对路径」记录；远程资源（如 InterSystems 的 isfs://
 * 虚拟文件系统）用完整 URI 记录。二者统一抽象成 AnchorLocation。
 */

import * as vscode from 'vscode';
import * as path from 'path';

export type AnchorKind = 'file' | 'dir' | 'line';

export interface Anchor {
  id: string;
  /** 所在工作区文件夹的绝对路径；无工作区时为空串；远程资源为 scheme（如 isfs） */
  folder: string;
  /** 相对该文件夹的路径（POSIX 分隔）；远程资源为去掉 scheme:// 的路径 */
  relPath: string;
  kind: AnchorKind;
  /** kind 为 line 时为 0 起行号，其余为 null */
  line: number | null;
  /** 非 file 资源（如 isfs://）的完整 URI；本地 file 资源为 undefined */
  uri?: string;
  /** 标签 / 分类（可多个）；空或 undefined 表示无标签 */
  tags?: string[];
  createdAt: number;
}

/** 锚点的位置标识：本地 = folder + relPath，远程 = uri。 */
export interface AnchorLocation {
  folder: string;
  relPath: string;
  uri?: string;
}

const STORE_KEY = 'irisAnchor.anchors';

function sameLoc(a: Anchor, loc: AnchorLocation): boolean {
  return loc.uri ? a.uri === loc.uri : a.folder === loc.folder && a.relPath === loc.relPath;
}

export class AnchorStore {
  private anchors: Anchor[] = [];
  private listeners = new Set<() => void>();

  constructor(private ctx: vscode.ExtensionContext) {
    // 旧版本数据没有 kind：按 line 是否为 null 迁移成 file / line
    const raw = this.ctx.workspaceState.get<Anchor[]>(STORE_KEY, []);
    this.anchors = raw.map(migrate);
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

  /** 返回指向某个资源 URI（文件或目录）的全部锚点。 */
  forUri(uri: vscode.Uri): Anchor[] {
    const s = uri.toString();
    return this.anchors.filter((a) => anchorToUri(a).toString() === s);
  }

  has(loc: AnchorLocation, kind: AnchorKind, line?: number): boolean {
    return this.anchors.some(
      (a) => sameLoc(a, loc) && a.kind === kind && (kind !== 'line' || a.line === line)
    );
  }

  hasFile(loc: AnchorLocation): boolean {
    return this.has(loc, 'file');
  }

  hasLine(loc: AnchorLocation, line: number): boolean {
    return this.has(loc, 'line', line);
  }

  hasDir(loc: AnchorLocation): boolean {
    return this.has(loc, 'dir');
  }

  /** 添加文件锚点（line 为 null）或行锚点（line 为 0 起行号）；已存在则合并标签并返回。 */
  add(loc: AnchorLocation, line: number | null, tags?: string[]): Anchor {
    const kind: AnchorKind = line === null ? 'file' : 'line';
    return this.insert(loc, kind, kind === 'line' ? line : null, tags);
  }

  /** 添加目录锚点；已存在则合并标签并返回。 */
  addDir(loc: AnchorLocation, tags?: string[]): Anchor {
    return this.insert(loc, 'dir', null, tags);
  }

  private insert(loc: AnchorLocation, kind: AnchorKind, line: number | null, tags?: string[]): Anchor {
    const existing = this.anchors.find(
      (a) => sameLoc(a, loc) && a.kind === kind && (kind !== 'line' || a.line === line)
    );
    if (existing) {
      // 已存在且显式传入了标签时，把新标签「合并」进现有标签（去重），而非覆盖
      if (tags && tags.length) {
        const merged = mergeTags(existing.tags, tags);
        if (!sameTags(existing.tags, merged)) {
          existing.tags = merged;
          this.emit();
        }
      }
      return existing;
    }
    const anchor: Anchor = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      folder: loc.folder,
      relPath: loc.relPath,
      kind,
      line,
      uri: loc.uri,
      tags: normalizeTags(tags),
      createdAt: Date.now(),
    };
    this.anchors.push(anchor);
    this.emit();
    return anchor;
  }

  /** 列出所有不重复的标签（非空），按本地语言排序。 */
  tags(): string[] {
    const set = new Set<string>();
    for (const a of this.anchors) if (a.tags) for (const t of a.tags) set.add(t);
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  /**
   * 替换锚点标签（编辑语义，区别于添加时的合并语义）。
   * tags 传空数组或 undefined 表示清空标签。返回标签是否发生了变化。
   */
  setTags(id: string, tags?: string[]): boolean {
    const a = this.anchors.find((x) => x.id === id);
    if (!a) return false;
    const next = normalizeTags(tags);
    if (sameTags(a.tags, next)) return false;
    a.tags = next;
    this.emit();
    return true;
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

  /** 删除文件锚点（line 为 null）或行锚点（line 为 0 起）。 */
  removeByLocation(loc: AnchorLocation, line: number | null): boolean {
    const kind: AnchorKind = line === null ? 'file' : 'line';
    const before = this.anchors.length;
    this.anchors = this.anchors.filter(
      (a) => !(sameLoc(a, loc) && a.kind === kind && (kind !== 'line' || a.line === line))
    );
    if (this.anchors.length !== before) {
      this.emit();
      return true;
    }
    return false;
  }

  /** 删除某个文件的全部锚点（文件锚点 + 行锚点），返回删除数量。 */
  removeByFile(loc: AnchorLocation): number {
    const before = this.anchors.length;
    this.anchors = this.anchors.filter((a) => !sameLoc(a, loc));
    const removed = before - this.anchors.length;
    if (removed) this.emit();
    return removed;
  }

  /** 删除某个目录（相对 folder）及其子树下的全部锚点（含目录锚点自身），返回删除数量。 */
  removeByDir(loc: AnchorLocation): number {
    const dirPath = loc.relPath;
    const prefix = dirPath + '/';
    const before = this.anchors.length;
    this.anchors = this.anchors.filter(
      (a) => !(sameLoc(a, loc) || (a.folder === loc.folder && a.relPath.startsWith(prefix)))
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
    loc: AnchorLocation,
    changes: readonly vscode.TextDocumentContentChangeEvent[]
  ): boolean {
    const targets = this.anchors.filter(
      (a) => sameLoc(a, loc) && a.kind === 'line'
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

/** 兼容旧数据：无 kind 字段时按 line 是否为 null 补 kind；单值 tag 迁移成 tags 数组。 */
function migrate(a: any): Anchor {
  if (!a || typeof a !== 'object') return a as Anchor;
  const out: any = { ...a };
  if (Array.isArray(out.tags)) {
    out.tags = normalizeTags(out.tags);
  } else if (typeof out.tag === 'string' && out.tag) {
    out.tags = [out.tag];
  }
  delete out.tag;
  if (!out.kind) {
    out.kind = out.line !== null && out.line !== undefined ? 'line' : 'file';
  }
  return out as Anchor;
}

// ---------------------------------------------------------------- 标签工具

/** 规整标签：去空、去重、按本地语言排序；结果为空时返回 undefined。 */
function normalizeTags(tags?: string[]): string[] | undefined {
  if (!tags) return undefined;
  const set = new Set<string>();
  for (const t of tags) {
    const v = t.trim();
    if (v) set.add(v);
  }
  return set.size ? [...set].sort((a, b) => a.localeCompare(b)) : undefined;
}

/** 把新增标签合并进已有标签（去重排序），用于「带标签添加」覆盖已有锚点时的合并语义。 */
function mergeTags(base: string[] | undefined, add: string[]): string[] | undefined {
  const set = new Set<string>(base ?? []);
  for (const t of add) {
    const v = t.trim();
    if (v) set.add(v);
  }
  return set.size ? [...set].sort((a, b) => a.localeCompare(b)) : undefined;
}

/** 两个标签数组是否内容一致（顺序无关）。 */
function sameTags(a: string[] | undefined, b: string[] | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
}

/** 把标签数组格式化为展示用字符串：`#a #b`；无标签返回 undefined。 */
export function formatTags(tags?: string[]): string | undefined {
  if (!tags || !tags.length) return undefined;
  return tags.map((t) => `#${t}`).join(' ');
}

// ---------------------------------------------------------------- 路径工具

/**
 * 把资源 URI 折算成锚点位置。
 * 本地 file 资源 → { folder, relPath }；远程资源（isfs 等）→ { folder: scheme, relPath: 去 scheme 的路径, uri }。
 */
export function describePath(uri: vscode.Uri): AnchorLocation {
  if (uri.scheme === 'file') {
    const f = vscode.workspace.getWorkspaceFolder(uri);
    if (f) {
      const rel = path.relative(f.uri.fsPath, uri.fsPath);
      return { folder: f.uri.fsPath, relPath: rel.split(path.sep).join('/') };
    }
    return { folder: '', relPath: uri.fsPath };
  }
  const s = uri.toString();
  const relPath = s.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
  return { folder: uri.scheme, relPath, uri: s };
}

/** 把锚点解析成可打开的资源 URI。 */
export function anchorToUri(a: Anchor): vscode.Uri {
  return locationToUri(a);
}

/** 把位置标识解析成资源 URI。 */
export function locationToUri(loc: AnchorLocation): vscode.Uri {
  if (loc.uri) return vscode.Uri.parse(loc.uri);
  return vscode.Uri.file(loc.folder ? path.join(loc.folder, ...loc.relPath.split('/')) : loc.relPath);
}
