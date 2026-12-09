'use strict';

// Replaced at build time. The source module can also be used with a test dictionary.
const bundled = /* HUB_DICTIONARY */ { exact: {}, templates: [] };
const active = new WeakSet();
const attributes = ['placeholder', 'title', 'data-tooltip', 'aria-label'];
const selectionAttributes = ['aria-controls', 'aria-expanded'];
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
    '[data-testid="branch-pill-label"]',
    '[data-testid="branch-repo-label"]',
    '[data-testid="model-selector-effort-group"]', '[data-testid="sidecar-model-option"]',
    // These slots render names from files, automations, and the voice catalog.
    '[data-testid="file-title-name"]', '[data-testid="automation-name"]',
    '[data-testid="voice-picker-name"]', '[data-testid="webview-download-filename"]',
    '[data-file-path]', '[data-git-branch]', '[data-model-name]',
].join(',');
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
const nameInput = '[data-testid="new-sidecar-name"]';
const quoteBlock = '[data-testid="session-message-quote-block"]';
const projectName = '[data-project-name]';
const projectSettingsAction = '[data-testid="project-selector-item-settings"]';
const splitRenderSlots = [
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
    { scope: '[data-testid="onboarding-auth-code-submit"]', text: 'Submit code', translation: '提交验证码' },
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
    {
        scope: '[data-testid="trigger-cel-indexed-section"]', tag: 'span', middle: 'code',
        head: ['— specify at least one user, team, component, or resource (joined with ', '— 至少指定一个用户、团队、组件或资源（使用 '],
        tail: [')', ' 连接）'],
    },
];

function splitRenderSlot(node) {
    const parent = node.parentElement;
    if (node.nodeType === 3) {
        for (const { scope, text, translation } of splitRenderSlots) {
            if (text && node.data === text && parent?.closest(scope)) return translation;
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
        // Translate only the static edges. The path, skill ID and CEL syntax stay intact.
        return node === first ? head[1] : node === last ? tail[1] : node.data;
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
const phase6Sequences = [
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

function sequenceText(node, slotNode = node) {
    const container = slotNode.parentElement;
    for (const { tag, accept, slots } of phase6SequenceIndex.get(container.firstChild?.data) ?? []) {
        if (tag && container.localName !== tag || accept && !accept(container)) continue;
        let current = container.firstChild;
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

// Display diagnostics from the CEL validator. Keep identifiers, operators and
// expressions untouched. These rules do not run on the editable filter.
const celDiagnostics = [
    [/^"([^"\r\n]+)" does not support standalone self matching; constrain (.+)$/, '“$1”不支持单独使用 self 匹配，请为 $2 添加约束。'],
    [/^Expression only constrains non-indexed fields; click a Target chip below or add a positive "&&" match on (.+)$/, '此表达式仅约束未编入索引的字段。请点击下方的“目标”标签，或为 $1 添加使用 && 连接的肯定匹配条件。'],
    [/^is_watching_user\(([^\r\n]+?)\) cannot be indexed up front because watching_user is bound at runtime; (.*)specify an explicit user or mdb\/ group on (.+)$/, 'watching_user 在运行时绑定，因此无法预先索引 is_watching_user($1)。$2请在 $3 中明确指定用户或 mdb/ 群组。'],
    [/^Negated condition on "([^"\r\n]+)" \("!=" or "!"\) cannot be indexed up front; add a positive "&&" anchor on (.+)$/, '无法预先索引“$1”上的否定条件（!= 或 !）。请为 $2 添加使用 && 连接的肯定约束。'],
    [/^Quoted "@self" on "([^"\r\n]+)" compares against the literal string "@self"; use unquoted self \(e\.g\. (.+) == self or self in (.+)\), is_self\((.+)\), or matches_principal\((.+), "@self"\)$/, '“$1”上带引号的 "@self" 会按字面字符串比较。请使用不带引号的 self（例如 $2 == self 或 self in $3）、is_self($4) 或 matches_principal($5, "@self")。'],
    [/^Range or zero comparison on "([^"\r\n]+)" cannot extract an exact index key; use "==" or "in \[\.\.\.\]" with a positive value, or add a positive "&&" anchor on (.+)$/, '“$1”上的范围比较或与零比较无法提取精确的索引键。请使用 == 或 in [...] 匹配正值，或为 $2 添加使用 && 连接的肯定约束。'],
    [/^Substring or regex match on "([^"\r\n]+)" cannot be indexed up front; use exact "==", "in \[\.\.\.\]", or prefix matching, or add a positive "&&" anchor on (.+)$/, '无法预先索引“$1”上的子字符串或正则匹配。请使用 ==、in [...] 或前缀匹配，或为 $2 添加使用 && 连接的肯定约束。'],
];

function shortProductText(element, value) {
    const id = element.getAttribute('data-testid') ?? '';
    if (id === 'trigger-cel-error') {
        for (const [pattern, target] of celDiagnostics) {
            if (pattern.test(value)) return value.replace(pattern, target);
        }
    }
    if ((id === 'trigger-cel-error' || element.getAttribute('role') === 'alert') &&
        element.closest('[data-testid="trigger-scope-section"]') && /^.+ requires .+\.$/.test(value)) {
        return value.replace(/^(.{1,160}) requires (.{1,160})\.$/, '$1 需要 $2。');
    }
    if (value === 'Default' && (id === 'link-context-menu-default-hint' ||
        element.closest('.uppercase.tracking-wide.rounded.bg-muted') === element ||
        (element.closest('.inline-flex.rounded-full') === element &&
            element.parentElement?.closest('.flex.items-center.gap-2') === element.parentElement &&
            element.parentElement?.parentElement?.closest('.min-w-0.justify-between') === element.parentElement?.parentElement))) return '默认';
    if ((/ \(experimental\)$/.test(value) || /^(?:Name|Type|Status|Value|Error)$/.test(value)) && element.closest(settingsRoot)) {
        if (/ \(experimental\)$/.test(value)) return value.replace(/ \(experimental\)$/, '（实验版）');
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
    Queue: '排队', Default: '默认', Verbose: '详细', Strong: '高对比度',
    Narrow: '窄', Wide: '宽', Fill: '铺满', 'System UI': '系统界面字体', Unknown: '未知',
    Auto: '自动', On: '开启', Off: '关闭', Yes: '是', No: '否', Active: '活跃',
    Local: '本地', Remote: '远程', Worktree: '工作树', Recommended: '推荐',
    'External Browser': '外部浏览器', 'Built-in Browser': '内置浏览器',
}));

function isSettingsOption(element) {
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

function settingsText(element, value) {
    const label = value.trim();
    const suffix = ' (disabled by admin)';
    const disabled = label.endsWith(suffix);
    const base = disabled ? label.slice(0, -suffix.length) : label;
    const target = settingsLabels.get(base) ?? authMethodLabels.get(base);
    if (target && (isSettingsOption(element) || settingsNativeOption(element))) {
        return value.replace(label, target + (disabled ? '（已被管理员禁用）' : ''));
    }
}

const durationUnits = new Map(Object.entries({
    d: '天', day: '天', days: '天', h: '小时', hour: '小时', hours: '小时',
    m: '分钟', minute: '分钟', minutes: '分钟', s: '秒', second: '秒', seconds: '秒',
}));

function translatedCapture(format, value) {
    if (format === 'detail') return value ? `：${value.slice(2)}` : '';
    if (format === 'duration') {
        if (value === '<1m') return '不到 1 分钟';
        return Array.from(value.matchAll(/(\d+) ?([a-z]+)/g),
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
    return format['*'] === 'preserve' ? value : undefined;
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
        return value.replace(label, `协调代理 ${modelSummary(label.slice('Orchestrator '.length))}`);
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
    return function translate(text) {
        const trimmed = text.trim();
        if (!trimmed || !hasEnglish.test(trimmed)) return text;
        const lower = trimmed.toLowerCase();
        if (protocolLiteral.test(trimmed) ||
            (noTranslation.test(trimmed) && !guardedProductCopy.has(lower) && !geminiQuotaCopy.test(trimmed))) return text;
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
                                ? translateConversationCount(match[group]) : translatedCapture(format, match[group]);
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

// L14052–14053 renders the same "Message" for an empty sender and a real
// sender named Message. Read only the owning component's committed prop.
// The function is self-contained because Electron serializes it across worlds.
function hasEmptyQuotedSender(selector, replyTo, occurrence) {
    const block = Array.from(document.querySelectorAll(selector)).filter(
        element => element.getAttribute('data-reply-to') === replyTo,
    )[occurrence];
    if (!block) return false;
    const key = Object.keys(block).find(name => name.startsWith('__reactFiber$'));
    for (let owner = key && block[key]; owner; owner = owner.return) {
        const props = owner.memoizedProps;
        if (!props?.showQuoteBlock || !Object.hasOwn(props, 'quotedSenderLabel')) continue;
        // The attached Fiber can be the alternate tree. Translate only if
        // both versions agree, or an alternate has yet to be created.
        const empty = value => value === '' || value === null;
        return empty(props.quotedSenderLabel) &&
            (!owner.alternate || empty(owner.alternate.memoizedProps?.quotedSenderLabel));
    }
    return false;
}

function createDomEngine(win, dictionary, templates, executeInMainWorld) {
    const doc = win.document;
    const translate = translator(dictionary, templates.filter(rule => !rule.scope));
    const translateDanger = translator({}, templates.filter(rule => rule.scope === 'project-danger'), translate);
    const privacySlot = '{privacyPolicyLink}';
    const thirdPartyNotice = Object.keys(dictionary).find(key => key.endsWith(privacySlot));
    const settled = new WeakSet();
    const settledText = new WeakMap();
    const pending = [];
    const queued = new WeakSet();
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

    function canTraverse(element) {
        return element?.isConnected && element.ownerDocument === doc && !element.closest(isolated) &&
            (!element.closest('select,option') || settingsNativeOption(element));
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
            if (label === "The Orchestrator's own planner") return value.replace(label, '协调代理自身的规划器');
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
        if (element.closest(`${codeRow},${downloadOpen},[data-testid="mcp-server-account-select"],[data-testid="automation-model-value"],[data-testid="sidecar-project-link"]`)) return value;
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

    function scopedAttribute(element, key, value) {
        if (value === null) return;
        const testId = element.getAttribute('data-testid') ?? '';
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
        if (fixedAttributeLabels.has(value) && ['button', 'input'].includes(element.localName)) {
            if (value === 'Close' || value === 'Edit Model' || (key === 'aria-label' && element.localName === 'button')) {
                return fixedAttributeLabels.get(value);
            }
        }
        if (['aria-label', 'title', 'data-tooltip'].includes(key) && element.localName === 'button' &&
            /^trigger-remove-filter-/.test(testId) && value.startsWith('Remove ')) return `移除 ${value.slice(7)}`;
        if (key === 'aria-label' && element.localName === 'button' && /^schedule-/.test(testId) &&
            ['How often', 'Time', 'Day of the week', 'Day of the month', 'Number of hours', 'Repeat unit'].includes(value)) return translate(value);
        if (key === 'aria-label' && ['button', 'a', 'img'].includes(element.localName) && /^Open image \d+ of \d+$/.test(value)) {
            return translate(value);
        }
        if (key === 'aria-label' && element.localName === 'button' && element.closest(settingsRoot) &&
            /^(?:Add label for|Rename) .+/.test(value)) return translate(value);
        if (key === 'aria-label' && element.localName === 'button' && testId === 'mcp-server-account-select' &&
            value.startsWith('Account this MCP server uses: ')) return `此 MCP 服务器使用的账号：${value.slice('Account this MCP server uses: '.length)}`;
    }

    function canTranslateText(node) {
        const element = node.parentElement;
        if (!canTraverse(element) || element.closest(`input,textarea,${nameInput}`) || !inProductSlot(element)) return false;
        if (isProjectName(element, node.data)) return false;
        // The monospace slot contains an opaque ID, even if it matches a UI label.
        if (notFoundId(element) && sequenceText(node, element) !== undefined) return false;
        // Qoc renders either a validated voice name or the fixed empty state.
        const voiceSlot = element.closest(voiceSettingsName);
        if (voiceSlot) return element === voiceSlot && node.data === 'Not set';
        const quote = element.closest(quoteBlock);
        if (!quote) return true;
        if (element.localName !== 'span' || element.parentElement !== quote || quote.firstChild !== element ||
            element.firstChild !== node || node.nextSibling) return false;
        if (quote.localName === 'div' && quote.getAttribute('data-quote-unloaded') === 'true') {
            return element.closest('.italic') === element && node.data === 'Quoted message';
        }
        if (node.data !== 'Message' || quote.localName !== 'button' || element.closest('.font-medium') !== element) return false;
        const replyTo = quote.getAttribute('data-reply-to');
        if (!replyTo || !executeInMainWorld) return false;
        // Use the occurrence to disambiguate the same reply rendered twice.
        let occurrence = 0;
        for (const block of doc.querySelectorAll(quoteBlock)) {
            if (block === quote) break;
            if (block.getAttribute('data-reply-to') === replyTo) occurrence++;
        }
        try {
            return executeInMainWorld({ func: hasEmptyQuotedSender, args: [quoteBlock, replyTo, occurrence] }) === true;
        } catch {
            return false;
        }
    }

    function canTranslateAttribute(element, key, value) {
        if (!canTraverse(element) || element.closest(quoteBlock)) return false;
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

    function visit(node) {
        if (node.nodeType === 3) {
            const value = node.data;
            if (settled.has(node) && settledText.get(node) === value) return;
            if (!canTranslateText(node)) return;
            // The default page title is the only fixed document title.
            const element = node.parentElement;
            const result = element.localName === 'title'
                ? (value.trim() === 'Jetski Web' ? 'Antigravity' : value)
                : (hasPhase6Boundary(element) ? protectedSlotText(element, value) ?? modelText(element, value) : undefined) ?? effortText(element, value) ??
                    phase6SplitText(node) ?? splitRenderSlot(node) ?? dangerText(node, translate, translateDanger) ??
                        shortProductText(element, value) ?? settingsText(element, value) ?? linkText(element, value) ?? translate(value);
            if (result !== value || (value.trim() && !hasEnglish.test(value))) {
                settled.add(node);
                settledText.set(node, result);
            }
            if (result !== value) node.data = result;
        } else if (node.nodeType === 1 && canTraverse(node)) {
            for (const key of attributes) {
                if (node.hasAttribute(key)) translateAttribute(node, key);
            }
            if (node.firstChild && !['input', 'textarea'].includes(node.localName)) {
                traversal.push({ parent: node, next: node.firstChild });
            }
        }
    }

    function translateAttribute(element, key) {
        const value = element.getAttribute(key);
        if (value === null || !canTranslateAttribute(element, key, value)) return;
        let last = translatedAttrs.get(element);
        if (last?.[key] === value) return;
        const result = scopedAttribute(element, key, value) ?? settingsText(element, value) ?? translate(value);
        if (result !== value) {
            if (!last) translatedAttrs.set(element, last = Object.create(null));
            last[key] = result;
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
                    if (child.parentNode === frame.parent) visit(child);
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

    const observer = new win.MutationObserver(records => {
        if (stopped) return;
        if (initial) hideFirstPaint();
        for (const record of records) {
            if (record.type === 'attributes') {
                const { target, attributeName } = record;
                if (attributes.includes(attributeName)) {
                    if (!pendingAttrs.has(target)) pendingAttrs.set(target, new Set());
                    pendingAttrs.get(target).add(attributeName);
                } else if (target.closest('.agy-select-trigger') === target && target.closest(settingsRoot)) {
                    // The popup can mount before Base UI links it to the trigger.
                    const id = target.getAttribute('aria-controls');
                    const listbox = id && doc.getElementById(id);
                    if (listbox?.closest('[data-select-popup]')) enqueue(listbox);
                }
            } else if (record.type === 'characterData') {
                enqueue(record.target);
            } else if (record.type === 'childList') {
                for (const node of record.addedNodes) enqueue(node);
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

    try {
        revealTimer = win.setTimeout(reveal, REVEAL_MS);
        hideFirstPaint();
        // At preload time <html> may not exist yet. Start observing the Document
        // in either case, and let the parser's insertions enter the same queue.
        if (doc.documentElement) visit(doc.documentElement);
        observer.observe(doc, { subtree: true, childList: true, characterData: true,
            attributes: true, attributeFilter: [...attributes, ...selectionAttributes] });
        schedule();
    } catch (error) {
        reveal();
        observer.disconnect();
        throw error;
    }
    return {
        dispose() {
            stopped = true;
            observer.disconnect();
            if (yieldTimer !== undefined) win.clearTimeout(yieldTimer);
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
    function dispose() {
        if (disposed) return;
        disposed = true;
        active.delete(win);
        win.removeEventListener('pagehide', dispose);
        engine?.dispose?.();
    }
    win.addEventListener('pagehide', dispose, { once: true });
    return dispose;
}

module.exports = { isEligibleWindow, installZhCnPreload };
