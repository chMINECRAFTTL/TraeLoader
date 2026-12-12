# TraeLoader — TRAE 插件注入管理器

类似 SnowLora 之于 QQNT：给 TRAE（Electron 应用）的主入口注入一个轻量 loader，
之后所有插件只需放进插件目录，TRAE 启动时自动生效，无需改动插件本身。

自带示例插件：**液态玻璃主题**（半透明 + 磨砂 backdrop-filter，参考 QQ 版 liuli-theme 的思路）。

## 原理

1. `manager` 把 `loader.cjs` 复制到 TRAE 的 `resources/app/traeloader/`，
   并将 `package.json` 的 `main` 改为指向 loader（原值备份在 `original-main.txt`，
   原 `package.json` 备份为 `package.json.traeloader.bak`）。
2. TRAE 启动时先执行 loader：注册 `web-contents-created` 钩子，
   在每个窗口加载完成后注入插件声明的 CSS / JS，然后 `require` TRAE 原本入口。
3. 插件存放在 `~/.traeloader/plugins/`，启用状态记录在 `~/.traeloader/settings.json`。
4. 开机时 `ensure` 会重新校验第 1 步（TRAE 更新会重置 `package.json`），必要时自动重注入。

## 使用（Windows）

> 需要本机装有 Node.js（nodejs.org）。请先完全退出 TRAE。

- 双击 `install.bat` —— 自动探测 TRAE 安装目录并注入，安装自带的液态玻璃主题，并开启开机自启动。
- 双击 `uninstall.bat` —— 完全还原 TRAE（同时关闭开机自启动）。

探测不到安装目录时手动指定：

```bat
install.bat --path "C:\Users\<你>\AppData\Local\Programs\TRAE\resources\app"
```

## 开机自启动

`install.bat` 默认已开启。登录系统后由 `manager.cjs ensure` 在后台静默执行：

1. **自修复**：检查 TRAE 的注入是否还在，若被 TRAE 自动更新覆盖，自动重新注入；
2. **启动 TRAE**：按记录的可执行文件路径拉起 TRAE（因此开机即可带插件使用）。

单独控制：

```bat
autostart-on.bat         :: 开启（默认开机同时启动 TRAE）
autostart-off.bat        :: 关闭
node src\manager.cjs autostart on --no-launch   :: 只修复注入，不启动 TRAE
node src\manager.cjs autostart status
node src\manager.cjs ensure                     :: 手动执行一次自检修复
```

启动项位置与日志：

| 平台 | 启动项 | 日志 |
| --- | --- | --- |
| Windows | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\TraeLoader.vbs` | `%USERPROFILE%\.traeloader\autostart.log` |
| macOS | `~/Library/LaunchAgents/com.traeloader.agent.plist` | `~/.traeloader/autostart.log` |
| Linux | `~/.config/autostart/traeloader.desktop` | `~/.traeloader/autostart.log` |

## 使用（macOS / Linux）

```bash
./install.sh
# 或
node src/manager.cjs inject --path "/Applications/TRAE.app/Contents/Resources/app"
node src/manager.cjs autostart on
```

## 常用命令

```bash
node src/manager.cjs status                      # 查看注入、自启动与插件状态
node src/manager.cjs autostart on|off|status     # 开机自启动
node src/manager.cjs ensure                      # 自检并修复注入（开机时自动调用）
node src/manager.cjs plugin list                 # 列出插件
node src/manager.cjs plugin install <目录或zip>  # 安装新插件
node src/manager.cjs plugin disable liquid-glass # 停用某插件
node src/manager.cjs plugin remove liquid-glass  # 删除插件
node src/manager.cjs restore                     # 卸载注入（并关闭自启动）
```

安装位置等状态记录在 `~/.traeloader/install.json`（`appDir`、`exe`、`launchTrae`）。

## 编写自己的插件

在 `~/.traeloader/plugins/<你的插件>/` 下放一个 `plugin.json`：

```json
{
  "id": "my-plugin",
  "name": "我的插件",
  "version": "1.0.0",
  "styles": ["style.css"],      // 注入到每个窗口的 CSS
  "scripts": ["inject.js"],     // 在渲染进程执行的 JS
  "main": "main.js"             // 可选：主进程入口，导出 (ctx) => {}
}
```

`main.js` 收到的 `ctx` 包含 `{ app, electron, plugin, dataDir }`，
可以做更深的定制（如修改窗口属性、注册 IPC）。

## 注意事项

- 注入修改的是 TRAE 安装目录内的文件，TRAE 自动更新后需要重新运行 `install.bat`。
- 如遇异常，运行 `uninstall.bat` / `restore` 即可完全还原。
- 若 TRAE 安装目录受系统保护（如装在 Program Files），请以管理员身份运行脚本。
