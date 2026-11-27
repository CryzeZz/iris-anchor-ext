# iris anchor

A VS Code extension for keeping an anchor directory in your workspace: mark files or lines, then view, jump to, and remove them from a sidebar panel.

在 VS Code 里维护当前工作区的锚点目录：给文件或某一行打锚点，之后从侧边栏面板集中查看、跳转与删除。

## 文档

| 文档 | 内容 |
| --- | --- |
| [README.md](vscode-extension/README.md) | 功能与使用说明（中文） |
| [README.en.md](vscode-extension/README.en.md) | Features and usage (English) |
| [DEVELOPMENT.md](vscode-extension/DEVELOPMENT.md) | 实现要点、验证脚本、打包流程 |

## 安装

```bash
cd vscode-extension
npm install
npm run compile
npm run package
code --install-extension iris-anchor-1.0.0.vsix --force
```

或者按 `F5` 启动扩展开发宿主直接调试。

## 目录

```
vscode-extension/
  src/         扩展主逻辑（TypeScript）
  media/       面板前端（panel.js / panel.css）、图标
  scripts/     生成市场图标的脚本
```

扩展本体在 `vscode-extension/` 子目录，仓库根只放图标和这份入口说明。
