# iris anchor 开发说明

功能和使用方法见 [README.md](README.md)（英文版 [README.en.md](README.en.md)），这里只讲实现、验证和打包。

## 目录

```
src/
  extension.ts     激活入口、命令注册、上下文键、树视图创建
  store.ts         锚点存储：workspaceState 持久化、增删查清空、行号漂移
  decorations.ts   行锚点的 gutter 图标
  tree.ts          侧边栏锚点树：目录 → 文件 → 行锚点 三级组织
  browser.ts       目录浏览面板：表格列目录、排序/过滤/进入/返回/打开文件
media/
  activity.svg     活动栏图标（单色，currentColor）
  gutter.svg       行锚点 gutter 图标（16px，蓝色描边）
  browser.css      目录浏览面板样式（令牌层 + 表格）
  browser.js       目录浏览面板前端逻辑
  icon-marketplace.png  市场缩略图（由 scripts/make-icon.js 生成）
scripts/
  make-icon.js     生成市场 PNG 图标
  smoke.js         静态回归（命令/视图/菜单/资源一致性）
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

### 侧边栏用原生 TreeView，不用 webview

锚点列表直接落在侧边栏，不额外开主窗口面板。用 VS Code 原生 TreeView（`vscode.window.createTreeView`）承载：天然支持折叠、图标、主题适配，比 webview 少一套前端维护。

树形结构在 `tree.ts` 里组织成三级：目录节点 → 文件节点 → 锚点叶子。文件按 `relPath` 的目录层级分组，行锚点挂在对应文件下。多工作区文件夹时顶层按文件夹分组，单文件夹直接展示目录树。

### 树节点的跳转与删除

- **跳转**：`TreeItem.command` 绑 `irisAnchor.gotoAnchor`（叶子，传锚点 id）或 `irisAnchor.gotoFile`（文件节点，传 folder + relPath）。跳转前 `fs.existsSync` 判存在，文件没了弹「移除该锚点」。
- **删除**：锚点叶子 hover 显示 `$(close)`，文件节点 hover 显示 `$(trash)`，目录节点 hover 显示浏览图标 `$(list-tree)` + `$(trash)`，走 `view/item/context` 的 `group: inline` + `viewItem` 匹配。文件节点删除用 `store.removeByFile`，目录节点用 `store.removeByDir`（前缀匹配删整棵子树）。
- **清空**：`view/title` 挂 `irisAnchor.clearAll`。

跳转/删除/浏览命令不写进命令面板，只被 TreeItem.command 和菜单引用；其中 `removeAnchor` / `removeFileAll` / `removeDirAll` / `browseDir` 因被菜单引用，仍需在 `contributes.commands` 里声明（带 `icon`、无 `title`）。

### ⚠️ view/item/context 命令的参数是树元素，不是 arguments

`view/item/context` 菜单（含 inline 图标按钮）触发命令时，传入的参数是 **TreeDataProvider 返回的原始元素**（即 `TreeNode` 对象），而不是 `TreeItem.command.arguments`。第一版把 `removeAnchor` 写成 `(id: string) => store.remove(id)`，结果收到的是 `{ kind: 'anchor', anchor: {...} }`，`store.remove(对象)` 永远删不掉——这就是「删除按钮不生效」的根因。正确写法是 `(el) => store.remove(el.anchor.id)`。

`TreeItem.command`（单击正文跳转）才走显式 `arguments`，二者机制不同。

### 文件锚点体现在文件节点上

文件级锚点（kind 为 file）不单独占一行子节点，而是体现在文件节点的图标上：有文件锚点的文件图标为 `star-full`，否则为 `file`，`description` 显示行锚点数。目录锚点（kind 为 dir）同理体现在目录节点上。这样「文件锚点 / 目录锚点」和「行锚点」在树里不重复。

### 锚点三类 + 资源管理器右键

锚点分三类 `kind`：`file`（整文件）、`line`（某一行）、`dir`（整目录）。`store.ts` 旧数据无 kind，加载时按 `line` 是否为 null 迁移成 file / line。

资源管理器右键入口走 `explorer/context` 菜单，命令 `irisAnchor.addFromExplorer` 收到资源的 `Uri`（多选时为 `Uri[]`），用 `fs.statSync(uri.fsPath).isDirectory()` 区分文件 / 目录，分别调 `add` / `addDir`。之所以不用两个命令分别挂文件、目录的 `when`：VS Code 没有直接区分「资源是文件夹」的内置上下文键，命令内判断最稳。

目录锚点在树里会「带出」该目录节点（即使其下没有其它锚点）；删除走目录节点的 `removeDirAll`，其范围含目录锚点自身（`relPath === dirPath`）与子树。

### 支持 isfs 远程资源（InterSystems）

InterSystems 的 vscode-objectscript 扩展用自定义 `FileSystemProvider` 把远程命名空间映射成虚拟文件系统，scheme 为 `isfs` 与 `isfs-readonly`。锚点对这些资源同样可用，关键是把「位置标识」从「磁盘路径」泛化成 `AnchorLocation { folder, relPath, uri? }`：

- **标识**：本地 file 资源 `{ folder, relPath }`；远程资源 `{ folder: scheme, relPath: 去 scheme:// 的路径, uri: 完整 URI }`。`describePath` 统一产出，`sameLoc` 判等时远程按 `uri`、本地按 `folder+relPath`。
- **跳转 / 存在性**：`anchorToUri` / `locationToUri` 还原成 `Uri`，`openTextDocument(uri)` 打开（走 FileSystemProvider），`uriExists` 对远程用 `workspace.fs.stat` 而非 `fs.existsSync`。
- **目录判定**：`addAnchorFromUri` 对远程用 `workspace.fs.stat(uri).type` 判断目录/文件，本地用 `fs.statSync`。
- **树展示**：远程按 `folder=scheme` 分组（如 `isfs`），`relPath` 去 scheme 后按 `/` 拆目录层级；远程目录节点 `contextValue` 为 `dir-remote`，不显示本地磁盘浏览按钮。
- 菜单 `when` 里的 `resourceScheme == file` 放宽为 `resourceScheme =~ /^(file|isfs|isfs-readonly)$/`，编辑器标题栏星标、右键行锚点、gutter 图标、行号漂移都对远程文件生效。

### 目录浏览面板

`browser.ts` 的 `DirBrowser` 从目录节点打开，在主窗口用 webview 表格列出磁盘目录内容。前端 `browser.js` 纯内存做排序（点表头）与过滤（输入框），目录点击发 `navigate`、文件点击发 `open`、返回发 `up`；扩展侧 `listDir` 用 `fs.readdirSync({ withFileTypes })` + `statSync` 取名称/大小/时间，`openFile` 打开文档。只读，不写任何文件。

### 行锚点显示内容摘要

`tree.ts` 的 `anchorsOfFile` 在展开文件节点时用 `fs.readFileSync` 读一次文件，把每个行锚点对应行的内容截前 80 字符塞进节点，`getTreeItem` 里作为 `description` 展示。锚点文件数量少，读盘开销可忽略。

### 标题栏星标靠上下文键切换

`editor/title` 的菜单项在「添加」和「移除」之间切换，靠两个上下文键驱动：

- `irisAnchor.fileAnchored` —— 当前活动文件是否有文件级锚点
- `irisAnchor.lineAnchored` —— 光标所在行是否有行锚点

在 `onDidChangeActiveTextEditor`、`onDidChangeTextEditorSelection` 和 store 变化时用 `setContext` 更新。`package.json` 里 `editor/title` 两条菜单分别挂在 `!irisAnchor.fileAnchored` 与 `irisAnchor.fileAnchored` 上，图标用 `$(star-empty)` / `$(star-full)`。

### gutter 图标不可点击

VS Code 的 gutter 图标（`TextEditorDecorationType.gutterIconPath`）不提供点击事件。行锚点的添加 / 移除走右键菜单、命令面板和快捷键，gutter 图标只做「哪些行有锚点」的可视标记；删除和跳转在侧边栏树里做。

### 行号漂移只在「改动位置之后」平移

`store.shiftLines` 监听 `onDidChangeTextDocument`，对每个改动算出行号增量，把改动位置之后的锚点整体平移。从下往上处理多个改动，避免上面的改动影响下面锚点的坐标。

落在改动区间内部的锚点粘到区间起点，不精确追踪区间内的其余行——这是已知限制，见 README。

## 图标

| 文件 | 用途 | 说明 |
| --- | --- | --- |
| `media/activity.svg` | 活动栏图标 | 手写单色锚形，`currentColor`，由 VS Code 按主题前景色上色 |
| `media/gutter.svg` | 行锚点 gutter 图标 | 16px，蓝色 `#3b82f6` 描边。gutter 图标不被 VS Code 重新上色，必须写死颜色 |
| `media/icon-marketplace.png` | 市场缩略图 | 512×512，蓝底圆角方块 + 白色锚形 |

市场图标由脚本生成，纯 Node 手写 PNG 编码（zlib 内置），不依赖任何图像库：

```bash
node scripts/make-icon.js   # 产出 media/icon-marketplace.png 与根目录 icon.png
```

几何体（圆环、杆、横杆、底弧）用带符号距离函数描述，4×4 超采样抗锯齿，背景做垂直渐变（`#3b82f6` → `#1d4ed8`）。锚杆要延伸到弧冠内沿（`arcY + arcR - arcW / 2`），否则杆和弧之间会留下断口。

活动栏那个不能直接贴 PNG：VS Code 会把图标当蒙版用主题前景色覆盖，贴一张带蓝底的位图只会得到一块脏方块，所以用 `currentColor` 的描边 SVG。

## 验证

```bash
node scripts/smoke.js   # 静态回归：命令/视图注册、菜单命令、viewItem↔contextValue、资源存在
```

`smoke.js` 不需要 VS Code 宿主，守的是约束：package.json 里声明的命令与菜单引用的命令都要在 `extension.ts` 注册、视图 id 要 `createTreeView`、菜单 `viewItem == x` 要对应 `tree.ts` 里赋值的 `contextValue`、图标文件要存在。

## 打包

```bash
npm run package          # 产出 iris-anchor-<版本>.vsix，版本取自 package.json
code --install-extension iris-anchor-1.1.0.vsix --force
```

扩展标识是 `CryzeZz.iris-anchor`，由 `package.json` 的 `publisher` 和 `name` 拼成。改 `publisher` 相当于换了一个新扩展，旧标识下装的那份不会被覆盖，要先卸载：

```bash
code --uninstall-extension local.iris-anchor
```
