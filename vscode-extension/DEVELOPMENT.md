# iris anchor 开发说明

功能和使用方法见 [README.md](README.md)（英文版 [README.en.md](README.en.md)），这里只讲实现、验证和打包。

## 目录

```
src/
  extension.ts     激活入口、命令注册、上下文键、侧边栏
  store.ts         锚点存储：workspaceState 持久化、增删查清空、行号漂移
  decorations.ts   行锚点的 gutter 图标
  panel.ts         锚点列表面板：创建 webview、内联 CSS/JS、消息分发
media/
  panel.css        面板样式（令牌层 + 列表）
  panel.js         面板前端逻辑
  activity.svg     活动栏图标（单色，currentColor）
  gutter.svg       行锚点 gutter 图标（16px，蓝色描边）
  icon-marketplace.png  市场缩略图（由 scripts/make-icon.js 生成）
scripts/
  make-icon.js     生成市场 PNG 图标
```

运行时零第三方依赖，业务代码只用 Node 内置模块。

## 开始

```bash
npm install
npm run compile     # 或 npm run watch
```

按 `F5` 启动扩展开发宿主。

## 实现要点

### 锚点存 workspaceState，不碰项目目录

锚点属于「工作区个人状态」，落在 `context.workspaceState` 里：随工作区隔离、重启后仍在、不写进用户的项目目录。这样用户不会在 `git status` 里看到一堆扩展生成的文件，也不需要为锚点维护 `.gitignore`。

代价是锚点不随项目文件同步到别的机器。这是刻意的取舍。

### 路径存「文件夹 + 相对路径」

只存绝对路径的话，工作区换个盘符或换个目录，所有锚点全部失效。存 `folder`（工作区文件夹绝对路径）+ `relPath`（相对路径）后，工作区整体移动仍能解析。不在任何工作区文件夹里的文件退化为绝对路径。

### 标题栏星标靠上下文键切换

`editor/title` 的菜单项在「添加」和「移除」之间切换，靠两个上下文键驱动：

- `irisAnchor.fileAnchored` —— 当前活动文件是否有文件级锚点
- `irisAnchor.lineAnchored` —— 光标所在行是否有行锚点

在 `onDidChangeActiveTextEditor`、`onDidChangeTextEditorSelection` 和 store 变化时用 `setContext` 更新。`package.json` 里 `editor/title` 两条菜单分别挂在 `!irisAnchor.fileAnchored` 与 `irisAnchor.fileAnchored` 上，图标用 `$(star-empty)` / `$(star-full)`。

### gutter 图标不可点击

VS Code 的 gutter 图标（`TextEditorDecorationType.gutterIconPath`）不提供点击事件。行锚点的添加 / 移除走右键菜单、命令面板和快捷键，gutter 图标只做「哪些行有锚点」的可视标记；删除和跳转在面板里做。

### 行号漂移只在「改动位置之后」平移

`store.shiftLines` 监听 `onDidChangeTextDocument`，对每个改动算出行号增量，把改动位置之后的锚点整体平移。从下往上处理多个改动，避免上面的改动影响下面锚点的坐标。

落在改动区间内部的锚点粘到区间起点，不精确追踪区间内的其余行——这是已知限制，见 README。

### 面板内联 CSS/JS + CSP nonce

`panel.ts` 的 `renderHtml` 把 `media/panel.css` 和 `media/panel.js` 读出来内联进 HTML，避免 `localResourceRoots` 配错导致白屏。脚本用 nonce 放行，`default-src 'none'` 收紧其余来源。

## 界面样式

颜色全部映射到 VS Code 主题变量，深色 / 浅色 / 高对比度都能自动适配。关键一条是令牌层：`media/panel.css` 顶部把 `--vscode-*` 收敛成语义令牌，下游规则只引用令牌。

## 图标

| 文件 | 用途 | 说明 |
| --- | --- | --- |
| `media/activity.svg` | 活动栏图标 | 手写单色锚形，`currentColor`，由 VS Code 按主题前景色上色 |
| `media/gutter.svg` | 行锚点 gutter 图标 | 16px，蓝色 `#3b82f6` 描边。gutter 图标不被 VS Code 重新上色，必须写死颜色 |
| `media/icon-marketplace.png` | 市场缩略图、面板标题栏 | 512×512，蓝底圆角方块 + 白色锚形 |

市场图标由脚本生成，纯 Node 手写 PNG 编码（zlib 内置），不依赖任何图像库：

```bash
node scripts/make-icon.js   # 产出 media/icon-marketplace.png 与根目录 icon.png
```

几何体（圆环、杆、横杆、底弧）用带符号距离函数描述，4×4 超采样抗锯齿，背景做垂直渐变（`#3b82f6` → `#1d4ed8`）。

活动栏那个不能直接贴 PNG：VS Code 会把图标当蒙版用主题前景色覆盖，贴一张带蓝底的位图只会得到一块脏方块，所以用 `currentColor` 的描边 SVG。

## 打包

```bash
npm run package          # 产出 iris-anchor-<版本>.vsix，版本取自 package.json
code --install-extension iris-anchor-1.0.0.vsix --force
```

扩展标识是 `CryzeZz.iris-anchor`，由 `package.json` 的 `publisher` 和 `name` 拼成。改 `publisher` 相当于换了一个新扩展，旧标识下装的那份不会被覆盖，要先卸载：

```bash
code --uninstall-extension local.iris-anchor
```
