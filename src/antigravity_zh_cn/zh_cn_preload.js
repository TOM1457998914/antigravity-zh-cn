'use strict';

// Replaced at build time. The source module can also be used with a test dictionary.
const bundled = /* HUB_DICTIONARY */ { exact: {}, templates: [] };
const active = new WeakSet();
const attributes = ['placeholder', 'title', 'data-tooltip', 'aria-label', 'alt'];
const breadcrumbLabels = new Set(['File path breadcrumbs', '文件路径面包屑', '文件路径导航', '文件路径面包屑导航']);
const fixedAuditAttributes = new Map();
const dynamicAuditAttributes = [];
const auditScopeClasses = new Set();
for (const { attr, en, zh, scopes, pattern, format } of bundled.attributes ?? []) {
    for (const { classes, ancestorClass } of scopes) {
        for (const name of classes ?? []) auditScopeClasses.add(name);
        if (ancestorClass) auditScopeClasses.add(ancestorClass);
    }
    if (pattern) {
        dynamicAuditAttributes.push({ match: new RegExp(pattern, 'u'), zh, scopes, format });
    } else {
        const key = attr + '\0' + en;
        const rules = fixedAuditAttributes.get(key) ?? [];
        rules.push({ zh, scopes });
        fixedAuditAttributes.set(key, rules);
    }
}

function matchesAuditScope(element, scope) {
    const testId = element.getAttribute('data-testid') ?? '';
    const classes = element.getAttribute('class')?.split(/\s+/) ?? [];
    return (!scope.tag || element.localName === scope.tag) &&
        (!scope.testId || testId === scope.testId) &&
        (!scope.testIdPrefix || testId.startsWith(scope.testIdPrefix)) &&
        (!scope.idPrefix || element.getAttribute('id')?.startsWith(scope.idPrefix)) &&
        (!scope.role || element.getAttribute('role') === scope.role) &&
        (!scope.viewBox || element.getAttribute('viewBox') === scope.viewBox) &&
        (!scope.dataPage || element.hasAttribute('data-page')) &&
        (!scope.classes || scope.classes.every(name => classes.includes(name))) &&
        (!scope.ancestorTestId || element.parentElement?.closest('[data-testid="' + scope.ancestorTestId + '"]')) &&
        (!scope.ancestorClass || element.parentElement?.closest('.' + scope.ancestorClass)) &&
        (!scope.ancestorTag || element.parentElement?.closest(scope.ancestorTag));
}

// The bridge returns a boolean. The committed value and React component source
// stay in the page, including when the label contains an account or path.
function hasAuditAttributeOwner(attribute, index, anchor) {
    const element = document.querySelectorAll('[' + attribute + ']')[index];
    if (!element) return false;
    const keys = Object.keys(element);
    const props = keys.find(key => key.startsWith('__reactProps$'));
    const host = keys.find(key => key.startsWith('__reactFiber$'));
    if (!host || !props || element[props]?.[attribute] !== element.getAttribute(attribute)) return false;
    for (let fiber = element[host]?.return; fiber; fiber = fiber.return) {
        const type = fiber.type;
        if (typeof type === 'function' && Function.prototype.toString.call(type).includes(anchor)) return true;
    }
    return false;
}

function auditPlanLabel(details, action) {
    const parts = details.split(' · ').filter(Boolean).map(part =>
        part.replace(/^(\d+)\/(\d+) steps$/, '计划共 $2 步，已完成 $1 步')
            .replace(/^(\d+) failed$/, '$1 步失败').replace(/^(\d+) skipped$/, '$1 步已跳过'));
    return parts.length ? parts.join('，') + '。' + action : action;
}
const slotAttributes = ['data-testid', 'data-slot', 'class', 'role', 'id', 'data-model-label', 'data-model-name',
    'data-project-name', 'data-file-path', 'data-uri', 'data-mention-menu', 'data-git-branch', 'data-quotable', 'data-line-number',
    'data-select-popup', 'data-base-ui-portal', 'data-find-ignore', 'contenteditable', 'data-tooltip-id', 'href', 'tabindex',
    'data-tab-id', 'data-value', 'type', 'data-page', 'viewBox', 'data-markdown-root', 'data-markdown-body',
    'data-lexical-editor', 'data-queued-msg-id', 'aria-pressed'];
const selectionAttributes = ['aria-controls', 'aria-expanded'];
// Ignore unrelated animation and layout class changes.
const slotClass = /^(?:agy-|settings-|monaco-editor|cm-editor|xterm|shiki|prism-code|language-|diff-|code-line|markdown-|md-bubble-trim|pdf-toolbar|rounded|bg-muted|uppercase|tracking-wide|text-foreground|text-muted-foreground|truncate|opacity-70|text-ellipsis|font-medium|select-none|font-mono|font-semibold|inline-block|text-left|flex-shrink-0|shrink-0|text-compact|mr-px|mt-px|ml-px|ml-4|opacity-50|!ring-0|!rounded|!placeholder:)/;
function slotClasses(value) {
    return (value ?? '').split(/\s+/).filter(name => slotClass.test(name) || auditScopeClasses.has(name)).join(' ');
}
const isolated = [
    'script', 'style', 'noscript', 'template', 'svg', '.monaco-editor', '.cm-editor',
    'pre', 'code', 'kbd', 'iframe', 'webview', 'object', 'embed',
    '[contenteditable=""]', '[contenteditable="true"]', '[contenteditable="plaintext-only"]',
    '[data-lexical-editor]', '[role="textbox"]', '.xterm', '.shiki', '.prism-code',
    '[class^="language-"]', '[class*=" language-"]', '.diff-line',
    '.diff-code', '.markdown-body', '.markdown-content',
    '.markdown-renderer', '.markdown-frontmatter', '[data-markdown-body]', '[data-markdown-root]',
    '[data-testid="user-message-content"]', '[data-testid="teammate-message-content"]',
    '[data-testid="browser-subagent-thinking"]', '[data-testid="session-live-thinking-body"]', '[data-testid="feed-details-plan-content"]', '[data-testid="automation-instructions-markdown"]',
    '[data-testid="thinking-collapsible-content"]',
    // The bubble also renders backend errors outside the message body.
    '.md-bubble-trim',
    '[data-testid="cloud-trigger-editor-identity"]', '[data-testid="new-sidecar-cloud-identity"]',
    '[data-testid="branch-pill-label"]',
    '[data-testid="branch-repo-label"]',
    '[data-testid="model-selector-effort-group"]', '[data-testid="sidecar-model-option"]',
    // Kie's loading and ready triggers display the same opaque label as the option.
    '[data-testid="schedule-editor-model"]', '[data-testid="new-sidecar-model"]',
    '[data-testid="sidecar-model-select"]', '[data-testid="csv-scroll-viewport"]',
    '[data-testid="coordinator-card-title"]', '[data-testid="conversation-hover-card-machine-name"]',
    // These slots render names from files, automations, and the voice catalog.
    '[data-testid="file-title-name"]', '[data-testid="automation-name"]',
    '[data-testid="sidebar-agent-hover-card-title"]',
    '[data-testid="voice-picker-name"]', '[data-testid="webview-download-filename"]',
    '[data-file-path]', '[data-git-branch]', '[data-model-name]',
].join(',');

// The same title can appear on both the tab button and its inner div. Only
// built-in tab IDs have fixed titles. Review tooltips can contain user input.
const systemTabs = new Map([
    ['overview', 'Overview'], ['fileExplorer', 'Files'], ['review', 'Review'],
    ['terminal', 'Terminal'], ['file__empty', 'Open File'],
]);

function schemaField(element) {
    // TId renders RId/SId inputs and PId selects from the same property schema.
    const classes = (element.getAttribute('class') ?? '').split(/\s+/);
    return element.hasAttribute('id') && classes.includes('!rounded') && classes.includes('!ring-0') &&
        classes.includes('!placeholder:text-placeholder') && !!element.closest('form');
}

function dataPlaceholder(element, value) {
    if (element.localName !== 'input') return false;
    switch (element.getAttribute('data-testid')) {
        case 'mcp-config-variable-input':
            return !(value === 'Enter value' && element.getAttribute('type') === 'password');
        case 'declared-permissions-arg-input': return true;
        default: return schemaField(element);
    }
}

const namedOptions = new Set(['cloud-trigger-editor-identity-option', 'new-sidecar-cloud-identity-option', 'location-machine']);
const namedOptionSelector = [...namedOptions].map(name => `[data-testid="${name}"]`).join(',');

// Match the leaf, never an entire row. Shared by text and title routing so a
// re-render or an independent attribute mutation cannot expose a name.
function dataLabel(element, value, title = false) {
    const tag = element.localName;
    const id = element.getAttribute('data-testid');
    const parent = element.parentElement;
    const parentId = parent?.getAttribute('data-testid');
    const has = selector => element.closest(selector) === element;
    // Identity and machine options render a bare label or a name above a description.
    if (namedOptions.has(id)) return true;
    if (tag === 'span' && (has('.font-mono') || (has('.truncate') && !has('.text-muted-foreground'))) &&
        element.closest(namedOptionSelector)) return true;
    if (tag === 'strong') return !!element.closest('[data-testid="delete-skill-modal"]');
    if (tag === 'button') {
        if (id === 'running-group-title') return value !== 'Other conversation';
        if (title && element.hasAttribute('data-tab-id')) {
            return systemTabs.get(element.getAttribute('data-tab-id')) !== value;
        }
        // The tool toggle is nested in its own tooltip trigger. Enable/Disable,
        // configure and restart buttons alongside it are ordinary UI.
        return parent?.getAttribute('data-tooltip-id')?.startsWith('tool-') &&
            element.hasAttribute('aria-pressed') && !!element.closest('[data-testid="mcp-server-row"]');
    }
    if (tag !== 'span' && tag !== 'div') return false;
    if (!element.getAttribute('class')) return false;
    if (tag === 'div') {
        if (parent?.localName === 'button' && has('.agy-aux-tab-title')) {
            return systemTabs.get(parent.getAttribute('data-tab-id')) !== value;
        }
        if (!has('.truncate')) return false;
        if (element.previousElementSibling?.getAttribute('data-testid') === 'file-tree-node-icon' &&
            element.closest('[role="treeitem"]')) return true;
        return has('.text-foreground') && !!element.closest('[data-testid="composer-connector-row"]');
    }
    if (has('.truncate')) {
        if (parent?.localName === 'button' && parentId?.startsWith('new-tab-result-')) {
            const key = parentId.slice('new-tab-result-'.length);
            return !key.startsWith('action__') && !(key.startsWith('tab__') && systemTabs.get(key.slice(5)) === value);
        }
        if (has('.font-semibold') && element.closest('[data-testid="artifact-editor-header"]')) return true;
        if (has('.font-medium') && element.closest('[data-testid="chat-composer-attachments"],[data-testid="computer-app-policy"]')) return true;
        if (element.closest('[data-testid="new-team-agents-list"]') && !element.closest('button')) return true;
        if (has('.inline-block.text-left') && element.closest('[data-testid^="conversation-row-"]')) {
            return value !== 'Untitled Conversation';
        }
        if (has('.text-foreground') && element.closest('[data-testid="running-row"]')) return value !== 'Terminal';
        if (has('.font-medium') && element.closest('[data-testid="running-group"]') &&
            !element.closest('[data-testid="running-row"]')) return value !== 'No conversation';
        if (!id && has('.select-none') && element.closest('[data-testid="branch-pill-trigger"]')) {
            return value !== 'Repo default' && !/^Detached at [\da-f]{7}$/i.test(value);
        }
        if (element.closest('[data-testid="selected-agent-chip"],[data-testid="project-selector-github-repo-item"]')) return true;
        if (element.hasAttribute('title') && element.closest('[data-testid="ssh-host-project-item"]')) return true;
    }
    if (has('.font-mono')) {
        if (has('.font-medium') && element.closest('[data-testid="lsp-peek-references-panel"]')) return true;
        if (has('.text-compact.mt-px.ml-px') && (has('.mr-px') || has('.truncate.text-muted-foreground')) &&
            element.closest('[data-testid="run-command-step"]')) {
            return value !== 'terminal';
        }
    }
    if (has('.ml-4.opacity-50') && element.closest('[data-testid="title-menu-bar-option"]')) return true;
    if (element.closest('[data-testid="mcp-server-row"]')) {
        if (has('.font-medium.flex-shrink-0') || (has('.font-medium.shrink-0') && element.hasAttribute('title'))) {
            return value !== 'Unnamed MCP Server';
        }
        if (has('.rounded-full') && parent?.closest('.flex.flex-wrap.border-t') === parent) return true;
    }
    return false;
}

const mixedSlots = [
    'permission-trigger-command', 'permission-download-details', 'computer-confirmation-card', 'cloud-trigger-row',
    'menu-option-label', 'menu-option-description', 'menu-option-trailing-label',
].map(id => `[data-testid="${id}"]`).join(',');
const menuLabel = '[data-testid="menu-option-label"]';
const menuDescription = '[data-testid="menu-option-description"]';
const registeredDescriptions = new Map(Object.entries(bundled.menuDescriptions ?? {}));
const downloadLabels = new Map(Object.entries({
    File: '文件', From: '来源', 'Redirected from': '重定向来源', Type: '类型', 'Save to': '保存到',
}));
const confirmationLabels = new Map(Object.entries({
    To: '收件人', Target: '目标', Window: '窗口', Site: '站点', Message: '消息', Text: '文本',
}));

const confirmationCopy = new Set([
    'Confirmation', 'Confirmation required', 'Confirm action', 'Verifying action…', 'Available in a moment',
    'This request is no longer available.', 'Action allowed.', 'Action denied.', 'Action dismissed.',
    'This action can’t be allowed.', "This action can't be allowed.", 'Target preview unavailable. This action can’t be allowed.',
    'Open the desktop app to review and allow this action.', 'Enter credentials directly in the app, then reply in chat.',
    'Take a moment to review, then try again.', 'Click again in the app.', 'Already answered — nothing was performed.',
]);

// In mixed UI/data containers, only a known label may enter translation.
// Attribute updates have no text node and must respect the same boundary.
function mixedSlotValue(element, value, node, dictionary) {
    const root = element.closest(mixedSlots);
    if (!root) return;
    const id = root.getAttribute('data-testid');
    if (id.startsWith('menu-option-')) {
        if (!root.closest('[data-mention-menu]') ||
            root.closest('[data-testid="menu-category-row"],[data-testid="menu-section-header"]')) return;
        // TQb shares these slots with filenames, paths, plugin names and user workflows.
        // TH's search ranges refer to the original text, even for a full-word highlight.
        if (!node || id !== 'menu-option-description' || root.textContent !== value ||
            root.querySelectorAll('[data-testid="fuzzy-match-highlight"]').length) return value;
        const label = root.parentElement.querySelectorAll(menuLabel)[0];
        if (!label || registeredDescriptions.get(label.textContent) !== value) return value;
        return dictionary[value] ?? value;
    }
    if (id === 'cloud-trigger-row') {
        // The compact row uses an unmarked name span. The table uses automation-name.
        if (element === root || element.closest('.text-foreground.truncate')) return value;
        return;
    }
    if (id === 'permission-trigger-command') {
        return element === root && node && node === root.firstChild
            ? value.replace(/^Command:(?=\s|$)/, '命令：') : value;
    }
    const download = id === 'permission-download-details';
    if (element.closest('dd')) return value;
    if (!download) {
        if (element.closest('img,canvas,video,[data-testid="computer-confirmation-crop"]')) return value;
        if (element.closest('button,[role="button"]')) return;
        // The crop's attributes, application names and free-form notes are data.
        if (!node) return value;
        if (element.localName !== 'dt') {
            if (element.closest('[data-testid="computer-confirmation-agent"]')) {
                return value.replace(/^Agent note: /, '智能体备注：');
            }
            if (confirmationCopy.has(value.trim())) return;
            const title = /^(Confirm action|Send|Delete|Purchase|Share|Sign in)(?: (?:in|to) (.+))?$/.exec(value);
            if (title) {
                const labels = { 'Confirm action': '确认操作', Send: '发送', Delete: '删除', Purchase: '购买', Share: '共享', 'Sign in': '登录' };
                if (!title[2]) return labels[title[1]];
                return title[1] === 'Sign in' ? '登录 ' + title[2] : '在 ' + title[2] + ' 中' + labels[title[1]];
            }
            return value.replace(/^Open (.+) to review and allow this action\.$/, '请打开 $1 以查看并允许此操作。')
                .replace(/^Enter credentials directly in (.+), then reply in chat\.$/, '请直接在 $1 中输入凭据，然后在聊天中回复。')
                .replace(/^Click again in (.+)\.$/, '请在 $1 中再次点击。')
                .replace(/^Failed to send interaction: /, '发送交互请求失败：')
                .replace(/^Allow (.+)\?$/, '允许$1吗？');
        }
    }
    if (!node || element.localName !== 'dt') return value;
    const label = value.trim();
    const target = (download ? downloadLabels : confirmationLabels).get(label);
    return target ? value.replace(label, target) : value;
}

const lockedModelRow = '[data-testid="model-selector-plan-locked-item"]';
const modelRowLabel = '[data-testid="model-selector-row-label"]';
const modelMenu = '[data-testid="model-selector-item"],[data-testid="model-selector-effort-group-row"],[data-testid="model-selector-custom-item"],[data-testid="model-selector-orchestrator"]';
const plannerSummary = '[data-testid="model-selector-orchestrator-model"]';
const modelTrigger = '[data-testid="model-selector-trigger"]';
const orchestratorValue = '[id^="orchestrator-picker-value-"],[data-testid^="orchestrator-picker-value-"]';
const branchOption = '[data-testid="branch-option"]';
const gutterControls = '[data-testid^="fold-toggle-"],[data-testid="gutter-comment-button"]';
const sshConfigName = '[data-testid="ssh-config-file-name"]';
const downloadOpen = '[data-testid="webview-download-open"]';
const codeRow = '.code-line,[data-line-number]';
const phase6Boundaries = new Set([
    'branch-option', 'ssh-config-file-name', 'webview-download-open', 'model-selector-row-label',
    'model-selector-item', 'model-selector-effort-group-row', 'model-selector-custom-item', 'model-selector-plan-locked-item',
    'model-selector-orchestrator-model', 'model-selector-orchestrator', 'model-selector-trigger', 'mcp-server-account-select',
    'automation-model-value', 'sidecar-project-link',
]);
function hasPhase6Boundary(element) {
    for (let current = element; current; current = current.parentElement) {
        const id = current.getAttribute('data-testid');
        if (phase6Boundaries.has(id) || id?.startsWith('orchestrator-picker-value-') ||
            current.getAttribute('id')?.startsWith('orchestrator-picker-value-') ||
            current.hasAttribute('data-line-number') || /(?:^|\s)code-line(?:\s|$)/.test(current.getAttribute('class') ?? '')) return true;
    }
    return false;
}
const modelBadgeLabels = new Map(Object.entries({
    New: '新', Experimental: '实验版', Beta: '测试版', Preview: '预览版',
}));
const authMethodLabels = new Map(Object.entries({
    Basic: '基本认证', Cookie: 'Cookie', 'Custom Header': '自定义请求头', Query: '查询参数',
}));
const fixedAttributeLabels = new Map(Object.entries({
    Close: '关闭', 'Edit Model': '编辑模型', 'Fold code block': '折叠代码块',
    'Unfold code block': '展开代码块',
}));

const commentContent = '[data-testid="commentable-content"]';
const voiceSettingsName = '[data-testid="voice-settings-name"]';
const nameInput = '[data-testid="new-sidecar-name"],[data-testid="custom-mcp-server-name"],[data-testid="user-mcp-server-name"]';
const projectName = '[data-project-name]';
const projectSettingsAction = '[data-testid="project-selector-item-settings"]';
const splitRenderSlots = [
    { scope: '[data-testid="settings-nav-item-Import"]', text: 'Import', translation: '导入', messageId: '4728483936045511133' },
    { scope: '.settings-modal-container', labelTag: 'h2', text: 'Import', translation: '导入', messageId: '8454658528981788667' },
    // 2.39.0 fixed labels rendered beside icon/keycap components; exact test IDs
    // keep these one-node translations away from dynamic names and values.
    { scope: '[data-testid="markdown-table-copy-markdown"]', text: 'Copy as Markdown', translation: '复制为 Markdown' },
    { scope: '[data-testid="select-plan-lookup-retry"]', text: 'Try again', translation: '重试' },
    { scope: '[data-testid="select-plan-next"]', text: 'Next', translation: '下一步' },
    { scope: '[data-testid="confirm-delete-all-user-data"]', text: 'Delete All Data', translation: '删除所有数据' },
    { scope: '[data-testid="browser-clear-data-confirm"]', text: 'Clear', translation: '清除' },
    { scope: '[data-testid="add-mcp-button"]', text: 'Add MCP', translation: '添加 MCP' },
    { scope: '[data-testid="confirm-delete-conversation"]', text: 'Delete', translation: '删除' },
    { scope: '[data-testid="proceed-button"]', text: 'Proceed', translation: '继续' },
    { scope: '[data-testid="rename-conversation-submit"]', text: 'Rename', translation: '重命名' },
    { scope: '[data-testid="onboarding-auth-code-submit"]', text: 'Submit code', translation: '提交授权码' },
    {
        scope: '[data-testid="ssh-connect-dialog"]', tag: 'p', middle: null,
        head: ['No hosts in ', '配置文件 '],
        tail: [' yet. Type one above.', ' 中尚无主机。请在上方输入主机名。'],
    },
    {
        scope: '[data-testid="replace-skill-modal"]', tag: 'div', middle: 'strong',
        head: ['A personal skill named ', '已存在名为“'],
        tail: [' already exists. Replace it with the selected folder?', '”的个人技能。要用所选文件夹替换它吗？'],
    },
    { scope: '[data-testid="browser-site-data-chrome-import-selected"]', text: 'Import selected', translation: '导入所选项' },
];

function splitRenderSlot(node) {
    const parent = node.parentElement;
    if (node.nodeType === 3) {
        for (const { scope, labelTag, text, translation } of splitRenderSlots) {
            if (text && node.data === text && (!labelTag || labelTag === parent.localName) && parent?.closest(scope)) return translation;
        }
    }
    for (const { scope, tag, middle, head, tail } of splitRenderSlots) {
        if (parent.localName !== tag && parent.localName !== middle) continue;
        const container = parent.localName === middle ? parent.parentElement : parent;
        if (container?.localName !== tag) continue;
        const first = container.firstChild;
        const content = first?.nextSibling;
        const last = content?.nextSibling;
        if (first?.nodeType !== 3 || last?.nodeType !== 3 || last.nextSibling ||
            (middle === null ? content.nodeType !== 3 : content.localName !== middle) ||
            !head.includes(first.data) || !tail.includes(last.data) || !container.closest(scope)) continue;
        // Translate only the static edges. The interpolated path or skill ID stays intact.
        return node === first ? head[1] : node === last ? tail[1] : node.data;
    }
}

const auditCount = /^[\d][\d,.\u00a0\u202f]*$/u;
const auditCompactCount = /^[\d][\d,.\u00a0\u202f]*[KMB]?$/iu;
const auditPercentage = /^\d+(?:[.,]\d+)?$/u;
const auditIcon = node => node.nodeType === 1 && ['span', 'svg'].includes(node.localName);
const auditLines = ['line', '', 'lines', ''];
const auditGap = [' ', ' '];
const auditMoreLines = {
    tag: 'button', classes: 'group relative border bg-muted overflow-hidden', // ATT-0046, ATT-0047
    slots: [['+', '再显示 '], auditCount, [' more', ''], [' ', ' '], ['line', '行', 'lines', '行']],
};
const auditImageCount = {
    tag: 'span', parentClasses: 'flex items-center gap-2',
    slots: [auditCount, auditGap, ['image', '张图片', 'images', '张图片']],
};
const auditSplitRules = [
    auditImageCount, // ATT-0043, ATT-0044 share the same markup.
    auditMoreLines,
    { tag: 'span', classes: 'min-w-0', slots: [ // ATT-0075
        ['Your sign-in needs an update. ', '登录状态需要更新。请'],
        node => node.localName === 'button' && node.getAttribute('data-testid') === 'voice-open-settings',
        [' to use Voice.', '以使用语音功能。'],
    ] },
    { tag: 'div', testId: 'mention-menu-footer', slots: [ // ATT-0115
        node => node.localName === 'kbd' && /^esc$/i.test(node.textContent),
        { tag: 'span', text: ['to exit', ' 退出'] },
    ] },
    { tag: 'span', classes: 'tabular-nums text-muted-foreground', ancestor: 'sidebar-agent-hover-card-status',
        slots: [auditCount, [' waiting', ' 项等待中']] }, // ATT-0165
    { tag: 'span', testId: 'card-deck-counter', slots: [ // ATT-0166
        { tag: 'span', text: ['Card ', '卡片 '] }, auditCount, [' of ', ' / '], auditCount,
    ] },
    { tag: 'div', classes: 'font-mono text-muted-foreground', log: 'relative max-h-[200px] break-all',
        slots: [auditCount, auditGap, auditLines, [' above hidden', '行在上方已隐藏']] }, // ATT-0232
    { tag: 'span', classes: 'text-sm font-normal text-muted-foreground', parentTag: 'h2',
        slots: [['(', '（'], auditCount, [' tokens)', ' 个令牌）']] }, // ATT-0233
    { tag: 'span', classes: 'tabular-nums text-sm text-muted-foreground', ancestor: 'composer-connectors-submenu',
        slots: [auditCount, [' on', ' 个已开启']] }, // ATT-0234
    { tag: 'div', classes: 'text-sm text-muted-foreground', parentClasses: 'items-baseline justify-between px-2 pt-1 pb-2',
        slots: [auditCount, [' on for this conversation', ' 个已为本次对话开启']] }, // ATT-0235
    { tag: 'span', classes: 'text-foreground', ancestor: 'running-selection-bar',
        slots: [auditCount, [' selected', ' 项已选中']] }, // ATT-0275
    { tag: 'span', classes: 'tabular-nums text-muted-foreground',
        slots: [['(', '（'], auditCount, [' tokens)', ' 个令牌）']], optional: /^ \d+(?:\.\d+)?%$/ }, // ATT-0276
    { tag: 'span', classes: 'tabular-nums text-muted-foreground', slots: [ // ATT-0277
        auditCount, [' / ', ' / '], auditCount, [' tokens (', ' 个令牌（'], auditPercentage, ['%)', '%）'],
    ] },
    { tag: 'span', classes: 'text-muted-foreground', ancestor: 'context-usage-panel', slots: [ // ATT-0289
        auditCompactCount, [' of', ' /'], auditGap, auditCompactCount, [' tokens', ' 个令牌'],
    ] },
    { tag: 'span', classes: 'ml-1 flex items-center text-sm text-gray-500',
        slots: [auditIcon, auditCount, [' tokens', ' 个令牌']] }, // ATT-0309
    { tag: 'span', classes: 'shrink-0 rounded-full bg-muted px-1.5 py-0.5 leading-none',
        slots: [auditCount, auditGap, ['result', '条结果', 'results', '条结果']] }, // ATT-0310
    { tag: 'div', classes: 'text-muted-foreground', log: 'max-h-[300px] break-words text-sm', slots: [ // ATT-0311
        ['… (', '…（'], auditCount, auditGap, auditLines, [' above hidden)', '行在上方已隐藏）'],
    ] },
    { tag: 'div', parentClasses: 'ml-auto shrink-0', slots: [auditCount, [' result', ' 条结果']], plural: true }, // ATT-0312
    { tag: 'span', parentClasses: 'ml-auto shrink-0', slots: [auditCount, [' result', ' 条结果']], plural: true, trailing: true }, // ATT-0313
    { tag: 'span', parentClasses: 'flex items-center border-b border-border py-1.5',
        slots: [auditCount, [' question', ' 个问题']], plural: true }, // ATT-0314
];

function hasClasses(element, classes) {
    if (!element) return false;
    const names = (element.getAttribute('class') ?? '').split(/\s+/);
    return classes.split(' ').every(name => names.includes(name));
}

// Match complete i18n messages. Each part is a direct text node or the text
// of one inline element. A null slot keeps the original value and its control.
const richMessages = [
    ['Enable |"Allow remote debugging for this browser instance"|.', '启用|“允许对此浏览器实例进行远程调试”|。'],
    ['To switch accounts, sign out in the |Accounts tab| and sign in again.', '如需切换账号，请在|“账号”标签页|退出登录后重新登录。'],
    ['Also includes |Global Permissions| when working in this project.', '在此项目中工作时，还会应用|全局权限|。'],
    ['Also includes |Global Permissions| when working in these conversations.', '在这些对话中工作时，还会应用|全局权限|。'],
    ['Privacy Notice |(excluding product analytics data)', '隐私声明|（不包括产品分析数据）'],
    ['Learn more|.', '了解详情|。'],
    ['By using this app, you agree to its |Terms of Service', '使用此应用即表示你同意其|服务条款'],
    ['AI Credits are used when you\'ve exceeded your model quota. Keep track of your current AI Credits in the |Models Tab|.', '超出模型配额后将使用 AI 点数。您可以在|“模型”标签页|查看当前的 AI 点数。'],
    ['For Antigravity Business consumption options, see |documentation|.', '有关 Antigravity Business 的用量选项，请参阅|文档|。'],
    ['Learn more by visiting our |FAQ|.', '如需了解详情，请查阅|常见问题|。'],
    ['Messages now send immediately. Configure in |settings|.', '消息现在会立即发送。可在|设置|中更改。'],
    ['Please verify your account, then sign in again to continue. Learn more by visiting our |FAQ|.', '请验证账号，然后重新登录以继续。详情请查阅|常见问题|。'],
    ['Powered by Gemini Live · You can change this in |Settings| later.', '由 Gemini Live 提供支持 · 稍后可在|设置|中更改。'],
    ["Remote Control isn't active on this instance. Enable it in |Settings|, then reopen this dialog.", '此实例未启用远程控制。请在|设置|中启用，然后重新打开此对话框。'],
    ['Scan the code to open this device in Remote Control, or |copy link|.', '扫码在远程控制中打开此设备，或|复制链接|。'],
    ['See our |troubleshooting guide| for more help.', '请参阅|故障排查指南|以获取更多帮助。'],
    ['Visit |Legal Help| to ask for content changes for legal reasons.', '请访问|法律帮助|，了解如何出于法律原因请求更改内容。'],
    ['Attackers might be trying to steal your information from |this site| (for example, passwords, messages, or credit cards).', '攻击者可能正试图从|此网站|窃取您的信息（例如密码、消息或信用卡信息）。'],
    ['Open |Google Chrome', '打开 |Google Chrome'],
    ['Add |your Google AI Studio key| to use Gemini models at API pricing for chats on this computer.', '添加|您的 Google AI Studio 密钥|，即可在此电脑的对话中按 API 价格使用 Gemini 模型。'],
    ['Forked from|Deleted conversation', '分支来源：|已删除的对话'],
    ['Forked from|{}', '分支来源：|{}'],
    ['Run|{}|in a terminal', '在终端中运行 |{}|。'],
    ['Tip:| Press |{}| to switch to the Gemini app. Your agents keep working in the background.', '提示：|按 |{}| 切换到 Gemini 应用。智能体会继续在后台工作。'],
    ['Signed in as |{}|. To use another account, add it in the |Accounts tab| and make it the default.', '已登录账号 |{}|。如需使用其他账号，请在|“账号”标签页|添加该账号并设为默认。'],
    ['Signed in as |{}|. To add another account, go to the |Accounts tab|.', '已登录账号 |{}|。如需添加其他账号，请前往|“账号”标签页|。'],
    ['Runs |{}| in |{}| with |{}| on this computer, |in the same conversation|.', '在此电脑上按以下计划运行：|{}|，项目为 |{}|，模型为 |{}|，|沿用同一对话|。'],
    ['Runs |{}| with |{}| on this computer, |in the same conversation|.', '在此电脑上按以下计划运行：|{}|，模型为 |{}|，|沿用同一对话|。'],
    ['Runs |{}| in |{}| with |{}| on this computer.', '在此电脑上按以下计划运行：|{}|，项目为 |{}|，模型为 |{}|。'],
    ['Runs |{}| in |{}| on this computer.', '在此电脑上按以下计划运行：|{}|，项目为 |{}|。'],
    ['Runs |{}| with |{}| on this computer.', '在此电脑上按以下计划运行：|{}|，模型为 |{}|。'],
    ['Runs |{}| on this computer.', '在此电脑上按以下计划运行：|{}|。'],
    ['Runs a command in |{}|, always on.', '在 |{}| 中持续运行命令。'],
    ['{}| in |{}|, always on.', '{}|，在 |{}| 中持续运行。'],
    ['Agent can |{}| for |{}', '智能体可执行|{}|，适用范围为|{}'],
    ['Agent can run |{}| at ref |{}', '智能体可以运行|{}|，使用引用|{}'],
    ['This will permanently delete |{}| within it.', '这将永久删除其中的 |count|。'],
    ['A personal skill named |{}| already exists. Replace it with the selected folder?', '已存在名为“|{}|”的个人技能。要用所选文件夹替换它吗？'],
    ['Weekly| on |{}| around |{}', '每周||day|大约 |time'],
    ['Daily| around |{}', '每天|大约 |time'],
    ['Allow, ask, or block websites the agent can visit in the browser or read directly (same list as Permissions). Browser subagent requires |Google Chrome|.', '对于智能体能在浏览器中访问或直接读取的网站，可选择允许、询问或阻止（与“权限”共用同一列表）。浏览器子智能体需要 |Google Chrome|。'],
    ['Weekdays| around |{}', '工作日|大约 |time'],
    ['Card |{}| of |{}', '卡片 |{}|，共 |{}'],
    ['Terms and Privacy: |Google Antigravity Terms of Service| and |Google Privacy Policy|.', '条款和隐私：|Google Antigravity 服务条款|和|Google 隐私政策|。'],
    ['Allow Google to collect and use your Interactions data, subject to the |Google Antigravity Terms of Service| and |Google Privacy Policy|. You can control this from your settings at any point.', '允许 Google 根据|Google Antigravity 服务条款|和|Google 隐私政策|收集和使用您的互动数据。您可以随时在设置中更改此选项。'],
    ["Avoid uploading highly sensitive data and verify actions taken by your agent. Make sure you have the |necessary rights| to any content or files that you upload, including content of minors. Don't generate content that infringes on others' rights, including content that deceives, harasses, or harms. When using Antigravity, you must comply with Google's |Prohibited Use Policy|. Your use is subject to the |Google Antigravity Terms of Service| and |Google Privacy Policy|.", '请避免上传高度敏感的数据，并核实智能体执行的操作。请确保您拥有上传任何内容或文件（包括涉及未成年人的内容）所需的|必要权利|。请勿生成侵犯他人权利的内容，包括欺骗、骚扰或伤害他人的内容。使用 Antigravity 时，您必须遵守 Google 的|禁止使用政策|。您使用本产品需遵守|Google Antigravity 服务条款|和|Google 隐私政策|。'],
].map(([en, zh]) => [en.split('|').map(s => s.trim()), zh.split('|')]);

function richTranslation(parts, translate) {
    const words = parts.map(s => s.trim());
    const [first, second, third] = words;
    if (words.length === 2) {
        if (/^\d+$/.test(first) && /^(Attached|Comments?)$/.test(second)) {
            return [first, second === 'Attached' ? ' 个附件' : ' 条评论'];
        }
        if (first === 'Modified in' && /^\d+ projects?$/.test(second)) return ['修改涉及 ', parseInt(second, 10) + ' 个项目'];
        if (first === 'Weekly') {
            const schedule = /^on (\w+) around (.+)$/.exec(second);
            const day = schedule && cronDate(schedule[1]);
            if (day) return ['每周', day.replace(/^周/, '') + '大约 ' + cronTime(schedule[2])];
        }
        if (/^(Daily|Weekdays)$/.test(first) && second.startsWith('around ')) {
            return [first === 'Daily' ? '每天' : '工作日', '大约 ' + cronTime(second.slice(7))];
        }
    }
    if (words.length === 7 && first === 'This will restore your' &&
        /^back to 100% using your (soonest-expiring )?banked reset \($/.test(third) &&
        words[6] === 'remaining afterwards.' && /^(no|\d+) banked resets?$/.test(words[5])) {
        const tail = /^(?:, expires (.{1,80}))?\)\. You will have$/.exec(words[4]);
        if (tail) return ['这将把', translate(second), '恢复至 100%，使用' + (third.includes('soonest') ? '最早到期的' : '') + '累计重置（',
            parts[3], (tail[1] ? '，到期日为 ' + tail[1] : '') + '）。之后还剩 ',
            words[5].startsWith('no') ? '0 次累计重置' : translate(words[5]), '。'];
    }
    if (words.length === 3 && third === 'remaining afterwards.' && /^(no|\d+) banked resets?$/.test(second)) {
        const reset = /^This will restore your (.{1,100}) back to 100% using your (soonest-expiring )?banked reset \((.{1,160}?)\)\. You will have$/.exec(first);
        if (reset) return [`这将使用${reset[2] ? '最早到期的' : ''}累计重置（${reset[3].replace(', expires ', '，到期日为 ')}）将${translate(reset[1])}恢复至 100%。之后还剩 `,
            second.startsWith('no') ? '0 次累计重置' : translate(second), '。'];
    }
    for (const [source, target] of richMessages) {
        if (source.length !== words.length || !source.every((s, i) => s === '{}' || s === words[i])) continue;
        return target.map((s, i) => {
            if (s === '{}') return parts[i];
            if (s === 'day') return (cronDate(words[i]) ?? words[i]).replace(/^周/, '');
            if (s === 'time') return cronTime(words[i]);
            if (s === 'count') return translate(words[i]);
            return s;
        });
    }
}

function richEdits(element, read, translate) {
    const nodes = [];
    let inline = false;
    for (let child = element.firstChild; child; child = child.nextSibling) {
        if (nodes.length >= 12) return;
        if (child.nodeType === 3) nodes.push(child);
        else {
            if (!['a', 'button', 'strong', 'b', 'span', 'em', 'kbd', 'code', 'input', 'select'].includes(child.localName)) return;
            inline = true;
            // Complex controls are opaque. Never replace their children.
            nodes.push(child.firstChild === child.lastChild && child.firstChild?.nodeType === 3 ? child.firstChild : null);
        }
    }
    if (!inline) return;
    const result = richTranslation(nodes.map(node => node ? read(node) : ''), translate);
    if (!result || result.some((value, i) => value && !nodes[i])) return;
    const edits = new Map();
    nodes.forEach((node, i) => { if (node) edits.set(node, result[i]); });
    return edits;
}


function auditSplitEdits(element, read, inLog) {
    for (const rule of auditSplitRules) {
        if (Boolean(rule.log) !== inLog || element.localName !== rule.tag ||
            rule.testId && element.getAttribute('data-testid') !== rule.testId ||
            rule.ancestor && !element.closest('[data-testid="' + rule.ancestor + '"]') ||
            rule.classes && !hasClasses(element, rule.classes) ||
            rule.parentClasses && !hasClasses(element.parentElement, rule.parentClasses) ||
            rule.parentTag && element.parentElement?.localName !== rule.parentTag) continue;
        if (rule.log) {
            const pre = element.parentElement?.parentElement;
            if (pre?.localName !== 'pre' || !hasClasses(pre, rule.log) || pre.firstChild !== element.parentElement ||
                element.parentElement.firstChild !== element) continue;
        }
        const edits = new Map();
        let node = element.firstChild;
        let matched = true;
        for (const slot of rule.slots) {
            if (!node) { matched = false; break; }
            if (slot instanceof RegExp) {
                if (node.nodeType !== 3 || !slot.test(read(node))) { matched = false; break; }
            } else if (typeof slot === 'function') {
                if (!slot(node)) { matched = false; break; }
                // Keep the keycap, control and any of their event handlers.
            } else {
                const text = Array.isArray(slot) ? node : node.firstChild;
                const labels = Array.isArray(slot) ? slot : slot.text;
                const index = labels.indexOf(read(text));
                if (index < 0 || index % 2 || text?.nodeType !== 3 ||
                    (!Array.isArray(slot) && (node.localName !== slot.tag || text !== node.lastChild))) {
                    matched = false;
                    break;
                }
                edits.set(text, labels[index + 1]);
            }
            node = node.nextSibling;
        }
        if (!matched) continue;
        if (rule.plural && node?.nodeType === 3 && ['', 's'].includes(read(node))) {
            edits.set(node, '');
            node = node.nextSibling;
        }
        if (rule.trailing) {
            if (node?.nodeType !== 3 || read(node) !== ' ') continue;
            node = node.nextSibling;
        }
        if (rule.optional && node?.nodeType === 3 && (read(node) === '' || rule.optional.test(read(node)))) node = node.nextSibling;
        if (!node) return edits;
    }
}

// React leaves interpolation values and controls as separate siblings. Match
// the entire sequence before changing any of its fixed text nodes.
const splitSpace = [' ', ''];
const splitDot = ['.', '。'];
const splitTextValue = node => node.nodeType === 3;
const splitControl = id => node => node.nodeType === 1 && node.getAttribute('data-testid') === id;
const splitStrong = node => node.localName === 'strong';
const splitLink = (...urls) => node => node.localName === 'a' && urls.includes(node.getAttribute('href'));
const deleteSection = '[data-testid="confirm-delete-all-user-data"]';
const notFoundState = '.text-muted-foreground.py-12.text-center';
const notFoundId = node => node.localName === 'span' && node.closest('.font-mono') === node;
const notFoundHeads = Object.entries({
    app: '应用', plugin: '插件', bundle: '合集', results: '结果', matches: '匹配项',
    automations: '自动化任务', plugins: '插件', projects: '项目', conversations: '对话',
}).flatMap(([noun, name]) => {
    const head = `No ${noun} found for`;
    const translated = `未找到相关${name}：`;
    return [head, translated, `${head} `, translated];
});
const interactionsTermsUrl = 'https://antigravity.google/terms';
const interactionsPrivacyUrl = 'https://policies.google.com/privacy';
const permissionTarget = node => node.localName === 'strong';
const phase6Sequences = [
    { tag: 'button', slots: [['Show all (', '显示全部（已隐藏 '], node => /^\d+$/.test(node.data), [' hidden)', ' 项）']] },
    { tag: 'button', slots: [['Show all (', '显示全部（'], node => /^\d+$/.test(node.data), [')', '）']] },
    { tag: 'span', slots: [['Comments (', '评论（'], node => /^\d+$/.test(node.data), [')', '）']] },
    { tag: 'button', slots: [['Reset (', '重置（已清除 '], node => /^\d+$/.test(node.data), [' cleared)', ' 项）']] },
    { slots: [['Yes, allow downloads from ', '是，本次运行允许从 '], permissionTarget, [' for this run', ' 下载']] },
    { slots: [['Yes, allow downloads from ', '是，在此对话中允许从 '], permissionTarget, [' in this conversation', ' 下载']] },
    { slots: [['Yes, always allow downloads from ', '是，始终允许下载，来源为 '], permissionTarget] },
    { slots: [['Yes, allow ', '是，在此对话中允许 '], permissionTarget, [' in this conversation', '']] },
    { slots: [['Yes, always allow ', '是，始终允许 '], permissionTarget] },
    { slots: [["Yes, save rule for '", '是，在此对话中为“'], permissionTarget, ["' in this conversation", '”保存规则']] },
    { slots: [["Yes, save rule for '", '是，在全局为“'], permissionTarget, ["' globally", '”保存规则']] },
    { slots: [["Yes, and always allow '", '是，在此对话中始终允许“'], permissionTarget, ["' in this conversation", '”']] },
    { slots: [["Yes, and always allow '", '是，始终允许“'], permissionTarget, ["'", '”']] },
    { tag: 'span', titled: true, slots: [
        ['Allow Google to collect and use your Interactions data, subject to the', '根据'], splitSpace,
        splitLink(interactionsTermsUrl), splitSpace, ['and', '和'], splitSpace, splitLink(interactionsPrivacyUrl),
        ['. You can control this from your settings at any point.',
            '，允许 Google 收集和使用您的 Interactions 数据。您可随时在设置中更改此选项。'],
    ] },
    { tag: 'div', accept: container => container.closest('[role="option"],[role="gridcell"]') === container &&
        container.closest('.cursor-pointer.rounded') === container,
        slots: [['Show ', '再显示 '], node => node.nodeType === 3 && /^\d+$/.test(node.data), [' more...', ' 项…']] },
    { tag: 'span', accept: container => container.closest('.truncate.text-sm.text-muted-foreground') === container,
        slots: [['Invited by @', '邀请人：@'], splitTextValue] },
    ...[[splitSpace], []].map(space => ({
        tag: 'div', accept: container => container.closest(notFoundState) === container,
        slots: [notFoundHeads, ...space, notFoundId, splitDot],
    })),
    { tag: 'div', slots: [['By using this app, you agree to its', '使用此应用即表示您同意其'], splitSpace,
        splitLink('https://cloud.google.com/terms', 'https://antigravity.google/terms')] },
    { tag: 'div', slots: [['For Antigravity Business consumption options, see', '有关 Antigravity Business 的用量选项，请参阅'],
        splitSpace, splitLink('https://antigravity.google/docs/enterprise'), splitDot] },
    { tag: 'p', slots: [['Please verify your account, then sign in again to continue. Learn more by visiting our',
        '请验证账号，然后重新登录以继续。详情请参阅'], splitSpace,
        splitLink('https://antigravity.google/docs/faq'), splitDot] },
    { tag: 'p', accept: container => !!container.parentElement?.querySelectorAll(deleteSection).length,
        slots: [['This permanently deletes all of your ', '此操作将永久删除您的 '], splitTextValue,
            [' conversations, projects, scheduled tasks, connected plugins and settings, and stops any running ',
                ' 对话、项目、定时任务、已连接的插件和设置，并停止正在运行的 '], splitTextValue,
            [". It can't be undone. Data in the desktop app and your Google account are not affected, and you can keep using ",
                '。此操作无法撤销。桌面应用和 Google 账号中的数据不受影响，您仍可继续使用 '],
            splitTextValue, [' afterwards.', '。']] },
    { tag: 'span', accept: container => !!container.parentElement?.parentElement?.parentElement?.querySelectorAll(deleteProjectButton).length,
        slots: [['This ', '此'], ['project', '项目', 'workspace', '工作区'], [' is managed by the', '由自动化任务“'], splitSpace,
            node => node.localName === 'strong',
            [' automation and can only be deleted by deleting that automation.', '”管理。要删除此资源，必须先删除该自动化任务。']] },
    { slots: [['Signed in as ', '当前登录账号：'], splitTextValue,
        ['. To use another account, add it in the', '。如需使用其他账号，请前往'], splitSpace,
        node => node.localName === 'button', [' and make it the default.', '添加账号，并将其设为默认账号。']] },
    { slots: [['Signed in as', '当前登录账号：'], splitSpace, splitControl('mcp-server-account-select'),
        ['. To add another account, go to the ', '。如需添加其他账号，请前往'], node => node.localName === 'button', splitDot] },
    { tag: 'span', slots: [['An ', 'ID 为“'], ['automation', ''], [' with the ID “', ''], splitTextValue,
        ['” already exists.', '”的自动化任务已存在。']] },
    { tag: 'span', slots: [['A ', '存在具有相同 ID 的'], ['automation', '自动化任务', 'sidecar', ' Sidecar'],
        [' with ID ', '：“'], splitTextValue, [' already exists.', '”。']],
        accept: container => !!container.parentElement?.querySelectorAll('[data-testid="new-sidecar-name"]').length },
    { tag: 'span', slots: [['A ', '同名'], ['project', '项目', 'workspace', '工作区'],
        [' with this name already exists.', '已存在。']] },
    { tag: 'p', slots: [['This will permanently delete ', '此操作将永久删除其中的'],
        splitStrong, splitSpace, ['within it.', '。']] },
    { tag: 'button', slots: [['Open ', '打开 '], node => node.nodeType === 3 && /^(?:Antigravity|Agent|Agents|Jetski)$/.test(node.data), [' panel', ' 面板']] },
];
const phase6SequenceIndex = new Map();
for (const sequence of phase6Sequences) {
    for (const head of new Set(sequence.slots[0])) {
        const candidates = phase6SequenceIndex.get(head) ?? [];
        phase6SequenceIndex.set(head, [...candidates, sequence]);
    }
}

function sequenceText(node, slotNode = node, titledOnly = false) {
    const container = slotNode.parentElement;
    const heading = container.firstChild;
    const afterHeading = heading?.localName === 'span' && heading.nextSibling?.data === ' '
        ? heading.nextSibling.nextSibling : null;
    const start = afterHeading ?? heading;
    for (const { tag, accept, slots, titled = false } of phase6SequenceIndex.get(start?.data) ?? []) {
        if (tag && container.localName !== tag || titled !== Boolean(afterHeading) || titledOnly && !titled ||
            accept && !accept(container)) continue;
        let current = start;
        let result;
        let matched = true;
        for (const slot of slots) {
            if (!current) { matched = false; break; }
            if (typeof slot === 'function') {
                if (!slot(current)) { matched = false; break; }
                if (current === slotNode) result = node.data;
            } else {
                const index = slot.indexOf(current.data);
                if (current.nodeType !== 3 || index < 0) { matched = false; break; }
                if (current === node) result = slot[index | 1];
            }
            current = current.nextSibling;
        }
        if (matched && (!current || !tag)) return result;
    }
}

function phase6SplitText(node) {
    const parent = node.parentElement;
    const value = node.data;
    if (parent.localName === 'strong' && parent.parentElement?.localName === 'span' &&
        ['This ', '此'].includes(parent.parentElement.firstChild?.data) &&
        / automation and can only be deleted by deleting that automation\.|管理。要删除此资源/.test(parent.nextSibling?.data ?? '')) return value;
    if (value === '), use an external SSH session' && parent.querySelectorAll('code').length) return '），请使用外部 SSH 会话';
    if (value === 'to upload' || value === ' to upload' || value === ' to add to Agent') {
        if (parent.firstChild?.data === 'Hold ' || parent.firstChild?.data === '按住 ') {
            return value.trim() === 'to upload' ? ' 以上传' : ' 以添加到智能体';
        }
    }
    if (value === 'Hold ' && [' to upload', ' to add to Agent'].includes(parent.lastChild?.data)) return '按住 ';
    if (parent.localName === 'span' && /^(?: around| on)$/.test(value) &&
        ['Daily', 'Weekdays', 'Weekly', '每天', '工作日', '每周'].includes(parent.firstChild?.textContent) &&
        parent.lastChild?.localName === 'span' && /\d/.test(parent.lastChild.textContent)) return value === ' around' ? '约 ' : ' ';
    if (parent.localName === 'a' && parent.getAttribute('href') === interactionsTermsUrl &&
        sequenceText(node, parent, true) !== undefined) {
        // Keep the product name text node and link intact.
        if (node === parent.lastChild && value === ' Terms of Service') return ' 服务条款';
        return value;
    }
    const sequence = sequenceText(node);
    if (sequence !== undefined) return sequence;
    if (parent.localName === 'p' && ['This will restore your', '以下限额将恢复到 100%：'].includes(parent.firstChild?.data) &&
        Array.from(parent.querySelectorAll('.font-medium')).filter(el => el.localName === 'span' && el.parentElement === parent).length === 3) {
        const labels = new Map([
            ['This will restore your', '以下限额将恢复到 100%：'], ['back to 100% using your', '。本次将使用'],
            ['soonest-expiring banked reset', '最早到期的一次累计重置'], ['banked reset', '一次累计重置'],
            [' ', ''],
            ['(', '（'], ['). You will have', '）。重置后还剩 '], ['remaining afterwards.', '。'],
        ]);
        return labels.get(value) ?? value.replace(/^, expires (.+)$/, '，到期时间：$1');
    }
    if (parent.localName === 'p' && /^(?:Runs|in|with|on this computer|[ ,.])$/.test(value) && parent.querySelectorAll('[data-testid="automation-schedule-value"]').length) {
        return new Map([
            ['Runs', '运行计划：'], ['in', '，项目：'], ['with', '，模型：'], ['on this computer', '，在此计算机上运行'], [' ', ''],
            [',', '，'], ['.', '。'],
        ]).get(value);
    }
    if (parent.localName === 'span' && /^(?:Repeat every|on the|on|at)$/.test(value) &&
        parent.closest('[data-testid="automation-schedule-editor"]')) {
        return { 'Repeat every': '重复间隔', 'on the': '日期', on: '星期', at: '时间' }[value];
    }
    if (parent.localName === 'div' && /^\d+$/.test(parent.firstChild?.data) &&
        /^(?: \([+-]\)|（[+-]）)$/.test(parent.lastChild?.data)) {
        if ([' insertion', ' deletion'].includes(value)) return value === ' insertion' ? ' 行新增' : ' 行删除';
        if (value === 's') return '';
        if (/^ \([+-]\)$/.test(value)) return `（${value[2]}）`;
        return value;
    }
}

const mediaLabels = new Map([
    ['Annotate', '标注'], ['Pan', '平移'], ['Grid', '网格'], ['Fit', '适应窗口'],
]);
function shortProductText(element, value) {
    const id = element.getAttribute('data-testid') ?? '';
    if (value === 'Repo default' && element.closest('[data-testid="branch-pill-trigger"]')) return '仓库默认分支';
    if (mediaLabels.has(value) && element.localName === 'button' &&
        element.closest('[data-testid="media-viewport-toolbar"]')) return mediaLabels.get(value);
    // 2.42 nests the label and help icon beside a controlled input.
    if (value === 'Name' && element.localName === 'label' && element.getAttribute('for') &&
        Array.from(element.parentElement?.parentElement?.querySelectorAll('[data-testid="custom-mcp-server-name"]') ?? [])
            .some(input => input.localName === 'input' && input.getAttribute('id') === element.getAttribute('for'))) return '名称';
    if (value === 'Name' && element.localName === 'label' &&
        element.parentElement?.querySelectorAll('[data-testid="coordinator-settings-name"],[data-testid="coordinator-name-input"],[data-testid="user-mcp-server-name"],[data-testid="custom-mcp-server-name"],[data-testid="new-sidecar-name"]').length) return '名称';
    if (value === 'Type' && element.getAttribute('id') === 'cred-kind-label') return '类型';
    if ((value === 'Status' || value === 'Type') && element.localName === 'span' &&
        element.closest('.text-muted-foreground') === element && element.closest('[data-testid="plugin-sidecar-modal"]')) {
        return value === 'Status' ? '状态' : '类型';
    }
    if (value === 'builtin' && element.closest('.rounded.font-medium.select-none') === element &&
        element.closest('[data-testid="sidecar-row"]')) return '内置';
    if (value === 'Error' && element.closest('.font-bold.uppercase.tracking-wider') === element &&
        element.closest('[data-testid="sidecar-detail"]')) return '错误';
    if (value === 'Default' && element.closest('[data-testid="permissions-selector-trigger"],[data-testid="permissions-preset-option-default"]')) return '默认';
    if (value === 'Default' && (id === 'link-context-menu-default-hint' ||
        element.closest('.uppercase.tracking-wide.rounded.bg-muted') === element ||
        (element.closest('.inline-flex.rounded-full') === element &&
            element.parentElement?.closest('.flex.items-center.gap-2') === element.parentElement &&
            element.parentElement?.parentElement?.closest('.min-w-0.justify-between') === element.parentElement?.parentElement))) return '默认';
    if (value === 'Basic auth' && element.localName === 'span' &&
        element.closest('.uppercase.tracking-wide.rounded.bg-muted') === element) return '基本认证';
    if (value === 'Mon 9:00 AM' &&
        element.closest('[data-testid^="conversation-snooze-preset"],[data-testid^="conversation-snooze-menu-"]')) return '周一上午 9:00';
    if (element.closest(settingsRoot)) {
        if (value === 'Name' || value === 'Type' || value === 'Status' || value === 'Value' || value === 'Error') {
            if (['th', 'label', 'dt'].includes(element.localName) || element.closest('[role="alert"]')) {
                return { Name: '名称', Type: '类型', Status: '状态', Value: '值', Error: '错误' }[value];
            }
        }
    }
    if (authMethodLabels.has(value) && element.closest('[data-testid="credential-location-select"],[data-testid^="credential-location-option-"]')) {
        return authMethodLabels.get(value);
    }
    if (/^(?:Connect|Configure) .+/.test(value) && /^h[1-6]$/.test(element.localName)) {
        const dialog = element.closest('[role="dialog"],[role="alertdialog"]');
        if (dialog?.querySelectorAll('[data-testid="mcp-config-modal"]').length) {
            return value.replace(/^(Connect|Configure) /, verb => verb === 'Connect ' ? '连接 ' : '配置 ');
        }
    }
    if (value === 'Active' && element.closest('[data-testid="api-keys-section"]')) return '已启用';
    if (value === 'Recommended' && (element.closest('[data-testid^="inline-card-option-"]') ||
        element.closest('[data-testid^="model-selector-"]') || element.closest(settingsRoot))) return '推荐';
    if (['Local', 'Remote', 'Worktree'].includes(value) &&
        (element.closest('[data-testid^="worktree-selector"],[data-testid^="conversation-location"],[data-testid^="execution-target"]') ||
            (element.closest('.text-sm.select-none') === element && element.parentElement?.closest('.rounded-md.text-secondary-foreground') === element.parentElement))) {
        return settingsLabels.get(value);
    }
    if (value === 'in the same conversation' && element.closest('[data-testid="automation-conversation-mode-value"]')) return '在同一对话中继续';
    if (['hours', 'week', 'month'].includes(value) && element.closest('[data-testid="schedule-custom-unit"],[data-testid^="schedule-custom-unit-"]')) {
        return { hours: '小时', week: '周', month: '月' }[value];
    }
}

const deleteProjectButton = '[data-testid="delete-project-button"]';

function dangerText(node, translate, translateDanger) {
    const parent = node.parentElement;
    if (parent.getAttribute('data-testid') === 'delete-project-button') {
        const head = parent.firstChild;
        const noun = head?.nextSibling;
        if (head?.nodeType === 3 && ['Delete ', '删除'].includes(head.data) &&
            noun?.nodeType === 3 && !noun.nextSibling && ['Project', 'Workspace', '项目', '工作区'].includes(noun.data)) {
            return node === head ? '删除' : translate(noun.data);
        }
    }
    const span = parent.localName === 'strong' ? parent.parentElement : parent;
    if (span?.localName !== 'span') return;
    // btc's tU description and delete button share a settings row. React
    // normally emits two text nodes before the project name, but may join them.
    const head = span.firstChild;
    if (node === head && !head.nextSibling && node.data.startsWith('Permanently delete ') &&
        span.parentElement?.parentElement?.parentElement?.querySelectorAll(deleteProjectButton).length) {
        return translateDanger(node.data);
    }
    if (head?.nodeType !== 3 || !/^(?:Permanently delete|永久删除) ?$/.test(head.data)) return;
    const separator = head.nextSibling?.nodeType === 3 ? head.nextSibling : null;
    if (separator && separator.data !== ' ') return;
    const name = (separator ?? head).nextSibling;
    const tail = span.lastChild;
    if (name?.localName !== 'strong' || tail?.nodeType !== 3 || !['.', '。'].includes(tail.data)) return;
    const including = name.nextSibling;
    const count = including?.nextSibling;
    if (including !== tail && (including?.nodeType !== 3 ||
        ![' including ', '，同时包含 '].includes(including.data) ||
        count?.localName !== 'strong' || count.nextSibling !== tail)) return;
    if (!span.parentElement?.parentElement?.parentElement?.querySelectorAll(deleteProjectButton).length) return;
    if (node === head) return separator ? '永久删除' : '永久删除 ';
    if (node === including && including !== tail) return '，同时包含 ';
    if (node === tail) return '。';
    if (parent === count) return translate(node.data);
    return node.data;
}

const settingsRoot = '.settings-modal-container'; // Ttc / XI.Popup
const settingsOption = '.agy-select-trigger,[data-slot="toggle-group"]';
const settingsLabels = new Map(Object.entries({
    Ask: '每次询问', Never: '从不',
    Queue: '排队', Default: '默认', Verbose: '详细', Strong: '高对比度',
    Narrow: '窄', Wide: '宽', Fill: '铺满', 'System UI': '系统界面字体', Unknown: '未知',
    Auto: '自动', On: '开启', Off: '关闭', Yes: '是', No: '否', Active: '活跃',
    Local: '本地', Remote: '远程', Worktree: '工作树', Recommended: '推荐',
    'External Browser': '外部浏览器', 'Built-in Browser': '内置浏览器',
}));

function isSettingsOption(element) {
    if (element.closest('[data-testid^="computer-app-policy-"]')) return true;
    const root = element.closest(settingsRoot);
    if (root && element.closest(settingsOption)) return true;
    const popup = element.closest('[data-select-popup]');
    if (!popup || !element.closest('[role="option"]')) return false;
    if (root) return true;
    // DT portals outside XI.Popup. Base UI links the open trigger to its listbox.
    const listbox = element.closest('[role="listbox"]');
    const id = listbox?.getAttribute('id') || popup.getAttribute('id');
    const portal = popup.closest('[data-base-ui-portal]');
    const scope = portal?.querySelectorAll(settingsRoot)[0] ??
        portal?.parentElement?.closest('[data-base-ui-portal]')?.querySelectorAll(settingsRoot)[0];
    return !!(id && scope && Array.from(scope.querySelectorAll('.agy-select-trigger')).some(
        trigger => trigger.getAttribute('aria-controls') === id && trigger.getAttribute('aria-expanded') === 'true',
    ));
}

function settingsNativeOption(element) {
    const select = element.closest('select');
    if (!select?.closest(settingsRoot)) return false;
    // BT's mobile overlay has explicit values. Leave workspace and arbitrary
    // form selects isolated, including their user-defined option labels.
    if (element.localName === 'option' && !element.hasAttribute('value')) return false;
    const classes = select.getAttribute('class') ?? '';
    return classes.includes('absolute inset-0 h-full w-full cursor-pointer opacity-0') ||
        // kqc and lqc's fixed tool-matcher selects, not workspace selects.
        ['p-1 border rounded-md bg-muted text-foreground',
            'p-1.5 border rounded-md text-foreground bg-muted'].includes(classes);
}

// Allow traversal to the two fixed options without opening adjacent workspace
// names or enum values (including a value with the same display label).
function fixedSelectSlot(element) {
    const select = element.closest('select');
    if (!select) return false;
    const workspaces = select.getAttribute('data-testid') === 'project-customizations-workspace-filter';
    if (!workspaces && !schemaField(select)) return false;
    if (element === select) return true;
    if (element.localName !== 'option') return false;
    return workspaces
        ? element.getAttribute('value') === 'all' && element.textContent === 'All Workspaces'
        : element.getAttribute('value') === '' && element.hasAttribute('disabled') && element.textContent === 'Select an option...';
}

function settingsText(element, value) {
    const label = value.trim();
    const suffix = ' (disabled by admin)';
    const disabled = label.endsWith(suffix);
    const base = disabled ? label.slice(0, -suffix.length) : label;
    const target = settingsLabels.get(base) ?? authMethodLabels.get(base);
    if (target && (isSettingsOption(element) || settingsNativeOption(element))) {
        return value.replace(label, target + (disabled ? '（已被管理员禁用）' : ''));
    }
    // Wait for the settings trigger to link a portalled listbox. Translating
    // Ask as a chat action here would settle the text before aria-controls changes.
    if (base === 'Ask' && element.closest('[role="option"]') && element.closest('[data-select-popup]')) return value;
    if (base.startsWith('Read, ') && element.closest('[aria-label="Issue actions"],[aria-label="Pull request actions"]') &&
        /^Read(?:, (?:Update|Merge|Approve))+$/.test(base)) {
        const actions = { Read: '读取', Update: '更新', Merge: '合并', Approve: '批准' };
        return value.replace(base, base.split(', ').map(action => actions[action]).join('、'));
    }
}

const durationUnits = new Map(Object.entries({
    d: '天', day: '天', days: '天', h: '小时', hour: '小时', hours: '小时',
    m: '分钟', minute: '分钟', minutes: '分钟', s: '秒', second: '秒', seconds: '秒',
}));

const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const cronWeekdays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const cronMonths = 'january february march april may june july august september october november december'.split(' ');

function cronDate(value) {
    const text = value.toLowerCase().replace(/^on /, '');
    if (text === 'today') return '今天';
    if (text === 'tomorrow') return '明天';
    if (text === 'weekdays') return '工作日';
    if (text === 'weekends') return '周末';
    const date = /^([a-z]+) (\d+)$/.exec(text);
    if (date) {
        const month = cronMonths.indexOf(date[1]) + 1;
        return month ? `${month} 月 ${date[2]} 日` : undefined;
    }
    const days = text.split(/, and | and |, /).map(day => weekdays[cronWeekdays.indexOf(day.slice(0, 3))]);
    if (days.some(day => day === undefined)) return;
    return days.length > 1 ? days.slice(0, -1).join('、') + '和' + days.at(-1) : days[0];
}

function cronTime(value) {
    return value.split(/, and | and |, /).map(time => {
        const match = /^(\d{1,2})(:[0-5]\d)? (AM|PM)$/i.exec(time);
        if (!match) return time;
        const [, hour, minutes, period] = match;
        const label = period.toUpperCase() === 'AM'
            ? (hour === '12' ? '凌晨' : '上午') : (hour === '12' ? '中午' : '下午');
        return `${label} ${hour === '12' && label === '凌晨' ? '0' : hour}${minutes ?? ' 点'}`;
    }).join('、');
}

function translatedCapture(format, value, subject = false) {
    if (format === 'cron-date') return cronDate(value);
    if (format === 'cron-days') {
        if (!value) return '';
        const days = cronDate(value.replace(/^,? on /, ''));
        return days ? `（${days}）` : undefined;
    }
    if (format === 'cron-time') return cronTime(value);
    if (format === 'cron-suffix') return value.replace(/ · This computer$/, ' · 此计算机');
    if (format === 'model') {
        if (value === 'this model') return '此模型';
        return subject ? value + ' ' : ' ' + value;
    }
    if (format === 'detail') return value ? `：${value.slice(2)}` : '';
    if (format === 'duration') {
        if (value === '<1m') return '不到 1 分钟';
        return Array.from(value.matchAll(/(\d+(?:\.\d+)?) ?([a-z]+)/g),
            ([, count, unit]) => `${count} ${durationUnits.get(unit)}`).join(' ');
    }
    if (format === 'quota-windows') {
        const windows = { daily: '每日', weekly: '每周', monthly: '每月' };
        return value.replace(/daily|weekly|monthly|\d{1,6}(?:-(?:second|minute|hour|day)|[smhd])|, and | and |, /gi, part => {
            if (part === ', ') return '、';
            if (part.includes(' and ')) return '和';
            return windows[part.toLowerCase()] ?? translatedCapture('duration', part.replace('-', ' '));
        });
    }
    if (Object.hasOwn(format, value)) return format[value];
    if (format['*'] !== 'preserve') return;
    // Unknown surface names are proper nouns between Chinese phrases.
    if (format.remote && /^[A-Za-z]/.test(value)) return ' ' + value + ' ';
    return value;
}

function isProjectName(element, value) {
    const name = element.closest(projectName)?.getAttribute('data-project-name');
    if (!name || value === null || element.closest(projectSettingsAction)) return false;
    return value.trim() === name.trim() || value.startsWith(`${name} · `) || value.startsWith(`${name} (`);
}

function inOrchestratorValue(element) {
    return element.closest(orchestratorValue);
}

// Tlc's empty fallback and a model named Default can render the same text.
// Check only committed picker props and return a boolean to the isolated preload.
function hasEmptyOrchestratorPicker(id) {
    const slot = document.getElementById(id);
    if (!slot) return false;
    const key = Object.keys(slot).find(name => name.startsWith('__reactFiber$'));
    const isPicker = props => Array.isArray(props?.candidates) &&
        Object.hasOwn(props, 'defaultModel') && Object.hasOwn(props, 'groupedModels') &&
        Object.hasOwn(props, 'value');
    const empty = props => isPicker(props) && !props.defaultModel &&
        !props.candidates.some(model => model.value === props.value);
    for (let owner = key && slot[key]; owner; owner = owner.return) {
        if (!isPicker(owner.memoizedProps)) continue;
        return empty(owner.memoizedProps) && (!owner.alternate || empty(owner.alternate.memoizedProps));
    }
    return false;
}

const promptRows = '[data-testid="plugin-suggested-prompt-row"],[data-testid^="suggested-action-row-"]';
const marketPrompts = new Map();
const marketEmail = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u;
for (const entry of bundled.marketplace ?? []) {
    const key = entry.marketplace + '/' + entry.plugin;
    if (!marketPrompts.has(key)) marketPrompts.set(key, []);
    marketPrompts.get(key).push(entry);
}

function marketPromptLabel(entries, value) {
    const text = value.trim();
    for (const { en, zh } of entries ?? []) {
        if (en === text) return value.replace(text, () => zh);
        if (!en.includes('<EMAIL>')) continue;
        const [head, tail] = en.split('<EMAIL>');
        if (!text.startsWith(head) || !text.endsWith(tail)) continue;
        const address = text.slice(head.length, text.length - tail.length);
        if (marketEmail.test(address)) return value.replace(text, () => zh.replace('<EMAIL>', () => address));
    }
    return value;
}

// Read only the committed React identity for the known prompt slots. The host
// callbacks close over the original prompt and never read the DOM label.
function marketPromptIdentity(testId, index, text) {
    const rows = document.querySelectorAll(testId === 'plugin-suggested-prompt-row'
        ? '[data-testid="plugin-suggested-prompt-row"]' : '[data-testid^="suggested-action-row-"]');
    const row = rows[index];
    if (!row || row.getAttribute('data-testid') !== testId) return;
    const key = Object.keys(row).find(name => name.startsWith('__reactFiber$'));
    if (!key) return;
    let fiber = row[key];
    if (testId !== 'plugin-suggested-prompt-row') {
        const prefix = testId.slice('suggested-action-row-'.length);
        const dismissKey = fiber.return?.key;
        if (typeof dismissKey !== 'string' || !dismissKey.endsWith(':' + text)) return;
        const group = dismissKey.slice(0, -text.length - 1);
        const parts = group.split('/');
        try {
            if (parts.length === 2 && decodeURIComponent(parts[1]) === prefix) {
                return { marketplace: decodeURIComponent(parts[0]), plugin: prefix };
            }
            if (group.startsWith('catalog:') && decodeURIComponent(group.slice(8)) === prefix) return { plugin: prefix };
        } catch { return; }
        return;
    }
    let promptProps;
    for (; fiber; fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (!promptProps && Array.isArray(props?.prompts) && typeof props.pluginName === 'string' &&
            props.prompts.some(prompt => typeof prompt === 'string' && prompt.trim() === text)) promptProps = props;
        if (promptProps && props && Object.hasOwn(props, 'catalogId') && Object.hasOwn(props, 'installDir')) {
            if (props.catalogId) return { plugin: props.catalogId };
            return { name: promptProps.pluginName, prompts: promptProps.prompts };
        }
    }
}

function marketplaceText(doc, element, value, executeInMainWorld) {
    const row = element.closest(promptRows);
    if (!row) return;
    const testId = row.getAttribute('data-testid');
    const details = testId === 'plugin-suggested-prompt-row';
    if (element.localName !== 'span' || (details
        ? element.parentElement?.parentElement !== row || !element.matches('.text-foreground.min-w-0.flex-1')
        : element.parentElement !== row || !element.matches('.text-secondary-foreground.truncate'))) return value;
    const rows = doc.querySelectorAll(details ? '[data-testid="plugin-suggested-prompt-row"]' : '[data-testid^="suggested-action-row-"]');
    try {
        const identity = executeInMainWorld?.({
            func: marketPromptIdentity, args: [testId, Array.prototype.indexOf.call(rows, row), value.trim()],
        });
        if (!identity) return value;
        if (identity.marketplace) return marketPromptLabel(marketPrompts.get(identity.marketplace + '/' + identity.plugin), value);
        for (const entries of marketPrompts.values()) {
            if (identity.plugin === entries[0].plugin ||
                (identity.name === entries[0].name && identity.prompts?.length === entries.length &&
                    identity.prompts.every(prompt => typeof prompt === 'string' && marketPromptLabel(entries, prompt) !== prompt))) {
                const result = marketPromptLabel(entries, value);
                if (result !== value) return result;
            }
        }
    } catch { /* The original display is safe on unknown Hub builds. */ }
    return value;
}

// SBd's first state hook is the raw log. A real log containing only the
// fallback sentence is indistinguishable from the empty state in the DOM.
// Return only a boolean across the context bridge.
function hasEmptySidecarLog(index) {
    const panel = document.querySelectorAll('[data-testid="sidecar-logs-content"]')[index];
    if (!panel) return false;
    const key = Object.keys(panel).find(name => name.startsWith('__reactFiber$'));
    for (let fiber = key && panel[key]; fiber; fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (props && Object.hasOwn(props, 'sidecarId') && Object.hasOwn(props, 'subscribeToLogs') &&
            Object.hasOwn(props, 'selectedLogFile')) {
            return fiber.memoizedState?.memoizedState === '' &&
                (!fiber.alternate || fiber.alternate.memoizedState?.memoizedState === '');
        }
    }
    return false;
}

const effortLabels = new Map(Object.entries({
    Minimal: '最低', Low: '低', Medium: '中', High: '高', 'Extra High': '极高',
    Extra: '极高', xhigh: '极高', XHigh: '极高', Max: '最高',
}));
const noTranslation = /^(?:Gemini|Claude|GPT|Codex)(?:[ -]|$)|^(?:[a-z][a-z\d+.-]*:\/\/|[a-z]:[\\/]|\\\\|\.{0,2}\/|(?:www|localhost)\.)|^[^\s]+[\\/][^\s]+$|^[^\s]+\.[a-z\d]{1,12}$/i;
const guardedProductCopy = new Set([
    'gemini api key', 'gemini models', 'claude and gpt models', 'gemini api key status is unavailable.',
    'gemini limits', 'gemini quota reset', 'gemini quota restored to 100%!', '/ 1m tokens',
    'gemini quota restored to 100%! your banked reset was applied.',
]);
const geminiQuotaCopy = /^Gemini (?:(?:\d{1,6}[smhd]|daily|weekly|monthly)(?: \+ (?:\d{1,6}[smhd]|daily|weekly|monthly))*|(?:\d{1,6}-(?:second|minute|hour|day)|daily|weekly|monthly)(?:(?:, |, and | and )(?:\d{1,6}-(?:second|minute|hour|day)|daily|weekly|monthly))* limits?)$/i;
const protocolLiteral = /^(?:(?:Bearer|Basic)(?:\s|$)|(?:Authorization|X-API-Key|session|api_key)(?:\s*[:=]|$))/i;
const effortSuffix = /^(.*?)(?: )?(Extra High|Minimal|Medium|Low|High|Max|Extra|xhigh|XHigh)( \u00b7 (?:\d+(?:\.\d+)?[KM]|[\d,]+)(?: tokens)?)?$/;
const builtInModel = /^(?:Gemini [\d.]+ |Claude (?:Sonnet|Opus|Haiku) [\d.]+|GPT-[\d.]+|Codex [\d.]+)[\w .+-]*$/;

function modelSummary(value, allowEffortOnly = false) {
    const label = value.trim();
    if (label === 'No Model Selected') return value.replace(label, '未选择模型');
    if (label === 'Default (Gemini Pro)') return value.replace(label, '默认（Gemini Pro）');
    if (label.startsWith('Orchestrator ') && /^Orchestrator (?:Gemini |Claude |GPT-|Default \()/.test(label)) {
        return value.replace(label, `协调智能体 ${modelSummary(label.slice('Orchestrator '.length))}`);
    }
    const prefix = label.startsWith('Planner: ') ? 'Planner: ' : label.startsWith('Planner ') ? 'Planner ' : '';
    const suffix = label.endsWith(' (Planner)') ? ' (Planner)' : label.endsWith(' · Planner') ? ' · Planner' : '';
    const core = label.slice(prefix.length, label.length - suffix.length);
    const match = effortSuffix.exec(core);
    let body = core;
    if (match) {
        const [, name, effort, context = ''] = match;
        if ((!name && allowEffortOnly) || (builtInModel.test(name) && core.startsWith(`${name} `))) {
            body = `${name ? `${name} ` : ''}${effortLabels.get(effort)}${context}`;
        }
    }
    return value.replace(label, `${prefix ? (prefix.endsWith(': ') ? '规划器：' : '规划器 ') : ''}${body}${suffix ? (suffix.startsWith(' (') ? '（规划器）' : ' · 规划器') : ''}`);
}
const hasEnglish = /[A-Za-z]/;
const SLICE_NODES = 1024;
const SLICE_MS = 7;
const REVEAL_MS = 100;

function isEligibleWindow(win) {
    try {
        const { protocol, hostname } = win.location;
        return win.top === win && (protocol === 'https:' || protocol === 'http:') &&
            (hostname === '127.0.0.1' || hostname === 'localhost');
    } catch {
        return false;
    }
}

// Only literal edges of a fully anchored concatenation can index a regex.
// Unrecognized syntax (including top-level alternation) stays in the fallback.
const EDGE = 5;
function literalEdges(pattern) {
    if (!pattern.startsWith('^') || !pattern.endsWith('$')) return [];
    const trailingEscape = pattern.match(/(\\+)\$$/);
    if (trailingEscape && trailingEscape[1].length % 2) return [];
    const tokens = [];
    let depth = 0;
    let inClass = false;
    for (let i = 1; i < pattern.length - 1; i++) {
        const c = pattern[i];
        if (c === '\\') {
            const escaped = pattern[++i];
            if (!depth && !inClass) {
                if (!escaped || !'\\^$.*+?()[]{}|/'.includes(escaped)) return [];
                tokens.push(escaped);
            }
        } else if (inClass) {
            if (c === ']') inClass = false;
        } else if (c === '[') {
            if (!depth) tokens.push(null);
            inClass = true;
        } else if (c === '(') {
            if (depth++ === 0) tokens.push(null);
        } else if (c === ')') {
            depth--;
        } else if (!depth) {
            if ('^$.*+?{}|'.includes(c)) return [];
            tokens.push(c);
        }
    }
    if (depth || inClass) return [];
    const head = tokens.slice(0, EDGE);
    const tail = tokens.slice(-EDGE);
    const key = (edge, side) => edge.length === EDGE && !edge.includes(null) ? side + edge.join('') : null;
    return [key(head, 'h'), key(tail, 't')];
}

function indexTemplates(templates) {
    const frequency = new Map();
    const edges = templates.map(({ pattern }) => literalEdges(pattern).filter(Boolean));
    for (const keys of edges) {
        for (const key of keys) frequency.set(key, (frequency.get(key) || 0) + 1);
    }
    const buckets = new Map();
    const fallback = [];
    templates.forEach(({ pattern, replacement, captures }, order) => {
        const key = edges[order].sort((a, b) => frequency.get(a) - frequency.get(b))[0];
        if (key && !buckets.has(key)) buckets.set(key, []);
        (key ? buckets.get(key) : fallback).push({ regex: new RegExp(pattern, 'u'), replacement, captures, order });
    });
    return { buckets, fallback };
}

function translator(dictionary, templates, translateConversationCount) {
    const exact = new Map(Object.entries(dictionary));
    const folded = new Map();
    for (const [source, target] of exact) {
        const key = source.toLowerCase();
        folded.set(key, folded.has(key) && folded.get(key) !== target ? null : target);
    }
    const { buckets, fallback } = indexTemplates(templates);
    const modelWarning = templates.some(rule => rule.scope === 'automation-model');
    return function translate(text) {
        const trimmed = text.trim();
        if (!trimmed || !hasEnglish.test(trimmed)) return text;
        const lower = trimmed.toLowerCase();
        if (protocolLiteral.test(trimmed) ||
            (noTranslation.test(trimmed) && !modelWarning && !guardedProductCopy.has(lower) && !geminiQuotaCopy.test(trimmed))) return text;
        // C0b joins several billing sentences into a single tooltip.
        if (/^(?:You need |Your 5-hour usage limit |Your plan's baseline quota )/.test(trimmed)) {
            const parts = trimmed.split(/(?<=\.) (?=Your (?:5-hour usage limit|plan's baseline quota)|To continue using this model now, enable AI Credit overages\.)/);
            if (parts.length > 1) return text.replace(trimmed, () => parts.map(translate).join(''));
        }
        let result = exact.get(trimmed) ?? folded.get(lower);
        if (result === undefined || result === null) {
            const head = buckets.get('h' + trimmed.slice(0, EDGE));
            const tail = buckets.get('t' + trimmed.slice(-EDGE));
            let best = Infinity;
            for (const list of [head, tail, fallback]) {
                if (!list) continue;
                for (const { regex, replacement, captures, order } of list) {
                    if (order >= best) break;
                    const match = regex.exec(trimmed);
                    if (!match) continue;
                    if (captures) {
                        // Map fixed UI values, keeping paths, names and errors verbatim.
                        for (const [group, format] of Object.entries(captures)) {
                            match[group] = format === 'conversations'
                                ? translateConversationCount(match[group])
                                : translatedCapture(format, match[group], replacement.startsWith('$' + group));
                        }
                        if (Object.keys(captures).some(group => match[group] === undefined)) continue;
                        result = replacement.replace(/\$(\d+)/g, (_, group) => match[group] ?? '');
                    } else {
                        result = trimmed.replace(regex, replacement);
                    }
                    best = order;
                    break;
                }
            }
        }
        if (result === undefined || result === null) return text;
        const start = text.indexOf(trimmed);
        return text.slice(0, start) + result + text.slice(start + trimmed.length);
    };
}

function createDomEngine(win, dictionary, templates, executeInMainWorld) {
    const doc = win.document;
    const translate = translator(dictionary, templates.filter(rule => !rule.scope));
    const translateControl = translator({}, templates.filter(rule => rule.scope === 'control-label'));
    const translateSubagent = translator({}, templates.filter(rule => rule.scope === 'subagent-placeholder'));
    const translateFixed = translator(dictionary, []);
    const translateDanger = translator({}, templates.filter(rule => rule.scope === 'project-danger'), translate);
    const templateScopes = {
        'automation-description': element => element.localName === 'p' && element.closest('[data-testid="automation-detail-page"]'),
        'computer-task': element => element.getAttribute('data-testid') === 'computer-subagent-label',
        experimental: element => element.closest(settingsRoot),
        'mcp-config': element => element.closest('.agy-dialog')?.querySelectorAll('[data-testid="mcp-config-modal"]').length,
        'artifact-download': element => ['a', 'button'].includes(element.localName) &&
            element.closest('[data-testid="artifact-pdf-fallback"],[data-testid="artifact-no-preview"],[data-testid="binary-file-no-preview"]'),
        'mcp-app-pane': element => element.closest('[data-testid="mcp-app-view-error"],[data-testid="mcp-app-pane-error"],[data-testid="mcp-app-pane-loading"]'),
        'running-row': element => element.closest('[data-testid="running-row-select"]'),
        'automation-model': element => element.closest('[data-testid="automation-model-unavailable"]'),
        'live-announcer': element => ['a11y-live-announcer-polite', 'a11y-live-announcer-assertive'].includes(element.getAttribute('id')),
        cron: (element, node) => element.closest('[data-testid="automation-next-run"],[data-testid="automation-schedule-value"],[data-testid="automation-schedule-editor"],[data-testid="new-sidecar-summary"]') ||
            (element.firstChild === node && element.matches('div.truncate.text-sm.text-muted-foreground') &&
                element.closest('[data-testid="sidecar-row"],[data-testid="cloud-trigger-row"]')),
    };
    const scopedTemplates = Object.entries(templateScopes).map(([scope, matches]) =>
        [matches, translator({}, templates.filter(rule => rule.scope === scope))]);
    const privacySlot = '{privacyPolicyLink}';
    const thirdPartyNotice = Object.keys(dictionary).find(key => key.endsWith(privacySlot));
    const refreshRoots = new WeakSet();
    const settledText = new WeakMap();
    const splitTextWrites = new WeakMap();
    const splitContainers = new WeakMap();
    const pending = [];
    const detached = new WeakSet();
    let queued = new WeakSet();
    const pendingAttrs = new Map();
    const translatedAttrs = new WeakMap();
    let next = 0;
    let traversal = [];
    let scheduled = false;
    let stopped = false;
    let yieldTimer;
    let revealTimer;
    let veil;
    let initial = true;

    function reveal() {
        if (revealTimer !== undefined) win.clearTimeout(revealTimer);
        revealTimer = undefined;
        veil?.remove();
        veil = undefined;
    }

    function hideFirstPaint() {
        // This style expires by timer even if a large initial traversal is unfinished.
        if (veil || revealTimer === undefined || !doc.documentElement) return;
        const style = doc.createElement('style');
        style.textContent = 'html { visibility: hidden !important; }';
        (doc.head || doc.documentElement).appendChild(style);
        veil = style;
    }

    function inFileBreadcrumb(element) {
        // Both file and folder headers mark each segment with data-uri.
        // The nav itself can be localized before its children are visited.
        const nav = element.closest('[data-uri]')?.closest('nav');
        if (!nav) return false;
        return breadcrumbLabels.has(nav.getAttribute('aria-label'));
    }

    function canTraverse(element) {
        return element?.isConnected && element.ownerDocument === doc && !element.closest(isolated) && !inFileBreadcrumb(element) &&
            (!element.closest('select,option') || settingsNativeOption(element) || fixedSelectSlot(element));
    }

    function inProductSlot(element) {
        const content = element.closest(commentContent);
        if (content) {
            // Only the floating control sibling is outside the file renderer.
            let branch = element;
            while (branch !== content && branch.parentElement !== content) branch = branch.parentElement;
            if (branch === content || !branch.hasAttribute('data-find-ignore')) return false;
        }
        for (let quoted = element.closest('[data-quotable]'); quoted;
            quoted = quoted.parentElement?.closest('[data-quotable]')) {
            // agent-response marks a whole turn as quotable, including UI
            // controls. The nested Markdown/quotable body stays protected.
            if (quoted.getAttribute('data-testid') !== 'agent-response') return false;
        }
        return true;
    }

    function modelText(element, value) {
        const label = value.trim();
        const badge = modelBadgeLabels.get(label);
        const row = element.closest(modelRowLabel);
        if (element.closest(lockedModelRow)) {
            if (row) return value;
            const tagTitle = element.localName === 'span' && element.parentElement?.closest('.ml-auto') === element.parentElement;
            if (badge && (tagTitle || element.closest('.rounded-full.bg-secondary'))) return value.replace(label, badge);
            return; // Let the screen-reader description use the general dictionary.
        }
        if (badge && (row && element !== row && (element !== row.firstChild || element.closest('.rounded-full.bg-secondary')) ||
            element.closest(modelMenu) && element.closest('.rounded-full.bg-secondary'))) {
            return value.replace(label, badge);
        }
        if (row) {
            // XCd's first child is the display label. RCd uses the same
            // wrapper for names without a separate effort field.
            if (element === row.firstChild && !element.closest('[data-testid="model-selector-custom-item"]')) {
                return modelSummary(value);
            }
            return element === row ? value : translate(value);
        }
        if (element.closest('[data-testid="model-selector-custom-item"]')) return value;
        if (element.closest(plannerSummary)) {
            if (label === "The Orchestrator's own planner") return value.replace(label, '协调智能体自身的规划器');
            return modelSummary(value);
        }
        if (element.closest(modelTrigger)) {
            if (element.closest('.opacity-70') === element) return modelSummary(value, true);
            if (element.closest('.text-ellipsis') === element &&
                (label === 'No Model Selected' || label === 'Orchestrator' && element.querySelectorAll('.opacity-70').length ||
                    /^\d{1,6} models? selected$/.test(label))) {
                return translate(value);
            }
            return value;
        }
        const picker = inOrchestratorValue(element);
        if (picker) {
            if (label === 'Default' && (element === picker || element.parentElement === picker)) {
                const id = picker.getAttribute('id');
                // The attributed variant explicitly identifies the display slot.
                if (id) {
                    try {
                        if (executeInMainWorld?.({ func: hasEmptyOrchestratorPicker, args: [id] }) === true) return '默认';
                    } catch { /* Keep the name when provenance cannot be read. */ }
                } else if (picker.getAttribute('data-model-name') === null) {
                    return '默认';
                }
            }
            return effortText(element, value) ?? value;
        }
    }

    function protectedSlotText(element, value) {
        if (element.closest('[data-testid="automation-model-value"]')) {
            return value.replace(/ · This computer( · Same conversation)?$/, (_, same) =>
                same ? ' · 本机 · 同一对话' : ' · 本机');
        }
        if (element.closest(`${codeRow},${downloadOpen},[data-testid="mcp-server-account-select"],[data-testid="sidecar-project-link"]`)) return value;
        if (element.closest(sshConfigName)) {
            // A custom path renders with tabIndex=0, unlike the fixed fallback.
            return element.getAttribute('tabindex') === null && value === '~/.ssh/config (default)'
                ? '~/.ssh/config（默认）' : value;
        }
        if (element.closest(branchOption)) {
            // yO renders the branch in a titled truncate span. Keep the name
            // even if it equals a UI short label or the disabled description.
            if (element.closest('[title]')) return value;
            if (element.closest('.text-muted-foreground') && value.startsWith('Checked out in ')) {
                return `已在 ${value.slice('Checked out in '.length)} 中检出`;
            }
            return value;
        }
    }

    function scopedTemplateText(element, value, node) {
        const id = element.getAttribute('data-testid');
        if (id === 'sidebar-agent-hover-card-status' && value === 'Waiting') return '等待中';
        if (id === 'home-migrate-card-yes' && value === 'Yes') return '是';
        if (value === 'Import' && element.closest('[data-testid="settings-import-section"]') &&
            element.closest('button,h2,h3')) return '导入';
        if (value === 'Arguments' && element.closest('[data-testid="automation-raw-args"]') && element.localName !== 'p') return '参数';
        if (['a11y-live-announcer-polite', 'a11y-live-announcer-assertive'].includes(element.getAttribute('id'))) {
            // The announcer joins queued messages after stripping their final punctuation.
            const queued = /(?:Message queued\. (?:\d+ messages in queue\. )?Sends after (?:background work finishes|agent finishes working)\. Actions available: Send Now, Edit, Delete|Agent finished\. Queued messages send after background work finishes)\.?/g;
            const localized = value.replace(queued, message => translate(message.endsWith('.') ? message : message + '.'));
            if (localized !== value) return localized;
        }
        // Xwd joins the timer label and countdown. Translate only complete
        // matches; a tool summary or task name must not be translated as UI.
        if (value.startsWith('Waiting for ') && element.closest('[data-testid="idle-status-text"]')) {
            const parts = value.split(', ');
            if (parts.length === 2 && parts[1].endsWith(' left')) {
                const [label, remaining] = parts.map(translate);
                if (label !== parts[0] && remaining !== parts[1]) return label + '，' + remaining;
            }
        }
        if (element.getAttribute('data-testid') === 'queued-messages-status') return queuedStatus(value);
        for (const [matches, translateScoped] of scopedTemplates) {
            if (!matches(element, node)) continue;
            if (value.startsWith('Keep: ') && element.closest('[data-testid="automation-schedule-editor"]')) {
                const summary = value.slice(6);
                const translated = translateScoped(summary);
                const label = translated === summary ? translate(summary) : translated;
                if (label !== summary) return '保留：' + label;
            }
            const result = translateScoped(value);
            if (result !== value) return result;
        }
    }

    function queuedStatus(value) {
        // JUd appends up to two opaque task titles. Only the count and the
        // suffix for tasks beyond those two belong to the application.
        const separator = value.indexOf(': ');
        if (separator < 0) return translate(value);
        const header = value.slice(0, separator);
        const match = / (\d+) background tasks?$/.exec(header);
        if (!match || !header.startsWith('Waiting on ')) return value;
        let names = value.slice(separator + 2);
        const more = Number(match[1]) - 2;
        const tail = ', +' + more + ' more';
        if (more > 0 && names.endsWith(tail)) names = names.slice(0, -tail.length) + '，另有 ' + more + ' 项';
        return translate(header) + '：' + names;
    }

    function scopedAttribute(element, key, value) {
        if (key === 'placeholder' && value.startsWith('Message ') && ['textarea', 'input'].includes(element.localName)) {
            return translateSubagent(value);
        }
        if (key === 'aria-label' && element.hasAttribute('data-queued-msg-id')) {
            if (value === 'Reorder') return '重新排序';
            if (value.startsWith('Reorder: ')) return translate(value);
        }
        if (value === null) return;
        const testId = element.getAttribute('data-testid') ?? '';
        if (key === 'aria-label') {
            if (testId === 'chat-automation-card-enable' || testId === 'cloud-trigger-enable-toggle' ||
                testId.startsWith('rc-unpair-') || element.closest('[data-testid="plugin-updates-row"],[data-testid="bundle-detail"]')) {
                const label = translateControl(value);
                if (label !== value) return label;
            }
            if (testId.startsWith('rc-') || element.closest('[data-testid="rc-pairing-modal"],[data-testid="rc-status-popover"]')) {
                if (['Pair a new device', 'Remote Control settings', 'One-time Remote Control pairing link',
                    '10-digit pairing code', 'Generate new code', 'New code', 'Remote device connected',
                    'Remote devices connected'].includes(value)) return translateFixed(value);
            }
        }
        if (key === 'title' && testId === 'queued-messages-status') return queuedStatus(value);
        if (key === 'title' && testId === 'branch-pill-trigger') {
            return value.replace(/ · No commits yet$/, ' · 暂无提交');
        }
        if (key === 'aria-label' && value === 'Mode' && element.getAttribute('role') === 'radiogroup') return '模式';
        if (key === 'aria-label' && testId === 'side-panel-tab-audio-toggle' && element.localName === 'button') {
            const action = /^(Mute|Unmute) ([^\r\n]{1,160})$/.exec(value);
            if (action) return action[1] === 'Mute' ? `将标签页“${action[2]}”静音` : `取消标签页“${action[2]}”静音`;
        }
        if (element.closest(codeRow)) {
            if (element.localName !== 'button') return value;
            if (key === 'title' && testId === 'gutter-comment-button' && value === 'Add inline comment') return '添加行内评论';
            if (testId.startsWith('fold-toggle-')) {
                if (key === 'aria-label') return fixedAttributeLabels.get(value) ?? value;
                if (key === 'title') return value.replace(/^(Fold|Unfold) lines (\d+)-(\d+)$/, (_, action, from, to) =>
                    `${action === 'Fold' ? '折叠' : '展开'}第 ${from}–${to} 行`);
            }
            return value;
        }
        if (element.closest(downloadOpen)) {
            return key === 'aria-label' && testId === 'webview-download-open' && value.startsWith('Open ')
                ? `打开 ${value.slice(5)}` : value;
        }
        if (element.closest(`${branchOption},${sshConfigName},${modelRowLabel},${orchestratorValue},${plannerSummary}`)) return value;
        if (key === 'aria-label' && element.closest(modelTrigger) === element) {
            const match = /^(Select model, current|Model): (.+)$/.exec(value);
            if (match) {
                const display = element.getAttribute('data-model-label');
                const prefix = match[1] === 'Model' ? '模型：' : '选择模型，当前模型：';
                if (display && (match[2] === display || match[2].startsWith(`${display}. `))) {
                    const hint = match[2].slice(display.length + 2);
                    return prefix + modelSummary(display, true) + (hint ? `。${translate(hint)}` : '');
                }
                return prefix + modelSummary(match[2], true);
            }
            return value;
        }
        if (element.closest('[data-testid="model-selector-custom-item"]') && value !== 'Edit Model') return value;
        if (element.closest('[data-testid="automation-model-value"]')) return value;
        if (key === 'aria-label') {
            if (testId === 'cloud-trigger-credential-warning' && value.startsWith('Credentials expir')) return translate(value);
            if (['button', 'a'].includes(element.localName) &&
                ['Open plugin page', 'Open skill page', 'Close Logs Modal', 'Toggle file diff', 'Cancel step'].includes(value)) return translate(value);
            if (value === 'Cancel step' && element.getAttribute('data-tooltip-id') === 'tool-cancel-step' &&
                element.closest('[role="button"]')) return '取消步骤';
        }
        if (fixedAttributeLabels.has(value) && ['button', 'input'].includes(element.localName)) {
            if (value === 'Close' || value === 'Edit Model' || (key === 'aria-label' && element.localName === 'button')) {
                return fixedAttributeLabels.get(value);
            }
        }
        if (['aria-label', 'title', 'data-tooltip'].includes(key) && element.localName === 'button' &&
            /^trigger-remove-filter-/.test(testId) && value.startsWith('Remove ')) return `移除 ${value.slice(7)}`;
        if (key === 'aria-label' && element.localName === 'button' && /^schedule-/.test(testId) &&
            ['How often', 'Time', 'Day of the week', 'Day of the month', 'Number of hours', 'Repeat unit'].includes(value)) return translate(value);
        if (key === 'aria-label' && testId === 'image-strip-tile' && element.localName === 'button' &&
            /^Open image \d+ of \d+$/.test(value)) {
            return translate(value);
        }
        if (key === 'aria-label' && element.localName === 'button' && testId === 'mcp-server-account-select' &&
            value.startsWith('Account this MCP server uses: ')) return `此 MCP 服务器使用的账号：${value.slice('Account this MCP server uses: '.length)}`;
    }

    function registeredAttribute(element, key, value, restricted) {
        if (!['aria-label', 'alt', 'title'].includes(key)) return;
        if (restricted && key !== 'alt') {
            const tableControl = ['markdown-table-expand', 'markdown-table-modal'].includes(element.getAttribute('data-testid')) &&
                element.closest('[data-markdown-root]') && !element.closest('[data-testid="user-message-content"],pre,code');
            const previewControl = tableControl || element.closest('.mermaid-wrapper') === element ||
                (element.getAttribute('data-testid') === 'user-message-document-chip' &&
                    element.closest('[data-testid="user-message-content"]'));
            const productIcon = element.localName === 'svg' && canTraverse(element.parentElement) &&
                inProductSlot(element.parentElement);
            if (!previewControl && !productIcon) return;
        }
        let index;
        function accepts(scope) {
            if (!matchesAuditScope(element, scope)) return false;
            if (!scope.owner) return true;
            if (!executeInMainWorld) return false;
            index ??= Array.prototype.indexOf.call(doc.querySelectorAll('[' + key + ']'), element);
            if (index < 0) return false;
            try {
                return executeInMainWorld({ func: hasAuditAttributeOwner, args: [key, index, scope.owner] }) === true;
            } catch {
                return false;
            }
        }
        const fixed = fixedAuditAttributes.get(key + '\0' + value)?.find(rule => rule.scopes.some(accepts));
        if (fixed) return fixed.zh;
        if (key !== 'aria-label') return;
        for (const { match, zh, scopes, format } of dynamicAuditAttributes) {
            const groups = match.exec(value);
            if (!groups || !scopes.some(accepts)) continue;
            if (element.getAttribute('data-testid') === 'customizations-environment-switcher' ||
                (value.startsWith('Models for ') && element.getAttribute('role') === 'radiogroup')) return translate(value);
            if (format === 'plan') return auditPlanLabel(groups[1], zh);
            if (format === 'image') {
                // The last child is a separate overflow badge. An alt string
                // ending in ", 2 more" can be user data.
                const badge = element.lastChild;
                const more = badge?.localName === 'span' && badge.firstChild?.data === '+' &&
                    /^\d+$/.test(badge.lastChild?.data ?? '') ? badge.lastChild.data : '';
                const prefix = 'Open image ' + groups[1] + ' of ' + groups[2] + ', ';
                const tail = value.slice(prefix.length);
                const suffix = more && more + ' more';
                const description = tail === suffix ? '' :
                    suffix && tail.endsWith(', ' + suffix) ? tail.slice(0, -suffix.length - 2) : tail;
                return '打开第 ' + groups[1] + ' 张图片，共 ' + groups[2] + ' 张' +
                    (description ? '，' + description : '') + (suffix && tail !== description ? '，另有 ' + more + ' 张' : '');
            }
            return zh.replace(/\$(\d+)/g, (_, group) => groups[Number(group)] ?? '');
        }
    }

    function isPermissionTarget(element) {
        const strong = element.closest('strong');
        return strong && (strong.closest('[data-testid^="inline-permission-scope-"]') ||
            /^(?:Yes, |是，)/.test(strong.parentElement?.firstChild?.data ?? ''));
    }

    function canTranslateText(node) {
        const element = node.parentElement;
        if (!canTraverse(element) || element.closest(`input,textarea,${nameInput}`) || !inProductSlot(element)) return false;
        if (dataLabel(element, node.data)) return false;
        if (isPermissionTarget(element) || isProjectName(element, node.data)) return false;
        // The monospace slot contains an opaque ID, even if it matches a UI label.
        if (notFoundId(element) && sequenceText(node, element) !== undefined) return false;
        // Qoc renders either a validated voice name or the fixed empty state.
        const voiceSlot = element.closest(voiceSettingsName);
        if (voiceSlot) return element === voiceSlot && node.data === 'Not set';
        return true;
    }

    function canTranslateAttribute(element, key, value) {
        if (!canTraverse(element)) return false;
        if (key === 'placeholder' && dataPlaceholder(element, value)) return false;
        if (key === 'title' && dataLabel(element, value, true)) return false;
        if (isPermissionTarget(element) || mixedSlotValue(element, value) !== undefined) return false;
        if (!inProductSlot(element) && !(element.closest(gutterControls) === element && element.closest(codeRow))) return false;
        if (element.closest(voiceSettingsName)) return false;
        // This input's value is already isolated. Its placeholder is product copy.
        if (element.closest(nameInput)) return element.localName === 'input' && key === 'placeholder';
        if (isProjectName(element, value)) return false;
        if (scopedAttribute(element, key, value) !== undefined) return true;
        switch (key) {
            case 'placeholder':
            case 'title': return !isProjectName(element, element.getAttribute(key));
            case 'aria-label': return !!settingsText(element, element.getAttribute(key) ?? '');
            case 'data-tooltip': return element.localName === 'button' && !!element.parentElement?.closest('.pdf-toolbar');
            default: return false;
        }
    }

    function linkText(element, value) {
        if (value === 'documentation' && element.localName === 'a' &&
            element.getAttribute('href') === 'https://antigravity.google/docs/enterprise') {
            return '文档';
        }
        if (thirdPartyNotice && element.getAttribute('data-testid') === 'third-party-tools-disclaimer' &&
            value.trim() === thirdPartyNotice.slice(0, -privacySlot.length).trim()) {
            // Jmd supplies the link as a separate React child. Keep its URL,
            // element and click handler intact.
            return dictionary[thirdPartyNotice].slice(0, -privacySlot.length) + value.slice(value.trimEnd().length);
        }
    }

    function effortText(element, value) {
        const target = effortLabels.get(value.trim());
        if (!target) return undefined;
        const testId = element.getAttribute('data-testid');
        const slot = testId === 'orchestrator-picker-effort' || testId === 'model-selector-effort-option' ||
            (element.localName === 'span' && element.closest('.opacity-70') === element &&
            (['orchestrator-picker-row', 'model-selector-effort-group-row'].includes(element.parentElement?.getAttribute('data-testid')) ||
                element.parentElement?.parentElement?.getAttribute('data-testid') === 'model-selector-trigger' ||
                inOrchestratorValue(element)));
        if (slot) return value.replace(value.trim(), target);
    }

    function isLogFallback(node) {
        const pre = node.parentElement;
        const panel = pre?.parentElement;
        if (node.data !== 'No logs available.' || pre?.localName !== 'pre' ||
            panel?.getAttribute('data-testid') !== 'sidecar-logs-content' ||
            pre.closest('.whitespace-pre-wrap.select-text') !== pre || panel.firstChild !== pre || panel.lastChild !== pre ||
            pre.firstChild !== node || pre.lastChild !== node || !canTraverse(panel) || !inProductSlot(pre)) return false;
        if (!executeInMainWorld) return false;
        const index = Array.prototype.indexOf.call(doc.querySelectorAll('[data-testid="sidecar-logs-content"]'), panel);
        try {
            return executeInMainWorld({ func: hasEmptySidecarLog, args: [index] }) === true;
        } catch {
            return false;
        }
    }

    function renderAuditSplit(element) {
        if (!['span', 'div', 'button', 'p', 'li', 'label', 'small'].includes(element?.localName)) return;
        const old = splitContainers.get(element);
        if (!old && (!element.firstChild || element.firstChild === element.lastChild)) return;
        if (!element.isConnected || element.ownerDocument !== doc) return;
        const pre = element.closest('pre');
        const allowed = (canTraverse(element) || (pre && canTraverse(pre.parentElement) &&
            element.parentElement?.parentElement === pre)) && inProductSlot(element) &&
            !dataLabel(element, element.textContent) && mixedSlotValue(element, ' ') === undefined;
        const read = node => {
            const translated = splitTextWrites.get(node);
            return translated?.result === node?.data ? translated?.source : node?.data;
        };
        const edits = allowed ? auditSplitEdits(element, read, Boolean(pre)) ??
            (!pre && !isPermissionTarget(element) && !isProjectName(element, element.textContent)
                ? richEdits(element, read, translate) : undefined) : undefined;
        for (const node of old ?? []) {
            if (!edits?.has(node)) {
                const source = read(node);
                splitTextWrites.delete(node);
                if (node.data !== source) node.data = source;
            }
        }
        if (!edits) {
            if (old) splitContainers.delete(element);
            return;
        }
        splitContainers.set(element, [...edits.keys()]);
        for (const [node, result] of edits) {
            const source = read(node);
            splitTextWrites.set(node, { source, result, element });
            if (node.data !== result) node.data = result;
        }
    }

    function visit(node, refresh = false) {
        if (refreshRoots.delete(node)) refresh = true;
        if (node.nodeType === 3) {
            renderAuditSplit(splitTextWrites.get(node)?.element ?? node.parentElement);
            if (splitContainers.has(node.parentElement?.parentElement)) renderAuditSplit(node.parentElement.parentElement);
            if (splitTextWrites.has(node)) return;
            const previous = settledText.get(node);
            if (previous && previous.result === node.data) {
                if (!refresh) return;
                // A reused element may have become a data slot. Only undo our
                // own write, never a newer value supplied by the application.
                node.data = previous.source;
            }
            if (previous) settledText.delete(node);
            const value = node.data;
            if (!canTranslateText(node) && !isLogFallback(node)) return;
            // The default page title is the only fixed document title.
            const element = node.parentElement;
            const result = element.localName === 'title'
                ? (value.trim() === 'Jetski Web' ? 'Antigravity' : value)
                : marketplaceText(doc, element, value, executeInMainWorld) ??
                    mixedSlotValue(element, value, node, dictionary) ??
                    (hasPhase6Boundary(element) ? protectedSlotText(element, value) ?? modelText(element, value) : undefined) ?? effortText(element, value) ??
                    phase6SplitText(node) ?? splitRenderSlot(node) ?? dangerText(node, translate, translateDanger) ??
                        shortProductText(element, value) ?? settingsText(element, value) ?? linkText(element, value) ??
                            scopedTemplateText(element, value, node) ?? translate(value);
            if (result !== value) {
                settledText.set(node, { source: value, result });
                node.data = result;
            }
        } else if (node.nodeType === 1 && node.localName === 'pre' &&
            node.parentElement?.getAttribute('data-testid') === 'sidecar-logs-content' &&
            node.firstChild?.nodeType === 3 && node.firstChild === node.lastChild) {
            visit(node.firstChild, refresh);
        } else if (node.nodeType === 1 && (refresh || canTraverse(node))) {
            renderAuditSplit(node);
            for (const key of attributes) {
                if (node.hasAttribute(key)) translateAttribute(node, key, refresh);
            }
            if (node.firstChild && !['input', 'textarea'].includes(node.localName)) {
                traversal.push({ parent: node, next: node.firstChild, refresh });
            }
        } else if (node.nodeType === 1 && node.isConnected && !inFileBreadcrumb(node)) {
            if (node.localName === 'pre') renderAuditSplit(node.firstChild?.firstChild);
            for (const key of ['aria-label', 'alt']) {
                if (node.hasAttribute(key)) translateAttribute(node, key, refresh);
            }
            // A few product controls and fixed captions are rendered inside
            // otherwise opaque message and preview containers.
            for (const candidate of node.querySelectorAll('img,[data-testid="user-message-document-chip"],.mermaid-wrapper,[data-testid="markdown-table-expand"],[data-testid="markdown-table-modal"]')) {
                if (candidate.hasAttribute('alt')) translateAttribute(candidate, 'alt', refresh);
                if (candidate.hasAttribute('aria-label')) translateAttribute(candidate, 'aria-label', refresh);
            }
        }
    }

    function translateAttribute(element, key, refresh = false) {
        let value = element.getAttribute(key);
        let last = translatedAttrs.get(element);
        const previous = last?.[key];
        if (previous && previous.result === value) {
            if (!refresh) return;
            value = previous.source;
            element.setAttribute(key, value);
        }
        if (previous) delete last[key];
        if (value === null || !element.isConnected || element.ownerDocument !== doc || inFileBreadcrumb(element)) return;
        if (element.closest('[data-testid="computer-confirmation-card"]') &&
            element.closest('dd,img,canvas,video,[data-testid="computer-confirmation-agent"]') &&
            !element.closest('[data-testid="computer-confirmation-crop"]')) return;
        const product = inProductSlot(element);
        const traversable = canTraverse(element);
        const blocked = isPermissionTarget(element) || isProjectName(element, value) ||
            dataLabel(element, value, key === 'title') || mixedSlotValue(element, value) !== undefined;
        const safeAttribute = !blocked || (key === 'alt' && element.localName === 'img' &&
            element.closest('[data-testid="computer-confirmation-crop"]'));
        const registered = safeAttribute ? registeredAttribute(element, key, value, !product || !traversable || blocked) : undefined;
        // A registered title may also occur in a user-defined component.
        const result = registered ?? ((key !== 'alt' && !fixedAuditAttributes.has(key + '\0' + value) &&
            canTranslateAttribute(element, key, value)) ? scopedAttribute(element, key, value) ??
            settingsText(element, value) ?? (key === 'title' ? translateFixed(value) : translate(value)) : value);
        if (result !== value) {
            if (!last) translatedAttrs.set(element, last = Object.create(null));
            last[key] = { source: value, result };
            element.setAttribute(key, result);
        }
    }

    function enqueue(node) {
        if ((node.nodeType !== 1 && node.nodeType !== 3) || queued.has(node)) return;
        queued.add(node);
        pending.push(node);
    }

    function hasWork() {
        return traversal.length || next < pending.length || pendingAttrs.size;
    }

    function flush() {
        scheduled = false;
        if (stopped) return;
        const now = () => win.performance.now();
        const deadline = now() + SLICE_MS;
        let count = 0;
        while (hasWork() && count++ < SLICE_NODES) {
            if ((count & 31) === 0 && now() >= deadline) break;
            if (traversal.length) {
                const frame = traversal[traversal.length - 1];
                const child = frame.next;
                if (!child) {
                    traversal.pop();
                } else {
                    frame.next = child.nextSibling;
                    if (child.parentNode === frame.parent) visit(child, frame.refresh);
                }
            } else {
                if (initial && doc.documentElement && next === pending.length) {
                    initial = false;
                    reveal();
                }
                if (next < pending.length) {
                    const root = pending[next];
                    pending[next++] = null;
                    queued.delete(root);
                    visit(root);
                } else {
                    const [element, keys] = pendingAttrs.entries().next().value;
                    pendingAttrs.delete(element);
                    for (const key of keys) translateAttribute(element, key);
                }
            }
        }
        if (next === pending.length) {
            pending.length = 0;
            next = 0;
        }
        if (initial && doc.documentElement && !traversal.length && !pending.length) {
            initial = false;
            reveal();
        }
        if (hasWork()) {
            // Yield to a browser task after each budgeted slice. A chain of
            // microtasks alone would delay paint and the reveal timer.
            yieldTimer = win.setTimeout(() => {
                yieldTimer = undefined;
                schedule();
            }, 0);
        }
    }

    function schedule() {
        if (stopped || scheduled || yieldTimer !== undefined) return;
        scheduled = true;
        win.queueMicrotask(flush);
    }

    // A reused option may change just its label or acquire highlight children.
    // Re-evaluate the sibling description, including any previous translation.
    function refreshMenuDescription(element) {
        const item = element?.closest?.('[role="option"]');
        if (!item?.closest('[data-mention-menu]')) return;
        for (const description of item.querySelectorAll(menuDescription)) {
            refreshRoots.add(description);
            enqueue(description);
        }
    }

    const observer = new win.MutationObserver(records => {
        if (stopped) return;
        if (initial) hideFirstPaint();
        for (const record of records) {
            if (record.type === 'attributes') {
                const { target, attributeName } = record;
                if (attributes.includes(attributeName)) {
                    if (!pendingAttrs.has(target)) pendingAttrs.set(target, new Set());
                    pendingAttrs.get(target).add(attributeName);
                    if (attributeName === 'aria-label' && target.localName === 'nav' &&
                        breadcrumbLabels.has(record.oldValue) !== breadcrumbLabels.has(target.getAttribute('aria-label'))) {
                        refreshRoots.add(target);
                        enqueue(target);
                    }
                } else if (slotAttributes.includes(attributeName)) {
                    if (attributeName === 'class' && slotClasses(record.oldValue) === slotClasses(target.getAttribute('class'))) continue;
                    refreshRoots.add(target);
                    enqueue(target);
                } else if (target.closest('.agy-select-trigger') === target && target.closest(settingsRoot)) {
                    // The popup can mount before Base UI links it to the trigger.
                    const id = target.getAttribute('aria-controls');
                    const listbox = id && doc.getElementById(id);
                    if (listbox?.closest('[data-select-popup]')) enqueue(listbox);
                }
            } else if (record.type === 'characterData') {
                enqueue(record.target);
                refreshMenuDescription(record.target.parentElement?.closest(menuLabel));
            } else if (record.type === 'childList') {
                for (const node of record.removedNodes) detached.add(node);
                for (const node of record.addedNodes) {
                    if (detached.delete(node)) refreshRoots.add(node);
                    enqueue(node);
                }
                refreshMenuDescription(record.target);
                if (splitContainers.has(record.target)) renderAuditSplit(record.target);
                // A paused traversal's next sibling may have been removed.
                // Resume at the mutation boundary if that cursor is detached.
                if (record.removedNodes.length) {
                    for (const frame of traversal) {
                        if (frame.parent === record.target && Array.prototype.includes.call(record.removedNodes, frame.next)) {
                            frame.next = record.nextSibling;
                        }
                    }
                }
            }
        }
        if (hasWork()) schedule();
    });

    function observe() {
        observer.observe(doc, { subtree: true, childList: true, characterData: true,
            attributes: true, attributeOldValue: true, attributeFilter: [...attributes, ...selectionAttributes, ...slotAttributes] });
    }

    try {
        revealTimer = win.setTimeout(reveal, REVEAL_MS);
        hideFirstPaint();
        // At preload time <html> may not exist yet. Start observing the Document
        // in either case, and let the parser's insertions enter the same queue.
        if (doc.documentElement) visit(doc.documentElement);
        observe();
        schedule();
    } catch (error) {
        reveal();
        observer.disconnect();
        throw error;
    }
    return {
        resume() {
            if (!stopped) return;
            stopped = false;
            observe();
            if (doc.documentElement) {
                refreshRoots.add(doc.documentElement);
                enqueue(doc.documentElement);
            }
            schedule();
        },
        dispose() {
            stopped = true;
            scheduled = false;
            queued = new WeakSet();
            next = 0;
            observer.disconnect();
            if (yieldTimer !== undefined) win.clearTimeout(yieldTimer);
            yieldTimer = undefined;
            reveal();
            traversal = [];
            pending.length = 0;
            pendingAttrs.clear();
        },
    };
}

// The optional main-world callbacks return booleans from committed React props.
function installZhCnPreload(win, { dictionary = bundled.exact, templates = bundled.templates, createEngine, executeInMainWorld } = {}) {
    if (!isEligibleWindow(win) || active.has(win)) return undefined;
    if (!createEngine && (!win.document?.createElement || !win.MutationObserver)) return undefined;
    const engine = createEngine ? createEngine({ document: win.document, dictionary }) : createDomEngine(win, dictionary, templates, executeInMainWorld);
    active.add(win);
    let disposed = false;
    let suspended = false;
    function hide(event) {
        if (!event?.persisted) return dispose();
        if (!suspended) engine?.dispose?.();
        suspended = true;
    }
    function show(event) {
        if (!event.persisted || !suspended || !isEligibleWindow(win)) return;
        suspended = false;
        engine?.resume?.();
    }
    function dispose() {
        if (disposed) return;
        disposed = true;
        active.delete(win);
        win.removeEventListener('pagehide', hide);
        win.removeEventListener('pageshow', show);
        if (!suspended) engine?.dispose?.();
    }
    win.addEventListener('pagehide', hide);
    win.addEventListener('pageshow', show);
    return dispose;
}

// rjb/wjb send notifications directly through the preload, bypassing the DOM.
// Match the fixed title and its own fallback only. Never pass a question,
// target, command or conversation summary through the general dictionary.
const notificationFallbacks = new Map([
    ['The agent has questions for you:', 'Click to respond to the questions.'],
    ['The agent has a question for you:', 'Click to respond to the question.'],
    ['Action requires your attention', 'The agent is waiting for your input.'],
    ['Requesting your permission:', 'The agent is waiting for your input.'],
    ['Requesting your permission to open site:', null],
    ['Requesting your permission to download from:', null],
    ['Requesting your permission in Terminal:', null],
    ['Requesting your permission to open URL:', null],
]);
function localizeHubNotification(options) {
    if (options?.payload?.type !== 'request_action') return options;
    const { id, title, body } = options;
    if (typeof body !== 'string') return options;
    if (typeof id === 'string' && id.startsWith('agent-finished-')) {
        const done = bundled.exact['Agent finished'];
        if (!done) return options;
        if (body === 'Agent finished') return { ...options, body: done };
        if (body.startsWith('Agent finished: ')) return { ...options, body: done + '：' + body.slice('Agent finished: '.length) };
        return options;
    }
    if (!notificationFallbacks.has(title)) return options;
    const result = { ...options, title: bundled.exact[title] ?? title };
    if (body === notificationFallbacks.get(title)) result.body = bundled.exact[body] ?? body;
    if (title === 'Requesting your permission in Terminal:' && body.startsWith('Command: ')) {
        result.body = '命令：' + body.slice('Command: '.length);
    }
    return result;
}

module.exports = { isEligibleWindow, installZhCnPreload, localizeHubNotification };
