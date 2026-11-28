# iris anchor 开发说明

功能和使用方法见 [README.md](README.md)（中英双语 / bilingual），这里只讲实现、验证和打包。

## 目录

```
package.json       扩展清单（命令/视图/菜单，用户可见文案用 %key% 占位）
package.nls.json       英文文案（默认）
package.nls.zh-cn.json 简体中文文案
l10n/
  bundle.l10n.json       运行时英文文案（默认）
  bundle.l10n.zh-cn.json 运行时简体中文文案
src/
  extension.ts     激活入口、命令注册、上下文键、树视图创建
  store.ts         锚点存储：workspaceState 持久化、增删查清空、行号漂移
  decorations.ts   行锚点的 gutter 图标
  tree.ts          侧边栏锚点树：目录 → 文件 → 行锚点 三级组织
  browser.ts       目录浏览面板：表格列目录、排序/过滤/进入/返回/打开文件
media/
  iris-anchor@*.png  图标系列（512 原图 + @32/@64/@128/@256，@256 为市场缩略图、@32 为面板标签图标）
  gutter.svg       行锚点 gutter 图标（16px，蓝色描边）
  browser.css      目录浏览面板样式（令牌层 + 表格）
  browser.js       目录浏览面板前端逻辑
scripts/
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

锚点列表直接落在资源管理器侧边栏底部（`contributes.views.explorer`，与文件树同栏、不额外自建活动栏容器），不额外开主窗口面板。用 VS Code 原生 TreeView（`vscode.window.createTreeView`）承载：天然支持折叠、图标、主题适配，比 webview 少一套前端维护。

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

### 标签 / 分类

锚点带一个可选的 `tag?: string` 字段（旧数据迁移时无 tag，自然为空）。「带标签添加」走一组命令：

- 资源管理器右键 `addTaggedFromExplorer`、编辑器标题栏 `addFileTagged`、行右键 `addLineTagged`，都先经 `pickTag` 弹选择框：选已有标签（`store.tags()`），或「新建标签…」走 `showInputBox` 输入新标签（校验非空）。
- 添加逻辑复用 `addAnchorFromUri(store, uri, tag)` / `store.add(loc, line, tag)` / `store.addDir(loc, tag)`。`store.insert` 里「已存在」时若显式传了 tag 且不同，就更新该锚点的标签，所以对已锚定位置再带标签添加 = 改标签。
- 过滤：`AnchorTreeProvider` 持有 `filterTag`，`setFilter(tag)` 刷新树；`visible()` 统一按 `a.tag === filterTag` 过滤，树的根分组、`childrenOfDir`、`anchorsOfFile` 都走它，保证文件/目录节点只出现匹配标签的锚点。`filterByTag` 弹「全部 / 各标签」选择，`clearFilter` 复位；`irisAnchor.tagFilterActive` 上下文键驱动「清除过滤」按钮的显隐。
- 展示：带标签的节点在 `description` 里以 `#标签` 标出（目录取目录锚点标签、文件取文件锚点标签、行锚点追加在行摘要后）。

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

`tree.ts` 的 `anchorsOfFile` 在展开文件节点时读一次文件，把每个行锚点对应行的内容截前 80 字符塞进节点，`getTreeItem` 里作为 `description` 展示。锚点文件数量少，读盘开销可忽略。

远程资源（isfs 等）例外：`anchorsOfFile` 里 `uri.scheme !== 'file'` 时跳过读文件与存在性探测，只显示「第 N 行」——避免远程命名空间偶发打不开 / 权限抖动导致展开卡顿或摘要为空。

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

### 界面文案国际化（package.nls + vscode.l10n）

分两层，都跟随 VS Code 显示语言自动切换，缺省回退英文：

1. **清单静态文案（package.nls）**：`package.json` 里 `description`、命令 `title`、视图 `name`、`viewsWelcome.contents` 用 `%key%` 占位符，文本放 `package.nls.json`（英文默认）与 `package.nls.zh-cn.json`（简体中文）。
2. **运行时文案（vscode.l10n）**：`extension.ts` / `tree.ts` / `browser.ts` 里的用户可见字符串统一走 `vscode.l10n.t('English source {0}', arg)`，翻译放 `l10n/bundle.l10n.json`（英文）与 `l10n/bundle.l10n.zh-cn.json`（中文），key 即英文源字符串（含 `{0}` 占位符）。`package.json` 声明 `"l10n": "./l10n"` 指向该目录。目录浏览 webview 的表格文案通过 `renderHtml` 里注入 `window.__L10N__` 传给 `browser.js`，`browser.js` 读该对象并回退英文。

命令 id / 视图 id / `when` 表达式 / 图标路径等标识符不本地化；`category` 保留字面 "iris anchor"。

## 图标

| 文件 | 用途 | 说明 |
| --- | --- | --- |
| `media/iris-anchor@256.png` | 市场缩略图（`package.json` 的 `icon`） | 256×256，深蓝底圆角方块 + IR 圆环 + 锚形角标 |
| `media/iris-anchor@32.png` | 目录浏览面板标签页图标 | 32×32，webview 标签栏小图 |
| `media/gutter.svg` | 行锚点 gutter 图标 | 16px，蓝色 `#3b82f6` 描边。gutter 图标不被 VS Code 重新上色，必须写死颜色 |

图标是手工设计的 PNG 系列：`media/iris-anchor.png` 为 512×512 原图，`@32/@64/@128/@256` 为对应尺寸缩放；仓库根 `icon.png` 与 `@256` 同源。市场图标要求 PNG、推荐 256×256，文件名随意，由 `package.json` 的 `icon` 字段指定。

（早期脚本生成的占位图标 `icon-marketplace.png` 与其生成脚本 `make-icon.js` 已被这套设计图标取代而移除；`activity.svg` 活动栏图标随视图迁到资源管理器一并移除。）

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
