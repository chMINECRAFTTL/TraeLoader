#!/usr/bin/env node
/**
 * TraeLoader Manager — TRAE 插件注入与管理系统
 *
 * 用法：
 *   node manager.cjs inject [--path <TRAE的resources/app目录>]   注入 loader 到 TRAE
 *   node manager.cjs restore [--path <...>]                      还原 TRAE（卸载注入）
 *   node manager.cjs status                                      查看注入状态
 *   node manager.cjs plugin install <插件目录|.zip>              安装插件
 *   node manager.cjs plugin list                                 列出插件
 *   node manager.cjs plugin enable|disable <插件id>              启用/停用插件
 *   node manager.cjs plugin remove <插件id>                      删除插件
 *
 * 插件数据目录：~/.traeloader（可用环境变量 TRAELOADER_DIR 覆盖）
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const DATA_DIR = process.env.TRAELOADER_DIR || path.join(os.homedir(), '.traeloader');
const PLUGIN_DIR = path.join(DATA_DIR, 'plugins');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const SRC_DIR = __dirname;
const LOADER_FILE = path.join(SRC_DIR, 'loader.cjs');
const autostart = require('./autostart.cjs');

// ---------- 工具 ----------

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}

function ensureDirs() {
  fs.mkdirSync(PLUGIN_DIR, { recursive: true });
  if (!fs.existsSync(SETTINGS_FILE)) writeJson(SETTINGS_FILE, { enabled: {} });
}

function log(...a) { console.log('[TraeLoader]', ...a); }
function fail(msg) { console.error('[TraeLoader] 错误：', msg); process.exit(1); }

// ---------- TRAE 安装目录探测 ----------

function isAppDir(d) {
  return d && fs.existsSync(path.join(d, 'package.json')) &&
    fs.existsSync(path.join(d, 'out'));
}

function candidateAppDirs() {
  const c = [];
  const push = (p) => { if (p) c.push(p); };
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA;
    const roaming = process.env.APPDATA;
    for (const base of [local, roaming, 'C:\\Program Files', 'C:\\Program Files (x86)']) {
      if (!base) continue;
      for (const sub of [path.join(base, 'Programs'), base]) {
        try {
          for (const d of fs.readdirSync(sub)) {
            if (/trae/i.test(d)) push(path.join(sub, d, 'resources', 'app'));
          }
        } catch (e) {}
      }
    }
  } else if (process.platform === 'darwin') {
    push('/Applications/TRAE.app/Contents/Resources/app');
    push('/Applications/Trae.app/Contents/Resources/app');
    push(path.join(os.homedir(), 'Applications/TRAE.app/Contents/Resources/app'));
  } else {
    push('/opt/TRAE/resources/app');
    push('/usr/share/trae/resources/app');
    push(path.join(os.homedir(), '.local/share/trae/resources/app'));
    push(path.join(os.homedir(), 'trae/resources/app'));
  }
  return c;
}

function detectAppDir(explicit) {
  if (explicit) {
    // 允许传 TRAE.exe 所在目录或 resources/app
    const direct = path.resolve(explicit);
    if (isAppDir(direct)) return direct;
    const nested = path.join(direct, 'resources', 'app');
    if (isAppDir(nested)) return nested;
    fail(`在 ${direct} 下找不到 TRAE 的 resources/app（需包含 package.json 与 out/）`);
  }
  const found = candidateAppDirs().filter(isAppDir);
  if (found.length === 0) {
    fail('未能自动定位 TRAE 安装目录，请用 --path 指定，例如：\n' +
      '  Windows: --path "C:\\Users\\<你>\\AppData\\Local\\Programs\\TRAE\\resources\\app"\n' +
      '  macOS:   --path "/Applications/TRAE.app/Contents/Resources/app"');
  }
  if (found.length > 1) log('发现多个候选安装目录，使用第一个：', found[0]);
  return found[0];
}

// ---------- inject / restore ----------

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--path' || a === '-p') args.path = argv[++i];
    else if (a === '--launch') args.launch = true;
    else if (a === '--no-launch') args.launch = false;
    else args._.push(a);
  }
  return args;
}

function inject(appDir) {
  const pkgFile = path.join(appDir, 'package.json');
  const pkg = readJson(pkgFile, null);
  if (!pkg || !pkg.main) fail(`${pkgFile} 不是有效的 TRAE package.json（缺少 main 字段）`);

  const loaderDir = path.join(appDir, 'traeloader');
  if (typeof pkg.main === 'string' && pkg.main.includes('traeloader')) {
    // 已注入：更新 loader 文件（升级场景）
    fs.copyFileSync(LOADER_FILE, path.join(loaderDir, 'loader.cjs'));
    log('已处于注入状态，loader 已更新。');
    if (!autostart.readConfig().appDir) {
      autostart.saveConfig({ appDir, exe: autostart.findExecutable(appDir) });
    }
    return;
  }

  fs.mkdirSync(loaderDir, { recursive: true });
  fs.copyFileSync(pkgFile, pkgFile + '.traeloader.bak');
  fs.copyFileSync(LOADER_FILE, path.join(loaderDir, 'loader.cjs'));
  fs.writeFileSync(path.join(loaderDir, 'original-main.txt'), pkg.main);

  pkg.main = './traeloader/loader.cjs';
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
  // 记录安装位置，供开机自启动时修复注入 / 启动 TRAE
  autostart.saveConfig({ appDir, exe: autostart.findExecutable(appDir) });
  log('注入成功！目录：', appDir);
  log('下次启动 TRAE 时插件将自动生效。');
}

function restore(appDir) {
  const pkgFile = path.join(appDir, 'package.json');
  const bak = pkgFile + '.traeloader.bak';
  const loaderDir = path.join(appDir, 'traeloader');
  if (fs.existsSync(bak)) {
    fs.copyFileSync(bak, pkgFile);
    fs.rmSync(bak, { force: true });
  } else {
    const pkg = readJson(pkgFile, null);
    if (!pkg) fail('找不到 package.json');
    fail('没有备份文件，无法确定原始入口。如已手动修改请勿重复操作。');
  }
  fs.rmSync(loaderDir, { recursive: true, force: true });
  if (autostart.isEnabled()) {
    autostart.disable();
    log('已同时关闭开机自启动（否则下次开机会重新注入）。');
  }
  log('已还原 TRAE，注入的 loader 已移除。');
}

// ---------- 开机自启动 ----------

function cmdAutostart(sub, opts) {
  const cfg = autostart.readConfig();
  if (sub === 'on') {
    // 未指定时默认：开机修复注入 + 自动启动 TRAE
    const launch = opts.launch !== false;
    let appDirResolved = cfg.appDir;
    if (!appDirResolved) {
      try { appDirResolved = detectAppDir(opts.path); } catch (e) { appDirResolved = null; }
    }
    if (!appDirResolved) fail('请先运行 inject，或用 --path 指定 TRAE 安装目录');
    if (!autostart.isEnabled() && !isInjected(appDirResolved)) {
      fail('TRAE 尚未注入，请先运行 inject');
    }
    autostart.saveConfig({
      appDir: appDirResolved,
      exe: cfg.exe || autostart.findExecutable(appDirResolved),
      launchTrae: launch,
    });
    const file = autostart.enable();
    log('已开启开机自启动：', file);
    log(launch ? '开机后将自动修复注入并启动 TRAE。' : '开机后将自动修复注入（不启动 TRAE，加 --launch 可一并启动）。');
  } else if (sub === 'off') {
    const r = autostart.disable();
    log(r.removed ? '已关闭开机自启动：' + r.file : '开机自启动本来就没有开启。');
  } else if (sub === 'status') {
    const c = autostart.readConfig();
    console.log('开机自启动:', autostart.isEnabled() ? '已开启 ✔' : '未开启 ✘');
    console.log('启动项路径:', autostart.startupEntryPath());
    console.log('开机启动 TRAE:', c.launchTrae === false ? '否' : '是');
    console.log('记录的可执行文件:', c.exe || '未记录');
    console.log('日志文件:', autostart.LOG_FILE);
  } else {
    fail('用法：autostart on [--no-launch|--launch] | autostart off | autostart status');
  }
}

function isInjected(appDir) {
  const pkg = readJson(path.join(appDir, 'package.json'), null);
  return !!pkg && typeof pkg.main === 'string' && pkg.main.includes('traeloader');
}

/** 登录系统时执行：修复注入 + 按需启动 TRAE */
function cmdEnsure() {
  const cfg = autostart.readConfig();
  let appDir = cfg.appDir;
  if (!appDir || !fs.existsSync(path.join(appDir, 'package.json'))) {
    try { appDir = detectAppDir(); } catch (e) { appDir = null; }
  }
  if (!appDir) {
    autostart.logLine('未找到 TRAE 安装目录，跳过本次检查');
    return;
  }
  if (!isInjected(appDir)) {
    try {
      inject(appDir);
      autostart.logLine('注入缺失（可能是 TRAE 更新导致），已自动重新注入：' + appDir);
    } catch (e) {
      autostart.logLine('自动重新注入失败：' + e.message);
    }
  } else {
    autostart.logLine('注入正常：' + appDir);
  }
  if (cfg.launchTrae !== false) {
    autostart.launchTrae(cfg.exe || autostart.findExecutable(appDir));
  }
}

function status(appDirArg) {
  ensureDirs();
  let appDir = null;
  try { appDir = detectAppDir(appDirArg); } catch (e) { appDir = null; }
  console.log('数据目录 :', DATA_DIR);
  if (appDir) {
    const pkg = readJson(path.join(appDir, 'package.json'), {});
    const injected = typeof pkg.main === 'string' && pkg.main.includes('traeloader');
    console.log('TRAE 目录:', appDir);
    console.log('注入状态 :', injected ? '已注入 ✔' : '未注入 ✘');
  } else {
    console.log('TRAE 目录: 未检测到（可用 --path 指定）');
  }
  const plugins = listPlugins();
  console.log('开机自启动:', autostart.isEnabled() ? '已开启 ✔' : '未开启 ✘');
  console.log('插件数量 :', plugins.length);
  for (const p of plugins) {
    console.log(`  - ${p.id.padEnd(20)} ${p.enabled ? '启用' : '停用'}  ${p.meta.name || ''}`);
  }
}

// ---------- 插件管理 ----------

function pluginId(dir) {
  const meta = readJson(path.join(dir, 'plugin.json'), null);
  return meta ? { id: meta.id || path.basename(dir), meta } : null;
}

function listPlugins() {
  ensureDirs();
  const settings = readJson(SETTINGS_FILE, { enabled: {} });
  const out = [];
  for (const d of fs.readdirSync(PLUGIN_DIR)) {
    const info = pluginId(path.join(PLUGIN_DIR, d));
    if (!info) continue;
    out.push({
      ...info,
      enabled: settings.enabled[info.id] !== false,
    });
  }
  return out;
}

function extractZip(zip, dest) {
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command',
      `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dest}' -Force`], { stdio: 'inherit' });
  } else {
    execFileSync('unzip', ['-o', zip, '-d', dest], { stdio: 'inherit' });
  }
}

function findPluginRoot(dir) {
  // 支持 zip 解出后多一层目录的情况
  if (fs.existsSync(path.join(dir, 'plugin.json'))) return dir;
  for (const d of fs.readdirSync(dir)) {
    const sub = path.join(dir, d);
    if (fs.statSync(sub).isDirectory() && fs.existsSync(path.join(sub, 'plugin.json'))) return sub;
  }
  return null;
}

function pluginInstall(src) {
  ensureDirs();
  if (!src) fail('请提供插件目录或 .zip 文件路径');
  let abs = path.resolve(src);
  let tmp = null;
  try {
    if (fs.statSync(abs).isFile() && abs.toLowerCase().endsWith('.zip')) {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'traeloader-'));
      extractZip(abs, tmp);
      abs = tmp;
    }
    const root = findPluginRoot(abs);
    if (!root) fail('源中未找到 plugin.json，不是有效的 TraeLoader 插件');
    const info = pluginId(root);
    const dest = path.join(PLUGIN_DIR, info.id);
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(root, dest, { recursive: true });
    log(`插件已安装：${info.meta.name || info.id} (id: ${info.id})`);
    log('如 TRAE 正在运行，请重启后生效。');
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function setEnabled(id, enabled) {
  ensureDirs();
  const settings = readJson(SETTINGS_FILE, { enabled: {} });
  settings.enabled[id] = enabled;
  writeJson(SETTINGS_FILE, settings);
  log(`插件 ${id} 已${enabled ? '启用' : '停用'}。重启 TRAE 后生效。`);
}

function pluginRemove(id) {
  const dest = path.join(PLUGIN_DIR, id);
  if (!fs.existsSync(dest)) fail(`插件不存在：${id}`);
  fs.rmSync(dest, { recursive: true, force: true });
  const settings = readJson(SETTINGS_FILE, { enabled: {} });
  delete settings.enabled[id];
  writeJson(SETTINGS_FILE, settings);
  log(`插件 ${id} 已删除。`);
}

// ---------- 入口 ----------

function help() {
  console.log(`TraeLoader Manager

命令：
  inject [--path <TRAE目录>]        注入插件加载器到 TRAE（自动探测安装目录）
  restore [--path <TRAE目录>]       还原 TRAE，移除注入
  status                            查看注入与插件状态
  autostart on [--no-launch]        开启开机自启动（默认同时启动 TRAE）
  autostart off                     关闭开机自启动
  autostart status                  查看开机自启动状态
  ensure                            自检并修复注入（供开机自启动调用）
  plugin install <目录|zip>         安装插件（如自带的液态玻璃主题）
  plugin list                       列出已安装插件
  plugin enable <id>                启用插件
  plugin disable <id>               停用插件
  plugin remove <id>                删除插件

数据目录：${DATA_DIR}`);
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  switch (cmd) {
    case 'inject': {
      ensureDirs();
      // 首次注入时自动带上自带的示例插件
      const bundled = path.join(SRC_DIR, '..', 'plugins', 'liquid-glass');
      if (fs.existsSync(bundled) && !fs.existsSync(path.join(PLUGIN_DIR, 'liquid-glass'))) {
        fs.cpSync(bundled, path.join(PLUGIN_DIR, 'liquid-glass'), { recursive: true });
        log('已自动安装自带插件：液态玻璃主题 (liquid-glass)');
      }
      inject(detectAppDir(args.path));
      break;
    }
    case 'restore':
      restore(detectAppDir(args.path));
      break;
    case 'status':
      status(args.path);
      break;
    case 'autostart':
      cmdAutostart(args._[0], args);
      break;
    case 'ensure':
      cmdEnsure();
      break;
    case 'plugin': {
      const sub = args._[0];
      const target = args._[1];
      if (sub === 'install') pluginInstall(target);
      else if (sub === 'list') for (const p of listPlugins())
        console.log(`${p.enabled ? '[启用]' : '[停用]'} ${p.id}  ${p.meta.name || ''} v${p.meta.version || '?'}`);
      else if (sub === 'enable') setEnabled(target, true);
      else if (sub === 'disable') setEnabled(target, false);
      else if (sub === 'remove') pluginRemove(target);
      else fail(`未知 plugin 子命令：${sub}`);
      break;
    }
    default:
      help();
  }
}

main();
