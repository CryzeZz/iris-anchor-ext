// 静态回归：不需要 VS Code 宿主。
// 1. package.json 里声明的每个命令都必须在 extension.ts 里注册；
// 2. panel.js 里 getElementById 的每个 id 都必须出现在 panel.ts 生成的 HTML 里；
// 3. media 下的图标文件必须存在（打包与运行都依赖）。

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

// ---- 1. 命令注册 ----
const pkg = JSON.parse(read('package.json'));
const extSrc = read('src/extension.ts');
for (const c of pkg.contributes.commands) {
  check(extSrc.includes(`'${c.command}'`), `命令已注册: ${c.command}`);
}
for (const view of pkg.contributes.views.irisAnchor) {
  check(extSrc.includes(`'${view.id}'`), `视图已注册: ${view.id}`);
}

// ---- 2. 面板元素 id ----
const panelSrc = read('src/panel.ts');
const panelJs = read('media/panel.js');
const htmlMatch = panelSrc.match(/return `<!DOCTYPE html>[\s\S]*?`;/);
check(htmlMatch !== null, 'panel.ts 中找到 HTML 模板');
if (htmlMatch) {
  const html = htmlMatch[0];
  const ids = [...panelJs.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  for (const id of new Set(ids)) {
    check(html.includes(`id="${id}"`), `面板元素存在: #${id}`);
  }
}

// ---- 3. 侧边栏元素 id ----
const sidebarIds = ['open', 'clear'];
for (const id of sidebarIds) {
  check(extSrc.includes(`getElementById('${id}')`) && extSrc.includes(`id="${id}"`), `侧边栏元素存在: #${id}`);
}

// ---- 4. media 资源 ----
for (const f of ['media/activity.svg', 'media/gutter.svg', 'media/icon-marketplace.png', 'media/panel.css', 'media/panel.js']) {
  check(fs.existsSync(path.join(root, f)), `资源存在: ${f}`);
}

// ---- 5. 上下文键与菜单 when 对齐 ----
const contextKeys = [...extSrc.matchAll(/'setContext', '(irisAnchor\.[A-Za-z]+)'/g)].map((m) => m[1]);
const whenText = JSON.stringify(pkg.contributes.menus);
for (const key of new Set(contextKeys)) {
  check(whenText.includes(key), `上下文键被菜单引用: ${key}`);
}

if (failed) {
  console.log(`\n${failed} 项未通过`);
  process.exit(1);
}
console.log('\n全部通过');
