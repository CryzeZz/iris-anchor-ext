import * as vscode from 'vscode';
import { AnchorStore, describePath } from './store';
import { DecorationManager } from './decorations';
import { AnchorPanel } from './panel';

export function activate(context: vscode.ExtensionContext): void {
  const store = new AnchorStore(context);
  const decorations = new DecorationManager(store, context.extensionUri);

  // 上下文键：驱动标题栏星标 / 右键菜单在「添加」与「移除」之间切换
  const updateContext = (): void => {
    const ed = vscode.window.activeTextEditor;
    if (ed && ed.document.uri.scheme === 'file') {
      const { folder, relPath } = describePath(ed.document.uri);
      void vscode.commands.executeCommand('setContext', 'irisAnchor.fileAnchored', store.hasFile(folder, relPath));
      void vscode.commands.executeCommand(
        'setContext',
        'irisAnchor.lineAnchored',
        store.hasLine(folder, relPath, ed.selection.active.line)
      );
    } else {
      void vscode.commands.executeCommand('setContext', 'irisAnchor.fileAnchored', false);
      void vscode.commands.executeCommand('setContext', 'irisAnchor.lineAnchored', false);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('irisAnchor.openPanel', () => {
      AnchorPanel.createOrShow(context, store);
    }),
    vscode.commands.registerCommand('irisAnchor.addFile', () => addFileAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.removeFile', () => removeFileAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.addLine', () => addLineAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.removeLine', () => removeLineAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.toggleLine', () => toggleLineAnchor(store)),
    vscode.commands.registerCommand('irisAnchor.clearAll', () => clearAll(store)),

    vscode.window.registerWebviewViewProvider('irisAnchor.welcome', new SidebarWelcomeProvider(store), {
      webviewOptions: { retainContextWhenHidden: true },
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
      if (e.document.uri.scheme !== 'file') return;
      const { folder, relPath } = describePath(e.document.uri);
      store.shiftLines(folder, relPath, e.contentChanges);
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
  if (!ed || ed.document.uri.scheme !== 'file') {
    void vscode.window.showWarningMessage('请先打开一个文件再添加锚点');
    return undefined;
  }
  return ed;
}

function addFileAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const { folder, relPath } = describePath(ed.document.uri);
  if (store.hasFile(folder, relPath)) {
    void vscode.window.showInformationMessage('该文件已有锚点');
    return;
  }
  store.add(folder, relPath, null);
  void vscode.window.setStatusBarMessage(`已添加文件锚点：${relPath.split('/').pop()}`, 2000);
}

function removeFileAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const { folder, relPath } = describePath(ed.document.uri);
  store.removeByLocation(folder, relPath, null);
  void vscode.window.setStatusBarMessage(`已移除文件锚点：${relPath.split('/').pop()}`, 2000);
}

function addLineAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const { folder, relPath } = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  if (store.hasLine(folder, relPath, line)) {
    void vscode.window.showInformationMessage('该行已有锚点');
    return;
  }
  store.add(folder, relPath, line);
  void vscode.window.setStatusBarMessage(`已在第 ${line + 1} 行添加锚点`, 2000);
}

function removeLineAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const { folder, relPath } = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  store.removeByLocation(folder, relPath, line);
  void vscode.window.setStatusBarMessage(`已移除第 ${line + 1} 行锚点`, 2000);
}

function toggleLineAnchor(store: AnchorStore): void {
  const ed = activeFileEditor();
  if (!ed) return;
  const { folder, relPath } = describePath(ed.document.uri);
  const line = ed.selection.active.line;
  if (store.hasLine(folder, relPath, line)) {
    store.removeByLocation(folder, relPath, line);
  } else {
    store.add(folder, relPath, line);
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

// ---------------------------------------------------------------- 侧边栏

/**
 * 侧边栏欢迎视图：显示当前锚点数量，提供「打开锚点面板」和「清空」两个入口。
 *
 * 为什么不直接用 viewsWelcome 的静态文案：静态文案不能显示「当前有几个锚点」，
 * 而数量是这个插件最直观的状态。这里顺带把计数显示出来，用户点开侧边栏就知道
 * 自己打了多少锚点。
 */
class SidebarWelcomeProvider implements vscode.WebviewViewProvider {
  constructor(private store: AnchorStore) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    // 必须开 enableScripts：按钮靠内联脚本 postMessage 回扩展侧。
    view.webview.options = { enableScripts: true };
    view.webview.html = this.render();

    const sub = this.store.onChange(() => {
      view.webview.html = this.render();
    });

    view.webview.onDidReceiveMessage((m: { type?: string }) => {
      if (m?.type === 'open') void vscode.commands.executeCommand('irisAnchor.openPanel');
      if (m?.type === 'clear') void vscode.commands.executeCommand('irisAnchor.clearAll');
    });

    view.onDidDispose(() => sub.dispose());
  }

  private render(): string {
    const count = this.store.list().length;
    const status = count
      ? `<p class="ok">当前 ${count} 个锚点</p>`
      : `<p class="warn">还没有锚点</p>
         <p class="dim">在编辑器标题栏点星标，或在某一行右键添加。</p>`;

    return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>
  body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);
       color:var(--vscode-foreground);padding:12px 14px;margin:0;line-height:1.6}
  h3{margin:0 0 10px;font-size:1.05em;font-weight:600}
  p{margin:6px 0}
  .dim{color:var(--vscode-descriptionForeground);font-size:.9em;word-break:break-all}
  .ok{color:var(--vscode-testing-iconPassed,#3fb950)}
  .warn{color:var(--vscode-editorWarning-foreground,#d7ba7d)}
  button{width:100%;margin-top:10px;padding:6px 10px;border:none;border-radius:2px;cursor:pointer;
         font-family:inherit;font-size:inherit;
         background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
  button:hover{background:var(--vscode-button-hoverBackground)}
  button.sec{background:var(--vscode-button-secondaryBackground);
             color:var(--vscode-button-secondaryForeground)}
  button.sec:hover{background:var(--vscode-button-secondaryHoverBackground)}
</style></head><body>
  <h3>锚点</h3>
  ${status}
  <button id="open">打开锚点面板</button>
  <button id="clear" class="sec">清空全部锚点</button>
  <script>
    const api = acquireVsCodeApi();
    document.getElementById('open').onclick = () => api.postMessage({ type: 'open' });
    document.getElementById('clear').onclick = () => api.postMessage({ type: 'clear' });
  </script>
</body></html>`;
  }
}

export function deactivate(): void {
  /* 会话由 Webview 面板在 dispose 时注销 */
}
