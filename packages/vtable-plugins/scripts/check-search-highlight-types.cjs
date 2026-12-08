// 从源码检查配套插件、引擎与搜索包，避免工作区旧 es 声明造成误判。
const path = require('node:path');
const repo = path.resolve(__dirname, '../../..');
const ts = require(path.join(repo, 'packages/vtable-plugins/node_modules/typescript'));
const file = path.join(repo, 'packages/vtable/tsconfig.json');
const parsed = ts.parseJsonConfigFileContent(
  ts.readConfigFile(file, ts.sys.readFile).config,
  ts.sys,
  path.dirname(file)
);
const options = {
  ...parsed.options,
  rootDir: repo,
  baseUrl: repo,
  typeRoots: [path.join(repo, 'packages/vtable/node_modules/@types')],
  noEmit: true,
  composite: false,
  incremental: false,
  paths: {
    '@visactor/vtable': ['packages/vtable/src/index.ts'],
    '@visactor/vtable/es/*': ['packages/vtable/src/*'],
    '@visactor/vtable/src/*': ['packages/vtable/src/*'],
    '@visactor/vtable-editors': ['packages/vtable-editors/src/index.ts'],
    '@visactor/vtable-search': ['packages/vtable-search/src/index.ts'],
    '@src/vrender': ['packages/vtable/src/vrender.ts'],
    '@src/*': ['packages/vtable/src/*'],
    '@vutils-extension': ['packages/vtable/src/vutil-extension-temp']
  }
};
const roots = [
  path.join(repo, 'packages/vtable-plugins/src/search-highlight.ts'),
  path.join(repo, 'packages/vtable/src/global.d.ts'),
  ...ts.sys.readDirectory(path.join(repo, 'packages/vtable-plugins/demo/search-highlight'), ['.ts']),
  ...ts.sys.readDirectory(path.join(repo, 'packages/vtable-search/src'), ['.ts', '.tsx'])
];
const program = ts.createProgram(roots, options);
const diagnostics = ts.getPreEmitDiagnostics(program);
console.log(
  ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => repo,
    getCanonicalFileName: f => f,
    getNewLine: () => '\n'
  }) || '插件、引擎及 search 源码映射类型检查通过'
);
process.exitCode = diagnostics.length ? 1 : 0;
