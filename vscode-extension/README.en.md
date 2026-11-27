# iris anchor

Maintain an anchor directory for the current workspace in VS Code: mark a file or a specific line, then view, jump to, and remove anchors from a tree view in the sidebar.

Anchors are stored per workspace (or opened folder) and persist across restarts. They live in VS Code workspace state, not in the project directory, so they are never committed to git.

The panel UI is currently in Chinese only, so command titles, buttons and view names are quoted exactly as they appear on screen.

## Adding anchors

| Where | How |
| --- | --- |
| File title bar | Click the star in the editor title bar to anchor the whole file; click again (filled star) to remove |
| A specific line | Right-click a line and choose `在此行添加锚点`, or press `Ctrl+Alt+K` (`Cmd+Alt+K` on macOS) to toggle |
| Explorer | Right-click a file or folder in the Explorer tree and choose `添加锚点` — files get a file anchor, folders a directory anchor |
| Command palette | Run **iris anchor: 添加文件锚点** / **在此行添加锚点** |

Lines that have a line anchor show a small blue anchor icon in the gutter.

## Viewing and removing

Click the anchor icon in the activity bar; the sidebar shows all anchors as a tree:

```
└─ src/
   ├─ store.ts
   │   ├─ 文件锚点
   │   ├─ 第 12 行  export class AnchorStore {
   │   └─ 第 45 行  removeByFile(...)
   └─ panel.ts
       └─ 第 3 行
```

- Directory and file nodes collapse and expand; files are organized by directory, with line anchors nested under their file
- Click a file node to jump to its first anchor, or a line anchor to go to that exact line
- Line anchors show a snippet of the line content to help you recognize them
- Hover a node to reveal a delete icon: anchor nodes delete one anchor, file nodes delete all anchors of that file; right-click works too
- The `清空全部` button at the top of the tree removes every anchor

When you edit a file, line anchors below the edited region shift along with the change, so they don't drift after inserting or deleting lines.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+K` (`Cmd+Alt+K` on macOS) | Toggle the current line anchor |

## Known limitations

- Line numbers may be imprecise under complex edits inside the edited region (only anchors after the edit are guaranteed to shift).
- Anchors live in VS Code workspace state and are not synced to other machines with the project files.
