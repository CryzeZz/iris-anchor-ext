import * as vscode from 'vscode';
import * as fs from 'fs';
import { Anchor, AnchorStore, resolveAnchorPath } from './store';

interface SerializedAnchor {
  id: string;
  name: string;
  dir: string;
  line: number | null;
  note: string;
  createdAt: number;
}

export class AnchorPanel {
  static current: AnchorPanel | undefined;

  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];

  static createOrShow(ctx: vscode.ExtensionContext, store: AnchorStore): void {
    if (AnchorPanel.current) {
      AnchorPanel.current.panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'irisAnchorPanel',
      '锚点',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')],
      }
    );
    AnchorPanel.current = new AnchorPanel(panel, ctx, store);
  }

  private constructor(panel: vscode.WebviewPanel, ctx: vscode.ExtensionContext, private store: AnchorStore) {
    this.panel = panel;
    this.panel.webview.html = this.renderHtml(ctx);
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage((m) => this.onMessage(m), null, this.disposables);
    // 锚点变化时把最新列表推给面板，删除 / 清空后无需手动刷新
    this.disposables.push(store.onChange(() => this.postList()));
    this.panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'icon-marketplace.png');
    this.postList();
  }

  private postList(): void {
    this.post({ type: 'list', anchors: this.store.list().map(serialize), folder: this.workspaceLabel() });
  }

  private workspaceLabel(): string {
    return vscode.workspace.workspaceFolders?.[0]?.name ?? '';
  }

  private post(msg: unknown): void {
    void this.panel.webview.postMessage(msg);
  }

  private async onMessage(msg: any): Promise<void> {
    switch (msg?.type) {
      case 'ready':
        this.postList();
        return;
      case 'open':
        await this.openById(String(msg.id || ''));
        return;
      case 'remove':
        this.store.remove(String(msg.id || ''));
        return;
      case 'clear':
        this.store.clear();
        return;
      default:
        return;
    }
  }

  private async openById(id: string): Promise<void> {
    const a = this.store.get(id);
    if (!a) return;
    const p = resolveAnchorPath(a);
    if (!fs.existsSync(p)) {
      const choice = await vscode.window.showWarningMessage(
        `锚点指向的文件已不存在：${a.relPath}`,
        '移除该锚点'
      );
      if (choice === '移除该锚点') this.store.remove(id);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(p));
    const editor = await vscode.window.showTextDocument(doc, { preview: false });
    if (a.line !== null) {
      const line = Math.min(a.line, Math.max(0, doc.lineCount - 1));
      editor.selection = new vscode.Selection(line, 0, line, 0);
      editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenter);
    }
  }

  private renderHtml(ctx: vscode.ExtensionContext): string {
    const webview = this.panel.webview;
    const mediaDir = vscode.Uri.joinPath(ctx.extensionUri, 'media');
    const nonce = makeNonce();

    const cssPath = vscode.Uri.joinPath(mediaDir, 'panel.css').fsPath;
    const jsPath = vscode.Uri.joinPath(mediaDir, 'panel.js').fsPath;
    // 内联比外链更稳（避免 localResourceRoots 配错导致白屏）
    const css = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : '';
    const js = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, 'utf8') : '';

    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data:`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>锚点</title>
<style>${css}</style>
</head>
<body>
<header class="toolbar">
  <span class="count" id="count">—</span>
  <span class="folder" id="folder"></span>
  <span class="spacer"></span>
  <button id="clear" class="sec">清空全部</button>
</header>
<div id="empty" class="empty">
  <div class="ph-title">还没有锚点</div>
  <div class="ph-sub">在编辑器标题栏点星标给文件打锚点，或在某一行右键添加行锚点。</div>
</div>
<div id="list" class="list"></div>
<script nonce="${nonce}">${js}</script>
</body>
</html>`;
  }

  dispose(): void {
    AnchorPanel.current = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      const d = this.disposables.pop();
      d?.dispose();
    }
  }
}

function serialize(a: Anchor): SerializedAnchor {
  const name = a.relPath.split('/').pop() || a.relPath;
  const dir = a.relPath.includes('/') ? a.relPath.slice(0, a.relPath.lastIndexOf('/')) : '';
  return { id: a.id, name, dir, line: a.line, note: a.note, createdAt: a.createdAt };
}

function makeNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}
