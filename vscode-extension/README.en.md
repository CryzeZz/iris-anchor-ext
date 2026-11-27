# iris anchor

Maintain an anchor directory for the current workspace in VS Code: mark a file or a specific line, then view, jump to, and remove anchors from a sidebar panel.

Anchors are stored per workspace (or opened folder) and persist across restarts. They live in VS Code workspace state, not in the project directory, so they are never committed to git.

The panel UI is currently in Chinese only, so command titles, buttons and view names are quoted exactly as they appear on screen.

## Adding anchors

| Where | How |
| --- | --- |
| File title bar | Click the star in the editor title bar to anchor the whole file; click again (filled star) to remove |
| A specific line | Right-click a line and choose `在此行添加锚点`, or press `Ctrl+Alt+K` (`Cmd+Alt+K` on macOS) to toggle |
| Command palette | Run **iris anchor: 添加文件锚点** / **在此行添加锚点** |

Lines that have a line anchor show a small blue anchor icon in the gutter.

## Viewing and removing

Click the anchor icon in the activity bar to open the sidebar, which shows the current anchor count. Click `打开锚点面板` to open the anchor list in the editor area.

Each entry shows the file name, relative path, line number (for line anchors) and creation time:

- Click an entry to jump to that file (line anchors position to the exact line)
- Click the `×` on the right to remove a single anchor
- Click `清空全部` to remove all anchors

When you edit a file, line anchors below the edited region shift along with the change, so they don't drift after inserting or deleting lines.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+K` (`Cmd+Alt+K` on macOS) | Toggle the current line anchor |

## Known limitations

- Line numbers may be imprecise under complex edits inside the edited region (only anchors after the edit are guaranteed to shift).
- Anchors live in VS Code workspace state and are not synced to other machines with the project files.
