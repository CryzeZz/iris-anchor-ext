// 静态回归：不需要 VS Code 宿主。
// 1. package.json 里声明的每个命令都必须在 extension.ts 里注册；
// 2. menus 引用的每个命令也必须在 extension.ts 里注册（含 TreeItem.command / 右键菜单）；
// 3. views 声明的视图 id 必须在 extension.ts 里 createTreeView；
// 4. tree.ts 里节点的 contextValue 必须与 view/item/context 菜单的 when 对齐；
// 5. media 下的图标文件必须存在（打包与运行都依赖）。

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
let failed = 0;

function check(ok, label) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + label);
  if (!ok) failed++;
}

function read(p) {
  return fs.readFileSync(path.join(root, p), 'utf8');
}

const pkg = JSON.parse(read('package.json'));
const extSrc = read('src/extension.ts');
const treeSrc = read('src/tree.ts');

// ---- 1. 声明命令已注册 ----
for (const c of pkg.contributes.commands) {
  check(extSrc.includes(`'${c.command}'`), `命令已注册: ${c.command}`);
}

// ---- 2. 菜单引用命令已注册 ----
for (const [menuName, items] of Object.entries(pkg.contributes.menus)) {
  for (const it of items) {
    check(extSrc.includes(`'${it.command}'`), `菜单命令已注册: ${it.command} (${menuName})`);
  }
}

// ---- 3. 视图已注册 ----
for (const [container, views] of Object.entries(pkg.contributes.views)) {
  for (const view of views) {
    check(extSrc.includes(`createTreeView('${view.id}'`), `树视图已注册: ${view.id} (${container})`);
  }
}

// ---- 4. 菜单里的 viewItem 必须对应 tree.ts 中赋值的 contextValue 字面量 ----
const viewItems = [
  ...JSON.stringify(pkg.contributes.menus['view/item/context']).matchAll(
    /viewItem == ([A-Za-z][A-Za-z0-9-]*)/g
  ),
].map((m) => m[1]);
for (const vi of new Set(viewItems)) {
  check(treeSrc.includes(`'${vi}'`), `viewItem 有对应 contextValue: ${vi}`);
}

// ---- 5. 上下文键与菜单 when 对齐 ----
const contextKeys = [...extSrc.matchAll(/'setContext', '(irisAnchor\.[A-Za-z]+)'/g)].map((m) => m[1]);
const whenText = JSON.stringify(pkg.contributes.menus);
for (const key of new Set(contextKeys)) {
  check(whenText.includes(key), `上下文键被菜单引用: ${key}`);
}

// ---- 6. media 资源 ----
for (const f of ['media/gutter.svg', 'media/iris-anchor@32.png', 'media/iris-anchor@256.png', 'media/browser.css', 'media/browser.js']) {
  check(fs.existsSync(path.join(root, f)), `资源存在: ${f}`);
}

if (failed) {
  console.log(`\n${failed} 项未通过`);
  process.exit(1);
}
console.log('\n全部通过');
