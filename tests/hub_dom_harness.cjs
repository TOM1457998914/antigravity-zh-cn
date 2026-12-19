'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const { installZhCnPreload, localizeHubNotification } = require(process.argv[2]);

// The harness models the DOM operations exercised by the preload and delivers
// MutationObserver batches as microtasks. Time and RegExp are the real V8 APIs.
function fixture({ protocol = 'https:', hostname = '127.0.0.1', framed = false,
    early = false, freezeYield = false } = {}) {
    const observers = new Set();
    const paused = new Map();
    let pauseId = 0;
    let notifications = 0;
    const selectors = new Map();
    const win = new EventTarget();
    let doc;
    function notify(record) {
        if (!record.target.isConnected) return;
        for (const observer of observers) {
            if (!observer.options[record.type] || (record.type === 'attributes' &&
                !observer.options.attributeFilter.includes(record.attributeName))) continue;
            observer.records.push(record);
            if (observer.pending) continue;
            observer.pending = true;
            queueMicrotask(() => {
                observer.pending = false;
                const records = observer.records.splice(0);
                if (records.length && observers.has(observer)) {
                    notifications++;
                    observer.callback(records);
                }
            });
        }
    }
    class Node {
        parentNode = null;
        nextSibling = null;
        firstChild = null;
        lastChild = null;
        constructor(type) { this.nodeType = type; }
        get ownerDocument() { return doc; }
        get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
        get previousElementSibling() {
            let previous = null;
            for (let node = this.parentNode?.firstChild; node && node !== this; node = node.nextSibling) {
                if (node.nodeType === 1) previous = node;
            }
            return previous;
        }
        get isConnected() {
            let root = this;
            while (root.parentNode) root = root.parentNode;
            return root === doc;
        }
        appendChild(child) {
            child.remove();
            if (this.lastChild) this.lastChild.nextSibling = child;
            else this.firstChild = child;
            this.lastChild = child;
            child.parentNode = this;
            notify({ type: 'childList', target: this, addedNodes: [child], removedNodes: [] });
            return child;
        }
        remove() {
            const parent = this.parentNode;
            if (!parent) return;
            let previous = null;
            for (let node = parent.firstChild; node !== this; node = node.nextSibling) previous = node;
            const nextSibling = this.nextSibling;
            if (previous) previous.nextSibling = nextSibling;
            else parent.firstChild = nextSibling;
            if (parent.lastChild === this) parent.lastChild = previous;
            this.parentNode = this.nextSibling = null;
            notify({ type: 'childList', target: parent, addedNodes: [], removedNodes: [this], nextSibling });
        }
        get textContent() {
            let value = '';
            for (let child = this.firstChild; child; child = child.nextSibling) value += child.textContent;
            return value;
        }
        set textContent(value) {
            while (this.firstChild) this.firstChild.remove();
            this.appendChild(new Text(value));
        }
    }
    class Text extends Node {
        constructor(value) { super(3); this.value = value; }
        get textContent() { return this.data; }
        get data() { return this.value; }
        set data(value) {
            this.value = value;
            notify({ type: 'characterData', target: this });
        }
    }
    class Element extends Node {
        constructor(tag, attrs = {}) {
            super(1);
            this.localName = tag;
            this.attrs = new Map(Object.entries(attrs));
        }
        hasAttribute(key) { return this.attrs.has(key); }
        getAttribute(key) { return this.attrs.get(key) ?? null; }
        removeAttribute(key) {
            const oldValue = this.getAttribute(key);
            if (this.attrs.delete(key)) notify({ type: 'attributes', target: this, attributeName: key, oldValue });
        }
        setAttribute(key, value) {
            const oldValue = this.getAttribute(key);
            this.attrs.set(key, value);
            notify({ type: 'attributes', target: this, attributeName: key, oldValue });
        }
        matches(selector) { return this.closest(selector) === this; }
        querySelectorAll(selector) {
            const result = [];
            function visit(parent) {
                for (let node = parent.firstChild; node; node = node.nextSibling) {
                    if (node.nodeType !== 1) continue;
                    if (node.closest(selector) === node) result.push(node);
                    visit(node);
                }
            }
            visit(this);
            return result;
        }
        closest(selector) {
            if (!selectors.has(selector)) {
                selectors.set(selector, selector.split(',').map(part => {
                    if (part.startsWith('.')) {
                        const required = part.slice(1).split('.');
                        return node => required.every(name => (node.getAttribute('class') ?? '').split(/\s+/).includes(name));
                    }
                    const compound = part.match(/^([a-z]+)(\.[\w.-]+)$/);
                    if (compound) return node => node.localName === compound[1] && node.matches(compound[2]);
                    const match = part.match(/^\[([\w-]+)(?:([*^]?=)"([^"]*)")?\]$/);
                    if (match) {
                        const [, key, operator, expected] = match;
                        return node => {
                            const value = node.getAttribute(key);
                            if (!operator) return value !== null;
                            if (operator === '*=') return value?.includes(expected);
                            if (operator === '^=') return value?.startsWith(expected);
                            return value === expected;
                        };
                    }
                    assert.match(part, /^[a-z]+$/);
                    return node => node.localName === part;
                }));
            }
            for (let node = this; node; node = node.parentElement) {
                if (selectors.get(selector).some(test => test(node))) return node;
            }
            return null;
        }
    }
    doc = new Node(9);
    doc.createElement = tag => new Element(tag);
    doc.querySelectorAll = Element.prototype.querySelectorAll;
    doc.getElementById = id => doc.querySelectorAll(`[id="${id}"]`)[0] ?? null;
    function root() {
        doc.documentElement = doc.appendChild(new Element('html'));
        doc.head = doc.documentElement.appendChild(new Element('head'));
        doc.body = doc.documentElement.appendChild(new Element('body'));
    }
    function element(tag, value, attrs, parent = doc.body) {
        const node = new Element(tag, attrs);
        if (value !== undefined) node.textContent = value;
        return parent.appendChild(node);
    }
    if (!early) root();
    Object.assign(win, {
        location: { protocol, hostname }, top: framed ? {} : win, document: doc,
        performance, queueMicrotask,
        setTimeout(fn, delay) {
            if (freezeYield && delay === 0) {
                const id = --pauseId;
                paused.set(id, fn);
                return id;
            }
            return setTimeout(fn, delay);
        },
        clearTimeout(id) { paused.delete(id); clearTimeout(id); },
        MutationObserver: class {
            records = [];
            constructor(callback) { this.callback = callback; }
            observe(target, options) {
                assert.equal(target, doc);
                assert.deepEqual(options, { childList: true, subtree: true, attributes: true,
                    attributeFilter: ['placeholder', 'title', 'data-tooltip', 'aria-label', 'alt', 'aria-controls', 'aria-expanded',
                        'data-testid', 'data-slot', 'class', 'role', 'id', 'data-model-label', 'data-model-name',
                        'data-project-name', 'data-file-path', 'data-uri', 'data-mention-menu', 'data-git-branch', 'data-quotable', 'data-line-number',
                        'data-select-popup', 'data-base-ui-portal', 'data-find-ignore', 'contenteditable', 'data-tooltip-id', 'href', 'tabindex',
                        'data-tab-id', 'data-value', 'type', 'data-page', 'viewBox', 'data-markdown-root', 'data-markdown-body',
                        'data-lexical-editor', 'data-queued-msg-id', 'aria-pressed'], attributeOldValue: true, characterData: true });
                this.options = options;
                observers.add(this);
            }
            disconnect() { observers.delete(this); this.records.length = 0; }
        },
    });
    return { win, doc, root, element, text: (value, parent) => parent.appendChild(new Text(value)), paused, observers, get notifications() { return notifications; },
        veiled: () => doc.head?.lastChild?.localName === 'style' };
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function controls() {
    for (const options of [{ hostname: 'antigravity.google' }, { protocol: 'file:', hostname: '' },
        { framed: true }, { hostname: 'localhost.example' }, { protocol: 'plugin:', hostname: 'localhost' }]) {
        const { win, element, observers } = fixture(options);
        assert.equal(installZhCnPreload(win), undefined);
        assert.equal(element('button', 'Cancel').textContent, 'Cancel');
        assert.equal(observers.size, 0);
    }
    const { win, doc, element, veiled } = fixture({ protocol: 'http:', hostname: 'localhost' });
    const title = element('title', 'Jetski Web', {}, doc.head);
    const values = {
        'New Conversation': '新建对话', Automations: '自动化', Plugins: '插件', Settings: '设置', Idle: '空闲',
        'This Computer': '本机', 'Local Checkout': '本地检出', 'Request Review': '请求审批', Auto: '自动', Turbo: '极速',
        Workspace: '工作区', View: '视图', Window: '窗口', General: '常规', Account: '账号', Permissions: '权限',
        Appearance: '外观', Browser: '浏览器', Models: '模型', Notifications: '通知', Shortcuts: '快捷键',
        Customizations: '自定义配置', Skills: '技能', Rules: '规则', 'MCP Servers': 'MCP 服务器', Hooks: '钩子',
        Swarm: '智能体集群', Subagents: '子智能体', Artifacts: '产物', 'Review Changes': '审查更改',
        'Build new features': '开发新功能', 'Debug and fix': '调试并修复', 'Research anything': '研究任何主题',
        'Write and edit docs': '编写和编辑文档',
        'Good to see you, Alex. What\'s next?': '很高兴见到你，Alex。接下来想做什么？',
        'Ask anything, @ to mention, / for actions': '有问题尽管问，输入 @ 提及，输入 / 选择操作',
        '5m ago': '5 分钟前', '2 hours ago': '2 小时前', '3 agents running': '3 个智能体正在运行',
        '  sEtTiNgS  ': '  设置  ',
    };
    const nodes = Object.entries(values).map(([source, expected]) => [
        element('span', source, source.startsWith('Ask anything') ? { 'data-lexical-placeholder': 'true' } : {}), expected,
    ]);
    const attrs = { 'aria-label': 'Cancel', id: 'Cancel', name: 'Cancel', value: 'Cancel',
        'data-action': 'Cancel', role: 'Cancel', title: 'Cancel', placeholder: 'Settings' };
    const button = element('button', 'Cancel', attrs);
    const dispose = installZhCnPreload(win);
    assert.equal(typeof dispose, 'function');
    assert.equal(veiled(), true);
    await delay(0);
    assert.equal(veiled(), false);
    assert.equal(title.textContent, 'Antigravity');
    assert.equal(button.textContent, '取消');
    for (const [key, value] of Object.entries(attrs)) {
        assert.equal(button.getAttribute(key), { title: '取消', placeholder: '设置' }[key] ?? value);
    }
    for (const [node, expected] of nodes) assert.equal(node.textContent, expected);
    title.textContent = 'Settings';
    await delay(0);
    assert.equal(title.textContent, 'Settings');
    dispose();
}
async function dynamicSlots() {
    const { win, element: el } = fixture();
    const groups = ['data-markdown-root', 'data-markdown-body', 'data-lexical-editor'].map(key => {
        const parent = el('div');
        return { key, parent, child: el('span', 'Settings', {}, parent),
            initial: el('span', 'Cancel', { [key]: '' }),
            direct: el('span', 'Cancel', { title: 'Settings' }),
            changed: el('span', 'Cancel', { title: 'Settings' }) };
    });
    const buttons = ['Reorder', 'Reorder: Plan'].map(label => el('button', undefined, { 'aria-label': label }));
    const labels = () => buttons.map(button => button.getAttribute('aria-label'));
    const row = el('div', undefined, { 'data-testid': 'mcp-server-row' });
    const tool = el('button', 'Settings', {}, el('span', undefined, { 'data-tooltip-id': 'tool-demo' }, row));
    const dispose = installZhCnPreload(win);
    await delay(25);
    assert.deepEqual(labels(), ['Reorder', 'Reorder: Plan']);
    assert.equal(tool.textContent, '设置');
    buttons.forEach(button => button.setAttribute('data-queued-msg-id', '7'));
    tool.setAttribute('aria-pressed', 'false');
    for (const { key, initial, direct, changed, child, parent } of groups) {
        assert.equal(initial.textContent, 'Cancel');
        assert.equal(child.textContent, '设置');
        for (const node of [direct, changed]) {
            assert.equal(node.textContent, '取消');
            assert.equal(node.getAttribute('title'), '设置');
            node.setAttribute(key, '');
        }
        parent.setAttribute(key, '');
        initial.removeAttribute(key);
        changed.firstChild.data = 'New body';
        changed.setAttribute('title', 'New title');
    }
    await delay(25);
    assert.deepEqual(labels(), ['重新排序', '重新排序：Plan']);
    assert.equal(tool.textContent, 'Settings');
    buttons.forEach(button => button.removeAttribute('data-queued-msg-id'));
    tool.setAttribute('aria-pressed', 'true');
    for (const { key, initial, direct, changed, child, parent } of groups) {
        assert.equal(initial.textContent, '取消');
        assert.equal(child.textContent, 'Settings');
        assert.equal(direct.textContent, 'Cancel');
        assert.equal(direct.getAttribute('title'), 'Settings');
        assert.equal(changed.textContent, 'New body');
        assert.equal(changed.getAttribute('title'), 'New title');
        direct.removeAttribute(key);
        parent.removeAttribute(key);
    }
    await delay(25);
    assert.deepEqual(labels(), ['Reorder', 'Reorder: Plan']);
    assert.equal(tool.textContent, 'Settings');
    tool.removeAttribute('aria-pressed');
    await delay(25);
    assert.equal(tool.textContent, '设置');
    for (const { direct, child } of groups) {
        assert.equal(direct.textContent, '取消');
        assert.equal(direct.getAttribute('title'), '设置');
        assert.equal(child.textContent, '设置');
    }
    dispose();
}
async function isolation() {
    await dynamicSlots();
    const { win, element } = fixture();
    const wrappers = [['div', { class: 'overlay monaco-editor' }], ['div', { class: 'cm-editor' }],
        ['pre', {}], ['kbd', {}], ['div', { class: 'xterm' }], ['input', {}], ['textarea', {}], ['select', {}],
        ['option', {}], ['div', { contenteditable: '' }], ['div', { contenteditable: 'true' }],
        ['div', { contenteditable: 'plaintext-only' }],
        ['div', { role: 'textbox' }], ['div', { 'data-lexical-editor': 'true' }],
        ['div', { class: 'shiki' }], ['div', { class: 'prism-code' }], ['div', { class: 'some language-js' }],
        ['div', { 'data-line-number': '1' }], ['div', { 'data-markdown-root': '' }],
        ['div', { 'data-testid': 'user-message-content' }], ['div', { class: 'markdown-body' }],
        ['div', { 'data-testid': 'commentable-content' }], ['span', { 'data-testid': 'branch-pill-label' }],
        ['span', { 'data-testid': 'model-selector-row-label' }], ['span', { 'data-file-path': '1' }]];
    const nodes = wrappers.map(([tag, attrs], i) => {
        const wrapper = element(tag, undefined, { ...attrs, title: 'Settings', placeholder: 'Cancel' });
        const node = element(tag === 'pre' ? 'code' : 'span', ['Settings', 'Cancel', 'Workspace'][i % 3], {}, wrapper);
        return { wrapper, node, expected: node.textContent };
    });
    const protectedValues = ['C:\\repo\\Settings\\Cancel.ts', 'https://localhost/Settings', 'feat/Settings',
        'Gemini 4 Hydrogen', 'Claude Settings', 'GPT-5', 'Codex Settings', 'Unknown Settings label',
        'id', 'true', 'false', 'null', 'type', 'error', 'The last run was 5m ago'];
    const protectedNodes = protectedValues.map(value => element('span', value));
    const outer = element('div', undefined, { 'data-bubble-side': 'agent' });
    const shell = element('button', 'Cancel', {}, outer);
    const readOnly = element('div', undefined, { contenteditable: 'false', title: 'Settings' });
    const readOnlyButton = element('button', 'Settings', { placeholder: 'Cancel' }, readOnly);
    // Adversarial custom dictionary proves these values are independently guarded.
    const dictionary = Object.fromEntries(protectedValues.slice(0, 7).concat(['Cancel', 'Settings', 'Workspace'])
        .map(value => [value, '译文']));
    const dispose = installZhCnPreload(win, { dictionary });
    await delay(0);
    for (const { wrapper, node, expected } of nodes) {
        assert.equal(node.textContent, expected);
        const native = ['input', 'textarea'].includes(wrapper.localName);
        assert.equal(wrapper.getAttribute('title'), native ? '译文' : 'Settings');
        assert.equal(wrapper.getAttribute('placeholder'), native ? '译文' : 'Cancel');
        node.firstChild.data = 'Cancel';
        wrapper.setAttribute('title', 'Cancel');
        wrapper.setAttribute('placeholder', 'Settings');
    }
    assert.equal(readOnlyButton.textContent, '译文');
    assert.equal(readOnly.getAttribute('title'), '译文');
    assert.equal(readOnlyButton.getAttribute('placeholder'), '译文');
    readOnlyButton.firstChild.data = 'Cancel';
    readOnly.setAttribute('title', 'Cancel');
    await delay(0);
    for (const { wrapper, node } of nodes) {
        assert.equal(node.textContent, 'Cancel');
        const native = ['input', 'textarea'].includes(wrapper.localName);
        assert.equal(wrapper.getAttribute('title'), native ? '译文' : 'Cancel');
        assert.equal(wrapper.getAttribute('placeholder'), native ? '译文' : 'Settings');
    }
    assert.equal(readOnlyButton.textContent, '译文');
    assert.equal(readOnly.getAttribute('title'), '译文');
    assert.equal(shell.textContent, '译文');
    assert.deepEqual(protectedNodes.map(node => node.textContent), protectedValues);
    dispose();
}
async function hydration() {
    const f = fixture({ early: true });
    installZhCnPreload(f.win);
    await delay(0);
    f.root();
    const placeholder = f.element('div', '');
    const changed = f.element('span', 'Skeleton that has no translation');
    const translated = f.element('button', 'Cancel');
    await delay(0);
    assert.equal(translated.textContent, '取消');
    const before = f.notifications;
    placeholder.firstChild.data = 'Settings';
    changed.firstChild.data = 'Workspace';
    translated.firstChild.data = 'Retry';
    translated.setAttribute('title', 'Settings');
    translated.setAttribute('placeholder', 'Cancel');
    translated.setAttribute('aria-label', 'Cancel');
    const added = f.element('button', 'New Conversation');
    await delay(0);
    assert.equal(f.notifications - before, 2); // one batch of app mutations and one batch of localized writes
    assert.equal(placeholder.textContent, '设置');
    assert.equal(changed.textContent, '工作区');
    assert.equal(translated.textContent, '重试');
    assert.equal(translated.getAttribute('title'), '设置');
    assert.equal(translated.getAttribute('placeholder'), '取消');
    assert.equal(translated.getAttribute('aria-label'), 'Cancel');
    assert.equal(added.textContent, '新建对话');
    f.win.dispatchEvent(new Event('pagehide'));
    assert.equal(f.observers.size, 0);
    translated.firstChild.data = 'Cancel';
    assert.equal(f.element('p', 'Settings').textContent, 'Settings');
    await delay(0);
    assert.equal(translated.textContent, 'Cancel');

    const g = fixture({ freezeYield: true });
    for (let i = 0; i < 1300; i++) g.element('p', 'Settings');
    installZhCnPreload(g.win);
    await delay(0);
    assert.equal(g.paused.size, 1);
    assert.equal(g.veiled(), true);
    await delay(120);
    assert.equal(g.veiled(), false);
    g.win.dispatchEvent(new Event('pagehide'));
    assert.equal(g.paused.size, 0);
    assert.equal(g.observers.size, 0);
}
async function performanceTest() {
    const f = fixture();
    const values = ['Settings', '5m ago', 'Thought for 19s', 'Failed to resolve folder: Demo (offline)'];
    const nodes = Array.from({ length: 3200 }, (_, i) =>
        f.element('span', i % 4 === 3 ? `Unknown host message ${i}.` : values[i % 4]));
    const finalNode = f.element('span', 'Settings');
    const start = performance.now();
    const dispose = installZhCnPreload(f.win);
    while (finalNode.textContent !== '设置' && performance.now() - start < 200) await delay(1);
    const elapsed = performance.now() - start;
    assert.equal(finalNode.textContent, '设置');
    nodes.forEach((node, i) => assert.equal(node.textContent,
        i % 4 === 3 ? `Unknown host message ${i}.` : ['设置', '5 分钟前', '已思考 19 秒'][i % 4]));
    assert.ok(elapsed < 200, `took ${elapsed.toFixed(1)} ms`);
    console.log(`3200 nodes: ${elapsed.toFixed(1)} ms (V8 ${process.versions.v8})`);
    dispose();
}
async function templateSamples() {
    const f = fixture();
    const samples = JSON.parse(fs.readFileSync(0, 'utf8')).filter(rule => !rule.scope).map(rule => {
        const result = rule.expected ?? rule.sample.replace(new RegExp(rule.pattern, 'u'), rule.replacement);
        assert.notEqual(result, rule.sample, rule.pattern);
        return [f.element('span', rule.sample), result];
    });
    for (const [source, expected] of [
        ['Direct upload limits: up to 7 files and 32 MB per message, or 9 files per folder.',
            '直接上传限制：每条消息最多 7 个文件，总大小不超过 32 MB，每个文件夹最多 9 个文件。'],
        ['37 / 100 tokens (37%)', '37 / 100 个令牌（37%）'],
        ['Are you sure you want to delete Atlas? This action cannot be undone.', '确定要删除“Atlas”吗？此操作无法撤销。'],
        ['Always allow Atlas (still asks before deleting or sending)', '始终允许 Atlas（删除或发送前仍会询问）'],
        ['You need at least 2.75 AI Credits to send messages. To continue using Orion now, purchase more AI Credits.',
            '发送消息至少需要 2.75 个 AI 点数。如需立即继续使用 Orion，请购买更多 AI 点数。'],
        ['Your quota for Orion resets at 15:40.', 'Orion 的配额将于 15:40 重置。'],
        ['0 tools enabled', '已启用 0 个工具'],
        ['1 tool disabled', '已停用 1 个工具'],
        ['Built-in Browser (Default)', '内置浏览器（默认）'],
        ['External Browser (Default)', '外部浏览器（默认）'],
        ['New Tab (Default)', '新标签页（默认）'],
        ['Project: 我的项目', '项目：我的项目'],
        ['Failed to delete project', '删除项目失败'],
        ['Failed to delete workspace', '删除工作区失败'],
        ['Server URL', '服务器 URL'],
    ]) samples.push([f.element('span', source), expected]);
    for (const source of [
        'Connect API', 'Open RFC', 'Connect Open RFC', 'Open example.md',
        'Draft notes (Default)', 'Draft notes (experimental)', 'Version history', 'Show several More',
        'Unfold lines here-there', 'Failed to load page Settings: Unknown error',
        'Started the build.', 'Configure what the agent can do in local and any other type of conversations.',
    ]) samples.push([f.element('span', source), source]);
    const dispose = installZhCnPreload(f.win);
    while (f.veiled()) await delay(1);
    for (const [node, result] of samples) assert.equal(node.textContent, result);
    dispose();
}
async function nameSlots() {
    const f = fixture();
    const { element } = f;
    const names = ['file-title-name', 'automation-name', 'voice-picker-name', 'voice-settings-name',
        'webview-download-filename', 'webview-download-open', 'ssh-config-file-name'];
    for (const id of names) {
        element('span', 'Cancel', { 'data-testid': id, title: 'Settings' });
    }
    const voiceEmpty = element('span', 'Not set', { 'data-testid': 'voice-settings-name' });
    const nameField = element('input', undefined, {
        'data-testid': 'new-sidecar-name', value: 'Cancel', title: 'Settings', placeholder: 'Untitled',
    });
    const alternateNameField = element('input', undefined, {
        'data-testid': 'new-sidecar-name', value: 'Open RFC', placeholder: 'Enter automation name...',
    });
    const projectRow = element('button', undefined, { 'data-project-name': 'Cancel' });
    const projectName = element('span', 'Cancel', { title: 'Cancel · This computer' }, projectRow);
    const conflictingProject = element('div', undefined, { 'data-project-name': 'Project Settings' });
    const projectAction = element('button', 'Project Settings', {
        title: 'Project Settings', 'data-testid': 'project-selector-item-settings',
    }, conflictingProject);
    const controls = [element('button', 'Open Antigravity IDE'), element('button', 'Open IDE'), element('button', 'Connect')];
    const dispose = installZhCnPreload(f.win);
    while (f.veiled()) await delay(1);
    for (const id of names) {
        const [node] = f.doc.querySelectorAll(`[data-testid="${id}"]`);
        assert.equal(node.textContent, 'Cancel', id);
        assert.equal(node.getAttribute('title'), 'Settings', id);
        node.firstChild.data = 'Open IDE';
        node.setAttribute('title', 'Connect');
    }
    assert.equal(voiceEmpty.textContent, '未设置');
    voiceEmpty.firstChild.data = 'Cancel';
    assert.equal(nameField.getAttribute('value'), 'Cancel');
    assert.equal(nameField.getAttribute('title'), 'Settings');
    assert.equal(nameField.getAttribute('placeholder'), '未命名');
    assert.equal(alternateNameField.getAttribute('value'), 'Open RFC');
    assert.equal(alternateNameField.getAttribute('placeholder'), '输入自动化名称…');
    assert.equal(projectName.textContent, 'Cancel');
    assert.equal(projectName.getAttribute('title'), 'Cancel · This computer');
    assert.equal(projectAction.textContent, '项目设置');
    assert.equal(projectAction.getAttribute('title'), '项目设置');
    assert.deepEqual(controls.map(node => node.textContent), ['打开 Antigravity IDE', '打开 IDE', '连接']);
    await delay(0);
    assert.equal(voiceEmpty.textContent, 'Cancel');
    for (const id of names) {
        const [node] = f.doc.querySelectorAll(`[data-testid="${id}"]`);
        assert.equal(node.textContent, 'Open IDE', id);
        assert.equal(node.getAttribute('title'), 'Connect', id);
    }
    dispose();
}

async function splitSlots() {
    const f = fixture();
    const { element } = f;
    const text = value => { const tmp = element('span', value); const node = tmp.firstChild; tmp.remove(); return node; };
    const ssh = element('section', undefined, { 'data-testid': 'ssh-connect-dialog' });
    const noHosts = element('p', 'No hosts in ', undefined, ssh);
    const configPath = noHosts.appendChild(text('C:/Users/me/.ssh/config'));
    noHosts.appendChild(text(' yet. Type one above.'));
    const skillDialog = element('section', undefined, { 'data-testid': 'replace-skill-modal' });
    const replaceSkill = element('div', 'A personal skill named ', undefined, skillDialog);
    const skillId = element('strong', 'Cancel', undefined, replaceSkill);
    replaceSkill.appendChild(text(' already exists. Replace it with the selected folder?'));
    const outside = element('p', 'No hosts in ');
    outside.appendChild(text('Settings'));
    outside.appendChild(text(' yet. Type one above.'));
    const dispose = installZhCnPreload(f.win);
    while (f.veiled()) await delay(1);
    assert.equal(noHosts.textContent, '配置文件 C:/Users/me/.ssh/config 中尚无主机。请在上方输入主机名。');
    assert.equal(replaceSkill.textContent, '已存在名为“Cancel”的个人技能。要用所选文件夹替换它吗？');
    assert.equal(outside.firstChild.data, 'No hosts in ');
    assert.equal(outside.lastChild.data, ' yet. Type one above.');
    configPath.data = 'Cancel';
    skillId.firstChild.data = 'Settings';
    await delay(0);
    assert.equal(noHosts.textContent, '配置文件 Cancel 中尚无主机。请在上方输入主机名。');
    assert.equal(skillId.textContent, 'Settings');
    dispose();
}

const cases = { controls, isolation, hydration, slashCommands, mentionMenu, fileBreadcrumbs, marketplace, batchThreeTemplates,
    factoryDataSlots, factoryControls, coreCopy, coreTemplates, notifications,
    mixedSlots, nameSlots, splitSlots, phase5Settings, phase5QuotaAndDanger,
    phase5Catalog, phase6Replay, phase6Slots, v239Delta, v240Delta, v241Delta, v242Delta, permissionLabels, confirmationData, csvAndNames,
    approvalScope, budgetAndBilling, desktopCopy, automationAndBrowser, accessibleSlots, cacheResume,
    indexOrder, auditSplitNodes, auditAttributes, bilingualI18n, performance: performanceTest, templates: templateSamples };
cases[process.argv[3]]().catch(error => { console.error(error); process.exitCode = 1; });

async function auditSplitNodes() {
    const { win, element: el, text, veiled } = fixture();
    const id = value => ({ 'data-testid': value });
    const specs = [];
    const div = (classes, parent) => el('div', undefined, { class: classes }, parent);
    const marker = (tag, value, attrs) => ({ tag, value, attrs });
    function add(id, tag, src, expected, attrs = {}, parent) {
        const target = el(tag, undefined, attrs, parent);
        const nodes = src.map(part => typeof part === 'string' ? text(part, target) :
            el(part.tag, part.value, part.attrs, target));
        specs.push({ id, target, nodes, expected });
        return { target, nodes };
    }
    for (const id of ['0043', '0044']) {
        add(id, 'span', ['2', ' ', 'images'], '2 张图片', {}, div('flex items-center gap-2'));
    }
    for (const id of ['0046', '0047']) {
        add(id, 'button', ['+', '2', ' more', ' ', 'lines'], '再显示 2 行',
            { class: 'group relative border rounded-md bg-muted overflow-hidden' });
    }
    const voice = add('0075', 'span', ['Your sign-in needs an update. ',
        marker('button', 'Sign in again', id('voice-open-settings')), ' to use Voice.'],
        '登录状态需要更新。请重新登录以使用语音功能。', { class: 'min-w-0' });
    let clicks = 0;
    voice.nodes[1].onclick = () => clicks++;
    add('0115', 'div', [marker('kbd', 'esc'), marker('span', 'to exit')], 'esc 退出', id('mention-menu-footer'));
    add('0165', 'span', ['2', ' waiting'], '2 项等待中', { class: 'text-muted-foreground tabular-nums' },
        el('div', undefined, id('sidebar-agent-hover-card-status')));
    add('0166', 'span', [marker('span', 'Card ', { class: 'sr-only' }), '2', ' of ', '5'], '卡片 2 / 5', id('card-deck-counter'));
    const log = el('pre', undefined, { class: 'relative max-h-[200px] break-all' });
    const logBody = div('', log);
    add('0232', 'div', ['3', ' ', 'lines', ' above hidden'], '3 行在上方已隐藏', { class: 'font-mono text-muted-foreground' }, logBody);
    const rawLog = text('Settings', logBody);
    add('0233', 'span', ['(', '3', ' tokens)'], '（3 个令牌）', { class: 'text-sm font-normal text-muted-foreground' }, el('h2'));
    add('0234', 'span', ['2', ' on'], '2 个已开启', { class: 'tabular-nums text-sm text-muted-foreground' },
        el('div', undefined, id('composer-connectors-submenu')));
    add('0235', 'div', ['2', ' on for this conversation'], '2 个已为本次对话开启',
        { class: 'text-sm text-muted-foreground' }, div('items-baseline justify-between px-2 pt-1 pb-2'));
    add('0275', 'span', ['3', ' selected'], '3 项已选中', { class: 'text-foreground' },
        el('div', undefined, id('running-selection-bar')));
    add('0276', 'span', ['(', '3', ' tokens)', ' 40.0%'], '（3 个令牌） 40.0%', { class: 'tabular-nums text-muted-foreground' });
    add('0277', 'span', ['2', ' / ', '5', ' tokens (', '40.0', '%)'], '2 / 5 个令牌（40.0%）',
        { class: 'tabular-nums text-muted-foreground' });
    add('0289', 'span', ['2K', ' of', ' ', '8K', ' tokens'], '2K / 8K 个令牌', { class: 'text-muted-foreground' },
        el('div', undefined, id('context-usage-panel')));
    add('0309', 'span', [marker('svg'), '3', ' tokens'], '3 个令牌', { class: 'ml-1 flex items-center text-sm text-gray-500' });
    add('0310', 'span', ['2', ' ', 'results'], '2 条结果', { class: 'shrink-0 rounded-full bg-muted px-1.5 py-0.5 leading-none' });
    const secondLog = el('pre', undefined, { class: 'max-h-[300px] break-words text-sm' });
    add('0311', 'div', ['… (', '3', ' ', 'lines', ' above hidden)'], '…（3 行在上方已隐藏）',
        { class: 'text-muted-foreground' }, div('', secondLog));
    add('0312', 'div', ['2', ' result', 's'], '2 条结果', {}, div('ml-auto shrink-0'));
    add('0313', 'span', ['2', ' result', 's', ' '], '2 条结果 ', {}, div('ml-auto shrink-0'));
    add('0314', 'span', ['2', ' question', 's'], '2 个问题', {}, div('flex items-center border-b border-border py-1.5'));
    const raw = el('div', undefined, { 'data-testid': 'user-message-content' });
    const collision = el('span', undefined, { class: 'tabular-nums text-muted-foreground' }, raw);
    for (const part of ['(', '3', ' tokens)']) text(part, collision);
    installZhCnPreload(win);
    while (veiled()) await delay(1);
    for (const { id, target, nodes, expected } of specs) {
        assert.equal(target.textContent, expected, id);
        let current = target.firstChild;
        for (const child of nodes) {
            assert.equal(current, child, id);
            current = current.nextSibling;
        }
        assert.equal(current, null, id);
    }
    voice.nodes[1].onclick();
    assert.equal(clicks, 1);
    for (const { id, nodes } of specs) {
        const number = nodes.find(node => node.nodeType === 3 && /^\d+$/.test(node.data));
        if (number) number.data = '1';
        const plural = nodes.find(node => node.nodeType === 3 && ['张图片', '行', '条结果'].includes(node.data));
        if (plural) plural.data = ({ '张图片': 'image', 行: 'line', '条结果': 'result' })[plural.data];
        if (['0312', '0313', '0314'].includes(id)) nodes[2].data = '';
    }
    await delay(5);
    for (const { id, target, expected } of specs) {
        const update = ['0075', '0115', '0289'].includes(id) ? expected : expected.replace(/^[^\d]*\d+/, s => s.replace(/\d+/, '1'));
        assert.equal(target.textContent, update, id);
    }
    const result = specs.find(spec => spec.id === '0312');
    result.nodes[2].remove();
    await delay(5);
    assert.equal(result.target.textContent, '1 条结果');
    assert.equal(rawLog.data, 'Settings');
    assert.equal(collision.textContent, '(3 tokens)');
}

async function auditAttributes() {
    const entries = JSON.parse(fs.readFileSync(0, 'utf8'));
    const { win, doc, element: el, text, veiled } = fixture();
    const id = value => ({ 'data-testid': value });
    const attributeOwner = new WeakMap();
    function render(scope, key, value, parent) {
        if (scope.ancestorTag) parent = el(scope.ancestorTag, undefined, {}, parent);
        if (scope.ancestorClass || scope.ancestorTestId) parent = el('div', undefined, {
            ...(scope.ancestorClass ? { class: scope.ancestorClass } : {}),
            ...(scope.ancestorTestId ? id(scope.ancestorTestId) : {}),
        }, parent);
        const node = el(scope.tag ?? 'button', undefined, {
            [key]: value, ...(scope.testId ? id(scope.testId) : {}),
            ...(scope.testIdPrefix ? id(scope.testIdPrefix + 'example') : {}),
            ...(scope.idPrefix ? { id: scope.idPrefix + 'example' } : {}),
            ...(scope.classes ? { class: scope.classes.join(' ') } : {}),
            ...(scope.role ? { role: scope.role } : {}),
            ...(scope.viewBox ? { viewBox: scope.viewBox } : {}),
            ...(scope.dataPage ? { 'data-page': '2' } : {}),
        }, parent);
        if (scope.owner) attributeOwner.set(node, scope.owner);
        return node;
    }
    const rows = entries.flatMap(entry => entry.scopes.map(scope => {
        const value = entry.en ?? entry.sample;
        const node = render(scope, entry.attr, value);
        let expected = entry.zh;
        if (entry.pattern && !entry.format) {
            const groups = new RegExp(entry.pattern, 'u').exec(value);
            assert.ok(groups, entry.id);
            expected = expected.replace(/\$(\d+)/g, (_, idx) => groups[Number(idx)] ?? '');
        }
        if (entry.format === 'plan') expected = '计划共 5 步，已完成 2 步。' + expected;
        if (entry.format === 'image') {
            const more = entry.id !== 'TEM-0111';
            if (more) {
                const badge = el('span', undefined, {}, node);
                text('+', badge);
                text('2', badge);
            }
            expected = '打开第 2 张图片，共 5 张' + (entry.id === 'TEM-0112' ? '' : '，Example') + (more ? '，另有 2 张' : '');
        }
        return { entry, node, expected };
    }));
    const outside = el('button', undefined, { 'aria-label': 'More actions for Settings', title: 'Rename Settings' });
    const fake = el('img', undefined, { alt: 'User uploaded image',
        class: 'h-24 w-24 rounded-md border border-border object-cover transition-opacity hover:opacity-90' });
    const path = el('nav', undefined, { 'aria-label': 'File path breadcrumbs' });
    const segment = el('div', undefined, { 'data-uri': 'file:///plan' }, path);
    const file = el('button', 'plan', { 'aria-label': 'More actions for Settings', title: 'rules' }, segment);
    const plan = el('button', undefined, { ...id('step-plan-chip'), 'aria-label': '2/5 steps · 1 failed · 2 skipped. Hide plan' });
    const model = el('button', undefined, { ...id('model-selector-mode-pill'), 'aria-label': 'Change Planner model, currently Settings. Special mode' });
    const history = el('button', undefined, { ...id('browser-history-delete-item'), 'aria-label': 'Remove from history' });
    const tiles = [
        ['2 more', false, 'TEM-0112', '打开第 2 张图片，共 5 张，2 more'],
        ['2 more', true, 'TEM-0112', '打开第 2 张图片，共 5 张，另有 2 张'],
        ['Plan', false, 'TEM-0111', '打开第 2 张图片，共 5 张，Plan'],
        ['Plan, 2 more', true, 'TEM-0110', '打开第 2 张图片，共 5 张，Plan，另有 2 张'],
    ].map(([tail, more, rule, expected]) => {
        const label = 'Open image 2 of 5, ' + tail;
        const hit = entries.find(entry => entry.format === 'image' && new RegExp(entry.pattern, 'u').test(label));
        assert.equal(hit.id, rule);
        const tile = el('button', undefined, { ...id('image-strip-tile'), 'aria-label': label });
        if (more) {
            const badge = el('span', undefined, {}, tile);
            text('+', badge);
            text('2', badge);
        }
        return [tile, expected];
    });
    const altTile = el('button', undefined, { ...id('image-strip-tile'), 'aria-label': 'Open image 1 of 3, Review, 2 more' });
    const title = el('span', undefined, { title: 'Error' });
    const user = el('div', undefined, id('file-title-name'));
    const hidden = el('button', undefined, { ...id('subagent-permission-source'), 'aria-label': 'Open Subagent: Plan' }, user);
    const announcement = el('div', 'Still thinking, 15 seconds', { id: 'a11y-live-announcer-polite' });
    const queued = el('div', 'Message queued. 2 messages in queue. Sends after agent finishes working. Actions available: Send Now, Edit, Delete',
        { id: 'a11y-live-announcer-assertive' });
    const attrNode = rows.find(row => row.entry.id === 'TEM-0008').node;
    const previousDocument = global.document;
    global.document = doc;
    installZhCnPreload(win, { executeInMainWorld: ({ func, args }) => {
        if (func.name !== 'hasAuditAttributeOwner') return false;
        const [key, index, anchor] = args;
        const node = doc.querySelectorAll('[' + key + ']')[index];
        const expectedOwner = attributeOwner.get(node);
        if (expectedOwner && !node.__reactFiber$fixture) {
            node.__reactFiber$fixture = { return: { type: new Function('/* ' + expectedOwner + ' */') } };
            node.__reactProps$fixture = { [key]: node.getAttribute(key) };
        }
        return func(key, index, anchor);
    } });
    while (veiled()) await delay(1);
    assert.equal(history.getAttribute('aria-label'), '从历史记录中移除');
    for (const [tile, expected] of tiles) assert.equal(tile.getAttribute('aria-label'), expected);
    for (const { entry, node, expected } of rows) assert.equal(node.getAttribute(entry.attr), expected, entry.id);
    assert.equal(path.getAttribute('aria-label'), '文件路径导航');
    assert.equal(file.textContent, 'plan');
    assert.equal(file.getAttribute('title'), 'rules');
    assert.equal(file.getAttribute('aria-label'), 'More actions for Settings');
    assert.equal(outside.getAttribute('aria-label'), 'More actions for Settings');
    assert.equal(outside.getAttribute('title'), 'Rename Settings');
    assert.equal(fake.getAttribute('alt'), 'User uploaded image');
    assert.equal(title.getAttribute('title'), 'Error');
    assert.equal(hidden.getAttribute('aria-label'), 'Open Subagent: Plan');
    assert.equal(plan.getAttribute('aria-label'), '计划共 5 步，已完成 2 步，1 步失败，2 步已跳过。收起计划');
    assert.equal(model.getAttribute('aria-label'), '更改 Planner 模型，当前为 Settings. Special mode');
    assert.equal(altTile.getAttribute('aria-label'), '打开第 1 张图片，共 3 张，Review, 2 more');
    assert.equal(announcement.textContent, '仍在思考，已用时 15 秒');
    assert.equal(queued.textContent, '消息已排队。队列中有 2 条消息，将在智能体完成工作后发送。可立即发送、编辑或删除。');
    attrNode.setAttribute('aria-label', 'Open Subagent: Open/$1');
    path.setAttribute('aria-label', 'File path breadcrumbs');
    file.firstChild.data = 'rules';
    file.setAttribute('title', 'plan');
    await delay(5);
    assert.equal(attrNode.getAttribute('aria-label'), '打开子智能体 Open/$1');
    assert.equal(path.getAttribute('aria-label'), '文件路径导航');
    assert.equal(file.textContent, 'rules');
    assert.equal(file.getAttribute('title'), 'plan');
    attrNode.setAttribute('data-testid', 'user-defined-button');
    user.appendChild(altTile);
    await delay(5);
    assert.equal(attrNode.getAttribute('aria-label'), 'Open Subagent: Open/$1');
    assert.equal(altTile.getAttribute('aria-label'), 'Open image 1 of 3, Review, 2 more');
    global.document = previousDocument;
}

async function marketplace() {
    const f = fixture();
    const { element } = f;
    const address = 'demo+support' + '@' + 'example.invalid';
    const rows = [
        ['official', 'firebase', 'Set up Firebase in my app and connect it to a Firebase project', '在应用中设置 Firebase 并连接到 Firebase 项目'],
        ['partners', 'clerk', 'Set up organizations for my B2B app', '为 B2B 应用设置组织'],
        ['partners', 'intercom', `Summarize every Intercom conversation from ${address}`, `总结来自 ${address} 的所有 Intercom 对话`],
        ['partners', 'ping-identity-pingone', `Investigate audit logs for suspicious activity, ${address} had trouble signing on this afternoon. What happened?`, `检查审计日志中的异常活动。${address} 今天下午登录遇到困难，发生了什么？`],
        ['partners', 'vasara', 'Wyszukaj orzecznictwo, w którym sądy uznały zastrzeżoną w umowie karę umowną za rażąco wygórowaną i dokonały jej miarkowania.', '查找法院认定合同约定的违约金显著过高并予以调减的判例。'],
        ['partners', 'vasara', 'Rask teismų sprendimus, kuriuose sutartyje numatytos netesybos pripažintos aiškiai per didelėmis ir sumažintos.', '查找法院认定合同约定的违约金明显过高并予以调减的裁决。'],
    ];
    const checks = [];
    const submitted = [];
    const dismissed = [];
    const detailList = element('div', undefined, { 'data-testid': 'plugin-suggested-prompt-list' });
    const home = element('div', undefined, { 'data-testid': 'suggested-actions-section' });
    const add = (market, plugin, prompt, expected, details, published = true) => {
        const dismissKey = (published ? `antigravity-plugins-${market}/${plugin}` : `local:${plugin}`) + ':' + prompt;
        const parent = details ? detailList : element('div', undefined, {}, home);
        const dataTestId = details ? 'plugin-suggested-prompt-row' : `suggested-action-row-${plugin}`;
        const button = element('button', undefined, { 'data-testid': dataTestId }, parent);
        const label = element('span', prompt, { class: details ? 'text-foreground min-w-0 flex-1'
            : 'text-secondary-foreground truncate transition-colors' }, details ? element('div', undefined, {}, button) : button);
        const submit = () => submitted.push(details ? '[skill](slashCommand;skill) ' + prompt : prompt);
        button['__reactFiber$fixture'] = details ? {
            memoizedProps: { onClick: submit }, key: prompt, return: {
                memoizedProps: { prompts: [prompt], pluginName: plugin }, return: {
                    memoizedProps: { catalogId: published ? plugin : undefined, installDir: undefined },
                },
            },
        } : { memoizedProps: { onClick: submit }, return: { key: dismissKey } };
        const dismiss = () => dismissed.push(dismissKey);
        checks.push({ button, label, prompt, expected, dismissKey, details, dismiss });
    };
    for (const [market, plugin, prompt, expected] of rows) {
        add(market, plugin, prompt, expected, true);
        add(market, plugin, prompt, expected, false);
    }
    add('partners', rows[0][1], rows[0][2], rows[0][2], false);
    add('official', rows[0][1], rows[0][2], rows[0][2], false, false);
    add('official', rows[0][1], rows[0][2], rows[0][2], true, false);
    const invalid = 'Summarize every Intercom conversation from a name';
    add('partners', 'intercom', invalid, invalid, true);
    const outsidePrompt = 'Summarize every Intercom conversation from ' + address;
    const unrelated = element('span', outsidePrompt);
    const dispose = installZhCnPreload(f.win, { executeInMainWorld: ({ func, args }) => {
        const previous = globalThis.document;
        globalThis.document = f.doc;
        try { return func(...args); } finally { globalThis.document = previous; }
    } });
    while (f.veiled()) await delay(1);
    for (const { button, label, expected, prompt, dismissKey, details, dismiss } of checks) {
        assert.equal(label.textContent, expected);
        const fiber = button['__reactFiber$fixture'];
        fiber.memoizedProps.onClick();
        assert.equal(submitted.at(-1), details ? '[skill](slashCommand;skill) ' + prompt : prompt);
        if (!details) {
            assert.equal(fiber.return.key, dismissKey);
            dismiss();
            assert.equal(dismissed.at(-1), dismissKey);
        }
    }
    assert.equal(unrelated.textContent, outsidePrompt);
    dispose();
}

async function batchThreeTemplates() {
    const f = fixture();
    const schedule = { 'data-testid': 'automation-schedule-value' };
    const next = { 'data-testid': 'automation-next-run' };
    const preview = { 'data-testid': 'new-sidecar-summary' };
    const cron = [
        ['Every hour at :00', '每小时第 00 分钟运行'],
        ['every hour at :05 on Mondays', '每小时第 05 分钟运行（周一）'],
        ['Every hour, 9 AM to 5 PM, on weekdays', '上午 9 点至下午 5 点每小时运行一次（工作日）'],
        ['Every hour, 12 AM to 12 PM, on Mon, Wed and Fri UTC', '凌晨 0 点至中午 12 点每小时运行一次（周一、周三和周五） UTC'],
        ['Monthly on the 1st at 9:00 AM', '每月 1 日 上午 9:00'],
        ['Monthly on the 2nd at 12:00 PM', '每月 2 日 中午 12:00'],
        ['Monthly on the 3rd at 12:05 AM', '每月 3 日 凌晨 0:05'],
        ['Monthly on the 11th at 12:10 PM PDT', '每月 11 日 中午 12:10 PDT'],
        ['Monthly on the 31st at 4:00 PM', '每月 31 日 下午 4:00'],
        ['Daily at 9:00 AM and 5:00 PM', '每天上午 9:00、下午 5:00'],
        ['Sundays at 9:00 AM', '每逢周日上午 9:00'],
        ['Mon, Wed and Fri at 9:00 AM', '每逢周一、周三和周五上午 9:00'],
        ['Every hour on weekends', '每小时运行一次（周末）'],
        ['Next run tomorrow around 09:00', '下次预计于明天 09:00 运行', next],
        ['Next run today around 9:15 PM GMT+5:30', '下次预计于今天 下午 9:15 运行 GMT+5:30', next],
        ['Next run on Tuesday around 9:00 AM America/Los_Angeles', '下次预计于周二 上午 9:00 运行 America/Los_Angeles', next],
        ['Next run on December 25 around 12:00 PM PST', '下次预计于12 月 25 日 中午 12:00 运行 PST', next],
        ['Daily at 9:00 AM GMT+8 · This computer', '每天上午 9:00 GMT+8 · 此计算机', preview],
    ];
    for (const n of [0, 1, 2, 3]) {
        cron.push([`Every ${n} minute${n === 1 ? '' : 's'}`, `每隔 ${n} 分钟运行一次`]);
        cron.push([`Every ${n} hour${n === 1 ? '' : 's'} on Sundays`, `每隔 ${n} 小时运行一次（周日）`]);
    }
    const assertions = cron.map(([input, expected, attrs = schedule]) => [f.element('span', input, attrs), expected]);
    for (const n of [1, 2]) {
        const plural = n === 1 ? '' : 's';
        const plugins = `${n} plugin${plural}`;
        for (const [source, expected] of [
            [`${plugins}, all already installed. Adding the bundle installs plugins it gains later.`, `共 ${n} 个插件，均已安装。添加此插件包后，今后新增的插件也会自动安装。`],
            [`${plugins}. Adding the bundle installs plugins it gains later.`, `共 ${n} 个插件。添加此插件包后，今后新增的插件也会自动安装。`],
            [`${plugins}. Add bundle installs ${n === 1 ? 'it' : 'all of them'}.`,
                n === 1 ? '共 1 个插件。添加插件包即可安装。' : '共 2 个插件。添加插件包即可安装其中的插件。'],
            [`${n} MCP server${plural} failed to start`, `${n} 个 MCP 服务器启动失败`],
            [`${n} tool${plural} · sign in for more`, `${n} 个工具 · 登录以使用更多工具`],
            [`Added Settings and installed ${plugins}.`, `已添加 Settings 并安装 ${n} 个插件。`],
            [`${n} skill${plural} uploaded to Remote`, `已将 ${n} 个技能上传到远程环境`],
            [`${plugins}. Add bundle installs 1; the ones you already have stay as they are.`, `共 ${n} 个插件。添加插件包将安装其中 1 个，已安装的插件保持不变。`],
            [`${plugins}. Managed by your organization.`, `共 ${n} 个插件。由您的组织管理。`],
            [`${plugins}. Managed by your organization. Disabling the bundle turns off its plugins.`, `共 ${n} 个插件。由您的组织管理。停用插件包也会停用其中的插件。`],
            [`${plugins}. Disabling or removing the bundle applies only to the ones it installed.`, `共 ${n} 个插件。停用或移除插件包仅影响通过此包安装的插件。`],
        ]) assertions.push([f.element('span', source), expected]);
    }
    for (const [source, expected] of [
        ['my-skill uploaded to Remote', '已将技能 my-skill 上传到远程环境'],
        ['Declined invite to Settings', '已拒绝加入 Settings 的邀请'],
        ['1 project invitation', '1 份项目邀请'],
        ['Branch feat/Open no longer exists', '分支 feat/Open 已不存在'],
        ['If build-box is a Cloudtop, open it in', '如果 build-box 是 Cloudtop，请在以下位置打开'],
    ]) assertions.push([f.element('span', source), expected]);
    const protectedData = f.element('span', 'Daily at 9:00 AM', { 'data-testid': 'automation-name' });
    const dispose = installZhCnPreload(f.win);
    while (f.veiled()) await delay(1);
    for (const [node, expected] of assertions) assert.equal(node.textContent, expected);
    assert.equal(protectedData.textContent, 'Daily at 9:00 AM');
    dispose();
}
async function mixedSlots() {
    const f = fixture();
    const { element } = f;
    const testId = id => ({ 'data-testid': id });
    const turn = element('div', undefined, { ...testId('agent-response'), 'data-quotable': 'true' });
    const bubble = element('div', undefined, testId('agent-message-bubble'), turn);
    const error = element('div', 'Something went wrong.', { class: 'text-error text-base select-text' }, bubble);
    const compacted = element('span', 'The conversation was compacted while generating this response.', {}, bubble);
    const footer = element('button', 'Retry', {}, bubble);
    const md = element('div', undefined, { 'data-markdown-root': '' }, bubble);
    const raw = [element('p', 'Something went wrong.', {}, md), element('code', 'Settings', {}, md),
        element('blockquote', 'Settings', {}, md), element('div', 'Settings', { class: 'markdown-frontmatter' }, bubble),
        element('div', 'Settings', { 'data-quotable': 'true' }, bubble)];
    const content = element('div', undefined, testId('commentable-content'));
    raw.push(element('div', 'Settings', {}, content));
    raw.push(element('div', 'Delete', { 'data-line-number': '1' }, content));
    const controls = element('div', undefined, { 'data-find-ignore': 'true' }, content);
    const box = element('div', undefined, { ...testId('comment-box'), 'data-find-ignore': 'true' }, controls);
    const commentControls = ['Add Comment', 'Comment (2)', 'Delete', 'Cancel'].map((text, index) =>
        element('button', text, { 'aria-label': 'Cancel' }, index === 1 ? controls : box));
    const submit = element('button', 'Submit', testId('comment-box-submit'), box);
    const editor = element('textarea', 'Settings', { value: 'Settings', placeholder: 'Leave a comment' }, controls);
    editor.value = 'Cancel';
    const feed = element('div', undefined, testId('feed-reply'));
    const replyText = 'Reply, or approve with changes…';
    const reply = element('textarea', 'Settings', { placeholder: replyText, 'aria-label': replyText, value: 'Settings' }, feed);
    reply.value = 'Cancel';
    const alert = element('div', 'Something went wrong.', { role: 'alert' }, feed);
    const unmounted = element('button', replyText, testId('feed-reply-placeholder'));
    const native = element('input', undefined, { placeholder: 'Type your own answer', value: 'Cancel' });
    const option = element('option', 'Settings', {}, element('select'));
    const toolbar = element('div', undefined, { class: 'pdf-toolbar' });
    const zoom = element('button', undefined, { title: 'Zoom In', 'data-tooltip': 'Zoom In', 'data-tooltip-id': 'Zoom In' }, toolbar);
    const unrelated = element('button', undefined, { 'data-tooltip': 'Zoom In', 'data-tooltip-id': 'Zoom In' });
    const thinking = element('button', 'Thought Process', testId('thinking-collapsible-trigger'), turn);
    const duration = element('button', 'Thought for 12s', testId('thinking-collapsible-trigger'));
    raw.push(element('div', 'Thought Process', { 'data-markdown-root': '' }, turn));
    raw.push(element('div', 'Thought Process', testId('session-live-thinking-body'), turn));
    const effort = element('span', 'Extra High', { ...testId('model-selector-effort-option'), 'data-effort': 'xhigh' });
    const modelTrigger = element('button', undefined, testId('model-selector-trigger'));
    const modelLabel = element('span', 'Gemini 4', {}, modelTrigger);
    const effortTrigger = element('span', 'Extra High', { class: 'opacity-70' }, modelLabel);
    raw.push(element('span', 'Extra High'));
    const frame = element('iframe', undefined, { title: 'Settings' });
    raw.push(element('p', 'Settings', {}, frame));
    const cards = ['Build me a web app', 'Add a Gemini feature to my app',
        'Bring over my setup from other Agentic Developer Tools'].map(x => element('button', x));
    const terms = element('div', 'By using this app, you agree to its');
    const link = element('a', 'Terms of Service', { href: 'https://antigravity.google/terms' }, terms);
    const business = element('div', 'For Antigravity Business consumption options, see');
    const docs = element('a', 'documentation', { href: 'https://antigravity.google/docs/enterprise' }, business);
    const disclaimerText = 'Google does not control the availability or functionality of third party developer tools. ' +
        'Your data from third party developer tools connected to your Antigravity instance may be shared with Google. ' +
        'Google will protect any such data in accordance with the Google Privacy Policy, found here: ';
    const disclaimer = element('p', disclaimerText, testId('third-party-tools-disclaimer'));
    const policyAnchor = element('a', 'https://policies.google.com/privacy',
        { href: 'https://policies.google.com/privacy' }, disclaimer);
    const original = raw.map(node => node.textContent);
    const previousDocument = global.document;
    global.document = f.doc;
    const dispose = installZhCnPreload(f.win, { executeInMainWorld: ({ func, args }) => func(...args) });
    while (f.veiled()) await delay(1);
    assert.equal(error.textContent, '出了点问题。');
    assert.equal(compacted.textContent, '生成此回复时，对话已被压缩。');
    assert.equal(footer.textContent, '重试');
    assert.deepEqual(commentControls.map(node => node.textContent), ['添加评论', '评论（2）', '删除', '取消']);
    assert.equal(commentControls.at(-1).getAttribute('aria-label'), 'Cancel');
    assert.equal(submit.textContent, '提交');
    for (const textarea of [editor, reply]) {
        assert.equal(textarea.value, 'Cancel');
        assert.equal(textarea.getAttribute('value'), 'Settings');
        assert.equal(textarea.textContent, 'Settings');
    }
    assert.equal(reply.getAttribute('placeholder'), '回复，或提出修改后批准…');
    assert.equal(reply.getAttribute('aria-label'), replyText);
    assert.equal(alert.textContent, '出了点问题。');
    assert.equal(unmounted.textContent, '回复，或提出修改后批准…');
    assert.equal(native.getAttribute('placeholder'), '输入你自己的答案');
    assert.equal(native.getAttribute('value'), 'Cancel');
    assert.equal(option.textContent, 'Settings');
    assert.equal(frame.getAttribute('title'), 'Settings');
    assert.equal(zoom.getAttribute('title'), '放大');
    assert.equal(zoom.getAttribute('data-tooltip'), '放大');
    for (const node of [zoom, unrelated]) assert.equal(node.getAttribute('data-tooltip-id'), 'Zoom In');
    assert.equal(unrelated.getAttribute('data-tooltip'), 'Zoom In');
    assert.equal(thinking.textContent, '思考过程');
    assert.equal(duration.textContent, '已思考 12 秒');
    assert.equal(effort.textContent, '极高');
    assert.equal(effortTrigger.textContent, '极高');
    assert.equal(effort.getAttribute('data-effort'), 'xhigh');
    assert.deepEqual(raw.map(node => node.textContent), original);
    assert.deepEqual(cards.map(node => node.textContent), ['帮我构建一个 Web 应用', '为我的应用添加 Gemini 功能',
        '迁移我在其他智能体开发工具中的配置']);
    assert.equal(terms.firstChild.data, '使用此应用即表示你同意其');
    assert.equal(terms.firstChild.nextSibling, link);
    assert.equal(link.getAttribute('href'), 'https://antigravity.google/terms');
    assert.equal(business.firstChild.data, '有关 Antigravity Business 的用量选项，请参阅');
    assert.equal(business.firstChild.nextSibling, docs);
    assert.equal(docs.textContent, '文档');
    assert.equal(docs.getAttribute('href'), 'https://antigravity.google/docs/enterprise');
    assert.match(disclaimer.firstChild.data, /^Google 无法控制/);
    assert.equal(disclaimer.firstChild.nextSibling, policyAnchor);
    assert.equal(policyAnchor.textContent, policyAnchor.getAttribute('href'));

    commentControls[1].firstChild.data = 'Comment (3)';
    const inserted = element('button', 'Cancel', {}, controls);
    raw[0].firstChild.data = 'Retry';
    raw[0].setAttribute('title', 'Settings');
    reply.setAttribute('placeholder', 'Type your own answer');
    reply.setAttribute('aria-label', 'Cancel');
    zoom.setAttribute('data-tooltip', 'Zoom In');
    unrelated.setAttribute('data-tooltip', 'Zoom Out');
    await delay(0);
    assert.equal(commentControls[1].textContent, '评论（3）');
    assert.equal(inserted.textContent, '取消');
    assert.equal(raw[0].textContent, 'Retry');
    assert.equal(raw[0].getAttribute('title'), 'Settings');
    assert.equal(reply.getAttribute('placeholder'), '输入你自己的答案');
    assert.equal(reply.getAttribute('aria-label'), 'Cancel');
    assert.equal(zoom.getAttribute('data-tooltip'), '放大');
    assert.equal(unrelated.getAttribute('data-tooltip'), 'Zoom Out');
    dispose();
    global.document = previousDocument;
}
async function indexOrder() {
    const f = fixture();
    const templates = [
        { pattern: '^Hello (\\d{1,2}) things$', replacement: 'first $1' },
        { pattern: '^(Hello 12) things$', replacement: 'second $1' },
        { pattern: '^Whatever|Welcome$', replacement: 'fallback' },
        { pattern: '^Welcome (home)$', replacement: 'fourth $1' },
        { pattern: '^(\\d{1,2}) cats$', replacement: 'fifth $1' },
        { pattern: '^Start (ok)$', replacement: 'sixth $1' },
        { pattern: '^Tail (ok) \\+\\?', replacement: 'seventh $1' },
        { pattern: '^(a|b)\\d{1,2} End!', replacement: 'eighth $1' },
    ];
    const source = ['Hello 12 things', 'Welcome home', 'Welcome', '12 cats', '123 cats',
        'Start ok', 'Tail ok +?', 'a2 End!', 'Whatever else'];
    const nodes = source.map(text => f.element('span', text));
    const dispose = installZhCnPreload(f.win, { dictionary: {}, templates });
    await delay(0);
    const linear = text => {
        for (const { pattern, replacement } of templates) {
            const regex = new RegExp(pattern, 'u');
            if (regex.test(text)) return text.replace(regex, replacement);
        }
        return text;
    };
    assert.deepEqual(nodes.map(node => node.textContent), source.map(linear));
    dispose();
}


async function phase5Settings() {
    const f = fixture();
    const el = f.element;
    const portal = el('div', undefined, { 'data-base-ui-portal': '' });
    const modal = el('div', undefined, { role: 'dialog', class: 'agy-dialog settings-modal-container' }, portal);
    el('div', undefined, { 'data-testid': 'settings-sidebar' }, modal);
    const content = el('div', undefined, {}, modal);
    const expected = [];
    const add = (tag, source, target, attrs, parent) => {
        const node = el(tag, source, attrs, parent);
        expected.push([node, target]);
        return node;
    };
    const options = el('div', undefined, { role: 'group', 'data-slot': 'toggle-group' }, content);
    for (const [source, target] of [
        ['Queue', '排队'], ['Default', '默认'], ['Verbose', '详细'], ['Strong', '高对比度'],
        ['Narrow', '窄'], ['Wide', '宽'], ['Fill', '铺满'], ['Send Immediately', '立即发送'],
        ['Bottom Panel', '底部面板'], ['Google Sans', 'Google Sans'],
    ]) {
        add('button', source, target, { 'aria-pressed': 'false' }, options);
    }
    for (const [source, target] of [
        ['Give Feedback', '提供反馈'], ['Provide Feedback', '提供反馈'],
        ['Send after the current tool call.', '在当前工具调用结束后发送。'],
        ['Queue until after the current turn.', '排队等待，直到当前轮次结束后发送。'],
        ['Press Ctrl+Enter to send, Enter for a new line.', '按 Ctrl+Enter 发送，按 Enter 换行。'],
        ['Block all browser JavaScript execution.', '禁止执行任何浏览器 JavaScript。'],
        ['Alt+Enter Queues after the turn', 'Alt+Enter 排队，当前轮次结束后发送'],
        ['External Browser', '外部浏览器'],
    ]) add('span', source, target, { role: 'tooltip' }, content);

    const trigger = el('button', undefined, {
        class: 'agy-select-trigger capitalize', 'aria-labelledby': 'theme-preset-label-1 dropdown-value-1',
        'aria-expanded': 'false',
    }, content);
    add('span', 'Default Dark', '默认深色', { id: 'dropdown-value-1' }, trigger);
    const popupPortal = el('div', undefined, { 'data-base-ui-portal': '' }, portal);
    const popup = el('div', undefined, { 'data-select-popup': '', role: 'listbox', id: 'settings-options' }, popupPortal);
    for (const [source, target] of [
        ['Default', '默认'], ['Strong', '高对比度'], ['Default Light', '默认浅色'],
        ['Legacy Dark', '经典深色'], ['Legacy Light', '经典浅色'], ['Catppuccin', 'Catppuccin'],
        ['Dracula', 'Dracula'], ['Tokyo Night', 'Tokyo Night'],
    ]) add('div', source, target, { role: 'option', 'data-value': source }, popup);
    const foreign = el('div', undefined, { 'data-select-popup': '', role: 'listbox', id: 'branch-options' }, popupPortal);
    const native = el('select', undefined, { class: 'absolute inset-0 h-full w-full cursor-pointer opacity-0' }, content);
    const nativeOption = add('option', 'Default', '默认', { value: 'Default' }, native);
    add('option', 'Default', 'Default', {}, native);
    const hooks = el('select', undefined, { class: 'p-1 border rounded-md bg-muted text-foreground' }, content);
    add('option', 'All tools (*)', '所有工具（*）', { value: '*' }, hooks);
    for (const word of ['Default', 'Strong', 'Queue', 'Fill']) {
        add('code', word, word, {}, content);
        add('code', word, word, {});
        add('span', word, word, { 'data-testid': 'branch-pill-label' });
        add('div', word, word, { 'data-testid': 'branch-option', role: 'option' }, foreign);
        add('button', word, word, { class: 'agy-select-trigger' });
        add('div', word, word, { role: 'option' }, foreign);
        add('span', word, word, {}, content);
    }
    const scopedHelp = add('button', undefined, '', { 'aria-label': 'Strong' }, options);
    const foreignHelp = add('button', undefined, '', { 'aria-label': 'Strong' });
    for (const [id, model] of [['orchestrator-model', 'Gemini 4 Neon'], ['orchestrator-executor-model', 'Gemini 4 Hydrogen']]) {
        const row = el('div', undefined, { 'data-testid': id }, content);
        const trigger = el('button', undefined, { class: 'agy-select-trigger' }, row);
        const value = el('span', undefined, { id: `orchestrator-picker-value-${id}` }, trigger);
        add('span', model, model, { class: 'min-w-0 truncate' }, value);
        add('span', 'Extra High', '极高', { class: 'shrink-0 opacity-70' }, value);
        add('span', 'Extra High', 'Extra High', { class: 'min-w-0 truncate' }, value);
        add('span', 'Queue', 'Queue', { class: 'min-w-0 truncate' }, value);
        add('span', 'Settings', 'Settings', { class: 'min-w-0 truncate' }, value);
    }
    const dispose = installZhCnPreload(f.win);
    await delay(30);
    assert.equal(popup.firstChild.textContent, 'Default');
    trigger.setAttribute('aria-controls', 'settings-options');
    trigger.setAttribute('aria-expanded', 'true');
    await delay(0);
    for (const [node, target] of expected) assert.equal(node.textContent, target);
    assert.equal(nativeOption.getAttribute('value'), 'Default');
    assert.equal(scopedHelp.getAttribute('aria-label'), '高对比度');
    assert.equal(foreignHelp.getAttribute('aria-label'), 'Strong');
    dispose();
}

async function phase5QuotaAndDanger() {
    const f = fixture();
    const prefix = 'You have used some of your';
    const rows = new Map([
        ['Gemini Models', 'Gemini 模型'], ['Claude and GPT Models', 'Claude 与 GPT 模型'],
        ['Weekly Limit Remaining', '每周额度剩余'], ['five hour limit remaining', '5 小时额度剩余'],
        ['Daily Limit Remaining', '每日额度剩余'], ['Monthly Limit Remaining', '每月额度剩余'],
        [`${prefix} weekly limit, it will fully refresh in 4 days, 7 hours.`, '您已使用部分每周额度，将在 4 天 7 小时后完全重置。'],
        [`${prefix} 5-hour limit, it will fully refresh in 4 hours, 4 minutes.`, '您已使用部分 5 小时额度，将在 4 小时 4 分钟后完全重置。'],
        [`${prefix} daily limit, it will fully refresh in 1 minute and 1 second.`, '您已使用部分每日额度，将在 1 分钟 1 秒后完全重置。'],
        [`${prefix} monthly limit, it will fully refresh in 1 day, 1 hour, 2 minutes, and 3 seconds.`, '您已使用部分每月额度，将在 1 天 1 小时 2 分钟 3 秒后完全重置。'],
        ['Resets in <1m', '将在 1 分钟内重置'], ['Resets in 2d 5h', '将在 2 天 5 小时后重置'],
        ['Resets in 2d', '将在 2 天后重置'], ['Resets in 4h 4m', '将在 4 小时 4 分钟后重置'],
        ['Resets in 4h', '将在 4 小时后重置'], ['Resets in 7m', '将在 7 分钟后重置'],
        ['Delete project', '删除项目'], ['Copy Link', '复制链接'], ['No plugins found', '未找到插件'],
        ['External Browser (Default)', '外部浏览器（默认）'], ['3 running subagents', '3 个运行中的子智能体'],
        ['Push failed', '推送失败'], ['Waiting for approval to run (unsandboxed): build.ps1', '正在等待批准在沙盒外运行：build.ps1'],
        ['Waiting for approval to access', '正在等待批准访问'],
    ]);
    const expected = Array.from(rows, ([source, target]) => [f.element('span', source), target]);
    function row(hasAction) {
        const row = f.element('div');
        const description = f.element('span', undefined, { class: 'text-sm text-muted-foreground whitespace-pre-wrap' }, f.element('div', undefined, {}, row));
        if (hasAction) {
            const button = f.element('button', 'Delete ', { 'data-testid': 'delete-project-button' }, f.element('div', undefined, {}, row));
            f.text('Project', button);
            expected.push([button, '删除项目']);
        }
        return f.element('span', undefined, {}, description);
    }
    for (const [name, count, target, split] of [
        ['Settings', '3 active conversations', '永久删除 Settings，同时包含 3 个活跃对话。', true],
        ['Delete project', '1 active conversation and 2 archived conversations', '永久删除 Delete project，同时包含 1 个活跃对话和 2 个已归档对话。', false],
        ['Copy Link', '2 active conversations, 1 archived conversation', '永久删除 Copy Link，同时包含 2 个活跃对话和 1 个已归档对话。', true],
        ['Default', '1 archived conversation', '永久删除 Default，同时包含 1 个已归档对话。', false],
        ['Queue', null, '永久删除 Queue。', true],
    ]) {
        const span = row(true);
        f.text(split ? 'Permanently delete' : 'Permanently delete ', span);
        if (split) f.text(' ', span);
        const nameNode = f.element('strong', name, {}, span);
        if (count) {
            f.text(' including ', span);
            f.element('strong', count, {}, span);
        }
        f.text('.', span);
        expected.push([span, target], [nameNode, name]);
    }
    const flattened = row(true);
    f.text('Permanently delete demo including 3 active conversations.', flattened);
    expected.push([flattened, '永久删除 demo，同时包含 3 个活跃对话。']);
    const unrelated = row(false);
    f.text('Permanently delete demo including 3 active conversations.', unrelated);
    expected.push([unrelated, 'Permanently delete demo including 3 active conversations.']);
    const dispose = installZhCnPreload(f.win);
    await delay(30);
    for (const [node, target] of expected) assert.equal(node.textContent, target);
    dispose();
}

async function phase5Catalog() {
    const f = fixture();
    const expected = [
        ['Unlock the power of agent swarms.', '释放智能体集群协同的强大能力。'],
        ['Search, upload, download, and share files.', '搜索、上传、下载和共享文件。'],
        ['Check availability, schedule events, and RSVP.', '查看空闲时段、安排日程并回复邀请。'],
        ['Using the Google Antigravity Python SDK to build AI agents', '使用 Google Antigravity Python SDK 构建 AI 智能体。'],
        ["Connect Harvey's legal AI to Antigravity for general legal Q&A, Vault project document analysis, and specialized knowledge source research.", '将 Harvey 的法律 AI 接入 Antigravity，用于日常法律问答、Vault 项目文档分析及专业知识库检索。'],
        ["ONLY for the native-swarm worker whose brief says it is the narrator. It watches the board and keeps the facts behind the user's Overview (view.json) current. Coordinators and other workers: do not load this.", '仅供任务说明指定为记录员的集群工作智能体使用。跟踪消息板，确保用户「概览」所用的事实记录（view.json）保持最新。协调者和其他工作智能体请勿加载。'],
        ['Google Drive', 'Google Drive'], ['Google Calendar', 'Google Calendar'],
        ['Google Antigravity SDK', 'Google Antigravity SDK'], ['codex-commander.md', 'codex-commander.md'],
    ].map(([source, target]) => [f.element('span', source), target]);
    const ruleContent = f.element('div', undefined, { class: 'markdown-body' });
    const excerpt = f.element('p', 'Unlock the power of agent swarms.', {}, ruleContent);
    expected.push([excerpt, 'Unlock the power of agent swarms.']);
    const dispose = installZhCnPreload(f.win);
    await delay(30);
    for (const [node, target] of expected) assert.equal(node.textContent, target);
    dispose();
}


// The 42 cases recorded by the Phase 6A offline replay, with Phase 6B expectations.
async function phase6Replay() {
    const f = fixture();
    const { element: el } = f;
    const id = name => ({ 'data-testid': name });
    const row = el('button', undefined, id('model-selector-item'));
    const label = el('span', undefined, id('model-selector-row-label'), row);
    const group = el('button', undefined, id('model-selector-effort-group-row'));
    const trigger = el('button', undefined, id('model-selector-trigger'));
    const triggerLabel = el('span', undefined, {}, trigger);
    const branch = el('button', undefined, id('branch-option'));
    const checks = [
        [el('span', 'Gemini 4 Neon Medium', { class: 'truncate' }, label), 'Gemini 4 Neon 中'],
        [el('span', 'Gemini 4 Hydrogen Extra High', { class: 'truncate' }, el('span', undefined, id('model-selector-row-label'), row)), 'Gemini 4 Hydrogen 极高'],
        [el('span', 'New', {}, label), '新'],
        [el('span', 'Default', id('model-selector-effort-group'), group), 'Default'],
        [el('span', 'Medium', { class: 'shrink-0 opacity-70' }, group), '中'],
        [el('span', 'Extra High', id('model-selector-effort-option')), '极高'],
        [el('span', 'Orchestrator'), '协调智能体'],
        [el('span', 'Gemini 4 Neon Extra High', id('model-selector-orchestrator-model')), 'Gemini 4 Neon 极高'],
        [el('span', 'Default (Gemini Pro)', id('model-selector-orchestrator-model')), '默认（Gemini Pro）'],
        [el('span', ' Extra High', { class: 'opacity-70' }, triggerLabel), ' 极高'],
        [el('span', ' Extra High · 1M', { class: 'opacity-70' }, triggerLabel), ' 极高 · 1M'],
        [el('span', ' Gemini 4 Neon Extra High', { class: 'opacity-70' }, triggerLabel), ' Gemini 4 Neon 极高'],
        [el('button', undefined, { 'data-tooltip': 'Close' }), '关闭', 'data-tooltip'],
        [el('button', undefined, { 'aria-label': 'Close' }), '关闭', 'aria-label'],
        [el('button', undefined, { title: 'Close' }), '关闭', 'title'],
        [el('span', 'New', {}, branch), 'New'],
        [el('span', 'Worktree', {}, branch), 'Worktree'],
    ];
    for (const [value, expected] of [
        ["Weekly limit", "每周额度"],
        ["Daily limit", "每日额度"],
        ["Monthly limit", "每月额度"],
        ["5h limit", "5 小时额度"],
        ["1d limit", "1 天限额"],
        ["10m limit", "10 分钟限额"],
        ["15s limit", "15 秒限额"],
        ["Resets in 4d 7h", "将在 4 天 7 小时后重置"],
        ["Resets in 4h", "将在 4 小时后重置"],
        ["Resets in <1m", "将在 1 分钟内重置"],
        ["Weekly limit, resets in 4d 7h", "每周限额，4 天 7 小时后重置"],
        ["5h limit, resets in 4h", "5 小时限额，4 小时后重置"],
        ["5h limit, resets in <1m", "5 小时限额，不到 1 分钟后重置"],
        ["Weekly Limit Remaining", "每周额度剩余"],
        ["Five Hour Limit Remaining", "5 小时额度剩余"],
        ["Gemini Models", "Gemini 模型"],
        ["Claude and GPT models", "Claude 与 GPT 模型"],
        ["You have used some of your weekly limit, it will fully refresh in 4 days, 7 hours.", "您已使用部分每周额度，将在 4 天 7 小时后完全重置。"],
        ["Claude in Chrome", "Claude in Chrome"],
        ["Default (Gemini Pro)", "默认（Gemini Pro）"],
        ["The Orchestrator’s own planner", "协调智能体自身的规划器"],
        ["New", "新建"],
        ["Experimental", "Experimental"],
        ["Preview", "预览"],
        ["Beta", "Beta"],
    ]) checks.push([el('span', value), expected]);
    assert.equal(checks.length, 42);
    const dispose = installZhCnPreload(f.win);
    await delay(25);
    for (const [node, expected, attr] of checks) assert.equal(attr ? node.getAttribute(attr) : node.textContent, expected);
    dispose();
}

async function phase6Slots() {
    const f = fixture();
    const { element: el } = f;
    const id = name => ({ 'data-testid': name });
    const checks = [];
    const text = (node, value) => f.text(value, node);
    const add = (tag, source, target, attrs, parent) => {
        const node = el(tag, source, attrs, parent);
        checks.push([node, target]);
        return node;
    };
    const attr = (node, key, expected) => checks.push([node, expected, key]);
    const settings = el('div', undefined, { class: 'settings-modal-container' });
    const toggle = el('div', undefined, { 'data-slot': 'toggle-group' }, settings);
    for (const [label, expected] of [['Auto', '自动'], ['On', '开启'], ['Off', '关闭'], ['Yes', '是'], ['No', '否'],
        ['Active', '活跃'], ['Local', '本地'], ['Remote', '远程'], ['Worktree', '工作树'], ['Recommended', '推荐'],
        ['Basic', '基本认证'], ['Cookie', 'Cookie'], ['Query', '查询参数'], ['Custom Header', '自定义请求头'],
        ['External Browser', '外部浏览器'], ['Built-in Browser', '内置浏览器']]) add('button', label, expected, {}, toggle);
    add('span', 'Default', '默认', id('link-context-menu-default-hint'));
    add('span', 'Default', '默认', { class: 'rounded bg-muted uppercase tracking-wide' }, settings);
    add('span', 'Active', '已启用', {}, el('div', undefined, id('api-keys-section'), settings));
    add('span', 'Default', '默认', id('orchestrator-picker-value-display'));
    const picker = el('span', undefined, { id: 'orchestrator-picker-value-empty' }, settings);
    add('span', 'Default', '默认', { class: 'truncate' }, picker);
    const customPicker = el('span', undefined, { id: 'orchestrator-picker-value-selected' }, settings);
    add('span', 'Default', 'Default', { class: 'truncate' }, customPicker);
    const pickerProps = { candidates: [], groupedModels: [], value: 0, defaultModel: undefined };
    picker.__reactFiber$mock = { memoizedProps: pickerProps };
    customPicker.__reactFiber$mock = { memoizedProps: { ...pickerProps, defaultModel: { value: 3, label: 'Default' } } };
    const row = el('button', undefined, id('model-selector-item'));
    const rowLabel = el('span', undefined, id('model-selector-row-label'), row);
    add('span', 'Claude Sonnet 5.5 Medium', 'Claude Sonnet 5.5 中', { class: 'truncate' }, rowLabel);
    for (const [badge, expected] of [['New', '新'], ['Experimental', '实验版'], ['Beta', '测试版'], ['Preview', '预览版']]) {
        const badgeBody = el('div', undefined, { class: 'bg-secondary rounded-full' }, rowLabel);
        add('span', badge, expected, {}, badgeBody);
    }
    add('span', 'Offloads routine steps to a faster executor. Same quality, fewer tokens used.',
        '将常规步骤交给更快的执行模型，保持质量并减少 Token 消耗。', {}, rowLabel);
    for (const [tag, attrs] of [['div', { class: 'rounded-full bg-secondary' }], ['span', {}]]) {
        for (const [badge, expected] of [['New', '新'], ['Experimental', '实验版'], ['Beta', '测试版'], ['Preview', '预览版']]) {
            const locked = el('div', undefined, id('model-selector-plan-locked-item'));
            add('span', 'Gemini 4 Neon High', 'Gemini 4 Neon High', id('model-selector-row-label'), locked);
            const badgeSlot = el('span', undefined, { class: 'ml-auto flex shrink-0' }, locked);
            add(tag, badge, expected, attrs, badgeSlot);
            add('span', ', not available, opens in your browser', '，不可用，在浏览器中打开', { class: 'sr-only' }, locked);
        }
    }
    const locked = el('div', undefined, id('model-selector-plan-locked-item'));
    const lockedLabel = el('span', undefined, id('model-selector-row-label'), locked);
    add('span', 'Gemini 4 Neon High', 'Gemini 4 Neon High', { class: 'truncate' }, lockedLabel);
    add('span', 'New', '新建', {}, locked);
    const namedModel = el('div', undefined, id('model-selector-custom-item'));
    const nameLabel = el('span', undefined, id('model-selector-row-label'), namedModel);
    add('span', 'Gemini 4 Neon Medium', 'Gemini 4 Neon Medium', { class: 'truncate' }, nameLabel);
    const editModel = el('button', undefined, { 'aria-label': 'Edit Model' }, namedModel);
    attr(editModel, 'aria-label', '编辑模型');
    add('span', 'Planner: Gemini 4 Neon High', '规划器：Gemini 4 Neon 高', id('model-selector-orchestrator-model'));
    const orchestrator = el('button', undefined, id('model-selector-orchestrator'));
    add('span', 'Orchestrator', '协调智能体', {}, orchestrator);
    add('span', "The Orchestrator's own planner", '协调智能体自身的规划器', id('model-selector-orchestrator-model'), orchestrator);
    add('div', 'New', '新', { class: 'bg-secondary rounded-full' }, orchestrator);
    const triggerWithPlanner = el('button', undefined, id('model-selector-trigger'));
    const triggerName = el('span', undefined, { class: 'text-ellipsis' }, triggerWithPlanner);
    text(triggerName, 'Orchestrator');
    el('span', ' Gemini 4 Neon High', { class: 'opacity-70' }, triggerName);
    checks.push([triggerName, '协调智能体 Gemini 4 Neon 高']);
    const bestOfNTrigger = el('button', undefined, id('model-selector-trigger'));
    add('span', '3 models selected', '已选中 3 个模型', { class: 'text-ellipsis' }, bestOfNTrigger);
    const noModel = el('button', undefined, { ...id('model-selector-trigger'), 'data-model-label': 'No Model Selected',
        'aria-label': 'Select model, current: No Model Selected' });
    add('span', 'No Model Selected', '未选择模型', { class: 'text-ellipsis whitespace-nowrap' }, noModel);
    attr(noModel, 'aria-label', '选择模型，当前模型：未选择模型');
    attr(noModel, 'data-model-label', 'No Model Selected');
    const noModelReadonly = el('button', undefined, { ...id('model-selector-trigger'), 'aria-label': 'Model: No Model Selected' });
    attr(noModelReadonly, 'aria-label', '模型：未选择模型');
    add('span', 'No Model Selected', 'No Model Selected', {}, noModel);
    for (const label of ['Settings', 'Gemini 4 Neon', 'Gemini 4 Neon, Claude Sonnet 5.5']) {
        const namedTrigger = el('button', undefined, { ...id('model-selector-trigger'), 'aria-label': `Select model, current: ${label}` });
        add('span', label, label, { class: 'text-ellipsis whitespace-nowrap' }, namedTrigger);
        attr(namedTrigger, 'aria-label', `选择模型，当前模型：${label}`);
    }
    const trigger = el('button', undefined, { ...id('model-selector-trigger'), 'data-model-label': 'Gemini 4 Neon Extra High · 1M',
        'aria-label': 'Select model, current: Gemini 4 Neon Extra High · 1M. Give Feedback' });
    attr(trigger, 'aria-label', '选择模型，当前模型：Gemini 4 Neon 极高 · 1M。提供反馈');
    attr(trigger, 'data-model-label', 'Gemini 4 Neon Extra High · 1M');
    for (const [label, expected] of [
        ['Gemini API key status is unavailable.', '无法获取 Gemini API 密钥状态。'], ['Gemini limits', 'Gemini 限额'],
        ['Gemini quota reset', 'Gemini 配额重置'], ['Gemini quota restored to 100%!', 'Gemini 配额已恢复到 100%！'],
        ['Gemini 5-hour and weekly limits', 'Gemini 5 小时和每周限额'], ['Gemini 5h + Weekly', 'Gemini 5 小时 + 每周'],
        ['1d limit, resets in 4h 30m 10s', '1 天限额，4 小时 30 分钟 10 秒后重置'],
        ['Monthly limit, resets soon', '每月限额，即将重置'], ['/ 1M tokens', '/ 100 万个令牌'],
        ['Send after the current tool call.', '在当前工具调用结束后发送。'], ['Give Feedback', '提供反馈'],
        ['Open Project Picker', '打开项目选择器'],
    ]) add('span', label, expected);
    add('span', '~/.ssh/config (default)', '~/.ssh/config（默认）', id('ssh-config-file-name'));
    add('span', '~/.ssh/config (default)', '~/.ssh/config (default)', { ...id('ssh-config-file-name'), tabindex: '0' });
    add('span', '~/.ssh/config', '~/.ssh/config', id('ssh-config-file-name'));
    const download = el('button', undefined, { ...id('webview-download-open'), title: 'Close', 'aria-label': 'Open Close' });
    add('span', 'Close', 'Close', id('webview-download-filename'), download);
    attr(download, 'aria-label', '打开 Close');
    attr(download, 'title', 'Close');
    const code = el('div', undefined, { 'data-line-number': '1', class: 'code-line' });
    const fold = el('button', undefined, { ...id('fold-toggle-1'), 'aria-label': 'Fold code block' }, code);
    attr(fold, 'aria-label', '折叠代码块');
    attr(el('button', undefined, { ...id('fold-toggle-2'), 'aria-label': 'Unfold code block' }, code), 'aria-label', '展开代码块');
    add('span', 'Close', 'Close', {}, code);
    const codeLiteral = add('span', 'Fold code block', 'Fold code block', { 'aria-label': 'Close', title: 'Close' }, code);
    attr(codeLiteral, 'title', 'Close');
    attr(codeLiteral, 'aria-label', 'Close');
    for (const [tag, attrs] of [
        ['span', id('file-title-name')], ['span', id('branch-option')], ['span', id('user-message-content')],
        ['p', { class: 'markdown-body' }], ['span', { class: 'diff-code' }],
        ['span', { 'data-project-name': 'Close' }], ['span', { 'data-model-name': 'Close' }],
    ]) add(tag, 'Close', 'Close', attrs);
    for (const value of ['Bearer token', 'Basic credential', 'Authorization', 'X-API-Key', 'session', 'api_key',
        'Gemini 2.5 Pro', 'Gemini 4 Neon', 'Claude Sonnet 5.5', '/usr/bin/test', 'https://example.test/Models']) {
        add('span', value, value);
    }
    const seq = (tag, values, expected, parent) => {
        const container = el(tag, undefined, {}, parent);
        for (const value of values) {
            if (typeof value === 'string') text(container, value);
            else el(value.tag, value.value, value.attrs, container);
        }
        checks.push([container, expected]);
        return container;
    };
    const emptyStateClass = 'text-muted-foreground py-12 text-center';
    const monospaceId = value => ({ tag: 'span', attrs: { class: 'font-mono' }, value });
    for (const [noun, expected, value] of [
        ['app', '应用', 'demo-id'], ['plugin', '插件', 'Settings'], ['bundle', '合集', '  Edit Model  '],
        ['results', '结果', 'New'], ['matches', '匹配项', 'a b/未命名.txt'], ['automations', '自动化任务', 'Default'],
        ['plugins', '插件', 'demo-id'], ['projects', '项目', 'No Model Selected'], ['conversations', '对话', 'Close'],
    ]) {
        const container = seq('div', [`No ${noun} found for`, ' ', monospaceId(value), '.'], `未找到相关${expected}：${value}。`);
        container.setAttribute('class', emptyStateClass);
    }
    const compactState = seq('div', ['No results found for ', monospaceId('Settings'), '.'], '未找到相关结果：Settings。');
    compactState.setAttribute('class', emptyStateClass);
    seq('div', ['No plugin found for', ' ', monospaceId('demo-id'), '.'], '未找到对应的plugin，编号为 demo-id.');
    const unrelatedState = seq('div', ['No plugin found for', ' ', { tag: 'span', value: 'Settings' }, '.'], '未找到对应的plugin，编号为 设置.');
    unrelatedState.setAttribute('class', emptyStateClass);
    const malformedState = seq('div', ['No plugin found for', ' ', monospaceId('Settings'), '!'], '未找到对应的plugin，编号为 设置!');
    malformedState.setAttribute('class', emptyStateClass);
    const link = (href, value) => ({ tag: 'a', attrs: { href }, value });
    const strong = value => ({ tag: 'strong', value });
    seq('div', ['By using this app, you agree to its', ' ', link('https://antigravity.google/terms', 'Terms of Service')],
        '使用此应用即表示您同意其服务条款');
    seq('div', ['For Antigravity Business consumption options, see', ' ', link('https://antigravity.google/docs/enterprise', 'documentation'), '.'],
        '有关 Antigravity Business 的用量选项，请参阅文档。');
    seq('p', ['Please verify your account, then sign in again to continue. Learn more by visiting our', ' ',
        link('https://antigravity.google/docs/faq', 'FAQ'), '.'], '请验证账号，然后重新登录以继续。详情请参阅常见问题。');
    const accountDelete = el('div');
    el('button', 'Delete All Data', id('confirm-delete-all-user-data'), accountDelete);
    seq('p', ['This permanently deletes all of your ', 'Settings',
        ' conversations, projects, scheduled tasks, connected plugins and settings, and stops any running ', 'Settings',
        ". It can't be undone. Data in the desktop app and your Google account are not affected, and you can keep using ",
        'Settings', ' afterwards.'],
        '此操作将永久删除您的 Settings 对话、项目、定时任务、已连接的插件和设置，并停止正在运行的 Settings。此操作无法撤销。桌面应用和 Google 账号中的数据不受影响，您仍可继续使用 Settings。', accountDelete);
    const danger = el('div');
    el('button', 'Delete', id('delete-project-button'), danger);
    seq('span', ['This ', 'project', ' is managed by the', ' ', strong('Settings'),
        ' automation and can only be deleted by deleting that automation.'],
        '此项目由自动化任务“Settings”管理。要删除此资源，必须先删除该自动化任务。', el('div', undefined, {}, el('div', undefined, {}, danger)));
    const accounts = { tag: 'button', value: 'Accounts tab' };
    seq('div', ['Signed in as ', 'Settings', '. To use another account, add it in the', ' ', accounts, ' and make it the default.'],
        '当前登录账号：Settings。如需使用其他账号，请前往账号标签页添加账号，并将其设为默认账号。');
    seq('div', ['Signed in as', ' ', { tag: 'button', value: 'Settings', attrs: id('mcp-server-account-select') },
        '. To add another account, go to the ', accounts, '.'], '当前登录账号：Settings。如需添加其他账号，请前往账号标签页。');
    seq('span', ['An ', 'automation', ' with the ID “', 'Settings', '” already exists.'], 'ID 为“Settings”的自动化任务已存在。');
    seq('div', ['3', ' insertion', 's', ' (+)'], '3 行新增（+）');
    seq('div', ['1', ' deletion', '', ' (-)'], '1 行删除（-）');
    const schedule = el('div', undefined, id('automation-schedule-editor'));
    add('span', 'Repeat every', '重复间隔', {}, schedule);
    add('span', 'on the', '日期', {}, schedule);
    add('span', 'on', '星期', {}, schedule);
    add('span', 'at', '时间', {}, schedule);
    add('span', 'hours', '小时', id('schedule-custom-unit'), schedule);
    seq('p', ['Runs', ' ', { tag: 'button', value: '每周', attrs: id('automation-schedule-value') }, ' ', 'in', ' ',
        { tag: 'button', value: 'Settings', attrs: id('sidecar-project-link') }, ' ', 'with', ' ',
        { tag: 'button', value: 'Gemini 4 Neon', attrs: id('automation-model-value') }, ' ', 'on this computer', ',', ' ',
        { tag: 'button', value: 'in the same conversation', attrs: id('automation-conversation-mode-value') }, '.'],
        '运行计划：每周，项目：Settings，模型：Gemini 4 Neon，在此计算机上运行，在同一对话中继续。');
    const emphasis = value => ({ tag: 'span', attrs: { class: 'text-foreground font-medium' }, value });
    seq('p', ['This will restore your', ' ', emphasis('Gemini limits'), ' ', 'back to 100% using your', ' ',
        'soonest-expiring banked reset', ' ', '(', emphasis('Gemini quota reset'), ', expires Jul 20',
        '). You will have', ' ', emphasis('3 banked resets'), ' ', 'remaining afterwards.'],
        '以下限额将恢复到 100%：Gemini 限额。本次将使用最早到期的一次累计重置（Gemini 配额重置，到期时间：Jul 20）。重置后还剩 3 次累计重置。');
    const branch = el('button', undefined, id('branch-option'));
    add('span', 'Checked out in New', 'Checked out in New', { title: 'Checked out in New', class: 'truncate' }, branch);
    add('span', 'Checked out in New', '已在 New 中检出', { class: 'text-muted-foreground' }, branch);
    attr(el('button', undefined, { ...id('gutter-comment-button'), title: 'Add inline comment' }, code), 'title', '添加行内评论');
    attr(el('button', undefined, { ...id('fold-toggle-3'), title: 'Fold lines 3-10' }, code), 'title', '折叠第 3–10 行');
    const accountsLine = el('div', undefined, { class: 'min-w-0 justify-between' });
    const accountsBody = el('div', undefined, { class: 'flex items-center gap-2' }, accountsLine);
    add('span', 'Default', 'Default', { class: 'truncate' }, accountsBody);
    add('span', 'Default', '默认', { class: 'inline-flex rounded-full' }, accountsBody);
    const dialog = el('div', undefined, { role: 'dialog' });
    el('div', undefined, id('mcp-config-modal'), dialog);
    add('h2', 'Connect VS Code', '连接 VS Code', {}, dialog);
    add('h2', 'Configure Example', '配置 Example', {}, dialog);
    add('h2', 'Connect VS Code', 'Connect VS Code');
    const removeFilter = el('button', undefined, { ...id('trigger-remove-filter-actor'), 'aria-label': 'Remove actor' });
    attr(removeFilter, 'aria-label', '移除 actor');
    const oldDocument = globalThis.document;
    function executeInMainWorld({ func, args }) {
        globalThis.document = f.win.document;
        try { return func(...args); }
        finally { globalThis.document = oldDocument; }
    }
    const dispose = installZhCnPreload(f.win, { executeInMainWorld });
    while (f.veiled()) await delay(1);
    for (const [node, expected, key] of checks) assert.equal(key ? node.getAttribute(key) : node.textContent, expected);
    const updatedId = compactState.querySelectorAll('.font-mono')[0].firstChild;
    updatedId.data = 'No Model Selected';
    fold.setAttribute('aria-label', 'Unfold code block');
    await delay(10);
    assert.equal(updatedId.data, 'No Model Selected');
    assert.equal(compactState.textContent, '未找到相关结果：No Model Selected。');
    assert.equal(fold.getAttribute('aria-label'), '展开代码块');
    dispose();
}

async function bilingualI18n() {
    // Simulate the two DOMs after chrome.i18n resolves messages and ICU branches.
    for (const official of [false, true]) {
        const { win, element: el, text, add, data, id, list, option, check, veiled } = mentionFixture();
        const attrs = [];
        function attr(tag, key, source, expected, props, parent) {
            const node = el(tag, undefined, { ...props, [key]: source }, parent);
            attrs.push(() => assert.equal(node.getAttribute(key), expected, source));
            return node;
        }
        const panel = el('section', undefined, { 'aria-label': official ? '设置' : 'Settings' });
        add('h2', official ? '设置' : 'Settings', '设置', {}, panel);
        add('button', official ? '导入所选项' : 'Import selected', '导入所选项', {}, panel);
        add('button', 'Ask a side question', '提出旁支问题', {}, panel);
        add('span', 'Waiting on background work', '正在等待后台工作完成', {}, panel);
        attr('nav', 'aria-label', 'Plugins views', '插件视图', { class: 'agy-pill' }, panel);
        for (const [n, suffix] of [[1, ''], [2, 's']]) {
            add('button', `Show ${n} earlier step${suffix}`, `显示此前的 ${n} 个步骤`, {}, panel);
            add('span', `${n} hidden host${suffix}`, `${n} 个隐藏的主机`, {}, panel);
        }

        if (official) {
            // Two factory IDs share English copy but have distinct Chinese translations.
            add('button', '隐藏更早的步骤', '隐藏更早的步骤', {}, panel);
            add('button', '隐藏之前的步骤', '隐藏之前的步骤', {}, panel);
            list.parentElement.setAttribute('aria-label', '提及');
            const command = option('plan', '');
            const nav = attr('nav', 'aria-label', '文件路径面包屑导航', '文件路径面包屑导航', {}, panel);
            const segment = el('div', undefined, { 'data-uri': 'file:///Rules' }, nav);
            data('button', 'Rules', { type: 'button' }, segment);
            add('button', 'Rules', '规则', {}, nav);
            const section = (label, props) => {
                const group = el('div', undefined, { ...props, 'aria-label': label }, panel);
                add('h3', label, label, {}, group);
                return group;
            };
            data('span', 'Plan', { class: 'truncate inline-block text-left' }, section('对话', id('conversation-row-1')));
            const tree = section('文件', { role: 'treeitem' });
            el('div', undefined, id('file-tree-node-icon'), tree);
            data('div', 'Open', { class: 'whitespace-nowrap truncate flex-grow min-w-0' }, tree);
            data('span', 'Settings', { 'data-model-name': 'Settings' }, section('模型'));
            data('span', 'Import selected', {}, section('正在思考', id('thinking-collapsible-content')));
            attrs.push(() => assert.equal(command.label.textContent, 'plan'));
        } else {
            add('button', 'Hide earlier steps', '隐藏早期步骤', {}, panel);
            const detail = el('div', undefined, id('automation-detail-page'));
            add('p', 'Nightly sync, always on.', 'Nightly sync，始终运行。', {}, detail);
            add('p', 'Nightly sync, always on.', 'Nightly sync, always on.');
            attr('textarea', 'placeholder', 'Message Orion', '给 Orion 发消息');
            add('span', 'Message Orion', 'Message Orion');
            const args = el('div', undefined, id('automation-raw-args'));
            add('span', 'Arguments', '参数', {}, args);
            add('p', 'Arguments', 'Arguments', {}, args);
            const md = el('div', undefined, { 'data-markdown-root': '' });
            attr('button', 'aria-label', 'Expand table', '展开表格', id('markdown-table-expand'), md);
            const modal = attr('div', 'aria-label', 'Expanded table', '已展开的表格',
                { ...id('markdown-table-modal'), 'data-markdown-root': '' });
            data('td', 'Settings', {}, el('table', undefined, {}, modal));
            attr('button', 'aria-label', 'Expand table', 'Expand table', {}, md);
            const queued = { 'data-queued-msg-id': '42' };
            attr('button', 'aria-label', 'Reorder', '重新排序', queued);
            attr('button', 'aria-label', 'Reorder: Plan', '重新排序：Plan', queued);
            attr('button', 'aria-label', 'Reorder', 'Reorder');
            attr('div', 'aria-label', 'Models for Planner', 'Planner 可用的模型', { role: 'radiogroup' });
            attr('div', 'aria-label', 'Models for Planner', 'Models for Planner');

            for (const [tag, en, zh] of [
                ['strong', ['Also includes ', 'Global Permissions', ' when working in this project.'],
                    ['在此项目中工作时，还会应用', '全局权限', '。']],
                ['a', ['See our ', 'troubleshooting guide', ' for more help.'],
                    ['请参阅', '故障排查指南', '以获取更多帮助。']],
            ]) {
                const p = el('p');
                const before = text(en[0], p);
                const inline = el(tag, en[1], tag === 'a' ? { href: '/help' } : {}, p);
                const inner = inline.firstChild;
                const after = text(en[2], p);
                attrs.push(() => {
                    assert.equal(p.firstChild, before);
                    assert.equal(before.nextSibling, inline);
                    assert.equal(inline.firstChild, inner);
                    assert.equal(inline.nextSibling, after);
                    assert.deepEqual([before.data, inner.data, after.data], zh);
                    if (tag === 'a') assert.equal(inline.getAttribute('href'), '/help');
                });
            }
        }
        const dispose = installZhCnPreload(win);
        while (veiled()) await delay(1);
        check();
        for (const verify of attrs) verify();
        dispose();
    }
}

async function v242Delta() {
    const { win, element: el, id, data, add, check } = slotFixture();
    const field = el('div');
    add('label', 'Name', '名称', { for: 'server' }, el('div', undefined, {}, field));
    const input = el('input', undefined, { ...id('custom-mcp-server-name'), id: 'server', value: 'Open' }, field);
    input.value = 'Settings';
    add('button', 'Import', '导入', id('settings-nav-item-Import'), el('div', undefined, id('settings-sidebar')));
    add('h2', 'Import', '导入', {}, el('div', undefined, { class: 'settings-modal-container' }));
    const label = (name, value, parent) => el('button', undefined, { ...id(name), 'aria-label': value }, parent);
    const unpair = label('rc-unpair-7', 'Unpair Open (desk-7)');
    const enable = label('chat-automation-card-enable', 'Enable Settings');
    const update = label('update', 'Update Open', el('div', undefined, id('plugin-updates-row')));
    data('span', 'Enable Settings', {});
    data('span', 'Update Open', {});
    data('span', 'Import', {});
    const card = el('div', undefined, id('computer-confirmation-card'));
    add('span', 'Confirm action in Settings', '在 Settings 中确认操作', {}, card);
    add('span', 'Verifying action…', '正在验证操作…', {}, card);
    add('div', 'Agent note: Create workspace', '智能体备注：Create workspace', id('computer-confirmation-agent'), card);
    add('p', 'Action denied.', '已拒绝此操作。', id('computer-confirmation-message'), card);
    const dl = el('dl', undefined, {}, card);
    add('dt', 'Message', '消息', {}, dl);
    data('dd', 'Updated Orion', { class: 'whitespace-pre-wrap' }, dl);
    data('dd', 'Delete in Open', {}, dl);
    const icon = el('img', undefined, { title: 'Open', alt: 'Settings', src: 'preview.png' }, card);
    add('button', 'Allow', '允许', {}, card);
    add('button', 'Deny', '拒绝', {}, card);
    add('button', 'Pair a new device', '配对新设备', {});
    add('span', 'Imported 3 cookies from Chrome Work and reloaded example.org.',
        '已导入 3 个来自 Chrome 个人资料“Work”的 Cookie 并重新加载 example.org。', {});
    add('span', 'Using computer · Open · Thinking (8s)…', '正在使用电脑 · Open · 思考中（8 秒）…', {});
    add('span', 'Updated Orion. Paused to review changes.', '已更新 Orion。已暂停以供审核变更。', {});
    add('span', '正在恢复…', '正在恢复…', {});
    const dispose = installZhCnPreload(win);
    await delay(30);
    check();
    assert.equal(input.value, 'Settings');
    assert.equal(input.getAttribute('value'), 'Open');
    assert.equal(icon.getAttribute('title'), 'Open');
    assert.equal(icon.getAttribute('alt'), 'Settings');
    assert.equal(icon.getAttribute('src'), 'preview.png');
    assert.equal(unpair.getAttribute('aria-label'), '取消与 Open（desk-7）的配对');
    assert.equal(enable.getAttribute('aria-label'), '启用 Settings');
    assert.equal(update.getAttribute('aria-label'), '更新 Open');
    dispose();
}

async function v241Delta() {
    const { win, element: el, id, data, add, veiled, check } = slotFixture();
    const row = name => el('div', undefined, id(name));
    for (const name of ['thinking-collapsible-content', 'session-live-thinking-body', 'teammate-message-content']) {
        data('span', 'Settings', {}, row(name));
    }
    const bubble = row('agent-message-bubble');
    data('span', 'Open', {}, el('div', undefined, { class: 'min-w-0 md-bubble-trim' }, bubble));
    add('div', 'Your organization is out of prepaid AI credits. Contact your administrator to add more credits.',
        '您所在组织的预付 AI 点数已用完。请联系管理员追加点数。', { class: 'text-error text-base select-text' }, bubble);
    for (const name of ['new-sidecar-cloud-identity', 'cloud-trigger-editor-identity']) {
        const trigger = el('button', undefined, { ...id(name), 'data-value': 'Admin', title: 'Settings (Admin)' });
        data('span', 'Settings', { class: 'truncate select-none' }, trigger);
        const option = el('div', undefined, { ...id(name + '-option'), 'data-value': 'Admin', role: 'menuitem' });
        const column = el('span', undefined, { class: 'flex min-w-0 flex-col' }, option);
        data('span', 'Settings', { class: 'truncate' }, column);
        const description = el('span', undefined, { class: 'truncate text-sm text-muted-foreground' }, column);
        data('span', 'Admin', { class: 'font-mono' }, description);
        data('button', 'Open', { ...id(name + '-option'), role: 'menuitem', 'data-value': 'Open' });
        add('button', 'Open', '打开', {}, option);
    }
    const aria = { 'aria-label': 'Toggle checkerboard background' };
    const grid = add('button', 'Grid', '网格', { ...id('media-toggle-checkerboard'), ...aria }, row('media-viewport-toolbar'));
    const other = add('button', 'Grid', 'Grid', aria);
    add('button', 'Import selected', '导入所选项', id('browser-site-data-chrome-import-selected'), row('browser-site-data-dialog'));
    data('span', 'Import selected', {}, row('thinking-collapsible-content'));
    const toggle = row('project-location-toggle');
    add('button', 'Remote', '远程', { 'data-location-kind': 'cloud' }, toggle);
    add('button', 'This Computer', '本机', { 'data-location-kind': 'local' }, toggle);
    data('div', 'Remote', { ...id('location-machine'), 'data-location-id': 'fixture' });
    add('span', 'Worktree', '工作树', {}, row('execution-target-option'));
    add('span', 'Default', '默认', {}, row('permissions-preset-option-default'));
    add('span', 'Default', 'Default', {}, row('permissions-preset-option-custom'));
    add('span', 'week', '周', { class: 'truncate select-none' }, row('schedule-custom-unit'));
    add('div', 'month', '月', { ...id('schedule-custom-unit-option'), 'data-value': 'month' });
    add('span', 'month', 'month');
    const dispose = installZhCnPreload(win);
    while (veiled()) await delay(1);
    check();
    assert.equal(grid.getAttribute('aria-label'), '切换棋盘格背景');
    assert.equal(other.getAttribute('aria-label'), aria['aria-label']);
    dispose();
}

async function v240Delta() {
    const f = fixture();
    const { element: el } = f;
    const id = value => ({ 'data-testid': value });
    const append = (parent, value) => {
        const node = el('span', value);
        const text = node.firstChild;
        node.remove();
        return parent.appendChild(text);
    };
    const examples = [
        ['Browser is working', '浏览器正在运行'],
        ['Unable to verify organization policy', '无法验证组织政策'],
        ['Signed in to Gemini Enterprise', '已登录 Gemini Enterprise'],
        ['Out of quota · resets in 2h 15m', '配额已用尽 · 2 小时 15 分钟后重置'],
        ['Out of quota · resets in <1m', '配额已用尽 · 不到 1 分钟后重置'],
        ['No automations match “Morning report”.', '没有与“Morning report”匹配的自动化任务。'],
        ['No automations match “Morning report.', 'No automations match “Morning report.'],
        ["Couldn't fetch the Jira link's title.", '无法获取此 Jira 链接的标题。'],
    ].map(([source, expected]) => [el('span', source), source, expected]);
    const more = el('div', 'Show ', { role: 'option', class: 'cursor-pointer rounded' });
    const count = append(more, '5');
    append(more, ' more...');
    const inviter = el('span', 'Invited by @', { class: 'truncate text-sm text-muted-foreground' });
    const username = append(inviter, 'Settings');
    const imported = el('button', 'Import selected', id('browser-site-data-chrome-import-selected'));
    const spinner = el('svg', undefined, {}, imported);
    const instructions = el('h2', 'Instructions');
    el('span', 'Required', id('schedule-editor-instructions-required'), instructions);
    const runs = el('h2', 'Runs');
    const total = el('span', '8', { class: 'tabular-nums opacity-70' }, runs);
    const notice = el('span');
    el('span', 'You are in control', { class: 'font-medium text-secondary-foreground' }, notice);
    append(notice, ' ');
    const policyText = 'Allow Google to collect and use your Interactions data, subject to the';
    const policy = append(notice, policyText);
    append(notice, ' ');
    const scheme = 'https:' + '//';
    const terms = el('a', 'Google ', { href: scheme + 'antigravity.google/terms' }, notice);
    const product = append(terms, 'Antigravity');
    append(terms, ' Terms of Service');
    append(notice, ' ');
    append(notice, 'and');
    append(notice, ' ');
    const privacy = el('a', 'Google Privacy Policy', { href: scheme + 'policies.google.com/privacy' }, notice);
    append(notice, '. You can control this from your settings at any point.');
    const mcp = el('p', 'Loading Settings', id('mcp-app-pane-loading'));
    const unscoped = el('p', 'Loading Settings');
    const user = el('p', 'Out of quota', id('user-message-content'));
    const mute = el('button', undefined, { ...id('side-panel-tab-audio-toggle'), title: 'Mute tab', 'aria-label': 'Mute Settings' });

    for (const [node, source] of examples) assert.equal(node.textContent, source);
    assert.equal(more.textContent, 'Show 5 more...');
    assert.equal(inviter.textContent, 'Invited by @Settings');
    assert.equal(policy.data, policyText);
    assert.equal(instructions.textContent, 'InstructionsRequired');
    assert.equal(runs.textContent, 'Runs8');
    const dispose = installZhCnPreload(f.win);
    while (f.veiled()) await delay(1);
    for (const [node, source, expected] of examples) assert.equal(node.textContent, expected, source);
    assert.equal(more.textContent, '再显示 5 项…');
    assert.equal(inviter.textContent, '邀请人：@Settings');
    assert.equal(imported.textContent, '导入所选项');
    assert.equal(imported.lastChild, spinner);
    assert.equal(instructions.textContent, '指令必填');
    assert.equal(runs.textContent, '运行记录8');
    assert.equal(runs.lastChild, total);
    assert.equal(policy.data, '根据');
    assert.equal(terms.textContent, 'Google Antigravity 服务条款');
    assert.equal(terms.getAttribute('href'), scheme + 'antigravity.google/terms');
    assert.equal(product.data, 'Antigravity');
    assert.equal(privacy.textContent, 'Google 隐私政策');
    assert.equal(privacy.getAttribute('href'), scheme + 'policies.google.com/privacy');
    assert.match(notice.textContent, /Google 隐私政策，允许 Google 收集和使用您的 Interactions 数据/);
    assert.equal(mcp.textContent, '正在加载 Settings');
    assert.equal(unscoped.textContent, 'Loading Settings');
    assert.equal(user.textContent, 'Out of quota');
    assert.equal(mute.getAttribute('title'), '将标签页静音');
    assert.equal(mute.getAttribute('aria-label'), '将标签页“Settings”静音');
    count.data = '9';
    username.data = 'Cancel';
    mute.setAttribute('title', 'Unmute tab');
    mute.setAttribute('aria-label', 'Unmute Settings');
    await delay(0);
    assert.equal(more.textContent, '再显示 9 项…');
    assert.equal(inviter.textContent, '邀请人：@Cancel');
    assert.equal(mute.getAttribute('title'), '取消标签页静音');
    assert.equal(mute.getAttribute('aria-label'), '取消标签页“Settings”静音');
    dispose();
}

// Pair every protected data slot with a control that still uses the UI dictionary.
function slotFixture() {
    const f = fixture();
    const checks = [];
    function add(tag, source, expected, attrs, parent) {
        const node = f.element(tag, source, attrs, parent);
        checks.push(() => assert.equal(node.textContent, expected, source));
        return node;
    }
    function data(tag, source, attrs, parent) {
        const node = add(tag, source, source, { ...attrs, title: source }, parent);
        checks.push(() => assert.equal(node.getAttribute('title'), source));
        return node;
    }
    return { ...f, add, data, id: name => ({ 'data-testid': name }), check: () => checks.forEach(test => test()) };
}

function schemaAttrs(id) {
    return { id, class: 'w-full !px-2 !py-1 !rounded border !bg-background !ring-0 !border-border !placeholder:text-placeholder !text-foreground' };
}

async function factoryDataSlots() {
    const f = slotFixture();
    const { element: el, data, add, id, check } = f;
    const row = name => el('div', undefined, id(name));
    const action = root => add('button', 'Open', '打开', {}, root);
    const tree = el('div', undefined, { role: 'treeitem' });
    el('div', undefined, id('file-tree-node-icon'), tree);
    const file = data('div', 'rules', { class: 'whitespace-nowrap truncate flex-grow min-w-0' }, tree); // TRA-0007
    add('div', 'Expand', '展开', { class: 'truncate' }, tree);

    // TRA-0008/0009. The button, inner title, and tooltip can change independently.
    const tabs = [];
    for (const key of ['file__uri', 'artifact__id', 'custom__pane', 'terminal__session']) {
        const tab = el('button', undefined, { 'data-tab-id': key, title: 'plan' });
        data('div', 'plan', { class: 'agy-aux-tab-title truncate' }, tab);
        action(tab);
        tabs.push(tab);
    }
    const review = el('button', undefined, { 'data-tab-id': 'review', title: 'Review' });
    const hint = add('div', 'Review', '审查', { class: 'agy-aux-tab-title', title: 'help' }, review);
    const files = el('button', undefined, { 'data-tab-id': 'fileExplorer' });
    add('div', 'Files', '文件', { class: 'agy-aux-tab-title', title: 'Files' }, files);

    // TRA-0010 through TRA-0022. Keep semantic neighbors in each container.
    for (const [root, tag, classes, source] of [
        ['artifact-editor-header', 'span', 'font-semibold shrink-1 truncate', 'review'],
        ['chat-composer-attachments', 'span', 'truncate text-xs font-medium text-foreground', 'read'],
        ['lsp-peek-references-panel', 'span', 'font-mono font-medium', 'open'],
        ['conversation-row-42', 'span', 'truncate inline-block text-left', 'goal'],
        ['new-tab-result-file__id', 'span', 'truncate', 'view'],
        ['selected-agent-chip', 'span', 'text-sm truncate', 'agent'],
        ['running-row', 'span', 'text-foreground truncate', 'run'],
        ['branch-pill-trigger', 'span', 'select-none truncate min-w-0', 'review'],
        ['project-selector-github-repo-item', 'span', 'truncate flex-1 min-w-0', 'rules'],
        ['ssh-host-project-item', 'span', 'truncate flex-1 min-w-0', 'local'],
    ]) {
        const container = el(root.startsWith('new-tab') ? 'button' : 'div', undefined, id(root));
        data(tag, source, { class: classes }, container);
        action(container);
    }
    const card = row('sidebar-agent-hover-card');
    data('div', 'agent', id('sidebar-agent-hover-card-title'), card);
    action(card);
    const group = row('running-group');
    data('button', 'plan', id('running-group-title'), group);
    data('span', 'settings', { class: 'truncate font-medium' }, group);
    action(group);
    add('span', 'No conversation', '无对话', { class: 'truncate font-medium' }, group);
    add('button', 'Other conversation', '其他对话', id('running-group-title'), group);
    add('span', 'Terminal', '终端', { class: 'text-foreground truncate' }, row('running-row'));
    add('span', 'Untitled Conversation', '未命名对话', { class: 'inline-block text-left truncate' }, row('conversation-row-1'));
    add('span', 'Open', '打开', { class: 'truncate' }, el('button', undefined, id('new-tab-result-action__open')));
    add('span', 'Files', '文件', { class: 'truncate' }, el('button', undefined, id('new-tab-result-tab__fileExplorer')));
    const branch = el('button', undefined, { ...id('branch-pill-trigger'), title: 'open · No commits yet' });
    add('span', 'Repo default', '仓库默认分支', { class: 'select-none truncate' }, branch);

    // TRA-0023 through TRA-0025. Tool names are also rendered as buttons.
    const mcp = row('mcp-server-row');
    data('span', 'browser', { class: 'font-medium text-foreground flex-shrink-0' }, mcp);
    data('span', 'read', { class: 'font-medium shrink-0' }, mcp);
    add('span', 'Unnamed MCP Server', '未命名的 MCP 服务器', { class: 'font-medium flex-shrink-0' }, mcp);
    const tools = el('div', undefined, { class: 'flex flex-wrap gap-1.5 border-t' }, mcp);
    data('span', 'search', { class: 'rounded-full border shrink-0' }, tools);
    const hover = el('span', undefined, { 'data-tooltip-id': 'tool-1-read' }, tools);
    data('button', 'read', { 'aria-label': 'Disable read tool for browser', 'aria-pressed': 'true', class: 'rounded-full' }, hover);
    add('span', 'Click to disable tool', '点击以停用工具', {}, hover);
    add('button', 'Disable', '禁用', { class: 'rounded-full' }, mcp);
    add('button', 'Enable', '启用', {}, mcp);
    add('span', 'Open', '打开', { class: 'rounded-full' }, mcp);

    // TRA-0026 through TRA-0029.
    const confirm = row('delete-skill-modal');
    const prefix = f.text('Delete ', confirm);
    data('strong', 'plugin', {}, confirm);
    f.text('?', confirm);
    add('button', 'Delete', '删除', {}, confirm);
    const connector = row('composer-connector-row');
    data('div', 'browser', { class: 'truncate text-foreground' }, connector);
    add('div', 'Needs sign-in', '需要登录', { class: 'text-sm truncate font-normal' }, connector);
    const policy = row('computer-app-policy');
    data('span', 'settings', { class: 'truncate text-compact font-medium' }, policy);
    action(policy);
    const command = row('run-command-step');
    const mono = { class: 'text-compact font-mono mr-px mt-px ml-px' };
    data('span', 'help', mono, command);
    data('span', 'delete', { class: 'truncate font-mono text-compact mt-px ml-px text-muted-foreground' }, command);
    add('span', 'terminal', '终端', mono, command);
    add('span', 'help', '帮助', mono);
    action(command);

    // TRA-0030 through TRA-0032. Password defaults and ordinary inputs still translate.
    const form = el('form');
    const placeholders = [
        [id('mcp-config-variable-input'), 'model', 'model'],
        [{ ...id('mcp-config-variable-input'), type: 'text' }, 'Enter value', 'Enter value'],
        [{ ...id('mcp-config-variable-input'), type: 'password' }, 'Enter value', '输入值'],
        [id('declared-permissions-arg-input'), 'open', 'open'],
        [schemaAttrs('plan'), 'plan', 'plan'],
        [{ ...schemaAttrs('test'), type: 'number' }, 'delete', 'delete'],
        [{ id: 'ordinary' }, 'open', '打开'],
    ].map(([props, placeholder, expected]) => [el('input', undefined, { ...props, placeholder }, form), expected]);
    action(form);

    // TRA-0033 through TRA-0035.
    for (const name of ['new-sidecar-cloud-identity-option', 'cloud-trigger-editor-identity-option']) {
        const option = el('div', undefined, { ...id(name), 'data-value': 'Admin' });
        data('span', 'Admin', { class: 'font-mono' }, option);
        action(option);
    }
    add('span', 'Admin', '管理员', { class: 'font-mono' });
    const menu = row('title-menu-bar-option');
    add('span', 'Delete', '删除', {}, menu);
    data('span', 'delete', { class: 'ml-4 text-sm opacity-50 font-sans' }, menu);
    const team = row('new-team-agents-list');
    data('span', 'review', { class: 'truncate text-compact font-medium text-foreground' }, team);
    action(team);
    // The 14 previously protected probes include two title attributes,
    // both trigger-label renderings and the locked-model option.
    data('span', 'plan', { class: 'truncate' }, row('branch-option'));
    data('span', 'open', id('branch-repo-label'));
    data('kbd', 'delete', {}, row('sidebar-row-shortcut-badge'));
    data('div', 'rules', id('file-title-name'));
    data('span', 'help', id('automation-name'));
    const trigger = row('model-selector-trigger');
    const label = el('span', undefined, { ...id('model-selector-trigger-label'), class: 'text-ellipsis' }, trigger);
    const model = f.text('Admin', label);
    add('span', 'review', 'review', { class: 'opacity-70' }, label);
    const locked = el('div', undefined, id('model-selector-plan-locked-item'), row('model-selector-plan-locked-group'));
    data('span', 'browser', id('model-selector-row-label'), locked);
    add('span', 'settings', 'settings', { class: 'truncate' }, el('button', undefined, id('mcp-server-account-select')));
    data('code', 'search', {}, row('hook-row-modal'));
    data('span', 'local', id('conversation-hover-card-machine-name'), row('conversation-hover-card-machine'));
    data('span', 'model', { class: 'text-foreground truncate' }, row('cloud-trigger-row'));
    for (const label of ['rules', 'plan', 'open', 'review', 'local', 'browser', 'search',
        'read', 'settings', 'help', 'model', 'delete', 'Admin', 'Error while running command']) {
        data('span', label, { class: 'truncate inline-block text-left' }, row('conversation-row-' + label));
    }
    const dispose = installZhCnPreload(f.win);
    while (f.veiled()) await delay(1);
    check();
    assert.equal(prefix.data, '删除 ');
    assert.equal(model.data, 'Admin');
    for (const tab of tabs) assert.equal(tab.getAttribute('title'), 'plan');
    assert.equal(branch.getAttribute('title'), 'open · 暂无提交');
    assert.equal(review.getAttribute('title'), '审查');
    assert.equal(hint.getAttribute('title'), 'help');
    for (const [input, expected] of placeholders) assert.equal(input.getAttribute('placeholder'), expected);
    file.firstChild.data = 'delete';
    hint.setAttribute('title', 'settings');
    placeholders[0][0].setAttribute('placeholder', 'browser');
    review.setAttribute('data-tab-id', 'file__review');
    await delay(8);
    assert.equal(file.textContent, 'delete');
    assert.equal(hint.getAttribute('title'), 'settings');
    assert.equal(hint.textContent, 'Review');
    assert.equal(review.getAttribute('title'), 'Review');
    assert.equal(placeholders[0][0].getAttribute('placeholder'), 'browser');
    dispose();
}

async function factoryControls() {
    const f = slotFixture();
    const { element: el, add, id } = f;
    const row = name => el('div', undefined, id(name));
    for (const name of ['coordinator-settings-name', 'coordinator-name-input', 'new-sidecar-name', 'user-mcp-server-name']) {
        const root = el('div');
        add('label', 'Name', '名称', {}, root);
        el('input', undefined, id(name), root);
    }
    const modal = row('plugin-sidecar-modal');
    add('span', 'Status', '状态', { class: 'text-muted-foreground' }, modal);
    add('span', 'Type', '类型', { class: 'text-muted-foreground' }, modal);
    add('span', 'Type', '类型', { id: 'cred-kind-label' });
    add('span', 'builtin', '内置', { class: 'rounded font-medium select-none' }, row('sidecar-row'));
    add('span', 'Error', '错误', { class: 'font-bold uppercase tracking-wider' }, row('sidecar-detail'));
    add('span', 'Default', '默认', {}, row('permissions-selector-trigger'));
    add('span', 'Default', '默认', { class: 'truncate' }, row('permissions-preset-option-default'));
    const toolbar = row('media-viewport-toolbar');
    for (const [mode, source, expected] of [
        ['mode-annotate', 'Annotate', '标注'], ['mode-pan', 'Pan', '平移'],
        ['toggle-checkerboard', 'Grid', '网格'], ['zoom-fit', 'Fit', '适应窗口'],
    ]) add('button', source, expected, id('media-' + mode), toolbar);
    for (const word of ['Name', 'Status', 'Type', 'Error', 'builtin', 'Default', 'Annotate', 'Pan', 'Grid', 'Fit']) {
        add('span', word, word);
    }
    const schema = el('select', undefined, schemaAttrs('prop'), el('form'));
    add('option', 'Select an option...', '选择选项…', { value: '', disabled: '' }, schema);
    add('option', 'Open', 'Open', { value: 'open' }, schema);
    const projects = el('select', undefined, id('project-customizations-workspace-filter'));
    add('option', 'All Workspaces', '所有工作区', { value: 'all' }, projects);
    add('option', 'All Workspaces', 'All Workspaces', { value: 'All Workspaces' }, projects);
    add('option', 'Settings', 'Settings', { value: 'Settings' }, projects);
    function logPanel(raw) {
        const logs = row('sidecar-logs-content');
        const memoizedProps = { sidecarId: 'demo', subscribeToLogs: () => {}, selectedLogFile: '' };
        logs.__reactFiber$mock = { return: { memoizedProps, memoizedState: { memoizedState: raw } } };
        return logs;
    }
    const logClass = { class: 'whitespace-pre-wrap select-text' };
    const empty = add('pre', 'No logs available.', '暂无日志。', logClass, logPanel(''));
    add('pre', 'No logs available.', 'No logs available.', logClass, logPanel('No logs available.'));
    add('pre', 'No logs available.', 'No logs available.', logClass, row('sidecar-logs-content'));
    add('pre', 'No logs available.', 'No logs available.', logClass);
    add('pre', 'Error while running command', 'Error while running command', logClass, row('sidecar-logs-content'));
    const dispose = installZhCnPreload(f.win, { executeInMainWorld({ func, args }) {
        const saved = globalThis.document;
        globalThis.document = f.doc;
        try { return func(...args); }
        finally { globalThis.document = saved; }
    } });
    while (f.veiled()) await delay(1);
    f.check();
    empty.firstChild.data = 'Open';
    await delay(5);
    assert.equal(empty.textContent, 'Open');
    dispose();
}

async function coreCopy() {
    const f = slotFixture();
    for (const [source, expected] of [
        ['Invalid tool call', '工具调用无效'],
        ['Error editing file', '编辑文件时出错'],
        ['Error viewing file', '查看文件时出错'],
        ['Error editing notebook', '编辑笔记本时出错'],
        ['Error reading notebook', '读取笔记本时出错'],
        ['Error during tool execution', '执行工具时出错'],
        ['Error while searching', '搜索时出错'],
        ['Error while searching filesystem', '搜索文件系统时出错'],
        ['Error while running command', '运行命令时出错'],
        ['Error while semantic searching', '语义搜索时出错'],
        ['Error while analyzing directory', '分析目录时出错'],
        ['Error while searching the web', '搜索网页时出错'],
        ['Error while running MCP tool', '运行 MCP 工具时出错'],
        ['Error sending termination request to command', '向命令发送终止请求时出错'],
        ['Error sending input to command', '向命令发送输入时出错'],
        ['Failed to execute notebook', '执行笔记本失败'],
        ['Failed to create new workspace', '创建工作区失败'],
        ['Allowed in this conversation', '已在此对话中允许'],
        ['Failed to mark as unread conversation', '未能将对话标记为未读'],
        ['Failed to set permissions for conversation', '设置对话权限失败'],
        ['Run commands in sandbox; ask before sensitive operations.', '在沙盒中运行命令，执行敏感操作前先征求确认。'],
        ['Allow stays disabled until the host verifies this app. You can wait, retry, or deny.',
            '主机验证此应用之前，无法点击“允许”。您可以等待、重试或拒绝。'],
        ['Couldn’t verify this app with the host. Allow stays disabled — retry or deny.', '主机无法验证此应用。“允许”仍不可用，请重试或拒绝。'],
        ['Couldn’t verify this app with the host. Allow stays disabled — deny this request.', '主机无法验证此应用。“允许”仍不可用，请拒绝此请求。'],
        ['Enter your server hostname to continue to OAuth sign-in.', '请输入服务器主机名以继续 OAuth 登录。'],
        ['Waiting to confirm a sensitive action', '正在等待确认敏感操作'],
        ['Window title matches a privacy rule', '窗口标题匹配隐私规则'],
        ['No matching hosts', '没有匹配的主机'], ['No matching projects', '没有匹配的项目'],
        ['Base branch for new worktree', '新工作树的基准分支'],
        ['This file type is not currently supported in remote mode', '远程模式暂不支持此文件类型'],
        ['1 line above hidden', '上方已隐藏 1 行'], ['31 lines above hidden', '上方已隐藏 31 行'],
        ['Message queued. Sends after background work finishes. Actions available: Send Now, Edit, Delete.',
            '消息已排队，将在后台工作完成后发送。可立即发送、编辑或删除。'],
        ['Message queued. Sends after agent finishes working. Actions available: Send Now, Edit, Delete.',
            '消息已排队，将在智能体完成工作后发送。可立即发送、编辑或删除。'],
        ['Agent finished. Queued messages send after background work finishes.', '智能体已完成任务。后台工作结束后将发送排队消息。'],
        ['No mic audio detected. Switch microphone.', '未检测到麦克风音频，请切换麦克风。'],
        ['Allow microphone access to start Voice', '请允许访问麦克风以启动语音模式'],
        ['Your sign-in session expired. Sign in again to use voice dictation.', '登录会话已过期，请重新登录以使用语音听写。'],
        ['Daily voice dictation limit reached. Try again later.', '已达到每日语音听写上限，请稍后重试。'],
        ['Voice dictation is temporarily busy or another session is active. Close other dictation sessions or try again in a moment.',
            '语音听写暂时繁忙或另有会话正在使用。请关闭其他听写会话或稍后重试。'],
        ['Voice dictation is unavailable right now. Check your permissions or try again later.', '语音听写当前不可用，请检查权限或稍后重试。'],
        ['Voice dictation timed out. Please try again.', '语音听写超时，请重试。'],
        ['Voice dictation lost connection. Check your network and try again.', '语音听写连接中断，请检查网络后重试。'],
        ['Mute mic', '将麦克风静音'], ['Unmute mic', '取消麦克风静音'],
        ['The browser view is not available for this conversation', '此对话无法使用浏览器视图'],
        ['The environment is not running', '环境未运行'],
        ['The browser has not started yet', '浏览器尚未启动'],
        ['Control went back to the agent: no input for two minutes.', '两分钟内没有输入，控制权已交还智能体。'],
        ['Control went back to the agent: the time limit was reached.', '已达到时间上限，控制权已交还智能体。'],
        ['Someone else is controlling this tab.', '其他人正在控制此标签页。'],
        ['The tab was closed.', '标签页已关闭。'], ['Controlled elsewhere', '正在由其他人控制'],
        ['Agent paused — interact directly with the browser tab, then click Resume when done.',
            '智能体已暂停。请直接操作浏览器标签页，完成后点击“继续”。'],
        ["We couldn't load your available plans. Please try again.", '无法加载可用套餐，请重试。'],
        ['Continue with SSO', '通过单点登录继续'], ['Custom schedule', '自定义日程'],
        ['Choose whether to be notified when the agent needs your attention or completes a task.',
            '选择是否在智能体需要您处理或完成任务时收到通知。'],
    ]) f.add('span', source, expected);
    const dispose = installZhCnPreload(f.win);
    while (f.veiled()) await delay(1);
    f.check();
    dispose();
}

async function coreTemplates() {
    const f = slotFixture();
    const queue = 'Waiting on 1 subagent and 3 background tasks: read, open, +1 more';
    const translated = '正在等待 1 个子智能体和 3 个后台任务：read, open，另有 1 项';
    const status = f.add('span', queue, translated, { ...f.id('queued-messages-status'), title: queue });
    f.add('span', 'Waiting on 1 background task: Settings', '正在等待 1 个后台任务：Settings', f.id('queued-messages-status'));
    f.add('span', 'Waiting on background work', '正在等待后台工作完成', f.id('queued-messages-status'));
    f.add('span', 'Waiting for 30s timer, 12s left', '正在等待 30 秒计时器，还剩 12 秒', f.id('idle-status-text'));
    f.add('span', 'Waiting for timer, 3m left', '正在等待计时器，还剩 3 分钟', f.id('idle-status-text'));
    // Independent inputs include colliding user names and non-uniform counts.
    for (const [source, expected] of [
        ['Waiting for 17 timers', '正在等待 17 个计时器'],
        ['Waiting on 5 subagents', '正在等待 5 个子智能体'],
        ['Waiting for 2.5s', '正在等待 2.5 秒'], ['Waiting for timer', '正在等待计时器'],
        ['No messages in last 50 steps, load older, showing 3 of 41', '最近 50 步中没有消息，加载更早的消息，当前显示 3/41'],
        ['Error while running read', '运行 read 时出错'], ['Scroll to Bottom (7 unread)', '滚动到底部（7 条未读）'],
        ['Proceed with implementation plan and 1 comment', '按照实施计划及 1 条评论继续执行'],
        ['0s left', '还剩 0 秒'], ['3d 1h 7m left', '还剩 3 天 1 小时 7 分钟'],
        ['4h 13m left', '还剩 4 小时 13 分钟'], ['11h left', '还剩 11 小时'], ['29m left', '还剩 29 分钟'],
        ['Failed to send interaction: offline', '发送交互请求失败：offline'],
        ['Unnamed skill 7', '未命名技能 7'], ['4 MCP servers failed to start', '4 个 MCP 服务器启动失败'],
        ['1 tool · sign in for more', '1 个工具 · 登录以使用更多工具'],
        ['5 skills uploaded to Remote', '已将 5 个技能上传到远程环境'],
        ['Trust folders in review', '信任 review 中的文件夹'], ['Trust folders in rules?', '信任 rules 中的文件夹？'],
        ['If local is a Cloudtop, open it in', '如果 local 是 Cloudtop，请在以下位置打开'],
        ["Couldn't switch to feature/open: offline", '无法切换到 feature/open，原因是 offline'],
        ['Branch review no longer exists', '分支 review 已不存在'],
        ["Couldn't save base branch: offline", '无法保存基准分支，原因是 offline'],
        ['Declined invite to Admin', '已拒绝加入 Admin 的邀请'], ['6 project invitations', '6 份项目邀请'],
        ['Resolved "plan"', '已解决“plan”'], ['Snoozed "Open"', '已暂缓“Open”'],
        ['Added settings to sidebar', '已将 settings 添加到侧边栏'],
        ['Hidden model from sidebar', '已从侧边栏隐藏 model'],
        ['Added 5 team agents to sidebar', '已将 5 个团队智能体添加到侧边栏'],
        ['Hidden 4 team agents from sidebar', '已从侧边栏隐藏 4 个团队智能体'],
        ['3 new agents available', '有 3 个新智能体可用'], ['9 new team agents available', '有 9 个新团队智能体可用'],
        ['1 item could not be stopped: busy', '有 1 项无法停止：busy'],
        ['Example could not be stopped: Example', '无法停止 Example，原因是 Example'],
        ["Auto needs the terminal sandbox, which isn't available on this host.", '自动模式需要终端沙盒，此主机不支持该功能。'],
        ["Default and Auto need the terminal sandbox, which isn't available on this host.", '默认和自动模式需要终端沙盒，此主机不支持该功能。'],
        ["Open couldn't save this choice. Choose an option below instead.", 'Open 未能保存此次选择。请改选下方的选项。'],
        ["Admin couldn't save this change. Try again.", 'Admin 未能保存此次更改。请重试。'],
        ['Showing latest 30 computer steps', '正在显示最近 30 个计算机操作步骤'],
        ['Enter credentials directly in browser, then reply in chat.', '请直接在 browser 中输入凭据，然后在聊天中回复。'],
        ['1 computer step', '1 个计算机操作步骤'], ['5 browser steps', '5 个浏览器步骤'],
        ['Select at least 3 items', '请至少选择 3 项'], ['Select at most 7 items', '请最多选择 7 项'],
        ['9 background tasks', '9 个后台任务'], ['Agent finished: Read', '智能体已完成任务：Read'],
        ['Message queued. 8 messages in queue. Sends after background work finishes. Actions available: Send Now, Edit, Delete.',
            '消息已排队。队列中有 8 条消息，将在后台工作完成后发送。可立即发送、编辑或删除。'],
        ['Message queued. 4 messages in queue. Sends after agent finishes working. Actions available: Send Now, Edit, Delete.',
            '消息已排队。队列中有 4 条消息，将在智能体完成工作后发送。可立即发送、编辑或删除。'],
    ]) f.add('span', source, expected);
    const dispose = installZhCnPreload(f.win);
    while (f.veiled()) await delay(1);
    f.check();
    assert.equal(status.getAttribute('title'), translated);
    dispose();
}

async function notifications() {
    const payload = Object.freeze({ type: 'request_action', cascadeId: 'plan', workspaceUri: 'local' });
    for (const [title, translated, body, expected] of [
        ['The agent has questions for you:', '智能体有几个问题想问您：', 'Click to respond to the questions.', '点击回答这些问题。'],
        ['The agent has a question for you:', '智能体有个问题想问您：', 'Click to respond to the question.', '点击回答这个问题。'],
        ['The agent has a question for you:', '智能体有个问题想问您：', 'Delete', 'Delete'],
        ['Action requires your attention', '有操作需要您处理', 'The agent is waiting for your input.', '智能体正在等待您输入。'],
        ['Requesting your permission:', '正在请求您的许可：', 'Settings', 'Settings'],
        ['Requesting your permission to open site:', '正在请求您允许打开网站：', 'local', 'local'],
        ['Requesting your permission to download from:', '正在请求您允许从以下位置下载：', 'open', 'open'],
        ['Requesting your permission in Terminal:', '正在请求您授权在终端中执行操作：', 'Command: help', '命令：help'],
        ['Requesting your permission to open URL:', '正在请求您允许打开 URL：', 'URL: https://example.org', 'URL: https://example.org'],
        ['Antigravity', 'Antigravity', 'Agent finished: read', '智能体已完成任务：read'],
        ['Antigravity', 'Antigravity', 'Agent finished', '智能体已完成任务'],
    ]) {
        const id = title === 'Antigravity' ? 'agent-finished-plan-3' : '2plan';
        const options = Object.freeze({ id, title, body, payload, silent: true });
        const result = localizeHubNotification(options);
        assert.deepEqual(result, { ...options, title: translated, body: expected });
        assert.equal(result.payload, payload);
    }
    const unrelated = { id: 'other', title: 'Open', body: 'Agent finished: plan', payload };
    assert.equal(localizeHubNotification(unrelated), unrelated);
}


function mentionFixture() {
    const f = slotFixture();
    const { element: el, id } = f;
    const menu = el('div', undefined, { 'data-mention-menu': '', role: 'listbox', 'aria-label': 'Mentions' });
    const list = el('div', undefined, {}, menu);
    function option(name, description, { category = false, dir = 'auto' } = {}) {
        const item = el('div', undefined, { role: 'option' }, list);
        const row = el('div', undefined, category ? id('menu-category-row') : {}, item);
        const label = el('span', undefined, id('menu-option-label'), row);
        const inner = el('span', name, {}, label);
        const detail = el('span', undefined, { ...id('menu-option-description'), dir }, row);
        const body = el('span', description, {}, detail);
        return { row, label, inner, detail, body };
    }
    return { ...f, list, option };
}

async function slashCommands() {
    const { win, option, element: el, id, veiled } = mentionFixture();
    const commands = JSON.parse(fs.readFileSync(0, 'utf8'));
    const rows = commands.map(([name, en, zh]) => ({ name, en, zh, ...option(name, en) }));
    const help = option('help', '');
    const plan = rows.find(row => row.name === 'plan');
    const schedule = rows.find(row => row.name === 'schedule');
    const dispose = installZhCnPreload(win);
    while (veiled()) await delay(1);
    for (const { name, zh, label, detail } of rows) {
        assert.equal(label.textContent, name, name);
        assert.equal(detail.textContent, zh, name);
    }
    for (const name of ['theme', 'antigravity-guide']) {
        const skill = rows.find(row => row.name === name);
        assert.match(skill.detail.textContent, /[一-鿿]/);
        skill.inner.firstChild.data = 'custom';
        await delay(5);
        assert.equal(skill.detail.textContent, skill.en);
    }
    assert.notEqual(schedule.label.textContent, plan.label.textContent);
    assert.equal(help.label.textContent, 'help');
    assert.equal(help.detail.textContent, '');

    // React can reuse the same row for a workflow with a different name.
    schedule.inner.firstChild.data = 'custom';
    plan.inner.firstChild.remove();
    const mark = el('span', 'plan', id('fuzzy-match-highlight'), plan.inner);
    await delay(5);
    assert.equal(schedule.detail.textContent, schedule.en);
    assert.equal(mark.textContent, 'plan');
    assert.equal(plan.detail.textContent, plan.zh);
    schedule.inner.textContent = 'schedule';
    await delay(5);
    assert.equal(schedule.detail.textContent, schedule.zh);
    dispose();
}

async function mentionMenu() {
    const { win, option, list, element: el, text, id, add, data, check, veiled } = mentionFixture();
    add('div', 'Recent Files', '最近文件', id('menu-section-header'), list);
    const category = option('Conversations', 'Search conversations', { category: true });
    const file = option('open', 'rules', { dir: 'rtl' });
    const symbol = option('browser', undefined, { dir: 'rtl' });
    symbol.body.setAttribute('dir', 'ltr');
    data('span', 'plan', {}, symbol.body);
    data('span', 'plugin', id('menu-option-trailing-label'), file.row);
    file.label.setAttribute('title', 'open');
    const matches = option(undefined, undefined);
    data('span', 'goal', id('fuzzy-match-highlight'), matches.inner);
    text('-', matches.inner);
    data('span', 'plan', id('fuzzy-match-highlight'), matches.inner);
    const source = 'Plan carefully before executing a task.';
    const split = option('plan', undefined);
    const highlight = el('span', 'Plan', id('fuzzy-match-highlight'), split.body);
    text(source.slice(4), split.body);
    const whole = option('plan', undefined);
    data('span', source, id('fuzzy-match-highlight'), whole.body);
    const custom = [['automation', 'New Conversation'], ['plugin', '5m ago'], ['swarm', 'Rules'],
        ['goal', 'Settings'], ['plan', source.toLowerCase()], ['custom', source]];
    const items = custom.map(([name, description]) => option(name, description));
    const otherMenu = el('div', undefined, { role: 'listbox' });
    const outside = add('span', 'Browser', '浏览器', id('menu-option-label'), otherMenu);
    const dispose = installZhCnPreload(win);
    while (veiled()) await delay(1);
    check();
    assert.equal(category.label.textContent, '对话');
    assert.equal(category.detail.textContent, '搜索对话');
    assert.equal(file.label.textContent, 'open');
    assert.equal(file.label.getAttribute('title'), 'open');
    assert.equal(file.detail.textContent, 'rules');
    assert.equal(symbol.label.textContent, 'browser');
    assert.equal(matches.label.textContent, 'goal-plan');
    assert.equal(highlight.textContent, 'Plan');
    assert.equal(split.detail.textContent, source);
    assert.deepEqual(items.map(({ label, detail }) => [label.textContent, detail.textContent]), custom);
    otherMenu.setAttribute('data-mention-menu', '');
    category.row.setAttribute('data-testid', 'result');
    file.inner.firstChild.data = 'schedule';
    file.body.firstChild.data = 'plan';
    await delay(5);
    assert.equal(outside.textContent, 'Browser');
    assert.equal(category.label.textContent, 'Conversations');
    assert.equal(category.detail.textContent, 'Search conversations');
    assert.equal(file.label.textContent, 'schedule');
    assert.equal(file.detail.textContent, 'plan');
    dispose();
}

async function fileBreadcrumbs() {
    const { win, element: el, text, add, check, veiled } = slotFixture();
    function header(label, names) {
        const nav = el('nav', undefined, { 'aria-label': label });
        const scroll = el('div', undefined, {}, nav);
        const buttons = names.map((name, i) => {
            if (i) el('span', '›', {}, scroll);
            const segment = el('div', undefined, { 'data-uri': 'file:///' + names.slice(0, i + 1).join('/') }, scroll);
            const button = el('button', undefined, { type: 'button', title: name }, segment);
            if (i === names.length - 1) el('div', undefined, { class: 'shrink-0' }, button);
            text(name, button);
            return button;
        });
        add('button', 'Rules', '规则', {}, nav);
        return { nav, names, buttons };
    }
    const file = header('File path breadcrumbs', ['<USER_HOME>', '.gemini', 'config', 'rules', 'codex-commander.md']);
    const folder = header('文件路径导航', ['rules', 'plan', 'open']);
    for (const [en, zh] of Object.entries({ Goal: '目标', Schedule: '计划', Plan: '计划', Browser: '浏览器', Rules: '规则' })) {
        add('button', en, zh);
    }
    add('button', 'Plan', '计划', { type: 'button' }, el('div', undefined, { 'data-uri': 'file:///other' }));
    const otherNav = el('nav', undefined, { 'aria-label': 'Projects' });
    add('button', 'Rules', '规则', { type: 'button' }, el('div', undefined, { 'data-uri': 'file:///rules' }, otherNav));
    const lateSegment = el('div', undefined, {}, file.nav);
    const lateButton = add('button', 'open', '打开', { type: 'button', title: 'open' }, lateSegment);
    const dispose = installZhCnPreload(win);
    while (veiled()) await delay(1);
    check();
    assert.equal(file.nav.getAttribute('aria-label'), '文件路径导航');
    for (const { names, buttons } of [file, folder]) {
        assert.deepEqual(buttons.map(button => button.textContent), names);
        assert.deepEqual(buttons.map(button => button.getAttribute('title')), names);
    }
    file.nav.setAttribute('aria-label', '文件路径面包屑');
    lateSegment.setAttribute('data-uri', 'file:///open');
    const active = file.buttons.at(-1);
    active.lastChild.data = 'open';
    active.setAttribute('title', 'plan');
    await delay(5);
    assert.equal(lateButton.textContent, 'open');
    assert.equal(lateButton.getAttribute('title'), 'open');
    assert.equal(active.textContent, 'open');
    assert.equal(active.getAttribute('title'), 'plan');
    active.lastChild.remove();
    const nested = el('span', 'rules', { title: 'Rules' }, active);
    await delay(5);
    assert.equal(active.textContent, 'rules');
    assert.equal(nested.getAttribute('title'), 'Rules');
    dispose();
}

async function permissionLabels() {
    const { win, element: el, id, add, check } = slotFixture();
    for (const [source, expected] of [
        ['Paste a code instead', '改为粘贴授权码'], ['Paste code', '粘贴授权码'], ['Submit code', '提交授权码'],
        ['Select model with Ctrl+M', '按 Ctrl+M 选择模型'], ['Select model with ⌘⇧K', '按 ⌘⇧K 选择模型'],
        ['Select model with', '选择模型'], ['Select a model in the model selector', '在模型选择器中选择一个模型'],
        ['Ask', '提问'], ['Mark Read', '标为已读'], ['From', '发件人'],
    ]) add('button', source, expected);
    const portal = el('div', undefined, { 'data-base-ui-portal': '' });
    const settings = el('div', undefined, { class: 'settings-modal-container' }, portal);
    const list = el('div', undefined, { 'data-select-popup': '', id: 'modes', role: 'listbox' },
        el('div', undefined, { 'data-base-ui-portal': '' }, portal));
    const native = el('select', undefined, { class: 'absolute inset-0 h-full w-full cursor-pointer opacity-0' }, settings);
    let ask;
    for (const [label, expected] of [['Allow', '允许'], ['Ask', '每次询问'], ['Deny', '拒绝']]) {
        const trigger = el('button', undefined, { class: 'agy-select-trigger capitalize' }, settings);
        if (label === 'Ask') ask = trigger;
        add('span', label, expected, {}, trigger);
        add('div', label, expected, { role: 'option', 'data-value': label.toLowerCase() }, list);
        add('option', label, expected, { value: label.toLowerCase() }, native);
    }
    const group = el('div', undefined, { 'data-slot': 'toggle-group', ...id('computer-app-policy-select-demo') }, settings);
    for (const [label, expected] of [['Ask', '每次询问'], ['Always', '始终'], ['Never', '从不']]) {
        add('button', label, expected, id('computer-app-policy-' + label.toLowerCase() + '-demo'), group);
    }
    const label = el('label');
    const input = el('input', undefined, { type: 'checkbox', value: 'read' }, label);
    add('span', 'Read', '读取', {}, label);
    const option = add('option', 'Read', '读取', { value: 'read' }, native);
    const summary = el('button', undefined, { 'aria-label': 'Pull request actions' });
    add('span', 'Read, Update, Merge, Approve', '读取、更新、合并、批准', {}, summary);
    add('span', 'Reads', '读取来源', {}, el('div', undefined, id('automation-details')));
    const dispose = installZhCnPreload(win);
    await delay(25);
    ask.setAttribute('aria-controls', 'modes');
    ask.setAttribute('aria-expanded', 'true');
    await delay(10);
    check();
    for (const node of [input, option]) assert.equal(node.getAttribute('value'), 'read');
    assert.equal(native.firstChild.nextSibling.getAttribute('value'), 'ask');
    dispose();
}

async function confirmationData() {
    const { win, element: el, text, id, add, data, check } = slotFixture();
    const details = el('dl', undefined, id('permission-download-details'));
    for (const [label, expected, value] of [
        ['File', '文件', 'download'], ['From', '来源', 'From'], ['Redirected from', '重定向来源', 'Open'],
        ['Type', '类型', 'File'], ['Save to', '保存到', 'Local'], ['Help', 'Help', 'Help'],
    ]) {
        add('dt', label, expected, {}, details);
        data('dd', value, {}, details);
    }
    const commands = [];
    for (const [cmd, expected] of [['help', '帮助'], ['copy', '复制'], ['move', '移动'], ['start', '开始'],
        ['copy "Open" "Review"', null]]) {
        const container = el('div', undefined, { ...id('permission-trigger-command'), title: cmd });
        const prefix = text('Command: ', container);
        data('span', cmd, { class: 'font-mono' }, container);
        commands.push({ container, cmd, prefix });
        if (expected) add('button', cmd, expected);
    }
    const direct = el('div', undefined, id('permission-trigger-command'));
    text('Command: ', direct);
    const literal = text('help', direct);
    const card = el('div', undefined, id('computer-confirmation-card'));
    for (const [source, target] of [
        ['Confirmation', '确认'], ['Confirm action', '确认操作'], ['Verifying action…', '正在验证操作…'],
        ['This request is no longer available.', '此请求已失效。'], ['Action denied.', '已拒绝此操作。'],
        ['Target preview unavailable. This action can’t be allowed.', '无法预览目标，不能允许此操作。'],
        ['Open Review to review and allow this action.', '请打开 Review 以查看并允许此操作。'],
        ['Enter credentials directly in Open, then reply in chat.', '请直接在 Open 中输入凭据，然后在聊天中回复。'],
        ['Send in Open', '在 Open 中发送'], ['Take a moment to review, then try again.', '请先仔细核对，然后重试。'],
        ['Click again in Open.', '请在 Open 中再次点击。'], ["This action can't be allowed.", '无法允许此操作。'],
        ['Already answered — nothing was performed.', '已答复，未执行任何操作。'],
    ]) add('span', source, target, {}, card);
    add('div', 'Agent note: Open', '智能体备注：Open', id('computer-confirmation-agent'), card);
    data('span', 'Open', {}, card);
    const dl = el('dl', undefined, {}, card);
    for (const [label, target, value] of [
        ['To', '收件人', 'Open'], ['Window', '窗口', 'Approve'], ['Site', '站点', 'Local'],
        ['Target', '目标', 'Help'], ['Message', '消息', 'Approve'], ['Text', '文本', 'Open'],
        ['Text', '文本', 'Approve\nOpen'],
    ]) {
        add('dt', label, target, {}, dl);
        data('dd', value, { class: ['Text', 'Message'].includes(label) ? 'whitespace-pre-wrap' : '' }, dl);
    }
    const preview = el('dd', undefined, {}, dl);
    const nested = data('span', 'Approve', {}, preview);
    const crop = el('img', undefined, { ...id('computer-confirmation-crop'), title: 'Open' }, card);
    add('button', 'Approve', '批准', {}, card);
    add('button', 'Allow', '允许', {}, card);
    const dispose = installZhCnPreload(win);
    await delay(30);
    check();
    for (const { container, cmd, prefix } of commands) {
        assert.equal(prefix.data, '命令： ');
        assert.equal(container.getAttribute('title'), cmd);
    }
    assert.equal(literal.data, 'help');
    assert.equal(crop.getAttribute('title'), 'Open');
    nested.firstChild.data = 'Open';
    nested.setAttribute('title', 'Open');
    commands[0].container.setAttribute('title', 'copy');
    await delay(5);
    assert.equal(nested.textContent, 'Open');
    assert.equal(nested.getAttribute('title'), 'Open');
    assert.equal(commands[0].container.getAttribute('title'), 'copy');
    dispose();
}

async function csvAndNames() {
    const { win, element: el, id, add, data, check } = slotFixture();
    const viewer = el('div', undefined, id('csv-file-viewer'));
    const filter = el('input', undefined, { ...id('csv-filter-input'), placeholder: 'Filter rows...' }, viewer);
    add('button', 'Clear', '清除', id('csv-filter-clear'), viewer);
    const count = add('span', '2 rows', '2 行', id('csv-row-count'), viewer);
    const grid = el('div', undefined, { ...id('csv-scroll-viewport'), role: 'grid' }, viewer);
    data('button', 'Agent', id('csv-header-0'), grid);
    const row = el('div', undefined, id('csv-data-row-0'), grid);
    const cell = data('div', 'open', {}, row);
    data('div', '中文文件.csv', {}, row);
    add('div', 'Empty table', '空表格', id('csv-file-viewer'));
    for (const name of ['Flash Lite', 'Flash', 'Pro', 'Open', '自定义 Pro']) {
        data('div', name, { ...id('sidecar-model-option'), 'data-model': name });
        for (const slot of ['schedule-editor-model', 'new-sidecar-model', 'sidecar-model-select']) {
            for (const loading of [true, false]) {
                const props = loading ? { 'data-loading': 'true', 'aria-busy': 'true' } : {};
                const trigger = el('div', undefined, { ...id(slot), 'data-model': name, ...props });
                data('span', name, { class: 'truncate select-none' }, trigger);
            }
        }
    }
    data('span', 'Review', id('coordinator-card-title'));
    data('span', 'Local', id('conversation-hover-card-machine-name'));
    const task = el('div', undefined, { ...id('cloud-trigger-row'), role: 'button' });
    data('span', 'Open', { class: 'text-foreground truncate' }, el('div', undefined, {}, task));
    data('div', 'Open', id('automation-name'), task);
    add('button', 'Delete', '删除', id('cloud-trigger-delete'), task);
    for (const [source, target] of [['Agent', '智能体'], ['open', '打开'], ['Review', '审查'],
        ['Local', '本地'], ['Open', '打开'], ['Pro', '专业版']]) add('button', source, target);
    const dispose = installZhCnPreload(win);
    await delay(35);
    check();
    assert.equal(filter.getAttribute('placeholder'), '筛选行…');
    cell.firstChild.data = 'Agent';
    cell.setAttribute('title', 'Agent');
    count.firstChild.data = '1 / 2 rows';
    await delay(10);
    assert.equal(cell.textContent, 'Agent');
    assert.equal(cell.getAttribute('title'), 'Agent');
    assert.equal(count.textContent, '1 / 2 行');
    dispose();
}

async function v239Delta() {
    const f = fixture();
    const { element: el } = f;
    const ssh = el('div', undefined, { 'data-testid': 'v239-delta' });
    const mic = el('p', 'Microphone access for this SSH host was denied. Quit and reopen the app to be asked again.', {}, ssh);
    const hub = el('button', 'Open Desktop Hub window required', {}, ssh);
    const quota = el('span', 'Your quota for this model will reset on 3:00 PM.', {}, ssh);
    const usage = el('span', 'Your 5-hour usage limit has been reached. It will refresh on 3:00 PM.', {}, ssh);
    const plugin = el('p', 'Develop, verify, deploy, and monitor mobile apps with Expo and React Native, from Expo docs to EAS builds, TestFlight, and app stores.', {}, ssh);
    const builtin = el('p', 'Native swarm board sidecar', {}, ssh);
    const code = el('code', 'Open Desktop Hub window required Your quota for this model will reset on 3:00 PM.', {}, ssh);
    const markdown = el('button', undefined, { 'data-testid': 'markdown-table-copy-markdown' }, ssh);
    el('svg', undefined, {}, markdown);
    const markdownLabel = el('span', 'Copy as Markdown', {}, markdown);
    const auth = el('button', 'Submit code', { 'data-testid': 'onboarding-auth-code-submit' }, ssh);
    const folderExists = el('p', 'Install folder "Example" is already in use', {}, ssh);
    const taskMissing = el('p', 'Task "Build" not found.', {}, ssh);
    const folderMissing = el('p', '“Project” does not exist. Would you like to create it?', {}, ssh);
    const badFolder = el('p', '“New folder” isn’t a valid folder name.', {}, ssh);
    const remoteArtifact = el('p', 'Error: Artifacts from remote conversations are not available here.', {}, ssh);
    const localArtifact = el('p', 'Error: Artifacts from local conversations are not available here.', {}, ssh);
    const selectTheme = el('p', 'Select Dark Theme', {}, ssh);
    const pluginTitle = el('p', 'Open the Google Drive plugin', {}, ssh);

    assert.equal(mic.textContent, 'Microphone access for this SSH host was denied. Quit and reopen the app to be asked again.');
    assert.equal(hub.textContent, 'Open Desktop Hub window required');
    assert.equal(quota.textContent, 'Your quota for this model will reset on 3:00 PM.');
    assert.equal(usage.textContent, 'Your 5-hour usage limit has been reached. It will refresh on 3:00 PM.');
    assert.equal(plugin.textContent, 'Develop, verify, deploy, and monitor mobile apps with Expo and React Native, from Expo docs to EAS builds, TestFlight, and app stores.');
    assert.equal(builtin.textContent, 'Native swarm board sidecar');
    assert.match(code.textContent, /^Open Desktop Hub/);
    assert.equal(markdownLabel.textContent, 'Copy as Markdown');
    assert.equal(auth.textContent, 'Submit code');
    assert.equal(folderExists.textContent, 'Install folder "Example" is already in use');
    assert.equal(taskMissing.textContent, 'Task "Build" not found.');
    assert.equal(folderMissing.textContent, '“Project” does not exist. Would you like to create it?');
    assert.equal(badFolder.textContent, '“New folder” isn’t a valid folder name.');
    assert.equal(remoteArtifact.textContent, 'Error: Artifacts from remote conversations are not available here.');
    assert.equal(localArtifact.textContent, 'Error: Artifacts from local conversations are not available here.');
    assert.equal(selectTheme.textContent, 'Select Dark Theme');
    assert.equal(pluginTitle.textContent, 'Open the Google Drive plugin');

    const dispose = installZhCnPreload(f.win);
    await delay(20);
    assert.equal(mic.textContent, '此 SSH 主机的麦克风访问权限遭拒。请退出并重新打开应用，以再次请求权限。');
    assert.equal(hub.textContent, '需要打开 Desktop Hub 窗口');
    assert.equal(quota.textContent, '此模型的配额将于 3:00 PM 重置。');
    assert.equal(usage.textContent, '您已达到 5 小时使用上限，将于 3:00 PM 恢复。');
    assert.match(plugin.textContent, /Expo 和 React Native/);
    assert.match(builtin.textContent, /原生智能体集群/);
    assert.match(code.textContent, /^Open Desktop Hub/);
    assert.equal(markdownLabel.textContent, '复制为 Markdown');
    assert.equal(auth.textContent, '提交授权码');
    assert.equal(folderExists.textContent, '文件夹“Example”已在使用中');
    assert.equal(taskMissing.textContent, '找不到任务“Build”。');
    assert.equal(folderMissing.textContent, '“Project”不存在。要创建吗？');
    assert.equal(badFolder.textContent, '“New folder”不是有效的文件夹名称。');
    assert.equal(remoteArtifact.textContent, '错误：此处无法查看远程对话中的产物。');
    assert.equal(localArtifact.textContent, '错误：此处无法查看本地对话中的产物。');
    assert.equal(selectTheme.textContent, '选择深色主题');
    assert.equal(pluginTitle.textContent, '打开 Google Drive 插件');
    assert.match(fs.readFileSync(process.argv[2], 'utf8'), /onboarding-auth-code-submit[^\n]*translation: '提交授权码'/);
    dispose();
}

async function approvalScope() {
    const { win, add, element, text, data, id, check } = slotFixture();
    for (const [action, target] of [
        ['read access to this path', '读取此路径'], ['write access to this path', '写入此路径'],
        ['reading this URL', '读取此 URL'], ['executing actions on this URL', '在此 URL 上执行操作'],
        ['running this command', '运行此命令'], ['running this command outside the sandbox', '在沙盒外运行此命令'],
        ['using this MCP tool', '使用此 MCP 工具'], ['access to this resource', '访问此资源'],
        ['a one-time administrator (UAC) elevation', '请求一次管理员权限提升（UAC）'],
    ]) {
        add('span', 'Allow ' + action + '?', '允许' + target + (target.endsWith('URL') ? ' 吗？' : '吗？'));
        add('span', 'Save rule to always allow ' + action + '?', '保存规则，始终允许' + target + (target.endsWith('URL') ? ' 吗？' : '吗？'));
    }
    add('span', 'Allow the browser agent to download a file?', '允许浏览器智能体下载文件吗？');
    add('span', 'Save rule to always allow browser downloads from this site?', '保存规则，始终允许浏览器从此站点下载文件吗？');
    const options = [
        ['Yes, allow in this conversation', '是，在此对话中允许', 'CONVERSATION'],
        ['Yes, always allow in this project', '是，在此项目中始终允许', 'PROJECT'],
        ['Yes, always allow', '是，始终允许', 'GLOBAL'], ['Yes, allow', '是，允许', 'ONCE'],
        ['Yes, allow this download', '是，允许本次下载', 'ONCE'], ['Yes, allow for this task', '是，在本次任务中允许', 'ONCE'],
        ['Yes, allow this time', '是，仅允许这一次', 'ONCE'],
        ['Yes, save rule in this conversation', '是，在此对话中保存规则', 'CONVERSATION'],
        ['Yes, and always allow in this conversation', '是，在此对话中始终允许', 'CONVERSATION'],
        ['Yes, allow for this conversation', '是，在此对话中允许', 'CONVERSATION'],
        ['Yes, save rule globally', '是，在全局保存规则', 'GLOBAL'], ['Yes, and always allow', '是，始终允许', 'GLOBAL'],
    ].map(([source, expected, scope], index) =>
        [add('button', source, expected, { id: 'option-' + index, 'data-scope': scope }), scope]);
    const parts = [
        ['Yes, allow downloads from ', ' for this run', '是，本次运行允许从 Open 下载'],
        ['Yes, allow downloads from ', ' in this conversation', '是，在此对话中允许从 Open 下载'],
        ['Yes, always allow downloads from ', '', '是，始终允许下载，来源为 Open'],
        ['Yes, allow ', ' in this conversation', '是，在此对话中允许 Open'],
        ['Yes, always allow ', '', '是，始终允许 Open'],
        ["Yes, save rule for '", "' globally", '是，在全局为“Open”保存规则'],
        ["Yes, save rule for '", "' in this conversation", '是，在此对话中为“Open”保存规则'],
        ["Yes, and always allow '", "' in this conversation", '是，在此对话中始终允许“Open”'],
        ["Yes, and always allow '", "'", '是，始终允许“Open”'],
    ].map(([prefix, suffix, expected]) => {
        const row = element('span', undefined, id('inline-permission-scope-1'));
        text(prefix, row);
        data('strong', 'Open', {}, row);
        if (suffix) text(suffix, row);
        return [row, expected];
    });
    const dispose = installZhCnPreload(win);
    await delay(35);
    check();
    options.forEach(([button, scope], i) => {
        assert.equal(button.getAttribute('id'), 'option-' + i);
        assert.equal(button.getAttribute('data-scope'), scope);
    });
    for (const [row, expected] of parts) assert.equal(row.textContent, expected);
    dispose();
}

async function budgetAndBilling() {
    const { win, add, check } = slotFixture();
    for (const [source, expected] of [
        ['1 rule exceeded the rules budget and was demoted from full inline content to a file-path pointer.',
            '有 1 条规则超出规则预算，已在上下文中将全文替换为文件路径引用。'],
        ['2 rules exceeded the rules budget and were demoted from full inline content to a file-path pointer.',
            '有 2 条规则超出规则预算，已在上下文中将全文替换为文件路径引用。'],
        ['1 item in Hooks exceeded the customization budget and was excluded from context.',
            '有 1 项钩子超出自定义配置预算，已从上下文中排除。'],
        ['2 items in Skills exceeded the customization budget and were excluded from context.',
            '有 2 项技能超出自定义配置预算，已从上下文中排除。'],
        ['Controls permissions for remote conversations.', '设置远程对话的权限。'],
        ['Controls permissions for Acme conversations.', '设置 Acme 对话的权限。'],
        ['AI Credits', 'AI 点数'], ['Model Credits', 'AI 点数'],
        ['Model Quota', '模型配额'], ['Manage your model quota and credits.', '管理模型配额和 AI 点数。'],
        ['Get More AI Credits', '获取更多 AI 点数'], ['Purchase Credits', '购买点数'],
        ['Available AI credits: 21', '可用 AI 点数：21'],
        ['Your quota for this model resets at 09:00.', '此模型的配额将于 09:00 重置。'],
        ['Your quota for Gemini Pro resets on Dec 20, 2026.', 'Gemini Pro 的配额将于 Dec 20, 2026 重置。'],
        ['Your quota for Gemini Pro has been reached.', 'Gemini Pro 的配额已用尽。'],
        ['Your quota for this model has been reached. Switch to another available model to continue.',
            '此模型的配额已用尽。请切换到其他可用模型以继续。'],
        ['Your quota for Pro will reset on 12/20, 9:00 AM. Switch to another available model to continue.',
            'Pro 的配额将于 12/20, 9:00 AM 重置。请切换到其他可用模型以继续。'],
        ['You need more AI Credits to send messages. To continue using this model now, purchase more AI Credits.',
            '发送消息需要更多 AI 点数。如需立即继续使用此模型，请购买更多 AI 点数。'],
        ["You need at least 12 AI Credits to send messages. To continue using Gemini 3.1 Pro now, purchase more AI Credits. Your plan's baseline quota will refresh on 10:00.",
            '发送消息至少需要 12 个 AI 点数。如需立即继续使用 Gemini 3.1 Pro，请购买更多 AI 点数。您的方案基础配额将于 10:00 重置。'],
        ['Your 5-hour usage limit has been reached. It will refresh on 8:00 AM.', '您已达到 5 小时使用上限，将于 8:00 AM 恢复。'],
    ]) add('span', source, expected);
    for (const source of ['Two items in Skills exceeded the customization budget and were excluded from context.',
        '2 misc in Skills exceeded the customization budget and were excluded from context.',
        '2 items in Skills exceeded the customization budget and are excluded from context.']) add('span', source, source);
    const dispose = installZhCnPreload(win);
    await delay(30);
    check();
    dispose();
}

async function desktopCopy() {
    const { win, add, id, data, element, text, check } = slotFixture();
    const feed = element('button');
    text('Reset (', feed);
    const count = text('2', feed);
    const hidden = element('button', undefined, id('agents-show-all-btn'));
    text('Show all (', hidden);
    text('3', hidden);
    text(' hidden)', hidden);
    text(' cleared)', feed);
    const settings = element('div', undefined, { class: 'settings-modal-container' });
    add('span', 'Feature X (experimental)', 'Feature X（实验版）', {}, settings);
    const select = element('select', undefined, { class: 'absolute inset-0 h-full w-full cursor-pointer opacity-0' }, settings);
    const platforms = [
        ['Web (desktop, remote agents, enterprise)', '网页版（桌面端，远程智能体，企业版）'],
        ['Web (mobile, remote agents, enterprise)', '网页版（移动端，远程智能体，企业版）'],
        ['Web (desktop, remote agents, enterprise, PWA)', '网页版（桌面端，远程智能体，企业版，PWA）'],
        ['Web (mobile, remote agents, enterprise, PWA)', '网页版（移动端，远程智能体，企业版，PWA）'],
        ['Extension (remote agents)', '扩展（远程智能体）'], ['Extension (remote agents, enterprise)', '扩展（远程智能体，企业版）'],
        ['Extension (Cider, remote agents)', '扩展（Cider，远程智能体）'],
    ].map(([source, expected], i) => add('option', source, expected, { value: 'env' + i }, select));
    for (const [source, expected] of [
        ['Show more (3)', '显示更多（3）'], ['Show submitted (3)', '显示已提交项（3）'], ['Generation Steps (3)', '生成步骤（3）'],
        ['Start Best-of-3', '启动多响应择优（3 选 1）'], ['Show all (3)', '显示全部（3）'], ['Hide non-admin (3)', '隐藏非管理员（3）'],
        ['Reset (2 cleared)', '重置（已清除 2 项）'], ['3 More', '另有 3 项'],
        ['No documents', '暂无文档'], ['No links', '暂无链接'], ['No uploads', '暂无上传内容'],
        ['Hook', '钩子'], ['+ Add Hook', '+ 添加钩子'], ['Worktree', '工作树'], ['Worktree Name', '工作树名称'],
        ['Account', '账号'], ['Account connection was not completed.', '账号连接未完成。'],
        ['Agent', '智能体'], ['Swarm', '智能体集群'], ['Subagent', '子智能体'], ['Conversation Link', '对话链接'],
        ['Loading plugin...', '正在加载插件…'], ['Loading bundle...', '正在加载插件包…'], ['Loading app...', '正在加载应用…'],
        ['Failed to delete plugin. Please try again.', '删除插件失败。请重试。'],
        ['Added plugins are available on your next message and sync across your desktop and remote sessions.',
            '添加的插件从下一条消息起可用，并会在桌面端和远程会话之间同步。'],
        ['Added plugins are available in new conversations and sync across your desktop and remote sessions.',
            '添加的插件可在新对话中使用，并会在桌面端和远程会话之间同步。'],
        ['Connecting...', '正在连接…'], ['Connecting…', '正在连接…'], ['Relaunching...', '正在重启…'],
        ['Processing...', '正在处理…'], ['Recording...', '正在录音…'],
        ['ABFS Workspace (Beta)', 'ABFS 工作区（Beta）'], ['Select ABFS Workspace (Beta)', '选择 ABFS 工作区（Beta）'],
        ['Create ABFS Workspace (Beta)', '创建 ABFS 工作区（Beta）'],
    ]) add('span', source, expected);
    const snooze = element('button', undefined, { ...id('conversation-snooze-preset-next_week'), value: '123456' });
    add('span', 'Mon 9:00 AM', '周一上午 9:00', {}, snooze);
    data('span', 'Mon 9:00 AM');
    const logs = element('div', undefined, id('sidecar-logs-content'));
    data('pre', 'No logs available.', {}, logs);
    data('pre', 'Error: Help', {}, logs);
    add('span', 'No logs available.', '暂无日志。');
    const dispose = installZhCnPreload(win);
    await delay(35);
    check();
    assert.equal(snooze.getAttribute('value'), '123456');
    platforms.forEach((option, i) => assert.equal(option.getAttribute('value'), 'env' + i));
    assert.equal(feed.textContent, '重置（已清除 2 项）');
    assert.equal(hidden.textContent, '显示全部（已隐藏 3 项）');
    count.data = '5';
    await delay(5);
    assert.equal(feed.textContent, '重置（已清除 5 项）');
    dispose();
}

async function automationAndBrowser() {
    const { win, add, id, element, data, check } = slotFixture();
    for (const [source, expected] of [
        ['Flash · This computer · Same conversation', 'Flash · 本机 · 同一对话'],
        ['Pro · Research · This computer', 'Pro · Research · 本机'], ['Pro', 'Pro'],
        ['Custom · This computer · Lite', 'Custom · This computer · Lite'],
    ]) add('span', source, expected, id('automation-model-value'));
    const warning = element('div', undefined, id('automation-model-unavailable'));
    for (const [source, expected] of [
        ['Gemini Legacy is no longer available. Runs use Flash instead. Pick a model to change it.',
            'Gemini Legacy 已不可用。运行时将改用 Flash。可在此更换模型。'],
        ['Legacy is no longer available. Runs will fail until you pick another model. Pick a model to change it.',
            'Legacy 已不可用。选择其他模型之前，运行将失败。可在此更换模型。'],
    ]) {
        add('span', source, expected, {}, warning);
        data('span', source);
    }
    add('span', 'Legacy is no longer available. Runs use Pro instead.', 'Legacy 已不可用。运行时将改用 Pro。', {}, warning);
    add('span', 'Legacy is no longer available. Runs will fail until you pick another model.',
        'Legacy 已不可用。选择其他模型之前，运行将失败。', {}, warning);
    const warnings = [
        ['Credentials expired. This automation will not run until credentials are refreshed', '凭据已过期，刷新凭据后此自动化任务才能运行。'],
        ['Credentials expiring soon. Refresh credentials to keep this automation running', '凭据即将过期。请刷新凭据以保持此自动化任务运行。'],
        ['Credentials expire in 2d 1h 30m. Refresh credentials to keep this automation running', '凭据将在 2 天 1 小时 30 分钟后过期。请刷新凭据以保持此自动化任务运行。'],
    ].map(([source, expected]) => {
        add('span', source, expected);
        return [element('span', undefined, { ...id('cloud-trigger-credential-warning'), role: 'img', 'aria-label': source }), expected];
    });
    for (const [source, expected] of [
        ['Scheduled run is waiting for your input.', '计划运行正在等待您输入。'],
        ['Scheduled automation is running now.', '计划的自动化任务正在运行。'],
        ['Scheduled run finished.', '计划运行已完成。'], ['Automation saved', '自动化任务已保存'],
        ['Typing into Browser', '正在浏览器中输入'], ['Typed into Browser', '已在浏览器中输入'],
        ['Resizing Browser window', '正在调整浏览器窗口大小'], ['Resized Browser window', '已调整浏览器窗口大小'],
        ['Taking Screenshot', '正在截图'], ['Took Screenshot', '已截图'],
        ['Clicking element in Browser', '正在浏览器中点击元素'], ['Clicked element in Browser', '已在浏览器中点击元素'],
        ['Clicking element "Open"', '正在点击元素“Open”'], ['Clicked element "Open"', '已点击元素“Open”'],
        ['Scrolling up in Browser', '正在浏览器中向上滚动'], ['Scrolled down in Browser', '已在浏览器中向下滚动'],
        ['Loading browser steps…', '正在加载浏览器步骤…'], ['Browser task still running…', '浏览器任务仍在运行…'],
        ['No browser steps recorded', '未记录浏览器步骤'], ['Showing latest 5 browser steps', '正在显示最近 5 个浏览器步骤'],
        ['-12px horizontally', '水平 -12 像素'], ['5px vertically', '垂直 5 像素'],
        ['12px horizontally,5px vertically', '水平 12 像素，垂直 5 像素'], ['0px', '0 像素'],
        ['-1.5px horizontally, -3px vertically', '水平 -1.5 像素，垂直 -3 像素'],
    ]) add('span', source, expected);
    const dispose = installZhCnPreload(win);
    await delay(35);
    check();
    for (const [badge, expected] of warnings) assert.equal(badge.getAttribute('aria-label'), expected);
    dispose();
}

async function accessibleSlots() {
    const { win, add, id, data, element, check } = slotFixture();
    const badge = { class: 'rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground' };
    add('span', 'Basic auth', '基本认证', badge);
    data('span', 'Basic auth');
    for (const value of ['Basic ZGVtbw==', 'Bearer', 'Bearer example', 'Authorization: Basic auth', 'Authorization: Bearer example']) {
        data('span', value, badge);
    }
    const controls = [
        ['a', 'Open plugin page', '打开插件页面'], ['button', 'Close Logs Modal', '关闭日志对话框'],
        ['button', 'Toggle file diff', '切换文件差异视图'], ['button', 'Cancel step', '取消步骤'],
    ].map(([tag, source, expected]) => [add(tag, source, expected, { 'aria-label': source }), expected]);
    const icon = element('span', undefined, { 'aria-label': 'Cancel step', 'data-tooltip-id': 'tool-cancel-step' },
        element('div', undefined, { role: 'button' }));
    const untouched = [element('code'), element('span', undefined, id('model-selector-row-label')),
        element('div', undefined, id('user-message-content'))].map(parent =>
        element('button', undefined, { 'aria-label': 'Cancel step' }, parent));
    const dispose = installZhCnPreload(win);
    await delay(25);
    check();
    assert.equal(icon.getAttribute('aria-label'), '取消步骤');
    for (const [button, name] of controls) assert.equal(button.getAttribute('aria-label'), name);
    for (const button of untouched) assert.equal(button.getAttribute('aria-label'), 'Cancel step');
    dispose();
}

async function cacheResume() {
    const f = fixture();
    const unit = f.element('span', 'hours');
    const parent = f.element('div');
    const child = f.element('span', 'Open', { title: 'Open' }, parent);
    const elsewhere = f.element('button', 'Close');
    const settings = f.element('div', undefined, { class: 'settings-modal-container' });
    const permission = f.element('span', 'Ask', {}, settings);
    const changing = f.element('span', 'Basic auth');
    const dispose = installZhCnPreload(f.win);
    await delay(15);
    assert.equal(child.textContent, '打开');
    assert.equal(unit.textContent, 'hours');
    let reads = 0;
    const get = elsewhere.getAttribute.bind(elsewhere);
    elsewhere.getAttribute = key => { reads++; return get(key); };
    assert.equal(permission.textContent, '提问');
    permission.setAttribute('data-slot', 'toggle-group');
    changing.setAttribute('class', 'rounded bg-muted uppercase tracking-wide');
    unit.setAttribute('data-testid', 'schedule-custom-unit');
    parent.setAttribute('data-testid', 'csv-scroll-viewport');
    await delay(10);
    assert.equal(unit.textContent, '小时');
    assert.equal(permission.textContent, '每次询问');
    assert.equal(changing.textContent, '基本认证');
    assert.equal(child.textContent, 'Open');
    assert.equal(child.getAttribute('title'), 'Open');
    assert.equal(reads, 0);
    parent.setAttribute('data-testid', 'actions');
    await delay(5);
    assert.equal(child.textContent, '打开');
    assert.equal(child.getAttribute('title'), '打开');
    const cached = type => f.win.dispatchEvent(Object.assign(new Event(type), { persisted: true }));
    for (let i = 0; i < 2; i++) {
        cached('pagehide');
        assert.equal(f.observers.size, 0);
        const hidden = f.element('button', 'Open');
        f.win.dispatchEvent(new Event('pageshow'));
        assert.equal(f.observers.size, 0);
        cached('pageshow');
        cached('pageshow');
        assert.equal(f.observers.size, 1);
        const added = f.element('span', 'Close');
        await delay(20);
        assert.equal(hidden.textContent, '打开');
        assert.equal(added.textContent, '关闭');
    }
    dispose();
    cached('pageshow');
    assert.equal(f.observers.size, 0);
}
