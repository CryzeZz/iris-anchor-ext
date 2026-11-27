/**
 * 行锚点的 gutter 图标。
 *
 * VS Code 的 gutter 图标不支持直接点击，这里只做「哪些行有锚点」的可视标记。
 * 添加 / 移除通过右键菜单、命令面板或快捷键完成，删除和跳转在侧边栏树里做。
 */

import * as vscode from 'vscode';
import { AnchorStore } from './store';

export class DecorationManager implements vscode.Disposable {
  private gutter: vscode.TextEditorDecorationType;

  constructor(private store: AnchorStore, extUri: vscode.Uri) {
    this.gutter = vscode.window.createTextEditorDecorationType({
      gutterIconPath: vscode.Uri.joinPath(extUri, 'media', 'gutter.svg'),
      gutterIconSize: 'auto',
    });
    // 锚点变化时刷新所有可见编辑器
    store.onChange(() => this.refresh());
  }

  dispose(): void {
    this.gutter.dispose();
  }

  refresh(): void {
    for (const ed of vscode.window.visibleTextEditors) this.apply(ed);
  }

  private apply(ed: vscode.TextEditor): void {
    const ranges: vscode.Range[] = [];
    for (const a of this.store.forUri(ed.document.uri)) {
      if (a.kind !== 'line') continue;
      const line = a.line!;
      if (line < 0 || line >= ed.document.lineCount) continue;
      ranges.push(new vscode.Range(line, 0, line, 0));
    }
    ed.setDecorations(this.gutter, ranges);
  }
}
