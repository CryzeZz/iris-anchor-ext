/**
 * 目录浏览面板。
 *
 * 从锚点树的目录节点打开，在主窗口以表格列出该目录下的子目录与文件
 * （名称 / 修改时间 / 大小），支持排序、过滤、进入子目录、返回上级、点开文件。
 * 只读：只列目录与打开文件，不做任何写操作。
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export interface DirEntry {
  name: string;
  isDir: boolean;
  size: number;
  mtime: number;
}

export class DirBrowser {
  static current: DirBrowser | undefined;

  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];
  private cwd: string;

  static createOrShow(ctx: vscode.ExtensionContext, rootAbs: string): void {
    if (DirBrowser.current) {
      DirBrowser.current.navigate(rootAbs);
      DirBrowser.current.panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'irisAnchorBrowser',
      vscode.l10n.t('Browse Folder'),
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')],
      }
    );
    DirBrowser.current = new DirBrowser(panel, ctx, rootAbs);
  }

  private constructor(panel: vscode.WebviewPanel, ctx: vscode.ExtensionContext, rootAbs: string) {
    this.panel = panel;
    this.cwd = rootAbs;
    this.panel.webview.html = this.renderHtml(ctx);
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage((m) => this.onMessage(m), null, this.disposables);
    this.panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'iris-anchor@32.png');
    this.postList();
  }

  navigate(abs: string): void {
    this.cwd = abs;
    this.postList();
  }

  private postList(): void {
    this.post({
      type: 'list',
      path: this.cwd,
      parent: path.dirname(this.cwd),
      entries: listDir(this.cwd),
    });
  }

  private post(msg: unknown): void {
    void this.panel.webview.postMessage(msg);
  }

  private async onMessage(msg: any): Promise<void> {
    switch (msg?.type) {
      case 'ready':
        this.postList();
        return;
      case 'navigate':
        this.navigate(String(msg.path || ''));
        return;
      case 'up':
        this.navigate(path.dirname(this.cwd));
        return;
      case 'open':
        await openFile(String(msg.path || ''));
        return;
      case 'copy':
        await vscode.env.clipboard.writeText(String(msg.text || ''));
        vscode.window.setStatusBarMessage(
          vscode.l10n.t('Copied: {0}', String(msg.text || '')),
          2500
        );
        return;
      default:
        return;
    }
  }

  private renderHtml(ctx: vscode.ExtensionContext): string {
    const webview = this.panel.webview;
    const mediaDir = vscode.Uri.joinPath(ctx.extensionUri, 'media');
    const nonce = makeNonce();

    const cssPath = vscode.Uri.joinPath(mediaDir, 'browser.css').fsPath;
    const jsPath = vscode.Uri.joinPath(mediaDir, 'browser.js').fsPath;
    const css = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : '';
    const js = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, 'utf8') : '';

    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data:`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    // 面板标题与表格表头等静态文案，随 VS Code 显示语言切换
    const title = vscode.l10n.t('Browse Folder');
    const up = vscode.l10n.t('Go up');
    const filterPh = vscode.l10n.t('Filter by name…');
    const colName = vscode.l10n.t('Name');
    const colType = vscode.l10n.t('Type');
    const colMtime = vscode.l10n.t('Modified');
    const colSize = vscode.l10n.t('Size');
    const colOps = vscode.l10n.t('Actions');
    const empty = vscode.l10n.t('Folder is empty');

    // 注入给 browser.js 用的运行时文案（表格里动态渲染的标签）
    const l10nForWebview = {
      itemCount: vscode.l10n.t('{0} items'),
      folder: vscode.l10n.t('Folder'),
      file: vscode.l10n.t('File'),
      copyName: vscode.l10n.t('Copy Name'),
      copyFileName: vscode.l10n.t('Copy file name'),
      copyPath: vscode.l10n.t('Copy Path'),
      copyFullPath: vscode.l10n.t('Copy full path'),
    };

    return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title}</title>
<style>${css}</style>
</head>
<body>
<header class="toolbar">
  <button id="up" title="${up}">↑</button>
  <input id="filter" type="text" placeholder="${filterPh}" spellcheck="false" />
  <span class="count" id="count"></span>
</header>
<div class="crumb" id="crumb"></div>
<table id="table">
  <thead>
    <tr>
      <th data-key="name" class="sortable">${colName} <span class="arrow"></span></th>
      <th class="type">${colType}</th>
      <th data-key="mtime" class="sortable">${colMtime} <span class="arrow"></span></th>
      <th data-key="size" class="sortable">${colSize} <span class="arrow"></span></th>
      <th class="ops">${colOps}</th>
    </tr>
  </thead>
  <tbody id="tbody"></tbody>
</table>
<div id="empty" class="empty">${empty}</div>
<script nonce="${nonce}">window.__L10N__ = ${JSON.stringify(l10nForWebview)};</script>
<script nonce="${nonce}">${js}</script>
</body>
</html>`;
  }

  dispose(): void {
    DirBrowser.current = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      const d = this.disposables.pop();
      d?.dispose();
    }
  }
}

function listDir(dir: string): DirEntry[] {
  try {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    return items
      .map((d) => {
        const abs = path.join(dir, d.name);
        let isDir = d.isDirectory();
        let size = 0;
        let mtime = 0;
        try {
          // statSync 跟随 symlink / junction（mklink /D、mklink /J），
          // 能正确识别「链接指向目录」的条目；Dirent.isDirectory() 不跟随链接。
          const st = fs.statSync(abs);
          isDir = st.isDirectory();
          size = st.size;
          mtime = st.mtimeMs;
        } catch {
          /* broken symlink 等读取失败：退回 dirent 的判断，大小/时间按 0 */
        }
        return { name: d.name, isDir, size, mtime };
      })
      .sort((a, b) =>
        a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1
      );
  } catch {
    return [];
  }
}

async function openFile(abs: string): Promise<void> {
  try {
    const st = fs.statSync(abs);
    if (st.isDirectory()) return;
  } catch {
    void vscode.window.showWarningMessage(vscode.l10n.t('File no longer exists: {0}', abs));
    return;
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
  await vscode.window.showTextDocument(doc, { preview: true });
}

function makeNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}
