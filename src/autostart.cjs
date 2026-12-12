/**
 * autostart.cjs — TraeLoader 开机自启动
 *
 * 登录系统时运行 `manager.cjs ensure`，它做两件事：
 *   1. 检查 TRAE 的注入是否还在（TRAE 自动更新会覆盖 package.json），不在就自动重新注入
 *   2. 按配置启动 TRAE
 *
 * 各平台的注册方式：
 *   Windows — %APPDATA%\...\Startup\TraeLoader.vbs（隐藏窗口）
 *   macOS   — ~/Library/LaunchAgents/com.traeloader.agent.plist
 *   Linux   — ~/.config/autostart/traeloader.desktop
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const DATA_DIR = process.env.TRAELOADER_DIR || path.join(os.homedir(), '.traeloader');
const CONFIG_FILE = path.join(DATA_DIR, 'install.json');
const LOG_FILE = path.join(DATA_DIR, 'autostart.log');
const MANAGER = path.join(__dirname, 'manager.cjs');
const NODE = process.execPath;

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}

function readConfig() { return readJson(CONFIG_FILE, {}); }
function saveConfig(patch) { writeJson(CONFIG_FILE, Object.assign(readConfig(), patch)); }

function logLine(msg) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`);
  } catch (e) {}
}

// ---------- 启动项路径 ----------

function startupEntryPath() {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(base, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'TraeLoader.vbs');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.traeloader.agent.plist');
  }
  const cfgHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(cfgHome, 'autostart', 'traeloader.desktop');
}

// ---------- 生成启动项内容 ----------

function winScript() {
  const cmd = `"${NODE}" "${MANAGER}" ensure`;
  return [
    "' TraeLoader 开机自启动 —— 由 manager.cjs 生成，请勿手动修改",
    'Dim sh',
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run "${cmd.replace(/"/g, '""')}", 0, False`,
    '',
  ].join('\r\n');
}

function macPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.traeloader.agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE}</string>
    <string>${MANAGER}</string>
    <string>ensure</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${LOG_FILE}</string>
  <key>StandardErrorPath</key><string>${LOG_FILE}</string>
</dict>
</plist>
`;
}

function linuxDesktop() {
  return `[Desktop Entry]
Type=Application
Name=TraeLoader
Comment=TRAE 插件注入器（开机自动修复注入并启动 TRAE）
Exec="${NODE}" "${MANAGER}" ensure
Terminal=false
X-GNOME-Autostart-enabled=true
`;
}

// ---------- 启停 ----------

function enable() {
  const file = startupEntryPath();
  const content = process.platform === 'win32' ? winScript()
    : process.platform === 'darwin' ? macPlist() : linuxDesktop();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  saveConfig({ autostart: true });

  if (process.platform === 'darwin') {
    try {
      const p = spawn('launchctl', ['load', '-w', file], { stdio: 'ignore', detached: true });
      p.on('error', () => {});
      p.unref();
    } catch (e) {}
  }
  return file;
}

function disable() {
  const file = startupEntryPath();
  if (process.platform === 'darwin' && fs.existsSync(file)) {
    try {
      const p = spawn('launchctl', ['unload', '-w', file], { stdio: 'ignore', detached: true });
      p.on('error', () => {});
      p.unref();
    } catch (e) {}
  }
  let removed = false;
  if (fs.existsSync(file)) { fs.rmSync(file, { force: true }); removed = true; }
  saveConfig({ autostart: false });
  return { file, removed };
}

function isEnabled() {
  return fs.existsSync(startupEntryPath());
}

// ---------- 定位 TRAE 可执行文件 ----------

function findExecutable(appDir) {
  // appDir 形如 <安装根>/resources/app
  const root = path.resolve(appDir, '..', '..');
  if (process.platform === 'win32') {
    let files = [];
    try { files = fs.readdirSync(root); } catch (e) { return null; }
    const exes = files.filter((f) => f.toLowerCase().endsWith('.exe') &&
      !/unins|update|crash|setup|helper/i.test(f));
    const trae = exes.find((f) => /trae/i.test(f)) || exes[0];
    return trae ? path.join(root, trae) : null;
  }
  if (process.platform === 'darwin') {
    let cur = root;
    for (let i = 0; i < 6; i++) {
      if (cur.endsWith('.app')) return cur;
      cur = path.dirname(cur);
      if (cur === path.dirname(cur)) break;
    }
    return null;
  }
  let files = [];
  try { files = fs.readdirSync(root); } catch (e) { return null; }
  const bin = files.find((f) => /^trae/i.test(f));
  return bin ? path.join(root, bin) : null;
}

function launchTrae(exe) {
  if (!exe) { logLine('未找到 TRAE 可执行文件，跳过启动'); return false; }
  try {
    const p = process.platform === 'darwin'
      ? spawn('open', [exe], { stdio: 'ignore', detached: true })
      : spawn(exe, [], { stdio: 'ignore', detached: true, cwd: path.dirname(exe) });
    p.on('error', (e) => logLine('启动 TRAE 失败: ' + e.message));
    p.unref();
    logLine('已启动 TRAE: ' + exe);
    return true;
  } catch (e) {
    logLine('启动 TRAE 失败: ' + e.message);
    return false;
  }
}

module.exports = {
  startupEntryPath,
  enable,
  disable,
  isEnabled,
  readConfig,
  saveConfig,
  findExecutable,
  launchTrae,
  logLine,
  CONFIG_FILE,
  LOG_FILE,
};
