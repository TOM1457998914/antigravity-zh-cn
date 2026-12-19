'use strict';
// Trusted runner. The tested modules see only VM globals and explicit mocks.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const silent = { log() {}, info() {}, warn() {}, error() {} };

function load(name, allowed = {}, privateNames = []) {
    const module = { exports: {} };
    const context = vm.createContext({ module, exports: module.exports, console: silent,
        process: Object.freeze({ platform: 'win32', arch: 'x64', env: Object.freeze({}), argv: [] }),
        __dirname: '/fixture', URL, Buffer, TextEncoder, setTimeout() {}, setInterval() {}, clearInterval() {},
        require(id) {
            if (!Object.hasOwn(allowed, id)) throw new Error(`Missing explicit mock for ${id} in ${name}`);
            return allowed[id];
        },
    }, { codeGeneration: { strings: false, wasm: false } });
    const extra = privateNames.length ? `\nObject.assign(module.exports, { ${privateNames.join(', ')} });` : '';
    new vm.Script(input.sources[`dist/${name}.js`] + extra, { filename: name }).runInContext(context, { timeout: 3000 });
    return module.exports;
}

class MenuItem {
    constructor(item) {
        this.enabled = true;
        this.visible = true;
        Object.assign(this, item);
        if (Array.isArray(item.submenu)) this.submenu = new Menu(item.submenu);
    }
}
class Menu {
    constructor(items) {
        this.items = items.map(item => item instanceof MenuItem ? item : new MenuItem(item));
        this.commandsMap = {};
    }
    static buildFromTemplate(items) { return new Menu(items); }
    static getApplicationMenu() { return Menu.applied; }
    static setApplicationMenu(menu) { Menu.applied = menu; }
    clear() {}
    insert(i, item) { this.items.splice(i, 0, item); }
    getMenuItemById(id) {
        for (const item of this.items) {
            if (item.id === id) return item;
            const found = item.submenu?.getMenuItemById(id);
            if (found) return found;
        }
    }
}

async function testMenu() {
    let checked = 0;
    let installed = 0;
    let copied = 0;
    const dialogs = [];
    const autoUpdater = new EventEmitter();
    autoUpdater.checkForUpdates = async () => { checked++; };
    autoUpdater.quitAndInstall = (...args) => { assert.deepEqual(args, [false, true]); installed++; };
    const electron = {
        Menu, MenuItem,
        app: { isPackaged: true, getVersion: () => '2.42.0' },
        dialog: { showMessageBox(...options) { dialogs.push(options.at(-1)); } },
        webContents: { getFocusedWebContents: () => ({ copy() { copied++; } }) },
    };
    const utils = { isMacOS: () => true, getHubWindows: () => [], getFocusedHubWindow: () => undefined };
    const updater = load('updater', {
        electron, 'electron-updater': { autoUpdater }, path, './types': { UpdateState: {
            Idle: 'idle', CheckingForUpdates: 'checking', AvailableForDownload: 'available',
            Downloading: 'downloading', Ready: 'ready',
        } }, child_process: {}, './utils': utils,
        './services/settingsService': { SettingKey: { AUTO_CHECK_FOR_UPDATES: 'auto' } },
    });
    let releaseDistros;
    const distros = new Promise(resolve => { releaseDistros = resolve; });
    const menu = load('menu', { electron, path, './authBootstrap': {}, './constants': {}, './utils': utils,
        './updater': updater, './wsl': {
            isWslAvailable: () => true, listWslDistros: () => distros, getActiveWslDistro: () => 'Debian',
        }, './debugConsole': { isDebugConsoleEnabled: () => true, configureDebugConsoleMenu() {} }, './hubZoom': {} });
    Menu.setApplicationMenu(new Menu([
        { label: 'Antigravity', submenu: [{ role: 'about' }] }, { label: 'File', submenu: [] },
        { label: 'Edit', submenu: [{ role: 'copy', label: 'Copy', accelerator: 'CmdOrCtrl+C' }] },
        { label: 'View', submenu: [{ role: 'zoomin', label: 'Zoom In' }, { role: 'toggledevtools' }] },
        { label: 'Help', submenu: [] },
    ]));
    menu.setupApplicationMenu('https://localhost.invalid');
    const app = Menu.getApplicationMenu();
    assert.deepEqual(app.items.map(i => i.label), ['Antigravity', '文件', '编辑', '视图', '帮助']);
    assert.equal(app.items[1].submenu.items[0].label, '新建窗口');
    assert.equal(app.items[4].submenu.items[0].label, '文档');
    const copy = app.items[2].submenu.items[0];
    assert.equal(copy.label, '复制');
    assert.equal(copy.accelerator, 'CmdOrCtrl+C');
    copy.click();
    assert.equal(copied, 1);
    assert.equal(app.getMenuItemById('hub-zoom-in-equal').visible, false);
    assert.equal(app.getMenuItemById('hub-zoom-in').label, '放大');
    releaseDistros([{ name: 'Debian' }]);
    await new Promise(resolve => setImmediate(resolve));
    const file = app.items[1].submenu;
    assert.equal(file.items[1].label, '连接到 WSL');
    assert.equal(file.items[1].submenu.items[0].label, 'Debian');
    assert.equal(file.items[2].label, '在本机重新打开');

    updater.initAutoUpdater(false, { onSettingChanged() {} });
    const action = app.getMenuItemById('check-for-updates');
    assert.equal(action.label, '检查更新');
    action.label = 'any text';
    action.click(action);
    assert.equal(checked, 1);
    autoUpdater.emit('checking-for-update');
    assert.equal(action.label, '正在检查更新…');
    assert.equal(action.enabled, false);
    action.click(action);
    assert.equal(checked, 1);
    autoUpdater.emit('update-not-available', { version: '2.42.0' });
    assert.equal(action.enabled, true);
    assert.equal(dialogs[0].message, '已是最新版本');
    assert.equal(dialogs[0].buttons[0], '确定');
    action.click(action);
    assert.equal(checked, 2);
    autoUpdater.emit('update-available', { version: 'next' });
    autoUpdater.emit('download-progress');
    assert.equal(action.label, '正在下载更新…');
    assert.equal(action.enabled, false);
    autoUpdater.emit('update-downloaded', { version: 'next' });
    assert.equal(action.label, '重启以完成更新');
    assert.equal(action.enabled, true);
    action.label = '检查更新';
    action.click(action);
    assert.equal(installed, 1);
    assert.equal(checked, 2);
}

function testTray() {
    let tray;
    class Tray {
        constructor() { tray = this; }
        setToolTip() {}
        setContextMenu(menu) { this.menu = menu; }
    }
    const api = load('tray', { path, './utils': { isMacOS: () => false, getAppIconPath: () => 'icon.png' }, electron: {
        Menu, MenuItem, Tray, nativeImage: { createFromPath() {} }, app: { getName: () => 'Antigravity' },
    } });
    const controller = load('computer/desktopTrayController', {});
    const template = controller.trayMenuTemplate([], { stopAll() {} });
    assert.equal(template[0].label, '停止所有桌面智能体');
    assert.equal(template[0].id, 'computer-stop-all');
    api.createTray([{ id: 'running-agents', label: 'initial' }]);
    for (const [count, label] of [[0, '没有智能体在运行'], [1, '有 1 个智能体正在运行'], [2, '有 2 个智能体正在运行']]) {
        api.updateTrayAgentCount(count);
        assert.equal(tray.menu.getMenuItemById('running-agents').label, label);
    }
}

function testSSH() {
    const stubs = ['child_process', 'crypto', 'fs', 'net', 'stream', 'stream/promises', 'zlib', '../redirects',
        './bootstrapScript', './bootstrapProtocol', './localNetwork', './pausableTimeout', './privateDir',
        './remoteLsArgs', './signInCallback', './signInUrls', './sshArgs', './sshAskpass', './sshConfigHosts',
        './sshDestination', './remoteSidecars', './types'];
    const { describeStatus } = load('remote/sshConnection', { ...Object.fromEntries(stubs.map(id => [id, {}])),
        events: { EventEmitter }, path });
    const statuses = {
        checking: '正在检查 devbox…', waiting: '正在等待另一窗口完成在 devbox 上的安装…',
        'invalid binary removed': '正在替换 devbox 上无效的服务器程序…', downloading: '正在为 devbox 下载 Antigravity 服务器…',
        installed: '已在 devbox 上安装 Antigravity 服务器。', starting: '正在启动 devbox 上的 Antigravity 服务器…',
        attached: '正在连接 devbox 上运行中的服务器…', replacing: '正在重启 devbox 上的 Antigravity 服务器…',
        'checking other host': '正在检查 Antigravity 服务器是否仍在另一台主机上运行…',
        'taking over': '正在将 Antigravity 服务器迁移到 devbox…',
    };
    for (const [key, value] of Object.entries(statuses)) assert.equal(describeStatus(key, 'devbox'), value);
    assert.equal(describeStatus('unrecognized', 'devbox'), undefined);
}

function testSSHErrors() {
    const { describeRemoteError: explain, LINUX_HOST_NEEDED } = load('remote/sshArgs', {
        path, './sshDestination': {}, './types': { REMOTE_INSTALL_ROOT: '.fixture-server' },
    });
    const linux = 'Antigravity 需要搭载 x64 或 arm64 架构且使用 glibc 2.26 或更高版本的 Linux 主机。';
    assert.equal(LINUX_HOST_NEEDED, linux);
    for (const [code, expected] of Object.entries({
        INVALID_DESTINATION: 'SSH 主机无效。请输入 SSH 配置中的别名，或输入形如 user@host 或 user@host:2222 的地址。',
        SSH_CONFIG_INVALID: 'SSH 无法使用此配置文件。请修正 ssh 报告的问题，或选择其他配置文件。',
        FORWARDING_PROHIBITED: 'SSH 端口转发失败。请确认服务器已为您的账号启用 TCP 转发（AllowTcpForwarding），然后重试。',
        UNSUPPORTED_HOST: `不支持此 SSH 主机。${linux} 暂不支持 Windows 和 macOS 主机。`,
        SHARED_HOME_UNSUPPORTED: '另一台共享您主目录的主机正在运行 Antigravity 服务器。请连接该主机，或重新连接并选择「接管」。',
        INSTALL_FAILED: '无法在 SSH 主机上安装 Antigravity 服务器。请确认远端磁盘空间充足，且远端主机或本机可以从互联网下载。',
        LS_START_FAILED: 'SSH 主机上的 Antigravity 服务器启动失败。请查看该主机上 ~/.fixture-server/data 中的日志。',
        SERVER_TOO_OLD: '远程服务器版本过旧。请重新连接以重启并更新服务器。',
        LS_STOPPED: 'SSH 主机上的 Antigravity 服务器已停止。请重新连接以启动服务器。',
        CONNECTION_CLOSED: 'SSH 连接已关闭。请检查网络连接后重连。',
        CANCELLED: '连接已取消。',
        UNKNOWN: '无法连接 SSH 主机。请在终端中尝试使用 ssh 连接，并查看 Antigravity 日志了解详情。',
        NEW_CODE: '无法连接 SSH 主机（NEW_CODE）。',
    })) assert.equal(explain(code, 'yes'), expected, code);
    for (const [prompts, auth] of Object.entries({
        yes: 'SSH 身份验证失败。请检查密码、验证码或密钥后重试。',
        onReconnect: 'SSH 身份验证失败。请点击「重新连接」再次登录。',
        no: 'SSH 身份验证失败。Antigravity 在 Windows 上暂不支持密码或验证码提示。请先通过 ssh-agent 配置密钥登录，再重试。',
    })) {
        assert.equal(explain('AUTH_FAILED', prompts), auth);
        assert.equal(explain('HOSTKEY_REJECTED', prompts), prompts === 'no'
            ? '此主机的 SSH 密钥未知或已更改。请在终端中使用 ssh 保存密钥。若密钥已更改，请先向主机所有者核实，连接可能被拦截。'
            : '此主机的 SSH 密钥已更改或不受信任。若密钥已更改，请先向主机所有者核实，连接可能被拦截。');
        const condition = prompts === 'no' ? '在没有交互提示的情况下' : '';
        assert.equal(explain('CONNECTION_FAILED', prompts),
            `无法连接 SSH 主机。请检查主机名、网络和 SSH 配置（如 ProxyCommand），并确认终端中的 ssh 可以${condition}连接。`);
    }
}

async function testSSHUpgrade() {
    const expectedVersion = '2.42.0';
    const olderServer = { version: '2.39.0', pid: 123 };
    class RemoteError extends Error {
        constructor(code, message, details) {
            super(message);
            Object.assign(this, { code, ...details });
        }
    }
    const connections = [];
    let stillOld = false;
    class SshConnection extends EventEmitter {
        constructor(options) {
            super();
            this.options = options;
            connections.push(this);
        }
        async connect() {
            const previous = !this.options.displace || stillOld;
            return { expectedVersion, discovery: { lsVersion: previous ? olderServer.version : expectedVersion, pid: olderServer.pid } };
        }
        async dispose() { this.disposed = true; }
    }
    const stubs = ['fs', 'os', '../externalUrl', '../nodeWrapper', '../utils', './disconnectedPage', './hostQuestions',
        './remoteWindowSecurity', './connectionInputs', './remoteSidecars', './serverArtifacts', './signInUrls',
        './sshBridge', './sshAskpass', './sshConfigHosts', './sshDestination', './sshErrorText', './sshPrompts',
        './sshRecentHosts', './windowBackends'];
    const { RemoteManager } = load('remote/remoteManager', {
        ...Object.fromEntries(stubs.map(id => [id, {}])), path, 'electron-log/main': silent,
        electron: { app: { getPath: () => '/fixture', getName: () => 'Antigravity' }, session: { fromPartition() {} } },
        '../paths': { getAppDataDirName: () => 'fixture' },
        './signInReturn': { authSuccessUrl() {}, protocolSchemeFor() {} },
        './serverVersion': { isNewerRelease: (expected, running) => expected === expectedVersion && running === olderServer.version },
        './transport': { routeSessionThroughSsh: async () => {} },
        './types': { RemoteError, sanitizeRemoteText: (text, max) => text.slice(0, max) },
        './sshConnection': { SshConnection },
        './hostQuestions': { HostQuestions: class {} },
        './sshRecentHosts': { RecentSshHosts: class {} },
        './connectionInputs': { ConnectionInputs: class {} },
    });
    const { describeRemoteError } = load('remote/sshArgs', { path, './sshDestination': {}, './types': {} });
    assert.equal(describeRemoteError('SERVER_TOO_OLD', 'yes'), '远程服务器版本过旧。请重新连接以重启并更新服务器。');
    const manager = Object.assign(Object.create(RemoteManager.prototype), {
        inputs: { loginShellEnv: async () => ({}), serverFor: async () => ({}) },
        trackDisposal() {}, onConnected(entry, session) { entry.session = session; },
    });
    const makeEntry = () => ({ hostId: 'host-1', label: 'devbox', statusListeners: [] });
    const waking = new RemoteManager({});
    const drops = [];
    waking.onDisconnected = (host, conn, error) => drops.push({ host, conn, error });
    for (const responsive of [true, false]) {
        waking.hosts.set(responsive, { ...makeEntry(), session: {}, connection: { isResponsive: async () => responsive } });
    }
    waking.onResume();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(drops.length, 1);
    assert.equal(drops[0].host, waking.hosts.get(false));
    assert.equal(drops[0].conn, drops[0].host.connection);
    assert.equal(drops[0].error.code, 'CONNECTION_CLOSED');
    assert.equal(drops[0].error.retryable, true);
    assert.equal(drops[0].error.message, '此电脑唤醒后，devbox 未响应。');
    // Automatic attach skips old servers. An explicit connection replaces once.
    await assert.rejects(manager.connectOnce(makeEntry(), true), err => {
        assert.equal(err.code, 'SERVER_TOO_OLD');
        assert.equal(err.message, '');
        assert.deepEqual({ ...err.olderServer }, olderServer);
        return true;
    });
    assert.equal(connections.length, 1);
    assert.equal(connections[0].disposed, true);
    connections.length = 0;
    const entry = makeEntry();
    assert.equal(await manager.connectOnce(entry, false), entry.session);
    assert.equal(entry.session.discovery.lsVersion, expectedVersion);
    assert.equal(connections.length, 2);
    assert.equal(connections[0].disposed, true);
    assert.deepEqual({ ...connections[1].options.displace, server: { ...connections[1].options.displace.server } },
        { kind: 'replace', server: olderServer });
    connections.length = 0;
    stillOld = true;
    await assert.rejects(manager.connectOnce(makeEntry(), false), {
        code: 'SERVER_TOO_OLD', message: 'devbox 仍在运行旧版 Antigravity 服务器（2.39.0），预期版本为 2.42.0。',
        explainsItself: true,
    });
    assert.equal(connections.length, 2);
    assert.ok(connections.every(conn => conn.disposed));
}

function testContextMenu() {
    const stubs = ['electron', './types', './updater', 'electron-log/main', 'fs/promises', 'fs', 'path',
        './paths', './debugConsole', './customScheme', './tray', './webviewBrowser', './ideInstall/constants',
        './deviceChooser', 'url', './wsl', './menu', './scriptJail', './externalUrl', './utils', './windowState',
        './hubZoom', './wcvBrowserRegistry', './chromeCookieImportIpc', './webviewCookieSites', './wcvIpcHandlers',
        './guestDialogController', './guestFileChooserController', './guestPromptController', './webviewPromptPreload',
        './isolatedWorldExec', './guestFrameBridge', './guestNetworkController', './guestWebMcpController',
        './remote/windowBackends', './remote/remoteWindowSecurity', './remote/signInReturn', './actuator/rendererProxy'];
    const { buildContextMenuTemplate } = load('ipcHandlers', { ...Object.fromEntries(stubs.map(id => [id, {}])),
        './deviceChooser': { deviceChooserController: { setHostResolver() {} } },
    }, ['buildContextMenuTemplate']);
    const selected = [];
    const [section, unknown, separator] = buildContextMenuTemplate([
        { id: 'stable', label: 'Open', submenu: [{ id: 'copy-exact', label: 'Copy', type: 'checkbox', checked: true,
            disabled: true, accelerator: 'CmdOrCtrl+C' }] },
        { id: 'unknown', label: 'Copycat', role: 'quit' }, { type: 'separator' },
    ], id => selected.push(id));
    assert.equal(section.id, 'stable');
    assert.equal(section.label, '打开');
    assert.equal(section.type, 'submenu');
    const child = section.submenu[0];
    assert.equal(child.label, '复制');
    assert.equal(child.id, 'copy-exact');
    assert.equal(child.type, 'checkbox');
    assert.equal(child.checked, true);
    assert.equal(child.enabled, false);
    assert.equal(child.accelerator, 'CmdOrCtrl+C');
    assert.equal(unknown.label, 'Copycat');
    assert.equal(unknown.role, undefined); // Factory renderer IPC has no trusted role field.
    assert.equal(separator.type, 'separator');
    // Phase 6A followed these 41 labels all the way to Electron's IPC.
    const tracked = {
        Paste: '粘贴', 'Select All': '全选', Reply: '回复', Cut: '剪切', Copy: '复制',
        'Edit Shortcut': '编辑快捷方式', 'Add Shortcut': '添加快捷方式', 'Remove Shortcut': '移除快捷方式',
        'Hide from Sidebar': '在侧边栏中隐藏', 'Hide Seasonal Touches': '隐藏节日装饰',
        'Send Message': '发送消息', 'Queue Message': '将消息加入队列', 'Send Immediately': '立即发送',
        'Keep Open': '保持打开', 'Unpin Tab': '取消固定标签页', 'Pin Tab': '固定标签页',
        'Close Tab': '关闭标签页', 'Close Other Tabs': '关闭其他标签页',
        'Close Tabs to the Left': '关闭左侧标签页', 'Close Tabs to the Right': '关闭右侧标签页',
        'Open Link in New Tab': '在新标签页中打开链接', 'Open Link in External Browser': '在外部浏览器中打开链接',
        'Copy Link Address': '复制链接地址', 'Open Image in New Tab': '在新标签页中打开图片',
        'Copy Image Address': '复制图片地址', Comment: '批注', Quote: '引用', Back: '后退', Forward: '前进',
        Reload: '重新加载', 'Open in External Browser': '在外部浏览器中打开', 'Save Video': '保存视频',
        'Save Image': '保存图片', 'Copy Image': '复制图片', 'Open in Tab': '在标签页中打开',
        'Open in New Tab': '在新标签页中打开', Hide: '隐藏', 'Move Up': '上移', 'Move Down': '下移',
        'Sort By': '排序方式', 'Manual Order': '手动排序',
    };
    assert.equal(Object.keys(tracked).length, 41);
    const expected = [...Object.entries(tracked), ['External Browser (Default)', '外部浏览器（默认）'],
        ['Mute Tab', '将标签页静音'], ['Unmute Tab', '取消标签页静音'], ['Conversation Link', '对话链接'],
        ['Built-in Browser', '内置浏览器'], ['Built-in Browser (Default)', '内置浏览器（默认）'],
        ['Open in Default Browser', '在 默认浏览器 中打开'], ['Open in Built-in Browser', '在 内置浏览器 中打开'],
        ['VS Code (Default)', 'VS Code（默认）'], ['Open in VS Code', '在 VS Code 中打开'],
        ['Open in VS Code (Default)', '在 VS Code（默认） 中打开'], ['VS Code', 'VS Code'],
        ['Open in ', 'Open in '], ['Open in \nVS Code', 'Open in \nVS Code']];
    const items = expected.map(([label], id) => ({ id: String(id), label }));
    buildContextMenuTemplate(items, () => {}).forEach((item, i) => {
        assert.equal(item.label, expected[i][1], expected[i][0]);
        assert.equal(item.id, String(i));
    });
    const [dynamicSubmenu] = buildContextMenuTemplate([{ label: 'Open in VS Code', submenu: items.slice(-6) }], () => {});
    assert.equal(dynamicSubmenu.label, '在 VS Code 中打开');
    assert.equal(dynamicSubmenu.submenu.length, 6);
    child.click();
    assert.deepEqual(selected, ['copy-exact']);
}

async function testSSHFallbacks() {
    const handlers = new Map();
    const { registerSshBridgeIpc } = load('remote/sshBridge', {
        electron: { ipcMain: { handle: (name, handler) => handlers.set(name, handler) } },
        'electron-log/main': {}, '../utils': { isLocalHubTopFrame: () => true },
        './remoteWindowSecurity': {}, './types': {}, './windowBackends': {},
    });
    registerSshBridgeIpc({});
    for (const host of [null, 'x'.repeat(100000)]) {
        const result = await handlers.get('ssh:connect')({}, host);
        assert.deepEqual({ ...result }, {
            ok: false, code: 'INVALID_DESTINATION', message: '请输入 SSH 主机，例如“devbox”或“user@host”。',
        });
    }
    const local = input.sources['dist/preload.js'].match(/function createLocalSshRemoteAPI\(\) \{[\s\S]*?\n\}/);
    assert.ok(local);
    const api = vm.runInNewContext('(' + local[0] + ')()', {
        electron_1: { ipcRenderer: { on() {}, async invoke() { throw new Error('refused'); } } },
    });
    assert.deepEqual({ ...await api.connect('devbox') },
        { ok: false, code: 'UNKNOWN', message: '无法连接 SSH 主机。请查看应用日志。' });
    assert.match(input.sources['dist/webviewPopupSecurity.js'], /buttons: \['确定'\]/);
}

function testPreload() {
    const api = load('zh_cn_preload');
    function win(protocol, hostname, top = true) {
        const listeners = new Map();
        const frame = { location: { protocol, hostname }, document: {}, listeners,
            addEventListener: (key, f) => listeners.set(key, f), removeEventListener: key => listeners.delete(key) };
        frame.top = top ? frame : {};
        return frame;
    }
    const allowed = win('https:', '127.0.0.1');
    const dictionary = { Cancel: '取消' };
    let installed = 0;
    let disposed = 0;
    const options = { dictionary, createEngine({ document, dictionary: received }) {
        installed++;
        assert.equal(document, allowed.document);
        assert.equal(received, dictionary);
        return { dispose() { disposed++; } };
    } };
    for (const frame of [win('file:', 'localhost'), win('http:', 'localhost', false),
        win('https:', 'localhost.example'), win('https:', '[::1]')]) {
        assert.equal(api.installZhCnPreload(frame, options), undefined);
    }
    assert.equal(api.isEligibleWindow(win('http:', 'localhost')), true);
    assert.equal(api.installZhCnPreload(allowed), undefined);
    const stop = api.installZhCnPreload(allowed, options);
    assert.equal(api.installZhCnPreload(allowed, options), undefined);
    allowed.listeners.get('pagehide')();
    const next = api.installZhCnPreload(allowed, options);
    stop();
    assert.equal(installed, 2);
    assert.equal(disposed, 1);
    assert.equal(api.installZhCnPreload(allowed, options), undefined);
    next();
    assert.equal(disposed, 2);
}

function testHTML() {
    const evil = '</script><img src=x onerror=alert(1)>"&';
    const decode = url => decodeURIComponent(url.slice(url.indexOf(',') + 1));
    const windowControls = load('customWindowControls');
    const { disconnectedPageUrl } = load('remote/disconnectedPage', { crypto: {}, '../customWindowControls': windowControls });
    const lost = decode(disconnectedPageUrl({ state: 'disconnected', label: evil, canStop: true, drawWindowControls: true, details: [evil] }, 'testing'));
    assert.match(lost, /连接已断开/);
    assert.match(lost, /title="最小化" aria-label="最小化"/);
    assert.match(lost, /https:\/\/agy-ssh\.invalid\/reconnect\?page=testing/);
    assert.match(lost, /&lt;\/script&gt;/);
    assert.doesNotMatch(lost, /<img src=x/);
    const { getWizardHtml } = load('ideInstall/wizardHtml');
    const wizard = getWizardHtml('ZHVtbXk=');
    assert.match(wizard, /id="btn-skip">体验全新的 Antigravity/);
    assert.match(wizard, /id="chk-download"/);
    const { buildCableQrModalHtml } = load('cablev2', { electron: {}, child_process: {}, crypto: {}, fs: {}, https: {},
        path, './qrEncoder': {}, './utils': {} }, ['buildCableQrModalHtml']);
    const cable = buildCableQrModalHtml(evil, '<svg></svg>');
    assert.match(cable, /扫描此二维码/);
    assert.match(cable, /&lt;\/script&gt;/);
    assert.doesNotMatch(cable, /<img src=x/);
    const { getLoadingHtml } = load('loadingOverlay', { electron: {}, './utils': {}, crypto: {},
        './customWindowControls': windowControls }, ['getLoadingHtml']);
    const controls = getLoadingHtml('#fff', '#000', 'abc');
    assert.match(controls, /title="最小化" aria-label="最小化"/);
    assert.match(controls, /title="最大化" aria-label="最大化"/);
    assert.match(controls, /title="关闭" aria-label="关闭"/);
    assert.match(controls, /https:\/\/agy-loading\.invalid\/minimize\?token=abc/);
    let url;
    let script;
    class BrowserWindow {
        webContents = { executeJavaScript: async source => { script = source; } };
        loadURL(value) { url = value; }
        once() {}
        isDestroyed() { return false; }
    }
    const { createProvisionSplash } = load('provisionSplash', { electron: { BrowserWindow, nativeTheme: {} } });
    createProvisionSplash(evil).setStatus(evil + '\n中文');
    assert.match(decode(url), /id="status"/);
    assert.match(decode(url), /&lt;\/script&gt;/);
    const output = {};
    vm.runInNewContext(script, { document: { getElementById(id) { assert.equal(id, 'status'); return output; } } }, { timeout: 1000 });
    assert.equal(output.textContent, evil + '\n中文');
    const { failedPage } = load('remote/signInCallback', { http: {} }, ['failedPage']);
    assert.match(failedPage('devbox', 500), /devbox.*HTTP 500/);
}

function testTitle() {
    const match = input.sources['dist/utils.js'].match(/const handleTitleUpdate = (\(_event, title\) => \{[\s\S]*?\n    \});/);
    assert.ok(match);
    let result;
    const handler = vm.runInNewContext(match[1], { win: { setTitle(value) { result = value; } }, badge: '（SSH：devbox）' });
    handler(null, '中'.repeat(23) + '😀中文');
    const body = result.split('（')[0];
    assert.ok(body.length <= 25);
    assert.doesNotMatch(body, /[\uD800-\uDFFF]/u);
    assert.equal(body, '中'.repeat(23) + '…');
    assert.match(result, /（SSH：devbox）$/);
}

function testPasskeys() {
    let options;
    class BrowserWindow extends EventEmitter {
        webContents = new EventEmitter();
        constructor(value) { super(); options = value; }
        loadURL() {}
    }
    const { createDefaultModalWindow } = load('cablev2', {
        electron: { BrowserWindow }, child_process: {}, crypto: {}, fs: {}, https: {},
        path, './qrEncoder': {}, './utils': {},
    }, ['createDefaultModalWindow']);
    const { renderQrSvg } = load('qrEncoder');
    const { renderQrSvg: factoryQr } = load('qrEncoderOriginal');
    const payload = 'FIDO:/12345678901234567890';
    const svg = renderQrSvg(payload);
    assert.match(svg, /aria-label="通行密钥二维码"/);
    assert.equal(svg.replace('aria-label="通行密钥二维码"', 'aria-label="Passkey QR code"'), factoryQr(payload));
    createDefaultModalWindow('example.invalid', svg, undefined, () => {});
    assert.equal(options.title, '通行密钥');
    assert.equal(options.webPreferences.sandbox, true);
}

async function testClipboard() {
    const source = input.sources['dist/webviewBrowser.js'];
    const block = source.match(/const promptOptions = \{[^}]*title: '访问剪贴板',[\s\S]*?pendingClipboardPromptWindows.delete\(parent\);\s*\}/);
    assert.ok(block);
    const prompt = vm.runInNewContext('(async () => {' + block[0] + '})', {
        origin: 'https://example.invalid', parent: {}, pendingClipboardPromptWindows: new Set(),
        electron_1: { dialog: { showMessageBox(_, options) {
            assert.deepEqual([...options.buttons], ['允许', '阻止']);
            assert.equal(options.defaultId, 1);
            assert.equal(options.cancelId, 1);
            assert.equal(options.message, 'https://example.invalid 想读取你的剪贴板。');
            assert.equal(options.detail, '仅当你希望此网站粘贴文本或数据时，才允许它访问剪贴板。');
            return { response };
        } } },
    });
    let response = 0;
    assert.equal(await prompt(), true);
    response = 1;
    assert.equal(await prompt(), false);
}

const checks = { clipboard: testClipboard, menu: testMenu, tray: testTray, ssh: testSSH, sshErrors: testSSHErrors, sshUpgrade: testSSHUpgrade, contextMenu: testContextMenu,
    preload: testPreload, html: testHTML, title: testTitle, sshFallbacks: testSSHFallbacks, passkeys: testPasskeys };
Promise.resolve(checks[input.scenario]()).catch(error => { console.error(error); process.exitCode = 1; });
