/**
 * TraeLoader — TRAE 插件注入器
 *
 * 本文件由 manager 注入到 TRAE 安装目录的 resources/app/traeloader/ 下，
 * 并把 package.json 的 "main" 指向这里。它在 TRAE 真正的入口执行之前加载，
 * 负责：
 *   1. 读取 ~/.traeloader/plugins 下所有已启用插件
 *   2. 在每个窗口页面加载完成后注入插件声明的 CSS / JS
 *   3. 加载插件的主进程入口（可选，plugin.json 的 "main" 字段）
 *   4. 最后 require TRAE 原本的 main，保证 IDE 正常启动
 */
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');

const APP_ROOT = path.resolve(__dirname, '..'); // resources/app
const DATA_DIR = process.env.TRAELOADER_DIR || path.join(os.homedir(), '.traeloader');
const PLUGIN_DIR = path.join(DATA_DIR, 'plugins');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const LOG_PREFIX = '[TraeLoader]';

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function originalMain() {
  const v = fs.readFileSync(path.join(__dirname, 'original-main.txt'), 'utf8').trim();
  return path.resolve(APP_ROOT, v);
}

function enabledPlugins() {
  const settings = readJson(SETTINGS_FILE, { enabled: {} });
  const disabled = (settings.enabled && Object.entries(settings.enabled)
    .filter(([, v]) => v === false).map(([k]) => k)) || [];
  const out = [];
  let dirs = [];
  try {
    dirs = fs.readdirSync(PLUGIN_DIR);
  } catch (e) {
    return out;
  }
  for (const dir of dirs) {
    const pdir = path.join(PLUGIN_DIR, dir);
    const meta = readJson(path.join(pdir, 'plugin.json'), null);
    if (!meta || !meta.name) continue;
    const id = meta.id || dir;
    if (disabled.includes(id)) continue;
    out.push({ id, dir: pdir, meta });
  }
  return out;
}

function assetList(plugin, key) {
  const v = plugin.meta[key];
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]).map((f) => path.join(plugin.dir, f));
}

function injectInto(webContents, plugins) {
  if (webContents.isDestroyed()) return;
  for (const p of plugins) {
    for (const f of assetList(p, 'styles')) {
      try {
        webContents.insertCSS(fs.readFileSync(f, 'utf8'), { cssOrigin: 'user' });
      } catch (e) {
        console.error(LOG_PREFIX, '注入样式失败', f, e.message);
      }
    }
    for (const f of assetList(p, 'scripts')) {
      try {
        webContents.executeJavaScript(fs.readFileSync(f, 'utf8'), true);
      } catch (e) {
        console.error(LOG_PREFIX, '注入脚本失败', f, e.message);
      }
    }
  }
}

function init() {
  let electron;
  try {
    electron = require('electron');
  } catch (e) {
    console.error(LOG_PREFIX, '未找到 electron，跳过插件加载');
    return;
  }
  const app = electron.app;
  if (!app) return;

  // 主进程插件入口
  app.whenReady().then(() => {
    for (const p of enabledPlugins()) {
      if (!p.meta.main) continue;
      try {
        const mod = require(path.join(p.dir, p.meta.main));
        if (typeof mod === 'function') {
          mod({ app, electron, plugin: p, dataDir: DATA_DIR });
        }
      } catch (e) {
        console.error(LOG_PREFIX, '插件主进程入口失败:', p.id, e);
      }
    }
  });

  // 每个 webContents 加载完成后注入样式/脚本
  app.on('web-contents-created', (event, wc) => {
    wc.on('did-finish-load', () => injectInto(wc, enabledPlugins()));
  });
}

init();

// 交还控制权：加载 TRAE 原本的主入口
require(originalMain());
