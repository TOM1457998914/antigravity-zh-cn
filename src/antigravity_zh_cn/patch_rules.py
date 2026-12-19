"""Literal anchors. Counts are part of the reviewed 2.42.0 patch contract."""

STRUCTURAL = {
    'customScheme': [
        ('const redirects_1 = require("./redirects");',
         'const redirects_1 = require("./redirects");\nconst swarmZh = require("./zh_cn_swarm");', 1),
        ('return (0, redirects_1.pluginResponse)(response, targetUrl, url);',
         'return (0, redirects_1.pluginResponse)(await swarmZh.localizeSwarmResponse(request, url, targetUrl, response), targetUrl, url);', 1),
    ],
    'menu': [
        ("    // Adds a \"New Window\" item", "    const file = menu.items.find((item) => item.label === 'File')?.submenu;\n    const help = menu.items.find((item) => item.label === 'Help')?.submenu;\n    // Adds a \"New Window\" item", 1),
        ("addItemToSubmenu(menu, 'File', 0,", 'file?.insert(0,', 1),
        ("addItemToSubmenu(menu, 'Help', 0,", 'help?.insert(0,', 1),
        ('''label: updater_1.MenuUpdateStep.CheckForUpdates,
                click: (menuItem) => {
                    const action = updater_1.updateActions[menuItem.label];
                    action?.();
                },''', '''label: (0, updater_1.getUpdateMenuLabel)(),
                enabled: (0, updater_1.isUpdateMenuActionEnabled)(),
                click: updater_1.dispatchUpdateMenuAction,''', 1),
        ('    // Re-apply the menu so the change takes effect.', '    localizeApplicationMenu(menu);\n    // Re-apply the menu so the change takes effect.', 1),
        ('void addWslConnectMenu(menu);', 'void addWslConnectMenu(menu, file);', 1),
        ('async function addWslConnectMenu(menu) {', 'async function addWslConnectMenu(menu, file) {', 1),
        ("addItemToSubmenu(menu, 'File', 1,", 'file?.insert(1,', 1),
        ("addItemToSubmenu(menu, 'File', 2,", 'file?.insert(2,', 1),
        ('''/**
 * Adds a menu item to a submenu of the main application menu.
 */
function addItemToSubmenu(appMenu, submenuLabel, position, item) {
    const submenuItem = appMenu.items.find((item) => item.label === submenuLabel);
    if (!submenuItem?.submenu) {
        return;
    }
    submenuItem.submenu.insert(position, item);
}''', '''const ZH_MENU_LABEL_BY_ROLE = new Map(Object.entries({
    about: '关于 Antigravity', close: '关闭窗口', quit: '退出 Antigravity',
    hide: '隐藏 Antigravity', hideothers: '隐藏其他应用', unhide: '显示所有应用',
    services: '服务', front: '全部置于前台', minimize: '最小化', zoom: '缩放窗口',
    togglefullscreen: '切换全屏', startspeaking: '开始朗读', stopspeaking: '停止朗读',
    undo: '撤销', redo: '重做', cut: '剪切', copy: '复制', paste: '粘贴',
    pasteandmatchstyle: '粘贴并匹配样式', delete: '删除', selectall: '全选',
    reload: '重新加载', forcereload: '忽略缓存并重新加载', toggledevtools: '切换开发者工具',
    resetzoom: '实际大小', zoomin: '放大', zoomout: '缩小',
}));
const ZH_MENU_LABEL_BY_TEXT = new Map(Object.entries({
    File: '文件', Edit: '编辑', View: '视图', Help: '帮助', Window: '窗口', Speech: '朗读',
    Undo: '撤销', Redo: '重做', Cut: '剪切', Copy: '复制', Paste: '粘贴',
    'Paste and Match Style': '粘贴并匹配样式', Delete: '删除', 'Select All': '全选',
    Reload: '重新加载', 'Force Reload': '忽略缓存并重新加载',
    'Actual Size': '实际大小', 'Zoom In': '放大', 'Zoom Out': '缩小',
    'Toggle Developer Tools': '切换开发者工具', 'Toggle Full Screen': '切换全屏',
}));
const ZH_MENU_LABEL_BY_ID = new Map(Object.entries({
    'hub-reset-zoom': '实际大小', 'hub-zoom-in': '放大', 'hub-zoom-in-equal': '放大',
    'hub-zoom-out': '缩小', 'hub-toggle-devtools': '切换开发者工具',
}));
function localizeApplicationMenu(menu) {
    for (const item of menu.items) {
        const label = ZH_MENU_LABEL_BY_ID.get(item.id) ??
            ZH_MENU_LABEL_BY_ROLE.get(item.role?.toLowerCase()) ??
            ZH_MENU_LABEL_BY_TEXT.get(item.label);
        if (label !== undefined) item.label = label;
        if (item.submenu) localizeApplicationMenu(item.submenu);
    }
}''', 1),
        ('label: item.label,\n        ...(item.accelerator', "label: ZH_MENU_LABEL_BY_ROLE.get(item.role?.toLowerCase()) ?? item.label,\n        ...(item.accelerator", 1),
    ],
    'updater': [
        ('exports.getLastState = getLastState;', '''exports.getUpdateMenuLabel = getUpdateMenuLabel;
exports.isUpdateMenuActionEnabled = isUpdateMenuActionEnabled;
exports.dispatchUpdateMenuAction = dispatchUpdateMenuAction;
exports.getLastState = getLastState;''', 1),
        ('"Check for Updates";', '"CheckForUpdates";', 1),
        ('"Checking for Updates...";', '"CheckingForUpdates";', 1),
        ('"Downloading Update...";', '"DownloadingUpdate";', 1),
        ('"Restart to Update";', '"RestartToUpdate";', 1),
        ('let installingUpdate = false;', '''const updateMenuLabels = {
    [MenuUpdateStep.CheckForUpdates]: '检查更新',
    [MenuUpdateStep.CheckingForUpdates]: '正在检查更新…',
    [MenuUpdateStep.DownloadingUpdate]: '正在下载更新…',
    [MenuUpdateStep.RestartToUpdate]: '重启以完成更新',
};
let currentUpdateMenuStep = MenuUpdateStep.CheckForUpdates;
function getUpdateMenuLabel() {
    return updateMenuLabels[currentUpdateMenuStep];
}
function isUpdateMenuActionEnabled() {
    return exports.updateActions[currentUpdateMenuStep] !== undefined;
}
function dispatchUpdateMenuAction() {
    exports.updateActions[currentUpdateMenuStep]?.();
}
let installingUpdate = false;''', 1),
        ('function updateMenuState(step) {', 'function updateMenuState(step) {\n    currentUpdateMenuStep = step;', 1),
        ('item.label = step;\n            item.enabled = exports.updateActions[step] !== undefined;',
         'item.label = getUpdateMenuLabel();\n            item.enabled = isUpdateMenuActionEnabled();', 1),
    ],
    'tray': [('''function formatRunningAgentsLabel(count) {
    return ((count > 0 ? `${count}` : 'No') +
        ' agent' +
        (count === 1 ? '' : 's') +
        ' running');
}''', '''function formatRunningAgentsLabel(count) {
    return count > 0 ? `有 ${count} 个智能体正在运行` : '没有智能体在运行';
}''', 1)],
    'utils': [
        ("const truncated = title.length > maxLength ? title.substring(0, maxLength) + '...' : title;",
         "const truncated = title.length > maxLength\n            ? title.slice(0, maxLength - 1).replace(/[\\uD800-\\uDBFF]$/, '') + '…'\n            : title;", 1),
    ],
    'ipcHandlers': [
        ('function buildContextMenuTemplate(items, onSelect) {', '''const ZH_CONTEXT_MENU_LABELS = new Map(Object.entries({
    Undo: '撤销', Redo: '重做', Cut: '剪切', Copy: '复制', Paste: '粘贴',
    'Paste and Match Style': '粘贴并匹配样式', 'Paste as Plain Text': '粘贴为纯文本',
    'Select All': '全选', Delete: '删除', Rename: '重命名', Open: '打开', Close: '关闭',
    Reload: '重新加载', 'Open Link': '打开链接', 'Open Link in New Tab': '在新标签页中打开链接',
    'Copy Link': '复制链接', 'Copy Link Address': '复制链接地址', 'Conversation Link': '对话链接',
    'Copy Image': '复制图片', 'Save Image As…': '图片另存为…',
    'Open in Browser': '在浏览器中打开', 'Copy Path': '复制路径',
    'Copy Relative Path': '复制相对路径', 'Show in Explorer': '在文件资源管理器中显示',
    'Reveal in Finder': '在 Finder 中显示', 'New File': '新建文件', 'New Folder': '新建文件夹',
    'Mute Tab': '将标签页静音', 'Unmute Tab': '取消标签页静音',
    'Close Tab': '关闭标签页', 'Close Other Tabs': '关闭其他标签页',
    'Inspect Element': '检查元素',
    'Open Link in External Browser': '在外部浏览器中打开链接',
    'Open Image in New Tab': '在新标签页中打开图片',
    'Copy Image Address': '复制图片地址', Comment: '批注', Quote: '引用',
    Back: '后退', Forward: '前进', 'Open in External Browser': '在外部浏览器中打开',
    'Save Image': '保存图片', 'Save Video': '保存视频',
    'Open in Tab': '在标签页中打开', 'Open in New Tab': '在新标签页中打开',
    'Edit Shortcut': '编辑快捷方式', 'Add Shortcut': '添加快捷方式', 'Remove Shortcut': '移除快捷方式',
    Reply: '回复', 'Send Message': '发送消息', 'Queue Message': '将消息加入队列', 'Send Immediately': '立即发送',
    'Keep Open': '保持打开', 'Pin Tab': '固定标签页', 'Unpin Tab': '取消固定标签页',
    'Close Tabs to the Left': '关闭左侧标签页', 'Close Tabs to the Right': '关闭右侧标签页',
    'Hide from Sidebar': '在侧边栏中隐藏', 'Hide Seasonal Touches': '隐藏节日装饰',
    Hide: '隐藏', 'Move Up': '上移', 'Move Down': '下移', 'Sort By': '排序方式', 'Manual Order': '手动排序',
}));
const ZH_CONTEXT_MENU_TARGETS = new Map(Object.entries({
    'External Browser': '外部浏览器', 'Default Browser': '默认浏览器',
    'Built-in Browser': '内置浏览器', 'Browser': '浏览器',
    'Default Terminal': '默认终端', 'System Terminal': '系统终端',
    'File Explorer': '文件资源管理器',
}));
function localizeContextMenuLabel(label) {
    if (typeof label !== 'string') return label ?? '';
    const exact = ZH_CONTEXT_MENU_LABELS.get(label);
    if (exact !== undefined) return exact;
    const open = label.startsWith('Open in ');
    let target = open ? label.slice(8) : label;
    const isDefault = target.endsWith(' (Default)');
    if (isDefault) target = target.slice(0, -10);
    if (!target || target.trim() !== target || /[\\r\\n]/.test(target)) return label;
    if (!open && !isDefault) return ZH_CONTEXT_MENU_TARGETS.get(target) ?? label;
    target = (ZH_CONTEXT_MENU_TARGETS.get(target) ?? target) + (isDefault ? '（默认）' : '');
    return open ? `在 ${target} 中打开` : target;
}
function buildContextMenuTemplate(items, onSelect) {''', 1),
        ("label: item.label ?? '',", "label: localizeContextMenuLabel(item.label),", 2),
    ],
    'preload': [
        ('// Not SSH windows: no built-in browser tabs; flag overrides are the laptop\'s.',
         '// The isolated zh-CN bootstrap is bundled below.\n// Not SSH windows: no built-in browser tabs; flag overrides are the laptop\'s.', 1),
        ("electron_1.ipcRenderer.invoke('notification:send', options)",
         "electron_1.ipcRenderer.invoke('notification:send', localizeHubNotification(options))", 1),
    ],
}

# (old anchor, Chinese replacement, exact count); helper uses one occurrence.
def once(*pairs):
    return [(old, new, 1) for old, new in pairs]


TRANSLATIONS = {
    'menu': once(("label: 'New Window'", "label: '新建窗口'"), ("label: 'Docs'", "label: '文档'"),
                 ("label: 'Connect to WSL'", "label: '连接到 WSL'"), ("label: 'Reopen Locally'", "label: '在本机重新打开'")),
    'updater': once(("title: 'Check for Updates'", "title: '检查更新'"), ("message: 'No updates available'", "message: '已是最新版本'"), ("buttons: ['OK']", "buttons: ['确定']")),
    'main': once(
        ("label: 'New Window'", "label: '新建窗口'"), ("label: 'No agents running'", "label: '没有智能体在运行'"),
        ('`Open ${electron_1.app.getName()}`', '`打开 ${electron_1.app.getName()}`'), ("label: 'Quit'", "label: '退出'"),
        ("buttons: ['Cancel', 'Quit']", "buttons: ['取消', '退出']"), ("title: 'Confirm Quit'", "title: '确认退出'"),
        ('Are you sure you want to quit?', '确定要退出吗？'), ('There may be agents or background tasks running.', '可能仍有智能体或后台任务正在运行。'),
        ('WSL distro not found', '找不到 WSL 发行版'), ('The WSL distro "${WSL_DISTRO}" is no longer installed.', 'WSL 发行版「${WSL_DISTRO}」已卸载。'),
        ('Antigravity opened on Windows instead.', 'Antigravity 已改为在 Windows 中打开。'),
        ("showErrorBox('Binary not found'", "showErrorBox('找不到语言服务器程序'"),
        (r'language_server binary not found at:\n${languageServer_1.LS_BINARY}\n\nPlease build set a valid location.',
         r'找不到 language_server 程序：\n${languageServer_1.LS_BINARY}\n\n请构建该程序或指定有效位置。'),
        ("showErrorBox('WSL setup failed'", "showErrorBox('WSL 初始化失败'"),
        (r'Failed to install the server into WSL distro "${WSL_DISTRO}":\n${err.message}', r'无法将服务器安装到 WSL 发行版「${WSL_DISTRO}」：\n${err.message}'),
        ("showErrorBox('Startup failed'", "showErrorBox('启动失败'")),
    'utils': once((' (WSL: ${', '（WSL：${'), ("getActiveWslDistro)()})`", "getActiveWslDistro)()}）`")),
    'ipcHandlers': once(("title: 'Open workspace'", "title: '打开工作区'"), ("title: 'Open workspaces'", "title: '打开多个工作区'"),
                        ("'Cannot open folder'", "'无法打开文件夹'"), ('Folder is on the Windows filesystem', '文件夹位于 Windows 文件系统'),
                        ("'Select Download Folder'", "'选择下载文件夹'")),
    'customWindowControls': once(("minimize: 'Minimize'", "minimize: '最小化'"), ("maximize: 'Maximize'", "maximize: '最大化'"), ("close: 'Close'", "close: '关闭'")),
    'provisionSplash': once(('Setting up WSL: ${escapeHtml(distro)}', '正在初始化 WSL：${escapeHtml(distro)}')),
    'wsl': once((r'Downloading the Antigravity binary\u2026', '正在下载 Antigravity 程序…'),
                (r'Installing into ${distro}\u2026', '正在安装到 ${distro}…'),
                ('This folder belongs to the WSL distro "${unc[1]}", but this window is connected to "${distro}".',
                 '此文件夹属于 WSL 发行版「${unc[1]}」，当前窗口连接的是「${distro}」。'),
                ('This folder is on the Windows filesystem. Accessing it from WSL (via /mnt) can be slow — for best performance keep projects inside the WSL filesystem.',
                 '此文件夹位于 Windows 文件系统。从 WSL 经由 /mnt 访问可能较慢，建议将项目保存在 WSL 文件系统中。'),
                ('This location cannot be opened in WSL: ${winPath}', '无法在 WSL 中打开此位置：${winPath}')),
    'deviceChooser': once(("'HID device'", "'HID 设备'"), ("'USB device'", "'USB 设备'"), ("serial: 'serial port'", "serial: '串行端口'"),
                          ('Connect a device', '连接设备'), ('${origin} wants to connect to a ${KIND_NOUNS[kind]}', '${origin} 请求连接${KIND_NOUNS[kind]}'),
                          ('Select a device:', '请选择设备：'), ('No compatible devices found.', '未找到兼容的设备。'),
                          ("), 'Cancel']", "), '取消']")) + [("'Unknown device'", "'未知设备'", 2)],
    'webauthn': once(('Choose a Passkey', '选择通行密钥'), ('`Account ${index + 1}`', '`账号 ${index + 1}`'),
                     ('`Sign in to ${rpLabel}`', '`登录 ${rpLabel}`'), ('Select a passkey account to continue:', '请选择要使用通行密钥登录的账号：'),
                     ("[...accountLabels, 'Cancel']", "[...accountLabels, '取消']")),
    'cablev2': once(("title: 'Passkeys'", "title: '通行密钥'"),
                   ('<title>Passkeys</title>', '<title>通行密钥</title>'), ('>Use your phone or tablet<', '>使用手机或平板电脑<'),
                   ('Scan this QR code with the camera on the device that has your passkey for ${safeRpId}', '请使用保存了 ${safeRpId} 通行密钥的设备扫描此二维码'),
                   ('Connecting to your device…', '正在连接您的设备…'), ('Verify on your device to continue…', '请在您的设备上完成验证…')),
    'qrEncoder': once(('aria-label="Passkey QR code"', 'aria-label="通行密钥二维码"')),
    'preload': once(("Couldn't connect to the SSH host. See the app log.", "无法连接 SSH 主机。请查看应用日志。")),
    'remote/sshBridge': once(('Enter an SSH host, for example "devbox" or "user@host".',
                              '请输入 SSH 主机，例如“devbox”或“user@host”。')),
    'webviewPopupSecurity': once(("buttons: ['OK']", "buttons: ['确定']"),
         ("insecure: 'Not secure'", "insecure: '不安全'"), ('⚠ Not secure', '⚠ 不安全'),
         ('Your connection to this site is not secure', '您与此网站的连接不安全'),
         ("'You should not enter any sensitive information on this site (for ' +\n        'example, passwords or credit cards), because it could be stolen by ' +\n        'attackers.'", "'请勿在此网站输入密码、信用卡号码等敏感信息，以免被攻击者窃取。'"),
         ('Connection is secure', '连接安全'),
         ("'Your information (for example, passwords or credit card numbers) is ' +\n            'private when it is sent to this site.'", "'发送到此网站的信息（如密码或信用卡号码）会受到保护。'"),
         ('Connection security information is not available for this page', '无法获取此页面的连接安全信息'),
         (" : 'unknown'", " : '未知'"), ('Certificate is valid', '证书有效'), ('Certificate details', '证书详细信息'),
         ('Error: ${state.certificateError}', '错误：${state.certificateError}'), ('Issued to: ${', '颁发给：${'), ('Issued by: ${', '颁发者：${'),
         ('Valid from: ${', '生效时间：${'), ('Valid until: ${', '到期时间：${'), ('Protocol: ${', '协议：${'),
         ("'This page'", "'此页面'"), ("label: 'Connection info…'", "label: '连接信息…'"), ("title: 'Connection info'", "title: '连接信息'"),
         ("{ role: 'cut', enabled", "{ role: 'cut', label: '剪切', enabled"), ("{ role: 'copy', enabled", "{ role: 'copy', label: '复制', enabled"),
         ("{ role: 'paste', enabled", "{ role: 'paste', label: '粘贴', enabled"), ("{ role: 'selectAll', enabled", "{ role: 'selectAll', label: '全选', enabled")),
    'ideInstall/wizardHtml': once(('<title>Welcome to Antigravity</title>', '<title>欢迎使用 Antigravity</title>'),
         ('Setting up…', '正在设置…'), ('Antigravity Icon', 'Antigravity 图标'), ('Welcome to the new Antigravity!', '欢迎使用全新的 Antigravity！'),
         ("Antigravity has been redesigned to put agents first with new capabilities. If you'd still like a code editor, you can download it as a separate app named <b>Antigravity IDE</b>.",
          '全新的 Antigravity 以智能体为核心，并带来了更多功能。如果您仍需要代码编辑器，可以单独下载 <b>Antigravity IDE</b>。'),
         ('Download the Antigravity IDE', '下载 Antigravity IDE'), ('Explore the new Antigravity', '体验全新的 Antigravity')),
    'computer/computerTray': once(('An agent needs your confirmation', '有智能体需要您确认'), ('An agent needs your permission', '有智能体需要您授权')),
    'computer/desktopTrayController': once(("needs_confirmation: 'Needs confirmation'", "needs_confirmation: '等待确认'"),
        ("needs_permission: 'Needs permission'", "needs_permission: '等待授权'"), ('"You\'re in control"', "'您正在控制'"),
        ("working: 'Working'", "working: '运行中'"), ("label: 'Review in Hub'", "label: '在主窗口查看'"),
        ("'Deny && Stop' : 'Stop'", "'拒绝并停止' : '停止'"), ("label: 'Stop all desktop agents'", "label: '停止所有桌面智能体'")) + [("'Agent'", "'智能体'", 2)],
    'computer/overlay': once(("return 'unnamed';", "return '未命名';"), ('return `Agent: ${label}`;', 'return `智能体：${label}`;')),
}

TRANSLATIONS.update({
    'remote/disconnectedPage': once(
        ("reconnect: 'Reconnect'", "reconnect: '重新连接'"), ("stop: 'Stop Server'", "stop: '停止服务器'"),
        ("close: 'Close'", "close: '关闭'"), ("'Restarting…'", "'正在重启…'"),
        ("'Reconnecting…'", "'正在重新连接…'"), (": 'Disconnected'", ": '连接已断开'"),
        ('Restarting the Antigravity server on ${host}…', '正在重启 ${host} 上的 Antigravity 服务器…'),
        ('Reconnecting to ${host}…', '正在重新连接 ${host}…'), ('Disconnected from ${host}', '与 ${host} 的连接已断开'),
        ('This window opens it again once it has started.', '服务器启动后，此窗口会重新连接。'),
        ('Its server on ${host} stopped, and its agents with it.', '${host} 上的服务器已停止，智能体也已停止。'),
        ('Agents keep running on ${host}.', '${host} 上的智能体仍在运行。'),
        ('Its agents on ${host} stopped with it.', '${host} 上的智能体已随服务器停止。'),
        ('Agents keep running on ${host} unless its server stopped.', '只要服务器未停止，智能体就会继续在 ${host} 上运行。'),
        ('<html lang="en">', '<html lang="zh-CN">')),
    'remote/sshConnection': once(
        ('Checking ${label}…', '正在检查 ${label}…'),
        ('Waiting for another window to finish installing on ${label}…', '正在等待另一窗口完成在 ${label} 上的安装…'),
        ('Replacing an invalid server binary on ${label}…', '正在替换 ${label} 上无效的服务器程序…'),
        ('Downloading the Antigravity server on ${label}…', '正在为 ${label} 下载 Antigravity 服务器…'),
        ('Installed the Antigravity server on ${label}.', '已在 ${label} 上安装 Antigravity 服务器。'),
        ('Starting the Antigravity server on ${label}…', '正在启动 ${label} 上的 Antigravity 服务器…'),
        ('Connecting to the running server on ${label}…', '正在连接 ${label} 上运行中的服务器…'),
        ('Restarting the Antigravity server on ${label}…', '正在重启 ${label} 上的 Antigravity 服务器…'),
        ('Checking whether another host still runs your Antigravity server…', '正在检查 Antigravity 服务器是否仍在另一台主机上运行…'),
        ('Moving the Antigravity server to ${label}…', '正在将 Antigravity 服务器迁移到 ${label}…')),
    'remote/sshPrompts': once(
        ("'Touch your security key'", "'请触摸您的安全密钥'"),
        ("['Current password', who]", "['当前密码', who]"), ("['New password', who]", "['新密码', who]"),
        ("['Confirm new password', who]", "['确认新密码', who]"), ("['Passphrase', baseName(key)]", "['密钥口令', baseName(key)]"),
        ('Connect to ${hostName(host)} anyway?', '仍要连接 ${hostName(host)} 吗？'),
        ("return 'Accept updated host keys?'", "return '接受更新后的主机密钥吗？'"),
        ("Add ${baseName(key.split(' (')[0])} to ssh-agent?", "要将 ${baseName(key.split(' (')[0])} 添加到 ssh-agent 吗？"),
        ('`Question from ${who}`', '`${who} 的验证提示`'), ('`Verification code for ${who}`', '`${who} 的验证码`'),
        ('`Password for ${who}`', '`${who} 的密码`'), ('`PIN for ${who}`', '`${who} 的 PIN`'), ('`Sign in to ${who}`', '`登录 ${who}`'),
        ('>Connecting to <span', '>正在连接 <span'), ('Asked again: your last answer may not have worked.', '系统再次要求输入，上一条回答可能无效。'),
        ("That's too long.</div>", '输入内容过长。</div>'), ('>Cancel</button>', '>取消</button>'), ('>Continue</button>', '>继续</button>'),
        ("['Yes', 'No'] : ['Cancel']", "['是', '否'] : ['取消']"), ('title: `SSH: ${label}`', 'title: `SSH：${label}`'),
        ('title: `SSH: ${text.label}`', 'title: `SSH：${text.label}`')),
    'remote/sshErrorText': once(
        ('Error code: ${err.code}', '错误代码：${err.code}'), ('${label} reported: ${text}', '${label} 报告：${text}'),
        ('The connection was closed before it finished.', '连接尚未完成就已关闭。'),
        ("Windows SSH hosts aren't supported yet.", '暂不支持 Windows SSH 主机。')) + [(r'\nLogs: ${logPath()}', r'\n日志：${logPath()}', 2)],
    'remote/sshArgs': once(
        ('Antigravity needs a Linux host on x64 or arm64 with glibc 2.26 or newer.', 'Antigravity 需要搭载 x64 或 arm64 架构且使用 glibc 2.26 或更高版本的 Linux 主机。'),
        ("Couldn't connect to the SSH host (${String(code)}).", '无法连接 SSH 主机（${String(code)}）。'),
        ('SSH authentication failed. Check your password, code or keys, then try again.', 'SSH 身份验证失败。请检查密码、验证码或密钥后重试。'),
        ('SSH authentication failed. Click Reconnect to sign in again.', 'SSH 身份验证失败。请点击「重新连接」再次登录。'),
        ("SSH authentication failed. Antigravity can't answer password or code prompts on Windows yet: set up key-based login with ssh-agent, then try again.", 'SSH 身份验证失败。Antigravity 在 Windows 上暂不支持密码或验证码提示。请先通过 ssh-agent 配置密钥登录，再重试。'),
        ("That SSH host isn't valid. Enter an alias from your SSH config or a host like user@host or user@host:2222.", 'SSH 主机无效。请输入 SSH 配置中的别名，或输入形如 user@host 或 user@host:2222 的地址。'),
        ("The host's SSH key is unknown or has changed. Save it with ssh in a terminal. If it changed, ask the host's owner first: the connection may be intercepted.", '此主机的 SSH 密钥未知或已更改。请在终端中使用 ssh 保存密钥。若密钥已更改，请先向主机所有者核实，连接可能被拦截。'),
        ("The host's SSH key has changed or isn't trusted. If it changed, ask the host's owner first: the connection may be intercepted.", '此主机的 SSH 密钥已更改或不受信任。若密钥已更改，请先向主机所有者核实，连接可能被拦截。'),
        ("Couldn't connect to the SSH host. Check its name, your network and ssh config (e.g. a ProxyCommand), and that ssh to it works in a terminal${prompts === 'no' ? ' without a prompt' : ''}.",
         "无法连接 SSH 主机。请检查主机名、网络和 SSH 配置（如 ProxyCommand），并确认终端中的 ssh 可以${prompts === 'no' ? '在没有交互提示的情况下' : ''}连接。"),
        ("SSH can't use your SSH config file. Fix the problem ssh reports, or choose another config file.", 'SSH 无法使用此配置文件。请修正 ssh 报告的问题，或选择其他配置文件。'),
        ('SSH port forwarding failed. Make sure the server allows TCP forwarding (AllowTcpForwarding) for your account, then try again.', 'SSH 端口转发失败。请确认服务器已为您的账号启用 TCP 转发（AllowTcpForwarding），然后重试。'),
        ("The SSH host isn't supported. ${exports.LINUX_HOST_NEEDED} Windows and macOS hosts aren't supported yet.", '不支持此 SSH 主机。${exports.LINUX_HOST_NEEDED} 暂不支持 Windows 和 macOS 主机。'),
        ('Another host that shares your home directory runs the Antigravity server. Connect to that host, or connect again and choose Take Over.', '另一台共享您主目录的主机正在运行 Antigravity 服务器。请连接该主机，或重新连接并选择「接管」。'),
        ("Couldn't install the Antigravity server on the SSH host. Make sure it has free disk space, and that it or this computer can download from the internet.", '无法在 SSH 主机上安装 Antigravity 服务器。请确认远端磁盘空间充足，且远端主机或本机可以从互联网下载。'),
        ('The Antigravity server failed to start on the SSH host. See its log in ~/${types_1.REMOTE_INSTALL_ROOT}/data on that host.', 'SSH 主机上的 Antigravity 服务器启动失败。请查看该主机上 ~/${types_1.REMOTE_INSTALL_ROOT}/data 中的日志。'),
        ("return 'The remote server is out of date. Reconnect to restart and update it.'",
         "return '远程服务器版本过旧。请重新连接以重启并更新服务器。'"),
        ('The Antigravity server on the SSH host stopped. Reconnect to start it again.', 'SSH 主机上的 Antigravity 服务器已停止。请重新连接以启动服务器。'),
        ('The SSH connection closed. Check your network connection, then reconnect.', 'SSH 连接已关闭。请检查网络连接后重连。'),
        ('The connection was cancelled.', '连接已取消。'),
        ("Couldn't connect to the SSH host. Try ssh to it in a terminal, and see the Antigravity log for details.", '无法连接 SSH 主机。请在终端中尝试使用 ssh 连接，并查看 Antigravity 日志了解详情。')),
    'remote/signInCallback': once(
        ("'the SSH host'", "'SSH 主机'"), ('You have successfully authenticated.', '身份验证成功。'),
        ('You can close this tab and return to Antigravity.', '您可以关闭此标签页并返回 Antigravity。'),
        ("Antigravity couldn't reach ${host} to finish signing in. ", 'Antigravity 无法连接 ${host} 以完成登录。'),
        ("This sign-in came back from another server than the sign-in page you ' +\n        `agreed to, so Antigravity didn't pass it on to ${host}.",
         "返回登录结果的服务器与您确认的登录页面不一致。' +\n        `Antigravity 未将登录结果转发给 ${host}。"),
        ("Antigravity on ${host} couldn't finish signing in (HTTP ${status}). ", '${host} 上的 Antigravity 无法完成登录（HTTP ${status}）。')) +
        [("Sign-in didn't finish", '登录未完成', 3), ('Sign in again from Antigravity.', '请从 Antigravity 重新登录。', 2)],
    'remote/remoteManager': once(
        ("`${entry.label} didn't answer after this computer woke up.`", '`此电脑唤醒后，${entry.label} 未响应。`'),
        ('Choose an SSH config file', '选择 SSH 配置文件'), ("${name} can't be the SSH config file", '无法将 ${name} 用作 SSH 配置文件'),
        ('Choose another SSH config file', '选择其他 SSH 配置文件'), ("['Choose Another File…', 'Cancel']", "['选择其他文件…', '取消']"),
        ('${entry.label} is still running an older Antigravity server (${(0, types_1.sanitizeRemoteText)(running.version, 64)}) instead of ${sshSession.expectedVersion}.',
         '${entry.label} 仍在运行旧版 Antigravity 服务器（${(0, types_1.sanitizeRemoteText)(running.version, 64)}），预期版本为 ${sshSession.expectedVersion}。'),
        ("title: 'SSH connection failed'", "title: 'SSH 连接失败'"), ('titleSuffix: ` (SSH: ${label})`', 'titleSuffix: `（SSH：${label}）`'),
        ("['Stop Server', 'Cancel']", "['停止服务器', '取消']"), ('Stop the Antigravity server on ${entry.label}?', '要停止 ${entry.label} 上的 Antigravity 服务器吗？'),
        ('Agents running on this host will stop and its window will close. ', '此主机上运行的智能体将停止，窗口也会关闭。'),
        ('The server starts again the next time you connect.', '下次连接时服务器会重新启动。'),
        ('Not connected to ${label}', '当前未连接 ${label}'), ('Reconnect first, then stop its server.', '请先重新连接，再停止服务器。'),
        ('''['Allow', "Don't Allow"]''', "['允许', '不允许']"), ("title: 'Microphone access'", "title: '麦克风访问权限'"),
        ('Allow ${label} to use your microphone?', '要允许 ${label} 使用您的麦克风吗？'),
        ('The page in this window comes from ${label}. If you allow it, that ', '此窗口中的页面来自 ${label}。授权后，'),
        ("['Sign In', 'Cancel']", "['登录', '取消']"), ('Sign in to your organization for ${entry.label}?', '要为 ${entry.label} 登录您的组织账号吗？'),
        ('Continue only if you just chose to sign in with your organization ', '仅当您刚刚在此窗口选择使用组织账号登录时才继续。'),
        ('in this window. ${entry.label} will get access to your ', '${entry.label} 将可访问您的'),
        ("organization's Google Cloud account.", '组织 Google Cloud 账号。'),
        ('Workforce pool: ${names[1]}  Provider: ${names[2]}', 'Workforce 身份池：${names[1]}  提供方：${names[2]}'),
        ('Identity provider: ${provider}', '身份提供方：${provider}'),
        ("['Continue', 'Cancel']", "['继续', '取消']"), ('Finish this sign-in on ${entry.label}?', '要在 ${entry.label} 上完成此次登录吗？'),
        ('Continue only if you just chose to sign in from the ${entry.label} ', '仅当您刚刚从 ${entry.label} 的窗口发起登录时才继续。'),
        ('window. Your browser opens the sign-in page; once you sign in, ', '浏览器会打开登录页面。登录后，'),
        ('${entry.label} gets access to that account.', '${entry.label} 将获得该账号的访问权限。'),
        ('Sign-in page: ${', '登录页面：${'), ("['Take Over', 'Cancel']", "['接管', '取消']"),
        ('Shared home directory', '共享主目录'),
        ("This window's Antigravity server runs on ${host}, another machine that shares your home directory.", '此窗口的 Antigravity 服务器运行在与当前主机共享主目录的 ${host} 上。'),
        ('Your Antigravity server runs on ${host}, another machine that shares your home directory.', '您的 Antigravity 服务器运行在共享主目录的另一台主机 ${host} 上。'),
        ('${host}, another machine that shares your home directory, started your Antigravity server.', '共享主目录的另一台主机 ${host} 启动了您的 Antigravity 服务器。'),
        ('${label} reached ${here} this time. Cancel and reconnect to try again for ${host}, or take over to stop the server on ${host}, and its agents, and run it on ${here} instead.', '${label} 此次连接到了 ${here}。您可以取消并重试连接 ${host}，或接管，在 ${host} 停止服务器及其智能体并改在 ${here} 运行。'),
        ('${label} reached ${here}. Take over to stop the server on ${host}, and its agents, and run it on ${here} instead. To keep it running, connect to ${host}.', '${label} 已连接到 ${here}。接管会停止 ${host} 上的服务器及其智能体，改在 ${here} 运行。如需保留现有服务器，请连接 ${host}。'),
        ('${label} reached ${here}. Take over only if that server no longer runs, for example if ${host} was shut down or replaced: if it still runs, both servers would write the same files. To check, connect to ${host}.', '${label} 已连接到 ${here}。请仅在原服务器已停止时接管，例如 ${host} 已关机或已被替换。如果原服务器仍在运行，两台服务器会写入同一批文件。请连接 ${host} 核实。'),
    ) + [("title: 'Stop SSH server'", "title: '停止 SSH 服务器'", 2), ("title: 'Sign in'", "title: '登录'", 2)],
    'languageServer': once(
        ('Timeout: language server did not report its port within ${LS_STARTUP_TIMEOUT_MS / 1000}s', '启动超时：语言服务器未在 ${LS_STARTUP_TIMEOUT_MS / 1000} 秒内报告端口'),
        ('Language server exited unexpectedly (code=${code}, signal=${signal})', '语言服务器意外退出（code=${code}, signal=${signal}）'),
        ('Language server crashed ${MAX_RESTARTS} times in a row. Giving up.', '语言服务器已连续崩溃 ${MAX_RESTARTS} 次，已停止尝试重启。'),
        ('Language server startup aborted during shutdown', '应用正在退出，已取消启动语言服务器')),
    'ideInstall/wizard': once(('Background download/install failed: ${err}', '后台下载或安装失败：${err}')),
    'ideInstall/service': once(('Downloading IDE from ${downloadUrl}…', '正在从 ${downloadUrl} 下载 IDE…'),
        ('Installing IDE to ${installPath}…', '正在将 IDE 安装到 ${installPath}…'), ('Copying user data…', '正在复制用户数据…')),
})


TRANSLATIONS['remote/remoteManager'] += once(
    ("host can use this computer's microphone for voice whenever one of ", '只要该主机的任一窗口处于打开状态，它就可以使用本机麦克风进行语音交互。'),
    ('its windows is open. Antigravity asks again after you quit it.', '重新启动 Antigravity 后会再次询问。'),
)
TRANSLATIONS['remote/sshPrompts'] += once(
    ("Trust ${hostName(host.split(' (')[0])}?", "要信任 ${hostName(host.split(' (')[0])} 吗？"),
    ('${asked[0]} for ${hostPromptsMarked ? asked[1] : label}', '${hostPromptsMarked ? asked[1] : label}的${asked[0]}'),
)

TRANSLATIONS['cablev2'] += once(('>Passkeys</h1>', '>通行密钥</h1>'), ('>Cancel</button>', '>取消</button>'),
    ('<html lang="en">', '<html lang="zh-CN">'))
TRANSLATIONS['ideInstall/wizardHtml'] += once(('<html lang="en">', '<html lang="zh-CN">'))
TRANSLATIONS['remote/signInCallback'] += once(('<html lang="en">', '<html lang="zh-CN">'))
TRANSLATIONS['remote/sshPrompts'] += once(('<html lang="en"', '<html lang="zh-CN"'))
TRANSLATIONS['provisionSplash'] += once(('<html>', '<html lang="zh-CN">'))
TRANSLATIONS['loadingOverlay'] = once(('<html>', '<html lang="zh-CN">'))

TRANSLATIONS['remote/sshConnection'] += once(
    ("exports.PROMPT_CANCELLED = 'Sign-in cancelled.'", "exports.PROMPT_CANCELLED = '登录已取消。'"),
    ('Timed out connecting to ${this.label}.', '连接 ${this.label} 超时。'),
    ('The Antigravity server on ${this.label} has no HTTP port to stop it through.', '${this.label} 上的 Antigravity 服务器没有可用于发送停止请求的 HTTP 端口。'),
    ('The Antigravity server on ${this.label} refused to stop (HTTP ${status}).', '${this.label} 上的 Antigravity 服务器拒绝停止（HTTP ${status}）。'),
    ('Could not confirm that the Antigravity server on ${this.label} stopped', '无法确认 ${this.label} 上的 Antigravity 服务器是否已停止'),
    ("The Antigravity server on ${this.label} didn't give this window a sign-in token (${why}).", '${this.label} 上的 Antigravity 服务器未向此窗口提供登录令牌（${why}）。'),
    ('Could not run "${sshBin}". Install OpenSSH or set ANTIGRAVITY_SSH_BIN.', '无法运行「${sshBin}」。请安装 OpenSSH 或设置 ANTIGRAVITY_SSH_BIN。'),
    ('Could not run ssh: ${err.message}', '无法运行 ssh：${err.message}'),
    ('ssh could not listen on its SOCKS port ${this.socksPort}.', 'ssh 无法监听 SOCKS 端口 ${this.socksPort}。'),
    ('Neither ${this.label} nor this computer could download the Antigravity server: ${errorMessage(err)}', '${this.label} 和本机均无法下载 Antigravity 服务器：${errorMessage(err)}'),
    ('The SSH server does not allow port forwarding (AllowTcpForwarding).', 'SSH 服务器不允许端口转发（AllowTcpForwarding）。'),
    ('The Antigravity server on ${this.label} did not respond through the SSH tunnel', '${this.label} 上的 Antigravity 服务器未通过 SSH 隧道响应'),
    ("${this.label} asked to open a sign-in at ${origin} that can't finish on that host, so it was not opened.", '${this.label} 请求在 ${origin} 登录。由于登录无法在该主机完成，未打开登录页面。'),
) + [("'Connection cancelled.'", "'连接已取消。'", 8), ("'Not connected.'", "'未连接。'", 3)]


# The native zoom rows replace Electron roles with our own action handlers.
TRANSLATIONS['menu'] += once(
    ("label: item.label || 'Actual Size'", "label: '实际大小'"),
    ("label: item.label || 'Zoom In'", "label: '放大'"),
    ("label: 'Zoom In'", "label: '放大'"),
    ("label: item.label || 'Zoom Out'", "label: '缩小'"),
)

# Translate the display fields here so sshConfigHosts can keep returning its
# original diagnostics to other consumers.
TRANSLATIONS['remote/remoteManager'] += once((
    "message: `${name} ${problem.what}`,\n                    detail: `${problem.why[0].toUpperCase()}${problem.why.slice(1)}. ${problem.fix}`,",
    """message: `${name} ${new Map([
                        ["isn't an SSH config file", '不是 SSH 配置文件'],
                        ["is saved in a way ssh can't read", '的保存格式无法被 SSH 读取'],
                    ]).get(problem.what) ?? problem.what}`,
                    detail: (new Map([
                        ["it's a binary file", '这是一个二进制文件。'],
                        ['it holds a key or certificate', '该文件包含密钥或证书。'],
                        ['it holds SSH public keys, like a .pub or authorized_keys file', '该文件包含 SSH 公钥，例如 .pub 或 authorized_keys 文件。'],
                        ['it lists SSH host keys, like known_hosts', '该文件列出了 SSH 主机密钥，例如 known_hosts 文件。'],
                        ['it starts with a byte-order mark', '该文件以字节顺序标记开头。'],
                        ["it's saved as UTF-16", '该文件使用 UTF-16 编码。'],
                    ]).get(problem.why) ?? `${problem.why[0].toUpperCase()}${problem.why.slice(1)}. `) + (new Map([
                        ['Choose a file of ssh settings, such as ~/.ssh/config.', '请选择 SSH 配置文件，例如 ~/.ssh/config。'],
                        ['Save it as UTF-8 without a byte-order mark.', '请将文件保存为无字节顺序标记的 UTF-8 编码。'],
                    ]).get(problem.fix) ?? problem.fix),""",
))

TRANSLATIONS['webviewBrowser'] = once(
    ("buttons: ['Allow', 'Block'],\n                defaultId: 1,\n                cancelId: 1,",
     "buttons: ['允许', '阻止'],\n                defaultId: 1,\n                cancelId: 1,"),
    ("title: 'Clipboard access'", "title: '访问剪贴板'"),
    ('message: `${origin} wants to read your clipboard.`', 'message: `${origin} 想读取你的剪贴板。`'),
    ("detail: 'Only allow clipboard access if you expect this site to paste text or data.'",
     "detail: '仅当你希望此网站粘贴文本或数据时，才允许它访问剪贴板。'"),
)
