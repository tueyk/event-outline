    // ==================== 6. 通用组件 ====================
    // 表单控件、确认条、轻提示：界面层与设置页共用，放这里免得两边各写一套

    // ---------- 表单控件 helper（2026-11-02 A2） ----------
    // 设置页与偏好区以前每家自己建 input/select、自己挂 change、自己 saveSettings，
    // 光 apiProfiles 的查找就复制了 13 遍。这里收成一组小函数：
    // 建控件、接事件、写回一次做完，调用处只描述「这个格子改什么」。
    // 只做「改完不重绘」这一类，需要整页重绘的少数项仍在调用处显式 renderPanel()。

    // 与 UI 层解耦的注册口：真正的实现由 ui.js 在加载时注册，避免 core 反向 import ui。
    let repaintHandler = null;
    function setRepaintHandler(fn) { repaintHandler = fn; }
    function repaintPage() { if (repaintHandler) repaintHandler(); }

    let invalidateSettingsEntriesHandler = null;
    function setInvalidateSettingsEntriesHandler(fn) { invalidateSettingsEntriesHandler = fn; }
    function invalidateSettingsEntries() {
        if (invalidateSettingsEntriesHandler) invalidateSettingsEntriesHandler();
    }

    let panelProvider = null;
    function setPanelProvider(fn) { panelProvider = fn; }
    function getPanel() { return panelProvider ? panelProvider() : null; }

    /** 输入框。onCommit 在 change（失焦或回车）时调用，返回 false 表示不写回 */
    function inputField(opt) {
        const o = opt || {};
        // 2026-11-10 重做（原改动在 11-09 因反引号事故随回退丢失）：
        // 需要填长文本的框要能自适应行高，否则手机上一屏只看得见开头几个字。
        // 走同一个构造器加个 multi 选项，而不是到处复制一份 textarea 逻辑——
        // 复制出去的每一份以后都要单独维护，这个项目已经吃过「同一份规格写两处然后分叉」的亏。
        const inp = o.multi
            ? el('textarea', 'eo-input eo-auto' + (o.cls ? ' ' + o.cls : ''))
            : el('input', 'eo-input' + (o.cls ? ' ' + o.cls : ''));
        if (!o.multi) inp.type = o.type || 'text';
        if (o.multi) {
            inp.rows = o.rows || 1;
            autoGrow(inp);
        }
        if (o.placeholder) inp.placeholder = o.placeholder;
        if (o.value !== undefined && o.value !== null) inp.value = String(o.value);
        if (o.width) inp.style.maxWidth = o.width;
        if (o.attrs) for (const k of Object.keys(o.attrs)) inp.setAttribute(k, o.attrs[k]);
        if (typeof o.onCommit === 'function') {
            const commit = () => {
                let v = inp.value;
                if (typeof o.normalize === 'function') v = o.normalize(v);
                if (v === false) return;
                o.onCommit(v);
            };
            inp.addEventListener('change', commit);
            if (o.commitOnInput) inp.addEventListener('input', commit);
        }
        return inp;
    }

    /**
     * 数字输入框：失焦时把内容规整到 min/max/step，并把规整后的值写回框里。
     * 空输入按原值处理，不把 0 写进设置——以前直接 Number('') 会得到 0，把用户填过的值抹掉。
     */
    function numberField(opt) {
        const o = opt || {};
        const inp = el('input', 'eo-input' + (o.cls ? ' ' + o.cls : ''));
        inp.type = 'number';
        if (o.placeholder) inp.placeholder = o.placeholder;
        if (o.value !== undefined && o.value !== null) inp.value = String(o.value);
        inp.step = o.step || 1;
        if (o.min !== undefined) inp.min = o.min;
        if (o.max !== undefined) inp.max = o.max;
        if (o.width) inp.style.maxWidth = o.width;
        inp.addEventListener('change', () => {
            const t = String(inp.value || '').trim();
            if (t === '') { inp.value = o.value === undefined ? '' : String(o.value); return; }
            let n = Number(t);
            if (!isFinite(n)) { inp.value = String(o.value === undefined ? '' : o.value); return; }
            if (o.min !== undefined && n < o.min) n = o.min;
            if (o.max !== undefined && n > o.max) n = o.max;
            if (o.step) n = Math.round(n / o.step) * o.step;
            n = Math.round(n);
            inp.value = String(n);
            if (typeof o.onCommit === 'function') o.onCommit(n);
        });
        return inp;
    }

    /** 下拉框。options 为 [[值, 显示文字], ...] */
    function selectField(opt) {
        const o = opt || {};
        const sel = el('select', 'eo-sel' + (o.cls ? ' ' + o.cls : ''));
        for (const [v, label] of (o.options || [])) {
            const op = el('option', null, label);
            op.value = String(v);
            sel.appendChild(op);
        }
        sel.value = o.value === undefined || o.value === null ? '' : String(o.value);
        if (typeof o.onChange === 'function') {
            sel.addEventListener('change', () => o.onChange(sel.value));
        }
        return sel;
    }

    /** 一行：标签 + 控件 + 可选说明（问号气泡或行内小字） */
    function formRow(label, control, opt) {
        const o = opt || {};
        const row = el('div', 'eo-row');
        if (label) {
            const lab = el('label', null, label);
            // 2026-12-13 危晓：必填项标红色星号，与提交申请单那排字段同一个写法。
            if (o.required) {
                const star = el('span', null, '*');
                star.style.color = 'var(--eo-danger)';
                star.style.marginLeft = '1px';
                lab.appendChild(star);
                lab.title = '必填';
            }
            row.appendChild(lab);
        }
        row.appendChild(control);
        if (o.help) attachHelp(row, o.help);
        if (o.hint) row.appendChild(el('span', 'eo-hint', o.hint));
        return row;
    }

    /** 在 apiProfiles 里按 id 找一套配置并改它。返回 false 表示没找到 */
    function updateProfile(id, mutate) {
        const t = (getSettings().apiProfiles || []).find(x => x.id === id);
        if (!t) return false;
        mutate(t);
        saveSettings();
        return true;
    }

    // ---------- 无障碍：让可点的块也能用键盘 ----------
    // 界面里很多可点的东西是 div（标签页、节点行），鼠标能用、键盘用不了。
    // 这里统一补三件事：可以 Tab 到、有 role、回车和空格等同点击。

    /** 把元素变成键盘可操作的可点块。role 默认 button，列表项可传 "tab" */
    function makeActivatable(node, role) {
        if (!node) return node;
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', role || 'button');
        node.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
                ev.preventDefault();
                ev.stopPropagation();
                node.click();
            }
        });
        return node;
    }

    /** 重画当前页（密钥改动后 p 快照过期，靠重绘重新取） */
    function reloadProfileKey() {
        repaintPage();
    }

    /**
     * 密钥掩码（2026-11-02）：设置页原本把完整密钥回填进密码框，
     * 打开设置页、点一下「显示密码」就能看到整串。这里只露头尾，中间打码。
     * 注意：掩码只用于回显，任何写盘路径都不许写这个值。
     */
    function maskKey(k) {
        const v = String(k || '');
        if (!v) return '';
        if (v.length <= 8) return '••••';
        return v.slice(0, 3) + '••••' + v.slice(-4);
    }

    // ---------- 导出一份文本/JSON 文件（2026-11-02：排障不用再截图手抄） ----------

    /**
     * 复制一段文字到剪贴板（2026-11-02）。
     * 优先 navigator.clipboard，权限被拒或页面不在安全上下文时退回 execCommand，
     * 两条都不成返回 false，由调用方提示用户手动选。
     */
    async function copyText(text) {
        const v = String(text == null ? '' : text);
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(v);
                return true;
            }
        } catch (e) { /* 落到下面的兜底 */ }
        try {
            const ta = document.createElement('textarea');
            ta.value = v;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return !!ok;
        } catch (e) {
            return false;
        }
    }

    /** 文件名里的时间戳：20261102-1219，本地时间，排序即时间顺序 */
    function fileStamp(d) {
        const t = d || new Date();
        const p = (n) => String(n).padStart(2, '0');
        return `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}`;
    }
    function downloadText(filename, text, mime) {
        try {
            const blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 0);
            return true;
        } catch (e) {
            warn('导出失败', e);
            return false;
        }
    }

    // ---------- 确认条与轻提示（2026-11-02 起替代原生 confirm / alert） ----------

    // 正在等的那次模型请求：放弃等待时 abort 掉，并让界面立刻解除忙碌态
    let pendingRequest = S.pendingRequest; // 引用指向 S，值统一存 S

    // 生成页三个偏好折叠组里哪些是展开的（2026-11-02）
    // 以前每组固定 open = false：开新事件要展开三次才能看全，点一下别的又折回去。
    const openPrefGroups = new Set();

    // 设置页各节的折叠状态（2026-11-04 危晓要求：难度档位、事件类型加折叠）
    // 记在模块里而不是 DOM 上，重绘设置页后还能保持用户上次开合的样子。
    // 默认都折起来：这两节的说明文字很长，展开着会把整页撑得像一份说明书
    const openSetSections = new Set();

    /**
     * 把一段设置内容包进可折叠的 details 里。
     * 统一走这里的好处：折叠壳、标题、展开状态三处的写法只有一份，
     * 以后再加可折叠的节不用各抄一遍（抄多了必然出现有的记住状态、有的不记）。
     * @param {HTMLElement} page 目标容器
     * @param {string} name 节名，也是折叠状态的键，必须唯一
     * @param {string} title 折叠条上显示的文字
     * @param {string} [hint] 折叠条右侧的一行小字，用来在折着的时候也能看出里面是什么
     */
    function appendCollapsibleSection(page, name, title, hint) {
        const box = el('details', 'eo-setsec');
        box.open = openSetSections.has(name);
        box.addEventListener('toggle', () => {
            if (box.open) openSetSections.add(name); else openSetSections.delete(name);
        });
        const sum = el('summary', 'eo-setsec-sum');
        sum.appendChild(el('span', 'eo-setsec-title', title));
        if (hint) sum.appendChild(el('span', 'eo-hint eo-setsec-hint', hint));
        box.appendChild(sum);
        page.appendChild(box);
        return box;
    }

    /**
     * 按程序设定折叠块的展开状态，并且**同步记进 openSetSections**。
     *
     * 2026-12-11 修：直接写 `box.open = true` 只改了当前这一个 DOM，状态集里没有这个 name，
     * 下一次重绘 appendCollapsibleSection 又按集合把它设回 false——表现就是
     * 「取消一个小条，整个大类自己折上了」。凡是要在代码里控制展开的，都走这个函数。
     */
    function setSectionOpen(box, name, open) {
        if (!box) return box;
        box.open = !!open;
        if (open) openSetSections.add(name); else openSetSections.delete(name);
        return box;
    }

    // ---------- 重绘时的滚动与焦点保持（2026-11-02 C1 止血版） ----------
    // 整页重绘会把 #eo_body 整个清空重建，浏览器随之把滚动位置归零、焦点丢到 body。
    // 这里在重绘前记下「滚到哪」「焦点在哪个关键元素、光标在第几个字」，重绘后按稳定 key 找回来。
    // 输入框的值另存一份：重绘后新框是空的，不补回去等于把用户正在打的东西抹了。

    /** 给控件挂一个稳定 key，重绘后靠它认回同一个控件 */
    function markKey(node, key) {
        if (node && key) node.dataset.eoKey = String(key);
        return node;
    }

    /** 记下当前快照：滚动位置、焦点元素、光标位置、各输入框的值、展开着的折叠块 */
    function captureView() {
        const body = S.panelEl && S.panelEl.querySelector('#eo_body');
        if (!body) return null;
        // 滚动的是 #eo_body（面板 fixed 全屏），不是窗口
        const out = { scrollTop: body.scrollTop || 0, scrollY: window.scrollY || window.pageYOffset || 0, focus: null, inputs: {}, details: [] };
        const act = document.activeElement;
        if (act && body.contains(act)) {
            const key = act.dataset && act.dataset.eoKey;
            if (key) {
                out.focus = {
                    key,
                    start: typeof act.selectionStart === 'number' ? act.selectionStart : null,
                    end: typeof act.selectionEnd === 'number' ? act.selectionEnd : null,
                    scrollTop: typeof act.scrollTop === 'number' ? act.scrollTop : 0,
                };
            }
        }
        for (const node of body.querySelectorAll('[data-eo-key]')) {
            const key = node.dataset.eoKey;
            const tag = node.tagName;
            if (tag === 'INPUT') {
                out.inputs[key] = node.type === 'checkbox' ? !!node.checked : node.value;
            } else if (tag === 'SELECT' || tag === 'TEXTAREA') {
                out.inputs[key] = node.value;
            } else if (tag === 'DETAILS') {
                if (node.open) out.details.push(key);
            }
        }
        return out;
    }

    /** 把快照找回来。滚动用两帧：内容刚重建，第一帧的布局还不一定算完 */
    function restoreView(snap) {
        const body = S.panelEl && S.panelEl.querySelector('#eo_body');
        if (!body || !snap) return;
        for (const [key, val] of Object.entries(snap.inputs || {})) {
            const node = body.querySelector('[data-eo-key="' + cssEscape(key) + '"]');
            if (!node) continue;
            if (node.type === 'checkbox') node.checked = !!val;
            else if (node.value !== val) node.value = val;
        }
        for (const key of snap.details || []) {
            const node = body.querySelector('[data-eo-key="' + cssEscape(key) + '"]');
            if (node) node.open = true;
        }
        if (snap.focus) {
            const node = body.querySelector('[data-eo-key="' + cssEscape(snap.focus.key) + '"]');
            if (node) {
                try { node.focus({ preventScroll: true }); } catch (e) { try { node.focus(); } catch (e2) { /* 忽略 */ } }
                try {
                    if (snap.focus.start != null && node.setSelectionRange) {
                        node.setSelectionRange(snap.focus.start, snap.focus.end == null ? snap.focus.start : snap.focus.end);
                    }
                } catch (e) { /* 密码框等不支持，忽略 */ }
                if (node.scrollTop !== undefined && snap.focus.scrollTop) node.scrollTop = snap.focus.scrollTop;
            }
        }
        const st = snap.scrollTop || 0;
        if (st > 0) {
            body.scrollTop = st;
            requestAnimationFrame(() => { if (body.isConnected) body.scrollTop = st; });
        }
    }

    /** CSS 属性选择器里 key 的转义：key 都是我们自己写的字母数字与短横，保险起见转一下引号与反斜杠 */
    function cssEscape(key) {
        return String(key).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    }

    /**
     * 放弃当前这一步（界面上的「放弃等待」按钮调）。
     *
     * 2026-12-08 危晓：原来它只认 S.pendingRequest（模型请求），
     * 于是读取世界书、读取楼层这些耗时步骤点了没反应。
     * 现在分两条路：
     *   ① 有模型请求在等 → 按原来的方式 abort 掉；
     *   ② 没有请求、但有流程在跑 → 立一个「放弃」信号，各步骤的检查点看到它就抛错退出。
     * 读世界书这类逐本读的步骤在每本之间看信号，读取楼层在循环里看信号，
     * 所以点了之后会在最近的一个检查点停下，而不是等它整段跑完。
     * 同步的大计算（例如一次性遍历几万条消息）没法从外部打断，
     * 那种情况只能等它跑到下一个检查点。
     *
     * @returns {boolean} 有没有拦下什么
     */
    function abortPendingRequest() {
        // ① 模型请求：abort 后 fetch 抛 AbortError，外层 giveUp 让它收尾
        const p = S.pendingRequest;
        // ② 流程中断信号：不管有没有请求在等，都先立起来，
        // 这样「请求刚被 abort、流程还要继续走几步才停」时也能及时退出。
        try { S.abortReason = 'user'; } catch (e) { /* 忽略 */ }
        try { S.abortFlow = true; } catch (e) { /* 忽略 */ }
        if (!p) return false;
        S.pendingRequest = null;
        // 先标来源再 abort。abort 会同步把 fetch 打回 catch，
        // 标记晚一步写就赶不上，提示又会变成「等了 N 秒」。
        try { if (p.controller) p.controller.abort(); } catch (e) { /* 老浏览器没有 abort，忽略 */ }
        p.giveUp();
        return true;
    }

    /**
     * 检查点：流程还在该继续吗。（2026-12-08）
     *
     * 每个耗时步骤前后各调一次。用户点了「放弃等待」，这里抛错，
     * 异常一路冒到生成流程的 catch，界面据此收尾。
     *
     * 2026-12-08 危晓：原来不管停在哪一步，一律抛「已放弃等待模型返回」——
     * 在读取世界书时点中断，也显示「已放弃等待模型返回」，读者看不出是停在哪一步。
     * 现在每一步把自己的名字传进来，提示写成「已放弃等待：<停在哪一步>」。
     * 不传就退回泛指的「已放弃等待」。
     *
     * @param {string} at 停在哪一步（例如「读取世界书」「组装最终 prompt」）
     */
    function checkAbort(at) {
        if (!S.abortFlow) return;
        const where = String(at || '').trim();
        throw new Error(where ? `已放弃等待：${where}` : '已放弃等待');
    }

    /** 开始一段可中断的流程前调用，清掉上一轮残留的信号 */
    function beginAbortableFlow() {
        try { S.abortFlow = false; } catch (e) { /* 忽略 */ }
    }

    // 同一时刻只允许一条待确认；新的请求直接把旧的判为取消
    let pendingConfirm = S.pendingConfirm; // 引用指向 S，值统一存 S

    /** 收起确认条。ok 为真表示点了确定，否则按取消处理 */
    function settleConfirm(ok) {
        const p = S.pendingConfirm;
        if (!p) return;
        S.pendingConfirm = null;
        const bar = S.panelEl && S.panelEl.querySelector('#eo_confirmbar');
        if (bar) bar.classList.toggle('eo-confirmbar-open', false);
        document.removeEventListener('keydown', p.onKey, true);
        p.resolve(!!ok);
    }

    /**
     * 面板内确认条，返回 Promise<boolean>。
     * 以前用原生 confirm：手机上阻塞整个页面、样式与面板脱节、长文案会被截断。
     * 现在挂在面板标题栏下方，不阻塞渲染，Enter 确认、Esc 取消。
     */
    function askConfirm(text, opt) {
        const o = opt || {};
        if (S.pendingConfirm) settleConfirm(false);
        const p = getPanel();
        if (!p) return Promise.resolve(false);
        const bar = p.querySelector('#eo_confirmbar');
        const txt = p.querySelector('#eo_confirm_text');
        const okBtn = p.querySelector('#eo_confirm_ok');
        const cancelBtn = p.querySelector('#eo_confirm_cancel');
        if (!bar || !txt || !okBtn || !cancelBtn) return Promise.resolve(false);

        txt.textContent = String(text || '确定继续？');
        okBtn.textContent = o.okText || '确定';
        cancelBtn.textContent = o.cancelText || '取消';
        okBtn.className = 'eo-btn ' + (o.danger === false ? 'eo-primary' : 'eo-btn-danger');

        return new Promise((resolve) => {
            const onKey = (ev) => {
                if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); settleConfirm(true); }
                else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); settleConfirm(false); }
            };
            okBtn.onclick = () => settleConfirm(true);
            cancelBtn.onclick = () => settleConfirm(false);
            S.pendingConfirm = { resolve, onKey };
            // 用捕获阶段拦，避免面板里其他 keydown 监听先吃掉 Esc
            document.addEventListener('keydown', onKey, true);
            bar.classList.add('eo-confirmbar-open');
            // 让用户一眼看到这次要确认什么，不用自己往上翻
            if (bar.scrollIntoView) {
                try { bar.scrollIntoView({ block: 'nearest' }); } catch (e) { /* 老浏览器忽略 */ }
            }
            okBtn.focus({ preventScroll: true });
        });
    }

    /** 右下角轻提示，替代原生 alert。bad 为真时红色、停留更久 */
    function toast(msg, opt) {
        const o = opt || {};
        const p = getPanel();
        if (!p) return;
        const box = p.querySelector('#eo_toasts');
        if (!box) return;
        const t = el('div', 'eo-toast' + (o.bad ? ' eo-toast-bad' : ''), String(msg || ''));
        box.appendChild(t);
        // 超过 4 条时挤掉最早的，避免堆满屏幕
        while (box.children.length > 4) box.removeChild(box.firstChild);
        requestAnimationFrame(() => t.classList.add('eo-toast-in'));
        // 提示可以指定显示时长（比如首次说明要让人看完），没给就按级别取默认
        const ms = o.ms || (o.bad ? 6000 : 3000);
        setTimeout(() => {
            t.classList.remove('eo-toast-in');
            setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, 220);
        }, ms);
    }

    let busy = S.busy; // 引用指向 S，值统一存 S
    /**
     * 令牌 → 人话（2026-11-10 批 3 第 18 项）。
     * 忙碌时用户看到「正在生成大纲」是够的，但多条流程互相避让时要能说清是谁占着，
     * 日志里写「inventoryOwner」这种东西没人看得懂。
     */
    const BUSY_OWNER_LABEL = {
        'gen': '生成大纲',
        'gen-chain': '逐条生成事件',
        'adopt': '采用事件',
        'inv': '盘点',
        'inv-auto': '自动盘点',
        'inv-manual': '手动盘点',
        'npc-activity': '更新 NPC 动向',
        'npc-activity-auto': '自动更新 NPC 动向',
        'npc-activity-undo': '撤销 NPC 动向更新',
        'npc-edit': '保存 NPC 修改',
        'close': '废弃/完结',
    };
    function ownerLabel(owner) {
        return BUSY_OWNER_LABEL[owner] || String(owner || '另一个操作');
    }
    /**
     * 纯本地操作的占用者：写/删世界书条目、改状态、清历史，全程不发模型请求。
     * 这几步不该显示「放弃等待」——没有请求可打断，按钮点了什么也停不下来（2026-11-14 危晓反馈）。
     * 新加的 owner 默认仍显示按钮，只有确实纯本地的才往这里加，别把它们混成一团。
     */
    const LOCAL_ONLY_OWNERS = new Set(['adopt', 'close', 'npc-activity-undo', 'npc-edit']);

    // 忙碌提示文案随操作变：废弃/完结是本地操作，不该显示「正在请求模型」
    let busyText = S.busyText; // 引用指向 S，值统一存 S

    /**
     * 切换忙碌状态。
     * @param on 是否忙碌
     * @param keepProgress 结束时是否保留进度列表（生成/盘点用）
     * @param text 忙碌提示文案。不传就沿用上一次的，避免文案互相覆盖
     * @param owner 占用者标识（2026-11-10 批 3 第 18 项）。
     *        解锁时只有持有者放得开：别人调 setBusy(false) 会被忽略，
     *        免得自动盘点跑完把手动盘点的提示条收掉。不传 owner 的老调用一律当作持有者，
     *        行为与改前一致，不会因为漏传就把锁死住。
     */
    function setBusy(on, keepProgress, text, owner) {
        const who = owner || null;
        if (!on && S.busy) {
            // 解锁时认持有者：记着别人名字的不放。
            // 2026-11-22：这条从 debug 改成 warn——一旦误判，S.busy 就永远为真，
            // 生成按钮会一直灰着「正在生成」且点了没反应，而默认设置下 debug 不进日志，
            // 事后完全查不到是谁占着锁。
            if (S.busyOwner && who && S.busyOwner !== who) {
                warn(`忽略 ${who} 的解锁：当前忙碌由 ${S.busyOwner} 占着（出现此行说明有流程未释放锁）`);
                return;
            }
        }
        S.busy = on;
        S.busyOwner = on ? (who || S.busyOwner) : null;
        if (text) S.busyText = text;
        if (S.panelEl) {
            const b = S.panelEl.querySelector('#eo_busy');
            if (b) {
                // 忙碌条上只放文字和一个「放弃等待」按钮：请求挂住时这是唯一出路，
                // 以前只能刷新整个页面。按钮点了之后走 abortPendingRequest，busy 随之解除
                b.innerHTML = '';
                b.appendChild(document.createTextNode(text || S.busyText || '处理中…'));
                // 2026-11-14 危晓反馈：采用和废弃时点「放弃等待」没有反应。
                // 根因不是按钮坏了——那两步是纯本地操作（写/删世界书条目），根本不发模型请求，
                // S.pendingRequest 是空的，点下去只能弹一句「没有可打断的请求」。
                // 界面上给一个按了不会拦下任何东西的按钮本身就是错：它承诺了做不到的事。
                // 所以本地操作干脆不显示这个按钮，而不是留着它骗人。
                if (on && !LOCAL_ONLY_OWNERS.has(who || S.busyOwner || '')) {
                    const giveUp = el('span', 'eo-giveup', '放弃等待');
                    giveUp.addEventListener('click', (ev) => {
                        ev.preventDefault();
                        ev.stopPropagation();
                        // 2026-12-08 危晓：现在连非模型步骤也能停（abortPendingRequest 会立中断信号），
                        // 所以「返回 false」只说明当前没有请求在等，不代表流程不会停——
                        // 只有确实没有任何流程在跑时才提示「没有可中断的东西」。
                        const hadRequest = abortPendingRequest();
                        if (hadRequest) {
                            log('已放弃等待模型返回');
                        } else if (S.busy) {
                            // 有流程在跑、只是这一刻没在等模型：信号已立，下一个检查点会停
                            log('已放弃等待，当前步骤结束后停止');
                        } else {
                            toast('当前没有正在进行的操作');
                        }
                    });
                    b.appendChild(giveUp);
                }
                b.style.display = on ? 'block' : 'none';
            }
        }
        if (!on && !keepProgress) {
            resetProgress();
        } else if (!on && keepProgress) {
            // 跑完了：停掉计时器，保留进度列表让人看清各步耗时，几秒后变淡
            // 2026-12-15：记下结束时刻，后续任何重绘都按这个时刻算耗时，不再跟着 Date.now() 继续走。
            if (S.progress.startedAt && !S.progress.endedAt) S.progress.endedAt = Date.now();
            if (S.progress.timer) { clearInterval(S.progress.timer); S.progress.timer = null; }
            const box = S.panelEl && S.panelEl.querySelector('#eo_progress');
            if (box) {
                const t = box.querySelector('.eo-progress-timer');
                if (t) t.textContent = `共用时 ${Math.floor((Date.now() - S.progress.startedAt) / 1000)} 秒`;
            }
        }
    }
    // ---------- 生成进度 ----------
    // 生成一次大纲要跑好几步（读世界书、读纪要、拉楼层、请模型、解析），
    // 每步耗时从几毫秒到几十秒不等，只显示「生成中」用户无法判断卡没卡死。
    let progress = S.progress; // 引用指向 S，值统一存 S

    function resetProgress() {
        S.progress.steps = [];
        S.progress.startedAt = 0;
        S.progress.endedAt = 0;
        // 2026-12-14：归属页签一并清掉，免得上一轮的标记顶到下一轮
        S.progress.ownerTab = '';
        S.progress.ownerMode = '';
        S.progress.hostKey = '';
        if (S.progress.timer) { clearInterval(S.progress.timer); S.progress.timer = null; }
        // 2026-12-14：把界面上那个节点也摘掉。原来只清数据不清 DOM，
        // 下一轮重新渲染时会再挂一份，屏幕上就出现两条进度。
        if (S.panelEl) {
            const stray = S.panelEl.querySelector('#eo_progress');
            if (stray && stray.parentNode) stray.parentNode.removeChild(stray);
        }
    }

    /** 开始一次带进度的操作，返回 step 函数；hostKey 用于同一模式内多个锚点的场景（事件链） */
    function startProgress(title, hostKey) {
        resetProgress();
        S.progress.startedAt = Date.now();
        S.progress.endedAt = 0;
        S.progress.title = title;
        S.progress.hostKey = String(hostKey || '');
        // 2026-12-14：记下这一轮进度是哪一页发起的。renderProgress 只往这一页挂，
        // 别的页面渲染时不显示——否则换模式/重绘时进度条会被别的页面抢走，看起来多处同时在跑。
        S.progress.ownerTab = S.activeTab || '';
        // 2026-12-16：生成页下分单事件/事件链/场景/任务/NPC 五个子模式，共用 gen 页签。
        // 再记一次发起时的子模式；切到别的子模式时进度条不跟过去，更不会落到面板顶部。
        S.progress.ownerMode = S.activeTab === 'gen'
            ? String((S.draftPrefs && S.draftPrefs.__genMode) || 'single')
            : '';
        renderProgress();
        // 每秒刷新一次耗时，让用户看到时间在走
        S.progress.timer = setInterval(() => {
            if (S.progress.endedAt || !S.busy) {
                if (S.progress.timer) { clearInterval(S.progress.timer); S.progress.timer = null; }
                return;
            }
            const box = S.panelEl && S.panelEl.querySelector('#eo_progress');
            if (!box) return;
            const sec = S.progress.startedAt ? Math.floor((Date.now() - S.progress.startedAt) / 1000) : 0;
            const el2 = box.querySelector('.eo-progress-timer');
            if (el2) el2.textContent = `已用时 ${sec} 秒`;
        }, 1000);
        return step;
    }

    /** 推进到某一步。done=true 表示该步完成，否则标记为进行中 */
    function step(text, done) {
        const last = S.progress.steps[S.progress.steps.length - 1];
        if (last && !last.done) {
            last.done = true;
            last.ms = Date.now() - last.at;
        }
        if (text) S.progress.steps.push({ text, at: Date.now(), done: !!done });
        renderProgress();
    }

    /** 把当前进行中的那一步标成失败，并保留列表让人看是卡在哪（2026-11-02） */
    function failProgress(reason) {
        const last = S.progress.steps[S.progress.steps.length - 1];
        if (last && !last.done && !last.failed) {
            last.failed = true;
            last.ms = Date.now() - last.at;
            // 2026-12-08 危晓：原来无条件在末尾缀「：原因」。放弃等待与超时这两种，
            // 原因本身就是一句完整的话，而上一步的文本也可能是同一句——
            // 拼出来就成了「已放弃等待模型返回：已放弃等待模型返回」。
            // 原因与上一步文本相同时不重复写；两者是同一件事时只保留原因。
            if (reason) {
                const r = String(reason).trim();
                const t = String(last.text || '').trim();
                if (!r) { /* 没有原因，保持原样 */ }
                else if (!t) last.text = r;
                else if (t === r) { /* 完全相同，保留一份 */ }
                else if (t.indexOf(r) >= 0) { /* 上一步已经包含了这句，不再追加 */ }
                else if (r.indexOf(t) >= 0) last.text = r;
                else last.text = t + '：' + r;
            }
        }
        renderProgress();
    }

    function renderProgress() {
        if (!S.panelEl) return;
        // 2026-12-14 修：进度条只挂在**发起这次操作的那一页**。
        //
        // 原来的毛病：`#eo_progress` 只有一个节点，而各页渲染末尾都会调 renderProgress()，
        // 每次调用都把这个节点「搬」到自己页面的锚点下——于是哪里有锚点、哪里就显示，
        // 换模式或重绘时上一页的进度条被后面的页面抢走，表现为「多个页面同时显示进度」。
        //
        // 现在按 S.progressOwner 认页：它是发起操作的页签键（gen / inv / npcp …），
        // 只有当前页签与它相同才挂；其余页面渲染时一律不显示进度条。
        const ownerTab = S.progress.ownerTab || '';
        const activeTab = S.activeTab || '';
        if (ownerTab && activeTab && ownerTab !== activeTab) {

            // 不是这一页发起的：把可能残留在本页的进度条摘掉（不销毁节点，可能还在原页上用）
            const stray = S.panelEl.querySelector('#eo_progress');
            if (stray && stray.parentNode) stray.parentNode.removeChild(stray);
            return;
        }
        const ownerMode = S.progress.ownerMode || '';
        const activeMode = activeTab === 'gen'
            ? String((S.draftPrefs && S.draftPrefs.__genMode) || 'single')
            : '';
        if (ownerTab === 'gen' && ownerMode && activeMode !== ownerMode) {
            // 生成页的另一个子模式（例如 NPC 还在生成时切到任务编辑）不是发起页：
            // 摘掉残留节点并返回，等切回发起子模式时再挂回它自己的进度锚点。
            const stray = S.panelEl.querySelector('#eo_progress');
            if (stray && stray.parentNode) stray.parentNode.removeChild(stray);
            return;
        }
        // 进度条挂在操作按钮下方：优先按 hostKey 找专属锚点；没有指定时才用默认锚点。
        const hostKey = S.progress.hostKey || '';
        const host = S.panelEl.querySelector(hostKey
            ? '[data-progress-host="' + hostKey + '"]'
            : '#eo_progress_host');
        if (hostKey && !host) {
            // 指定的锚点还没渲染出来（例如事件链页先渲染骨架按钮、后渲染节点预览）：
            // 先摘掉旧节点等锚点出现，绝不临时挂到面板顶部。
            const stray = S.panelEl.querySelector('#eo_progress');
            if (stray && stray.parentNode) stray.parentNode.removeChild(stray);
            return;
        }
        // 2026-12-14：只在**本面板**里找那个节点。
        // 原来用 document.getElementById，页面重建后可能拿到已经脱离文档的旧节点，
        // 于是新节点又建一个，屏幕上出现两条进度——这是「多处同时显示」的另一半原因。
        let box = S.panelEl.querySelector('#eo_progress');
        if (!box) {
            box = document.createElement('div');
            box.id = 'eo_progress';
            box.className = 'eo-progress';
        }
        if (host) {
            if (box.parentNode !== host) host.appendChild(box);
        } else {
            // 2026-12-08 危晓报：生成链骨架时没有进度条。
            // 根因是这里取了 busyEl 却判断 S.busyEl——后者全仓从来没被赋值过，
            // 所以只要当前页没有 #eo_progress_host 锚点，进度条就插不进 DOM，
            // 一步一步都写了却永远不显示。单事件页有锚点，一直没暴露。
            const bodyEl = S.panelEl.querySelector('#eo_body');
            const busyEl = S.panelEl.querySelector('#eo_busy');
            if (busyEl && busyEl.parentNode) {
                if (box.parentNode !== busyEl.parentNode) busyEl.parentNode.insertBefore(box, busyEl);
            } else if (bodyEl && box.parentNode !== bodyEl) {
                bodyEl.appendChild(box);
            }
        }
        // 2026-12-14 NPC 页：进度条可折叠。
        // 该页的步骤条目最多（分批检索时一批两行），整块高度会顶掉下面的结果，
        // 所以给一个 <details>：检索开始自动展开、结束自动折叠（状态放 S.npcProgressOpen），
        // 摘要行常显标题、已用时与进行中的那一步，折起来也知道进度到了哪里。
        // 其余页面（单事件、事件链、盘点）没有这个开关，走的仍是原来的整块渲染。
        const collapsible = S.activeTab === 'npcp';
        if (collapsible) {
            box.innerHTML = '';
            const det = document.createElement('details');
            det.className = 'eo-progress-box';
            det.open = !!S.npcProgressOpen;
            det.addEventListener('toggle', () => {
                // 用户手动开合后以手动为准，下一轮检索开始时再自动展开
                S.npcProgressOpen = !!det.open;
            });
            const sum = document.createElement('summary');
            sum.className = 'eo-progress-sum';
            const st2 = S.progress.steps || [];
            const running = st2.find(s => !s.done && !s.failed);
            const lastDone = st2.filter(s => s.done).slice(-1)[0];
            // 计时兜底同 buildProgressHtml：没有起点（startedAt=0）时按 0 起算
            const endAt = S.progress.endedAt || Date.now();
            const sec = S.progress.startedAt ? Math.floor((endAt - S.progress.startedAt) / 1000) : 0;
            const timing = S.progress.endedAt ? '共用时' : '已用时';
            sum.textContent = (S.progress.title || '进度') + '　' + timing + ' ' + sec + ' 秒'
                + (running ? '　' + running.text : (lastDone ? '　' + lastDone.text : ''));
            det.appendChild(sum);
            const inner = document.createElement('div');
            inner.className = 'eo-progress-inner';
            // 折叠摘要已经显示标题与耗时，展开后的内部只列步骤，避免同一行标题出现两遍。
            inner.innerHTML = buildProgressHtml(true);
            det.appendChild(inner);
            box.appendChild(det);
            box.style.display = S.progress.steps.length ? 'block' : 'none';
            return;
        }
        box.innerHTML = buildProgressHtml();
        box.style.display = S.progress.steps.length ? 'block' : 'none';
    }

    function buildProgressHtml(rowsOnly) {
        // 2026-11-27：没有走 startProgress 就直接 step 的流程（例如采用整条链），
        // startedAt 还是 0，按 (now - 0) 算会显示成「已用时 1795766665 秒」。没有起点就从 0 起算。
        const endAt = S.progress.endedAt || Date.now();
        const sec = S.progress.startedAt ? Math.floor((endAt - S.progress.startedAt) / 1000) : 0;
        const timing = S.progress.endedAt ? '共用时' : '已用时';
        const rows = S.progress.steps.map((s) => {
            // 失败那一步单独标红（2026-11-02）：以前失败后就停在 ⋯ 或灰着，看不出卡在哪
            if (s.failed) {
                return `<div class="eo-progress-row eo-progress-failed">`
                    + `<span class="eo-progress-mark">✕</span>${escapeHtml(s.text)}</div>`;
            }
            const mark = s.done ? '✓' : '⋯';
            const cost = s.done && s.ms != null ? `　${(s.ms / 1000).toFixed(1)} 秒` : '';
            return `<div class="eo-progress-row${s.done ? ' eo-progress-done' : ''}">`
                + `<span class="eo-progress-mark">${mark}</span>${escapeHtml(s.text)}${cost}</div>`;
        }).join('');
        if (rowsOnly) return rows;
        return `<div class="eo-progress-head">${escapeHtml(S.progress.title || '处理中')}`
            + `　<span class="eo-progress-timer">${timing} ${sec} 秒</span></div>${rows}`;
    }
    function el(tag, cls, text) {
        const d = document.createElement(tag);
        if (cls) d.className = cls;
        if (text !== undefined) d.textContent = text;
        return d;
    }
        function autoGrow(ta) {
        const fit = () => {
            try {
                ta.style.height = 'auto';
                // 2026-11-24 危晓报「只有一行内容也能滑动、右沿有滚动条」：
                // scrollHeight 不含 border，而 .eo-auto / .eo-textarea 都是 border-box，
                // 直接拿 scrollHeight 当 height，内容区就少了上下边框那 2px，
                // 差这一点点浏览器立刻给一条竖向滚动条。把边框高度补回去。
                const borderH = Math.max(0, ta.offsetHeight - ta.clientHeight);
                const h = ta.scrollHeight + borderH;
                if (h) ta.style.height = h + 'px';
                return h;
            } catch (e) {
                // 取不到高度就保持默认，不影响输入
                return 0;
            }
        };
        // 2026-11-10：原来只算一帧。但元素刚创建时还没插进 DOM、或落在收起的折叠块里，
        // 这时 scrollHeight 是 0，高度永远停在默认值，手机上照样只看得到开头几个字。
        // 所以算不出高度就往后补算，最多 10 帧，算到非零为止就收手。
        let tries = 0;
        const fitWhenReady = () => {
            if (fit() > 0) return;
            if (tries++ < 10 && typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(fitWhenReady);
            }
        };
        ta.addEventListener('input', fit);
        // 面板刚插进 DOM 时宽度还没定，算出来的高度不准，等一帧再算
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fitWhenReady);
        else setTimeout(fitWhenReady, 0);
        return ta;
    }
    function closeAllTips() {
        for (const tip of document.querySelectorAll('.eo-tip')) tip.remove();
        for (const on of document.querySelectorAll('.eo-help-on')) on.classList.remove('eo-help-on');
        document.removeEventListener('click', onDocClickClose, true);
        document.removeEventListener('keydown', onEscClose, true);
    }
    function onDocClickClose(ev) {
        // 点问号本身不在这里处理，交给它自己的 click，
        // 否则同一个点击会先关再开，看起来像没反应
        if (ev.target && ev.target.closest && ev.target.closest('.eo-help')) return;
        closeAllTips();
    }
    function onEscClose(ev) {
        if (ev.key === 'Escape') closeAllTips();
    }
    function attachHelp(host, text, inline) {
        const h = el('span', inline ? 'eo-help eo-help-inline' : 'eo-help', '?');
        h.title = text;
        // 2026-11-19 修：气泡挂回去一次——点了别的问号之后 closeAllTips 会把旧的摘掉，
        // 这里按当前是否亮着取状态，重开时再把监听挂回去
        h.addEventListener('click', (e) => {
            // 动手之前先拦：说明气泡挂在 <summary> 里时，这一次点击会顺带
            // 切换折叠块的 open，点个问号整段自己收起（2026-11-19 危晓报的）；
            // 另外先看状态再关——closeAllTips 会摘掉 eo-help-on，
            // 原来的顺序让「再点一次收起」永远不生效。
            e.preventDefault();
            e.stopPropagation();
            const wasOn = h.classList.contains('eo-help-on');
            closeAllTips();
            if (wasOn) return;
            h.classList.add('eo-help-on');
            const tip = el('div', 'eo-tip');
            tip.textContent = text;
            h.appendChild(tip);
            // 延到下一轮再加监听，否则本次点击会立刻把它自己关掉。
            // 捕获阶段挂，点面板任意位置都能收到
            setTimeout(() => {
                document.addEventListener('click', onDocClickClose, true);
                document.addEventListener('keydown', onEscClose, true);
            }, 0);
        });
        host.appendChild(h);
        return h;
    }
    function discardPendingEdit() {
        S.editingDraftId = null;
        S.draftEditBuf = null;
        S.draftEditIssues = null;
        S.pendingDraftEditDirty = false;
    }
import {
  S,
  getSettings,
  log,
  saveSettings,
  warn,
} from './base.js';
import {
  escapeHtml,
} from './format.js';
export {
  BUSY_OWNER_LABEL,
  LOCAL_ONLY_OWNERS,
  abortPendingRequest,
  appendCollapsibleSection,
  askConfirm,
  attachHelp,
  autoGrow,
  beginAbortableFlow,
  buildProgressHtml,
  busy,
  busyText,
  captureView,
  checkAbort,
  closeAllTips,
  copyText,
  cssEscape,
  discardPendingEdit,
  downloadText,
  el,
  failProgress,
  fileStamp,
  formRow,
  getPanel,
  inputField,
  invalidateSettingsEntries,
  invalidateSettingsEntriesHandler,
  makeActivatable,
  markKey,
  maskKey,
  numberField,
  onDocClickClose,
  onEscClose,
  openPrefGroups,
  openSetSections,
  ownerLabel,
  panelProvider,
  pendingConfirm,
  pendingRequest,
  progress,
  reloadProfileKey,
  renderProgress,
  repaintHandler,
  repaintPage,
  resetProgress,
  restoreView,
  selectField,
  setBusy,
  setInvalidateSettingsEntriesHandler,
  setPanelProvider,
  setRepaintHandler,
  setSectionOpen,
  settleConfirm,
  startProgress,
  step,
  toast,
  updateProfile,
};
