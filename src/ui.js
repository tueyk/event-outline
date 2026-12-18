    // ==================== 11. 界面 ====================
    /** 建一个元素：标签、类名、文字。全文件都在用 */

    /**
     * 多行自适应输入框（2026-11-09 危晓：手机上一眼看完文字，不要只看得到开头几个字）。
     *
     * 为什么用 textarea 而不是 input：input 是单行框，内容超出只能横向滚动，
     * 手机上一屏永远只显示开头。textarea 会自动换行，配合下面的高度自适应，
     * 内容有几行就撑到几行。
     *
     * 高度自适应做法：先设 auto（让浏览器按内容算出自然高度）读 scrollHeight，
     * 再写死成 px。输入时重算一次。这个设置在手机浏览器上都支持，
     * 万一某处 height:auto 没生效，也还有 rows 兜底，不会变成一条细缝。
     */

    /** 造一个会自适应高度的多行输入框 */
    function elAuto(cls, value, placeholder) {
        const ta = el('textarea', 'eo-auto' + (cls ? ' ' + cls : ''));
        ta.value = String(value == null ? '' : value);
        if (placeholder) ta.placeholder = placeholder;
        ta.rows = 1;
        return autoGrow(ta);
    }

    let activeTab = S.activeTab; // 引用指向 S，值统一存 S
    // 场景模式的要素折叠块是否已给过初始展开状态（2026-12-11）。
    // 与 openSetSections 分开：那个集合记的是「用户现在开着哪些」，这份只记「给过初始值没有」。
    // 混用一个集合会让「取消勾选」被误当成「用户要折起来」。
    const sceneBoxInit = new Set();
    // 正在编辑的待选事件 id；非空时该草稿展开成原文编辑框
    let editingDraftId = S.editingDraftId; // 引用指向 S，值统一存 S
    // 编辑框里的临时值：展开时从事件卡拷一份，取消或换一个草稿就丢
    let draftEditBuf = S.draftEditBuf; // 引用指向 S，值统一存 S
    // 上一次保存的自检警告（节点编号 / 引用对不上），显示在当前草稿下方
    let draftEditIssues = S.draftEditIssues; // 引用指向 S，值统一存 S

    // ---------- 编辑缓冲的键序重排（2026-11-30 需求 §4.40） ----------

    /**
     * 把键行规范成英文键名，便于与顺序表比对。
     * 模型有时直接写中文键，所以两边都要认：先按英文键查标签表，再按中文名反查。
     */
    function editCanonKey(name) {
        const raw = String(name == null ? '' : name).trim();
        if (!raw) return '';
        if (Object.prototype.hasOwnProperty.call(OUTLINE_KEY_LABEL, raw)) return raw;
        if (CN_KEY_TO_EN[raw]) return CN_KEY_TO_EN[raw];
        return raw;
    }

    /** 取一行是不是键行：返回 { indent, key }，不是键行返回 null；列表项（- 开头）不算键行 */
    function editKeyOfLine(line) {
        const s = String(line == null ? '' : line);
        const m = s.match(/^([ ]*)([^:\s][^:]*?)[ ]*:/);
        if (!m) return null;
        if (/^[ ]*-/.test(s)) return null;
        return { indent: m[1].length, key: editCanonKey(m[2]) };
    }

    /** 顺序表转成「键 → 位置」，同键取首次出现的位置 */
    function editOrderPos(order) {
        const pos = new Map();
        (order || []).forEach((k, i) => { if (!pos.has(k)) pos.set(k, i); });
        return pos;
    }

    /** 按顺序表稳定排序：表内按键位，表外的保持原有相对顺序、排最后 */
    function editSortBlocks(blocks, pos) {
        return blocks
            .map((b, i) => ({ b, i, p: (b.key && pos.has(b.key)) ? pos.get(b.key) : Number.MAX_SAFE_INTEGER }))
            .sort((x, y) => (x.p - y.p) || (x.i - y.i))
            .map(x => x.b);
    }

    /** 按缩进切块：同级键行各起一块，其后缩进更深的续行（含块标量、列表项、空行）归入该块 */
    function editSplitBlocks(items, baseIndent) {
        const blocks = [];
        let cur = null;
        for (const it of items) {
            const k = editKeyOfLine(it.line);
            if (k && k.indent === baseIndent) {
                cur = { key: k.key, items: [it] };
                blocks.push(cur);
                continue;
            }
            if (cur) cur.items.push(it);
            else {
                // 开头的非键行（注释、空行）单独成块，原样留在最前
                cur = { key: '', items: [it] };
                blocks.push(cur);
            }
        }
        return blocks;
    }

    /** 取一组行里第一个键行的缩进，作为子层基准；没有子键行返回 null */
    function editChildIndent(items) {
        for (const it of items) {
            const k = editKeyOfLine(it.line);
            if (k) return k.indent;
        }
        return null;
    }

    /**
     * 按展示大纲的顺序重排大纲文本（英文键版，尚未换中文键）。
     *
     * 只移动「键块」的位置，块内文字逐字不动。重排发生在中英键转换之前，
     * 于是 backMap 自然是按最终行序生成的，不必再单独搬一次。
     *
     * 文本结构可疑（制表符缩进）时原样返回并置 reordered:false，由界面提示一句；
     * 宁可不排，也不写出错位的草稿。
     */
    function reorderEditText(rawText, mainType) {
        const text = String(rawText == null ? '' : rawText);
        const lines = text.split(NL);
        if (lines.some(l => l.indexOf('\t') >= 0)) {
            return { text, reordered: false, reason: '制表符缩进' };
        }
        const items = lines.map((line, i) => ({ line, i }));
        const outerPos = editOrderPos(EDIT_OUTER_ORDER);
        const innerPos = editOrderPos(editInnerOrder(mainType));

        // 开头没有键的行（注释、空行）不属于任何块，原样留在最前：
        // 它们如果混进排序，会因为「不在顺序表里」被推到文件末尾，注释就飘到后面去了。
        const head = [];
        let start = 0;
        while (start < items.length && !editKeyOfLine(items[start].line)) {
            head.push(items[start]);
            start++;
        }
        const blocks = editSortBlocks(editSplitBlocks(items.slice(start), 0), outerPos);
        const out = head.slice();
        for (const b of blocks) {
            // 只认 structure 一个键名：中英键转换在重排之后做，模型写的中文「事件结构」
            // 由 editCanonKey 先归一成 structure，不需要再列别名。
            if (b.key !== 'structure') {
                out.push(...b.items);
                continue;
            }
            const head = b.items.slice(0, 1);
            const rest = b.items.slice(1);
            const childIndent = editChildIndent(rest);
            if (childIndent == null) {
                out.push(...b.items);
                continue;
            }
            out.push(...head);
            const subs = editSortBlocks(editSplitBlocks(rest, childIndent), innerPos);
            for (const sb of subs) out.push(...sb.items);
        }
        return { text: out.map(x => x.line).join(NL), reordered: true, reason: '' };
    }

    /** 展开编辑时把大纲原文拷进编辑缓冲，之后只在缓冲上改，取消就不影响事件卡 */
    function makeDraftEditBuf(d) {
        // 一手原文：模型当初输出的那一版，此后编辑不再改写它（2026-11-30 需求 §4.40）。
        // 老草稿没有这一份，就把现有原始输出当作初值，此后编辑同样不覆盖它。
        if (d && !d.outlineRawModel && d.outlineRaw) {
            d.outlineRawModel = String(d.outlineRaw);
            if (typeof saveMeta === 'function') saveMeta();
        }
        const raw = String((d && d.outlineRaw) || '').trim();
        // 原文丢了（极老的卡）才从结构重建一份，正常永远走上面这条
        const text = raw || outlineToYaml((d && d.outline) || {});
        // 三步预处理，都只为好认好改，不改变落盘内容：
        //   1. 模型给的原文外面套着 yaml 代码围栏，只留里面的正文
        //   2. 按展示大纲的顺序重排键块，块内文字逐字不动
        //   3. 英文键换成中文键（event_name → 事件名），缩进不动
        const stripped = stripCodeFence(text);
        let ord = { text: stripped.text, reordered: false, reason: '' };
        try {
            const r = (typeof parseOutline === 'function') ? parseOutline(stripped.text) : null;
            const ok = !!(r && r.parsed && typeof r.parsed === 'object' && Object.keys(r.parsed).length);
            if (ok) {
                ord = reorderEditText(stripped.text, mainTypeOfOutline((d && d.outline) || {}));
            } else {
                ord = { text: stripped.text, reordered: false, reason: '原文未能解析' };
            }
        } catch (e) {
            ord = { text: stripped.text, reordered: false, reason: '原文未能解析' };
        }
        const shown = keysToChinese(ord.text);
        return {
            // 编辑框里显示的中文键版本
            text: shown.text,
            // 每行原本用的英文键，保存时按它还原，避免 role/identity 这类多对一的键被改写
            backMap: shown.backMap,
            // 打开时的样子，用来判断「有没有改过」
            original: shown.text,
            // 打开时有没有围栏，保存时照原样包回去
            fenced: stripped.fenced,
            rebuilt: !raw,
            // 键序是否已按展示大纲整理；未整理时给出原因，界面照实说明
            reordered: !!ord.reordered,
            reorderReason: ord.reason || '',
        };
    }

    /** 取模型一手输出：编辑只改 outlineRaw，不改 outlineRawModel（2026-11-30 需求 §4.40） */
    function modelRawOf(ev) {
        const o = ev || {};
        const v = (o.outlineRawModel != null && o.outlineRawModel !== '') ? o.outlineRawModel : o.outlineRaw;
        return String(v == null ? '' : v);
    }

    /**
     * 拆掉 ```yaml 代码围栏，返回 {text, fenced}。
     * 只有整段被一对围栏完整包住才算，中间夹着围栏的（极罕见）原样不动。
     */
    function stripCodeFence(raw) {
        const s = String(raw || '');
        const m = s.match(/^\s*```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```[ \t]*\r?\n?[ \t]*$/);
        if (!m) return { text: s, fenced: false };
        return { text: m[1], fenced: true };
    }

    /** 保存时把围栏包回去，保证 outlineRaw 与模型原输出保持同一种形态 */

    // ---------- 键名中英互转 ----------

    /** 中文键 → 英文键。同一中文对应多个英文键时取第一个登记的 */
    const CN_KEY_TO_EN = (() => {
        const m = {};
        for (const [en, cn] of Object.entries(OUTLINE_KEY_LABEL)) {
            if (!m[cn]) m[cn] = en;
        }
        return m;
    })();

    /**
     * 转成正键名后要原样保留、不参与中英互转的键。
     * 现在没有例外项：立场键（助力者/阻碍者/知情者/幕后方）也照常转，
     * 转回时靠 backMap 还原成原稿的写法，不必特意保留英文。
     * 这个集合原名叫 SIDE_CN（2026-11-01 改名），当时 keysToEnglish 里漏改了一处引用，
     * 害得「保存编辑」每次保存都抛 ReferenceError，2026-11-02 才被发现；改名时务必全局搜旧名。
     */
    const KEEP_AS_IS = new Set();

    /**
     * 把大纲文本里的英文键换成中文，给编辑框显示用。
     * 只换行首的「键:」和「- 键:」这种键位，值里的英文（比如节点类型 testimony）不动。
     * 缩进原样保留，所以换键名不影响 YAML 结构。
     *
     * 多个英文键可能共用一个中文名（role / identity 都是「身份」），
     * 为了转回时能对上原稿，这里把每行原来用的英文键记在返回值里。
     */
    function keysToChinese(text) {
        const backMap = [];
        const out = String(text == null ? '' : text).split(NL).map((line) => {
            // 键名可以是英文也可以是中文（模型经常直接写中文键），两种都要认出来
            const m = line.match(/^(\s*(?:-\s+)?)([^\s:][^:]*?)(\s*:)([\s\S]*)$/);
            if (!m) { backMap.push(null); return line; }
            const key = m[2].trim();
            // 本来就是中文键：记下来，保存时原样保留，别翻成英文
            if (!/^[A-Za-z_]/.test(key)) { backMap.push('__CN__'); return line; }
            const cn = OUTLINE_KEY_LABEL[key];
            if (!cn || KEEP_AS_IS.has(key)) { backMap.push(null); return line; }
            backMap.push(key);
            return m[1] + cn + m[3] + m[4];
        }).join(NL);
        return { text: out, backMap };
    }

    /**
     * 保存前把中文键换回英文键，解析器和世界书只认英文。
     * 传了 backMap 就优先还原成该行原本用的英文键，保证多对一的键（role/identity）不被改写。
     */
    function keysToEnglish(text, backMap) {
        const lines = String(text == null ? '' : text).split(NL);
        return lines.map((line, idx) => {
            const m = line.match(/^(\s*(?:-\s+)?)([^\s:][^:]*?)(\s*:)([\s\S]*)$/);
            if (!m) return line;
            const name = m[2].trim();
            // 立场键（助力者/阻碍者/知情者/幕后方）不特殊处理：转成中文后靠 backMap 还原原稿写法。
            // 这里原来写的是 SIDE_CN.has(name)，那个集合在 2026-11-01 就被 KEEP_AS_IS 取代了，
            // 残留的引用让「保存编辑」每次都抛 ReferenceError——改动只走到这里，所以一直没被发现。
            if (KEEP_AS_IS.has(name)) return line;
            // 模型原稿里本来就是中文键，别翻成英文
            if (Array.isArray(backMap) && backMap[idx] === '__CN__') return line;
            // 这一行没改过键名，且原来就有英文键，直接还原成原来那个
            const orig = Array.isArray(backMap) ? backMap[idx] : null;
            if (orig && OUTLINE_KEY_LABEL[orig] === name) {
                return m[1] + orig + m[3] + m[4];
            }
            const en = CN_KEY_TO_EN[name];
            return en ? m[1] + en + m[3] + m[4] : line;
        }).join(NL);
    }
    /** 数一数还剩多少英文开头的键（中文换不回去的那种），保存后提示用 */
    function countEnglishKeys(text) {
        let n = 0;
        for (const line of String(text == null ? '' : text).split(String.fromCharCode(10))) {
            const m = line.match(/^\s*(?:-\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*:/);
            if (m) n++;
        }
        return n;
    }
    function wrapCodeFence(text, fenced) {
        const body = String(text == null ? '' : text);
        return fenced ? '```yaml\n' + body.replace(/\s+$/, '') + '\n```' : body;
    }

    /**
     * 草稿编辑框：整份大纲摊成一个可改的文本框，像改文档一样直接编辑。
     *
     * 不再拆成表单逐格填 —— 大纲几百行，按字段拆会拆散编号与引用的上下文，
     * 而改一句话、调一个编号这种动作本来就该在原文上做。
     *
     * 编辑缓冲只在内存里，取消就丢；点保存才写回事件卡，且不碰世界书。
     * 整个函数包一层 try：渲染一旦抛错，不能把整个待选列表拖成空白页。
     */
    function renderDraftEditor(d) {
        try {
            return buildDraftEditor(d);
        } catch (e) {
            error('渲染草稿编辑框失败：', e);
            const box = el('div', 'eo-draft-body eo-draft-edit');
            const bad = el('div', 'eo-bad-box', '⚠ 编辑框没渲染出来：' + (e && e.message || e)
                + '。点「编辑」退出，详情见日志页「错误」档。');
            box.appendChild(bad);
            return box;
        }
    }

    function buildDraftEditor(d) {
        const buf = S.draftEditBuf || makeDraftEditBuf(d);
        S.draftEditBuf = buf;
        const wrap = el('div', 'eo-draft-body eo-draft-edit');

        wrap.appendChild(el('div', 'eo-hint', '可直接修改下方文本。修改后点「保存编辑」，'
            + '仅作用于该待选草稿，不修改世界书。格式有误时拒绝保存，并提示具体位置。'));
        wrap.appendChild(el('div', 'eo-hint', '键序按展示大纲的章节顺序排列，块内原文不作改动。'
            + '「展示原文」显示模型一手输出，不随此处编辑变化。'));

        if (!buf.reordered) {
            wrap.appendChild(el('div', 'eo-warn', '本次未整理键序：' + (buf.reorderReason || '原文结构异常')
                + '。下方按模型输出的原顺序显示。'));
        }

        if (buf.rebuilt) {
            wrap.appendChild(el('div', 'eo-warn', '该草稿未保存原始输出，下方内容由结构重建，可能与生成时略有差异。'));
        }

        // ---------- 编辑区 ----------
        const ta = document.createElement('textarea');
        ta.className = 'eo-textarea eo-outline-editor';
        ta.spellcheck = false;
        ta.value = buf.text;
        ta.rows = 24;
        ta.addEventListener('input', () => { buf.text = ta.value; syncDirty(); });
        // Tab 键插两个空格，而不是跳走焦点 —— 大纲是缩进敏感的 YAML
        ta.addEventListener('keydown', (e) => {
            if (e.key === 'Tab') {
                e.preventDefault();
                const s = ta.selectionStart, t = ta.selectionEnd;
                ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(t);
                ta.selectionStart = ta.selectionEnd = s + 2;
                buf.text = ta.value;
                syncDirty();
            }
        });
        wrap.appendChild(ta);

        // 行数 / 字数 / 是否改过，随时可见
        const stat = el('div', 'eo-hint eo-editor-stat');
        const paintStat = () => {
            const text = buf.text || '';
            const ls = text ? text.split('\n').length : 0;
            const changed = text !== buf.original;
            // 有改动时明确说「下面」——按钮行在编辑框底部，滚下去就有，别让人以为按钮消失了
            stat.textContent = ls + ' 行 · ' + text.length + ' 字'
                + (changed ? ' · 有未保存的改动，点下面的「保存编辑」' : '');
            stat.className = 'eo-hint eo-editor-stat' + (changed ? ' eo-editor-dirty' : '');
        };
        paintStat();
        ta.addEventListener('input', paintStat);        wrap.appendChild(stat);

        // ---------- 工具行 ----------
        // 按钮组按需重画：改了字就把尾部按钮换成提示条，免得「保存编辑」躲在编辑框外面看不见
        const tail = el('div', null);
        let warned = null;

        const btnCheck = el('button', 'eo-btn', '检查格式');
        btnCheck.type = 'button';
        btnCheck.addEventListener('click', () => {
            const r = checkEditedRaw(wrapCodeFence(keysToEnglish(buf.text, buf.backMap), buf.fenced));
            S.draftEditIssues = r.issues.length ? r.issues : null;
            repaintPage();
            if (!r.ok) log('格式检查未通过：' + r.fatal.join('；'));
            else if (!r.issues.length) log('格式检查通过，未发现问题');
            else log('格式检查通过，但有 ' + r.issues.length + ' 条提醒');
        });

        const btnRebuild = el('button', 'eo-btn', '从结构重建');
        btnRebuild.type = 'button';
        btnRebuild.addEventListener('click', async () => {
            if (!(await askConfirm('用事件卡里已保存的结构重新生成文本？当前框里的改动会丢。'))) return;
            const rebuilt = keysToChinese(stripCodeFence(outlineToYaml(d.outline || {})).text);
            buf.text = rebuilt.text;
            buf.backMap = rebuilt.backMap;
            buf.original = rebuilt.text;
            S.pendingDraftEditDirty = false;
            repaintPage();
            log('已按结构重建编辑框内容');
        });

        const toolRow = el('div', 'eo-row');
        toolRow.appendChild(btnCheck);
        toolRow.appendChild(btnRebuild);
        wrap.appendChild(toolRow);

        const paintWarn = () => {
            if (warned) { warned.remove(); warned = null; }
            if (S.draftEditIssues && S.draftEditIssues.length) {
                warned = el('div', 'eo-warn', '格式提醒：' + S.draftEditIssues.join('；')
                    + '。此类问题不阻断保存，但可能导致节点跟踪不一致，建议修正。');
                if (tail.parentNode) tail.parentNode.insertBefore(warned, tail);
                else wrap.appendChild(warned);
            }
        };

        // 底部按钮行常驻（2026-11-02 危晓反馈「有改动后找不到保存按钮」后改）。
        // 原来的做法是「一有未保存改动就把整排按钮撤掉、只留一句提示」，方向反了：
        // 改动那一刻正是最需要保存按钮的时候，撤回按钮等于在关键时刻把入口藏起来。
        // 而且编辑框 min-height 320px，手机上按钮行本就在视野外，一改字按钮又消失，
        // 用户只会看到底部那句「翻到编辑框底部就能保存」，按提示去了还是没有按钮。
        // 现在：按钮行始终在，只调主次——有改动时「保存编辑」是主按钮，没改动时只给「完成」。
        const paintTail = () => {
            tail.textContent = '';
            const btnRow = el('div', 'eo-row');
            const dirty = S.pendingDraftEditDirty;
            const btnSave = el('button', 'eo-btn' + (dirty ? ' eo-primary' : ''), '保存编辑');
            btnSave.type = 'button';
            // 没有改动时保存按钮照样在，但点它不会有任何效果，禁用掉免得误点以为存了什么
            btnSave.disabled = !dirty;
            btnSave.addEventListener('click', () => {
                try {
                    const res = saveDraftEdit(d.id, {
                        // 编辑框里是中文键，落盘前换回英文键——解析器和世界书只认英文
                        raw: wrapCodeFence(keysToEnglish(buf.text, buf.backMap), buf.fenced),
                    });
                    S.draftEditIssues = res.issues && res.issues.length ? res.issues : null;
                    discardPendingEdit();
                    S.previewDraftIds.add(d.id);
                    repaintPage();
                } catch (e) {
                    // 格式硬错：不保存、不退出编辑，把原文留在框里让人接着改
                    error('保存草稿编辑失败：', e);
                    S.draftEditIssues = [String(e && e.message || e)];
                    repaintPage();
                }
            });
            btnRow.appendChild(btnSave);

            const btnCancel = el('button', 'eo-btn', '取消');
            btnCancel.type = 'button';
            btnCancel.addEventListener('click', async () => {
                if (buf.text !== buf.original && !(await askConfirm('放弃本次编辑？改动将不会保存。'))) return;
                discardPendingEdit();
                repaintPage();
            });
            btnRow.appendChild(btnCancel);

            // 没改动时额外给一个「完成」：看完了就关，不用翻回去点「编辑」。
            // 它和「取消」在无改动时效果一致，留着是因为「完成」比「取消」读起来更顺
            if (!dirty) {
                const btnDone = el('button', 'eo-btn', '完成');
                btnDone.type = 'button';
                btnDone.addEventListener('click', () => {
                    discardPendingEdit();
                    repaintPage();
                });
                btnRow.appendChild(btnDone);
            }
            tail.appendChild(btnRow);
        };

        // 状态一变就重画尾部，让「保存编辑」的主次跟着变动走（按钮本身始终在位）
        const syncDirty = () => {
            const now = buf.text !== buf.original;
            if (now === S.pendingDraftEditDirty) return;
            S.pendingDraftEditDirty = now;
            paintTail();
            paintStat();
        };
        paintWarn();
        paintTail();
        wrap.appendChild(tail);
        return wrap;
    }

    /**
     * 只检查不保存：返回 { ok, fatal[], issues[] }。
     * fatal 是格式坏到没法解析的硬错，issues 是编号跳号、引用不存在之类可继续的软错。
     */
    function checkEditedRaw(text) {
        const raw = String(text || '');
        if (!raw.trim()) return { ok: false, fatal: ['内容为空'], issues: [] };
        let parsed = null;
        try {
            parsed = parseOutline(raw).parsed;
        } catch (e) {
            return { ok: false, fatal: ['解析时抛出异常：' + (e && e.message || e)], issues: [] };
        }
        if (!parsed || typeof parsed !== 'object' || !Object.keys(parsed).length) {
            return { ok: false, fatal: ['解析不出任何字段，这份内容不是合法的 YAML'], issues: [] };
        }
        // 与 saveDraftEdit 同一口径（2026-11-16 赫尔墨斯审查 P2 修）：
        // 原来这里只看 nodes，而十四类里只有案件推理有 nodes，其余类型内容完整也一律被判红，
        // 与保存路径口径不一致——同一个文件，保存放行、检查格式却说有问题。
        // 改成：外层必备键齐全，或该类型声明的进度字段有内容，满足任一就放行。
        const shapeRaw = checkOutlineShape(parsed);
        const outerOkRaw = !!(shapeRaw && shapeRaw.ok);
        let hasProgressRaw = false;
        try { hasProgressRaw = progressItemsOf(parsed).items.length > 0; } catch (e) { hasProgressRaw = false; }
        if (!outerOkRaw && !hasProgressRaw) {
            return {
                ok: false,
                fatal: ['内容结构不完整，疑似缩进、冒号或破折号被改坏'],
                issues: [],
            };
        }
        return { ok: true, fatal: [], issues: checkOutlineRefs(parsed) };
    }

    const TABS = [
        { key: 'gen', label: '生成' },
        { key: 'inv', label: '状态' },
        // 2026-12-14 危晓：NPC 页签位于盘点与日志之间
        { key: 'npcp', label: 'NPC' },
        { key: 'log', label: '日志' },
        { key: 'set', label: '设置' },
    ];

    /**
     * 报错里显示页名用的标签，与页签上的字一致。
     *
     * 2026-12-14 修：原来「生成」页的报错写死成「生成事件」——页签上根本没有这四个字，
     * 用户看到报错与界面对不上。现在统一从 TABS 取，改名时只有一处要跟着改。
     * 放在模块作用域：renderPanel 与 repaintPage 两处都要用。
     */
    function pageLabel(key) {
        const t = TABS.find(x => x.key === key);
        return t ? t.label : String(key);
    }

    /**
     * 页面渲染兜底（2026-11-10）。
     *
     * 起因：单事件页底部的「开始生成大纲」按钮在真机上没有出现，代码路径却是对的。
     * renderPanel 每次先 body.innerHTML = '' 再逐页渲染，中间任何一行抛错，
     * 后面那些元素就一个都不会被造出来，而且界面上一点痕迹都没有——
     * 用户只看到「内容渲染到一半就断了」，没有报错、没有按钮、也没有提示。
     * 那种错误只在控制台里看得到，手机上根本没法看。
     *
     * 所以每页渲染都包一层：真抛了就把它显示在页面上，别再静默断掉。
     */
    function renderPageSafe(page, label, fn) {
        try {
            fn();
        } catch (e) {
            try { error('渲染' + label + '页失败：', e); } catch (e2) { /* 日志本身出错也不影响下面的兜底 */ }
            const box = el('div', 'eo-warn');
            box.textContent = '「' + label + '」页渲染失败：' + (e && e.message || e)
                + '\n疑似代码缺陷，请把这一行连同页面截图一起反馈。';
            page.appendChild(box);
        }
    }


    function renderPanel() {
        const body = S.panelEl && S.panelEl.querySelector('#eo_body');
        if (!body) return;
        // 重建之前先把用户的位置记住：不清掉的话，点一个节点就从头再来一遍（C1 止血版）
        const view = captureView();
        body.innerHTML = '';

        // 面板重建后按钮和提示都是新造的，按当前 busy 状态恢复，否则切页回来就像没在忙。
        // 2026-11-10 修（评审 P1-7）：这里原来只写 textContent，把忙碌条里那个
        // 「放弃等待」按钮一起冲掉了——请求挂住时切个页签，唯一的出路就没了，
        // 只能刷新页面。改成走 setBusy 重建整块（文字 + 按钮），
        // 它本来就是造这块内容的唯一入口，不该在别处按半套逻辑拼一遍。
        // 第二个参数给 true：这次只恢复显示，不要顺带清掉进度列表。
        // 2026-11-10 批 3：重建时沿用原来的持有者，不另立新令牌——否则一重建就易主了
        // 2026-11-22 补的自愈：busy 为真但没有任何操作在跑（进度没 startedAt），说明有一次解锁没落地
        // （典型场景：请求失败时面板被重画过，旧按钮的 finally 改到的是已脱离文档的节点）。
        // 这种"假忙碌"的表现就是生成按钮永久灰、点了没反应，只能刷新页面——在渲染时先清掉。
        // 采用 / 结束是纯本地操作、本来就不起进度，按 owner 排除，别误清。
        if (S.busy && !S.progress.startedAt && !LOCAL_ONLY_OWNERS.has(S.busyOwner || '')) {
            warn(`发现残留的忙碌状态（持有者 ${S.busyOwner || '未知'}，当前无操作在执行），已自动解除`);
            S.busy = false;
            S.busyOwner = null;
        }
        if (S.busy) setBusy(true, true, null, S.busyOwner || null);

        const context = ctx();
        if (!context) {
            body.appendChild(el('div', 'eo-warn', '未取到酒馆上下文，扩展可能未正确加载。'));
            return;
        }

        // --- 标签栏 ---
        const tabBar = el('div', 'eo-tabs');
        for (const t of TABS) {
            const b = el('div', 'eo-tab' + (S.activeTab === t.key ? ' eo-tab-active' : ''), t.label);
            if (t.key === 'inv') {
                const ev = getCurrentEvent();
                if (ev && ev.status === 'active') {
                    const badge = el('span', 'eo-badge');
                    badge.textContent = String((ev.inventories || []).length);
                    b.appendChild(badge);
                }
            }
            // 日志页出错时挂红点：不能等人自己去翻日志才发现解析失败
            if (t.key === 'log' && S.unreadErrors > 0) {
                const badge = el('span', 'eo-badge eo-badge-err');
                badge.textContent = S.unreadErrors > 99 ? '99+' : String(S.unreadErrors);
                b.appendChild(badge);
            }
            makeActivatable(b, 'tab');
            b.setAttribute('aria-selected', S.activeTab === t.key ? 'true' : 'false');
            b.addEventListener('click', () => {
                S.activeTab = t.key;
                if (t.key === 'log') S.unreadErrors = 0;
                renderPanel();
            });
            tabBar.appendChild(b);
        }
        body.appendChild(tabBar);

        const page = el('div', 'eo-page');
        body.appendChild(page);

        // 2026-11-10：每页渲染都包一层兜底，抛错要显示出来，不能静默断在半截。
        // 起因见 renderPageSafe 的注释。
        if (S.activeTab === 'gen') renderPageSafe(page, pageLabel('gen'), () => renderGenPage(page));
        else if (S.activeTab === 'inv') renderPageSafe(page, pageLabel('inv'), () => renderInvPage(page));
        else if (S.activeTab === 'log') {
            renderPageSafe(page, pageLabel('log'), () => renderLogPage(page));
            // 切到日志页时再滚一次：此时元素已经挂到文档上，scrollHeight 才是真值。
            // 同样只在「用户正停在底部」时才滚——翻着看报错时切走再切回来，不该把他弹回底部
            if (S.logAtBottom) {
                requestAnimationFrame(() => {
                    const lb = page.querySelector('.eo-logbox');
                    if (lb) lb.scrollTop = lb.scrollHeight;
                });
            }
        }
        else if (S.activeTab === 'npcp') renderPageSafe(page, pageLabel('npcp'), () => renderNpcPage(page, ensureGenPrefs()));
        else renderPageSafe(page, pageLabel('set'), () => renderSetPage(page));


        // 内容重建完把它找回来
        restoreView(view);
    }

    // ---------- 问号说明气泡（生成页与设置页共用） ----------

    /** 关掉当前打开的所有说明气泡，同时摘掉全局监听 */



    /**
     * 小问号：点一下展开说明，点别处或按 Esc 收起。
     * 说明文字存在 title 里，方便直接读取。
     */

    /**
     * 节标题 + 问号（2026-11-14 危晓）。
     * 原来「事件目的」「框架提示」下面挂着两三行常驻说明，把这一屏挤得很满。
     * 收进问号之后与「事件参数」「参与者规模」的交互一致，冷下来也更好看。
     * 问号必须紧跟标题文字，所以标题用 flex 排版——直接往 div 里塞 span 会换行。
     */
    function makeSectionLabel(text, helpText) {
        const row = el('div', 'eo-sec eo-sec-inline');
        row.appendChild(document.createTextNode(text));
        if (helpText) attachHelp(row, helpText, true);
        row.style.display = 'flex';
        row.style.alignItems = 'center';
        row.style.gap = '4px';
        return row;
    }

    // ---------- 页：生成事件 ----------

    /**
     * 正在展开大纲的待选事件 id（2026-11-02 由单值改成集合）：
     * 待选最多 3 份，来回点只能看一份，比较两份 200 行的大纲得反复开合。
     * 现在可以同时展开，一份关掉只影响它自己。
     */
    let previewDraftIds = S.previewDraftIds; // 引用指向 S，值统一存 S

    /** 兼容旧判断：任意一份是否在预览 */
    function isPreviewing(id) { return S.previewDraftIds.has(id); }

    /* ---------- 草稿编辑框的「正在改」状态（2026-11-02）----------
       「编辑」按钮不随开合改文案，一直是「编辑」，开关只能靠高亮 + 编辑框底部的「完成」。
       所以编辑框一改字就把编辑框下面那组按钮（保存编辑/取消/完成）换成提示条，
       免得保存按钮躲在屏幕外面看不见。这个状态是模块级的：renderPanel 重建 DOM 也不会丢。 */
    let pendingDraftEditDirty = S.pendingDraftEditDirty; // 引用指向 S，值统一存 S


    /** 编辑框开着、但还没改动：直接关，不用问 */
    async function closeDraftEditor() {
        if (S.pendingDraftEditDirty) {
            if (!(await askConfirm('该草稿存在未保存的改动，关闭后将丢失。是否继续？'))) return;
        }
        discardPendingEdit();
        repaintPage();
    }

    /**
     * 只重画当前页，不重建面板外壳、不动标签栏（2026-11-02 C1）。
     * 点一个节点、切一个日志筛选这类「本页自己的数据变了」的操作走这里：
     * 以前一律调 renderPanel()，等于把状态卡、待选列表、表单全部重建一遍，
     * 滚动和焦点也跟着丢。这里换掉的内容区不动，滚动位置天然保留。
     */
    function repaintPageImpl() {
        const page = S.panelEl && S.panelEl.querySelector('#eo_body .eo-page');
        if (!page || !page.isConnected) { renderPanel(); return; }
        closeAllTips();
        const body = page.parentNode;
        const top = page.getBoundingClientRect().top;
        page.innerHTML = '';
        // 2026-12-14：整页重绘也要兜底。原来这里直接调各页渲染，抛错时页面是空白的，
        // 界面上没有任何痕迹——「点了没反应」比「报一行错」难查得多。
        const paint = () => {
            if (S.activeTab === 'gen') renderGenPage(page);
            else if (S.activeTab === 'inv') renderInvPage(page);
            else if (S.activeTab === 'log') renderLogPage(page);
            else if (S.activeTab === 'npcp') renderNpcPage(page, ensureGenPrefs());
            else renderSetPage(page);
        };
        renderPageSafe(page, pageLabel(S.activeTab), paint);
        // 页面内容变化会让后面的内容整体上下移位，这里把页面顶端拉回原位，视觉上不跳
        const dy = page.getBoundingClientRect().top - top;
        if (dy && body && body.scrollTop != null) body.scrollTop += dy;
    }

    // ---------- M16 链的界面 ----------

    /**
     * 打开链骨架预览。骨架存在 S.chainDraft 里，面板重绘后还在。
     *
     * 每个节点的主类型给下拉可改：模型判断的类型不一定对，
     * 尤其节点 2 到底是战斗冲突还是生存危机，用户可能一眼就知道。
     */
    // 第四个参数 run 是本次取号的结论（{sid, reused, fp}），号在 gen 按钮那一步已经写进 S 了。
    function openChainPreview(chain, problems, raw, run) {
        S.chainDraft = {
            // 这次这条链是按哪套参数取的号（存着，重做时用）
            prefsFingerprint: String((run && run.fp) || ''),
            chain,
            problems: problems || [],
            // 2026-11-09 危晓：调试模式下要能看链骨架的模型输出原文。
            // createChainSkeleton 本来就返回 raw，之前直接丢了。
            raw: String(raw || ''),
            rawOpen: false,
            chainId: 'chain_' + Date.now().toString(36),
            generated: [],       // 已生成的节点事件
            running: false,
            cur: 0,
        };
        // 2026-11-10 危晓要：新生成的骨架立刻存进对话，刷新页面不会丢。
        // 再次生成会覆盖上一个——只保存当前这一个，不留历史。
        //
        // 2026-12-04（危晓定稿）：链的号不再搬到 chainId 名下，就记在链名底下。
        // 骨架生成时 createChainSkeleton 已经按「链名 + 参数指纹」取好号并写进元数据，
        // 这里只需把它拿出来放进 S.openCodeSession，后面的节点共用这一个。
        // 取号必须与存盘在同一个函数里、且在存盘之前完成：一个号分两处写，
        // 防抖存盘会把先落的那份快照盖回去（2026-12-03 实测骨架的号在、节点的号没了）。
        const carry = () => {
            const nm = String((S.chainDraft.chain && S.chainDraft.chain.chain_name) || '').trim();
            // 只查不建：号是骨架那一步建的，这里再 sessionForRun 一次会因指纹对不上又建一个新号。
            try { S.openCodeSession = String(peekSessionForRun('chain', nm) || sessionForRun('chain', nm, String(S.chainDraft.prefsFingerprint || '')).sid || ''); }
            catch (e) { S.openCodeSession = ''; }
        };
        // 2026-11-10 危晓要：新生成的骨架立刻存进对话，刷新页面不会丢。
        // 再次生成会覆盖上一个——只保存当前这一个，不留历史。
        carry();
        S.activeTab = 'gen';
        // 取号（carry）必须在存盘前：防抖存盘会把先落的那份快照盖回去。
        saveChainDraft(S.chainDraft);
        renderPanel();
    }

    /**
     * 启动或切页时把存着的骨架读回内存。
     * 只处理「内存里还没有、存档里有」的情况：内存里有就别拿存档覆盖，
     * 那会把用户刚在这次会话里改的内容冲掉。
     */
    function restoreChainDraft() {
        if (S.chainDraft) return;
        const d = loadChainDraft();
        if (!d) return;
        // generated 里存的是 {id, pos} 快照，用的时候要按 id 回查真实事件对象，
        // 否则重做、采用这些操作拿到的是过期的壳子
        const m = getMeta();
        if (m && Array.isArray(d.generated)) {
            d.generated = d.generated
                .map(x => (x && x.id && m.events[x.id]) ? m.events[x.id] : null)
                .filter(Boolean);
        }
        S.chainDraft = d;
    }

    /** 链骨架预览这一块 */
    /**
     * 链级委托（2026-11-26 需求 4.32：1C / 1C-2 / 1C-3 / 1C-4）。
     *
     * 事件链上委托只在链级填一次，节点没有自己的委托——所以这里没有「节点级」输入框，
     * 只有一张节点清单用来勾「这条委托覆盖哪几环」（不勾＝全部节点）。
     * 2026-11-26 晚 危晓：位置在「链级设置」里（生成骨架之前就要能填），
     * 所以落点是生成页参数 `prefs.__chainContract*`，不是骨架生成后的链草稿。
     */
    function renderChainContract(prefs) {
        if (!prefs.__chainContract || typeof prefs.__chainContract !== 'object') prefs.__chainContract = {};
        if (!Array.isArray(prefs.__chainContractCoverage)) prefs.__chainContractCoverage = [];
        const save = () => persistGenForm();

        const box = el('details', 'eo-nodetrig');
        const sum = el('summary', 'eo-nodetrig-sum');
        sum.appendChild(el('span', null, '委托'));
        box.appendChild(sum);

        // 2026-12-14 危晓：任务改由「任务」模式的待选任务提供，链级这里不再手填八项。
        // 覆盖范围那份勾选保留：它说的是「这份委托覆盖链上哪几环」，与任务内容无关。
        box.appendChild(el('div', 'eo-hint', '引用待选任务：'));
        box.appendChild(renderTaskRefPicker(prefs.__chainContractRef, (ref) => {
            prefs.__chainContractRef = ref || null;
            save();
        }));
        if (prefs.__chainContractRef && prefs.__chainContractRef.id) {
            const t = getTask(prefs.__chainContractRef.id);
            if (t) box.appendChild(el('div', 'eo-outline-text', buildTaskEntryContent(t.fields, t.name)));
        }

        const listBox = el('div');
        const paint = () => {
            listBox.textContent = '';
            if (!(prefs.__chainContractRef && prefs.__chainContractRef.id)) return;
            // 覆盖清单按「链级设置里填的节点数」列出来——这一步还没有骨架，拿不到节点类型
            const nodeCount = chainNodeCountOf(prefs.__chainNodes);
            if (nodeCount > 0) {
                listBox.appendChild(el('div', 'eo-hint', '委托覆盖事件范围'));
                for (let i = 0; i < nodeCount; i++) {
                    const pos = i + 1;
                    const n = (Array.isArray(prefs.__chainNodePrefs) ? prefs.__chainNodePrefs[i] : null) || {};
                    const row = el('div', 'eo-row');
                    row.style.display = 'flex';
                    row.style.alignItems = 'center';
                    row.style.gap = '6px';
                    const chk = document.createElement('input');
                    chk.type = 'checkbox';
                    chk.style.width = '15px';
                    chk.style.height = '15px';
                    chk.style.margin = '0';
                    chk.style.marginLeft = 'auto';
                    chk.checked = prefs.__chainContractCoverage.map(x => parseInt(x, 10)).indexOf(pos) >= 0;
                    chk.addEventListener('change', () => {
                        const set = new Set(prefs.__chainContractCoverage.map(x => parseInt(x, 10)).filter(n2 => n2 > 0));
                        if (chk.checked) set.add(pos); else set.delete(pos);
                        prefs.__chainContractCoverage = Array.from(set).sort((a, b) => a - b);
                        save();
                    });
                    row.appendChild(el('span', null,
                        '第 ' + pos + ' 环：' + String((n && n.primary) || '（未定类型）')));
                    row.appendChild(chk);
                    listBox.appendChild(row);
                }
            }
        };
        paint();
        box.appendChild(listBox);
        return box;
    }

    function renderChainPreview(page) {
        const d = S.chainDraft;
        if (!d) return;
        const chain = d.chain;

        // 2026-11-30 危晓：链骨架预览加折叠展开，样式沿用本页既存的折叠块（details.eo-nodetrig）。
        // 开合状态记在 S 上，重绘后保持；首次打开默认展开——刚生成完的骨架先看得见。
        const box = el('details', 'eo-nodetrig eo-chainbox');
        box.open = S.chainPreviewOpen !== false;
        const sum = el('summary', 'eo-nodetrig-sum');
        sum.appendChild(el('span', 'eo-sec-title', '链骨架预览'));
        // 2026-12-02 危晓：标题右边不再显示链名与节点数，框内已有链名输入框，重复。
        box.appendChild(sum);
        box.addEventListener('toggle', () => { S.chainPreviewOpen = !!box.open; });

        // 2026-12-02 危晓：按钮不归折叠管——折叠后也要能直接点「开始生成节点事件」与「放弃这条链」。
        // 做法：按钮包在 eo-chainbar 里，放 <details> 同级、紧贴其下，样式上与卡片连成一块。
        const bar = el('div', 'eo-chainbar');

        // 链名
        const nameRow = el('div', 'eo-row');
        nameRow.appendChild(el('span', null, '链名'));
        const ni = elAuto(null, chain.chain_name, '');
        ni.style.flex = '1';
        ni.addEventListener('input', () => {
            chain.chain_name = ni.value;
            // 2026-11-10：改了立刻存，刷新不丢（原来只改了内存对象）
            saveChainDraft(S.chainDraft);
        });

        nameRow.appendChild(ni);
        box.appendChild(nameRow);

        // 时间压力与基调：链骨架也要能改（2026-11-09 危晓要）。
        // 原来这两行是纯文字，模型写什么就是什么。
        const mkEdit = (labelText, key, placeholder) => {
            const row = el('div', 'eo-row');
            row.appendChild(el('span', null, labelText));
            const inp = elAuto(null, chain[key], placeholder);
            inp.style.flex = '1';
            inp.addEventListener('input', () => {
                chain[key] = inp.value;
                // 2026-11-10：时间压力、基调这些改完立刻存，刷新不丢
                saveChainDraft(S.chainDraft);
            });

            row.appendChild(inp);
            return row;
        };
        box.appendChild(mkEdit('时间压力', 'pressure', '整条链的时间尺度，比如「入夜前必须离开」'));
        box.appendChild(mkEdit('基调', 'tone', '整体氛围，比如「压抑、紧张」'));

        if (d.problems.length) {
            box.appendChild(el('div', 'eo-bad', '要注意：' + d.problems.join('；')));
        }

        // 链骨架的模型原文（2026-11-09 危晓：调试模式下应该能看）。
        // 和待选卡片一个路子：只在调试模式开着时给，点了直接摊开，不再套折叠。
        if (d.raw && debugEnabled()) {
            const rawRow = el('div', 'eo-row');
            const btnRaw = el('button', 'eo-btn eo-btn-toggle' + (d.rawOpen ? ' eo-on' : ''),
                d.rawOpen ? '收起骨架原文' : '展示骨架原文');
            btnRaw.type = 'button';
            btnRaw.addEventListener('click', () => {
                d.rawOpen = !d.rawOpen;
                repaintPage();
            });
            rawRow.appendChild(btnRaw);
            box.appendChild(rawRow);
            if (d.rawOpen) {
                box.appendChild(el('div', 'eo-hint', '模型一手输出（排查用，含英文字段名）'));
                const rawBox = el('div', 'eo-box');
                rawBox.textContent = d.raw;
                box.appendChild(rawBox);
            }
        }

        // 节点表
        const list = el('div', 'eo-chainlist');
        const nodes = Array.isArray(chain.nodes) ? chain.nodes : [];
        nodes.forEach((n, i) => {
            const row = el('div', 'eo-chainnode');

            const num = el('span', 'eo-chainnum', String((n && n.idx != null) ? parseInt(n.idx, 10) : (i + 1)));

            // 主类型：只读展示（2026-11-09 危晓：链骨架预览处不能改事件类型，改为只读）。
            // 类型要在「各节点」配置里定（那里生成骨架前就能选，也是对模型的有效输入）；
            // 预览这一屏只负责让你核对模型排出来的结构，不提供第二个改类型的入口，
            // 免得两处都能改、改完不知道哪次生效。
            const typeLabel = document.createElement('span');
            typeLabel.className = 'eo-chaintype-txt';
            typeLabel.textContent = n.primary || '（未定）';
            typeLabel.title = '事件类型在「各节点」配置里改';



            // 2026-11-09 手机端：节点行改上下两行。
            // 原来「编号 + 类型下拉 + 简介」横排，手机上简介只剩两百多像素，
            // 再加 input 单行不换行，一屏只看得见开头几个字。
            // 现在 head 行只放编号和类型，简介换 textarea 独占整行、自动撑高。
            const head = el('div', 'eo-chainnode-head');
            head.appendChild(num);
            head.appendChild(typeLabel);
            row.appendChild(head);

            // 原来这里挂了两次一模一样的 input 监听（同一个 handler 写了两遍），
            // 每敲一个字要跑两遍回调，趁机去掉一个。
            const brief = elAuto(null, n.brief, '这一环要做什么');
            brief.addEventListener('input', () => { n.brief = brief.value; });
            row.appendChild(brief);
            list.appendChild(row);


            // 走向放节点内部（2026-11-09 危晓：放在节点内去设置；2026-11-23 升级成「走向」）。
            // 每个节点挂它自己的几条走向：「什么局面下 → 这一环怎么收 → 接着进哪个节点或 end」。
            // 数据源是 node.endings（需求 §3.2）；老的 chain.triggers 由 chainEdgesOf 派生，这里不再手改。
            const myIdx = (n && n.idx != null) ? parseInt(n.idx, 10) : (i + 1);
            const others = nodes
                .map((nn, ii) => (nn && nn.idx != null) ? parseInt(nn.idx, 10) : (ii + 1))
                .filter(ix => ix !== myIdx);

            const edgeBox = el('div', 'eo-chainnode-edge');
            const paintEdges = () => {
                edgeBox.textContent = '';
                if (!Array.isArray(n.endings)) n.endings = [];
                const cur = n.endings;

                for (let ei = 0; ei < cur.length; ei++) {
                    const ed = cur[ei];
                    const er = el('div', 'eo-trig-row');

                    // 第一行：当 <什么局面>
                    const whenLine = el('div', 'eo-trig-line');
                    whenLine.appendChild(el('span', 'eo-hint', '触发'));
                    const when = el('textarea', 'eo-auto');
                    when.rows = 1;
                    when.value = String(ed.when || '');
                    when.placeholder = '该结局的触发条件';
                    autoGrow(when);
                    when.addEventListener('input', () => { ed.when = when.value; });
                    whenLine.appendChild(when);
                    er.appendChild(whenLine);

                    // 第二行：这一环收在 <怎么收>
                    const resLine = el('div', 'eo-trig-line');
                    const rLab2 = el('span', 'eo-hint', '结果');
                    const rStar2 = el('span', null, '*');
                    rStar2.style.color = 'var(--eo-danger)';
                    rStar2.style.marginLeft = '1px';
                    rLab2.appendChild(rStar2);
                    rLab2.title = '必填';
                    resLine.appendChild(rLab2);
                    const res = el('textarea', 'eo-auto');
                    res.rows = 1;
                    res.value = String(ed.result || '');
                    res.placeholder = '该结局内容';
                    autoGrow(res);
                    res.addEventListener('input', () => { ed.result = res.value; });
                    resLine.appendChild(res);
                    er.appendChild(resLine);

                    // 第三行：接着 <节点 / 链到此结束> 概率 ×
                    const toLine = el('div', 'eo-trig-line');
                    toLine.appendChild(el('span', 'eo-hint', '接着'));
                    const selTo = el('select', 'eo-sel');
                    const optEnd = el('option', null, '链到此结束');
                    optEnd.value = 'end';
                    if (String(ed.to || 'end') === 'end') optEnd.selected = true;
                    selTo.appendChild(optEnd);
                    for (const ix of others) {
                        const o = el('option', null, `节点 ${ix}`);
                        o.value = String(ix);
                        if (String(ed.to) === String(ix)) o.selected = true;
                        selTo.appendChild(o);
                    }
                    selTo.addEventListener('change', () => { ed.to = selTo.value; });
                    toLine.appendChild(selTo);

                    // 走向难易：定性档，不是概率（需求 §3.6）
                    // 2026-12-07 危晓定（乙）：三档改成「顺理成章 / 须费周章 / 条件苛刻」，
                    // 描述的是走到这条要凑多紧的条件，不是发生概率、也不是操作技巧的难易。
                    // 用户能选的是固定三档加「＋ 自定义…」；模型写了什么不参与这个选项集。
                    // 2026-12-08 危晓：空档的说法统一成「（由剧情定）」，单事件与链节点一致。
                    const lkPick = buildLikelihoodPicker('（由剧情定）', ed.likelihood, (v) => { ed.likelihood = v; });
                    // 2026-11-23 危晓：左边的「（不填）」看不出在选什么，加个词
                    toLine.appendChild(el('span', 'eo-hint', '难易'));
                    toLine.appendChild(lkPick.sel);
                    toLine.appendChild(lkPick.wrap);


                    const del = el('button', 'eo-btn eo-btn-del', '×');
                    del.type = 'button';
                    del.title = '删掉这条走向';
                    del.addEventListener('click', () => {
                        cur.splice(ei, 1);
                        paintEdges();
                    });
                    toLine.appendChild(del);
                    er.appendChild(toLine);


                    edgeBox.appendChild(er);
                }

                const addRow = el('div', 'eo-row');
                const add = el('button', 'eo-btn', '＋ 加一条走向');
                add.type = 'button';
                add.addEventListener('click', () => {
                    const nxt = others.includes(myIdx + 1) ? String(myIdx + 1)
                        : (others.length ? String(others[0]) : 'end');
                    cur.push({ when: '', result: '', to: nxt, likelihood: '' });
                    paintEdges();
                });
                addRow.appendChild(add);
                edgeBox.appendChild(addRow);
            };
            paintEdges();
            list.appendChild(edgeBox);
        });
        box.appendChild(list);

        // 生成结果
        // 2026-12-03（危晓报的 bug）：这里原来只数内存里的 d.generated，刷新后它回到空，
        // 明明存档里已有第 1 节的稿子，界面还写着「开始生成节点事件」，点下去又从第 1 节跑一遍。
        // 现在和 startChainRun 用同一份判定：记账写盘的那份 + 存档里这条链的稿子（pos 与 idx 都算）。
        const savedState = chainNodeStateOf(getMeta(), d.chainId, chain);
        // 界面上的「已生成 N / 总数」也只数真正的节点：done 里同时存了节序与节点编号，
        // 直接数 done.size 会把同一节算两遍（2026-12-04）。
        const savedPos = (chain.nodes || []).map((n, i) => (n && n.idx != null) ? parseInt(n.idx, 10) : (i + 1));
        // done 里同时存了节序与节点编号：只数这个数组里认可的才算「已生成几节」，不能直接数 done.size
        const doneCount = savedPos.filter(pos => savedState.done.has(pos)).length;
        if (doneCount) {
            const gBox = el('div', 'eo-chaingen');
            gBox.appendChild(el('div', 'eo-hint', `已生成 ${Math.min(doneCount, nodes.length)} / ${nodes.length} 个节点：`));
            // 链节点也有世界书取用结论，取最后一个节点的：同一轮里参数没变，结论一致
            const chainWbNote = describeWorldBookOutcome(
                d.generated[d.generated.length - 1] && d.generated[d.generated.length - 1].worldBookInfo);
            if (chainWbNote) gBox.appendChild(el('div', 'eo-hint', `设定：${chainWbNote}`));
            // 逐节列出来：内存里还在的就用它的名字，刷新后只认存档里那份
            savedPos.forEach((pos, i) => {
                if (!savedState.done.has(pos)) return;
                const mem = d.generated.find(e => e && e.chain && parseInt(e.chain.pos, 10) === pos);
                const node = (chain.nodes || [])[i] || {};
                const name = (mem && mem.name) || node.name || '';
                const type = (mem && mem.outline && mem.outline.event_type && mem.outline.event_type.primary) || '';
                gBox.appendChild(el('div', 'eo-hint', `  第 ${pos} 个：${name}${type ? `（${type}）` : ''}`));
            });
            box.appendChild(gBox);
        }

        // 按钮
        // 2026-12-02 危晓：按钮直接放进 tab 里，不经过 btnRow（叠行会留空白）。
        // 2026-11-09 真机：原来只看「有没有生成过」，全部生成完了还写着
        // 「继续生成剩下的」，点了什么也不发生。现在按剩余节点数分三种说法。
        const leftCount = savedPos.filter(pos => !savedState.done.has(pos)).length;
        const btnGen = el('button', 'eo-btn eo-btn-primary',
            leftCount === 0 ? '全部节点已生成'
                : (doneCount ? `继续生成剩下的 ${leftCount} 个` : '开始生成节点事件'));
        btnGen.disabled = !!d.running || leftCount === 0;
        btnGen.addEventListener('click', async () => {
            btnGen.disabled = true;
            await startChainRun(d);
            btnGen.disabled = false;
            repaintPage();
        });
        // 重做（2026-12-04 危晓：重做出来的也是一份待选，旧稿不删、也不标作废，照样留在待选里）：
        //   「全部重做一遍」：旧稿原样留着，重新生成的一整份是新的待选。
        //   「重做缺的节」：已经生成好的留着不动，只补缺的与中断残留的。
        // 不重做骨架本身——骨架里的链名、时间压力、基调、节点的类型与「这一环要做什么」都保留。
        if (d.generated.length) {
            const btnRedo = el('button', 'eo-btn', '全部重做一遍');
            btnRedo.type = 'button';
            btnRedo.disabled = !!d.running;
            // 2026-12-04 危晓：重做出来的也是一份待选，不是要你去归档里找、也不作废旧的。
            //   「全部重做一遍」：旧稿原样留在待选，生成全新一份并列放着。
            //   「重做缺的节」：已经生成好的留着，只补缺的与中断残留的。
            const stNow = chainNodeStateOf(getMeta(), d.chainId, chain);
            const allIdx = (chain.nodes || []).map((n, i) => (n && n.idx != null) ? parseInt(n.idx, 10) : (i + 1));
            const todoNow = allIdx.filter(i => !stNow.done.has(i));
            const btnRedoMiss = (d.generated.length && todoNow.length && todoNow.length < allIdx.length)
                ? el('button', 'eo-btn', '重做缺的节') : null;
            if (btnRedoMiss) {
                btnRedoMiss.type = 'button';
                btnRedoMiss.disabled = !!d.running;
                btnRedoMiss.title = '已经生成好的节点留着不动，只把没生成成功的节补一份；旧残壳原样留着';
                btnRedoMiss.addEventListener('click', async () => {
                    if (!(await askConfirm('第 ' + todoNow.join('、') + ' 节还没做成，会只重做这几节（已经生成的留在待选里不动）。继续？'))) return;
                    await regenChainNodes(d, true);
                    repaintPage();
                });
            }
            btnRedo.title = '按现在的链骨架把整条链重新生成成新的一份待选；已经生成的旧稿原样保留在待选里';
            btnRedo.addEventListener('click', async () => {
                if (!(await askConfirm('会按骨架重新生成一整份待选（链骨架不动）。'
                    + '已经生成的 ' + d.generated.length + ' 个节点事件不删、不改状态，照样留在待选里。继续？'))) return;
                await regenChainNodes(d, false);
                repaintPage();
            });
            bar.appendChild(btnRedo);
            if (btnRedoMiss) bar.appendChild(btnRedoMiss);
        }

        const btnDrop = el('button', 'eo-btn', '放弃这条链');
        btnDrop.type = 'button';
        btnDrop.addEventListener('click', () => {
            // 号现在记在链名底下，丢弃时要取链名（2026-12-04）
            const chainNameOfDropped = S.chainDraft && S.chainDraft.chain ? String(S.chainDraft.chain.chain_name || '') : '';
            S.chainDraft = null;
            // 存着的骨架也一起删掉，否则刷新一下它又冒出来
            clearChainDraft();
            // 2026-12-02（危晓）：这条链被丢弃了，它那个 opencode 会话也不该留着。
            try { dropSessionMap('chain', chainNameOfDropped); } catch (e) { /* 清理失败不影响丢弃骨架 */ }
            repaintPage();
        });

        bar.appendChild(btnGen);
        bar.appendChild(btnDrop);

        page.appendChild(box);
        page.appendChild(bar);
        // 2026-12-08 危晓：逐条生成事件链的进度条也要挂在这一页按钮下方，
        // 不然它同样会退回面板顶部，与单事件的位置对不上。
        const chainPh = el('div');
        chainPh.id = 'eo_progress_host';
        chainPh.dataset.progressHost = 'chain-nodes';
        page.appendChild(chainPh);
        if (S.progress.steps.length && (!S.progress.ownerTab || S.progress.ownerTab === S.activeTab)) renderProgress();
    }

    /**
     * 重新生成整条链的所有节点事件（2026-11-09 危晓要）。
     *
     * 只重做节点事件，不重做骨架——骨架里的链名、时间压力、基调、
     * 每个节点的类型与「这一环要做什么」都是用户看过、可能手改过的，不能动。
     *
     * 2026-12-04 危晓：重做出来的也是一份待选，旧稿不删、也不标作废，原样留在待选里。
     *   skipDone=true：已经生成好的留着不动（不清记账），只把缺的与中断残留的节重做一份。
     *   skipDone=false：整条重做，旧稿原样留着，新生成的是并列的另一份待选。
     * 这个函数只处理「要不要重新生成」，重做完毕马上 startChainRun，
     * 所以不能在这里就把 d.generated 清单的坐标弄乱。
     * （以前那版把旧稿挪进 meta.archive，反而要求用户去归档里找，已弃用这个做法。）
     */
    async function regenChainNodes(d, skipDone) {
        if (!d || d.running) return;
        const meta = getMeta();
        const regenId = String(d.chainId || '').trim();
        // 2026-12-04 危晓：重做出来的也是一份待选，旧稿一律不动——不删、不作废、不挪走。
        //   两个按钮的差别只在扫不扫记账（2026-12-04 审查修：原来 skipDone 没被用到，两个按钮实际一样）。
        //   skipDone=false：清记账（chainNodeStateOf 不再认为做过），整条重新生成，
        //     旧稿因为记账没了会变成残留，与新的并列留在待选里。
        //   skipDone=true：记账不动，已经生成好的节照样算做过，startChainRun 只跑缺的；
        //     旧稿一个字不动，也不变成残留（所以也不会重新生成它们）。
        if (!skipDone && regenId && meta && meta.chain) delete meta.chain[regenId];
        // 重做只重排内存里的本轮清单；存档里的旧稿一个字不改。
        // 两个按钮都清空它：下面 startChainRun 会按记账重算 todo，清单只用来接住本批生成的。
        d.generated = [];
        d.running = false;
        saveMeta();
        log(`链「${(d.chain && d.chain.chain_name) || ''}」` + (skipDone ? '的缺节准备重做（旧稿原样留在待选里）' : '整条重做（旧稿原样留在待选里，新的一份另放）'));
        // 2026-12-04：不再丢号——节点重做时参数多半一模一样，按「参数没变就复用」的规则
        // 正是该接着用原来那个会话。号由 sessionForRun 按「链名 + 参数指纹」重新判断。
        await startChainRun(d);
    }

    /** 逐条生成整条链 */
    async function startChainRun(d) {
        if (!d || d.running) return;
        d.running = true;
        const chain = d.chain;
        // 已经生成过的节点不再重复生成。
        // 2026-12-03（危晓报的 bug）：原来只认内存里的 d.generated，而它只在本轮生成时涨过、
        // 从没写回存档。链条中途失败（真机是上游 502）后刷新，这个数组就回到空，下一轮又从第 1 节
        // 跑起，第 1 节于是有了两份——待选里看着就像「又重复生成了两个节点」。
        // 现在以存档里的事件为准：同一条 chainId 下已有合格稿的节点一律跳过，接着上次中断的位置走。
        const state = chainNodeStateOf(getMeta(), d.chainId, chain);
        const done = new Set(state.done);
        const all = (chain.nodes || []).map((n, i) => (n && n.idx != null) ? parseInt(n.idx, 10) : (i + 1));
        const todo = all.filter(i => !done.has(i));

        // 2026-12-04 危晓：只缺几节时不必整条重来——待选里已经有一批了，就只补缺的（「重做缺的节」）。
        // 一节都没成（刚发生「全部重做一遍」或本来就是新的）才从头把整条生一遍。
        const partial = !!todo.length && todo.length < all.length;
        // 中断时留下的残壳与重复稿：删或留都该用户自己决定，程序静默删掉他看过的草稿不行。
        // 2026-12-04 改：不再弹框劝删。残壳原样留在待选里，只把它的节重新补一份。
        if (state.stranded.length) {
            log(`链「${(chain && chain.chain_name) || ''}」里有 ${state.stranded.length} 份中断残留的草稿，新生成的那份会跟它们并列在待选里`);
        }
        if (!todo.length) { d.running = false; return; }

        const mode = getSettings().chain && getSettings().chain.manual ? 'manual' : 'auto';

        const prefs = Object.assign({}, getDraftPrefs());
        // 链里每个节点各选各的类型，顶层这个主类型不往下传。
        // 必须真的删掉：留着它的话 pickPackFor 会拿顶层类型去挑结构包，
        // 结果「探险探索→战斗冲突→谈判交涉」三段都挂了同一个包。
        delete prefs.eventMainType;

        // 续接点：同一批里刚生成的优先，没有就用存档里最后一节合格稿的收尾状态。
        // 否则中断续跑时 prevExit 是 null，下一节就丢了「上一节怎么收的」这个上下文。
        let prevExit = state.last ? state.last.exitState : null;
        setBusy(true, false, '正在逐条生成事件', 'gen-chain');
        try {
            startProgress('正在生成事件链', 'chain-nodes');
            // 2026-12-04 危晓：只缺几节时不整条重来——partial 时 runChain 只跑缺的节，
            // 已经生成好的留在待选里不动，生成出来的就是补上的那份。
            const made = await runChain(chain, d.chainId, prefs, mode, {
                onNode: async (ev, i, total) => {
                    prevExit = ev.exitState;
                    d.generated.push(ev);
                    S.previewDraftIds.add(ev.id);
                    // 每生成一条就写回存档（2026-12-03）：下一节失败时，这一条不能只活在内存里，
                    // 否则刷新后“继续生成剩下的”会从第 1 节重来，生成出第二份。
                    try { saveChainDraft(d); } catch (e) { /* 存盘失败不影响继续生成 */ }
                    // 2026-12-04：另外把「这一节做完了」记进 meta.chain[chainId]——上面那次 saveChainDraft
                    // 存的是链草稿，换设备或草稿被丢弃后就不在了；记账单独一份，才不会又从第 1 节重跑。
                    try { markChainNodeDone(d.chainId, ev && ev.chain && ev.chain.idx, ev && ev.chain && ev.chain.pos); }
                    catch (e) { /* 记账失败不影响继续生成 */ }
                    log(`链节点 ${ev.chain.pos}/${total} 生成完成：${ev.name}`);
                    repaintPage();
                },
                waitNext: async (nextPos, total) => {
                    // 手动模式：等用户点「下一个」。
                    // 注意不要塞进 document.body —— 那会浮在整页外面，看着像整个界面坏了。
                    // 这时 busy 还开着，所以用一个独立的小提示层，点完立刻收掉。
                    return await new Promise((resolve) => {
                        const mask = el('div', 'eo-chainwait');
                        const bar = el('div', 'eo-chainwait-box');
                        bar.appendChild(el('div', 'eo-hint',
                            `已生成 ${nextPos - 1}/${total} 个节点。设置里开的是逐条确认，点「生成下一个」继续。`));
                        const b = el('button', 'eo-btn eo-btn-primary', '生成下一个');
                        b.type = 'button';
                        b.addEventListener('click', () => { mask.remove(); resolve('go'); });
                        bar.appendChild(b);
                        const stop = el('button', 'eo-btn', '停在这里，剩下的先不要');
                        stop.type = 'button';
                        stop.addEventListener('click', () => { mask.remove(); resolve('stop'); });
                        bar.appendChild(stop);
                        mask.appendChild(bar);
                        document.body.appendChild(mask);
                    });
                },
            }, partial ? { only: todo } : undefined);
            // 这一批里最后生成的那节就是新的续接点
            prevExit = made.length ? made[made.length - 1].exitState : prevExit;
            toast(`事件链生成完成：${made.length} 个事件已放入待选`);
            // 2026-12-02（危晓）：这一批节点都生成完了，这条链的生成工作到此结束，
            // 2026-12-04 改：原来这里把链的号销毁了。现在链名底下留着号与参数指纹，
            // 参数不变的再次生成会复用它，并且那一轮会在提示词里带上「这是重做」。
        } catch (e) {
            error('生成事件链失败：', e);
            // 2026-12-08 危晓：同链骨架——放弃不是失败，别把它写进「生成事件链失败：」后面。
            const msg = String((e && e.message) || e || '').trim();
            toast(/^已放弃等待/.test(msg) ? msg : ('生成事件链失败：' + msg),
                /^已放弃等待/.test(msg) ? undefined : { bad: true });
        } finally {
            d.running = false;
            setBusy(false, null, null, 'gen-chain');
            resetProgress();
        }
    }

    function renderGenPage(page) {
        // 生成页最长，拆成三块各管一段：状态卡、待选事件、新建事件表单（2026-11-02）
        // 2026-11-10 危晓：生成模式挪到整页最顶部，放在待选模块上面。
        // 它决定「这次要生成什么」，待选列表也要按它过滤，所以必须先渲染——
        // 原来它藏在表单内部，视觉上排在待选下面，看着像「待选是主题、模式是附属」。
        // 2026-11-10：进来先把存在对话里的链骨架读回内存，刷新后预览还在。
        // 放在最前面：下面的表单渲染要知道链模式有没有正在做的那条链。
        restoreChainDraft();
        const prefs = getDraftPrefs();
        renderGenModeSwitch(page, prefs);
        renderGenStatus(page, prefs);
        // 待选跟表单分开渲染：事件模式由 renderGenDrafts 出，场景模式另出。
        // 位置都在表单之上——「待选是主题、表单是附属于它的一次生成」这个次序三种模式一致。
        const mode = prefs.__genMode || 'single';
        if (mode === 'scene') {
            renderSceneDrafts(page);
        } else if (mode === 'npc') {
            renderNpcDrafts(page);
        } else if (mode === 'task') {
            // 2026-12-14：任务模式不生成事件，待选区换成待选任务
            renderTaskDrafts(page);
        } else {
            renderGenDrafts(page, mode);
        }
        renderGenForm(page, prefs);

    }

    /** 生成页顶部：当前事件状态卡 */
    function renderGenStatus(page, prefsArg) {
        const prefs = prefsArg || getDraftPrefs();

        // 场景模式说场景的话，不能拿事件的状态卡套上去——
        // 原来这里不分模式，界面已经是「场景」了，状态行还在讲「当前没有进行中的事件…填好事件名和偏好」。
        if ((prefs.__genMode || 'single') === 'npc') {
            const draftsN = listNpcDrafts();
            if (!draftsN.length) return;
            const box = el('div', 'eo-box');
            const tagN = currentChatTag();
            box.textContent = '对话：' + tagN.label + '　待选 ' + draftsN.length + ' 个';
            page.appendChild(box);
            return;
        }

        if ((prefs.__genMode || 'single') === 'scene') {
            // 场景模式不显示对话与待选计数条；待选数量看「待选场景（N）」标题。
            return;
        }

        const ev = getCurrentEvent();

        const statusBox = el('div', 'eo-box');
        // 2026-11-10 危晓：页头写「待选事件链（3/5）」，这里却说「上方有 6 个待选事件」。
        // 根因是这里只数 status === 'draft'，把链节点也算进去了——
        // 3 条链各 2 个节点，6 个节点事件被当成 6 个单事件报出来。
        // 链节点在列表里归组显示在各自链下面，不该混进「待选事件」这个说法里。
        const allDrafts = Object.values((getMeta() || {}).events || {}).filter(e => e && e.status === 'draft');
        const singleN = allDrafts.filter(e => !(e.chain && e.chain.id)).length;
        const chainN = new Set(allDrafts.filter(e => e.chain && e.chain.id)
            .map(e => e.chain.id)).size;
        const draftN = singleN + chainN;
        // 2026-11-10 批 3 第 17 项：标出当前事件来自哪个对话。
        // 存档在 chatMetadata 里、跟着对话走，换对话不会串，但面板不写出处时，
        // 从别的对话切回来或同时开两个窗口就看不出手里这个事件是哪段聊天里开的。
        const tag = currentChatTag();
        // 事件记下的 chatId 与当前对话不一致 = 这条记录不是在这里开的（老存档/被手工改过）。
        // 这时要说出来，而不是照样显示得像本地事件。
        const fromElsewhere = ev && ev.chatId != null && tag.id && String(ev.chatId) !== tag.id;
        const chatLine = ev
            ? `\n来自对话：${tag.label}` + (fromElsewhere ? `（注意：该事件记录在对话 ${String(ev.chatId).slice(-6)}，不是当前对话）` : '')
            : '';
        // 2026-12-14 危晓：没有进行中的事件时，不再显示「当前没有进行中的事件……填好下面的事件名和偏好即可开始」这段。
        // 那句话只有「还没有任何东西」时才出现，实际常常空着一块地方讲废话；
        // 现在这一格只在与当前事件或待选有关时才显示，其余情况整块不出现。
        statusBox.textContent = ev
            ? `进行中：${ev.name}\n开始于 ${String(ev.createdAt || '').slice(0, 19)}\n世界书：${ev.worldBook}　条目已同步`
                + chatLine
                + (draftN ? `\n另有 ${draftN} 个待选事件待处理` : '')
            : (draftN
                ? `当前没有进行中的事件（对话：${tag.label}）。上方有 ${draftN} 个待选`
                    + '（' + [singleN ? `${singleN} 个单事件` : '', chainN ? `${chainN} 条事件链` : '']
                        .filter(Boolean).join('、') + '）'
                : '');
        if (String(statusBox.textContent || '').trim()) page.appendChild(statusBox);

    }

    /** 生成页：待选事件列表（采用 / 丢弃 / 展示大纲 / 编辑） */
    /**
     * 待选事件卡片（2026-11-02 C2）：头、简介、四个操作按钮。
     * 以前这段直接写在生成页的循环里，生成页一拆就跟着长，现在独立成一个组件。
     */
    /**
     * 采用整条链：只采用第一节，其余节点转成「排队中」（2026-11-27 需求 4.34）。
     *
     * 第一节写不进去就整条链保持待选（C6①）——这一步之前什么都没改，所以没有回滚动作。
     * 沿用 2026-11-09 的「整条链一个入口」，只是把「每个节点都写进世界书」改成「只写正在演的那节」。
     *
     * @param {object[]} list 同一条链的待选事件
     */
    async function useChainDrafts(list) {
        const ordered = list.slice().sort((a, b) =>
            ((a.chain && a.chain.pos) || 0) - ((b.chain && b.chain.pos) || 0));
        const chain = (ordered[0] && ordered[0].chain) || {};
        const name = chain.name || '（未命名）';
        // 2026-11-27：这一段原来直接 step() 没开进度，进度条留在面板上、计时从 0 时刻算起，
        // 盘点页因此显示「处理中　已用时 1795766665 秒」。现在正经开一次进度，收尾时清掉。
        startProgress(`采用事件链「${name}」`);
        step(`采用第 1 节`);
        try {
            await commitDraft(ordered[0].id, { allowChain: true });
        } catch (e) {
            error(`采用链「${name}」第 1 节失败：`, e);
            step('第 1 节采用失败', true);
            resetProgress();
            toast('第 1 节采用失败：' + (e && e.message || e) + '\n整条链仍是待选，没有动。', { bad: true });
            return;
        }
        const meta = getMeta();
        const nowIso = new Date().toISOString();
        let queued = 0;
        for (const d of ordered.slice(1)) {
            const ev = meta && meta.events && meta.events[d.id];
            if (!ev) continue;
            ev.status = 'queued';
            ev.queuedAt = nowIso;
            ev.floorBase = null;
            queued++;
        }
        if (queued) saveMeta();
        step(`其余 ${queued} 节已标记排队中`, true);
        resetProgress();
        log(`整条链「${name}」已采用：第 1 节「${ordered[0].name}」已写入世界书，其余 ${queued} 节排队中`);
        toast(queued
            ? `已采用：第 1 节「${ordered[0].name}」写进世界书，后面 ${queued} 节排队；完结这一节会自动接下一节`
            : `整条链「${name}」已采用`);
    }

    /**
     * @param {object} d 待选事件
     * @param {object} [opts] { chainMember }
     *   chainMember 为真时这张卡属于某条链：不画单节点的「采用」「丢弃」，
     *   因为链要走整条采用/丢弃（2026-11-09 危晓：不支持采用丢弃单个节点事件）。
     *   「展示大纲」「编辑」「展示原文」照旧保留，那是查看和修改，不是生效。
     */
    function renderDraftCard(d, opts) {
                const chainMember = !!(opts && opts.chainMember);
                const item = el('div', 'eo-draft');
                const head = el('div', 'eo-draft-head');
                head.appendChild(el('span', 'eo-draft-name', d.name));
                // 2026-11-09：生成失败的链节点必须一眼看得出是废的，
                // 不能让名字正常的空壳混在正常待选里。
                if (d.genFailed) {
                    const flag = el('span', 'eo-bad-flag', '生成失败·不建议采用');
                    flag.title = (d.genFailReasons || []).join('；') || '模型返回的内容是空的';
                    head.appendChild(flag);
                }

                // 2026-11-05 M2 复核：nodes 与 characters 都在 structure 里，按顶层读恒为 0，
                // 待选卡片会一直显示「0 个节点」。
                // characters 是 {helpers:[…], obstructers:[…]} 这种分组对象，
                // 原来数 Object.keys 得到的是「几组」而不是「几个人」，一并改成数人头。
                const n = innerNodesOf(d.outline).length;
                const charsOf = innerField(d.outline, 'characters');
                const c = (charsOf && typeof charsOf === 'object')
                    ? Object.values(charsOf).reduce((a, v) => a + (Array.isArray(v) ? v.length : (v ? 1 : 0)), 0)
                    : 0;
                const meta = [];
                meta.push(`${n} 个节点`);
                if (c) meta.push(`${c} 类角色`);
                if (d.autoNamed) meta.push('自动命名');
                // 2026-11-23 危晓定（需求 §6.3）：卡片上直接看出这件事件有几个收尾、含不含死局
                const endsOf = Array.isArray(d.outline && d.outline.endings) ? d.outline.endings : [];
                if (endsOf.length) {
                    // 2026-11-23 危晓：必然不再单独勾选——只有一条走向时，它本身就是必然的。
                    // 2026-11-25：卡片与节点框统一只显示条数，不再缀「必然」。
                    meta.push(`${endsOf.length} 条走向`);
                }
                // 2026-11-23 需求 `20261123-2004`：节点收获几处，一眼能看出来
                // （内联数，不调 gainsOf——卡片渲染在测试沙箱里跑，少一个桩就炸）
                // 2026-11-23 晚：连带收出每处的编号，卡片上要做「你写的 / 模型落的」对照。
                const gainGot = [];
                {
                    const st0 = (d.outline && d.outline.structure) || {};
                    for (const f of ['nodes', 'objectives', 'rounds', 'threats', 'sites', 'occasions',
                                     'steps', 'knowers', 'phases', 'search_grid', 'rescue_window',
                                     'stages', 'cycle']) {
                        const arr = st0[f];
                        if (!Array.isArray(arr)) continue;
                        arr.forEach((it, idx) => {
                            const g = it && typeof it === 'object' ? String(it.gain || '').trim() : '';
                            if (!g) return;
                            gainGot.push({ at: (it.step || it.idx || (idx + 1)), text: g });
                        });
                    }
                }
                // 2026-11-24 危晓拍板：卡片上的 N 数「用户填了几条」，不是大纲里实际落了几处。
                // 理由：这行字是提醒「你交代过 N 条、模型有没有写全」，写成实际处数就看不出漏写了。
                // 对照块（你写的 / 模型落的）仍然用实际收上来的 gainGot，两件事分开算。
                const gainAsked = Array.isArray(d.prefs && d.prefs.gains)
                    ? d.prefs.gains.filter((x) => String(x || '').trim()).length : 0;
                if (gainAsked || gainGot.length) meta.push(`收获 ${gainAsked || gainGot.length} 处`);
                head.appendChild(el('span', 'eo-draft-meta', meta.join('　')));
                // 2026-11-06 M4.1：没有骨架的类型，字段结构是模型自己发挥的，
                // 与固定骨架对不上。标记出来，采用前提醒一次。
                // 2026-11-14 三期补齐后十三个专用类型都有骨架，只有「其他」会命中这条。
                const draftMain = mainTypeOfOutline(d.outline);
                const isTempStruct = !!(draftMain && !skeletonForType(draftMain));
                if (isTempStruct) {
                    const tag = el('span', 'eo-draft-meta', '（临时结构）');
                    tag.style.color = 'var(--eo-accent)';
                    tag.title = '该类型暂无专用骨架，字段是模型按通用结构自己组织的';
                    head.appendChild(tag);
                }
                item.appendChild(head);

                // 2026-11-23 危晓：卡片上不放收获对照块（他要的是大纲里直接看），
                // 对照信息由大纲正文承担——每步下面本来就有「能得到什么」。

                if (d.brief) item.appendChild(el('div', 'eo-draft-brief', d.brief));

                // 采用/丢弃会真的改状态，和「只是看看」的开关分开摆（2026-11-02）：
                // 以前四个按钮等宽并排，手机上「采用」紧挨「编辑」，误触代价一个是生效一个是展开
                const acts = el('div', 'eo-draft-acts');
                const lookActs = el('div', 'eo-draft-acts-look');
                const useActs = el('div', 'eo-draft-acts-use');
                acts.appendChild(lookActs);
                acts.appendChild(useActs);
                // 2026-11-09 危晓：链不走单节点的采用/丢弃，整条链一个入口
                if (!chainMember) {
                    const btnUse = el('button', 'eo-btn eo-primary eo-press', '采用');
                    btnUse.type = 'button';
                    // 临时结构第一次点「采用」变成「确认采用」，再点一次才真采用。
                    // 项目里没有弹窗组件，都用就地二次确认，跟盘点页「确认/忽略」一个路子。
                    let useArmed = false;
                    if (isTempStruct) {
                        btnUse.textContent = '采用（临时结构）';
                        btnUse.title = '该类型暂无专用骨架，内层字段是模型按通用结构自己组织的';
                    }
                    btnUse.addEventListener('click', async () => {
                        if (isTempStruct && !useArmed) {
                            useArmed = true;
                            btnUse.textContent = '确认采用？';
                            btnUse.title = '采用后盘点页可能列不出进度条目：该类型的字段没有固定骨架，按骨架算的进度项对不上。';
                            return;
                        }
                        btnUse.disabled = true;
                        btnUse.textContent = '正在采用…';
                        try {
                            await commitDraft(d.id);
                            S.activeTab = 'gen';
                            renderPanel();
                        } catch (e) {
                            error('采用待选事件失败：', e);
                            btnUse.disabled = false;
                            btnUse.textContent = '采用';
                            toast('采用失败：' + (e && e.message || e), { bad: true });
                        }
                    });
                    useActs.appendChild(btnUse);

                    const btnDrop = el('button', 'eo-btn eo-press', '丢弃');
                    btnDrop.type = 'button';
                    btnDrop.addEventListener('click', async () => {
                        if (!(await askConfirm(`丢弃待选事件「${d.name}」？该事件尚未写入世界书，丢弃后不保留任何内容。`))) return;
                        discardDraft(d.id);
                        repaintPage();
                    });
                    useActs.appendChild(btnDrop);
                }

                // 「展示原文」只在调试模式开着时给（2026-11-04 危晓要求）：
                // 原来要先点「展示大纲」才能在底下看到原文，想看原文还得先展开几百行大纲。
                // 现在和展示大纲、编辑并排，各管各的。
                const editingMe = S.editingDraftId === d.id;
                if (modelRawOf(d) && debugEnabled()) {
                    const rawOn = S.previewRawDraftIds.has(d.id);
                    const btnRaw = el('button', 'eo-btn eo-btn-toggle' + (rawOn && !editingMe ? ' eo-on' : ''),
                        rawOn && !editingMe ? '收起原文' : '展示原文');
                    btnRaw.type = 'button';
                    // 编辑大纲时不给点（2026-11-04 危晓要求）：编辑状态下这张卡只画编辑器，
                    // 点了也看不到原文，按钮就成了骗人的。关掉编辑自然回来。
                    // 也不挂「?」帮助（2026-11-04 危晓要求）：按钮已经灰着，再挂个问号
                    // 反而多一个要点的小玩意。禁用就是禁用，不加解释。
                    if (editingMe) {
                        btnRaw.disabled = true;
                    } else {
                        btnRaw.addEventListener('click', () => {
                            if (rawOn) S.previewRawDraftIds.delete(d.id);
                            else S.previewRawDraftIds.add(d.id);
                            repaintPage();
                        });
                    }
                    lookActs.appendChild(btnRaw);
                }

                // 展示大纲是开关，但开关态靠文案和左侧竖条表达，不靠底色（2026-11-02）：
                // 底色和「采用」的主按钮长得太像，一眼分不清哪个会真生效
                const showing = isPreviewing(d.id);
                const btnLook = el('button', 'eo-btn eo-btn-toggle' + (showing ? ' eo-on' : ''), showing ? '收起大纲' : '展示大纲');
                btnLook.type = 'button';
                btnLook.addEventListener('click', async () => {
                    if (S.pendingDraftEditDirty && S.editingDraftId === d.id) {
                        if (!(await askConfirm('正在编辑的草稿存在未保存的改动，收起后将丢失。是否继续？'))) return;
                        discardPendingEdit();
                    }
                    if (S.previewDraftIds.has(d.id)) {
                        S.previewDraftIds.delete(d.id);
                        // 收起这一份的预览，如果它正开着编辑器，编辑器也一并退出
                        if (S.editingDraftId === d.id) { S.editingDraftId = null; S.draftEditBuf = null; }
                    } else {
                        S.previewDraftIds.add(d.id);
                    }
                    repaintPage();
                });
                lookActs.appendChild(btnLook);

                const btnEdit = el('button', 'eo-btn eo-btn-toggle' + (S.editingDraftId === d.id ? ' eo-on' : ''),
                    S.editingDraftId === d.id ? '收起编辑' : '编辑');
                btnEdit.type = 'button';
                btnEdit.addEventListener('click', async () => {
                    if (S.editingDraftId === d.id) {
                        await closeDraftEditor();
                        return;
                    } else {
                        // 从别的草稿的编辑框切过来：有未保存改动先问一句，别悄悄丢
                        if (S.pendingDraftEditDirty
                            && !(await askConfirm('另一份草稿存在未保存的改动，切换后将丢失。是否继续？'))) return;
                        discardPendingEdit();
                        S.editingDraftId = d.id;
                        S.draftEditBuf = makeDraftEditBuf(d);
                        S.draftEditIssues = null;
                        S.previewDraftIds.add(d.id);
                    }
                    repaintPage();
                });
                lookActs.appendChild(btnEdit);
                item.appendChild(acts);

                if (S.editingDraftId === d.id) {
                    item.appendChild(renderDraftEditor(d));
                    // 编辑器开着就直接返回这张卡，不再渲染大纲正文（2026-11-02 抽组件时改：
                    // 以前这里是 continue，跳出循环会把后面的草稿全丢掉，界面一片空白，2026-11-01 踩过）
                    return item;
                }

                // 展开时才渲染大纲正文，避免一屏堆几百行
                if (isPreviewing(d.id)) {
                    const body = el('div', 'eo-draft-body');
                    const q = d.parseQuality;
                    if (q && !q.ok) {
                        const bad = el('div', 'eo-bad-box');
                        bad.textContent = '⚠ 这份大纲结构不完整：' + q.missing.join('；');
                        body.appendChild(bad);
                    }
                    const txt = el('div', 'eo-outline-text');
                    // 2026-11-09 危晓：待选大纲不展示事件类型，类型在卡片头已经写明了
                    txt.textContent = renderOutlineText(d.outline, { hideType: true });
                    body.appendChild(txt);
                    item.appendChild(body);
                }

                // 模型原始输出单独一个开关（2026-11-04 危晓要求），不再跟着大纲一起展开。
                // 仍旧只在调试模式开着时给：它是含英文字段名的技术细节，平时摆着容易误读。
                // 点了「展示原文」就直接摊开正文，不再套一层折叠块（2026-11-04 危晓反馈：
                // 按钮写着展示原文、下面还挂一个要点开才知道是什么的折叠块，等于点了两次），
                // 只在顶上留一行小标题说明这段是什么。
                if (modelRawOf(d) && debugEnabled() && S.previewRawDraftIds.has(d.id)
                    && S.editingDraftId !== d.id) {
                    const rawBody = el('div', 'eo-draft-body');
                    rawBody.appendChild(el('div', 'eo-hint', '模型一手输出（排查用，含英文字段名），不随草稿编辑变化。'));
                    const ob = el('div', 'eo-outline-text');
                    ob.textContent = modelRawOf(d);
                    rawBody.appendChild(ob);
                    item.appendChild(rawBody);
                }
                return item;
        return item;
    }

    function renderGenDrafts(page, mode) {
        // 2026-11-10 危晓：待选按生成模式过滤——单事件只列待选事件，事件链只列待选事件链。
        // 以前两种混在一个列表里，选了链还要在一堆单事件草稿底下才看见自己那条链。
        const wantChain = mode === 'chain';
        // 当前进行中的事件：拆函数时它原本在 renderGenStatus 里，
        // 这里要用到（完结/废弃按钮、大纲、原始输出），所以自己取一次（2026-11-02 回归 bug）
        const ev = getCurrentEvent();

        // --- 当前事件 ---
        // 顺序在 2026-11-04 调换过：以前「待选事件」在上面，当前事件挤在下面，
        // 一进生成页先看到一堆还没生效的草稿，反而看不到正在跑的是哪件事。
        // 现在当前事件在上，跟它的盘点、完结、废弃、大纲、原文一起收成一组子项。
        if (ev) {
            const evHead = el('div', 'eo-sec eo-sec-inline');
            evHead.appendChild(el('span', null, `当前事件 · ${ev.name || '（未命名）'}`));
            attachHelp(evHead, '当前进行中的事件。该事件已写入世界书，以下各项均针对它：'
                + '去盘点这一页改节点进度、完结或废弃把它收掉、事件大纲和模型原始输出看它这次生成的内容。');
            page.appendChild(evHead);

            const opOut = el('div', 'eo-hint');
            const row = el('div', 'eo-row');

            const btnInv = el('button', 'eo-btn eo-primary', '去盘点这一页');
            btnInv.addEventListener('click', () => { S.activeTab = 'inv'; S.statusSubTab = 'event'; renderPanel(); });
            row.appendChild(btnInv);

            const btnDone = el('button', 'eo-btn', '完结');
            btnDone.addEventListener('click', async () => {
                if (!(await askConfirm(`确认完结「${ev.name}」？世界书条目会被删除，事件卡转为历史。`))) return;
                btnDone.disabled = true;
                opOut.className = 'eo-hint';
                opOut.textContent = '处理中…';
                try {
                    await closeEvent(false);
                    opOut.className = 'eo-ok';
                    opOut.textContent = '已完结。';
                    repaintPage();
                } catch (e) {
                    opOut.className = 'eo-bad';
                    opOut.textContent = '失败：' + (e && e.message || e);
                } finally { btnDone.disabled = false; }
            });
            row.appendChild(btnDone);

            const btnAb = el('button', 'eo-btn', '废弃');
            btnAb.addEventListener('click', async () => {
                if (!(await askConfirm(`确认废弃「${ev.name}」？世界书条目会被删除，事件卡转为历史。`))) return;
                btnAb.disabled = true;
                opOut.className = 'eo-hint';
                opOut.textContent = '处理中…';
                try {
                    await closeEvent(true);
                    opOut.className = 'eo-ok';
                    opOut.textContent = '已废弃。';
                    repaintPage();
                } catch (e) {
                    opOut.className = 'eo-bad';
                    opOut.textContent = '失败：' + (e && e.message || e);
                } finally { btnAb.disabled = false; }
            });
            row.appendChild(btnAb);

            // 大纲与原文各一个开关，和待选卡那边的「展示大纲 / 展示原文」同一套用法（2026-11-04 危晓要求）。
            // 以前这两块是自动展开的折叠块，原始输出还压在大纲底下，想看原文得先展开几百行大纲。
            const hasOutline = !!renderOutlineText(ev.outline);
            const canRaw = !!modelRawOf(ev) && debugEnabled();
            if (hasOutline) {
                const btnOutline = el('button', 'eo-btn eo-btn-toggle' + (S.currentShowOutline ? ' eo-on' : ''),
                    S.currentShowOutline ? '收起大纲' : '展示大纲');
                btnOutline.type = 'button';
                btnOutline.addEventListener('click', () => {
                    S.currentShowOutline = !S.currentShowOutline;
                    repaintPage();
                });
                row.appendChild(btnOutline);
            }
            if (canRaw) {
                const btnRaw = el('button', 'eo-btn eo-btn-toggle' + (S.currentShowRaw ? ' eo-on' : ''),
                    S.currentShowRaw ? '收起原文' : '展示原文');
                btnRaw.type = 'button';
                btnRaw.addEventListener('click', () => {
                    S.currentShowRaw = !S.currentShowRaw;
                    repaintPage();
                });
                row.appendChild(btnRaw);
            }
            page.appendChild(row);
            page.appendChild(opOut);

            // 解析质量有问题时，先在顶上摆一条红色警示——不能让残缺的大纲看起来像正常的
            const q = ev.parseQuality;
            if (q && !q.ok) {
                const bad = el('div', 'eo-bad-box');
                bad.textContent = '⚠ 这次生成的大纲结构不完整：' + q.missing.join('；')
                    + '。节点进度将无法正常跟踪。可把当前事件废弃后在生成页重新生成，或到日志页查看模型原始输出。';
                page.appendChild(bad);
            }

            // 点「展示大纲」就直接摊开（2026-11-04 危晓要求）：不再套折叠块，
            // 否则点了按钮还得多点一次才看得到内容，和原文那边一个道理
            if (hasOutline && S.currentShowOutline) {
                page.appendChild(el('div', 'eo-hint', '事件大纲'));
                // 用 outline-text 而不是 eo-box：后者有 220px 高度上限，
                // 大纲几百行会被压在一条小滚动条里，看起来就像没有排版
                const ob = el('div', 'eo-outline-text');
                ob.textContent = renderOutlineText(ev.outline);
                page.appendChild(ob);
            }
            // 模型原始输出只在调试模式开着时给（2026-11-02 危晓要求）：
            // 它是排查用的技术细节，平时摆着只会让人误点或误读，关掉后整块不渲染。
            // 和待选卡一致：点了就摊开，不再套一层折叠块（2026-11-04）
            if (canRaw && S.currentShowRaw) {
                page.appendChild(el('div', 'eo-hint', '模型一手输出（排查用，含英文字段名），不随草稿编辑变化。'));
                const ob = el('div', 'eo-box');
                ob.textContent = modelRawOf(ev);
                page.appendChild(ob);
            }
        }

        // --- 待选事件 ---
        // 生成只产出待选，不写世界书；点「采用」才真正生效。
        // 这样反复重生成不会来回写删世界书条目。
        // 2026-11-04 起挪到当前事件下面：先看正在跑的，再看攒着的候补。
        // 2026-11-10：按生成模式过滤，单事件只列待选事件、链只列待选事件链。
        const drafts = Object.values((getMeta() || {}).events || {})
            .filter(e => e && e.status === 'draft')
            .filter(e => (e && e.chain && e.chain.id ? wantChain : !wantChain))
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        if (drafts.length) {
            // 2026-11-10 危晓：已按模式过滤，标题只说当前这一类，不用再把两类混着报。
            const dSingles = drafts.filter(x => !(x && x.chain && x.chain.id));
            const dChains = new Set(drafts.filter(x => x && x.chain && x.chain.id).map(x => x.chain.id));
            const dHead = el('div', 'eo-sec eo-sec-inline');
            dHead.appendChild(el('span', null, wantChain
                ? `待选事件链（${dChains.size}）`
                : `待选事件（${dSingles.length}）`));

            page.appendChild(dHead);

            // M16：待选里同一条链的事件归组显示。
            // 链的三个事件是各自独立的条目（各自写世界书、各自采用），
            // 但列表上摊平了会看不出它们是一家，所以按 chain.id 分块，
            // 块头写「第 N/M 个节点」。单事件照旧一条一条平铺。
            const draftBox = el('div', 'eo-drafts');
            const chainGroups = new Map();
            const singles = [];
            for (const d of drafts) {
                const cid = d && d.chain && d.chain.id;
                if (cid) {
                    if (!chainGroups.has(cid)) chainGroups.set(cid, []);
                    chainGroups.get(cid).push(d);
                } else {
                    singles.push(d);
                }
            }
            for (const [cid, list] of chainGroups) {
                list.sort((a, b) => (a.chain.pos || 0) - (b.chain.pos || 0));
                const head = list[0].chain;
                // 2026-11-10 危晓：每条待选链要能折叠展开。
                // 一条链好几个节点，展开后占满一屏，几条链一起摆着找起来费劲。
                // 用 details 而不是自己做开关：它自带状态、自带无障碍语义，
                // 折叠状态按 chain.id 记在模块里，重绘后仍开着。
                const g = el('details', 'eo-chaindraft');
                const openKey = 'draftChain/' + cid;
                g.open = openPrefGroups.has(openKey);
                g.addEventListener('toggle', () => {
                    if (g.open) openPrefGroups.add(openKey);
                    else openPrefGroups.delete(openKey);
                });
                // 块头做成 summary：点空白处折叠/展开
                const headRow = el('summary', 'eo-chaindraft-head-row');
                // 2026-11-24 危晓：这里原来用 div，块级元素会另起一行，
                // 于是折叠三角（::before）单独一行、链名被挤到下一行。改成 span 就同行了。
                headRow.appendChild(el('span', 'eo-chaindraft-head',
                    `事件链：${head.name || '（未命名）'}`
                    + `（${list.length}/${head.total || list.length} 个节点）`));


                // 整条链的采用 / 丢弃（2026-11-09 危晓：不支持采用丢弃单个节点事件）。
                // 节点的操作按钮在各自卡片上已经隐藏，这里给整条链一个出口。
                const headActs = el('div', 'eo-row');
                const btnUseChain = el('button', 'eo-btn eo-btn-primary', '采用整条链');
                btnUseChain.type = 'button';
                btnUseChain.title = '按节点顺序把这条链的事件依次采用';
                btnUseChain.disabled = !!S.busy;
                btnUseChain.addEventListener('click', async () => {
                    if (!(await askConfirm(`采用整条事件链「${head.name || '未命名'}」（共 ${list.length} 节）？`
                        + '\n只把第 1 节写进世界书，其余节点排队；每完结一节自动接下一节。'))) return;
                    await useChainDrafts(list);
                    repaintPage();
                });
                headActs.appendChild(btnUseChain);

                const btnDropChain = el('button', 'eo-btn', '丢弃整条链');
                btnDropChain.type = 'button';
                btnDropChain.disabled = !!S.busy;
                btnDropChain.addEventListener('click', async () => {
                    if (!(await askConfirm(`丢弃整条事件链「${head.name || '未命名'}」（共 ${list.length} 节）？\n丢弃后不可恢复。`))) return;
                    for (const dd of list) discardDraft(dd.id);
                    log(`丢弃整条链「${head.name || '未命名'}」，共 ${list.length} 个节点`);
                    repaintPage();
                });
                headActs.appendChild(btnDropChain);
                // 2026-11-10：这两个按钮在 summary 里，点按钮会顺带触发折叠/展开。
                // preventDefault 才是拦 summary 折叠的关键——summary 的折叠是默认行为，
                // 光 stopPropagation 挡不住。这里一并拦掉，让按钮只管按钮的事。
                for (const b of [btnUseChain, btnDropChain]) {
                    b.addEventListener('click', (ev) => {
                        ev.preventDefault();
                        ev.stopPropagation();
                    });
                }
                headRow.appendChild(headActs);
                g.appendChild(headRow);

                g.appendChild(headRow);

                for (const d of list) g.appendChild(renderDraftCard(d, { chainMember: true }));
                draftBox.appendChild(g);
            }
            for (const d of singles) {
                draftBox.appendChild(renderDraftCard(d, { chainMember: false }));
            }
            page.appendChild(draftBox);
        }

        // 2026-11-26 晚 危晓：这个区块标题删掉，待选卡片直接列出来即可
        void ev;
    }

    /** 生成页：新建事件的表单与事件参数 */
    /**
     * 事件参数区（M16 抽出，2026-11-09）。
     *
     * 原来这段直接写在 renderGenForm 里，靠着页面级的 prefs / groupMode 闭包工作。
     * 事件链要「每个节点各配一份参数」，所以必须能对着一份任意 prefs 渲染一整块——
     * 不抽出来的话，链里三个节点就得把这几百行复制三遍。
     *
     * @param {HTMLElement} page 挂到哪儿
     * @param {object} prefs 这一份参数（链里每个节点各一份，互不干扰）
     * @param {object} opts { groupMode, repaint, title }
     */
    /**
     * 一行「标签 + 下拉」的通用构造（M16 从 renderPrefsBlock 里提出来，2026-11-09）。
     *
     * 这两个原来定义在 renderPrefsBlock 内部。链模式重写时参数区被抽成独立函数，
     * 它们跟着进了那个作用域，而外面的难度等级下拉还在调它们，
     * 于是一调就 ReferenceError，整页渲染到那一行就断了——
     * 表现就是「难度等级的文字描述在，下拉框和下面全都没了」。
     */
    function makeSelect(row, labelText, options, current, onChange, desc) {
        // 2026-11-22：labelText 传空就不生成标签。有些地方上一行已经有节标题，
        // 再给一行同名标签等于把「难度等级」写了两遍（生成页就踩过）
        if (labelText) {
            const lab = el('label', null, labelText);
            lab.style.minWidth = '92px';
            row.appendChild(lab);
            // 有说明就挂个问号，跟在标签后头；没说明就什么都不加
            if (desc) {
                attachHelp(lab, desc, true);
                lab.style.display = 'flex';
                lab.style.alignItems = 'center';
                lab.style.gap = '4px';
                // 问号占位置，最小宽度放开，避免标签被挤或被撑宽
                lab.style.minWidth = 'auto';
                lab.style.flex = '0 0 auto';
            }
        }
        const sel = el('select', 'eo-sel');
        sel.style.flex = '1';
        for (const opt of options) {
            const o = el('option', null, opt.label);
            o.value = opt.value;
            sel.appendChild(o);
        }
        sel.value = current;
        sel.addEventListener('change', () => onChange(sel.value));
        row.appendChild(sel);
        return sel;
    }

    function makePrefSelect(pfs, key, labelText, options, desc) {
        const row = el('div', 'eo-row');
        const cur = pfs[key] || (options[0] && options[0].value) || PREF_AUTO_NEW;
        const custom = customValueOf(pfs, key);
        // 当前值不在选项里 = 用户手打过一句，下拉要选中「自定义…」并把那句话回填进输入框
        // 设置页预存的那些手写取值也拼进来，排在「＋ 自定义…」之前，选了就等于选了一句原话
        const preset = getPrefPresetExtra(key, (pfs && pfs.eventMainType) || '')
            .filter(x => !options.some(o => o.value === x));
        const base = options.map(o => ({ value: o.value, label: o.label }))
            .concat(preset.map(x => ({ value: x, label: '倍 · ' + x })));
        const selOpts = base.concat([{ value: PREF_CUSTOM_OPTION, label: '＋ 自定义…' }]);
        const sel = makeSelect(row, labelText,
            selOpts,
            custom ? PREF_CUSTOM_OPTION : (base.some(o => o.value === cur) ? cur : selOpts[0].value),
            (v) => {
                if (v === PREF_CUSTOM_OPTION) {
                    // 从内置切到自定义：先清掉旧值，等用户打字再填
                    pfs[key] = '';
                    paintCustom('');
                    inp.focus();
                } else {
                    pfs[key] = v;
                    inputWrap.style.display = 'none';
                }
                persistGenForm();
            },
            desc);
        row.appendChild(sel);
        
        // 自定义输入区：默认隐藏，只有选中「自定义…」时才出现
        const inputWrap = el('div', 'eo-row eo-customrow');
        const inp = elAuto(null, custom, '直接填写所需内容，例如：只保留一处致命因素');
        inp.style.flex = '1';
        const paintCustom = (v) => {
            inp.value = v;
            inputWrap.style.display = '';
        };
        inputWrap.style.display = custom ? '' : 'none';
        inp.addEventListener('input', () => {
            pfs[key] = inp.value;
            persistGenForm();
        });
        // 打完回车收起来，看着像确认过了
        inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
        });
        inputWrap.appendChild(el('span', 'eo-hint', '↳'));
        inputWrap.appendChild(inp);
        // 2026-11-16：硬约束项（威胁波次这类）的取值决定骨架里写几条。
        // 手打的内容若不在档位上，行数就由模型按原话判断——这一点必须当场说清。
        // 真机踩过一次：用户填「无」，那一档当时不存在，行数约束被静默跳过，模型写了 3 波。
        const hardHint = isHardRowKey(key, (pfs && pfs.eventMainType) || '')
            ? el('div', 'eo-hint',
                '此项决定骨架中的条目数量。手写内容不属于上方档位时，条目数量由模型依据原文判断；'
                + '想要确定的条数，请从档位里选。')
            : null;
        if (hardHint) inputWrap.appendChild(hardHint);
        row.appendChild(inputWrap);
        return row;
    }

    /**
     * 走向难易的下拉（2026-12-07 危晓定）。
     *
     * 分工要说清：模型在产出里写什么词不归这里管，它写「常见」就原样存着，
     * 语义由提示词约束；用户能选的始终是固定三档加「＋ 自定义…」。
     * 早先那版把模型写的非三档值动态塞进选项，等于让模型输出改动了用户的选项集，已废弃。
     *
     * 自定义是自由文本，用户写什么就存什么，生成时原样进提示词。
     *
     * @param {string} emptyLabel 空档那一项的文字，单事件与链节点统一用「（由剧情定）」
     * @param {string} cur 当前值
     * @param {(v:string)=>void} onPick 选中或输入时的回调
     * @returns {{sel:HTMLElement, wrap:HTMLElement}} 下拉与自定义输入区，调用方自己摆位置
     */
    function buildLikelihoodPicker(emptyLabel, cur, onPick) {
        const STD = ['', '顺理成章', '须费周章', '条件苛刻'];
        const CUSTOM = '__eo_lk_custom__';
        const now = String(cur || '');
        const isStd = STD.includes(now);
        const opts = STD.map(v => ({ value: v, label: v === '' ? emptyLabel : v }))
            .concat([{ value: CUSTOM, label: '＋ 自定义…' }]);
        const sel = el('select', 'eo-sel');
        const want = isStd ? now : CUSTOM;
        opts.forEach((o) => {
            const opt = el('option', null, o.label);
            opt.value = o.value;
            if (want === o.value) opt.selected = true;
            sel.appendChild(opt);
        });
        const wrap = el('div', 'eo-row eo-customrow');
        const inp = elAuto(null, isStd ? '' : now, '直接填写，例如：常见');
        inp.style.flex = '1';
        wrap.appendChild(el('span', 'eo-hint', '↳'));
        wrap.appendChild(inp);
        wrap.style.display = isStd ? 'none' : '';
        sel.addEventListener('change', () => {
            if (sel.value === CUSTOM) {
                wrap.style.display = '';
                inp.focus();
                onPick(String(inp.value || '').trim());
            } else {
                wrap.style.display = 'none';
                onPick(sel.value);
            }
        });
        inp.addEventListener('input', () => { onPick(String(inp.value || '').trim()); });
        return { sel, wrap };
    }

    /**
     * 主类型的选项构造（2026-12-07 抽取）。
     *
     * 单事件页与链节点编辑器都要按 getMainTypes() 铺一遍，并把没骨架的类型标出来。
     * 两边唯一的差别是「其他」那一项的文案——所以文案当参数传，别在函数里分叉。
     *
     * 只抽「选项怎么造」，选择器本身与换类型的处理各留各的：
     * 单事件那套还带自定义类型增删与「切类型时把值存回旧类型名下」，链节点没有这些。
     *
     * @param {string} otherLabel 「其他」那一项显示什么
     * @returns {HTMLElement[]} 可直接 append 进 select 的 option 列表
     */
    function buildMainTypeOptions(otherLabel) {
        const out = [];
        for (const t of getMainTypes()) {
            // 2026-11-06 M4.1：没有骨架的类型在后面标出来。
            // 2026-11-14 三期补齐后十三个专用类型都有骨架了，这条标注留着防将来漏配。
            // M6（2026-11-06）：「其他」有骨架（通用六字段）但没有专属示例，按兜底说明来标。
            let label = t;
            if (t === '其他') label = otherLabel;
            else if (!skeletonForType(t)) label = t + '（骨架未完成）';
            const o = el('option', null, label);
            o.value = t;
            out.push(o);
        }
        return out;
    }

    /**
     * 次类型的多选按钮组（2026-12-07 抽取，纯搬运不改行为）。
     *
     * 两边原本各写一份，共同骨架一样：getSubTypes() 铺按钮、点一下选中/取消、
     * 满 MAX_SUB_TYPES 拦住并提示。差别用 cfg 开关，不在函数里分叉：
     *   includeDeleted —— 把「已选但从列表删掉」的次类型也铺出来（单事件有，链节点原本没有）
     *   warnStyle      —— 满额时计数变红（单事件有）
     *   customEntry    —— 末尾挂「＋ 自定义」（单事件有）
     *
     * @returns {HTMLElement} label + 按钮组 + 计数
     */
    function buildSubTypePicker(cfg) {
        const max = cfg.max;
        const wrap = el('div', 'eo-row eo-subtype-wrap');
        wrap.appendChild(el('label', null, '次类型'));
        const box = el('div', 'eo-subtypes');
        const selSet = new Set(Array.isArray(cfg.current) ? cfg.current.filter(Boolean) : []);
        const counter = el('span', 'eo-hint', '');
        const paintCounter = () => {
            counter.textContent = `已选 ${selSet.size}/${max}`;
            if (cfg.warnStyle) counter.className = selSet.size >= max ? 'eo-warn' : 'eo-hint';
        };
        paintCounter();
        const list = getSubTypes().slice();
        if (cfg.includeDeleted) {
            // 选中的次类型里可能有已经从列表删掉的，也要显示出来，否则用户看不见自己选了什么
            for (const t of selSet) if (!list.includes(t)) list.push(t);
        }
        for (const t of list) {
            const b = el('button', 'eo-btn eo-subtype' + (selSet.has(t) ? ' eo-subtype-on' : ''), t);
            b.type = 'button';
            b.addEventListener('click', () => {
                if (selSet.has(t)) {
                    selSet.delete(t);
                } else {
                    if (selSet.size >= max) {
                        // 满额时两边的提示方式不同：单事件把计数染红并写在那行，
                        // 链节点只往运行日志写一句。用 cfg.onLimitHit 分流，不在这里分叉。
                        if (cfg.onLimitHit) cfg.onLimitHit(`最多选 ${max} 个，先取消一个再选`);
                        else {
                            counter.textContent = `最多选 ${max} 个，先取消一个再选`;
                            counter.className = 'eo-bad';
                        }
                        return;
                    }
                    selSet.add(t);
                }
                b.className = 'eo-btn eo-subtype' + (selSet.has(t) ? ' eo-subtype-on' : '');
                paintCounter();
                cfg.onChange(Array.from(selSet));
            });
            box.appendChild(b);
        }
        if (cfg.customEntry) {
            // 自定义次类型入口：加完如果还有名额就顺手选中，省一次点击
            const b = el('button', 'eo-btn eo-subtype', '＋ 自定义');
            b.type = 'button';
            b.addEventListener('click', () => {
                const name = cfg.onCustom ? cfg.onCustom() : '';
                if (!name) return;
                if (selSet.size < max && !selSet.has(name)) {
                    selSet.add(name);
                    cfg.onChange(Array.from(selSet));
                }
                // 自定义类型加完要重画整块界面，新类型才会出现在按钮组里（单事件页用）
                if (cfg.onCustomDone) cfg.onCustomDone();
            });
            box.appendChild(b);
        }
        wrap.appendChild(box);
        wrap.appendChild(counter);
        return wrap;
    }

    /**
     * 桥段要求输入框（2026-12-07 抽取）。
     *
     * 单事件页与链节点编辑器各写过一份，差别只有三样：行数、占位示例、标题要不要挂 eo-hint 样式。
     * 三样都当参数传。
     *
     * @param {object} pfs 存 promptHint 的那个 prefs
     * @param {object} cfg { rows, placeholder, hintTitle, onChange }
     * @returns {HTMLElement[]} 标题与输入框，调用方依次 append
     */
    function buildHintSection(pfs, cfg) {
        const lab = makeSectionLabel('桥段要求', '一行一个桥段，多个桥段用换行分开。');
        if (cfg.hintTitle) lab.classList.add('eo-hint');
        const inp = el('textarea', 'eo-input eo-textarea');
        inp.rows = cfg.rows || 2;
        if (cfg.placeholder) inp.placeholder = cfg.placeholder;
        inp.value = pfs.promptHint || '';
        inp.addEventListener('input', () => {
            pfs.promptHint = inp.value;
            if (cfg.onChange) cfg.onChange();
        });
        return [lab, inp];
    }

    /**
     * 期望结局的标题与输入框（2026-12-07 抽取）。
     *
     * 两边都必填、都标星、都用 textarea；差别是行数、占位示例、标题样式与悬停说明。
     * 难易下拉不在这里——它由 buildLikelihoodPicker 单独造，调用方自己摆。
     *
     * @param {object} pfs 存 goal 的那个 prefs
     * @param {object} cfg { rows, placeholder, title, hintTitle, onChange }
     * @returns {HTMLElement[]} 标题与输入框
     */
    function buildGoalSection(pfs, cfg) {
        const lab = makeSectionLabel('期望结局', null);
        if (cfg.hintTitle) lab.classList.add('eo-hint');
        const star = el('span', null, '*');
        star.style.color = 'var(--eo-danger)';
        star.style.marginLeft = '2px';
        lab.appendChild(star);
        if (cfg.title) lab.title = cfg.title;
        const inp = el('textarea', 'eo-input eo-textarea');
        inp.rows = cfg.rows || 3;
        if (cfg.placeholder) inp.placeholder = cfg.placeholder;
        inp.value = pfs.goal || '';
        inp.addEventListener('input', () => {
            pfs.goal = inp.value;
            if (cfg.onChange) cfg.onChange();
        });
        return [lab, inp];
    }

    /**
     * 一条走向的行渲染（2026-12-07 抽取）。
     *
     * 单事件页的 renderGenEndings 与链节点的 renderNodeEndings 各写过一份，
     * 「触发 / 结果 / 难易 / 删除」四块两边一字不差，差别只有三样，全部用 cfg 开关：
     *   chain        —— 有「接着」下拉（选下一个节点或结束）；单事件没有
     *   warnNoResult —— 填了触发却没写结果时给一行红字提醒；链节点没有
     *   onDelete     —— 删掉这一条之后各自怎么收尾（单事件重画+落盘，链节点还要镜像回 prefs）
     *
     * @param {object} ed 这一条走向 {when, result, likelihood, to}
     * @param {number} ei 下标，删的时候用
     * @param {object} cfg { onChange, warnNoResult, chain:{others,onPickTo}, onDelete, delMarginAuto }
     * @returns {HTMLElement} 一行
     */
    function buildEndingRow(ed, ei, cfg) {
        const row = el('div', 'eo-nodetrig-row');

        const l1 = el('div', 'eo-trig-line');
        l1.appendChild(el('span', 'eo-hint', '触发'));
        const when = el('textarea', 'eo-auto');
        when.rows = 1;
        when.value = String(ed.when || '');
        when.placeholder = '该结局的触发条件';
        autoGrow(when);
        when.addEventListener('input', () => {
            ed.when = when.value;
            if (cfg.onChange) cfg.onChange();
        });
        l1.appendChild(when);
        row.appendChild(l1);

        const l2 = el('div', 'eo-trig-line');
        // 2026-11-23 危晓：必填项标星号——「结果」是走向里唯一必填的
        const rLab = el('span', 'eo-hint', '结果');
        const rStar = el('span', null, '*');
        rStar.style.color = 'var(--eo-danger)';
        rStar.style.marginLeft = '1px';
        rLab.appendChild(rStar);
        rLab.title = '必填';
        l2.appendChild(rLab);
        const res = el('textarea', 'eo-auto');
        res.rows = 1;
        res.value = String(ed.result || '');
        res.placeholder = '该结局内容';
        autoGrow(res);
        res.addEventListener('input', () => {
            ed.result = res.value;
            if (cfg.onChange) cfg.onChange();
        });
        l2.appendChild(res);
        row.appendChild(l2);

        // 第三行：单事件是「难易 + 删除」，链节点是「接着 + 难易 + 删除」
        const l3 = el('div', 'eo-trig-line');
        if (cfg.delMarginAuto) l3.style.gap = '12px';   // 2026-11-23：难易与删除按钮之间留开距离

        if (cfg.chain) {
            const sel = el('select', 'eo-sel');
            const oEnd = el('option', null, '链到此结束');
            oEnd.value = 'end';
            if (String(ed.to || 'end') === 'end') oEnd.selected = true;
            sel.appendChild(oEnd);
            for (const ix of (cfg.chain.others || [])) {
                const o = el('option', null, `节点 ${ix}`);
                o.value = String(ix);
                if (String(ed.to) === String(ix)) o.selected = true;
                sel.appendChild(o);
            }
            sel.addEventListener('change', () => {
                ed.to = sel.value;
                if (cfg.chain.onPickTo) cfg.chain.onPickTo();
            });
            l3.appendChild(el('span', 'eo-hint', '接着'));
            l3.appendChild(sel);
        }

        // 2026-12-07 危晓定（乙）：用户能选的是固定三档加「＋ 自定义…」；
        // 模型写了什么不参与这个选项集，语义由提示词约束。
        // 2026-11-23 危晓：左边的「（不填）」看不出在选什么，加个词
        l3.appendChild(el('span', 'eo-hint', '难易'));
        {
            // 2026-12-08 危晓：空档的说法统一成「（由剧情定）」，单事件与链节点一致。
            const pk = buildLikelihoodPicker('（由剧情定）', ed.likelihood, (v) => {
                ed.likelihood = v;
                if (cfg.onChange) cfg.onChange();
            });
            l3.appendChild(pk.sel);
            l3.appendChild(pk.wrap);
        }

        const del = el('button', 'eo-btn eo-btn-del', '×');
        del.type = 'button';
        if (cfg.delMarginAuto) del.style.marginLeft = 'auto';   // 2026-11-23：推到行尾
        del.title = '删掉这条走向';
        del.addEventListener('click', () => {
            if (cfg.onDelete) cfg.onDelete(ei);
        });
        l3.appendChild(del);
        row.appendChild(l3);

        // 2026-11-23 危晓：结果是必填项。填了触发却没写结果的行，生成时按不存在处理，
        // 界面上要标出来，否则用户以为它算一条。链节点那侧原本没有这条提醒，用开关保持原样。
        if (cfg.warnNoResult && !String(ed.result || '').trim() && String(ed.when || '').trim()) {
            const warn = el('div', 'eo-hint', '此条未填写结果；结果属必填项，生成时按不存在处理');
            warn.style.color = 'var(--eo-danger)';
            row.appendChild(warn);
        }
        return row;
    }

    /**
     * 「额外要求」单独一行（2026-11-14 危晓要求挪到事件参数上面）。
     * 原来它长在 renderPrefsBlock 的末尾，被埋在「危险程度」「时间压力」等折叠块下面，
     * 想提一句额外要求得先翻过整片参数区。挪开之后归「想要什么」那一组，
     * 和事件目的、框架提示摆在一起，顺序才对。
     * 调用方：单事件页、链节点编辑器，都在渲染参数区之前调它。
     */
    function renderExtraRow(prefs) {
        const extraRow = el('div', 'eo-row');
        extraRow.appendChild(el('label', null, '额外要求'));
        const extraInput = elAuto(null, prefs.extra || '无', '不填就写「无」');
        extraInput.addEventListener('input', () => { prefs.extra = extraInput.value; persistGenForm(); });
        extraInput.addEventListener('change', persistGenForm);
        extraInput.style.flex = '1';
        extraRow.appendChild(extraInput);
        return extraRow;
    }


    function renderPrefsBlock(page, prefs, opts) {
        opts = opts || {};
        const groupMode = opts.groupMode || {};
        const PREF_TITLE = opts.title || '事件参数';
        const ATTR = opts.attrPrefix || 'pref';

                // 事件参数标题旁带「沿用上次」（2026-11-02）：上次那套就在 genForm 里，
                // 以前只有「重置为默认」，想回到上次的配置只能一项一项点回来。
                // 问号挂在这一行上、排在按钮右边（2026-11-04 危晓要求）：
                // 以前是挂在按钮内部，看上去像按钮里带了个问号，现在挪到框外
                const prefSec = el('div', 'eo-sec eo-sec-inline');
                prefSec.appendChild(el('span', null, PREF_TITLE));
                const btnLast = el('button', 'eo-btn', '沿用上次');
                // 链里每个节点各有一份参数，「沿用上次」是全局概念，节点里没有意义
                if (opts.showLast === false) btnLast.style.display = 'none';
                btnLast.type = 'button';
                btnLast.addEventListener('click', () => {
                    const last = loadGenForm();
                    if (!last.prefs) { toast('暂无上次使用的配置；完成一次生成后显示'); return; }
                    // prefs 与 groupMode 是同一份工作区引用，原地覆盖就够了
                    const fresh = Object.assign(defaultPrefs(), last.prefs);
                    for (const k of Object.keys(prefs)) delete prefs[k];
                    Object.assign(prefs, fresh);
                    if (last.groupModes) Object.assign(groupMode, last.groupModes);
                    persistGenForm();
                    log('事件参数已沿用上次的配置');
                    if (opts.repaint) opts.repaint();
                });
                prefSec.appendChild(btnLast);
                // 2026-11-10 危晓：标题行那个问号原来挂的是「沿用上次」的说明，
                // 点开看到的是按钮怎么用，跟标题对不上（真机截图报的）。
                // 现在各归各位：说明文本挪到按钮的 title 上（悬停可见，不占地方、也不多一个问号），
                // 标题行的问号只解释标题本身。问号仍然挂在标题行上，不在按钮边框里。
                btnLast.title = '把下面这套事件参数恢复成上一次用过的那一套。上次的值一直留着，'
                    + '点「重置为默认」才会清掉。已经在用上次那套时这个按钮不会亮。';
                page.appendChild(prefSec);

                // 2026-12-08 危晓：原先这里有一行只读灰字报「本次生效参数：N 项」，已整块删除。
                // 依赖它的 changedPrefCount（08-ooc.js）一并删掉，不留无人调用的函数。

                // 单项下拉（大致模式下的档位、详细模式下的子项都用它）
                /**
                 * 带「自定义」的偏好下拉（2026-11-04 危晓要求：让用户直接手动输入内容）。
                 * 不做成「再新增一个档位」——档位是设置页里预先编好的成套取值，
                 * 这里给的是「这一项我就要这么写」的一次性输入。
                 * 选中「＋ 自定义…」后旁边就长出一个输入框，边打边同步进 prefs，
                 * 切回任意内置选项时自定义值自动作废，不会留下一条看不见的脏数据。
                 * @param {string} key prefs 里的键
                 * @param {Array<{value:string,label:string}>} options 内置选项（第一项通常是自行设定）
                 * @returns {HTMLElement} 一行，直接 append 到容器
                 */
        
                // 重绘某个分组的内容区（折叠壳与按钮不动）
                function paintGroup(groupName, body, hintSpan) {
                    body.textContent = '';
                    // 2026-12-07 加的一层兜底：没有预设的组没有档位可填，
                    // 若按默认的 rough 走，打开只有一个空的「自动」下拉，什么都调不了，
                    // 所以落到 detail 直接列出子项。
                    //
                    // 2026-12-08 补注：当前 PREF_PRESETS 覆盖了 pd() 用到的全部组，这条分支走不到。
                    // 留着是因为将来新加一组却忘了配预设时，它会替那种情况兜住，不至于把组锁死。
                    const hasPreset = !!(PREF_PRESETS[groupName] && (PREF_PRESETS[groupName].options || []).length);
                    const mode = hasPreset ? (groupMode[groupName] || 'rough') : 'detail';

                    const def = PREF_PRESETS[groupName];
                    // 2026-11-06 M4.2 真机：这里原来只查 PREF_GROUPS，
                    // 而战斗五项在 PREF_COMBAT_GROUPS 里，于是「战斗要素（0 项）」、
                    // 切「逐项调」一片空白。改成按当前主类型取，两张表都覆盖到。
                    const items = prefsForType(prefs && prefs.eventMainType)
                        .filter(x => x.group === groupName);
        
                    if (hintSpan) {
                        hintSpan.textContent = mode === 'rough'
                            ? `一次把本组 ${items.length} 项定好`
                            : '逐项挑，可以拼出档位覆盖不了的组合';
                    }
        
                    if (mode === 'rough') {
                        const row = el('div', 'eo-row');
                        const all = presetOptions(groupName, prefs);
                        // 全部子项都是默认值时就是「自行设定」；组合拼不出来时也归到这一项
                        const cur = matchPreset(groupName, prefs) || 'auto';
                        makeSelect(row, '档位',
                            all.map(o => ({ value: o.key, label: o.label })),
                            cur,
                            (v) => {
                                const pick = all.find(o => o.key === v);
                                if (!pick) return;
                                for (const k of Object.keys(pick.values)) prefs[k] = pick.values[k];
                                paintGroup(groupName, body, hintSpan);
                            },
                            `选一个粗档位，把本组 ${items.length} 个子项一次定好。各个子项之间是独立的，`
                            + '档位仅用于批量填充；如需单独调整某项，请切换到「详细」。');
                        body.appendChild(row);
                        const pick = all.find(o => o.key === cur);
                        if (pick) body.appendChild(el('div', 'eo-hint', pick.desc));
                        return;
                    }
        
                    // 详细模式：逐项列出，每一项都能选「＋ 自定义…」当场手打
                    const autoText = autoByText(prefs);
                    for (const g of items) {
                        const opts = g.options.map(o => (o === SUB_AUTO ? autoText : o));
                        body.appendChild(makePrefSelect(prefs, g.key, g.label,
                            opts.map(o => ({ value: o, label: o })),
                            g.desc));
                    }
                }
        
                let curGroup = null;
                // 结构包（M15，2026-11-09）：挂在参数区最上面。
                //
                // 定稿 §3.3 要求显示「实际挂载：X；作为标签：Y、Z」——因为一个类型可能兼容好几个包，
                // 但只挂顺序最前的那一个，剩下的名字仍然有意义（用户要知道这件事还沾了哪些边）。
                // 光显示不给选不行：用户想换个包挂的时候没处点。所以给一个下拉，
                // 选项就是本类型的全部兼容包，选中的那个就是实际挂载的。
                //
                // 没兼容包的类型（案件、生存、NSFW 等）整块不出现，不占地方。
                {
                    const packMainType = prefs && prefs.eventMainType;
                    const compat = compatiblePacksOf(packMainType);
                    if (compat.length) {
                        // 2026-11-14 危晓报：结构包这块点不动，别的组都能折，就它不能。
                        // 根因是这里造的是 div，而下面普通分组造的是 details。
                        // 改成 details 后 CSS 里那套「▸/▾」三角和开合规则才生效。
                        // sum 仍是 eo-prefgroup-sum，paintPack 改写它的文字照常工作。
                        const box = el('details', 'eo-prefgroup eo-packbox');
                        box.open = false;
                        const sum = el('summary', 'eo-prefgroup-sum');
                        box.appendChild(sum);
        
                        // 默认不挂（2026-11-09 危晓定）。空串 = 不挂，不再回退到第一个。
                        const cur = (prefs.__packPicked && compat.includes(prefs.__packPicked))
                            ? prefs.__packPicked
                            : '';
        
                        const paintPack = () => {
                            const mounted = (prefs.__packPicked && compat.includes(prefs.__packPicked))
                                ? prefs.__packPicked
                                : '';
                            if (!mounted) {
                                // 不挂时也要说清「还能挂哪些」，否则用户以为这类型没有包可用
                                sum.textContent = '结构包：不挂'
                                    + (compat.length ? '（可挂：' + compat.join('、') + '）' : '');
                                return;
                            }
                            const asTags = compat.filter(n => n !== mounted);
                            sum.textContent = '结构包：实际挂载 ' + mounted
                                + (asTags.length ? '；作为标签 ' + asTags.join('、') : '');
                        };
                        paintPack();

                        // 内容套一层 body，和下面普通分组一致，才有正常内边距
                        const packBody = el('div', 'eo-prefgroup-body');
                        box.appendChild(packBody);

                        const row = el('div', 'eo-row');
                        makeSelect(row, '挂哪个',
                            [{ value: '', label: '不挂' }]
                                .concat(compat.map(n => ({ value: n, label: n }))),
                            cur,
                            (v) => {
                                prefs.__packPicked = v;
                                persistGenForm();
                                paintPack();
                                paintPackHint();
                            },
                            '同时兼容多个包时只挂一个，按这里的顺序取第一个。'
                            + '换一个就等于换掉这次追加的字段，上面主类型的字段不受影响。');
                        packBody.appendChild(row);

                        // 选中包的说明：告诉用户这个包会追加哪几个字段
                        const hintBox = el('div', 'eo-hint');
                        packBody.appendChild(hintBox);
                        const paintPackHint = () => {
                            const mounted = (prefs.__packPicked && compat.includes(prefs.__packPicked))
                                ? prefs.__packPicked
                                : '';
                            const def2 = mounted ? OUTLINE_PACK_BY_NAME[mounted] : null;
                            if (!def2) {
                                hintBox.textContent = '这次不挂结构包，只按主类型自己的字段生成。';
                                return;
                            }
                            const keys = Object.keys(def2.fields).map(k => labelOf(k));
                            hintBox.textContent = def2.desc + '（追加：' + keys.join('、') + '）';
                        };
                        paintPackHint();
        
                        page.appendChild(box);
                    }
                }
        
                // 各组内容区的重绘函数，供难度等级变化时统一刷新「自行设定」文案
                const groupPainters = {};
                function repaintAllGroups() {
                    for (const name of Object.keys(groupPainters)) {
                        try { groupPainters[name](); } catch (e) { warn('重绘偏好分组失败：' + name, e); }
                    }
                }
                // 2026-11-06 M4.2：参数区按主类型出。通用 11 项 + 本类型专属项；
                // 战斗五项从 PREF_COMBAT_GROUPS 来，与主表原序拼在一起。
                const shownPrefs = prefsForType(prefs && prefs.eventMainType);
                for (const g of shownPrefs) {
                    const isGrouped = !!g.group && !!PREF_PRESETS[g.group];
        
                    if (!isGrouped) {
                        // 独立项：直接一行（难度等级已单独提到上方，这里只剩节点数量等）
                        // 选项里带 SUB_AUTO 占位的（节点数量等），不换掉的话下拉框会直接显示成 __eo_sub_auto__
                        const opts = (g.options || []).map(o => (o === SUB_AUTO ? autoByText(prefs) : o));
                        // 独立项同样支持当场手打，打的内容原样进提示词
                        const row = makePrefSelect(prefs, g.key, g.label,
                            opts.map(o => ({ value: o, label: o })),
                            g.desc);
                        page.appendChild(row);
                        continue;
                    }
        
                    if (g.group !== curGroup) {
                        curGroup = g.group;
                        const box = el('details', 'eo-prefgroup');
                        // 展开状态记在模块里，切页或重绘后仍然开着
                        // 折叠状态加命名空间：链里每个节点各有一套同名分组，
                        // 不加前缀的话「节点1 展开时间压力」会让「节点2 的时间压力」也跟着展开
                        const gKey = (opts.ns ? opts.ns + '/' : '') + g.group;
                        box.open = openPrefGroups.has(gKey);
                        box.addEventListener('toggle', () => {
                            if (box.open) openPrefGroups.add(gKey); else openPrefGroups.delete(gKey);
                        });
                        const sum = el('summary', 'eo-prefgroup-sum');
                        // 2026-11-06 M4.2 真机：这里原来只数 PREF_GROUPS，战斗要素显示成「0 项」。
                        // 用同一个 shownPrefs 数，标题与内容不会对不上。
                        const count = shownPrefs.filter(x => x.group === g.group).length;
                        sum.textContent = `${g.group}（${count} 项）`;
                        box.appendChild(sum);
        
                        const modeRow = el('div', 'eo-row eo-prefmode');
                        const btns = {};
                        const hintSpan = el('span', 'eo-hint', '');
                        const body = el('div', 'eo-prefgroup-body');
                        // 没有预设的组只显示「逐项调」——「按档位选」点了也没有档位可挑。
                        // 2026-12-08：与 paintGroup 里那条兜底配对，当前所有组都有预设，走不到这一支。
                        const groupHasPreset = !!(PREF_PRESETS[g.group] && (PREF_PRESETS[g.group].options || []).length);
                        const modeKinds = groupHasPreset ? [['rough', '按档位选'], ['detail', '逐项调']] : [['detail', '逐项调']];
                        const paintModes = () => {
                            for (const [mk] of modeKinds) {
                                if (!btns[mk]) continue;
                                const on = groupHasPreset ? (groupMode[g.group] === mk) : true;
                                btns[mk].className = 'eo-btn eo-modebtn' + (on ? ' eo-modebtn-on' : '');
                            }
                        };
                        for (const [mk, ml] of modeKinds) {
                            const b = el('button', 'eo-btn eo-modebtn', ml);
                            b.type = 'button';
                            b.addEventListener('click', (e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (groupMode[g.group] === mk) return;
                                groupMode[g.group] = mk;
                                persistGenForm();
                                paintModes();
                                paintGroup(g.group, body, hintSpan);
                            });
                            btns[mk] = b;
                            modeRow.appendChild(b);
                        }
                        modeRow.appendChild(hintSpan);
                        box.appendChild(modeRow);
                        box.appendChild(body);
                        page.appendChild(box);
        
                        paintModes();
                        paintGroup(g.group, body, hintSpan);
                        // 登记，供难度等级切换时刷新文案（重绘内容区，折叠壳不动）
                        groupPainters[g.group] = () => paintGroup(g.group, body, hintSpan);
                    }
                }
        
                // 额外要求原本在这里（参数区最末尾）。
                // 2026-11-14 危晓要求挪到「事件参数」上面，与事件目的、框架提示归到一处，
                // 现在由 renderExtraRow(prefs) 渲染，调用方在参数区之前调它。
        
                // 重置按钮：把上面这一整套选项拨回默认，不动待选区
                // 问号放在按钮外面（2026-11-01 危晓要求）：按钮的点击区只负责重置，
                // 别让「看说明」和「一键清空」挤在一块儿容易误点
                const rstRow = el('div', 'eo-row eo-reset-row');
                const btnReset = el('button', 'eo-btn', '重置为默认');
                btnReset.type = 'button';
                btnReset.addEventListener('click', async () => {
                    if (!(await askConfirm('把上面所有选项重置为默认？已生成的待选事件不受影响。'))) return;
                    resetDraftPrefs();
                    log('生成页选项已重置为默认');
                    if (opts.repaint) opts.repaint();
                });
                rstRow.appendChild(btnReset);
                // 链里每个节点自己的重置由外层提供，这里不重复
                if (opts.showReset === false) rstRow.style.display = 'none';
                page.appendChild(rstRow);

                // 返回内容区重绘函数：外层难度等级下拉改档时靠它刷新各组的「自行设定」文案。
                // 原来两者在同一个函数里，闭包直接可见；抽成独立函数后只能靠返回值传出。
                return repaintAllGroups;
    }

    /**
     * 生成页入口（M16）。按「单个事件 / 事件链」分两条路走。
     *
     * 两套界面差别很大：单事件是一套类型+参数；事件链是一串节点，每个节点各有
     * 自己的类型和整套参数。硬塞进同一个函数里会到处是 if，所以分开写。
     */
    /**
     * 生成模式开关：单事件 / 事件链（M16）。
     *
     * 两个页面各要一份——链页有、单事件页也要有，否则切过去就切不回来了。
     * 之前删旧模式块时连单事件页的开关一起删了，表现就是「切到事件链之后，
     * 切回单个事件的按钮不见了」。所以抽成一个函数，两处都调。
     *
     * 位置：事件名之后、事件类型之前。它决定的是「这次要生成什么」，
     * 比任何一个参数都靠前。
     */
    function renderGenModeSwitch(page, prefs, hint) {
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '生成模式'));
        const row = el('div', 'eo-row eo-chainmode');
        const btns = {};
        // 2026-12-14 危晓：「任务」作为第五个生成模式，排在场景与 NPC 之间
        const MODES = [['single', '单事件'], ['chain', '事件链'], ['scene', '场景'], ['task', '任务'], ['npc', 'NPC']];
        const paint = () => {
            for (const mk of ['single', 'chain', 'scene', 'task', 'npc']) {
                btns[mk].className = 'eo-btn eo-modebtn'
                    + ((prefs.__genMode || 'single') === mk ? ' eo-modebtn-on' : '');
            }
        };
        for (const [mk, ml] of MODES) {
            const b = el('button', 'eo-btn eo-modebtn', ml);
            b.type = 'button';
            b.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if ((prefs.__genMode || 'single') === mk) return;
                prefs.__genMode = mk;
                persistGenForm();
                repaintPage();
            });
            btns[mk] = b;
            row.appendChild(b);
        }
        paint();
        page.appendChild(row);
        if (hint) page.appendChild(el('div', 'eo-hint', hint));
        return row;
    }

    /**
     * NPC 模式的生成页（2026-12-13 危晓定）。
     *
     * 与场景页的差别：没有要素勾选那套。NPC 的字段就那么几条，
     * 档位决定显示哪几条，用户能填多少填多少，空着交给模型。
     *
     * 表单值存在 prefs.__npcForm 里（跟着对话走），结构：
     *   { name: ', fields: { alignMain, alignSub, motive, … } }
     */
    function renderGenNpc(page, prefs) {
        if (!prefs.__npcForm || typeof prefs.__npcForm !== 'object') {
            prefs.__npcForm = { name: '', fields: {} };
        }
        const nf = prefs.__npcForm;
        if (!nf.fields || typeof nf.fields !== 'object') nf.fields = {};
        if (typeof nf.keywords !== 'string') nf.keywords = '';
        const save = () => { persistGenForm(); };

        // 2026-12-13 危晓定：取消「配角/重要」两档，页面直接从「角色」开始。
        // 原来这里有一排档位按钮，现在字段全给，不再分档。

        // ---- 字段 ----
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '角色'));
        const wanted = npcFieldsOf(null);
        for (const f of wanted) {
            if (f.key === 'name') {
                // 名字不标星：必填是从用户角度说的，指「不填就没法继续」。
                // 名字可以留空由模型起，用户不填也能生成，所以不算必填。
                page.appendChild(formRow('名字', inputField({
                    value: nf.name,
                    placeholder: '可留空，由模型起名',
                    onCommit: v => { nf.name = v; save(); },
                }), { hint: '留空则自动起名' }));
                continue;
            }
            if (f.key === 'alignMain' || f.key === 'alignSub') {
                renderNpcAlignRow(page, nf, f, save);
                // 2026-12-14 危晓定稿：九宫格说明紧跟在副取向之后——
                // 它是选取向时的对照材料，就该贴在两个下拉下面，而不是跟着某个文本字段跑。
                if (f.key === 'alignSub') renderNpcAlignNotes(page);
                continue;
            }
            page.appendChild(formRow(f.label, inputField({
                value: nf.fields[f.key] || '',
                multi: true,
                rows: 2,
                placeholder: NPC_FIELD_PLACEHOLDERS[f.key] || '',
                onCommit: v => { nf.fields[f.key] = v; save(); },
            }), f.hint));
        }

        // 世界书绿灯关键词：用户可填；留空由模型拟定；采用前始终可编辑。
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '世界书关键词'));
        page.appendChild(formRow('关键词', inputField({
            value: nf.keywords || '',
            multi: true,
            rows: 1,
            placeholder: NPC_KEYWORDS_PLACEHOLDER,
            onCommit: v => { nf.keywords = v; save(); },
        }), { hint: NPC_KEYWORDS_INPUT_HINT }));

        // ---- 生成 ----
        const genRow = el('div', 'eo-row');
        genRow.style.marginTop = '8px';
        const genBtn = el('button', 'eo-btn eo-primary eo-press', '生成 NPC');
        genBtn.type = 'button';
        genBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
                const fields = {};
                for (const k of Object.keys(nf.fields)) {
                    const v = String(nf.fields[k] || '').trim();
                    if (v) fields[k] = v;
                }
                await createNpc({ name: nf.name, fields, keywords: nf.keywords || '' });
                repaintPage();
            } catch (err) {
                toast(String(err && err.message || err), { ms: 6000 });
            }
        });
        genRow.appendChild(genBtn);
        page.appendChild(genRow);

        // 进度条锚点：与单事件、事件链、场景同一个写法——紧跟按钮行放一个空 div。
        // 2026-12-13 修：这一页原先没有锚点，renderProgress 退回面板顶部，
        // 进度条跑到整页最上面去了，看着像一直停在顶部不再往下动。
        const ph = el('div');
        ph.id = 'eo_progress_host';
        page.appendChild(ph);
        if (S.progress.steps.length && (!S.progress.ownerTab || S.progress.ownerTab === S.activeTab)) renderProgress();
    }

    /**
     * 行事取向那一行：主格与副格两个下拉。
     *
     * 2026-12-13 危晓定「做成下拉框」——好处是根本选不出矛盾的组合：
     * 副格的选项由主格推出来，只有同轴与相邻的格子。
     */
    function renderNpcAlignRow(page, nf, f, save) {
        const isMain = f.key === 'alignMain';
        const row = el('div', 'eo-row');
        const cur = nf.fields[f.key] || '';

        if (isMain) {
            const opts = [{ value: '', label: NPC_ALIGNMENT_NONE_LABEL }]
                .concat(NPC_ALIGNMENTS.map(a => ({ value: a.key, label: a.label })));
            makeSelect(row, '行事取向（主）', opts, cur, (v) => {
                nf.fields.alignMain = v;
                // 换了主格，原来那个副格可能不再相邻，顺手清掉
                if (nf.fields.alignSub && v
                    && !npcAlignNeighbors(v).some(a => a.key === nf.fields.alignSub)) {
                    nf.fields.alignSub = '';
                }
                save();
                repaintPage();
            });
            page.appendChild(row);
            return;
        }

        // 副格：主格没选时整个不给选
        const mainKey = nf.fields.alignMain || '';
        const nbrs = mainKey ? npcAlignNeighbors(mainKey) : [];
        const opts = [{ value: '', label: mainKey ? '不填' : '先选主格' }]
            .concat(nbrs.map(a => ({ value: a.key, label: a.label })));
        makeSelect(row, '行事取向（副）', opts, cur, (v) => {
            nf.fields.alignSub = v;
            save();
        });
        if (!mainKey) {
            const sel = row.querySelector('select');
            if (sel) sel.disabled = true;
        }
        page.appendChild(row);
    }

    /**
     * 九宫格说明，折起来放一块（2026-12-13 危晓定）。
     *
     * 位置：行事取向（副）与核心动机之间。折着时不占地方，要对照再展开。
     * 内容取自 `NPC_ALIGNMENT_NOTES`，与九格一一对应，逐格给出关键词、典型、优点、局限。
     */
    function renderNpcAlignNotes(page) {
        const box = appendCollapsibleSection(page, 'npc-align-notes', '九宫格说明');
        const wrap = el('div', 'eo-align-notes');
        wrap.style.padding = '4px 2px 2px';

        // 2026-12-13：先给一组「怎么选」的三问，再列九格各自的解释。
        // 起因：心里已经知道这个 NPC 要干什么（比如「在委托里对主角下手」），
        // 但九宫格回答的是「他平时怎么做事」，两者对不上，于是选不出来。
        // 三问把「凭感觉挑格子」换成「回答三个问题」，落格子就有据可依。
        const howto = el('div', 'eo-align-howto');
        howto.style.marginBottom = '10px';
        howto.style.paddingBottom = '8px';
        howto.style.borderBottom = '1px dashed var(--eo-line)';
        const hh = el('div', 'eo-align-note-name', '怎么选：回答三个问题');
        hh.style.fontWeight = '600';
        howto.appendChild(hh);
        const steps = [
            '一、他会不会为了目的伤人？不会——善良一侧；不在乎——看下一问。',
            '二、他守不守规矩、讲不讲信用？讲——守序一侧；看情况——中立；不讲——混乱一侧。',
            '三、两问都答不上来，就选绝对中立。',
        ];
        for (const s of steps) {
            const p = el('div', 'eo-hint', s);
            p.style.marginTop = '2px';
            p.style.lineHeight = '1.6';
            howto.appendChild(p);
        }
        const tip = el('div', 'eo-hint',
            '想不出也可以留空——按其他几栏由模型推定，生成后再改。');
        tip.style.marginTop = '4px';
        tip.style.fontStyle = 'italic';
        howto.appendChild(tip);
        wrap.appendChild(howto);

        for (const note of NPC_ALIGNMENT_NOTES) {
            const one = el('div', 'eo-align-note');
            one.style.marginBottom = '8px';
            const h = el('div', 'eo-align-note-name', note.name);
            h.style.fontWeight = '600';
            one.appendChild(h);
            const p = el('div', 'eo-hint', note.body);
            p.style.marginTop = '2px';
            p.style.lineHeight = '1.6';
            one.appendChild(p);
            wrap.appendChild(one);
        }
        box.appendChild(wrap);
    }

    /**
     * 场景模式的生成页（2026-12-11 需求 `20261211-1426`）。
     *
     * 最小版：只做单场景 + 七项要素勾选 + 小条文本 + 待选/采用。
     * 场景链、模板、历史都在后面再加。
     *
     * 表单值存在 prefs.__sceneForm 里（跟着对话走，与事件那套参数分开），结构：
     *   { name: '', task: {client,request,…}, picked: { 'terrain.what': '' , … } }
     * picked 里键在不在表示勾没勾，值是小条文本。
     */
    function renderGenScene(page, prefs) {
        if (!prefs.__sceneForm || typeof prefs.__sceneForm !== 'object') {
            prefs.__sceneForm = { name: '', task: {}, picked: {} };
        }
        const sf = prefs.__sceneForm;
        if (!sf.task || typeof sf.task !== 'object') sf.task = {};
        if (!sf.picked || typeof sf.picked !== 'object') sf.picked = {};
        // 2026-12-14 防一手：真机上出现过 picked.npc 存成非数组对象的情况。
        // 列表型要素一律按数组读，形态不对就重建，免得后面 Array.isArray 一路落空、
        // 界面显示「第 1 个」却读不到引用。
        for (const elDef of SCENE_ELEMENTS) {
            if (!elDef.list) continue;
            if (!Array.isArray(sf.picked[elDef.key])) {
                if (sf.picked[elDef.key] !== undefined) {
                    warn('场景表单「' + elDef.label + '」列表形态异常，已重置为空列表');
                }
                sf.picked[elDef.key] = [];
            }
        }

        const save = () => { persistGenForm(); };

        // ---- 场景名 ----
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '场景'));
        page.appendChild(formRow('场景名', inputField({
            value: sf.name,
            placeholder: '留空则依任务诉求取名',
            onCommit: v => { sf.name = v; save(); },
        })));

        // ---- 任务 ----
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '任务'));
        renderSceneTask(page, sf, save);

        // ---- 要素 ----
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '场景要素'));
        renderSceneElements(page, sf, save);

        const genRow = el('div', 'eo-row');
        // eo-row 只有下边距、没有上边距，按钮会顶到上面那个框的下沿，视觉上贴住了。
        genRow.style.marginTop = '8px';
        const genBtn = el('button', 'eo-btn eo-primary eo-press', '生成场景');
        genBtn.type = 'button';
        genBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
                const picked = {};
                for (const elDef of SCENE_ELEMENTS) {
                    // 列表型（NPC / 怪物）：整份数组原样带走。
                    // 2026-12-11 修：这里原先只收「要素.小条」这种扁平键，
                    // 而列表型存的是 `picked.monster = [...]` 这种数组、不带点号，
                    // 于是加了怪物却一条都没进提示词——界面看得见，生成时是空的。
                    if (elDef.list) {
                        const arr = sf.picked[elDef.key];
                        if (Array.isArray(arr) && arr.length) picked[elDef.key] = arr;
                        continue;
                    }
                    for (const it of elDef.items) {
                        const k = elDef.key + '.' + it.key;
                        if (sf.picked[k] !== undefined) picked[k] = sf.picked[k];
                    }
                }
                // 推进规则与要素共用同一份 picked（键是 rules.<key>）
                for (const f of SCENE_RULE_FIELDS) {
                    const k = 'rules.' + f.key;
                    if (sf.picked[k] !== undefined) picked[k] = sf.picked[k];
                }
                // 2026-12-15：场景草稿记住任务来源 taskRefId。待选任务编辑保存后，
                // 仍处于待选的场景同步更新 task 快照与名称；已采用场景不动。
                let taskForRun = sf.task;
                const taskRefId = sf.taskRef && sf.taskRef.id ? String(sf.taskRef.id) : '';
                if (sf.taskRef && sf.taskRef.id) {
                    const snap = snapshotTaskRef(sf.taskRef);
                    taskForRun = Object.assign({}, snap.fields, { taskName: snap.name });
                }
                await createScene({ name: sf.name, task: taskForRun, picked, taskRefId });
                repaintPage();
            } catch (err) {
                failProgress(err && err.message || String(err));
                error('生成场景失败：' + (err && err.message || err));
            }
        });
        genRow.appendChild(genBtn);
        page.appendChild(genRow);

        // 进度条锚点：与单事件、事件链、盘点页同一个写法——紧跟按钮行放一个空 div。
        // 没有这个锚点时 renderProgress 会退回面板顶部，进度条就跑到标题下面去了。
        const ph = el('div');
        ph.id = 'eo_progress_host';
        page.appendChild(ph);
        if (S.progress.steps.length && (!S.progress.ownerTab || S.progress.ownerTab === S.activeTab)) renderProgress();
    }

    /**
     * 任务块。样式照单事件页的委托块（renderGenContract）：
     * 折叠壳用 eo-nodetrig / eo-nodetrig-sum，必填星号走 var(--eo-danger)。
     */
    function renderSceneTask(page, sf, save) {
        // 2026-12-14 危晓：三处的任务块去掉手填，任务只能来自「任务」模式的待选任务。
        // 场景这里同理：只留一个引用入口，八项由被引用的那条待选任务提供。
        //
        // 原先这里还有「委托人可引用 NPC」的入口，它把名字写进 sf.task.client——
        // 八项不再手填后那个落点就不存在了，所以一并撤掉；要指定委托人，在待选任务里填。
        page.appendChild(el('div', 'eo-hint', '引用待选任务：'));
        const wrap = el('div', 'eo-npref-wrap');
        wrap.appendChild(renderTaskRefPicker(sf.taskRef, (ref) => {
            sf.taskRef = ref || null;
            save();
        }));
        page.appendChild(wrap);
        if (sf.taskRef && sf.taskRef.id) {
            const t = getTask(sf.taskRef.id);
            if (t) page.appendChild(el('div', 'eo-outline-text', buildTaskEntryContent(t.fields, t.name)));
        }
    }

    /** 七项要素。整块用虚线框圈起（同事件链节点框的外观），框内每项可折。 */
    /**
     * 列表型要素的渲染：NPC 与怪物。
     *
     * 2026-12-11（危晓定）：一个场景里可能同时有几个人和几头野兽，
     * 固定字段只能把两造混成一段话。改成一组可增删的条目：
     *   · 每个条目一组字段，各占一个折叠块，标题取标了 title 的那一栏
     *   · 最少 0 个、不设上限
     *   · 不逐条勾选：条目里各栏自己填，留空由模型写
     */
    function renderSceneObjectList(frame, elDef, sf, save) {
        if (!Array.isArray(sf.picked[elDef.key])) sf.picked[elDef.key] = [];
        const list = sf.picked[elDef.key];
        const keyName = elDef.key;

        // 「对象（N）」本身也是一个折叠块，样式沿用本页既存的折叠块，
        // 标题字体由 eo-setsec-title 决定，与周围各项一致。
        const name = 'scene-list-' + keyName;
        const group = appendCollapsibleSection(frame, name, elDef.label + '（' + list.length + '）', '');
        if (!sceneBoxInit.has(name)) {
            sceneBoxInit.add(name);
            setSectionOpen(group, name, list.length > 0);
        }

        // 添加按钮放在折叠块里面
        const headRow = el('div', 'eo-row');
        const addBtn = el('button', 'eo-btn eo-btn-toggle', '添加');
        addBtn.type = 'button';
        addBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            list.push({ id: keyName + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) });
            save();
            repaintPage();
        });
        headRow.appendChild(addBtn);
        group.appendChild(headRow);
        const wrap = group;

        list.forEach((obj, idx) => {
            if (!obj || typeof obj !== 'object') return;
            const itemName = 'scene-item-' + keyName + '-' + (obj.id || idx);
            const box = appendCollapsibleSection(wrap, itemName, sceneObjectTitle(obj, idx, elDef), '');
            if (!sceneBoxInit.has(itemName)) {
                sceneBoxInit.add(itemName);
                setSectionOpen(box, itemName, true);
            }

            // 删除本条目
            const delRow = el('div', 'eo-row');
            const delBtn = el('button', 'eo-btn', '删除此对象');
            delBtn.type = 'button';
            delBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const at = list.indexOf(obj);
                if (at >= 0) list.splice(at, 1);
                save();
                repaintPage();
            });
            delRow.appendChild(delBtn);
            box.appendChild(delRow);

            // 2026-12-14 危晓：引用之后不是整条都不填了。
            //
            // 引用解决的是「这个人是谁」；「所处位置」「正在做什么」「所知与所不知」讲的是
            // **这一场戏里**的情形，档案里没有，必须由用户填或由模型按剧情补。
            // 「是谁」与「反应规则」跟着档案走，引用态下不画（反应规则 2026-12-14 定为不留）。
            //
            // 这个位置踩过两次坑，原因相同——「跳过字段」与「渲染引用块」捆在同一个循环里：
            //   ① return 写在建标签之后 → 只剩「是谁」两个字；
            //   ② break 提到循环开头 → 引用块一起被跳过，选中后整条空白、连移除入口都没有。
            // 所以：跳过条件按字段白名单写，引用块挂在「是谁」之后，永远渲染。
            const refLocked = keyName === 'npc' && Array.isArray(obj.__refs) && obj.__refs.length > 0;
            // 引用态下仍然要填的字段；不在此列的一律不画
            const REF_EDITABLE = ['where', 'doing', 'know'];
            // 「是谁」那一格：引用态下它自己的标签与输入框不画（由引用档案代替），
            // 未引用时照常画。2026-12-14 修：上一轮改写时把这一行的定义弄丢了，
            // 只剩下面那句 `it.key === refOwnerKey` 在引用，整页渲染直接抛 ReferenceError。
            const refOwnerKey = 'who';
            // 引用入口（2026-12-14 危晓）：这一块**与引用态无关，永远渲染**。
            // 之前把它塞进「引用态才画」的分支里，结果是——没引用时页面上根本没有选择器，
            // 用户永远选不到引用；而取消引用的入口也只在引用态存在，取消后又回不去。
            // 现在是：先画引用块（未引用时是「＋ 引用…」的下拉），再按状态画其余字段。
            //
            // 2026-12-14 真机补：**只有 NPC 这一类才挂引用**。怪物与物件不该有——
            // 原来看的是「是不是列表型」，而列表型有三个（npc / monster / object），
            // 结果怪物和物件也冒出了「引用已生成或已检索的NPC」。
            if (keyName === 'npc') {
                if (!Array.isArray(obj.__refs)) obj.__refs = [];
                const refWrap = el('div', 'eo-npref-wrap');
                refWrap.appendChild(el('div', 'eo-hint', '引用已生成或已检索的NPC：'));
                refWrap.appendChild(renderNpcRefPicker(obj.__refs, (refs) => {
                    const hadRef = Array.isArray(obj.__refs) && obj.__refs.length > 0;
                    const nowRef = refs.length > 0;
                    obj.__refs = refs;
                    // 「是谁」「反应规则」在引用态由档案代替，所以引用时清掉；
                    // 但先把手填的那份备份起来，取消引用时原样放回（2026-12-14 危晓）。
                    // 备份键同样以 __ 开头，跟着表单一起落盘，刷新也不丢。
                    if (!obj.__backup) obj.__backup = {};
                    if (nowRef && !hadRef) {
                        obj.__backup.who = String(obj.who == null ? '' : obj.who);
                        obj.__backup.react = String(obj.react == null ? '' : obj.react);
                        delete obj.who;
                        delete obj.react;
                    } else if (!nowRef && hadRef) {
                        obj.who = obj.__backup.who || '';
                        obj.react = obj.__backup.react || '';
                        delete obj.__backup.who;
                        delete obj.__backup.react;
                    }
                    save();
                    repaintPage();
                }));
                box.appendChild(refWrap);
            }

            for (const it of elDef.items) {
                const isRefOwner = it.key === refOwnerKey;
                // 引用态下「是谁」「反应规则」由档案代替，不画；其余字段照常可填
                const showField = !refLocked || (!isRefOwner && REF_EDITABLE.indexOf(it.key) >= 0);
                if (!showField) continue;
                const isOpt = it.optional === true;
                const hasVal = String(obj[it.key] || '').trim() !== '';
                const on = isOpt ? (obj.__on && obj.__on[it.key] === true) : true;

                const labRow = el('div', 'eo-row');
                labRow.style.display = 'flex';
                labRow.style.alignItems = 'center';
                labRow.style.gap = '6px';
                if (isOpt) {
                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.checked = on;
                    cb.style.width = '15px';
                    cb.style.height = '15px';
                    cb.style.margin = '0';
                    cb.addEventListener('change', () => {
                        if (!obj.__on) obj.__on = {};
                        if (cb.checked) obj.__on[it.key] = true;
                        else {
                            delete obj.__on[it.key];
                            delete obj[it.key];       // 取消勾选就把内容一并清掉
                        }
                        save();
                        repaintPage();
                    });
                    labRow.appendChild(cb);
                }
                labRow.appendChild(el('span', null, it.label + (isOpt && on ? ' *' : '')));
                box.appendChild(labRow);

                if (!isOpt || on) {
                    const inpRow = el('div', 'eo-row');
                    inpRow.style.marginLeft = '21px';
                    inpRow.appendChild(inputField({
                        value: String(obj[it.key] || ''),
                        placeholder: it.hint,
                        multi: true,
                        rows: 1,
                        onCommit: v => {
                            obj[it.key] = v;
                            // 2026-12-11 修：这里原先只改内存对象、没存盘，
                            // 刷新后列表条目的每一栏都变回空的（勾选框因为自己调了 save 才活下来）。
                            save();
                            // 标题跟着 title 那一栏走，改完要重绘才看得到
                            if (it.title) repaintPage();
                        },
                    }));
                    box.appendChild(inpRow);
                }
            }

        });
    }

    function renderSceneElements(page, sf, save) {
        const frame = el('div', 'eo-chaindraft');
        page.appendChild(frame);

        for (const elDef of SCENE_ELEMENTS) {
            // 列表型要素（对象）走另一套渲染：一组可增删的条目，每个条目自己一组字段，不逐条勾选。
            if (elDef.list) {
                renderSceneObjectList(frame, elDef, sf, save);
                continue;
            }
            const allOn = elDef.items.every(it => sf.picked[elDef.key + '.' + it.key] !== undefined);
            const someOn = elDef.items.some(it => sf.picked[elDef.key + '.' + it.key] !== undefined);
            const name = 'scene-' + elDef.key;

            const group = appendCollapsibleSection(frame, name, elDef.label, '');
            // 展开状态只由用户手动开合决定（记在 openSetSections 里）。
            // 2026-12-11 修：原来每次都按「有没有勾选」强制设置，于是取消掉最后一个
            // 小条时 someOn 变假，整个大类当场折上——用户点的是小条，被折的是大类。
            // 现在只在第一次见到这个块时按勾选情况给初始值，之后一律尊重用户的选择。
            if (!sceneBoxInit.has(name)) {
                sceneBoxInit.add(name);
                setSectionOpen(group, name, someOn || allOn);
            }

            // 整项开关放在折叠块里面
            const bulkRow = el('div', 'eo-row');
            const bulk = el('button', 'eo-btn eo-btn-toggle' + (allOn ? ' eo-on' : ''),
                allOn ? '全部取消' : '全部勾选');
            bulk.type = 'button';
            bulk.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (allOn) elDef.items.forEach(it => { delete sf.picked[elDef.key + '.' + it.key]; });
                else elDef.items.forEach(it => {
                    const k = elDef.key + '.' + it.key;
                    if (sf.picked[k] === undefined) sf.picked[k] = '';
                });
                save();
                repaintPage();
            });
            bulkRow.appendChild(bulk);
            group.appendChild(bulkRow);

            for (const it of elDef.items) {
                const k = elDef.key + '.' + it.key;
                const on = sf.picked[k] !== undefined;

                // 第一行：勾选框与文字同行，框在左
                const labRow = el('div', 'eo-row');
                labRow.style.display = 'flex';
                labRow.style.alignItems = 'center';
                labRow.style.gap = '6px';
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = on;
                cb.style.width = '15px';
                cb.style.height = '15px';
                cb.style.margin = '0';
                cb.addEventListener('change', () => {
                    if (cb.checked) {
                        if (sf.picked[k] === undefined) sf.picked[k] = '';
                    } else {
                        delete sf.picked[k];
                    }
                    save();
                    repaintPage();
                });
                labRow.appendChild(cb);
                labRow.appendChild(el('span', null, it.label));
                group.appendChild(labRow);

                // 第二行：勾上之后才出现的输入框，单独一行、缩进对齐文字
                if (on) {
                    const inpRow = el('div', 'eo-row');
                    inpRow.style.marginLeft = '21px';
                    inpRow.appendChild(inputField({
                        value: sf.picked[k] || '',
                        placeholder: it.hint,
                        multi: true,
                        rows: 1,
                        // 2026-12-11 修：填完内容要立刻存盘，原先只改内存对象，刷新即丢。
                        onCommit: v => { sf.picked[k] = v; save(); },
                    }));
                    group.appendChild(inpRow);
                }
            }
        }

        // 推进规则：与上面七项同一套勾选与填写逻辑（2026-12-11 改）。
        // 它原先是「固定出现、不给框」，用户完全没法填——而节奏快慢、何时恶化最该由人定。
        const ruleName = 'scene-rules';
        const ruleAllOn = SCENE_RULE_FIELDS.every(f => sf.picked['rules.' + f.key] !== undefined);
        const ruleSomeOn = SCENE_RULE_FIELDS.some(f => sf.picked['rules.' + f.key] !== undefined);
        const ruleGroup = appendCollapsibleSection(frame, ruleName, '推进规则', '');
        if (!sceneBoxInit.has(ruleName)) {
            sceneBoxInit.add(ruleName);
            setSectionOpen(ruleGroup, ruleName, ruleSomeOn);
        }
        const ruleBulkRow = el('div', 'eo-row');
        const ruleBulk = el('button', 'eo-btn eo-btn-toggle' + (ruleAllOn ? ' eo-on' : ''),
            ruleAllOn ? '全部取消' : '全部勾选');
        ruleBulk.type = 'button';
        ruleBulk.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            SCENE_RULE_FIELDS.forEach(f => {
                const k = 'rules.' + f.key;
                if (ruleAllOn) delete sf.picked[k];
                else if (sf.picked[k] === undefined) sf.picked[k] = '';
            });
            save();
            repaintPage();
        });
        ruleBulkRow.appendChild(ruleBulk);
        ruleGroup.appendChild(ruleBulkRow);

        for (const f of SCENE_RULE_FIELDS) {
            const k = 'rules.' + f.key;
            const on = sf.picked[k] !== undefined;

            const labRow = el('div', 'eo-row');
            labRow.style.display = 'flex';
            labRow.style.alignItems = 'center';
            labRow.style.gap = '6px';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = on;
            cb.style.width = '15px';
            cb.style.height = '15px';
            cb.style.margin = '0';
            cb.addEventListener('change', () => {
                if (cb.checked) {
                    if (sf.picked[k] === undefined) sf.picked[k] = '';
                } else {
                    delete sf.picked[k];
                }
                save();
                repaintPage();
            });
            labRow.appendChild(cb);
            labRow.appendChild(el('span', null, f.label));
            ruleGroup.appendChild(labRow);

            if (on) {
                const inpRow = el('div', 'eo-row');
                inpRow.style.marginLeft = '21px';
                inpRow.appendChild(inputField({
                    value: sf.picked[k] || '',
                    placeholder: f.hint,
                    multi: true,
                    rows: 1,
                    // 2026-12-11 修：同样要存盘，否则填完刷新即丢
                    onCommit: v => { sf.picked[k] = v; save(); },
                }));
                ruleGroup.appendChild(inpRow);
            }
        }
    }

    /** 待选场景列表：沿用待选事件卡片的骨架与按钮分组 */
    /**
     * 待选场景的编辑框（需求 §2.7 第 24 条）。
     *
     * 与事件草稿的编辑不同：事件是改一份 YAML 原文再重新解析，场景按字段直接改——
     * 结构只有「名 + 简介 + 要素 + 两条规则」，逐字段编辑更稳，
     * 也不会因为改坏缩进把整份内容废掉。保存只动待选记录，不碰世界书。
     */
    function renderSceneEditBox(d) {
        const buf = S.draftEditBuf || makeSceneEditBuf(d);
        S.draftEditBuf = buf;
        const wrap = el('div', 'eo-draft-body eo-draft-edit');

        wrap.appendChild(el('div', 'eo-hint',
            '所改者为这一份待选稿，采用之后方写入世界书。'));

        wrap.appendChild(formRow('场景名', inputField({
            value: buf.name,
            onCommit: v => { buf.name = v; },
        })));
        wrap.appendChild(formRow('简述', inputField({
            value: buf.brief,
            multi: true,
            rows: 2,
            onCommit: v => { buf.brief = v; },
        })));

        // 要素：只列这一份里实际写出来的条，没写的说明模型没产出，这里也不硬塞空框
        for (const elDef of SCENE_ELEMENTS) {
            const block = buf.elements[elDef.key];
            if (!block) continue;

            // 列表型（对象）：每个对象单列一段，用名字当小标题
            if (elDef.list) {
                if (!Array.isArray(block) || !block.length) continue;
                wrap.appendChild(el('div', 'eo-sec eo-sec-inline', elDef.label));
                block.forEach((obj, i) => {
                    if (!obj || typeof obj !== 'object') return;
                    // 标题取该要素里标了 title 的那一栏：NPC/怪物是 who，物件是 what。
                    // 2026-12-12 修：这里原先是写死的 obj.who，物件没有 who，
                    // 编辑时每个物件都显示成「对象 1」这种序号，看不出是哪个。
                    const titleIt = elDef.items.find(x => x.title) || elDef.items[0];
                    const who = String(obj[titleIt.key] || '').trim();
                    wrap.appendChild(el('div', 'eo-hint', '· ' + (who || ('第 ' + (i + 1) + ' 个'))));
                    for (const it of elDef.items) {
                        if (it.key === titleIt.key) continue;
                        wrap.appendChild(formRow(it.label, inputField({
                            value: obj[it.key] || '',
                            multi: true,
                            rows: 1,
                            onCommit: v => { obj[it.key] = v; },
                        })));
                    }
                });
                continue;
            }

            wrap.appendChild(el('div', 'eo-sec eo-sec-inline', elDef.label));
            for (const it of elDef.items) {
                if (block[it.key] == null) continue;
                wrap.appendChild(formRow(it.label, inputField({
                    value: block[it.key],
                    multi: true,
                    rows: 1,
                    onCommit: v => { block[it.key] = v; },
                })));
            }
        }

        // 只渲染这份稿子里实际有的规则——没勾的那条生成时就没要，编辑时也不该冒出来
        const ruleKeys = SCENE_RULE_FIELDS.filter(f => buf.rules[f.key] != null && buf.rules[f.key] !== '');
        if (ruleKeys.length) {
            wrap.appendChild(el('div', 'eo-sec eo-sec-inline', '推进规则'));
            for (const f of ruleKeys) {
                wrap.appendChild(formRow(f.label, inputField({
                    value: buf.rules[f.key] || '',
                    multi: true,
                    rows: 1,
                    onCommit: v => { buf.rules[f.key] = v; },
                })));
            }
        }

        wrap.appendChild(el('div', 'eo-sec eo-sec-inline', '任务'));
        for (const f of TASK_FIELDS) {
            wrap.appendChild(formRow(f.label, inputField({
                value: buf.task[f.key] || '',
                onCommit: v => { buf.task[f.key] = v; },
            }), { required: !!f.required }));
        }

        const row = el('div', 'eo-row');
        const btnSave = el('button', 'eo-btn eo-primary eo-press', '保存编辑');
        btnSave.type = 'button';
        btnSave.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
                saveSceneEdit(d.id, buf);
                S.editingDraftId = null;
                S.draftEditBuf = null;
                repaintPage();
            } catch (err) {
                toast('保存失败：' + (err && err.message || err));
            }
        });
        row.appendChild(btnSave);

        const btnCancel = el('button', 'eo-btn', '取消');
        btnCancel.type = 'button';
        btnCancel.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            S.editingDraftId = null;
            S.draftEditBuf = null;
            repaintPage();
        });
        row.appendChild(btnCancel);
        wrap.appendChild(row);
        return wrap;
    }

    /** 场景区：待选（草稿）与已采用两块，卡片渲染共用一份 */
    /**
     * NPC 模式的待选栏（2026-12-13；已采用列表 2026-12-18 移到状态页）。
     *
     * 卡片结构照着场景那套：标题行、正文开关、右侧按钮组。
     * 差别在按钮与显示内容——NPC 没有任务条目，也没有「几条要素」这种计数。
     */
    function renderNpcDrafts(page) {
        const drafts = listNpcDrafts();
        if (drafts.length) {
            page.appendChild(el('div', 'eo-sec eo-sec-inline', '待选 NPC'));
            for (const d of drafts) page.appendChild(renderNpcCard(d, 'draft'));
        }
    }

    /**
     * 一张 NPC 卡片。
     *   'draft'  → 编辑 / 废弃 / 采用
     *   'active' → 删除（删掉世界书里那一条）
     */
    function renderNpcCard(d, mode) {
        const isDraft = mode === 'draft';
        const item = el('div', 'eo-draft');
        const head = el('div', 'eo-draft-head');

        head.appendChild(el('span', 'eo-draft-name', d.name || '未命名'));

        const align = npcAlignText(d.npc);
        const stamp = isDraft ? d.createdAt : (d.adoptedAt || d.createdAt);
        head.appendChild(el('span', 'eo-draft-meta',
            (align ? '　' + align : '')
            + '　' + String(stamp || '').slice(0, 19).replace('T', ' ')));
        if (d.missing && d.missing.length) {
            const flag = el('span', 'eo-bad-flag', '漏写');
            flag.title = d.missing.join('\n');
            head.appendChild(flag);
        }
        if (!isDraft && !npcHasActivity(d)) {
            head.appendChild(el('span', 'eo-badge', '无动向'));
        }
        item.appendChild(head);

        // 摘一句概括，重要 NPC 才有
        const oneshot = String((d.npc && d.npc.oneshot) || '').trim();
        if (oneshot) item.appendChild(el('div', 'eo-draft-brief', oneshot));

        const acts = el('div', 'eo-draft-acts');
        const lookActs = el('div', 'eo-draft-acts-look');
        const useActs = el('div', 'eo-draft-acts-use');

        // 2026-12-14 修：这里原先是 NPC 卡片，被误改成了带「任务」折叠按钮的版本——
        // 补丁匹配到「预览」那段代码就替换，而 NPC 卡片里也有一模一样的一段。
        // 现在还原成 NPC 卡片本来的样子（只有「预览」），场景卡片的改动补到 renderSceneCard 里。
        const btnLook = el('button', 'eo-btn eo-btn-toggle' + (d.__showBody ? ' eo-on' : ''), '预览');
        btnLook.type = 'button';
        btnLook.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            d.__showBody = !d.__showBody;
            repaintPage();
        });
        lookActs.appendChild(btnLook);

        const btnEdit = el('button', 'eo-btn eo-btn-toggle' + (d.__editing ? ' eo-on' : ''), '编辑');
        btnEdit.type = 'button';
        if (!isDraft) {
            if (typeof d.lastEntryContent !== 'string') {
                btnEdit.disabled = true;
                btnEdit.title = '缺少条目快照，不能编辑';
            } else if (S.busy) {
                btnEdit.disabled = true;
                btnEdit.title = '当前有操作进行中';
            }
        }
        btnEdit.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (btnEdit.disabled) return;
            d.__editing = !d.__editing;
            if (d.__editing) d.__editBuf = null;
            repaintPage();
        });
        lookActs.appendChild(btnEdit);

        if (isDraft) {
            const btnDrop = el('button', 'eo-btn', '废弃');
            btnDrop.type = 'button';
            btnDrop.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                    discardNpcDraft(d.id);
                    repaintPage();
                } catch (err) {
                    toast(String(err && err.message || err), { ms: 5000 });
                }
            });
            useActs.appendChild(btnDrop);

            const btnAdopt = el('button', 'eo-btn eo-primary eo-press', '采用');
            btnAdopt.type = 'button';
            btnAdopt.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                    await adoptNpcDraft(d.id);
                    repaintPage();
                } catch (err) {
                    toast(String(err && err.message || err), { ms: 6000 });
                }
            });
            useActs.appendChild(btnAdopt);
        } else {
            const btnRevoke = el('button', 'eo-btn', '删除');
            btnRevoke.type = 'button';
            btnRevoke.title = '删掉世界书里这一条，记录一并移除';
            btnRevoke.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                    await revokeNpcDraft(d.id);
                    repaintPage();
                } catch (err) {
                    toast(String(err && err.message || err), { ms: 6000 });
                }
            });
            useActs.appendChild(btnRevoke);
        }

        acts.appendChild(lookActs);
        acts.appendChild(useActs);
        item.appendChild(acts);

        if (d.__showBody) {
            const body = el('div', 'eo-draft-body');
            if (Array.isArray(d.keywords) && d.keywords.length) {
                body.appendChild(el('div', 'eo-draft-brief',
                    '关键词：' + npcKeywordsWithName(d.keywords, d.name).join('、')));
            }
            const pre = el('div', 'eo-outline-text');
            pre.textContent = buildNpcEntryContent(d.npc);
            body.appendChild(pre);
            item.appendChild(body);
        }

        if (d.__editing) {
            item.appendChild(renderNpcEditBox(d, isDraft));
        }

        return item;
    }

    /** NPC 编辑框（待选与已采用共用）：逐字段给输入框，行事取向照旧用下拉 */
    function renderNpcEditBox(d, isDraft) {

        if (!d.__editBuf || typeof d.__editBuf !== 'object') {
            const buf = {};
            for (const f of npcFieldsOf(null)) {
                buf[f.key] = String((d.npc && d.npc[f.key]) || '');
            }
            buf.keywords = npcKeywordsWithName(d.keywords, d.name).join('、');
            d.__editBuf = buf;
        }
        const buf = d.__editBuf;
        const wrap = el('div', 'eo-draft-body eo-draft-edit');
        wrap.appendChild(el('div', 'eo-hint',
            isDraft ? '所改者为这一份待选稿，采用之后方写入世界书。' : '保存后会同步改写世界书里的这一条。'));

        for (const f of npcFieldsOf(null)) {
            if (f.key === 'alignMain' || f.key === 'alignSub') {
                const row = el('div', 'eo-row');
                if (f.key === 'alignMain') {
                    const opts = [{ value: '', label: NPC_ALIGNMENT_NONE_LABEL }]
                        .concat(NPC_ALIGNMENTS.map(a => ({ value: a.key, label: a.label })));
                    makeSelect(row, f.label, opts, buf.alignMain || '', (v) => {
                        buf.alignMain = v;
                        if (buf.alignSub && v && !npcAlignNeighbors(v).some(a => a.key === buf.alignSub)) {
                            buf.alignSub = '';
                        }
                        repaintPage();
                    }, f.hint);
                } else {
                    const mainKey = buf.alignMain || '';
                    const nbrs = mainKey ? npcAlignNeighbors(mainKey) : [];
                    const opts = [{ value: '', label: mainKey ? '不填' : '先选主格' }]
                        .concat(nbrs.map(a => ({ value: a.key, label: a.label })));
                    const sel = makeSelect(row, f.label, opts, buf.alignSub || '', (v) => {
                        buf.alignSub = v;
                    }, f.hint);
                    if (!mainKey) sel.disabled = true;
                }
                wrap.appendChild(row);
                continue;
            }

            const value = f.key === 'name' ? (d.name || '') : (buf[f.key] || '');
            wrap.appendChild(formRow(f.label, inputField({
                value,
                multi: true,
                rows: 1,
                onCommit: (v) => {
                    if (f.key === 'name') buf.name = v;
                    else buf[f.key] = v;
                },
            }), { hint: f.hint }));
        }

        wrap.appendChild(el('div', 'eo-sec eo-sec-inline', '世界书关键词'));
        wrap.appendChild(formRow('关键词', inputField({
            value: buf.keywords || '',
            multi: true,
            rows: 1,
            placeholder: NPC_KEYWORDS_PLACEHOLDER,
            onCommit: (v) => { buf.keywords = v; },
        }), { hint: NPC_KEYWORDS_INPUT_HINT }));

        const rowBtns = el('div', 'eo-row');
        rowBtns.style.marginTop = '8px';
        const btnSave = el('button', 'eo-btn eo-primary eo-press', '保存修改');
        btnSave.type = 'button';
        if (isDraft) {
            btnSave.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                    // 名字那一栏单独处理：它既在 buf 里、也是 draft.name
                    const patch = Object.assign({}, buf);
                    patch.name = buf.name || d.name;
                    saveNpcEdit(d.id, patch);
                    d.__editing = false;
                    d.__editBuf = null;
                    toast('已保存');
                    repaintPage();
                } catch (err) {
                    toast(String(err && err.message || err), { ms: 6000 });
                }
            });
        } else {
            btnSave.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (S.busy) return;
                btnSave.disabled = true;
                try {
                    const patch = Object.assign({}, buf);
                    patch.name = buf.name || d.name;
                    await saveAdoptedNpcEdit(d.id, patch);
                    d.__editing = false;
                    d.__editBuf = null;
                    repaintPage();
                } catch (err) {
                    if (btnSave.isConnected) btnSave.disabled = false;
                    toast(String(err && err.message || err), { ms: 6000 });
                }
            });
        }
        rowBtns.appendChild(btnSave);

        const btnCancel = el('button', 'eo-btn', '放弃修改');
        btnCancel.type = 'button';
        btnCancel.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            d.__editing = false;
            d.__editBuf = null;
            repaintPage();
        });
        rowBtns.appendChild(btnCancel);
        wrap.appendChild(rowBtns);

        return wrap;
    }

    function renderSceneDrafts(page) {
        // 旧存档里的待选场景没有 taskRefId：展示前做一次唯一的旧稿匹配，并保存同步结果。
        if (reconcileLegacySceneTaskRefs()) saveMetaNow();
        const drafts = listSceneDrafts();
        if (drafts.length) {
            page.appendChild(el('div', 'eo-sec eo-sec-inline', '待选场景（' + drafts.length + '）'));
            for (const d of drafts) page.appendChild(renderSceneCard(d, 'draft'));
        }

        const adopted = listAdoptedScenes();
        if (adopted.length) {
            page.appendChild(el('div', 'eo-sec eo-sec-inline', '已采用场景'));
            for (const d of adopted) page.appendChild(renderSceneCard(d, 'active'));
        }
    }

    /**
     * 一张场景卡片。mode 决定右侧那组按钮：
     *   'draft'  → 废弃 / 采用
     *   'active' → 撤销（删掉世界书里那两条）
     */
    function renderSceneCard(d, mode) {
        const isDraft = mode === 'draft';
        const item = el('div', 'eo-draft');
        const head = el('div', 'eo-draft-head');
        head.appendChild(el('span', 'eo-draft-name', d.name));
        const nEl = Object.keys((d.scene && d.scene.elements) || {}).length;
        const stamp = isDraft ? d.createdAt : (d.adoptedAt || d.createdAt);
        head.appendChild(el('span', 'eo-draft-meta',
            nEl + ' 项　' + String(stamp || '').slice(0, 19).replace('T', ' ')));
        // 勾了却漏写的条目：卡片上标出来，别等人自己去翻日志才发现少了一块
        if (d.missing && d.missing.length) {
            const flag = el('span', 'eo-bad-flag', '漏写');
            flag.title = d.missing.join('\n');
            head.appendChild(flag);
        }
        item.appendChild(head);

        if (d.scene && d.scene.brief) item.appendChild(el('div', 'eo-draft-brief', d.scene.brief));

        const acts = el('div', 'eo-draft-acts');
        const lookActs = el('div', 'eo-draft-acts-look');
        const useActs = el('div', 'eo-draft-acts-use');

        // 2026-12-14 危晓：任务与场景正文分成两个折叠，各自独立开合。
        // 任务块只放任务全文（与写进世界书「<场景名>·任务」那条同源），正文块只放场景。
        const hasTask = !taskIsBlank(d.task);
        const taskOpen = hasTask && !!d.__showTask;
        if (hasTask) {
            const btnTask = el('button', 'eo-btn eo-btn-toggle' + (taskOpen ? ' eo-on' : ''), '任务预览');
            btnTask.type = 'button';
            btnTask.title = '展开/收起本场景的任务（委托内容）';
            btnTask.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                d.__showTask = !taskOpen;
                repaintPage();
            });
            lookActs.appendChild(btnTask);
        }

        const btnLook = el('button', 'eo-btn eo-btn-toggle' + (d.__showBody ? ' eo-on' : ''),
            hasTask ? '场景预览' : '预览');
        btnLook.type = 'button';
        btnLook.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            d.__showBody = !d.__showBody;
            repaintPage();
        });
        lookActs.appendChild(btnLook);

        // 编辑只对待选开放：已采用的已经写进世界书，改这边不会同步过去，宁可不让改。
        if (isDraft) {
            const editing = S.editingDraftId === d.id;
            const editLabel = hasTask ? '场景编辑' : '编辑';
            const btnEdit = el('button', 'eo-btn eo-btn-toggle' + (editing ? ' eo-on' : ''),
                editing ? '收起' + editLabel : editLabel);
            btnEdit.type = 'button';
            btnEdit.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (editing) {
                    S.editingDraftId = null;
                    S.draftEditBuf = null;
                } else {
                    S.editingDraftId = d.id;
                    S.draftEditBuf = makeSceneEditBuf(d);
                }
                repaintPage();
            });
            lookActs.appendChild(btnEdit);
            if (editing) {
                acts.appendChild(lookActs);
                acts.appendChild(useActs);
                item.appendChild(acts);
                item.appendChild(renderSceneEditBox(d));
                return item;
            }
        }

        if (isDraft) {
            const btnDel = el('button', 'eo-btn', '废弃');
            btnDel.type = 'button';
            btnDel.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const ok = await askConfirm('废弃待选场景「' + d.name + '」？此操作不可撤回。');
                if (!ok) return;
                try {
                    discardSceneDraft(d.id);
                    repaintPage();
                } catch (err) {
                    error('废弃场景失败：' + (err && err.message || err));
                }
            });
            useActs.appendChild(btnDel);

            const btnUse = el('button', 'eo-btn eo-primary eo-press', '采用');
            btnUse.type = 'button';
            btnUse.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                    await adoptSceneDraft(d.id);
                    repaintPage();
                } catch (err) {
                    error('采用场景失败：' + (err && err.message || err));
                    toast('采用失败：' + (err && err.message || err));
                }
            });
            useActs.appendChild(btnUse);
        } else {
            const btnRevoke = el('button', 'eo-btn', '撤销');
            btnRevoke.type = 'button';
            btnRevoke.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const ok = await askConfirm('撤销「' + d.name + '」？世界书里的场景条目'
                    + '（若链中无其他场景在用，任务条目亦一并删除）将被删去，且不可还原。');
                if (!ok) return;
                try {
                    await revokeSceneDraft(d.id);
                    repaintPage();
                } catch (err) {
                    error('撤销场景失败：' + (err && err.message || err));
                    toast('撤销失败：' + (err && err.message || err));
                }
            });
            useActs.appendChild(btnRevoke);
        }

        acts.appendChild(lookActs);
        acts.appendChild(useActs);
        item.appendChild(acts);

        // ---- 任务块（2026-12-14 危晓）：只展示任务内容，与场景正文分开 ----
        // 内容取自 buildTaskEntryContent，与采用时写进世界书「<场景名>·任务」那条同源，
        // 所以这里看到的就是书里将来会有的，不存在两处口径。
        if (hasTask && d.__showTask) {
            const tb = el('div', 'eo-draft-body');
            tb.appendChild(el('div', 'eo-draft-sub', '任务（在待选任务中可编辑任务内容）'));
            const pre = el('div', 'eo-outline-text');
            const taskName = String((d.scene && d.scene.taskName) || ((d.name || '') + '·任务'));
            const text = buildTaskEntryContent(d.task, taskName);
            pre.textContent = text || '（本次没有填写任务内容）';
            tb.appendChild(pre);
            item.appendChild(tb);
        }

        if (d.__showBody) {
            const body = el('div', 'eo-draft-body');
            body.appendChild(el('div', 'eo-draft-sub', '场景正文'));
            const txt = el('div', 'eo-outline-text');
            // 任务要点已在「任务」块里完整给出，这里不再重复那两行。
            // 只在展示层裁，buildSceneEntryContent 本身不动——它同时写给世界书条目。
            const full = buildSceneEntryContent(d.task, d.scene, d.name);
            txt.textContent = String(full)
                .split('\n')
                .filter(l => !/^这里的任务：/.test(l) && !/^任务本身的条目见「/.test(l))
                .join('\n')
                .replace(/\n{3,}/g, '\n\n')
                .trim();
            body.appendChild(txt);
            item.appendChild(body);
        }
        return item;
    }
    function renderGenForm(page, prefsArg) {
        const prefs = prefsArg || getDraftPrefs();
        // 2026-11-10 危晓：生成模式开关已上移到 renderGenPage 的整页最顶部，
        // 这里不再渲染，避免出现两个开关。
        // 2026-12-11：加入第三档「场景」，它有自己的表单，与两种事件表单并列。
        const mode = prefs.__genMode || 'single';
        if (mode === 'chain') {
            renderGenChain(page, prefs);
        } else if (mode === 'scene') {
            renderGenScene(page, prefs);
        } else if (mode === 'npc') {
            renderGenNpc(page, prefs);
        } else if (mode === 'task') {
            // 2026-12-14 危晓：任务模式，纯手填，点「收进待选」不调模型
            renderGenTask(page, prefs);
        } else {
            renderGenSingle(page);
        }
    }

    /**
     * 事件链模式的生成页（M16，2026-11-09）。
     *
     * 与单事件的差别不只是加几个控件：
     *   单事件 = 一个主类型 + 一套参数
     *   事件链 = 一串节点，每个节点各有自己的主类型和**整套参数**
     *
     * 所以这里不复用单事件那套表单，而是重新排：
     *   ① 生成模式（切换）
     *   ② 链级共享设置：链名、节点数、链级难度等级、时间压力
     *      —— 这些不归任何单个节点，所以排在所有节点之上，不塞进节点参数里
     *   ③ 每个节点的折叠块：主类型 + 概要 + 该类型的一整套参数
     *
     * 每个节点的参数存在 prefs.__chainNodePrefs[i].prefs 里，互不干扰；
     * 因为参数本来就有「按主类型各存一份」的机制（byType），
     * 节点选了不同主类型时，各自的参数天然就是分开的。
     */
    function renderGenChain(page, prefs) {
        // 链是一个整体，事件名对外用它，所以这里还是要一个
        page.appendChild(el('div', 'eo-sec', '事件链'));

        // ② 链级共享设置
        // 先把节点拿在手里再挂问号：page.lastChild 在真实 DOM 里可能是空白文本节点，
        // appendChild 到文本节点上会直接抛错，整页就渲染不下去
        const chainSec = el('div', 'eo-sec eo-sec-inline', '链级设置');
        page.appendChild(chainSec);

        const n = chainNodeCountOf(prefs.__chainNodes);
        if (!Array.isArray(prefs.__chainNodePrefs)) prefs.__chainNodePrefs = [];
        while (prefs.__chainNodePrefs.length < n) {
            prefs.__chainNodePrefs.push({ primary: '', brief: '', prefs: null });
        }

        const nameRow = el('div', 'eo-row');
        nameRow.appendChild(el('span', null, '链名'));
        const ci = elAuto(null, prefs.__chainName, '可留空，让模型自己起');
        ci.style.flex = '1';
        ci.addEventListener('input', () => {
            prefs.__chainName = ci.value;
            persistGenForm();
        });
        nameRow.appendChild(ci);
        page.appendChild(nameRow);

        const nRow = el('div', 'eo-row');
        makeSelect(nRow, '链节点数',
            CHAIN_NODE_CHOICES.map(c => ({ value: String(c), label: String(c) + ' 个' })),
            String(n),
            (v) => {
                prefs.__chainNodes = chainNodeCountOf(v);
                persistGenForm();
                repaintPage();
            },
            null);
        page.appendChild(nRow);

        // 链级难度等级：整条链的强度基准，各节点参数里写「根据难度等级自行设定」的按它推导
        const lvRow = el('div', 'eo-row');
        let repaintGroups = null;
        {
            const lvOpts = [PREF_AUTO_NEW].concat(getDifficultyLevels());
            makeSelect(lvRow, PREF_LEVEL_ITEM.label,
                lvOpts.map(o => ({ value: o, label: o })),
                prefs[PREF_LEVEL_ITEM.key] || PREF_AUTO_NEW,
                (v) => { prefs[PREF_LEVEL_ITEM.key] = v; persistGenForm(); },
                null);
        }
        page.appendChild(lvRow);

        const pressureRow = el('div', 'eo-row');
        pressureRow.appendChild(el('span', null, '时间压力'));
        const pi = elAuto(null, prefs.__chainPressure, '可留空；留空就按这条链的剧情自己定');
        pi.style.flex = '1';
        pi.addEventListener('input', () => {
            prefs.__chainPressure = pi.value;
            persistGenForm();
        });
        pressureRow.appendChild(pi);
        page.appendChild(pressureRow);

        // 2026-11-26 需求 4.32：链级委托 + 覆盖清单。危晓 2026-11-26 晚报「链级设置里没有委托项」——
        // 上一版挂在骨架生成后的预览里，而这一步（生成骨架之前）才是他要填的地方。
        page.appendChild(renderChainContract(prefs));

        // ③ 各节点
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '各节点'));
        page.appendChild(el('div', 'eo-hint',
            '每个节点是一个独立事件，各选各的主类型、各配各的事件参数。'));

        const list = el('div', 'eo-chainnodes');
        for (let i = 0; i < n; i++) {
            list.appendChild(renderChainNodeEditor(prefs, i, () => repaintPage()));
        }
        page.appendChild(list);

        // ④ 生成按钮
        const opOut = el('div', 'eo-hint');
        const goRow = el('div', 'eo-row');
        // 2026-11-10 危晓：改叫「生成链骨架」，底色改成跟面板同色系的渐变（原来土黄实心块太跳）
        const btnGo = el('button', 'eo-btn eo-grad', '生成链骨架');
        if (S.busy) {
            btnGo.disabled = true;
            btnGo.textContent = '正在生成…';
        }
        btnGo.addEventListener('click', async () => {
            if (S.busy) return;
            // 2026-12-14：任务改由待选任务提供后，这里的校验不再看旧开关。
            // 界面上已经没有填八项的地方，旧开关若是 true 会把生成永远拦住且无路可走。
            // 现在只在**引用了任务**时校验，校验的是将被采用的那份内容。
            if (prefs.__chainContractRef && prefs.__chainContractRef.id) {
                const t = getTask(prefs.__chainContractRef.id);
                const missReq = t ? contractMissingRequired(t.fields) : ['引用的待选任务已不存在'];
                if (missReq.length) {
                    opOut.className = 'eo-bad';
                    opOut.textContent = '引用的任务缺少必填项：' + missReq.join('、') + '。请到「任务」模式补齐。';
                    return;
                }
            }
            btnGo.disabled = true;
            btnGo.textContent = '正在生成链骨架…';
            // 2026-12-08 危晓：有了进度条之后，这一行「正在设计这条链由哪几个事件串成，请稍候…」
            // 与进度条里的标题与步骤重复，删掉。清空而不是留着旧内容——
            // 面板重画时它会原样显示，看起来像还停在上一轮的结果上。
            opOut.className = 'eo-hint';
            opOut.textContent = '';
            try {
                startProgress('正在生成链骨架', 'chain-skeleton');
                const gen = await createChainSkeleton(
                    String(prefs.__chainName || '').trim(), prefs, prefs.__chainNodes,
                    // 2026-11-10 危晓报的两件事，根因都是这一行：
                    // (1) 节点里填的衔接条件不生效——原来只映射 primary/brief，triggers 被丢掉，
                    //     createChainSkeleton 里那段「用户填了用用户的」永远拿不到值，只好用模型的。
                    // (2) 节点里配的事件参数不生效——prefs 也没传。
                    // 改成整份透传，由下游各取所需。
                    prefs.__chainNodePrefs.map(x => ({
                        primary: x.primary,
                        brief: x.brief,
                        triggers: Array.isArray(x.triggers) ? x.triggers : [],
                        prefs: x.prefs || null,
                    })),
                    String(prefs.__chainPressure || '').trim());
                // run 是本次取得（或复用）的会话号与参数指纹，交给预览存下来
                const chain = gen.chain;
                const raw = gen.raw;
                const problems = gen.problems;
                const run = gen.run || null;
                if (problems.length) warn('链骨架有问题：' + problems.join('；'));
                opOut.className = problems.length ? 'eo-bad' : 'eo-ok';
                opOut.textContent = problems.length
                    ? '骨架已生成，以下数处需确认：' + problems.join('；')
                    : '骨架已生成，确认无误就可以逐条生成。';
                openChainPreview(chain, problems, raw, run);
            } catch (e) {
                error('生成链骨架失败：', e);
                opOut.className = 'eo-bad';
                // 2026-12-08 危晓：放弃等待不是失败。这里原来一律写「生成链骨架失败：…」，
                // 用户点了放弃会看到「生成链骨架失败：已放弃等待模型返回」，把人主动结束说成了出错，
                // 而且同一件事说两遍。放弃就照原文显示，其余错误才补前缀。
                const msg = String((e && e.message) || e || '').trim();
                opOut.textContent = /^已放弃等待/.test(msg) ? msg : ('生成链骨架失败：' + msg);
            } finally {
                btnGo.disabled = false;
                btnGo.textContent = '生成链骨架';
                // 同生成页：面板被重画过就重画一次，别把灰按钮留在屏幕上
                if (!btnGo.isConnected) repaintPage();
                resetProgress();
            }
        });
        goRow.appendChild(btnGo);
        page.appendChild(goRow);
        page.appendChild(opOut);
        // 2026-12-08 危晓：进度条要跟单事件一样挂在按钮下方。
        // 之前这一页没有锚点，renderProgress 只好退回面板顶部，于是进度条跑到标题下面去了。
        // 这里与生成页、盘点页同一个写法：紧跟按钮行放一个空 div 当锚点。
        const ph = el('div');
        ph.id = 'eo_progress_host';
        ph.dataset.progressHost = 'chain-skeleton';
        page.appendChild(ph);
        if (S.progress.steps.length && (!S.progress.ownerTab || S.progress.ownerTab === S.activeTab)) renderProgress();

        // 已经生成过骨架的，把预览挂出来
        if (S.chainDraft) renderChainPreview(page);
    }

    /**
     * 单个节点的编辑块（M16）。
     *
     * 一个节点的配置 = 主类型 + 一句话概要 + 该主类型的整套事件参数。
     * 参数用 renderPrefsBlock 渲染，与单事件那套是同一个函数，
     * 所以链里的参数和单事件里的参数长得一样、行为一样。
     */
    /**
     * 单事件页的「走向」编辑区（2026-11-23 危晓：只选走向数不够，每个走向也要能自己写）。
     *
     * 数据存 prefs.endings；事件目的（prefs.goal）固定是走向的第一条，
     * 这里填的是「其余的走向」——所以区里不重复问期望那条。
     *
     * 填了的走向会原样进提示词（08-ooc 的 endings 段），模型只补足条数、补细节，不能删不能改方向。
     */
    /**
     * 节点收获（2026-11-23 需求 `20261123-2004`）。
     *
     * 2026-11-23 晚 危晓：去掉条数输入框，改成「加一条 / 删一条」——
     * 条数只决定出现几个空框，而留空本来就不生成，那个数字没有意义。
     * 也没有「AI 自动补充」：留空就是不要，模型只决定埋在哪一步。
     */
    /**
     * 委托参数块（2026-11-26 需求 4.32，单事件页）。
     *
     * 单独一块、默认关（1B / 1B-2）：关着时提示词与产物都跟改动前一样。
     * 七项的键与顺序读 CONTRACT_FORM_FIELDS，别在这里另写一份。
     * 七项全空＝等于没开（P5①），生成时不会产出 contract。
     */
    function renderGenContract(prefs) {
        if (!prefs.contract || typeof prefs.contract !== 'object') prefs.contract = {};
        // 2026-12-14 危晓：委托人可引用既有角色。引用是额外入口，自由文本框原样保留——
        // 组织、行会这类非人物委托照旧手写。
        if (!Array.isArray(prefs.contractClientRefs)) prefs.contractClientRefs = [];
        const box = el('details', 'eo-nodetrig');
        const sum = el('summary', 'eo-nodetrig-sum');
        sum.appendChild(el('span', null, '委托'));
        box.appendChild(sum);

        // 2026-12-14 危晓：任务改由「任务」模式的待选任务提供，这里不再手填八项。
        // 任务是可选项——不引用也能生成，不作任何提示与拦截。
        // 快照在点生成时取（见 snapshotTaskRef），此处只记引用。
        box.appendChild(el('div', 'eo-hint', '引用待选任务：'));
        box.appendChild(renderTaskRefPicker(prefs.contractRef, (ref) => {
            prefs.contractRef = ref || null;
            persistGenForm();
        }));

        if (prefs.contractRef && prefs.contractRef.id) {
            const t = getTask(prefs.contractRef.id);
            if (t) {
                box.appendChild(el('div', 'eo-outline-text', buildTaskEntryContent(t.fields, t.name)));
            }
        }
        return box;
    }

    /**
     * 灵感参考（2026-11-27 需求 4.37 §7.5）。
     * 与走向、委托、节点收获同一套折叠样式（details.eo-nodetrig + summary）。
     * 内容纯文本，不放任何可点元素；不参与生成，也不写进 prefs。
     */
    function renderNsfwInspiration() {
        const box = el('details', 'eo-nodetrig');
        const sum = el('summary', 'eo-nodetrig-sum');
        sum.appendChild(el('span', null, '灵感参考'));
        box.appendChild(sum);
        for (const g of NSFW_INSPIRATION) {
            box.appendChild(el('div', 'eo-trig-line', g.title + '：' + g.items));
        }
        return box;
    }

    function renderGenGains(prefs) {
        if (!Array.isArray(prefs.gains)) prefs.gains = [];
        const box = el('details', 'eo-nodetrig');
        const sum = el('summary', 'eo-nodetrig-sum');
        sum.appendChild(el('span', null, '节点收获'));
        box.appendChild(sum);

        const hint = el('div', 'eo-hint',
            '位置由模型依据剧情决定；奖励内容由用户填写，留空则不生成，模型不会代为补全。');
        box.appendChild(hint);

        const listBox = el('div');
        const paint = () => {
            listBox.innerHTML = '';
            prefs.gains.forEach((g, i) => {
                const row = el('div', 'eo-trig-line');
                row.appendChild(el('span', 'eo-hint', String(i + 1)));
                const inp = el('textarea', 'eo-auto');
                inp.rows = 1;
                inp.value = String(g || '');
                inp.placeholder = '这一步能得到什么，例如：火系熟练度有提升';
                autoGrow(inp);
                inp.addEventListener('input', () => {
                    prefs.gains[i] = inp.value;
                    persistGenForm();
                });
                row.appendChild(inp);
                const del = el('button', 'eo-btn eo-btn-del', '×');
                del.type = 'button';
                del.title = '删掉这条收获';
                del.addEventListener('click', () => {
                    prefs.gains.splice(i, 1);
                    persistGenForm();
                    paint();
                });
                row.appendChild(del);
                listBox.appendChild(row);
            });
        };
        paint();
        box.appendChild(listBox);

        const addRow = el('div', 'eo-row');
        const add = el('button', 'eo-btn', '＋ 加一条收获');
        add.type = 'button';
        add.addEventListener('click', () => {
            if (prefs.gains.length >= 5) {
                log('节点收获最多 5 条');
                return;
            }
            prefs.gains.push('');
            persistGenForm();
            paint();
        });
        addRow.appendChild(add);
        box.appendChild(addRow);
        return box;
    }

    function renderGenEndings(prefs) {
        if (!Array.isArray(prefs.endings)) prefs.endings = [];
        const box = el('details', 'eo-nodetrig');
        const filled = usableUserEndings(prefs);
        // 2026-11-23 危晓：走向数是这个列表的属性，不是难度/规模参数——从「事件参数」挪到标题行
        // 2026-11-23 危晓：标题行只留「走向（N 条）」，条数与「AI 补走向」都是这个列表的设置，
        // 一起收进折叠区——折叠时不该看到一堆设置项。
        const sum = el('summary', 'eo-nodetrig-sum');
        sum.appendChild(el('span', null, '走向'));
        box.appendChild(sum);

        const ctrlRow = el('div', 'eo-row');
        ctrlRow.style.gap = '10px';
        ctrlRow.style.alignItems = 'center';

        // 2026-11-23 晚：档位改成一个可以自己填的数字，不设上限。
        // 老数据存的是「三条/四条/五条」，读的时候换成数；写完就统一是数字了。
        // 2026-11-23 晚：类名原来写成 eo-inp，而项目里只有 eo-input，
        // 等于给了个裸 input——数字颜色发灰、边框是系统默认样式。改回 eo-input。
        const cnt = el('input', 'eo-input');
        cnt.type = 'number';
        cnt.min = '1';
        cnt.step = '1';
        cnt.style.width = '74px';
        cnt.style.textAlign = 'center';
        cnt.style.fontWeight = '600';
        const legacyCount = { '三条': 3, '四条': 4, '五条': 5 }[String(prefs.endingsCount || '').trim()];
        const countNum = Math.max(1, Math.floor(Number(legacyCount || prefs.endingsCount) || 3));
        prefs.endingsCount = String(countNum);
        cnt.value = String(countNum);
        cnt.title = '这次一共几条走向，含期望结局那一条';
        const readCnt = () => Math.max(1, Math.floor(Number(cnt.value) || 3));
        cnt.addEventListener('input', () => {
            prefs.endingsCount = String(readCnt());
            persistGenForm();
            refreshCnt();
        });
        cnt.addEventListener('blur', () => { cnt.value = String(readCnt()); });
        ctrlRow.appendChild(el('span', 'eo-hint', '目标条数'));
        ctrlRow.appendChild(cnt);

        // 2026-11-23 危晓：从「开放」档里拆出来的独立开关，默认允许
        const autoWrap = el('label', 'eo-hint');
        autoWrap.style.display = 'inline-flex';
        autoWrap.style.alignItems = 'center';
        autoWrap.style.gap = '4px';
        const autoChk = el('input');
        autoChk.type = 'checkbox';
        autoChk.checked = prefs.endingsAuto !== false;
        autoWrap.appendChild(autoChk);
        autoWrap.appendChild(el('span', null, 'AI 自动补充至目标条数'));
        autoWrap.title = '关闭后，模型仅写入手动填写的条目，不补充任何内容';
        ctrlRow.appendChild(autoWrap);

        const cntLabel = el('span', 'eo-hint', '');
        ctrlRow.appendChild(cntLabel);
        box.appendChild(ctrlRow);

        // 2026-11-23 危晓：填了触发或结果，「已填写 N 条」要当场变。
        // 输入框是一个个现画的，逐个挂监听容易漏（上一版就漏了结果框），
        // 这里在容器上统一接 input 冒泡，覆盖整个走向区。
        box.addEventListener('input', () => { if (typeof refreshCnt === 'function') refreshCnt(); });

        // 2026-11-23 方案一：手填 ≥3 条时，条数已经由手填决定，下拉只当汇总——置灰，
        // 并显示真实条数（手填 6 条时下拉显示「开放」，旁边写「按你填的 6 条」）。
        // 手填 1–2 条时下拉仍然可用：不足三条时要靠它决定模型补几条。
        const refreshCnt = () => {
            const n = usableUserEndings(prefs).length;
            const auto = autoChk.checked;
            if (!auto) {
                // 关掉补充：条数完全由手填决定，下拉没有意义
                cnt.disabled = true;
                cntLabel.textContent = n
                    ? `（期望 1 条 + 已填写 ${n} 条，不补充）`
                    : '（期望 1 条；没写走向，也不会补）';

                return;
            }
            // 2026-11-23 修正：手填过走向也不能把目标条数锁死。
            // 上一版是按手填条数直接禁用它，等于「填了三条就再也改不了条数」——
            // 而「手填 3 条 + 目标五条 → AI 补 2 条」本来是合理用法。
            // 现在下拉始终可用（只有关掉 AI 补时才置灰，因为那时条数完全由手填决定）。
            cnt.disabled = false;
            // 2026-11-23 危晓：把数量来源拆开写清楚——你写的几条、期望那一条、AI 还要补几条。
            const spec = endingsSpecOf(prefs);
            const target = spec && spec.n ? spec.n : 3;
            const aiFill = Math.max(0, target - (n + 1));
            // 2026-11-23 危晓：不分「填了」和「没填」两种说法了，一律三段相加，
            // 一眼看出这 N 条走向是怎么凑齐的。
            const over = target > ENDINGS_HINT_MAX
                ? `；目标 ${target} 条偏多了，写这么散模型容易兜不住`
                : '';
            cntLabel.textContent = `（期望 1 条 + 已填写 ${n} 条 + AI补充 ${aiFill} 条${over}）`;
        };
        autoChk.addEventListener('change', () => {
            prefs.endingsAuto = autoChk.checked;
            persistGenForm();
            refreshCnt();
        });
        box.appendChild(sum);

        const listBox = el('div', 'eo-nodetrig-list');
        let addBtn = null;
        const paint = () => {
            listBox.textContent = '';
            prefs.endings.forEach((ed, ei) => {
                // 2026-12-07：行渲染抽成 buildEndingRow，与链节点编辑器共用。
                // 单事件这边没有「接着」下拉；填了触发却没写结果时多给一行红字提醒。
                const row = buildEndingRow(ed, ei, {
                    onChange: () => { persistGenForm(); refreshCnt(); },
                    onDelete: (idx) => {
                        prefs.endings.splice(idx, 1);
                        persistGenForm();
                        paint();
                    },
                    delMarginAuto: true,
                    warnNoResult: true,
                });
                listBox.appendChild(row);
            });
            refreshCnt();
            // 2026-11-23：一条事件最多 8 条走向，到了就不再给加
            if (addBtn) {
                // 2026-11-23 晚：手填走向不再卡条数，写几条由用户定。
            }
        };
        paint();
        box.appendChild(listBox);

        const addRow = el('div', 'eo-row');
        addBtn = el('button', 'eo-btn', '＋ 加一条走向');
        addBtn.type = 'button';
        addBtn.addEventListener('click', () => {
            // 2026-11-23 晚：不设条数上限，这里不再拦。
            prefs.endings.push({ when: '', result: '', likelihood: '' });
            persistGenForm();
            paint();
        });
        addRow.appendChild(addBtn);
        box.appendChild(addRow);
        paint();   // addBtn 建好后再画一次，把禁用状态刷上

        return box;
    }

    /**
     * 某个节点的「走向」编辑区（2026-11-23 危晓定，取代原来的「衔接条件」）。
     *
     * 放在「各节点」配置里，和该节点的主类型、要做的事摆在一起——
     * 因为填的时候节点数已经定了，知道有哪几个节点可以指向。
     *
     * 数据存在 prefs.__chainNodePrefs[i].endings，与骨架里模型给的 chain.nodes[i].endings
     * 是两份，生成骨架时由 createChainSkeleton 合并：用户填了用用户的，没填用模型的。
     * 这样「先填走向再生成骨架」和「生成完再回来改」两条路都成立。
     *
     * 老数据（只有 triggers）打开时一次性反填成走向——需求 §3.3：不兼容，但要给搬家，
     * 否则用户手上那几条链的衔接条件会静默消失。
     */
    function renderNodeEndings(prefs, i, repaint, onCountChange) {
        const cur = prefs.__chainNodePrefs[i] || (prefs.__chainNodePrefs[i] = { primary: '', brief: '', prefs: null });
        if (!Array.isArray(cur.endings)) cur.endings = [];
        // 2026-11-24 危晓：链节点也要能设走向数与 AI 自动补充。
        // 数据写进节点自己的 prefs（endingsSpecOf 读的就是它）；同时把走向镜像回 prefs.endings，
        // 「手填几条 / 期望一条 / AI 补几条」这笔账才算得出来。
        if (!cur.prefs) cur.prefs = (typeof defaultPrefs === 'function') ? defaultPrefs() : {};
        const sync = () => {
            cur.prefs.endings = cur.endings.map(e => ({ ...e }));
            persistGenForm();
        };
        // 2026-11-25 危晓：走向变了要立刻生效，不能等到切页才刷新。
        // 原来只在 paint()（加/删走向）后调一次，改文字走的是 sync()，结果框里填了结果、
        // 收尾去向那一行还是「固定接下一节点」，得切出去再回来才对。
        // 输入框每敲一个字都走 sync，重画下拉会打断正在做的选择，
        // 所以只等浏览器把这一轮输入处理完之后（setTimeout 0）再判，并且只在状态真的翻转时重画。
        let fixedToShown = null;
        const onCountChangeLater = () => {
            if (typeof onCountChange !== 'function') return;
            const nowFixed = chainUserEndings(cur).length === 0;
            if (fixedToShown === null) { fixedToShown = nowFixed; return; }
            if (nowFixed === fixedToShown) return;
            fixedToShown = nowFixed;
            setTimeout(() => {
                try { onCountChange(); } catch (e) { log('收尾去向刷新失败：' + (e && e.message)); }
            }, 0);
        };
        const syncAll = () => { sync(); onCountChangeLater(); };
        sync();

        if (!cur.endings.length && Array.isArray(cur.triggers) && cur.triggers.length) {
            cur.endings = cur.triggers.map(t => ({
                when: String((t && t.condition) || ''),
                result: '',
                to: (t && t.to == null) ? 'end' : String(t.to),
                likelihood: '',
            }));
            delete cur.triggers;
            sync();
        }

        // 2026-11-23 晚（危晓）：上一版节点框里挂着单事件的走向栏，它写的是 cur.prefs.endings ——
        // 那套数据不被 buildPrefsBlock 输出、也不被 createChainSkeleton 合并，填了等于没填。
        // 那栏已删，这里先把填过内容的搬进 cur.endings，否则用户之前写的走向会静默消失。
        if (!usableUserEndings(cur).length) {
            const legacy = (cur.prefs && Array.isArray(cur.prefs.endings)) ? usableUserEndings(cur.prefs) : [];
            if (legacy.length) {
                cur.endings = legacy.map(e => ({
                    when: String(e.when || '').trim(),
                    result: String(e.result || '').trim(),
                    to: (e.to == null || String(e.to).trim() === '') ? 'end' : String(e.to).trim(),
                    likelihood: String(e.likelihood || '').trim(),
                }));
                sync();
            }
        }

        const n = chainNodeCountOf(prefs.__chainNodes);
        const from = i + 1;
        const others = [];
        for (let k = 1; k <= n; k++) if (k !== from) others.push(k);

        // 2026-11-14 危晓：整块默认收起（填过几条在标题里就能看见）。
        const box = el('details', 'eo-nodetrig');
        const filled = usableUserEndings(cur);
        const sum = el('summary', 'eo-nodetrig-sum',
            '走向' + (filled.length ? `（${filled.length} 条）` : ''));
        box.appendChild(sum);

        // 2026-11-24 危晓：走向数与 AI 自动补充（原来只有单事件页有）。
        const ctrlRow = el('div', 'eo-row');
        ctrlRow.style.gap = '10px';
        ctrlRow.style.alignItems = 'center';

        const cnt = el('input', 'eo-input');
        cnt.type = 'number';
        cnt.min = '1';
        cnt.step = '1';
        cnt.style.width = '74px';
        cnt.style.textAlign = 'center';
        cnt.style.fontWeight = '600';
        const legacyCount = { '三条': 3, '四条': 4, '五条': 5 }[String(cur.prefs.endingsCount || '').trim()];
        const countNum = Math.max(1, Math.floor(Number(legacyCount || cur.prefs.endingsCount) || 3));
        cur.prefs.endingsCount = String(countNum);
        cnt.value = String(countNum);
        cnt.title = '这一环一共几条走向，含期望结局那一条';
        const readCnt = () => Math.max(1, Math.floor(Number(cnt.value) || 3));
        cnt.addEventListener('input', () => {
            cur.prefs.endingsCount = String(readCnt());
            sync();
            refreshCnt();
        });
        cnt.addEventListener('blur', () => { cnt.value = String(readCnt()); });
        ctrlRow.appendChild(el('span', 'eo-hint', '目标条数'));
        ctrlRow.appendChild(cnt);

        const autoWrap = el('label', 'eo-hint');
        autoWrap.style.display = 'inline-flex';
        autoWrap.style.alignItems = 'center';
        autoWrap.style.gap = '4px';
        const autoChk = el('input');
        autoChk.type = 'checkbox';
        autoChk.checked = cur.prefs.endingsAuto !== false;
        autoWrap.appendChild(autoChk);
        autoWrap.appendChild(el('span', null, 'AI 自动补充至目标条数'));
        autoWrap.title = '关闭后，模型仅写入手动填写的条目，不补充任何内容；链式事件需确保本节与下一节衔接';
        autoChk.addEventListener('change', () => {
            cur.prefs.endingsAuto = autoChk.checked;
            sync();
            refreshCnt();
        });
        ctrlRow.appendChild(autoWrap);

        const cntLabel = el('span', 'eo-hint', '');
        ctrlRow.appendChild(cntLabel);
        box.appendChild(ctrlRow);

        // 手填 ≥1 条时按手填算，否则按目标条数；与单事件页同一口径
        const refreshCnt = () => {
            const filled = usableUserEndings(cur).length;
            const auto = autoChk.checked;
            if (!auto) {
                cnt.disabled = true;
                cntLabel.textContent = filled
                    ? `（期望 1 条 + 已填 ${filled} 条，不补充）`
                    : '（期望 1 条；没写走向，也不会补）';
                return;
            }
            cnt.disabled = false;
            const spec = endingsSpecOf(cur.prefs);
            const target = spec && spec.n ? spec.n : 3;
            const aiFill = Math.max(0, target - (filled + 1));
            cntLabel.textContent = `（期望 1 条 + 已填 ${filled} 条 + AI 补 ${aiFill} 条 = ${target}）`;
        };
        refreshCnt();

        const listBox = el('div', 'eo-nodetrig-list');
        const paint = () => {
            listBox.textContent = '';
            cur.endings.forEach((ed, ei) => {
                // 2026-12-07：行渲染抽成 buildEndingRow，与单事件页共用。
                // 链节点这边多「接着」下拉；结果未填的提醒单事件才有，这里不开。
                const row = buildEndingRow(ed, ei, {
                    onChange: () => syncAll(),
                    chain: { others, onPickTo: () => syncAll() },
                    onDelete: (idx) => {
                        cur.endings.splice(idx, 1);
                        sync();
                        paint();
                    },
                    delMarginAuto: false,
                    warnNoResult: false,
                });
                listBox.appendChild(row);
            });
            refreshCnt();
            // 走向条数一变，上面那行「收尾去向」也要跟着重新判定能否自选
            if (typeof onCountChange === 'function') {
                try { onCountChange(); } catch (e) { log('收尾去向刷新失败：' + (e && e.message)); }
            }
        };
        paint();
        box.appendChild(listBox);

        const addRow = el('div', 'eo-row');
        const add = el('button', 'eo-btn', '＋ 加一条走向');
        add.type = 'button';
        add.addEventListener('click', () => {
            const nxt = others.includes(from + 1) ? String(from + 1)
                : (others.length ? String(others[0]) : 'end');
            // 2026-12-08：likelihood 默认留空，与单事件页一致——用户没选就是没选，
            // 预填一个档位等于替他做了决定。单事件那侧本来就不带 to（它没有节点概念），这里保留 to。
            cur.endings.push({ when: '', result: '', to: nxt, likelihood: '' });
            sync();
            paint();
        });
        addRow.appendChild(add);
        box.appendChild(addRow);

        return box;
    }

    function renderChainNodeEditor(prefs, i, repaint) {
        const cur = prefs.__chainNodePrefs[i] || (prefs.__chainNodePrefs[i] = { primary: '', brief: '', prefs: null });

        const box = el('details', 'eo-prefgroup eo-chainnode-box');
        box.open = false;

        const sum = el('summary', 'eo-prefgroup-sum');
        const paintSum = () => {
            const ty = cur.primary || '模型自定';
            const br = String(cur.brief || '').trim();
            sum.textContent = `节点 ${i + 1}：${ty}` + (br ? ` · ${br}` : '');
        };
        paintSum();
        box.appendChild(sum);

        const body = el('div', 'eo-prefgroup-body');

        // 主类型
        const tyRow = el('div', 'eo-row');
        // 2026-11-22 危晓：节点的主类型也标星号（与单事件页一致；这里留空是「模型自定」，但用户填了才更准）
        const tyLab = el('span', null, '主类型');
        const tyStar = el('span', null, '*');
        tyStar.style.color = 'var(--eo-danger)';
        tyStar.style.marginLeft = '2px';
        tyLab.appendChild(tyStar);
        tyLab.title = '建议填，留空则由模型自定';
        tyRow.appendChild(tyLab);
        const sel = el('select', 'eo-sel');
        sel.style.flex = '1';
        const optAuto = el('option', null, '（模型自定）');
        optAuto.value = '';
        if (!cur.primary) optAuto.selected = true;
        sel.appendChild(optAuto);
        // 2026-12-07：选项构造抽成 buildMainTypeOptions，与单事件页共用；文案差异由参数给。
        for (const o of buildMainTypeOptions('其他（兜底）')) {
            if (o.value === cur.primary) o.selected = true;
            sel.appendChild(o);
        }
        sel.addEventListener('change', () => {
            cur.primary = sel.value;
            persistGenForm();
            paintSum();
            // 类型一变，参数区要整个换掉（不同主类型参数不同）
            repaintPage();
        });
        tyRow.appendChild(sel);
        body.appendChild(tyRow);

        // 2026-11-22 危晓：节点也要能选次类型，和单事件页一致（最多 3 个，可不选）
        // 2026-12-07：按钮组抽成 buildSubTypePicker；同比单事件页，这里不铺「已删的自定义次类型」、
        // 计数不染色、不挂自定义入口，满额提示写运行日志——一律用 cfg 开关保持原样。
        {
            if (!Array.isArray(cur.subTypes)) cur.subTypes = [];
            body.appendChild(buildSubTypePicker({
                current: cur.subTypes,
                max: MAX_SUB_TYPES,
                includeDeleted: false,
                warnStyle: false,
                customEntry: false,
                onLimitHit: (msg) => log(`次类型最多选 ${MAX_SUB_TYPES} 个，先取消一个再选`),
                onChange: (list) => {
                    cur.subTypes = list;
                    persistGenForm();
                    paintSum();
                },
            }));
        }

        // 概要
        // 2026-11-14 危晓：这一项和下面「事件目的」看着重复。根因是占位符说的是
        // 「这一环要做什么」，而目的那一格的例子反而更具体，两边都在讲"做什么"。
        // 现在把边界写死：这里只写动作本身（去哪儿、干什么），一句话、当目录用；
        // 结果意图归「事件目的」，过程走法归「框架提示」。
        const brRow = el('div', 'eo-row');
        // 2026-11-22 危晓：这个标签和下面的「事件目的」看着重复，去掉标签，靠占位符说明
        const bi = elAuto(null, cur.brief, '一句话＋动作：进桦木沟找那头翻篱的兽崽');
        bi.style.flex = '1';
        bi.addEventListener('input', () => {
            cur.brief = bi.value;
            persistGenForm();
            paintSum();
        });
        brRow.appendChild(bi);
        body.appendChild(brRow);

        // 额外要求 / 事件目的 / 框架提示（2026-11-10 补）
        // 起因：查第 8 项时才发现节点编辑器里根本没有这三项的输入框，
        // 它们只长在单事件页上。而 buildChainNodePrompt 本来就按
        // extra / goal / promptHint 去读节点参数，读的永远是空值。
        // 换句话说链模式下这三项既没有入口、也没有输出，用户想给某一环写点具体剧情没有地方写。
        //
        // 存法：和单事件页一样存在 cur.prefs 上（extra 有默认值「无」，另两项空着就是没填）。
        // 为此这里要先把 cur.prefs 建好——原来它在下面「事件参数」那段里才懒创建，
        // 而那一段要求先选了主类型。这三项不该等主类型，所以在前面就补上。
        if (!cur.prefs) {
            cur.prefs = Object.assign(defaultPrefs(), { eventMainType: cur.primary || '' });
            // 链级难度等级作为这个节点的初值，与下面「事件参数」那段原来的做法一致
            if (prefs[PREF_LEVEL_ITEM.key]) cur.prefs[PREF_LEVEL_ITEM.key] = prefs[PREF_LEVEL_ITEM.key];
        }

        {
            // 注意：「额外要求」这个输入框不用在这里造——renderPrefsBlock 末尾本来就有，
            // 链节点正是调它渲染参数区的，再加一个就会出现两个一模一样的框（真机上撞到过）。
            // 这里只补它没有的两项：事件目的、框架提示。

            // 2026-11-14 危晓：三项分工写进标签本身，不靠用户猜。
            // 「做什么」＝动作（去哪儿、干什么）；
            // 「事件目的」＝这一环最终要达成什么（结果，硬约束）；
            // 「框架提示」＝怎么走（过程，软建议）。
            // 说明收进问号，与单事件页同一交互；留空说法统一成「不填就由模型来定」。
            // 2026-12-07：期望结局的标题与输入框抽成 buildGoalSection，与单事件页共用。
            // 2026-11-24 危晓定：事件链里期望结局必填（生成时会拦，没填就报错指出第几个节点）。
            for (const node of buildGoalSection(cur.prefs, {
                rows: 2,
                placeholder: '到这一环结束时，玩家已确认兽崽是被人放出来的，但还不知道是谁',
                hintTitle: true,
                title: '必填：这一环收在哪。只写这一条走向时，收尾去向会自动接到下一个节点',
                onChange: () => persistGenForm(),
            })) body.appendChild(node);
        // 2026-12-07 危晓：期望结局本身也是一条走向，链节点里同样要能设难易。
        // 存 cur.prefs.goalLikelihood；用户可选固定三档加「＋ 自定义…」。
        {
            const gLkRow = el('div', 'eo-trig-line');
            gLkRow.appendChild(el('span', 'eo-hint', '期望结局的难易'));
            // 2026-12-08 危晓：空档的说法统一成「（由剧情定）」，单事件与链节点一致。
            const gp = buildLikelihoodPicker('（由剧情定）', cur.prefs.goalLikelihood,
                (v) => { cur.prefs.goalLikelihood = v; persistGenForm(); });
            gLkRow.appendChild(gp.sel);
            // 2026-12-08：wrap 是自定义输入框，必须和下拉挂在同一个行容器里。
            // 挂到 body 上会掉到下一行单独显示，用户看不出它跟这个下拉是一体的。
            gLkRow.appendChild(gp.wrap);
            body.appendChild(gLkRow);
        }
            // 2026-11-25 危晓定：收尾去向改成三选一、默认接下一节点：
            //   节点 N+1（默认，最后一节点没有这一项）/ 链到此结束 / 另指定某个节点。
            //
            // 2026-11-25 晚（危晓报「我手动加了一个走向并填了结果，收尾去向还是固定不能改」）：
            // 原来的判据是「usableUserEndings(本节点).length <= 1」，即手填 0 条时也算「只剩期望结局」，
            // 于是刚打开节点框、还没动手就先被锁住，加了一条走向也不解锁。期望结局不是一条可数的走向，
            // 它永远存在；这里该看的是**用户手填了几条**：≥1 条就说明这一环不再是「单走向」，放给用户选。
            const gtN = chainNodeCountOf(prefs.__chainNodes);
            const isLastNode = i + 1 >= gtN;
            const pickNext = isLastNode ? 'end' : String(i + 2);
            // 期望结局收尾之后通向哪（goalTo）在这里不预先算：能不能改、默认去哪，全部在 fill() 里现数现写。
            // 收尾去向能不能改，由 fill() 每次重画时现数，不在打开节点框时算一次（否则要切页回来才生效）。
            // 2026-11-26：界面与生成侧的口径有意分开，别把两边“统一”：
            //   界面=用户手填了几条（手填 ≥1 就放给用户选）；
            //   生成侧=手填 + 期望结局 + AI 自动补充会添出来的合计数（11-flow.js）。
            // 界面若也按合计算，开了自动补充的节点永远只剩“固定”一种形态，用户看不到也选不了去向。
            const row = el('div', 'eo-row');
            const fill = () => {
                row.textContent = '';
                // 每次重画都现数，不能用打开节点框时算好的值。
                // 2026-11-26 危晓报「填了走向还是固定」：这里以前数节点对象的另一份 endings，
                // 而走向栏写的是 cur.endings，两者只在 sync 时才镜像同步，于是刚填完的那条数不到，
                // 行就被钉死了。现在直接数 cur.endings（与走向栏同一份），口径仍由 chainUserEndings 定：结果必填。
                const pinned = chainUserEndings(cur).length === 0 && !isLastNode;
                if (pinned) {
                    // 还没写别的走向：去向由程序固定接下一节点，整行换成一句说明
                    cur.prefs.goalTo = pickNext;
                    row.appendChild(el('span', 'eo-hint',
                        `收尾去向：节点 ${i + 2}`));
                    return;
                }
                row.appendChild(el('span', 'eo-hint', '收尾去向'));
                const gtSel = el('select', 'eo-sel');
                const putTo = (v, lab) => {
                    const o = el('option', null, lab);
                    o.value = v;
                    if (String(cur.prefs.goalTo || '').trim() === v) o.selected = true;
                    gtSel.appendChild(o);
                };
                if (!isLastNode) putTo(pickNext, `节点 ${i + 2}（下一节点）`);
                putTo('end', isLastNode ? '链到此结束（最后一节点）' : '链到此结束');
                for (let k = 1; k <= gtN; k++) {
                    if (k === i + 1) continue;
                    if (k === i + 2) continue;
                    putTo(String(k), `节点 ${k}`);
                }
                // 老数据没填过：默认值直接落进 prefs，界面显示什么就保存什么
                if (!String(cur.prefs.goalTo || '').trim()) cur.prefs.goalTo = pickNext;
                gtSel.title = '按期望结局收尾之后，这一环通向哪';
                gtSel.addEventListener('change', () => {
                    cur.prefs.goalTo = gtSel.value;
                    persistGenForm();
                });
                row.appendChild(gtSel);
            };
            fill();
            body.appendChild(row);
            // 往下填走向时回来重画这一行：走向条数一变，能不能选就跟着变
            const fillGoalTo = fill;
            // 上一版把单事件的 renderGenEndings 也挂进来，节点框里于是出现两个「走向」栏；
            // 而它写的是 cur.prefs.endings —— buildPrefsBlock 不输出这个键、createChainSkeleton 也不合并它，
            // 填了等于没填。这里删掉，只留 renderNodeEndings。
            // 2026-11-26 危晓报「填了走向收尾去向仍固定」：真因是两边数的不是同一份数据——
            // 界面的走向栏写 cur.endings，而收尾去向那行数的是 cur.prefs.endings（只有 sync 时镜像过去）。
            // 以 cur.endings 为准，两边就看同一份。
            // 排版与单事件页对齐：期望结局 → 走向 → 桥段要求 → 额外要求。
            body.appendChild(renderNodeEndings(prefs, i, repaint, fillGoalTo));
            // 2026-11-25 危晓：节点框里要能填收获。
            // 分工没变——「有什么收获」由用户写，「落在哪一步」仍旧由模型按剧情定；
            // 链模式下区别只在于：填在哪个节点，收获就归哪个节点（这一环里得到什么）。
            // 2026-11-24 那次把这栏摘掉，是因为当时按需求 §3 理解为「链节点不该有填写位」，
            // 而且当时 cur.prefs 还是 null 会抛 TypeError；现在两条都不成立（cur.prefs 在上面已建好）。
            body.appendChild(renderGenGains(cur.prefs));
            // 2026-12-07：桥段要求抽成 buildHintSection，与单事件页共用。
            for (const node of buildHintSection(cur.prefs, {
                rows: 2,
                placeholder: '先看羊圈，再顺着足迹进林子，中途被扑一次',
                hintTitle: true,
                onChange: () => persistGenForm(),
            })) body.appendChild(node);
        }

        // 额外要求挪到事件参数之上（2026-11-14 危晓要求）：
        // 和事件目的、框架提示同属「想让模型额外照办的事」，摆在一起；
        // 原来它长在参数区最末尾，翻过折叠块才看得到。
        // 注意：参数区 renderPrefsBlock 已经不再画这一行，这里补上不会重复。
        if (cur.prefs) body.appendChild(renderExtraRow(cur.prefs));

        // 衔接条件（2026-11-09 危晓）：在「各节点」这里填，不用跑去骨架预览里改。
        // 放到这里的原因是节点数在这一屏就能定，填条件时已经知道有几个节点可以指向。
        // 存法：prefs.__chainNodePrefs[i].endings = [{when, result, to, likelihood}]，
        // 骨架生成后由 createChainSkeleton 合并——用户填了用他的，没填用模型给的。
        // 2026-11-23 晚：这一栏已挪到「期望结局」之后（与单事件页排版一致），此处不再重复渲染。


        // 该类型的整套事件参数
        if (cur.primary) {
            // cur.prefs 已在上面建好，这里直接用；不再重复一段永远不执行的初始化。
            cur.prefs.eventMainType = cur.primary;
            const pbox = el('div', 'eo-chainnode-prefs');
            renderPrefsBlock(pbox, cur.prefs, {
                groupMode: (cur.groupMode = cur.groupMode || {}),
                // 折叠状态按节点分开，否则节点1 展开哪组，节点2 的同名组也跟着展开
                ns: 'node' + i,
                repaint,
                // 2026-11-10 危晓：改成只写「事件参数」。
                // 节点序号在外层折叠块标题里已经有了，这里再写一遍是重复。
                title: '事件参数',
                showLast: false,
                showReset: false,
            });
            body.appendChild(pbox);
        } else {
            body.appendChild(el('div', 'eo-hint',
                '选择主类型后，此处显示该类型专属的事件参数。'));
        }

        box.appendChild(body);

        // 展开状态记在模块里，重绘后仍开着
        box.addEventListener('toggle', () => {
            if (box.open) openPrefGroups.add('chainNode' + i);
            else openPrefGroups.delete('chainNode' + i);
        });
        box.open = openPrefGroups.has('chainNode' + i);

        return box;
    }

    function renderGenSingle(page) {
        // --- 新建事件表单 ---
        page.appendChild(el('div', 'eo-sec', '事件'));
        const nameRow = el('div', 'eo-row');
        nameRow.appendChild(el('label', null, '事件名'));
        const nameInput = elAuto(null, S.draftName, '例如：东方快车谋杀案');
        markKey(nameInput, 'gen.name');
        nameInput.addEventListener('input', () => { S.draftName = nameInput.value; persistGenForm(); });
        // 切走或刷新前的最后一道保险：输入法组字中可能没触发 input，失焦时再存一次
        nameInput.addEventListener('change', persistGenForm);
        nameRow.appendChild(nameInput);
        page.appendChild(nameRow);

        // 偏好状态放在闭包里，切换大致/详细或改档位只重绘内容区，
        // 不重建折叠壳，所以不会自己折回去
        const prefs = getDraftPrefs();
        const groupMode = getGroupModes();

        // 生成模式：单事件 / 事件链。切到链就整页换一套界面。
        // --- 事件类型：主类型单选，次类型最多三个 ---
        page.appendChild(el('div', 'eo-sec', '事件类型'));

        // 自定义类型（2026-11-04）：选「＋自定义」就地弹输入框，输入的名字存进设置，
        // 写回 mainTypes / subTypes，之后和内置类型一样出现在列表里
        function addCustomType(kind) {
            const isMain = kind === 'main';
            const cur = isMain ? getMainTypes() : getSubTypes();
            const input = window.prompt(
                isMain ? '输入一个主类型名称（会和内置类型一起出现在下拉里）' : '输入一个次类型名称（会加进下面的选项按钮里）',
                '');
            if (input === null) return '';
            const name = String(input).trim();
            if (!name) return '';
            if (cur.includes(name) || name === EVENT_TYPE_DEFAULT) {
                log(`类型「${name}」已存在，未重复添加`);
                return name;
            }
            const s = getSettings();
            const key = isMain ? 'mainTypes' : 'subTypes';
            const base = isMain ? EVENT_MAIN_TYPES : EVENT_SUB_TYPES;
            const stored = (s.preset && Array.isArray(s.preset[key])) ? s.preset[key].slice() : [];
            // 第一次改就从内置那套的基础上加，否则用户会发现自己加了一个类型、内置的全没了
            const merged = (stored.length ? stored : base.slice());
            if (!merged.includes(name)) merged.push(name);
            s.preset[key] = merged;
            saveSettings();
            log(`已添加${isMain ? '主' : '次'}类型「${name}」，共 ${merged.length} 个`);
            repaintPage();
            return name;
        }

        const mainRow = el('div', 'eo-row');
        // 2026-11-22 危晓：必选字段标星号，别让人点了「开始生成」才发现没选
        const mainLab = el('label', null, '主类型');
        const mainStar = el('span', null, '*');
        mainStar.style.color = 'var(--eo-danger)';
        mainStar.style.marginLeft = '2px';
        mainLab.appendChild(mainStar);
        mainLab.title = '必选';
        mainRow.appendChild(mainLab);
        const mainSel = el('select', 'eo-sel');
        mainSel.style.flex = '1';
        // 2026-11-05 M1：主类型改成必选（定稿 1B）。
        // 原来第一项是「根据当前情况自行设定」，等于让模型猜——猜错整个事件就白生成了，
        // 而且八套骨架之后必须知道是哪一类才能挑内层字段，猜不得。
        // 现在第一项是空占位「请选择主类型」，选中它时「开始生成大纲」禁用并提示。
        const MAIN_UNSET = '';
        {
            const o = el('option', null, '请选择主类型');
            o.value = MAIN_UNSET;
            mainSel.appendChild(o);
        }
        // 2026-12-07：选项构造抽成 buildMainTypeOptions，与链节点编辑器共用；
        // 「其他」的文案两边不同，由参数给（这里要说明它是兜底）。
        for (const o of buildMainTypeOptions('其他（兜底，十三个专用类型都不贴时才选）')) {
            mainSel.appendChild(o);
        }
        const MAIN_CUSTOM = '__eo_main_custom__';
        const mainCustomOpt = el('option', null, '＋ 自定义…');
        mainCustomOpt.value = MAIN_CUSTOM;
        mainSel.appendChild(mainCustomOpt);
        // 手打过的类型名也记在草稿里，重绘后仍能选中
        // 2026-11-05 M1：旧草稿里可能还存着 EVENT_TYPE_DEFAULT（「根据当前情况自行设定」），
        // 那个值现在不再是合法主类型了，读到时按「未选」处理，逼用户重新选一次。
        const rawMain = String(prefs.eventMainType || '').trim();
        const curMain = (rawMain && rawMain !== EVENT_TYPE_DEFAULT) ? rawMain : MAIN_UNSET;
        if (!Array.from(mainSel.options).some(o => o.value === curMain) && curMain !== MAIN_CUSTOM) {
            const o = el('option', null, curMain);
            o.value = curMain;
            mainSel.appendChild(o);
        }
        mainSel.value = curMain;
        mainSel.addEventListener('change', () => {
            if (mainSel.value === MAIN_CUSTOM) {
                const added = addCustomType('main');
                prefs.eventMainType = added || curMain;
                persistGenForm();
                if (!added) repaintPage();
                return;
            }
            const prevType = prefs.eventMainType;
            prefs.eventMainType = mainSel.value;
            // 2026-11-06 M4.2：切换前先把当前这套值存回它自己的类型名下，
            // 再从新类型名下取。不这么做，切走就丢、切回来是空的。
            // 顺序要紧：先存旧类型，再取新类型，否则刚存的值会被立刻覆盖。
            if (prevType && prevType !== prefs.eventMainType) {
                setTypePrefs(prevType, prefs);
                const restored = getTypePrefs(prefs.eventMainType);
                Object.assign(prefs, restored);
            }
            persistGenForm();
            // 2026-11-06 真机反馈：切主类型后下面的设置项没变化。
            // 原因有两层，这里修的是第一层——change 里只存了草稿、没重绘，
            // 页面还是上一次画的那张，用户改完看不出任何反应。
            // 第二层（下面那批设置项本身与主类型无关）是另一件事，见 renderGenForm 里的说明。
            // 2026-11-06 M4.2：第二层已修，参数区现在按 prefsForType 出，重绘就能跟着变。
            repaintPage();
        });
        mainRow.appendChild(mainSel);
        page.appendChild(mainRow);

        // 主类型列表里已有的自定义类型，给一个删除入口，否则加错了只能去设置里改
        {
            const customMains = getMainTypes().filter(x => !EVENT_MAIN_TYPES.includes(x));
            if (customMains.length) {
                const box = el('div', 'eo-hint');
                box.appendChild(el('span', null, '自定义主类型：'));
                for (const name of customMains) {
                    const del = el('button', 'eo-btn', `✕ ${name}`);
                    del.type = 'button';
                    del.title = '从主类型列表里移除';
                    del.style.marginRight = '6px';
                    del.addEventListener('click', () => {
                        const s = getSettings();
                        const stored = (s.preset && Array.isArray(s.preset.mainTypes) && s.preset.mainTypes.length)
                            ? s.preset.mainTypes.slice() : EVENT_MAIN_TYPES.slice();
                        s.preset.mainTypes = stored.filter(x => x !== name);
                        if (prefs.eventMainType === name) prefs.eventMainType = MAIN_UNSET;
                        saveSettings();
                        persistGenForm();
                        log(`已移除主类型「${name}」`);
                        repaintPage();
                    });
                    box.appendChild(del);
                }
                page.appendChild(box);
            }
        }

        // 次类型：多选按钮，点一下选中/取消，超过上限就拦住
        // 2026-12-07：按钮组抽成 buildSubTypePicker，与链节点编辑器共用。
        // 这一侧保留的三样是单事件页原有的：铺「已删的自定义次类型」、满额时计数染色、末尾挂自定义入口。
        page.appendChild(buildSubTypePicker({
            current: prefs.eventSubTypes || [],
            max: MAX_SUB_TYPES,
            includeDeleted: true,
            warnStyle: true,
            customEntry: true,
            onCustom: () => addCustomType('sub'),
            onChange: (list) => {
                prefs.eventSubTypes = list;
                persistGenForm();
            },
            // 自定义入口加完要重画整页，把新类型铺进按钮组
            onCustomDone: () => repaintPage(),
        }));

        // 事件目的与框架提示放在事件参数之前：这两个是「想要什么」，
        // 偏好是「多难多险」，先想清楚要什么再调强度，顺序才对
        // 2026-11-14 危晓：标题要和链节点那边一致，否则同一功能在两个页面叫两个名字。
        // 说明文字收进问号（与「事件参数」「参与者规模」同一交互），
        // 原来两三行常驻说明把这一屏撑得很挤。
        // 2026-12-07：期望结局的标题与输入框抽成 buildGoalSection，与链节点编辑器共用。
        // 2026-11-24 危晓定：单事件也必填，与链节点保持一致（生成时会拦，没填就报错）。
        // 注意：下面「开始生成」那段还要读 goalInput.value，所以这里保留同名引用。
        const goalNodes = buildGoalSection(prefs, {
            rows: 3,
            placeholder: '让玩家在揭开前逐步发现车上乘客都与同一桩旧案有关，并理解他们为何共同动手',
            title: '必填：这个事件要收在哪；它本身就是走向里的第一条',
            onChange: () => persistGenForm(),
        });
        for (const node of goalNodes) page.appendChild(node);
        const goalInput = goalNodes[1];
        // 2026-12-07 危晓：期望结局本身也是一条走向，它同样有难易，单独给它一个下拉。
        // 存 prefs.goalLikelihood；用户可选固定三档加「＋ 自定义…」。
        {
            const goalLkRow = el('div', 'eo-trig-line');
            goalLkRow.appendChild(el('span', 'eo-hint', '期望结局的难易'));
            // 2026-12-08 危晓：空档的说法统一成「（由剧情定）」，单事件与链节点一致。
            const gpk = buildLikelihoodPicker('（由剧情定）', prefs.goalLikelihood,
                (v) => { prefs.goalLikelihood = v; persistGenForm(); });
            goalLkRow.appendChild(gpk.sel);
            // 2026-12-08：wrap 与下拉同挂一行，理由同上。
            goalLkRow.appendChild(gpk.wrap);
            page.appendChild(goalLkRow);
        }
        // 2026-11-23 危晓：单事件也要能逐条写走向。
        // 上一轮把 renderGenEndings 挂到了链节点编辑器的 body 上（那里用的是 cur.prefs），
        // 单事件页压根没有这一行——他看着「没看到走向区」就是这个原因。
        page.appendChild(renderGenEndings(prefs));
        // 2026-11-26 需求 4.32：委托参数块，默认关，挂在走向之后
        page.appendChild(renderGenContract(prefs));
        // 2026-11-23 需求 `20261123-2004`：节点收获。只在单事件页出现——
        // 链节点的埋点由模型按剧情分配，用户不控制，那里不该有输入框。
        page.appendChild(renderGenGains(prefs));

        // 2026-11-22 危晓：这一栏从「建议」改成硬约束，名字跟着改。
        // 支持一行一个桥段，提示词那边会按行拆成编号列表给模型（08-ooc.js）
        // 2026-12-07：桥段要求抽成 buildHintSection，与链节点编辑器共用。
        // 注意：下面「开始生成」那段还要读 hintInput.value，所以这里保留同名引用。
        const hintNodes = buildHintSection(prefs, {
            rows: 5,
            placeholder: '开场列车遭遇暴雪被困\n死者身中十二刀\n每个乘客的证词互相印证却彼此矛盾\n结尾靠一枚烧焦的信纸残片把所有人的旧案串起来',
            onChange: () => persistGenForm(),
        });
        for (const node of hintNodes) page.appendChild(node);
        const hintInput = hintNodes[1];

        // 2026-11-27 需求 4.37 §7.5：灵感参考，与走向/委托/节点收获同一套折叠样式。
        // 纯展示：不进提示词、不写进 prefs、不参与校验与「沿用上次」；展开后内容不可交互。
        // 2026-12-07 修：这一块是 NSFW 专属，原先无条件渲染，日常杂务等类型下也会出现。
        if (String(prefs.eventMainType || '').trim() === 'NSFW') {
            page.appendChild(renderNsfwInspiration());
        }




        // 额外要求挪到事件参数之上（2026-11-14 危晓要求）：
        // 它和事件目的、框架提示一样是「想让模型额外照办的事」，
        // 原来埋在参数区最末尾，翻过两片折叠块才看得到。
        page.appendChild(renderExtraRow(prefs));

        // 难度等级挪到事件参数之上（2026-11-04 危晓要求）：
        // 它定的是整件事的强度档，下面那些子项里写「根据难度等级自行设定」的都按它推导，
        // 所以位置要在事件参数之上，不能埋在参数里面
        page.appendChild(el('div', 'eo-sec eo-sec-inline', PREF_LEVEL_ITEM.label));

        {
            const lvOpts = [PREF_AUTO_NEW].concat(getDifficultyLevels());
            // 2026-11-22 危晓（截图）：上一行已经有「难度等级」节标题 + 说明，
            // 这里再出一个「难度等级 ?」的标签就是同一个名字写两遍，标签和问号都去掉
            const lvRow = makePrefSelect(prefs, PREF_LEVEL_ITEM.key, '',
                lvOpts.map(o => ({ value: o, label: o })),
                null);
            page.appendChild(lvRow);
            // 等级变了，下面各组的「自行设定」文案跟着变。
            // 参数区在下面才渲染，它的重绘函数此刻还拿不到，所以先留个盒子，
            // 渲染完再塞进去。原来两者在同一个函数里，闭包直接看得见；
            // 参数区抽成独立函数之后，只能这样传。
            const lvSel = lvRow.querySelector('select');
            if (lvSel) {
                lvSel.addEventListener('change', () => {
                    try { if (repaintGroups) repaintGroups(); } catch (e) { warn('刷新偏好文案失败', e); }
                });
            }
        }


        // 事件参数区（M16 抽成独立函数，链模式里每个节点各渲染一份）
        // 返回的是「重绘各组文案」的函数，难度等级下拉改档时要调它。
        // 2026-11-10 修：这一行原来写成 repaintGroups = renderPrefsBlock(...)，
        // 但单事件页里根本没声明 repaintGroups（那个变量只在链页 renderGenChain 里有过），
        // 于是抛 ReferenceError: repaintGroups is not defined，
        // 后面创建底部「开始生成大纲」按钮的代码全部没执行到——真机上就是按钮凭空消失。
        const repaintGroups = renderPrefsBlock(page, prefs, { groupMode, repaint: repaintPage });

        // 上下文预览
        // 这里原本会列出「记忆来源 / 最近楼层 / 世界书 / 纪要」四行统计，
        // 但生成时真正用了哪些上下文，日志页有更准确的一份，这块只是重复占地方，已移除

        const opOut = el('div', 'eo-hint');
        const goRow = el('div', 'eo-row');
        const btnGo = el('button', 'eo-btn eo-primary', '开始生成大纲');
        // 生成中 / 切页回来后恢复按钮状态：busy 是模块级变量，切换标签页不会丢，
        // 但每次 renderPanel 都会新建按钮，所以要按 busy 重新禁用
        if (S.busy) {
            btnGo.disabled = true;
            btnGo.textContent = '正在生成…';
        }
        // 主类型必选（2026-11-05 M1，定稿 1B）：没选就禁用生成并提示，不默认任何类型。
        // 2026-11-10 危晓报「单事件下最下面的生成按钮不见了」——实测按钮确实造出来了，
        // 但没选类型时 disabled=true，.eo-btn:disabled 只有 .5 透明度，
        // 又在长表单最底部，手机上几乎看不出那里有个按钮。
        // 所以改成：按钮始终可点，没选类型时点下去在提示行说明缺什么。
        // 门禁本身不放松——点击回调里照样会拦（见下面的 chosenMain 判断）。
        const refreshGoGate = () => {
            if (S.busy) return;
            const chosen = String(mainSel.value || '').trim();
            const unset = !chosen || chosen === MAIN_UNSET;
            btnGo.disabled = false;
            btnGo.title = unset ? '请先选择主类型再生成' : '';
            if (unset) {
                opOut.className = 'eo-hint';
                opOut.textContent = '还没选主类型：选好之后点上面的「开始生成大纲」。';
            } else if (!skeletonForType(chosen)) {
                // 2026-11-06 M4.1：没有骨架的类型要提前说清楚。
                // 这类类型不是不能生成，是 prompt 里没有示例可照抄，
                // 模型自己发挥出来的字段名可能跟别的事件对不上，生成前先提醒一句。
                opOut.className = 'eo-hint';
                opOut.textContent = '该类型暂无专用骨架，将按通用结构生成，字段可能不完整。';
            } else if (opOut.textContent.indexOf('还没选主类型') === 0) {
                // 选上了就把「还没选」那句清掉
                opOut.className = 'eo-hint';
                opOut.textContent = '';
            } else if (opOut.textContent.indexOf('暂无专用骨架') >= 0) {
                // 从无骨架类型切到有骨架类型，把上面那句提示清掉
                opOut.className = 'eo-hint';
                opOut.textContent = '';
            }
        };
        mainSel.addEventListener('change', refreshGoGate);
        refreshGoGate();
        btnGo.addEventListener('click', async () => {
            if (S.busy) return;
            // 主类型必选（2026-11-05 M1）：按钮虽然禁用了，这里再挡一道，
            // 免得别的路径（回车、脚本触发）绕过界面把没有类型的事件生成出去

            const chosenMain = String(mainSel.value || '').trim();
            if (!chosenMain || chosenMain === MAIN_UNSET) {
                opOut.className = 'eo-bad';
                opOut.textContent = '请先选择主类型：不同类型的事件有不同结构，不选无法生成。';
                return;
            }
            // 2026-12-14：同上，校验只看引用，不看旧开关——界面上已无填八项处，
            // 旧开关为 true 时会把生成卡死在没有入口的必填上。
            if (prefs.contractRef && prefs.contractRef.id) {
                const t = getTask(prefs.contractRef.id);
                const missReq = t ? contractMissingRequired(t.fields) : ['引用的待选任务已不存在'];
                if (missReq.length) {
                    opOut.className = 'eo-bad';
                    opOut.textContent = '引用的任务缺少必填项：' + missReq.join('、') + '。请到「任务」模式补齐。';
                    return;
                }
            }
            prefs.eventMainType = chosenMain;
            const name = String(nameInput.value || '').trim();
            // 事件名可以留空：留空就由模型根据当前剧情自己起名
            // 2026-11-10 修：这一行原来读 extraInput.value，可 extraInput 是
            // renderPrefsBlock 里的局部变量，这里在 renderGenPage，根本够不着。
            // 于是点「开始生成大纲」立刻抛 ReferenceError: extraInput is not defined，
            // 后面的按钮禁用、忙碌态、真正发起请求全都没执行——表现就是「点了没反应」，
            // 控制台却能连点出好几条同样的报错（按钮一直没被禁用）。
            // 那个输入框的 input 事件本来就把值实时写进了 prefs.extra，
            // 所以这里根本不用再读一次 DOM，直接用 prefs 里的现值。
            prefs.extra = String(prefs.extra || '无').trim() || '无';
            prefs.goal = String(goalInput.value || '').trim();
            prefs.promptHint = String(hintInput.value || '').trim();
            if (prefs.promptHint) log(`本次生成带框架提示（${prefs.promptHint.length} 字）`);
            // 2026-11-23 危晓：结果才是必填项。没写结果的那几条按不存在处理，
            // 日志要说清楚，不然用户填了半天不知道为什么没效果。
            {
                const usable = usableUserEndings(prefs);
                const dropped = droppedUserEndings(prefs);
                if (usable.length || dropped.length) {
                    log(`用户走向：可用 ${usable.length} 条`
                        + (dropped.length
                            ? `，另有 ${dropped.length} 条没写结果已跳过（结果是必填项）`
                            : ''));
                }
            }
            btnGo.disabled = true;
            btnGo.textContent = '正在生成…';
            // 2026-12-08 危晓：进度条已经有了完整的步骤与耗时，这一行「正在生成大纲，请稍候…」
            // 与它重复，删掉。清空而不是留着旧内容，免得面板重画时看起来像还停在上一轮。
            opOut.className = 'eo-hint';
            opOut.textContent = '';
            try {
                const event = await createEvent(name, prefs);
                // 2026-11-05 M2 复核：节点在 structure 里，按顶层读会显示「（0 个节点）」
                const nodeN = innerNodesOf(event.outline).length;
                log(`生成大纲成功：${event.name}，节点 ${nodeN} 个，已放入待选，未写世界书`);
                // 刻意不重置偏好：生成出待选之后，下面那套选项要停在刚才用的那份，
                // 方便在此基础上微调后再生成一个来比较。想回默认就点「重置为默认」
                opOut.className = 'eo-ok';
                // 三期提示（单条超限 / 筛完为空 / 蓝灯超预算）必须在这里也看得见，
                // 不能只躺在日志里——生成完当场没人会去翻日志
                const wbNote = describeWorldBookOutcome(event.worldBookInfo);
                opOut.textContent = `已生成「${event.name}」（${nodeN} 个节点），已放入上方待选。看看满意就点「采用」写入世界书，不满意可以直接再生成一个。`
                    + (wbNote ? `\n设定：${wbNote}` : '');
                // 刚生成的那份默认展开，方便马上看效果
                S.previewDraftIds.add(event.id);
                S.activeTab = 'gen';
                renderPanel();
            } catch (e) {
                error('生成大纲失败：', e);
                opOut.className = 'eo-bad';
                // 2026-12-08 危晓：错误原文本身已经是一句完整的话（如「已放弃等待模型返回」），
                // 前面再缀「生成失败：」就成了「生成失败：已放弃等待模型返回」，读着重复。
                // 有原文就直接用它，没有才补前缀。
                const msg = String((e && e.message) || e || '').trim();
                opOut.textContent = msg || '生成失败';
            } finally {
                btnGo.disabled = false;
                btnGo.textContent = '开始生成大纲';
                // 2026-11-22：生成期间面板可能被重画过（切页 / 消息事件 / 自动盘点完成），
                // 这时这个节点已经脱离文档，改它对界面无效——重画一次，
                // 否则屏幕上留着的是重画时按 busy 造出来的灰按钮，看起来像「卡在正在生成」
                if (!btnGo.isConnected) repaintPage();
            }
        });
        goRow.appendChild(btnGo);
        page.appendChild(goRow);
        page.appendChild(opOut);
        // 进度条挂在这里，紧跟按钮下方
        const ph = el('div');
        ph.id = 'eo_progress_host';
        page.appendChild(ph);
        if (S.progress.steps.length && (!S.progress.ownerTab || S.progress.ownerTab === S.activeTab)) renderProgress();
    }


    // ---------- 页：状态（事件盘点 / NPC 动向） ----------

    function renderStatusSubtabs(page) {
        const bar = el('div', 'eo-subtabs');
        const subs = [
            { key: 'event', label: '事件盘点' },
            { key: 'npc', label: '已采用 NPC' },
        ];
        for (const t of subs) {
            const b = el('div', 'eo-tab eo-subtab' + (S.statusSubTab === t.key ? ' eo-tab-active' : ''), t.label);
            makeActivatable(b, 'tab');
            b.setAttribute('aria-selected', S.statusSubTab === t.key ? 'true' : 'false');
            b.addEventListener('click', () => {
                if (S.statusSubTab === t.key) return;
                S.statusSubTab = t.key;
                repaintPage();
            });
            bar.appendChild(b);
        }
        page.appendChild(bar);
    }

    function renderInvPage(page) {
        renderStatusSubtabs(page);
        if (S.statusSubTab === 'npc') renderNpcActivityPage(page);
        else renderEventInventoryPage(page);
        if (S.progress && S.progress.steps.length && S.progress.ownerTab === S.activeTab && S.progress.hostKey) {
            renderProgress();
        }
    }

    function npcActivityUndoBlockReason(rev, drafts, roleBook) {
        const changes = Array.isArray(rev && rev.changes) ? rev.changes : [];
        if (!changes.length) return '无可撤销的变更';
        for (const ch of changes) {
            const d = drafts[ch.npcId];
            if (!d || d.status !== 'active' || !npcHasActivity(d)) return 'NPC 已删除或已不带动向';
            if (String(d.worldBook || '') !== roleBook) return 'NPC 不在当前角色绑定世界书';
            if (npcActivityTextOf(d) !== ch.newActivity) return '当前动向已变更';
        }
        return '';
    }

    function renderAdoptedNpcList(page) {
        const adopted = listAdoptedNpcs();
        if (!adopted.length) return;
        page.appendChild(el('div', 'eo-sec eo-sec-inline', `已采用 NPC（${adopted.length}）`));
        for (const d of adopted) page.appendChild(renderNpcCard(d, 'active'));
    }

    function renderNpcActivityPage(page) {
        const enabled = npcActivityEnabled();
        const context = ctx() || {};
        const chatId = context.chatId || '';
        const book = npcActivityRoleBook();
        const s = getSettings();
        const meta = getMeta();
        const state = getNpcActivityState(meta);
        const drafts = (meta && meta.npcDrafts) || {};
        const notice = S.npcActivityNotice;

        if (notice && notice.chatId === chatId && Array.isArray(notice.items) && notice.items.length) {
            const nb = el('div', 'eo-warn');
            const title = el('div', null, '无法关闭，以下对象仍含有动向：');
            nb.appendChild(title);
            for (const line of notice.items) nb.appendChild(el('div', null, '· ' + line));
            page.appendChild(nb);
        }

        const swRow = el('div', 'eo-row');
        const sw = el('input');
        sw.type = 'checkbox';
        sw.checked = enabled;
        sw.disabled = !!S.busy;
        markKey(sw, 'npcActivity.enabled');
        sw.addEventListener('change', async () => {
            const want = sw.checked;
            sw.disabled = true;
            try {
                await setNpcActivityEnabled(want);
                repaintPage();
            } catch (e) {
                const msg = (e && e.message) || String(e);
                toast(msg, { bad: true, ms: 6000 });
                repaintPage();
            }
        });
        swRow.appendChild(sw);
        swRow.appendChild(el('label', null, '启用 NPC 动向'));
        page.appendChild(swRow);
        if (!enabled) page.appendChild(el('div', 'eo-hint', '未启用'));
        renderAdoptedNpcList(page);

        if (!enabled) return;

        if (!book) {
            page.appendChild(el('div', 'eo-warn', '当前角色未绑定世界书。'));
        }

        const candidates = listNpcActivityCandidates();
        const row = el('div', 'eo-row');
        const busyHere = !!(S.busy && (S.busyOwner === 'npc-activity' || S.busyOwner === 'npc-activity-auto'));
        const btn = el('button', 'eo-btn eo-primary', busyHere ? '更新中…' : '更新 NPC 动向');
        btn.type = 'button';
        btn.disabled = !!S.busy || !candidates.length || !book;
        btn.title = !book ? '当前角色未绑定世界书' : (!candidates.length ? '暂无可更新的 NPC' : '');
        const out = el('div', 'eo-hint');
        btn.addEventListener('click', async () => {
            if (S.busy || !npcActivityEnabled()) return;
            btn.disabled = true;
            btn.textContent = '更新中…';
            out.className = 'eo-hint';
            out.textContent = '正在更新…';
            try {
                const res = await runNpcActivityUpdate('manual');
                if (res && res.skipped) {
                    out.textContent = res.reason || '暂无变更';
                    if (btn.isConnected) {
                        btn.disabled = false;
                        btn.textContent = '更新 NPC 动向';
                    }
                } else {
                    repaintPage();
                }
            } catch (e) {
                error('NPC 动向更新失败：', e);
                toast((e && e.message) || String(e), { bad: true, ms: 6000 });
                repaintPage();
            }
        });
        row.appendChild(btn);
        row.appendChild(el('span', 'eo-hint', '每'));
        const everyIn = el('input', 'eo-input');
        everyIn.type = 'number';
        everyIn.min = '0';
        everyIn.max = String(AUTO_EVERY_MAX);
        everyIn.value = String(clampAutoEvery(s.npcActivity.autoEveryFloors, true));
        everyIn.style.width = '76px';
        everyIn.disabled = !!S.busy;
        everyIn.title = '转述模式切换时按口径折算，建议填偶数';
        markKey(everyIn, 'npcActivity.every');
        everyIn.addEventListener('change', () => {
            const v = clampAutoEvery(everyIn.value, true);
            everyIn.value = String(v);
            getSettings().npcActivity.autoEveryFloors = v;
            saveSettings();
            log(`NPC 动向自动更新间隔已设为 ${v} 层${v === 0 ? '（关闭自动，仅手动）' : ''}`);
            repaintPage();
        });
        row.appendChild(everyIn);
        row.appendChild(el('span', 'eo-hint', '层自动更新一次（0 关闭）'));
        page.appendChild(row);
        page.appendChild(out);

        const ph = el('div');
        ph.setAttribute('data-progress-host', 'npc-activity');
        page.appendChild(ph);

        if (!candidates.length) {
            page.appendChild(el('div', 'eo-hint', '暂无可更新的 NPC'));
        }

        if (state && state.conflict && Array.isArray(state.conflict.items) && state.conflict.items.length) {
            const cb = el('div', 'eo-warn');
            cb.appendChild(el('div', null, '世界书内容不一致，未写入：'));
            for (const it of state.conflict.items) {
                cb.appendChild(el('div', null, `· ${it.name || 'NPC'}：${it.reason || '内容不一致'}`));
            }
            cb.appendChild(el('div', 'eo-hint', '请恢复条目内容，或删除后重新生成 NPC。'));
            page.appendChild(cb);
        }

        if (state && state.lastRun) {
            const lr = state.lastRun;
            const t = String(lr.at || '').replace('T', ' ').slice(0, 19);
            const tr = lr.trigger === 'auto' ? '自动' : '手动';
            const result = lr.noChange ? '无变化' : `已更新 ${Number(lr.changedCount) || 0} 个 NPC`;
            page.appendChild(el('div', 'eo-hint',
                `最近更新：${t} ${tr}，${result}`));
        }

        const revisions = state && Array.isArray(state.revisions) ? state.revisions : [];
        let latestUndoIdx = -1;
        for (let i = revisions.length - 1; i >= 0; i--) {
            if (revisions[i] && !revisions[i].undoneAt) { latestUndoIdx = i; break; }
        }
        if (revisions.length) {
            page.appendChild(el('div', 'eo-sec', `NPC 动向更新记录（${revisions.length}）`));
            for (let i = revisions.length - 1; i >= 0; i--) {
                const rev = revisions[i];
                if (!rev || typeof rev !== 'object') continue;
                const details = el('details', 'eo-details');
                const summary = el('summary');
                const t = String(rev.at || '').replace('T', ' ').slice(0, 19);
                const tr = rev.trigger === 'auto' ? '自动' : '手动';
                const count = Array.isArray(rev.changes) ? rev.changes.length : 0;
                summary.textContent = `${t}｜${tr}｜${count} 个 NPC${rev.undoneAt ? '｜已撤销' : ''}`;
                details.appendChild(summary);
                const body = el('div', 'eo-box');
                const changes = Array.isArray(rev.changes) ? rev.changes : [];
                for (const ch of changes) {
                    body.appendChild(el('div', 'eo-draft-brief', `${ch.name || 'NPC'}：`));
                    body.appendChild(el('div', null, `旧：${ch.oldActivity || '（空）'}`));
                    body.appendChild(el('div', null, `新：${ch.newActivity || '（空）'}`));
                    const ev = Array.isArray(ch.evidence) ? ch.evidence : [];
                    for (const e of ev) {
                        body.appendChild(el('div', 'eo-hint', `依据：${e.ref || ''} — ${e.quote || ''}`));
                    }
                }
                if (rev.undoneAt) {
                    body.appendChild(el('div', 'eo-hint', '已于 ' + String(rev.undoneAt).replace('T', ' ').slice(0, 19) + ' 撤销'));
                } else if (i === latestUndoIdx) {
                    const reason = npcActivityUndoBlockReason(rev, drafts, book);
                    const undoBtn = el('button', 'eo-btn', '撤销本次更新');
                    undoBtn.type = 'button';
                    undoBtn.disabled = !!S.busy || !!reason;
                    if (reason) undoBtn.title = reason;
                    undoBtn.addEventListener('click', async () => {
                        if (S.busy) return;
                        undoBtn.disabled = true;
                        try {
                            await undoNpcActivityRevision(rev.id);
                            repaintPage();
                        } catch (e) {
                            toast((e && e.message) || String(e), { bad: true, ms: 6000 });
                            repaintPage();
                        }
                    });
                    body.appendChild(undoBtn);
                    if (reason) body.appendChild(el('div', 'eo-hint', reason));
                }
                details.appendChild(body);
                page.appendChild(details);
            }
        }
    }

    // ---------- 页：盘点 ----------

    /**
     * 盘点页的操作行：开始盘点按钮、盘点模式说明、结果提示。
     * 2026-11-02：主操作按钮曾经整段消失（页面上直接跳到「节点进度」），
     * 抽出来以后渲染开头和兜底处都调它，不会再有「按钮不见」这种状态。
     */
    function buildInvActions(page) {
        const box = el('div', 'eo-inv-actions');
        const opOut = el('div', 'eo-hint');
        const row = el('div', 'eo-row');
        const btnInv = el('button', 'eo-btn eo-primary', '开始盘点');
        if (S.busy) { btnInv.disabled = true; btnInv.textContent = '正在盘点…'; }
        btnInv.addEventListener('click', async () => {
            if (S.busy) return;
            btnInv.disabled = true;
            btnInv.textContent = '正在盘点…';
            opOut.className = 'eo-hint';
            opOut.textContent = '正在盘点…';
            try {
                const r = await runInventory('inv-manual');
                log(`第 ${r.record.round} 次盘点完成，世界书条目已更新（uid=${r.event.entryUid}）`);
                opOut.className = 'eo-ok';
                opOut.textContent = `第 ${r.record.round} 次盘点完成，世界书已更新`;
                repaintPage();
            } catch (e) {
                error('盘点失败：', e);
                opOut.className = 'eo-bad';
                opOut.textContent = '盘点失败：' + (e && e.message || e);
            } finally {
                btnInv.disabled = false;
                btnInv.textContent = '开始盘点';
                if (!btnInv.isConnected) repaintPage();
            }
        });
        row.appendChild(btnInv);

        const mode = getSettings().tracker.mode;
        row.appendChild(el('span', 'eo-hint', `盘点模式：${TRACKER_MODES[mode] || mode}`));
        box.appendChild(row);
        box.appendChild(opOut);
        return box;
    }

    function renderEventInventoryPage(page) {
        const ev = getCurrentEvent();
        if (!ev) {
            page.appendChild(el('div', 'eo-hint', '暂无进行中的事件。请先在「生成事件」页创建。'));
            // 2026-11-27 需求 4.34 / C5②：上一节完结时下一节没写进去，这里留一个重试入口
            const meta0 = getMeta();
            if (meta0 && meta0.chainResume) {
                const rr = el('div', 'eo-row');
                const btnResume = el('button', 'eo-btn eo-btn-primary',
                    `接续下一节「${meta0.chainResume.name || ''}」`);
                btnResume.addEventListener('click', async () => {
                    btnResume.disabled = true;
                    try {
                        await resumeChainEvent();
                        toast('已接续下一节');
                    } catch (e) {
                        error('接续失败：', e);
                        toast('接续失败：' + ((e && e.message) || e), { bad: true });
                    } finally {
                        btnResume.disabled = false;
                        repaintPage();
                    }
                });
                rr.appendChild(btnResume);
                rr.appendChild(el('span', 'eo-hint', '上一节完结时，下一节未能写入世界书。点击此处重试。'));
                page.appendChild(rr);
            }
            return;
        }

        // 操作行（开始盘点 + 盘点模式 + 输出提示）。
        // 先清掉可能残留的旧操作区再挂新的，保证页面上始终只有一个（2026-11-02）
        for (const old of page.querySelectorAll('.eo-inv-actions')) old.remove();
        page.appendChild(buildInvActions(page));
        const invPh = el('div');
        invPh.id = 'eo_progress_host';
        invPh.setAttribute('data-progress-host', 'status-event');
        page.appendChild(invPh);
        if (S.progress.steps.length && (!S.progress.ownerTab || S.progress.ownerTab === S.activeTab)) renderProgress();

        // 进度条目（2026-11-06）
        // 原来这里是 innerNodesOf + if(nodes.length)：战斗没有节点、多段事件没有节点，
        // 这两个类型从采用那一刻起就勾不了，整块进度区不渲染。
        // 现在统一走 progressItemsOf：案件仍按节点（读写 triggeredNodes，旧数据不动），
        // 战斗按目标、多段按阶段（读写 tracker.progress）。
        const prog = progressItemsOf(ev.outline);
        const nodes = innerNodesOf(ev.outline);
        if (prog.items.length) {
            const isNode = prog.kind === 'node';
            const triggered = new Set(ev.tracker.triggeredNodes || []);
            const pending = new Set(ev.tracker.pendingNodes || []);
            const doneSet = getProgressSet(ev);
            const doneCount = isNode
                ? prog.items.filter(it => triggered.has(it.id)).length
                : prog.items.filter(it => doneSet.has(it.key)).length;
            const mode = getSettings().tracker.mode;

            // 半自动：待确认建议单独列一块，放在进度清单上面。
            // 待确认只对节点有效——战斗目标与阶段没有模型自动判断这条路。
            if (isNode && mode === 'semi' && pending.size) {
                page.appendChild(el('div', 'eo-sec', `待确认的建议（${pending.size} 条，模型认为已达成）`));
                page.appendChild(el('div', 'eo-hint',
                    '以下为模型判断本轮剧情中已触及的节点。「确认」方可计入，「忽略」则不计入；未处理的建议将在下次盘点时被新建议覆盖。'));
                const pb = el('div', 'eo-box');
                for (const id of Array.from(pending).sort((a, b) => a - b)) {
                    const node = nodes.find(n => nodeId(n) === id);
                    const row = el('div', 'eo-suggest');
                    const txt = el('span', null, `${id}. ${(node && (node.type || '')) || ''} ${(node && nodeText(node)) || '（大纲里找不到这个节点）'}`);
                    row.appendChild(txt);
                    // 模型说「已达成」时，依据往往就在最近一两楼。给个回看入口，
                    // 省得关面板、翻回去、再开面板（2026-11-02）
                    const bLook = el('button', 'eo-btn', '看剧情');
                    bLook.type = 'button';
                    attachHelp(bLook, '收起面板并跳转至对话最后一楼，查看最近进展后再作决定。');
                    bLook.addEventListener('click', (e) => {
                        e.stopPropagation();
                        togglePanel(false);
                        const last = document.querySelector('.mes.last_mes')
                            || (document.querySelectorAll('.mes').length
                                ? document.querySelectorAll('.mes')[document.querySelectorAll('.mes').length - 1]
                                : null);
                        if (last && last.scrollIntoView) last.scrollIntoView({ behavior: 'smooth', block: 'end' });
                    });
                    row.appendChild(bLook);
                    const bOk = el('button', 'eo-btn eo-primary', '确认');
                    bOk.addEventListener('click', (e) => {
                        e.stopPropagation();
                        confirmPending(id);
                        repaintPage();
                    });
                    const bNo = el('button', 'eo-btn', '忽略');
                    bNo.addEventListener('click', (e) => {
                        e.stopPropagation();
                        dismissPending(id);
                        repaintPage();
                    });
                    row.appendChild(bOk);
                    row.appendChild(bNo);
                    pb.appendChild(row);
                }
                page.appendChild(pb);
            }

            const nodeSec = el('div', 'eo-sec eo-sec-inline');
            nodeSec.appendChild(el('span', null,
                `${prog.title}（${doneCount}/${prog.items.length}，点击切换）`));
            const vetoedNow = (ev.tracker && ev.tracker.nodeVetoed) || [];
            if (isNode && vetoedNow.length) {
                const btnUndo = el('button', 'eo-btn', `恢复自动勾选（${vetoedNow.length}）`);
                btnUndo.type = 'button';
                attachHelp(btnUndo, '手动撤销的节点将被自动盘点跳过。点击此处全部恢复，'
                    + '下次自动盘点会重新判断这些节点是否已达成。已经计入的节点不受影响。');
                btnUndo.addEventListener('click', () => {
                    const n = restoreVetoedNodes();
                    if (n) { toast(`已恢复 ${n} 个节点的自动判定`); repaintPage(); }
                });
                nodeSec.appendChild(btnUndo);
            }
            page.appendChild(nodeSec);
            const nb = el('div', 'eo-box');
            for (const it of prog.items) {
                const on = isNode ? triggered.has(it.id) : doneSet.has(it.key);
                const isPending = isNode && pending.has(it.id);
                const line = el('div', 'eo-node' + (on ? ' eo-node-on' : '') + (isPending ? ' eo-node-suggest' : ''));
                line.textContent = `${on ? '☑' : (isPending ? '◐' : '☐')} ${it.label}`
                    + (it.trigger ? `（${it.trigger}）` : '')
                    + (isPending ? '　← 模型建议，待确认' : '');
                makeActivatable(line, 'checkbox');
                line.setAttribute('aria-checked', on ? 'true' : 'false');
                line.addEventListener('click', () => {
                    if (isNode) toggleNode(it.id);
                    else toggleProgress(it.key);
                    // 只改这一页的勾选状态，没理由把整个面板重建一遍
                    repaintPage();
                });
                nb.appendChild(line);
                // 战斗目标与阶段带上达成/出入场条件：计入时得知道「算不算完成」的依据
                if (it.detail) {
                    const d = el('div', 'eo-hint', it.detail);
                    d.style.marginLeft = '1.4em';
                    nb.appendChild(d);
                }
                // 2026-11-24 危晓（需求 `20261123-2004` 验收 9）：这一步埋了收获就单独一行写在下面，
                // 没埋就整行不出现——空行会把「这里没有收获」也变成一条信息，读起来更乱。
                if (it.gain) {
                    const g = el('div', 'eo-hint', '收获：' + it.gain);
                    g.style.marginLeft = '1.4em';
                    nb.appendChild(g);
                }
            }
            page.appendChild(nb);

            // 核心真相摊在页面上等于自己把案子剧透了（2026-11-02）。
            // 默认收着，想看的人自己点开；标题里把「剧透」写明白，别让人手滑点开
            // 2026-11-05 M2 复核：core_truth 属内层，按顶层读新事件永远没有这个折叠块
            const core = innerField(ev.outline, 'core_truth') || '';
            if (core) {
                const cd = el('details', 'eo-details');
                cd.appendChild(el('summary', null, '核心真相（剧透，点开前想清楚）'));
                cd.appendChild(el('div', 'eo-hint', `禁止在剧情里透露：${core}`));
                page.appendChild(cd);
            }
        } else {
            page.appendChild(el('div', 'eo-hint',
                '这份大纲里没有可以逐项计入的进度条目（既没有信息节点，也没有战斗目标或阶段），'
                + '请到「日志」页查看模型原始输出。'));
        }

        // 盘点记录
        const invs = ev.inventories || [];
        page.appendChild(el('div', 'eo-sec', `盘点记录（${invs.length} 次）`));
        if (!invs.length) {
            page.appendChild(el('div', 'eo-hint', '还没有盘点过。'));
        } else {
            for (const rec of invs.slice().reverse()) {
                // 摘要放身上、原文折叠在里：100+ 行的模型原输出不展开就看不见，
                // 但「这次勾了几个、推翻了什么」一眼要知道（2026-11-02）
                const det = el('details', 'eo-details');
                det.appendChild(el('summary', null,
                    `第 ${rec.round} 次｜${String(rec.at || '').slice(0, 19)}`
                    + (rec.committedToBook ? '｜已入库' : '｜未入库')));
                det.appendChild(el('div', 'eo-hint', inventorySummary(rec)));
                const box = el('div', 'eo-box');
                box.textContent = rec.raw;
                det.appendChild(box);
                page.appendChild(det);
            }
        }
    }

    /**
     * 一次盘点的一句话摘要（2026-11-02）：原文 100+ 行折叠在里，
     * 折叠状态下也要能看出这次盘出了什么。
     */
    function inventorySummary(rec) {
        const p = rec && rec.parsed;
        if (!p) return '这次没解析出结构化结果，只有文字报告，展开看原文。';
        const parts = [];
        const hit = Array.isArray(p.triggeredNodes) ? p.triggeredNodes.length : 0;
        if (hit) parts.push(`勾选 ${hit} 个节点`);
        const sug = Array.isArray(rec.suggestedNodes) ? rec.suggestedNodes.length : 0;
        if (sug) parts.push(`建议待确认 ${sug} 个`);
        const ref = Array.isArray(p.refutedMisleads) ? p.refutedMisleads.length : 0;
        if (ref) parts.push(`推翻误导 ${ref} 条`);
        const off = Array.isArray(p.offPathBranches) ? p.offPathBranches.length : 0;
        if (off) parts.push(`大纲外路径 ${off} 条`);
        const veto = Array.isArray(p.nodeVetoed) ? p.nodeVetoed.length : 0;
        if (veto) parts.push(`判定不可能 ${veto} 个`);
        return parts.length ? parts.join('｜') : '这次没有新的判定。';
    }
    // ---------- 页：日志 ----------

    // 日志页的级别筛选：记在模块级，切页签不丢；'all' = 全部
    let logFilter = S.logFilter; // 引用指向 S，值统一存 S
    // 关键词过滤（2026-11-02 4.5）：远程排障时经常要捞某个节点号或某段报错
    let logKeyword = S.logKeyword; // 引用指向 S，值统一存 S

    // 2026-12-02（危晓）：日志页要显示两份来源——内存那份（含信息级，刷新即清）与聊天存档里
    // 另存的警告与错误（刷新不丢）。合并与去重提前到 renderRuntimeLogSection 开头算，
    // 去重口径：级别 + 正文前 40 字 + 日期（有日期时）+ 完整时刻。内存那条刚存完存档里也有一份，
    // 靠这个口径认成同一条；跨天的两条只有时分相同不会被吞。
    // 页头与筛选按钮都要用它的计数，不能等到后面才声明。
    // 2026-12-03（危晓）：时刻比到秒。原来只比到时分，同一分钟里的两条信息级日志
    // （「已订阅请求参数就绪事件」「v0.2.2 已加载」）被判成同一条，页面上只剩后到的那条。
    function mergedRuntimeLog() {
        // 2026-12-04 危晓：两份合并后必须重新按时间排，不能先存档后内存地硬接。
        //   存档里的只到内存被切掉之前，内存里的是本次打开后新攒的，硬接会变成「旧的反而在前、
        //   新的旧各占一段；同一条在两边各有一份时，用级别和原文当第二三键也不影响先后」。
        //   排序键 = 日期 + 时刻（到秒）+ 级别 + 原文；同一次记录的拆项一致，排序稳定。
        const lvKey = { error: 0, warn: 1, info: 2, debug: 3 };
        const keyOf = (l) => [
            String(l.date || ''),
            String(l.at || ''),
            (lvKey[l.level] != null ? lvKey[l.level] : 9),
            String(l.text || ''),
        ].join('|');
        const seen = new Set();
        const out = [];
        for (const l of getArchivedLogs()) {
            if (!l || typeof l !== 'object') continue;
            const k = keyOf(l);
            if (seen.has(k)) continue;
            seen.add(k);
            out.push(l);
        }
        for (const l of S.runtimeLog) {
            const k = keyOf(l);
            if (seen.has(k)) continue;
            seen.add(k);
            out.push(l);
        }
        // 按时间正序重排（sort 稳定，同一时刻保持来源先后）；没有日期的旧记录排最前。
        out.sort((a, b) => {
            const ka = keyOf(a), kb = keyOf(b);
            return ka < kb ? -1 : (ka > kb ? 1 : 0);
        });
        // 两份各自最多 500 条，合并后按两端之和截，不丢任何一份的最近记录
        const cap = RUNTIME_LOG_MAX + ARCHIVE_LOG_MAX;
        return out.slice(-cap);
    }

    function renderRuntimeLogSection(page) {
        const head = el('div', 'eo-sec eo-sec-inline');
        // 2026-12-02 自审补：日志页打开时把攒着还没落盘的日志当场写下去，页面上看到的与存档里的一致。
        try { flushArchivedLogsOnView(); } catch (e) { /* 存档没就绪就看内存那份 */ }
        const mergedLog = mergedRuntimeLog();
        head.appendChild(el('span', null, '扩展运行日志'));
        // 2026-12-04 危晓：界面只认「一份日志」。内存那份只是最近缓存的算数，不单独露出来。
        head.appendChild(el('span', 'eo-hint', `（共 ${mergedLog.length} 条）`));
        page.appendChild(head);
        // 2026-12-04 危晓：界面只有一份日志；底下存了两份（页面缓存 + 本对话存档），对用户不展开。
        page.appendChild(el('div', 'eo-hint',
            `刷新不丢，每条都在本对话里留一份，最多 ${ARCHIVE_LOG_MAX} 条。`));

        // 级别筛选
        const cnt = { debug: 0, info: 0, warn: 0, error: 0 };
        // 2026-12-02：计数改用合并后的那份，否则历史存档里的警告在筛选按钮上看不到
        for (const l of mergedLog) if (cnt[l.level] != null) cnt[l.level]++;
        const fRow = el('div', 'eo-row eo-logfilter');
        const mkBtn = (key, label) => {
            const b = el('button', 'eo-btn eo-filterbtn' + (S.logFilter === key ? ' eo-filterbtn-on' : ''), label);
            b.type = 'button';
            b.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                S.logFilter = key;
                repaintPage();
            });
            fRow.appendChild(b);
        };
        mkBtn('all', `全部 ${mergedLog.length}`);
        for (const lv of LOG_LEVELS) mkBtn(lv, `${LOG_LEVEL_LABEL[lv]} ${cnt[lv]}`);
        page.appendChild(fRow);

        // 关键词过滤：回车或失焦才生效，不然每敲一个字就整页重绘
        const kwRow = el('div', 'eo-row');
        kwRow.appendChild(el('label', null, '筛选'));
        const kwIn = el('input', 'eo-input');
        kwIn.type = 'search';
        kwIn.placeholder = '关键词，回车生效';
        kwIn.value = S.logKeyword || '';
        kwIn.style.flex = '1';
        const applyKw = () => {
            const v = String(kwIn.value || '').trim();
            if (v === S.logKeyword) return;
            S.logKeyword = v;
            repaintPage();
        };
        kwIn.addEventListener('change', applyKw);
        kwIn.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); applyKw(); }
            if (e.key === 'Escape' && S.logKeyword) {
                e.preventDefault();
                S.logKeyword = '';
                kwIn.value = '';
                repaintPage();
            }
        });
        kwRow.appendChild(kwIn);
        page.appendChild(kwRow);

        // 2026-12-08 危晓：原先这里挂一句「调试级日志默认不收，到设置页打开调试模式才有」，
        // 现已删掉，日志页不再说明调试级日志的开关在哪。
        // 2026-12-04 危晓：不再拆「多少条来自存档」——对用户来说就只有一份日志，拆开反而像两份。
        // 计数在页头已经报过，这里什么也不挂。

        // 只收调试级却一条都没有，说明这不只是筛选问题
        const kw = S.logKeyword ? S.logKeyword.toLowerCase() : '';
        const shown = mergedLog
            .filter(l => S.logFilter === 'all' || l.level === S.logFilter)
            .filter(l => {
                if (!kw) return true;
                return String(l.text || '').toLowerCase().includes(kw)
                    || String(l.level || '').toLowerCase().includes(kw);
            });
        if (!shown.length) {
            page.appendChild(el('div', 'eo-hint',
                !mergedLog.length
                    ? '还没有记录。'
                    : (kw
                        ? `没有匹配「${S.logKeyword}」的记录，按 Esc 清掉筛选。`
                        : '该级别下暂无记录，可切换至上方「全部」查看其他级别。')));
            // 早先这里直接 return，一条日志都没有时导出、复制、清空的入口跟着一起消失（2026-11-02 发现）。
            // 按钮行改成无论有没有记录都挂上，没有内容时按钮自己禁用。
        }
        const box = el('div', 'eo-box eo-logbox');
        box.textContent = shown.map(l =>
            `${l.date ? l.date + ' ' : ''}${l.at} ${LOG_LEVEL_LABEL[l.level] || l.level}｜${l.text}`
        ).join(String.fromCharCode(10));
        page.appendChild(box);
        // 日志按时间正序排，最新一条在最下面（2026-11-14 危晓要求：自动展示最新的）。
        // 但不能无脑拽到底：用户往上翻着看报错时，重绘又把他弹回底部，那就没法读了。
        // 所以记住「他是不是正停在底部」——在底部就跟着新日志走，翻上去了就原地不动。
        const toBottom = () => { box.scrollTop = box.scrollHeight; };
        box.addEventListener('scroll', () => {
            // 留 4 像素容差：不同浏览器的 scrollTop 会差一两像素，写死等号会把「在底部」误判成没在
            S.logAtBottom = box.scrollHeight - box.scrollTop - box.clientHeight <= 4;
        });
        if (S.logAtBottom) {
            toBottom();
            // 元素刚挂上时 scrollHeight 还是旧值，等一帧和一次微延时各滚一次才稳
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(toBottom);
            setTimeout(toBottom, 60);
        }
        // 日志页按钮区（2026-11-02 整理）：先建行，再逐个建按钮，最后统一挂到页面上
        const r = el('div', 'eo-row');

        const btn = el('button', 'eo-btn', '清空运行日志');
        btn.type = 'button';
        btn.disabled = !mergedLog.length;
        btn.addEventListener('click', () => {
            S.runtimeLog.length = 0;
            // 2026-12-02：存档那份一并清，否则按钮点了看起来没动静
            try { clearArchivedLogs(); } catch (e) { /* 存档没就绪就只清内存那份 */ }
            S.unreadErrors = 0;
            repaintPage();
        });
        r.appendChild(btn);

        // 导出跟着当前筛选走：排障时往往只想给一段，不想把五百条全发出去
        const scopeNote = (S.logFilter === 'all' && !kw) ? '' : '（当前筛选结果）';
        const lineOf = (l) => `[${l.date ? l.date + ' ' : ''}${l.at || ''}] ${String(l.level || 'info').toUpperCase()} ${l.text}`;

        const noRows = !shown.length;

        const btnExportTxt = el('button', 'eo-btn', '导出文本');
        btnExportTxt.type = 'button';
        btnExportTxt.disabled = noRows;
        btnExportTxt.addEventListener('click', () => {
            const name = `事件大纲-运行日志-${fileStamp()}.txt`;
            if (downloadText(name, shown.map(lineOf).join('\n') || '（没有日志）')) toast('已导出 ' + name + scopeNote);
        });
        r.appendChild(btnExportTxt);

        const btnExportJson = el('button', 'eo-btn', '导出 JSON');
        btnExportJson.type = 'button';
        btnExportJson.disabled = noRows;
        btnExportJson.addEventListener('click', () => {
            const name = `事件大纲-运行日志-${fileStamp()}.json`;
            const data = {
                version: VERSION,
                exportedAt: new Date().toISOString(),
                filter: { level: S.logFilter, keyword: S.logKeyword || '' },
                logs: shown,
            };
            if (downloadText(name, JSON.stringify(data, null, 2), 'application/json')) toast('已导出 ' + name + scopeNote);
        });
        r.appendChild(btnExportJson);

        const btnCopyAll = el('button', 'eo-btn', '复制全部');
        btnCopyAll.type = 'button';
        btnCopyAll.disabled = noRows;
        // 这个按钮不再挂问号（2026-11-02 危晓要求）：按钮名已经说清做什么，
        // 剪贴板被拦时的提示在点击后的轻提示里给
        btnCopyAll.addEventListener('click', async () => {
            const ok = await copyText(shown.map(lineOf).join('\n'));
            toast(ok ? `已复制 ${shown.length} 条${scopeNote}` : '浏览器不让我写剪贴板，请手动选中日志复制');
        });
        r.appendChild(btnCopyAll);

        page.appendChild(r);
    }

    function renderLogPage(page) {
        // 运行日志放最上面：它是「扩展是否在正常工作」的全貌，
        // 与下面的事件状态是两件事，没在进行中的事件也要能看到。
        renderRuntimeLogSection(page);

        const ev = getCurrentEvent();
        if (!ev) {
            page.appendChild(el('div', 'eo-sec', '当前事件状态'));
            page.appendChild(el('div', 'eo-hint', '暂无进行中的事件，没有可观察的事件状态。'));
            const hist = listEvents();
            if (hist.length) {
                page.appendChild(el('div', 'eo-sec', '历史事件'));
                const b = el('div', 'eo-box');
                b.textContent = hist.map(e =>
                    `${e.status === 'active' ? '●' : '○'} ${e.name}｜${statusLabel(e.status)}｜${String(e.createdAt || '').slice(0, 19)}`
                ).join('\n');
                page.appendChild(b);
            }
            return;
        }
        // 日志页要显示两份来源——内存那份（刷新即清）与聊天存档里另存的那份

        const t = ev.tracker || {};
        const lines = [];
        lines.push(`事件：${ev.name}（${statusLabel(ev.status)}）`);
        lines.push(`创建：${String(ev.createdAt || '').slice(0, 19)}`);
        lines.push(`已触发节点：${(t.triggeredNodes || []).join('、') || '无'}`);
        // 战斗目标与阶段的完成情况（2026-11-06）：这两类没有节点，不写出来就显示成「无」，看着像没进度
        if (Array.isArray(t.progress) && t.progress.length) {
            lines.push(`已完成进度条目：${t.progress.join('、')}`);
        }
        lines.push(`已推翻误导：${(t.refutedMisleads || []).join('、') || '无'}`);
        lines.push(`人工否决：${(t.nodeVetoed || []).join('、') || '无'}`);
        const pend = t.pendingNodes || [];
        if (pend.length) lines.push(`待确认建议：${pend.join('、')}（半自动模式，待确认）`);
        const offPath = t.offPathBranches || [];
        lines.push(`大纲外路径：${offPath.length ? offPath.map(o => `【大纲外】${o.desc}`).join('；') : '无'}`);
        if (offPath.some(o => o.reason)) {
            lines.push('　理由：' + offPath.filter(o => o.reason).map(o => o.reason).join('；'));
        }
        page.appendChild(el('div', 'eo-sec', '当前事件状态'));
        const sb = el('div', 'eo-box');
        sb.textContent = lines.join('\n');
        page.appendChild(sb);

        // 自动盘点记录
        const auto = t.autoCommitted || [];
        page.appendChild(el('div', 'eo-sec', `自动盘点记录（${auto.length} 条）`));
        if (!auto.length) {
            page.appendChild(el('div', 'eo-hint', '暂无自动记录。切换到「自动」模式后，模型判定的触发节点会记录在这里。'));
        } else {
            const ab = el('div', 'eo-box');
            ab.textContent = auto.map(a =>
                `第 ${a.round} 次盘点｜节点 ${a.node}｜${String(a.at || '').slice(0, 19)}`
            ).join('\n');
            page.appendChild(ab);
        }

        // 世界书条目内容（2026-11-02）：这段里有核心真相，默认摊开会剧透，
        // 和盘点页的处理保持一致——折叠起来，摘要行先把后果说清楚
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '世界书条目'));
        const entryDet = el('details', 'eo-details');
        entryDet.appendChild(el('summary', null,
            '事件条目全文（剧透，点开前想清楚）'));
        const eb = el('div', 'eo-box');
        eb.textContent = buildEntryContent(ev, (ev.inventories || []).length);
        entryDet.appendChild(eb);
        page.appendChild(entryDet);

        const btn = el('button', 'eo-btn', '刷新');
        btn.addEventListener('click', () => repaintPage());
        const r = el('div', 'eo-row');
        r.appendChild(btn);
        page.appendChild(r);

        // 历史事件
        const hist = listEvents().filter(e => e.id !== ev.id);
        if (hist.length) {
            page.appendChild(el('div', 'eo-sec', '历史事件'));
            const b = el('div', 'eo-box');
            b.textContent = hist.map(e =>
                `${e.status === 'active' ? '●' : '○'} ${e.name}｜${statusLabel(e.status)}｜${String(e.createdAt || '').slice(0, 19)}`
            ).join('\n');
            page.appendChild(b);
        }
    }

    // ---------- 页：设置 ----------

    // 设置页里处于展开状态的配置档 id。面板重建会重造 DOM，
    // 放在这里才能跨重渲染保留，不然改个选项就自己折回去
    const openProfiles = new Set();

    function renderSetPage(page) {
        // 2026-11-13：原来这里有一个局部闭包做设置页局部重绘。它只在 renderSetModel 里被引用过，
        // 而那是另一个函数、取不到它，等于摆着一个随时会被复制回去的陷阱，已删除。
        // 设置页要重画就调 repaintPage()——它在页签为设置时分派到本函数，效果等价，且带滚动补偿。
        // 各段单独兜底（2026-11-02）：某一段抛出异常时，以前整页从那里断掉，
        // 下面全是空白，用户完全不知道发生了什么。现在把错误画进页面并写日志，其余段照画
        // 注意：分段以后各段是独立函数，看不到本函数的局部变量，所以 s 要显式传进去
        // 2026-11-27：切走再回来不该还挂着上一次的报告（世界书与事件卡可能已经变了）。
        // 动作本身只重画报告区、不走这里，所以不会把刚跑出来的结果清掉。
        reconcileReport = null;
        const setS = getSettings();
        // 2026-11-19：每重建一层设置页就记一次层号。
        // 屏蔽段里那几个回调挂在旧 DOM 上，页面一重画它们的祖先节点就没了，
        // 层号对不上的回调会自己退场，不会往新面板上写旧数据。
        settingsPageGen++;
        // 顺序按「先配好怎么跑，再调细节，排障开关垫底」排（2026-11-04 危晓定）：
        // 模型与世界书是跑起来的前提，紧接着是素材来源与盘点规则，历史保留与界面属于细枝末节，
        // 调试模式只是排障用，占第一位只会让人以为必须先设置它。
        const sections = [
            ['模型', renderSetModel],
            ['世界书', renderSetBook],
            ['记忆来源', renderSetMemory],
            ['盘点模式', renderSetTrack],
            ['自动盘点', renderSetAuto],
            // 2026-11-04 顺序对齐生成页：事件类型 → 难度等级 → 事件参数
            ['事件类型', renderSetTypes],
            ['难度等级', renderSetLevels],
            ['参数自定义项', renderSetPrefOptions],
            // 2026-11-30 需求 §4.39：用词要求跟生成参数归在一处（事件类型 → 难度 → 参数 → 用词）
            ['生成需求', renderSetWording],
            // M16：事件链的两项设置
            ['事件链', renderSetChain],
            ['历史保留', renderSetRetention],
            // 2026-11-27 需求 §4.33：对账放在历史保留后面——它改的就是卡片的归属状态
            ['事件维护', renderSetMaint],
            ['界面', renderSetUi],
            ['调试模式', renderSetDebug],
        ];
        for (const [name, fn] of sections) {
            try {
                fn(page, setS);
            } catch (e) {
                error('设置页「' + name + '」渲染失败：', e);
                const bad = el('div', 'eo-bad-box');
                bad.textContent = '「' + name + '」这一段没能显示出来：' + ((e && e.message) || e)
                    + '。其余设置项不受影响，日志页有完整报错。';
                page.appendChild(bad);
            }
        }
    }

    /**
     * 取模型清单（2026-11-02）：走 OpenAI 兼容的 GET /models。
     * 只有「扩展自己连」这一档能拉——跟随酒馆时没有地址和密钥可问。
     */
    async function fetchModelList(profile) {
        const base = String(profile.baseUrl || '').trim().replace(/\/+$/, '');
        if (!base) throw new Error('先填接口地址');
        if (!profile.apiKey) throw new Error('先填密钥');
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = setTimeout(() => { if (controller) { try { controller.abort(); } catch (e) { /* 忽略 */ } } }, 20000);
        let resp;
        try {
            resp = await fetch(base + '/models', {
                method: 'GET',
                headers: { 'Authorization': 'Bearer ' + profile.apiKey },
                signal: controller ? controller.signal : undefined,
            });
        } catch (e) {
            throw new Error('连不上：' + (e && e.message || e));
        } finally {
            clearTimeout(timer);
        }
        const text = await resp.text();
        if (!resp.ok) throw new Error(`HTTP ${resp.status}：${text.slice(0, 200)}`);
        let data;
        try { data = JSON.parse(text); } catch (e) { throw new Error('返回的不是 JSON'); }
        const arr = Array.isArray(data) ? data : (data && Array.isArray(data.data) ? data.data : []);
        return arr
            .map(x => (x && (x.id || x.name)) || '')
            .filter(Boolean)
            .sort();
    }

    /**
     * 设置页：调试模式（2026-11-02 危晓要求）
     * 原来叫「调试日志」、挂在「界面」段下面，跟悬浮窗开关混在一起不搭。
     * 现在改叫「调试模式」，排障用的总开关，放在设置页最末（2026-11-04 危晓定：
     * 它只在排障时用，占第一位会让人以为必须先设置它）。
     * 打开后除了收 debug 级日志，生成页的「模型原始输出」也跟着出现。
     */
    function renderSetDebug(page, s) {
        page.appendChild(el('div', 'eo-sec', '调试'));
        const dbgRow = el('div', 'eo-row');
        dbgRow.appendChild(el('label', null, '调试模式'));
        const dbgChk = el('input');
        markKey(dbgChk, 'set.debugLog');
        dbgChk.type = 'checkbox';
        dbgChk.checked = !!s.debug;
        dbgChk.addEventListener('change', () => {
            getSettings().debug = dbgChk.checked;
            saveSettings();
            debug(`调试模式已${dbgChk.checked ? '开启' : '关闭'}`);
            repaintPage();
        });
        dbgRow.appendChild(dbgChk);
        page.appendChild(dbgRow);
        if (!s.debug) return;

        // 2026-12-09 危晓：原来的「写入测试 / 删除测试」整段删除。
        // 理由：造单事件 / 造事件链已经能直接出待选卡，走采用与废弃就能验完整的
        // 写入与删除链路，那两个按钮多造一条只能常亮、还得手工删的测试条目，重复且有残留风险。
        // 节点状态调整（调状态）工具在下面，不受影响。

        // ---- 造模拟内容（2026-11-27 危晓要；2026-12-09 可选中类型、链按节选类型）----
        // 造出来的每个键的值是「该类型骨架示例里那句说明」，方便对骨架与渲染。
        // 2026-12-09 危晓：这三排控件原来平铺在页面上，看不出哪几样是一组的，重排成两个小段：
        // 「造单事件」一行标签+类型+按钮；「造事件链」一行标签+节数+按钮，逐节类型另起一行并带序号。
        const MOCK_TYPES = ['案件推理', '战斗冲突', '谈判交涉', '生存危机', '探险探索', '社交博弈',
            '日常杂务', '禁忌秘辛', 'NSFW', '追捕搜索', '灾难事故', '政治程序', '经营周期'];
        const mkTypeSel = (defVal) => {
            const s = el('select', 'eo-sel');
            for (const t of MOCK_TYPES) {
                const o = el('option', null, t);
                o.value = t;
                if (t === defVal) o.selected = true;
                s.appendChild(o);
            }
            return s;
        };

        page.appendChild(el('div', 'eo-subsec', '造模拟内容'));

        // 单事件：标签 + 类型 + 按钮，一行放得下
        const rowMock = el('div', 'eo-row');
        rowMock.appendChild(el('label', null, '单事件'));
        const selTypeOne = mkTypeSel('案件推理');
        selTypeOne.setAttribute('title', '造出来的事件类型');
        const btnMockOne = el('button', 'eo-btn', '造单事件');
        rowMock.appendChild(selTypeOne);
        rowMock.appendChild(btnMockOne);
        page.appendChild(rowMock);

        // 事件链：标签 + 节数 + 按钮
        const rowChain = el('div', 'eo-row');
        rowChain.appendChild(el('label', null, '事件链'));
        const selNodes = el('select', 'eo-sel');
        for (const k of [2, 3, 4, 5]) {
            const o = el('option', null, `${k} 节`);
            o.value = k;
            if (k === 3) o.selected = true;
            selNodes.appendChild(o);
        }
        selNodes.setAttribute('title', '这条链有几节');
        const btnMockChain = el('button', 'eo-btn', '造事件链');
        rowChain.appendChild(selNodes);
        rowChain.appendChild(btnMockChain);
        page.appendChild(rowChain);

        // 逐节类型：缩进一级、带序号，一望即知哪个下拉对应第几节
        const rowNodeTypes = el('div', 'eo-row eo-subdesc');
        const nodeTypeSels = [];
        // 记住上一次链首节选的类型，新增下拉默认继承它（声明放在 paintNodeTypes 之前）
        let lastChainType = '案件推理';
        const paintNodeTypes = () => {
            rowNodeTypes.innerHTML = '';
            nodeTypeSels.length = 0;
            const need = Number(selNodes.value) || 3;
            const prev = lastChainType;
            for (let i = 0; i < need; i++) {
                const lab = el('span', 'eo-hint', `第 ${i + 1} 节`);
                lab.style.paddingTop = '0';
                rowNodeTypes.appendChild(lab);
                const sel = mkTypeSel(prev || '案件推理');
                sel.setAttribute('title', `第 ${i + 1} 节的类型`);
                nodeTypeSels.push(sel);
                rowNodeTypes.appendChild(sel);
            }
        };
        selNodes.addEventListener('change', paintNodeTypes);
        paintNodeTypes();
        page.appendChild(rowNodeTypes);

        const mockOut = el('div', 'eo-hint');
        const goMock = async (kind) => {
            const pf = getDraftPrefs();
            pf.__genMode = kind === 'chain' ? 'chain' : 'single';
            persistGenForm();
            let types;
            if (kind === 'chain') {
                types = nodeTypeSels.map(s => s.value);
                lastChainType = types[0] || '案件推理';
            } else {
                types = [selTypeOne.value || '案件推理'];
            }
            const nodes = kind === 'chain' ? Number(selNodes.value) : 1;
            const r = makeMockDrafts(kind, nodes, { types });
            // 记下这次造了哪些类型，flash 里说清楚
            const typeTxt = kind === 'chain'
                ? types.map((t, i) => `第${i + 1}节=${t}`).join('、')
                : types[0];
            setDebugFlash = kind === 'chain'
                ? `已造好一条 ${r.count} 节的模拟链（${typeTxt}，替换了 ${r.cleared} 张旧模拟卡）。去「生成」页的待选区查看。`
                : `已造好 1 个模拟单事件（${typeTxt}，清除了 ${r.cleared} 张旧模拟卡）。去「生成」页的待选区查看。`;
            toast('模拟内容已生成，去「生成」页看待选');
            repaintPage();
        };
        btnMockOne.addEventListener('click', async () => {
            await withButtonBusy(btnMockOne, async () => goMock('single'), 200);
        });
        btnMockChain.addEventListener('click', async () => {
            await withButtonBusy(btnMockChain, async () => goMock('chain'), 200);
        });
        page.appendChild(mockOut);
        if (setDebugFlash) {
            page.appendChild(el('div', 'eo-ok', setDebugFlash));
            setDebugFlash = null;
        }

        // ---- 事件卡状态调整（手工造各种状态，试对账与接续）----
        const meta = getMeta() || {};
        const evs = Object.values(meta.events || {})
            .filter(e => e && e.id)
            .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
        if (!evs.length) {
            page.appendChild(el('div', 'eo-hint', '当前对话暂无事件卡，请先采用一个事件后再调整。'));
            return;
        }
        const rowPick = el('div', 'eo-row');
        rowPick.appendChild(el('label', null, '事件卡'));
        const selEv = el('select', 'eo-sel');
        for (const ev of evs) {
            const o = el('option', null, `${ev.name}（${statusLabel(ev.status)}）`);
            o.value = ev.id;
            selEv.appendChild(o);
        }
        if (meta.currentEventId) selEv.value = meta.currentEventId;
        rowPick.appendChild(selEv);
        const selSt = el('select', 'eo-sel');
        for (const [k, label] of Object.entries(STATUS_LABELS)) {
            const o = el('option', null, label);
            o.value = k;
            selSt.appendChild(o);
        }
        const picked = evs.find(e => e.id === selEv.value) || evs[0];
        selSt.value = picked.status;
        selEv.addEventListener('change', () => {
            const ev = meta.events[selEv.value];
            if (ev) selSt.value = ev.status;
        });
        rowPick.appendChild(selSt);
        page.appendChild(rowPick);

        const rowAct = el('div', 'eo-row');
        const btnApply = el('button', 'eo-btn', '设为该状态');
        btnApply.addEventListener('click', async () => {
            await withButtonBusy(btnApply, async () => {
                const ev = getMeta().events[selEv.value];
                if (!ev) { toast('找不到这张卡', { bad: true }); return; }
                const before = ev.status;
                ev.status = selSt.value;
                // 只改状态，条目与编号都不动——就是要造出「状态与书对不上」的场面给对账抓
                saveMeta();
                toast(`「${ev.name}」${statusLabel(before)} → ${statusLabel(ev.status)}`);
                log(`测试工具：改状态 ${ev.id} ${before} → ${ev.status}`);
                repaintPage();
            }, 300);
        });
        const btnUidNil = el('button', 'eo-btn', '清空条目编号');
        btnUidNil.addEventListener('click', async () => {
            const ev = getMeta().events[selEv.value];
            if (!ev) return;
            ev.entryUid = null;
            saveMeta();
            toast(`「${ev.name}」的条目编号已清空（世界书中的条目仍在，对账将不再核对它）`);
            repaintPage();
        });
        const btnDropEntry = el('button', 'eo-btn', '删掉它的条目');
        btnDropEntry.addEventListener('click', async () => {
            await withButtonBusy(btnDropEntry, async () => {
                const ev = getMeta().events[selEv.value];
                if (!ev || ev.entryUid == null || !ev.worldBook) { toast('这张卡没有挂条目', { bad: true }); return; }
                try {
                    await deleteEventEntry(ev.worldBook, ev.entryUid);
                    // 编号故意留着：这样才能造出「卡上说有条目、书里找不到」
                    toast(`已删掉「${ev.name}」的条目 ${ev.entryUid}，编号留着——现在对账会报「条目已丢失」`);
                    log(`测试工具：删条目 ${ev.id} uid=${ev.entryUid}`);
                } catch (e) {
                    error('测试工具删条目失败：', e);
                    toast('删不掉：' + ((e && e.message) || e), { bad: true });
                }
            }, 300);
        });
        const btnCur = el('button', 'eo-btn', '设为当前事件');
        btnCur.addEventListener('click', async () => {
            const m = getMeta();
            if (!m.events[selEv.value]) return;
            m.currentEventId = selEv.value;
            saveMeta();
            toast(`当前事件 = 「${m.events[selEv.value].name}」`);
            repaintPage();
        });
        const btnCurClear = el('button', 'eo-btn', '清空当前事件');
        btnCurClear.addEventListener('click', async () => {
            const m = getMeta();
            m.currentEventId = null;
            saveMeta();
            toast('当前事件已清空');
            repaintPage();
        });
        rowAct.appendChild(btnApply);
        rowAct.appendChild(btnUidNil);
        rowAct.appendChild(btnDropEntry);
        rowAct.appendChild(btnCur);
        rowAct.appendChild(btnCurClear);
        page.appendChild(rowAct);
    }

    /** 模型清单弹在一处，点一个就选上 */
    function showModelPicker(page, profileId, list, onPick) {
        const old = page.querySelector('#eo_model_picker');
        if (old) old.remove();
        const box = el('div', 'eo-box');
        box.id = 'eo_model_picker';
        box.appendChild(el('div', 'eo-hint', `共 ${list.length} 个模型，点一个填进模型名`));
        const sel = el('select', 'eo-sel');
        sel.style.width = '100%';
        for (const m of list) {
            const o = el('option', null, m);
            o.value = m;
            sel.appendChild(o);
        }
        box.appendChild(sel);
        const row = el('div', 'eo-row');
        const bOk = el('button', 'eo-btn eo-primary', '用这个');
        bOk.type = 'button';
        bOk.addEventListener('click', () => { onPick(sel.value); box.remove(); });
        const bNo = el('button', 'eo-btn', '收起');
        bNo.type = 'button';
        bNo.addEventListener('click', () => box.remove());
        row.appendChild(bOk);
        row.appendChild(bNo);
        box.appendChild(row);
        page.appendChild(box);
    }

    /** 设置页：当前用哪套模型配置（模型段） */
    function renderSetModel(page, s) {
        page.appendChild(el('div', 'eo-sec', '模型'));

        // 使用哪套配置。`main`（跟随酒馆主连接）有两条路可走，所以至少要有它的选项——
        // 2026-11-02 起配置档列表里不再显示它（危晓要求），这里补回来，否则没有独占配置时选不中任何一项
        const apiRow = el('div', 'eo-row');
        apiRow.appendChild(el('label', null, '当前使用'));
        const apiSel = el('select', 'eo-sel');
        apiSel.style.flex = '1';
        for (const p of s.apiProfiles) {
            const o = el('option', null, p.name + (p.mode === 'main' ? '' : p.mode === 'direct' ? '（直连）' : '（酒馆连接源）'));
            o.value = p.id;
            apiSel.appendChild(o);
        }
        if (!s.apiProfiles.some(p => p.id === s.activeProfileId)) {
            const o = el('option', null, '跟随酒馆主连接');
            o.value = 'main';
            apiSel.appendChild(o);
        }
        apiSel.value = s.activeProfileId;
        markKey(apiSel, 'set.profile');
        apiSel.addEventListener('change', () => {
            getSettings().activeProfileId = apiSel.value;
            saveSettings();
            const p = (getSettings().apiProfiles || []).find(x => x.id === apiSel.value);
            log(`模型 API 已切换为「${p ? p.name : apiSel.value}」`);
            // 2026-11-13 修：这里原来调的是 renderSetPage 的局部闭包，那个名字在 renderSetModel 里
            // 根本取不到，运行时抛 ReferenceError（设置已保存、页面不重绘）。改走模块作用域的整页重绘入口。
            repaintPage();
        });
        apiRow.appendChild(apiSel);
        page.appendChild(apiRow);

        const cur = (s.apiProfiles || []).find(p => p.id === s.activeProfileId) || { mode: 'main' };
            // 2026-11-19 危晓：模式说明删掉，其中「跟随酒馆」「扩展自己连」两句连同
            // 「按需填写，留空等同不设置…」一起清掉。只有第三档还留一句区分。
            const modeHintText = cur.mode === 'main'
                ? ''
                : cur.mode === 'direct'
                    ? ''
                    : '用酒馆里的连接：从酒馆已配好的连接里挑一个，可以另外指定模型名。';
            if (modeHintText) page.appendChild(el('div', 'eo-hint', modeHintText));

        // 配置档列表：每行一套，可以编辑/删除
        const listHead = el('div', 'eo-sec eo-sec-inline');
        listHead.appendChild(el('span', null, '配置档'));
        page.appendChild(listHead);

        // 这一排只列能编辑的配置档。`main`（跟随酒馆主连接）没有可填的内容，
        // 2026-11-02 危晓要求不再显示，它只在上面「当前使用」里出现
        for (const p of s.apiProfiles) {
            if (p.mode === 'main') continue;
            const box = el('details', 'eo-prefgroup');
            // 重建面板时恢复展开状态：切换方式会触发 renderPanel，
            // 不记住的话刚展开的配置会自己折回去，用户还得再点一次
            box.open = openProfiles.has(p.id);
            box.addEventListener('toggle', () => {
                if (box.open) openProfiles.add(p.id); else openProfiles.delete(p.id);
            });
            const sum = el('summary', 'eo-prefgroup-sum');
            // 2026-11-19 危晓：直连档后面原来挂个「（自己连）」，删掉——档名本身够了
            sum.textContent = p.name;
            box.appendChild(sum);
            const body = el('div', 'eo-prefgroup-body');

            // main 档在这一排里已经跳过了，走不到这里的 main 分支，但保留兜底：
            // 万一以后有人给 main 加上可编辑字段，这里不会因为缺分支画成空白
            if (p.mode === 'main') {
                body.appendChild(el('div', 'eo-hint', '此配置无需填写任何项，始终跟随酒馆当前连接。'));
            } else {
                const nameRow2 = el('div', 'eo-row');
                nameRow2.appendChild(el('label', null, '名称'));
                const nameIn = el('input', 'eo-input');
                markKey(nameIn, 'profile.' + p.id + '.name');
                nameIn.type = 'text';
                nameIn.value = p.name || '';
                nameIn.style.flex = '1';
                // 改完离开输入框就存，不用专门去点按钮（2026-11-02）
                nameIn.addEventListener('change', () => {
                    const nm = String(nameIn.value || '').trim();
                    if (!nm) { nameIn.value = p.name; return; }
                    if (nm === p.name) return;
                    updateProfile(p.id, t => { t.name = nm; });
                    log(`模型配置「${p.name}」已更名为「${nm}」`);
                });
                nameRow2.appendChild(nameIn);
                body.appendChild(nameRow2);

                const uRow = el('div', 'eo-row');
                    uRow.appendChild(el('label', null, '接口地址'));
                    const uIn = el('input', 'eo-input');
                    markKey(uIn, 'profile.' + p.id + '.baseUrl');
                    uIn.type = 'text';
                    uIn.placeholder = 'https://api.example.com/v1';
                    uIn.value = p.baseUrl || '';
                    uIn.style.flex = '1';
                    uIn.addEventListener('change', () => {
                        updateProfile(p.id, t => { t.baseUrl = uIn.value.trim(); });
                    });
                    uRow.appendChild(uIn);
                    body.appendChild(uRow);

                    // 密钥不把原值回填进输入框（2026-11-02）：密码框点一下「显示密码」就露底了。
                    // 有密钥就显示掩码和「清除」；清除后输入框才会重新出现。
                    const kRow = el('div', 'eo-row');
                    kRow.appendChild(el('label', null, '密钥'));
                    const keyState = { editing: !p.apiKey };
                    const kBox = el('div', 'eo-keybox');
                    kBox.style.flex = '1';
                    kRow.appendChild(kBox);
                    const paintKey = () => {
                        kBox.innerHTML = '';
                        if (keyState.editing) {
                            const kIn = el('input', 'eo-input');
                            kIn.type = 'password';
                            kIn.placeholder = 'sk-…';
                            kIn.style.flex = '1';
                            kIn.autocomplete = 'off';
                            // 这里刻意不回填原值：用户不输入就是没改，留空等于不改
                            kIn.addEventListener('change', () => {
                                const v = kIn.value.trim();
                                if (!v) return;
                                updateProfile(p.id, t => { t.apiKey = v; });
                                keyState.editing = false;
                                kIn.value = '';
                                log(`配置「${p.name}」的密钥已更新`);
                                repaintPage();
                            });
                            kBox.appendChild(kIn);
                            const bCancel = el('button', 'eo-btn', '不改了');
                            bCancel.type = 'button';
                            bCancel.addEventListener('click', (e) => {
                                e.preventDefault();
                                keyState.editing = false;
                                reloadProfileKey(p.id);
                                repaintPage();
                            });
                            kBox.appendChild(bCancel);
                        } else {
                            kBox.appendChild(el('span', 'eo-keymask', maskKey(p.apiKey)));
                            const bClear = el('button', 'eo-btn', '清除');
                            bClear.type = 'button';
                            bClear.addEventListener('click', async (e) => {
                                e.preventDefault();
                                if (!(await askConfirm('清除此配置的密钥？清除后直连模式无法发起请求，需重新填写。'))) return;
                                updateProfile(p.id, t => { t.apiKey = ''; });
                                log(`配置「${p.name}」的密钥已清除`);
                                repaintPage();
                            });
                            kBox.appendChild(bClear);
                        }
                    };
                    paintKey();
                    body.appendChild(kRow);

                    const mRow2 = el('div', 'eo-row');
                    mRow2.appendChild(el('label', null, '模型名'));
                    const mIn2 = el('input', 'eo-input');
                    markKey(mIn2, 'profile.' + p.id + '.model');
                    mIn2.type = 'text';
                    mIn2.placeholder = '如 deepseek-chat';
                    mIn2.value = p.model || '';
                    mIn2.style.flex = '1';
                    mIn2.addEventListener('change', () => {
                        updateProfile(p.id, t => { t.model = mIn2.value.trim(); });
                    });
                    mRow2.appendChild(mIn2);
                    // 获取模型列表（2026-11-02）：地址和密钥填好后直接问服务端要清单，
                    // 省得手打模型名拼错。拉不到不拦人，手填照样能用
                    const btnModels = el('button', 'eo-btn', '获取模型列表');
                    btnModels.type = 'button';
                    attachHelp(btnModels, '按此配置的地址与密钥，向服务端请求可用模型清单。'
                        + '服务端不提供清单（返回 404 之类）时只能手填，不影响使用。');
                    btnModels.addEventListener('click', async () => {
                        btnModels.disabled = true;
                        const old = btnModels.textContent;
                        btnModels.textContent = '获取中…';
                        try {
                            const list = await fetchModelList(p);
                            if (!list.length) throw new Error('服务端没返回任何模型');
                            showModelPicker(page, p.id, list, (picked) => {
                                updateProfile(p.id, t => { t.model = picked; });
                                mIn2.value = picked;
                                log(`配置「${p.name}」的模型已选为 ${picked}`);
                            });
                        } catch (e) {
                            error('获取模型列表失败：', e);
                            toast('获取模型列表失败：' + (e && e.message || e), { bad: true });
                        } finally {
                            btnModels.disabled = false;
                            btnModels.textContent = old;
                        }
                    });
                    mRow2.appendChild(btnModels);
                    body.appendChild(mRow2);

                    const tRow = el('div', 'eo-row');
                    tRow.appendChild(el('label', null, '温度'));
                    const tIn = el('input', 'eo-input');
                    markKey(tIn, 'profile.' + p.id + '.temperature');
                    tIn.type = 'number';
                    tIn.min = '0';
                    tIn.max = '2';
                    tIn.step = '0.1';
                    tIn.value = String(Number.isFinite(Number(p.temperature)) ? Number(p.temperature) : 0.7);
                    tIn.style.width = '76px';
                    tIn.addEventListener('change', () => {
                        updateProfile(p.id, t => { t.temperature = Number(tIn.value); });
                    });
                    tRow.appendChild(tIn);
                    tRow.appendChild(el('span', 'eo-hint', '0-2，越高越发散；结构化输出建议 0.7 以下'));
                    body.appendChild(tRow);

                    const xRow = el('div', 'eo-row');
                    xRow.appendChild(el('label', null, '输出上限'));
                    const xIn = el('input', 'eo-input');
                    markKey(xIn, 'profile.' + p.id + '.maxTokens');
                    xIn.type = 'number';
                    xIn.min = '0';
                    xIn.step = '100';
                    xIn.placeholder = '0=不限制';
                    xIn.value = String(Number(p.maxTokens) || 0);
                    xIn.style.width = '90px';
                    xIn.addEventListener('change', () => {
                        updateProfile(p.id, t => { t.maxTokens = Number(xIn.value) || 0; });
                    });
                    xRow.appendChild(xIn);
                    body.appendChild(xRow);

                    // 请求体三段（2026-11-02）：意思与酒馆里同名设置一致，
                    // 都是 YAML 文本。留空就等于不加、不删，跟酒馆默认一致。
                    // 2026-11-19 危晓：这一组可以折叠，默认收起——它不常改，
                    // 摊开在配置里太长，把真正要看的地址、模型名挤下去了。
                    const bodyBox = el('details', 'eo-details');
                    const bodySec = el('summary', null, '请求体');
                    bodyBox.appendChild(bodySec);
                    body.appendChild(bodyBox);

                    const yamlField = (label, key, hint) => {
                        const r = el('div', 'eo-yaml-field');
                        const head = el('div', 'eo-hint');
                        head.textContent = label;
                        r.appendChild(head);
                        const ta = el('textarea', 'eo-input');
                        ta.rows = 3;
                        ta.style.width = '100%';
                        ta.placeholder = hint;
                        ta.value = p[key] || '';
                        markKey(ta, 'profile.' + p.id + '.' + key);
                        // 解析失败只提示，不拦保存：填错不该让整次请求发不出去
                        const chk = el('div', 'eo-hint');
                        const bad = String(p[key] || '').trim() && /^\s*\S+\s*$/.test(String(p[key] || ''));
                        if (bad) chk.textContent = '看不出来是「键: 值」的形状，这项会被忽略';
                        ta.addEventListener('change', () => {
                            updateProfile(p.id, t => { t[key] = ta.value; });
                            const v = String(ta.value || '').trim();
                            chk.textContent = v && !/:/.test(v) ? '看不出来是「键: 值」的形状，这项会被忽略' : '';
                        });
                        r.appendChild(ta);
                        r.appendChild(chk);
                        bodyBox.appendChild(r);
                    };

                    yamlField('包含主体参数', 'includeBody',
                        '键: 值\n例如\ntemperature: 0.3\nresponse_format: {"type":"json_object"}');
                    yamlField('排除主体参数', 'excludeBody',
                        '键名，一行一个\n例如\ntop_p\nfrequency_penalty');
                    yamlField('包含请求标头', 'includeHeaders',
                        '键: 值\n例如\nX-Title: 事件大纲');

                // 保存名称按钮 + 测试 + 删除
                const actRow = el('div', 'eo-row');
                const btnSave = el('button', 'eo-btn', '保存配置');
                btnSave.type = 'button';
                btnSave.addEventListener('click', async () => {
                    const nm = String(nameIn.value || '').trim();
                    if (!nm) { nameIn.value = p.name; return; }
                    updateProfile(p.id, t => { t.name = nm; });
                    log(`模型配置「${p.name}」已更名为「${nm}」`);
                    repaintPage();
                });
                actRow.appendChild(btnSave);

                const btnTest = el('button', 'eo-btn', '测试连接');
                btnTest.type = 'button';
                const testOut = el('span', 'eo-hint', '');
                btnTest.addEventListener('click', async () => {
                    btnTest.disabled = true;
                    testOut.className = 'eo-hint';
                    testOut.textContent = '测试中…';
                    try {
                        // 直接把这套配置传进去测，不碰全局当前配置：
                        // 以前是临时改 activeProfileId 再改回来，测试期间点生成就会用错配置
                        const r = await testProfile(p);
                        testOut.className = 'eo-ok';
                        testOut.textContent = `通！${r.ms} 毫秒，返回「${r.sample}」`;
                        updateProfile(p.id, t => { t.lastTest = { ok: true, ms: r.ms, at: Date.now() }; });
                        log(`配置「${p.name}」测试连接通过：${r.ms} 毫秒`);
                    } catch (e) {
                        updateProfile(p.id, t => { t.lastTest = { ok: false, at: Date.now() }; });
                        testOut.className = 'eo-bad';
                        testOut.textContent = '不通：' + (e && e.message || e);
                    } finally {
                        btnTest.disabled = false;
                    }
                });
                // 展开配置块时顺手显示上一次的结果：以前结果只活到下次重绘
                if (p.lastTest) {
                    testOut.className = p.lastTest.ok ? 'eo-ok' : 'eo-bad';
                    testOut.textContent = p.lastTest.ok
                        ? `上次测试：通，${p.lastTest.ms} 毫秒`
                        : '上次测试：不通';
                }
                actRow.appendChild(btnTest);
                actRow.appendChild(testOut);
                body.appendChild(actRow);

                if (p.id !== 'main') {
                    const delRow = el('div', 'eo-row');
                    const btnDel = el('button', 'eo-btn', '删除配置');
                    btnDel.type = 'button';
                    btnDel.addEventListener('click', () => {
                        const st = getSettings();
                        st.apiProfiles = (st.apiProfiles || []).filter(x => x.id !== p.id);
                        if (st.activeProfileId === p.id) st.activeProfileId = 'main';
                        openProfiles.delete(p.id);
                        saveSettings();
                        log(`已删除模型配置「${p.name}」`);
                        repaintPage();
                    });
                    delRow.appendChild(btnDel);
                    body.appendChild(delRow);
                }
            }


            box.appendChild(body);
            page.appendChild(box);
        }

        // 新建
        const addRow = el('div', 'eo-row');
        const btnAdd = el('button', 'eo-btn eo-primary', '新建配置');
        btnAdd.type = 'button';
        btnAdd.addEventListener('click', () => {
            const st = getSettings();
            const n = (st.apiProfiles || []).length;
            const id = 'custom-' + Date.now();
            st.apiProfiles.push({
                id,
                name: `自定义配置 ${n}`,
                mode: 'direct',
                baseUrl: '',
                apiKey: '',
                model: '',
                temperature: 0.7,
                maxTokens: 0,
            });
            saveSettings();
            // 新建即展开，用户点完就能直接填，不用再点一下
            openProfiles.add(id);
            log(`新建了模型配置「自定义配置 ${n}」，请填写地址、密钥和模型名`);
            repaintPage();
        });
        addRow.appendChild(btnAdd);
        page.appendChild(addRow);

        // --- 记忆来源 ---
    }

    /** 设置页：记忆来源与楼层数 */
    function renderSetMemory(page, s) {
        page.appendChild(el('div', 'eo-sec', '记忆来源'));
        const memRow = el('div', 'eo-row');
        memRow.appendChild(el('label', null, '来源'));
        const memSel = el('select', 'eo-sel');
        markKey(memSel, 'set.memorySource');
        for (const [k, label] of Object.entries(MEMORY_SOURCES)) {
            const o = el('option', null, label);
            o.value = k;
            memSel.appendChild(o);
        }
        memSel.value = s.memory.source;
        memSel.addEventListener('change', () => {
            getSettings().memory.source = memSel.value;
            saveSettings();
            log(`记忆来源已切换为「${MEMORY_SOURCES[memSel.value] || memSel.value}」`);
            repaintPage();
        });
        memRow.appendChild(memSel);
        page.appendChild(memRow);

        const resolved = resolveAdapter();
        const memInfo = el('div', resolved.degraded ? 'eo-warn' : 'eo-hint');
        memInfo.textContent = resolved.degraded
            ? `已选「${MEMORY_SOURCES[resolved.wanted] || resolved.wanted}」，但当前对话没有可用数据，已自动降级为：${resolved.adapter.describe()}`
            : `当前使用：${resolved.adapter.describe()}`;
        page.appendChild(memInfo);

        // --- shujuku 接入诊断：2026-11-02 从世界书段末尾挪到「最近楼层」上面。
        // 判定看「实际解析到的适配器」，不是看设置值：
        // 手动选 shujuku → 显示；自动模式下探测到 shujuku → 也显示；
        // 自动模式退到仅最近楼层 → 不显示（那时体检没有意义）
        if (resolved.adapter.id === 'shujuku-jiyao') {
            const sub = el('div', 'eo-sub');
            // 2026-12-08 危晓：去掉「└ shujuku 接入诊断」小标题与两段说明文字，
            // 说明直接落在按钮上，界面只留一个可点的按钮。
            const diagBtn = el('button', 'eo-btn', 'shujuku 接入诊断');
            const diagOut = el('div', 'eo-box');
            diagOut.style.display = 'none';
            diagBtn.addEventListener('click', () => {
                try {
                    diagOut.className = 'eo-box';
                    diagOut.textContent = diagnoseShujuku().join(String.fromCharCode(10));
                    diagOut.style.display = 'block';
                } catch (e) {
                    diagOut.className = 'eo-bad';
                    diagOut.textContent = '诊断失败：' + (e && e.message || e);
                    diagOut.style.display = 'block';
                }
            });
            const diagRow = el('div', 'eo-row');
            diagRow.appendChild(diagBtn);
            sub.appendChild(diagRow);
            sub.appendChild(diagOut);
            page.appendChild(sub);
        }

        // --- 纪要取用模式（2026-11-22 二期，需求 §5.3、§7.2）---
        // 三模式并列，「跟随模式决定」是默认项：选它就是「自动」。
        // 选「总结模式」但当前不是经典表格模式时标不可用——大总结表只在飞航模式下有意义，
        // 切走后那张表停在切走那一刻（§7.2），不是建议而是硬前提。
        const jmRow = el('div', 'eo-row');
        jmRow.appendChild(el('label', null, '纪要模式'));
        const jmSel = el('select', 'eo-sel');
        markKey(jmSel, 'set.jiyaoMode');
        const shuModeNow = detectShujukuMode();
        const jiyaoModeNow = String((s.memory && s.memory.jiyaoMode) || 'follow');
        for (const [k, label] of Object.entries(JIYAO_MODE_LABEL)) {
            const o = el('option', null, k === 'follow'
                ? `跟随模式决定（记忆插件当前：${MODE_LABEL[shuModeNow] || shuModeNow || '未识别'}）`
                : (k === 'summary' && shuModeNow !== 'classic'
                    ? `${label}（当前不可用：不是经典表格模式）`
                    : label));
            o.value = k;
            jmSel.appendChild(o);
        }
        jmSel.value = jiyaoModeNow;
        jmSel.addEventListener('change', () => {
            getSettings().memory.jiyaoMode = jmSel.value;
            saveSettings();
            log(`纪要模式已切换为「${JIYAO_MODE_LABEL[jmSel.value] || jmSel.value}」`);
            repaintPage();
        });
        jmRow.appendChild(jmSel);
        // 2026-11-22 危晓反馈：「跟随模式决定」那项只显示记忆插件的模式，看不出实际取哪种纪要。
        // 后面直接写算出来的结果，省得再去点体检对一遍。
        const jmNow = resolveJiyaoMode(shuModeNow, jiyaoModeNow);
        jmRow.appendChild(el('span', 'eo-hint', `→ 本次实际：${JIYAO_MODE_LABEL[jmNow] || jmNow}`));
        page.appendChild(jmRow);

        // 纪要正文上限（2026-11-22 危晓要求可设置）。只作用于精选模式：
        // 总结模式与固定窗口按用户在 shujuku 里自己设的条数走，不替他收口（需求 §7.5、§10）
        const jyCharRow = el('div', 'eo-row');
        jyCharRow.appendChild(el('label', null, '纪要正文上限'));
        const jyCharIn = el('input', 'eo-input');
        markKey(jyCharIn, 'set.jiyaoMaxDetailChars');
        jyCharIn.type = 'number';
        jyCharIn.min = '1000';
        jyCharIn.max = '200000';
        jyCharIn.step = '1000';
        jyCharIn.value = String(Number(s.memory.jiyaoMaxDetailChars) || 12000);
        jyCharIn.style.width = '92px';
        jyCharIn.addEventListener('change', () => {
            const v = Math.min(200000, Math.max(1000, Math.round(Number(jyCharIn.value) || 12000)));
            jyCharIn.value = String(v);
            getSettings().memory.jiyaoMaxDetailChars = v;
            saveSettings();
            log(`纪要正文上限已改为 ${v} 字`);
        });
        jyCharRow.appendChild(jyCharIn);
        jyCharRow.appendChild(el('span', 'eo-hint', '字，只作用于精选模式；装不下时按相关度丢后面的'));
        page.appendChild(jyCharRow);

        // --- 表识别（2026-11-22 二期，需求 §4.5）---
        // 三层匹配都认不出的极端情况（用户把列全改名）交给这里；手动指定的优先级高于自动识别。
        // 2026-11-22 危晓要求：默认折叠，只有识别出问题时才自动展开并提示。
        if (resolved.adapter.id === 'shujuku-jiyao') {
            const manualMap = (s.memory && s.memory.sheetManualMap) || {};
            let scanned = new Map();
            try { scanned = collectSheetsFromChat(); } catch (e) { warn('表识别：读取楼层中的表格失败', e); }
            const unrecognized = [];
            for (const [k, sh] of scanned) {
                if (!matchSheetConcept(sh, k, {})) unrecognized.push((sh && sh.name) || k);
            }
            const chronicleFound = !!findChronicleSheet(scanned);
            const troubleText = [
                unrecognized.length ? `${unrecognized.length} 张表没认出来` : '',
                !chronicleFound ? '没找到纪要表' : '',
            ].filter(Boolean).join('、');
            const sheetSub = el('details', 'eo-sub');
            sheetSub.open = !!troubleText;
            sheetSub.appendChild(el('summary', 'eo-sub-title', troubleText
                ? `└ 表识别：${troubleText}（已展开，可手动指定）`
                : '└ 表识别（正常）'));
            sheetSub.appendChild(el('div', 'eo-hint',
                '当前对话中扫描到的表格。自动识别有误时可在右侧手动指定，手动结果优先于自动识别，刷新后仍然保留。'));
            if (!scanned.size) {
                sheetSub.appendChild(el('div', 'eo-hint', '这个对话里还没扫到任何表。'));
            }
            for (const [key, sheet] of scanned) {
                const row = el('div', 'eo-row');
                const rowCount = Math.max(0, (((sheet && sheet.content) || []).length) - 1);
                row.appendChild(el('span', null, `${(sheet && sheet.name) || key}（${rowCount} 行）`));
                const sel = el('select', 'eo-sel');
                markKey(sel, 'set.sheetManual.' + key);
                const auto = matchSheetConcept(sheet, key, {});
                const autoDef = auto ? SHEET_CONCEPTS.find(c => c.id === auto) : null;
                const optAuto = el('option', null, autoDef ? `自动：${autoDef.label}` : '自动：未识别');
                optAuto.value = '';
                sel.appendChild(optAuto);
                for (const c of SHEET_CONCEPTS) {
                    const o = el('option', null, c.label);
                    o.value = c.id;
                    sel.appendChild(o);
                }
                sel.value = manualMap[key] || '';
                sel.addEventListener('change', () => {
                    const st = getSettings();
                    st.memory.sheetManualMap = st.memory.sheetManualMap || {};
                    if (sel.value) st.memory.sheetManualMap[key] = sel.value;
                    else delete st.memory.sheetManualMap[key];
                    saveSettings();
                    log(`表识别：${key} 手动指定为「${sel.value ? ((SHEET_CONCEPTS.find(c => c.id === sel.value) || {}).label || sel.value) : '自动'}」`);
                    repaintPage();
                });
                row.appendChild(sel);
                sheetSub.appendChild(row);
            }
            page.appendChild(sheetSub);
        }

        const flRow = el('div', 'eo-row');
        flRow.appendChild(el('label', null, '最近楼层'));
        const flIn = el('input', 'eo-input');
        markKey(flIn, 'set.recentFloors');
        flIn.type = 'number';
        flIn.min = String(FLOORS_MIN);
        flIn.max = String(FLOORS_MAX);
        // 显示也走规整：存档里若是手改过 settings.json、留了个 0 或 999，
        // 界面不能跟着显示错的值，否则用户看到 999 以为生效了
        flIn.value = String(clampFloors(s.memory.recentFloors));
        flIn.style.width = '76px';
        flIn.addEventListener('change', () => {
            const v = clampFloors(flIn.value);
            flIn.value = String(v);
            getSettings().memory.recentFloors = v;
            saveSettings();
        });
        flRow.appendChild(flIn);
        flRow.appendChild(el('span', 'eo-hint', '楼'));
        page.appendChild(flRow);

        // --- 转述模式（2026-11-04）---
        // 放在「最近楼层」正下方：它改的正是最近楼层的取法，挨着才找得到
        const narRow = el('div', 'eo-row');
        const narChk = el('input');
        narChk.type = 'checkbox';
        markKey(narChk, 'set.narrationMode');
        narChk.checked = !!(s.memory && s.memory.narrationMode);
        narChk.addEventListener('change', () => {
            const st = getSettings();
            const wasOn = !!st.memory.narrationMode;
            const nowOn = narChk.checked;
            st.memory.narrationMode = nowOn;
            // 只在「真的发生切换」时动，重复点同一个状态不改数。
            // 折算规则见 rebalanceFloorsOnModeChange：最近楼层与自动检测间隔一起折，
            // 两者是同一个口径问题，只折一个会互相打架
            let note = '';
            if (wasOn !== nowOn) {
                const r = rebalanceFloorsOnModeChange(st, nowOn);
                note = `，最近楼层 ${r.before} → ${r.after}`;
                if (r.everyBefore !== null) {
                    note += `，自动检测间隔 ${r.everyBefore} → ${r.everyAfter}`;
                    log(`自动检测间隔按模式折算：${r.everyBefore} → ${r.everyAfter}（切到${nowOn ? '转述' : '非转述'}）`);
                }
                if (r.npcEveryBefore !== null) {
                    note += `，NPC 动向自动更新间隔 ${r.npcEveryBefore} → ${r.npcEveryAfter}`;
                    log(`NPC 动向自动更新间隔按模式折算：${r.npcEveryBefore} → ${r.npcEveryAfter}（切到${nowOn ? '转述' : '非转述'}）`);
                }
                log(`最近楼层按模式折算：${r.before} → ${r.after}（切到${nowOn ? '转述' : '非转述'}）`);
            }
            saveSettings();
            log(`转述模式：${nowOn ? '开（最近楼层只读 AI 楼）' : '关（用户楼与 AI 楼都读）'}${note}`);
            repaintPage();
        });
        narRow.appendChild(narChk);
        const narLab = el('span', null, '转述模式（最近楼层只读 AI 楼）');
        narRow.appendChild(narLab);
        page.appendChild(narRow);

        // --- 世界书设定取用（2026-11-19 一期）---
        // 原来这里有个「读取世界书设定」勾选框，2026-11-19 危晓定：这个不用开关，固定开。
        // 世界书是这套功能的主要来源，关了等于什么都带不进来，留着开关只会让人误关。
        // 设置项 worldbook.enabled 保留着（代码里还有别的判断），这里不再给出口。

        // 设定总量上限：下限 5000，没有「不限」了。
        // 原来两处 UI 都绑 maxChars 且都写着「0 = 不限」，0 会被当成不截断，
        // 结果一次把整本书塞进提示词，把上下文挤爆。2026-11-19 一期废掉这个语义。
        const wcRow = el('div', 'eo-row');
        wcRow.appendChild(el('label', null, '设定总量上限'));
        const wcIn = el('input', 'eo-input');
        markKey(wcIn, 'set.worldbookChars');
        wcIn.type = 'number';
        wcIn.min = String(WB_MAX_CHARS_MIN);
        wcIn.step = '1000';
        wcIn.value = String(clampMaxChars(s.worldbook && s.worldbook.maxChars));
        wcIn.style.flex = '0 0 110px';
        wcIn.addEventListener('change', () => {
            const raw = Number(wcIn.value);
            const n = clampMaxChars(raw);
            if (Number.isFinite(raw) && raw > 0 && raw < WB_MAX_CHARS_MIN) {
                warn(`设定总量上限不能低于 ${WB_MAX_CHARS_MIN} 字，已按 ${WB_MAX_CHARS_MIN} 保存。`
                    + '低于这个数连常备设定都装不下，等于每次都不带');
            }
            getSettings().worldbook.maxChars = n;
            // 总量变小后单条上限可能超过一半，一并收回来，否则校验口径就前后矛盾了
            const wbS = getSettings().worldbook;
            const capped = clampMaxEntryChars(wbS.maxEntryChars, n);
            if (capped !== wbS.maxEntryChars) {
                wbS.maxEntryChars = capped;
                log(`单条上限随总量下调为 ${capped} 字（不得超过总量的一半）`);
            }
            wcIn.value = String(n);
            saveSettings();
            log(`设定总量上限已设为 ${n} 字`);
            repaintPage();
        });
        wcRow.appendChild(wcIn);
        wcRow.appendChild(el('span', 'eo-hint', `字，最少 ${WB_MAX_CHARS_MIN}。超出预算的条目会被丢掉并在日志里点名`));
        page.appendChild(wcRow);

        // 单条上限：一条就吃掉大半预算的设定，会把别的条目全挤掉，所以卡在总量一半以内
        const meRow = el('div', 'eo-row');
        meRow.appendChild(el('label', null, '单条上限'));
        const meIn = el('input', 'eo-input');
        markKey(meIn, 'set.maxEntryChars');
        meIn.type = 'number';
        meIn.min = String(WB_MAX_ENTRY_CHARS_MIN);
        meIn.step = '1000';
        meIn.value = String(clampMaxEntryChars(s.worldbook && s.worldbook.maxEntryChars, s.worldbook && s.worldbook.maxChars));
        meIn.style.flex = '0 0 110px';
        meIn.addEventListener('change', () => {
            const wbS = getSettings().worldbook;
            const budget = clampMaxChars(wbS.maxChars);
            const half = Math.floor(budget / 2);
            const raw = Number(meIn.value);
            if (Number.isFinite(raw) && raw > half) {
                // 拒绝并回填，不做静默截断——用户以为存了 6 万，实际存的是 6 万的一半，下次又要来问一遍
                warn(`单条上限不能超过总量的一半（当前总量 ${budget} 字，最多 ${half} 字），已退回原值 ${wbS.maxEntryChars}`);
                meIn.value = String(wbS.maxEntryChars);
                return;
            }
            const n = clampMaxEntryChars(raw, budget);
            wbS.maxEntryChars = n;
            meIn.value = String(n);
            saveSettings();
            log(`世界书单条上限已设为 ${n} 字`);
        });
        meRow.appendChild(meIn);
        meRow.appendChild(el('span', 'eo-hint', '字，超过的条目整条不带，不截半条'));
        page.appendChild(meRow);

        // 扫描楼层：只用来做关键词匹配，扫完就丢，与「最近楼层」那个进提示词的参数不是一回事
        const mfRow = el('div', 'eo-row');
        mfRow.appendChild(el('label', null, '扫描楼层'));
        const mfIn = el('input', 'eo-input');
        markKey(mfIn, 'set.matchFloors');
        mfIn.type = 'number';
        mfIn.min = String(FLOORS_MIN);
        mfIn.max = String(FLOORS_MAX);
        mfIn.value = String(clampFloors(s.worldbook && s.worldbook.matchFloors));
        mfIn.style.flex = '0 0 80px';
        mfIn.addEventListener('change', () => {
            const n = clampFloors(mfIn.value);
            getSettings().worldbook.matchFloors = n;
            mfIn.value = String(n);
            saveSettings();
            log(`世界书扫描楼层已设为 ${n} 楼（只用于匹配，不进提示词）`);
        });
        mfRow.appendChild(mfIn);
        mfRow.appendChild(el('span', 'eo-hint', '楼，用于匹配关键词的剧情范围，不占提示词字数'));
        page.appendChild(mfRow);

        // 2026-11-19 危晓：「角色绑定「书名」」这一行也删掉——绑没绑书看一眼世界书列表就知道。
        // 只保留「这几处都没有书」这一种真会卡住的提示：没有书，生成出来的大纲没地方存。
        const wbHint = el('div', 'eo-hint');
        const pickBook = pickWriteWorldBook();
        if (s.worldbook && s.worldbook.enabled === false) {
            wbHint.textContent = '已关闭：生成时不带任何世界书设定，模型只能凭最近楼层写';
        } else if (!pickBook.book) {
            wbHint.textContent = '角色和对话都没绑世界书，生成出来的大纲没有地方存，请先给角色绑一本';
        }
        if (wbHint.textContent) page.appendChild(wbHint);

        // --- 世界书设定取用：屏蔽条目 + 条目列表（2026-11-19 一期）---
        // 2026-11-22：「模型筛选」整块随 LLM 选条目拆出一期，这里只剩屏蔽条目与世界书条目两块。
        // 屏蔽条目（2026-11-19 一期）：有些设定条目就是不想让它进提示词（剧透、过期设定、别人的书）。
        // 需求定的是 uid + 名字 + 正文指纹三字段任一命中即算同一条：
        // 酒馆会在某些操作后重排 uid，只认 uid 的话屏蔽会悄悄失效，用户还以为是没生效。
        const blkList = Array.isArray(getSettings().worldbook.blockedEntries)
            ? getSettings().worldbook.blockedEntries
            : (getSettings().worldbook.blockedEntries = []);
        buildBlockedSection(page);
    }
    /**
     * 设置页「屏蔽条目」整块（2026-11-19 赫尔墨斯审查结论后重写）。
     * 从「屏蔽条目」折叠壳、已屏蔽列表（可展开看正文）、可屏蔽条目列表，
     * 到手工添加与首屏取数，都在这里；只回传一个 { reload } 给调用方。
     *
     * 为什么要单独成函数：这段原来整块长在 renderSetMemory 里，与几十个局部变量共用一个作用域，
     * 结果接连出「摘要数字把刷新按钮节点写没了」「首屏取到了数却没写进列表」「四个状态各写各的屏幕」
     * 这类错。拆出来之后，状态只剩 pickState 一个，屏幕只有 renderPick 一个写入口。
     */
    function buildBlockedSection(page) {
        const pickState = { phase: 'idle', rows: [], total: 0, err: '' };
        const pickCount = el('span', 'eo-sum-note', '');
        const blkDet = el('details', 'eo-details');
        // 2026-11-19 危晓：数字挪到「已屏蔽条目」右边，这里只留块名；
        // 标题文字单独裹一层、再给 gap：问号和小括号都不至于贴在字上（小括号离字太近）
        const blkSum = el('summary', 'eo-sum-title');
        blkSum.appendChild(el('span', null, '屏蔽条目'));
        blkDet.appendChild(blkSum);
        page.appendChild(blkDet);
        attachHelp(blkSum, '已屏蔽条目不参与生成事件', true);
        // 已屏蔽条目：跟「可屏蔽条目」同款的折叠壳 + 带边框、可滑动的框（2026-11-19 危晓）。
        const blkInner = el('details', 'eo-details');
        const blkInnerSum = el('summary', null, '已屏蔽条目');
        blkInner.appendChild(blkInnerSum);
        // 默认收起：外层一展开就是一长条屏蔽列表，占地方（2026-11-19 危晓）
        blkDet.appendChild(blkInner);
        const blkBox = el('div', 'eo-block-list');
        blkInner.appendChild(blkBox);
        const blkRows = el('div');
        blkBox.appendChild(blkRows);

        // 可屏蔽条目（2026-11-19 一期，需求 §4.5.1）：
        // 把当前能用的条目列出来，按字数降序——一眼看到最占地方的那几条，
        // 吃预算的主要是蓝灯，所以「只看常驻」这个筛选必须有。
        // 折叠块统一用 <details>（规范 §4.1），提示行与列表都必须 append 到壳上，
        // 不能塞进 summary —— 那样点一下就收不起来。
        const pickDet = el('details', 'eo-details');
        // 2026-11-19 危晓：这一块是用来挑「屏蔽它还是放行它」的，叫「可屏蔽条目」比「世界书条目」直白
        const pickSum = el('summary', null, '可屏蔽条目');
        pickDet.appendChild(pickSum);
        // 数字放在摘要行里（「可屏蔽条目（N 条）」），跟「已屏蔽条目（N 条）」一个写法。
        // 只写这一个 span，不整行重写摘要——那会把挂在这行里的「刷新」打掉。
        pickSum.appendChild(pickCount);
        // 重置键：读取结果按书缓在内存里，别处改过书（比如酒馆里直接编辑）要能手动作废。
        // 挂在摘要行里，跟着折叠块走，不另占一行（2026-11-19 危晓：一和二一起做）
        const pickReset = el('span', 'eo-sum-btn', '刷新');
        pickReset.title = '重新读取世界书（在世界书外部修改后，用于重新载入条目）';
        pickReset.addEventListener('click', (ev) => {
            // 别让这次点击把折叠块一起收起
            ev.preventDefault();
            ev.stopPropagation();
            // 2026-11-19 危晓问「点屏蔽为什么要重读」之后：点屏蔽不再重读，
            // 读世界书只剩这条手动出口（另有写完书、换对话换角色两处自动的）。
            if (!reloadWorldBookEntries('用户点了刷新')) {
                warn('世界书未重新读取：设置页可能已关闭，请重新打开扩展设置');
                return;
            }
            log('世界书条目已重新读取');
        });
        pickSum.appendChild(pickReset);
        blkDet.appendChild(pickDet);

        // 重画屏蔽列表：只动这一块，不动整页，几个折叠块的开合状态才能留住
        // （2026-11-19 危晓：取消屏蔽后两块都折叠了；屏蔽后也不显示对应条目）。
        let blkCacheReady = false;
        // 哪些屏蔽项正展开着（2026-11-19 危晓：已屏蔽条目也要能折叠展开看正文）。
        // 按名字 + uid 记：屏蔽项对象每次重画都换新的，按对象记会把展开状态丢掉。
        const blkOpen = new Set();
        const renderBlockedRows = () => {
            const list = Array.isArray(getSettings().worldbook.blockedEntries)
                ? getSettings().worldbook.blockedEntries
                : (getSettings().worldbook.blockedEntries = []);
            const cur = list.slice();
            blkRows.innerHTML = '';
            blkInnerSum.textContent = `已屏蔽条目（${cur.length} 条）`;
            if (!cur.length) {
                blkRows.appendChild(el('div', 'eo-hint', '还没有屏蔽任何条目。'));
                return;
            }
            for (let i = 0; i < cur.length; i++) {
                const b = cur[i];
                const key = String(b.name || '') + '|' + String(b.uid == null ? '' : b.uid);
                const item = el('details', 'eo-pick-item');
                item.open = blkOpen.has(key);
                const head = el('summary', 'eo-pick-sum');
                // 2026-11-19：只显示名字与字数。书名与 uid 不再显示，正文指纹那一列也撤了
                // （判据定成「名字为主、uid 辅助」之后，指纹不再参与判定）。
                const label = el('span', 'eo-hint',
                    `${b.name || '（未命名）'}${b.length ? ` · ${b.length} 字` : ''}`);
                label.style.flex = '1';
                head.appendChild(label);
                const del = el('button', 'eo-btn', '取消屏蔽');
                del.addEventListener('click', (ev) => {
                    // 按钮在 summary 里，不拦的话点一下会顺带把块收起或展开
                    ev.preventDefault();
                    ev.stopPropagation();
                    // 2026-11-19：删除只改设置、不重读世界书——刚放行的条目立刻回到可屏蔽列表，
                    // 数据还是手里那份已经读回来的快照，本地重新过滤一次就够。
                    const gone = removeBlockedEntry(b);
                    if (!gone) return;
                    blkOpen.delete(key);
                    log(`已取消屏蔽「${gone.name || '（未命名）'}」`);
                    renderBlockedRows();
                    refreshUnmatched();
                    loadPick(true);
                });
                head.appendChild(del);
                item.appendChild(head);
                const body = el('div', 'eo-pick-body');
                body.textContent = '正在读取正文…';
                item.appendChild(body);
                item.addEventListener('toggle', () => {
                    if (item.open) {
                        blkOpen.add(key);
                        if (body.dataset.filled !== '1') {
                            body.dataset.filled = '1';
                            (async () => {
                                try {
                                    // 2026-11-20：手里有快照就用快照，别因为展开一条正文去读五本书。
                                    const all = await entriesForLookup();
                                    const hit = pullBlockedText(b, all);
                                    body.textContent = hit
                                        ? (hit.content || '（空正文）')
                                        : '这条屏蔽项在当前世界书中找不到对应条目，疑为条目改名或删除。此条目不会生效，可点「取消屏蔽」清除。';
                                } catch (e) {
                                    body.textContent = `读取正文失败：${(e && e.message) || e}`;
                                    warn(`读取屏蔽项正文失败：${(e && e.message) || e}`);
                                }
                            })();
                        }
                    } else {
                        blkOpen.delete(key);
                    }
                });
                blkRows.appendChild(item);
            }
            // 字数只有读过书才知道。第一次渲染时顺带补一遍；
            // 之后屏蔽/取消屏蔽都由调用方显式刷新，不在这里反复重取。
            if (!blkCacheReady && cur.length) {
                (async () => {
                    try {
                        const snap = settingsEntryCache || settingsEntryStale;
                        const src = snap
                            ? computeSettingsEntries(snap.all, snap.usable, snap.bookNames)
                            : await collectSettingsEntries();
                        blkCacheReady = true;
                        for (const m of src.matched) {
                            const at = cur.indexOf(m.block);
                            if (at < 0) continue;
                            const rowEl = blkRows.children[at];
                            const lab = rowEl && rowEl.querySelector('.eo-hint');
                            if (!lab) continue;
                            lab.textContent = `${m.block.name || m.entry.name} · ${m.entry.length} 字`;
                        }
                    } catch (e) {
                        warn(`补全屏蔽项信息失败：${(e && e.message) || e}`);
                    }
                })();
            }
        };

        // 未匹配的屏蔽项：认不上多半是条目改名了或被删了，不单列出来用户会以为屏蔽生效了。
        // 「全都对得上」这种情况不必说——没有异常就不打扰。
        // 数据从 collectSettingsEntries() 一次取到：屏蔽项必须拿全量原始条目核对，
        // 拿过滤后的列表去核对，被屏蔽的条目永远「找不到」（2026-11-19 修）。
        const unmatchedRow = el('div', 'eo-hint');
        blkDet.appendChild(unmatchedRow);
        const refreshUnmatched = async () => {
            if (!(getSettings().worldbook.blockedEntries || []).length) {
                unmatchedRow.textContent = '';
                return;
            }
            try {
                const snap = settingsEntryCache || settingsEntryStale;
                const src = snap
                    ? computeSettingsEntries(snap.all, snap.usable, snap.bookNames)
                    : await collectSettingsEntries();
                const { unmatched, ambiguous } = src;
                const parts = [];
                if (unmatched && unmatched.length) {
                    parts.push(`有 ${unmatched.length} 条屏蔽项在当前世界书中找不到对应条目（疑为条目改名或删除），均不会生效：`
                        + unmatched.map(b => `「${b.name || b.uid}」`).join(''));
                }
                if (ambiguous && ambiguous.length) {
                    parts.push(`有 ${ambiguous.length} 条屏蔽项撞上了同名条目（各有 ${ambiguous.map(a => a.count).join('、')} 条同名），uid 又对不上，现在一条都没挡住：`
                        + ambiguous.map(a => `「${a.name}」`).join(''));
                }
                unmatchedRow.textContent = parts.join('；');
            } catch (e) {
                unmatchedRow.textContent = `核对屏蔽项失败：${(e && e.message) || e}`;
                warn(`核对屏蔽项失败：${(e && e.message) || e}`);
            }
        };

        // 「只看常驻」筛选：勾上只留蓝灯，跟空列表提示里两种不同的解释对应
        const pickOnlyConst = el('input');
        pickOnlyConst.type = 'checkbox';
        const pickOnlyRow = el('label', 'eo-hint');
        pickOnlyRow.style.display = 'flex';
        pickOnlyRow.style.alignItems = 'center';
        pickOnlyRow.style.gap = '6px';
        pickOnlyRow.appendChild(pickOnlyConst);
        pickOnlyRow.appendChild(el('span', null, '只看常驻（蓝灯）'));
        pickDet.appendChild(pickOnlyRow);
        // 监听放在 renderPick 定义之后（2026-11-19：先注册后定义会撞 TDZ）

        const pickHint = el('div', 'eo-hint');
        // 2026-11-19 危晓：以前这里先写「正在读取世界书条目…」，首屏取完数又改成
        // 「这次没有读到任何可用条目」，两句话前后脚出现，看着像「还在读」又像「读完了啥也没有」。
        // 现在提示行只由 renderPick 写，三态互斥，不可能再有第二句。
        pickDet.appendChild(pickHint);
        const pickBox = el('div', 'eo-pick-list');
        pickDet.appendChild(pickBox);

        // 唯一的绘制入口（2026-11-19 赫尔墨斯审查结论）：
        // 摘要数字、列表框、提示行三处只由它写，别的路径一律不许再碰——
        // 之前四个状态各自往屏幕上写，任何一处漏写就少一句，空框和「两句并存」反复复发。
        // 三态互斥：读取中 / 失败 / 已读，结构上不可能同时出现两种文案。
        const renderPick = () => {
            pickBox.innerHTML = '';
            pickHint.textContent = '';
            if (pickState.phase === 'loading' || pickState.phase === 'idle') {
                pickCount.textContent = '（读取中…）';
                pickBox.appendChild(el('div', 'eo-hint', '正在读取…'));
                return;
            }
            if (pickState.phase === 'error') {
                pickCount.textContent = '（读取失败）';
                pickHint.textContent = '读取条目失败：' + pickState.err;
                return;
            }
            pickCount.textContent = `（${pickState.total} 条）`;
            const onlyConst = !!pickOnlyConst.checked;
            const pickRows = pickState.rows;
            const shown = pickRows.filter(r => !onlyConst || r.isConstant);
            if (!shown.length) {
                pickBox.appendChild(el('div', 'eo-hint', pickEmptyWhy(onlyConst, pickRows, settingsEntryCache)));
                return;
            }
            for (const r of shown) {
                // 每条一个折叠块：摘要行是名字、类型、字数，「屏蔽」放摘要行右边，
                // 正文摊在下面——不看内容就屏蔽容易误伤，但鼠标悬停那种做法手机上根本用不了。
                const rowDet = el('details', 'eo-pick-item');
                const row = el('summary', 'eo-pick-sum');
                // 2026-11-19 危晓：信息之间要分隔符、不显示来自哪本书（五本书混在一起看，书名反而碍眼）。
                const tag = r.isConstant ? '常驻' : '触发';
                const label = el('span', 'eo-hint',
                    `${r.name} · ${tag} · ${r.length} 字`);
                label.style.flex = '1';
                row.appendChild(label);
                const btn = el('button', 'eo-btn', '屏蔽');
                btn.addEventListener('click', (e) => {
                    // 按钮挂在 summary 里，不拦的话点一下会顺带把块收起或展开
                    e.preventDefault();
                    e.stopPropagation();
                    // 连点两下、或者重画之前又点了一次：跳过，省得重复 push
                    if (btn.dataset.used === '1') return;
                    btn.dataset.used = '1';
                    btn.disabled = true;
                    // 2026-11-19 危晓定：屏蔽只记名字与 uid，不算正文指纹
                    // 2026-11-19 危晓定：屏蔽只记名字与 uid，不算正文指纹
                    const added = addBlockedEntry({
                        uid: r.uid,
                        name: r.name,
                        book: r.book,
                    });
                    if (!added) {
                        log(`「${r.name}」已在屏蔽列表中，未重复添加`);
                    } else {
                        log(`已屏蔽「${r.name}」（${r.length} 字）`);
                    }
                    // 2026-11-19 危晓：点一下屏蔽就重读一遍世界书太多余。
                    // 屏蔽只决定「哪几条不要」，书里的条目一条没变，用手里的快照重算即可。
                    // 顺序别换：先画已屏蔽栏，再重算未匹配，最后重绘可屏蔽列表。
                    renderBlockedRows();
                    refreshUnmatched();
                    loadPick(true);
                });
                row.appendChild(btn);
                rowDet.appendChild(row);
                const body = el('div', 'eo-pick-body');
                body.textContent = r.content || '（空正文）';
                rowDet.appendChild(body);
                pickBox.appendChild(rowDet);
            }
        };
        // 空列表要说清是哪一种空——书没配上 / 读回来了没有能带的 / 全被屏蔽了。
        // 纯函数，不碰 DOM，测试沙箱里能直接实跑（2026-11-19 赫尔墨斯审查给的方案）。
        function pickEmptyWhy(onlyConst, rows, cache) {
            if (!cache) return '读取结果已失效，点「刷新」重新读一遍。';
            if (onlyConst && rows && rows.length) return '这次读到的条目里没有常驻（蓝灯）条目。';
            if (onlyConst) return '这次没有读到任何条目，看看上面配的书对不对。';
            const names = (cache && Array.isArray(cache.bookNames)) ? cache.bookNames : [];
            if (!names.length) return '没有配置任何世界书：角色、对话、全局勾选、persona 这几处都没有书。';
            if (cache.hiddenTotal && cache.hiddenTotal >= cache.usableTotal) {
                return `读到了 ${cache.hiddenTotal} 条，全都在屏蔽列表里。`;
            }
            return names.length === 1
                ? `读了「${names[0]}」，里面没有可带入的条目（常驻、触发条目都不符合，或者是事件自己写的、或变量类的排除项）。`
                : `读了 ${names.length} 本书（${names.join('、')}），里面没有可带入的条目（常驻、触发条目都不符合，或者是事件自己写的、或变量类的排除项）。`;
        }
        let pickLoadSeq = 0;
        // 2026-11-19 危晓：点屏蔽不该重新读世界书。
        // localOnly=true 表示「手里已经有条目快照，只按新设置重算一遍」——
        // 屏蔽、取消屏蔽走这条路，一次请求都不发；首屏、刷新、写书后、换对话换角色照旧真读。
        async function loadPick(localOnly) {
            const seq = ++pickLoadSeq;
            pickState.phase = 'loading';
            renderPick();
            try {
                // 2026-11-20 修（危晓：点了屏蔽还是重新读取）：
                // 原来的写法是「点屏蔽 → 作废条目缓存 → loadPick(true) 用手里快照重算」，
                // 但作废这一步本身就把快照扔了，重算时 cached 已经是 null，
                // 只能退回真读一遍——屏蔽动作因此永远伴随一次全量读书。
                // 现在改成两边分工：设置那侧（addBlockedEntry / removeBlockedEntryAt）
                // 只推进版本号、保留快照（settingsEntryStale），不再把快照清空；
                // 这里负责用旧快照重算出一份「新设置下的结论」，落回缓存并把 stale 清掉。
                // 所以点屏蔽、取消屏蔽全程不发任何请求，也不再闪「正在读取」。
                let cached = settingsEntryCache;
                if (localOnly && !cached && settingsEntryStale && settingsEntryStale.all) {
                    cached = settingsEntryStale;
                }
                const res = (localOnly && cached)
                    ? computeSettingsEntries(cached.all, cached.usable, cached.bookNames)
                    : await collectSettingsEntries();
                if (seq !== pickLoadSeq) return;
                if (localOnly && cached) {
                    settingsEntryCache = res;
                    settingsEntryStale = null;
                    settingsEntryPending = null;
                }
                pickState.rows = res.list.slice();
                pickState.total = res.list.length;
                pickState.phase = 'ready';
            } catch (e) {
                if (seq !== pickLoadSeq) return;
                pickState.phase = 'error';
                pickState.err = (e && e.message) || String(e);
                // 2026-12-02 自审：原来是 debug()——调试模式默认关着，这条根本不会入日志，
                // 界面上只看到「读取失败」而日志里一个字没有，再点一次又因为设置缓存已经就绪而直接成功。
                // 改成 warn：它是可重试的降级，不拦主流程。
                warn(`统计可屏蔽条目数失败：${pickState.err}`);
            }
            renderPick();
        }

        // 手动添加：三个字段至少填一个
        const addRow = el('div', 'eo-row');
        const addName = el('input', 'eo-input');
        addName.placeholder = '备注名';
        addName.style.flex = '1';
        const addUid = el('input', 'eo-input');
        addUid.placeholder = 'uid';
        addUid.style.flex = '0 0 70px';
        addRow.appendChild(addName);
        addRow.appendChild(addUid);
        const btnAdd = el('button', 'eo-btn', '屏蔽');
        btnAdd.addEventListener('click', () => {
            const name = String(addName.value || '').trim();
            const uidRaw = String(addUid.value || '').trim();
            if (!name && !uidRaw) {
                warn('屏蔽条目至少要填备注名或 uid 之一，否则无从定位');
                return;
            }
            const item = {};
            if (name) item.name = name;
            if (uidRaw) {
                const n = Number(uidRaw);
                if (!Number.isFinite(n)) {
                    warn(`uid 要填数字，「${uidRaw}」认不了`);
                    return;
                }
                item.uid = n;
            }
            if (!addBlockedEntry(item)) {
                warn(`「${name || uidRaw}」已经在屏蔽列表里了`);
                return;
            }
            log(`已屏蔽「${name || uidRaw}」`);
            // 不整页重画：重画会把几个折叠块一起收起（2026-11-19 危晓）
            addName.value = '';
            addUid.value = '';
            // 跟列表里点「屏蔽」一样：只改设置，不重读世界书（2026-11-19 危晓）。
            // 手工填的那条本来就对不上具体条目，未匹配提示会照旧列出来。
            renderBlockedRows();
            refreshUnmatched();
            loadPick(true);
        });
        addRow.appendChild(btnAdd);
        blkDet.appendChild(addRow);

        // 2026-11-19：这次重画设置页的层号记下来——下面登记的重读入口只对当前这层页面有效。
        // 页面一重建，旧 DOM 里的刷新按钮就成孤儿，它再回调也认不出自己已经作废。
        const myPageGen = settingsPageGen;
        worldBookReload = () => {
            if (myPageGen !== settingsPageGen) return;
            loadPick();
            renderBlockedRows();
            refreshUnmatched();
        };
        // 2026-11-19 危晓定：屏蔽判据是「名字为主、uid 辅助」，
        // 首屏就把屏蔽列表画出来，不能等用户点开。
        renderBlockedRows();
        // 条目数要等真正读完才知道：这里把列表切到「读取中」，
        // 读完由 renderPick 一处统一写摘要与列表（2026-11-19 修：以前首屏没把结果写进列表）。
        loadPick();
        refreshUnmatched();
        // 2026-11-19：这两个函数提升成函数声明，沙箱里可以从函数外直接拿到；
        // 原来写成 const 箭头函数，测试抓整块函数时取不到，只能靠源码串断言。
        return { pickEmptyWhy, loadPick };
    }

    /**
     * 设置页一次性汇总「这次会读到的全部条目」（2026-11-19 一期修慢）。
     * 原来屏蔽段和「世界书条目」列表各读一遍五本书、各算一遍正文指纹——
     * 用户看到的就是两个「正在读取…」提示挂很久。
     * 现在共用这一次结果：书只读一遍，指纹改成点击时才算。
     *
     * 模块作用域：挂在 renderSetMemory 里的话，别处取不到，
     * 导出给排障入口时直接 ReferenceError（2026-11-19 踩过）。
     *
     * 返回 {list, all, unmatched}：
     *   list      能参与召回的条目（已滤掉技术排除项与已屏蔽项），按字数降序
     *   all       全量条目，只用来核对屏蔽项对不对得上
     *   matched   屏蔽项里能对上具体条目的（真条目上的备注名，不是用户填的三字段）
     *   unmatched 屏蔽项里一条都对不上的
     *
     * 屏蔽项必须拿全量原始条目核对：拿过滤后的 list 去核对，
     * 被屏蔽的条目本来就不在里面，永远答「找不到」（2026-11-19 修）。
     */
    /**
     * 屏蔽判据（2026-11-19 危晓定）：名字为主，uid 只在重名时当辅助。
     *   - 这个名字在本次读到的条目里只有一条 → 名字对上就算同一条；
     *   - 同名不止一条 → 再看 uid 是否相等；
     *   - 名字对不上 → 不算（哪怕 uid 相同：酒馆会重排 uid，uid 不能单独作数）。
     * 指纹不再参与判定。
     * 返回 { hit: Set<条目>, byName, byUid, ambiguous }；
     * ambiguous 是「同名多条但 uid 对不上」的屏蔽项，设置页要单独说出来，
     * 否则用户以为屏蔽挡住了，实际一条都没挡。
     */
    function matchBlockedEntries(blocked, allEntries) {
        const list = Array.isArray(blocked) ? blocked : [];
        const entries = Array.isArray(allEntries) ? allEntries : [];
        const byNameMap = new Map();
        for (const e of entries) {
            if (!e) continue;
            // 索引键取「备注名，没有就退回 comment」（2026-11-19 修：
            // 可屏蔽列表里的条目是另建的一份对象、名字补成「未命名条目 uid」，
            // 拿 e.name 建索引，屏蔽时按 comment 存的名字就一条也对不上，
            // 于是已屏蔽的条目读完后又会回到列表里）。两份都登记，按名字能对上就算同一条。
            const k = String(e.comment || e.name || '');
            if (!k) continue;
            if (!byNameMap.has(k)) byNameMap.set(k, []);
            byNameMap.get(k).push(e);
        }
        const hit = new Set();
        const ambiguous = [];
        let byName = 0;
        let byUid = 0;
        for (const b of list) {
            if (!b) continue;
            const name = String(b.name || '');
            const same = name ? (byNameMap.get(name) || []) : [];
            if (same.length === 1) {
                hit.add(same[0]);
                byName++;
                continue;
            }
            if (same.length > 1) {
                const one = same.find(e => b.uid != null && b.uid !== '' && String(e.uid) === String(b.uid));
                if (one) { hit.add(one); byUid++; }
                else ambiguous.push({ block: b, count: same.length });
            }
        }
        return { hit, byName, byUid, ambiguous };
    }
    /** 这一条是否被屏蔽（设置页用，判据与运行时同一套） */
    function isBlockedQuick(entry, sets) {
        if (!entry || !sets) return false;
        return sets.hit.has(entry);
    }
    /**
     * 这一条是否已经在屏蔽列表里（2026-11-19：出现过同一条被反复加进去）。
     * 判据跟屏蔽判定一致：名字相同算同一条；同名多条时再看 uid，
     * 好让「同名两条各屏蔽一条」不被判成重复。
     */
    function isAlreadyBlocked(blocked, item) {
        const list = Array.isArray(blocked) ? blocked : [];
        if (!item) return false;
        const name = String(item.name || '');
        if (!name) return false;
        const same = list.filter(b => b && String(b.name || '') === name);
        if (!same.length) return false;
        for (const b of same) {
            if (b.uid == null || b.uid === '' || item.uid == null || item.uid === '') return true;
            if (String(b.uid) === String(item.uid)) return true;
        }
        return false;
    }

    /**
     * 把一条屏蔽项加进列表，已经在里面的不再加第二次。
     * 2026-11-19 危晓：这里只写设置，不作废缓存、不触发重读世界书——
     * 屏蔽改的是「哪几条不要」，书里的条目一条没变，用手里的快照重新过滤就够。
     * 返回 true = 真加进去了，false = 本来就有。
     */
    function addBlockedEntry(item) {
        const wb = getSettings().worldbook;
        if (!Array.isArray(wb.blockedEntries)) wb.blockedEntries = [];
        if (isAlreadyBlocked(wb.blockedEntries, item)) return false;
        wb.blockedEntries.push(item);
        // 作废条目快照：屏蔽列表变了，同一份读回来的条目要重新算（不重新读书）。
        invalidateSettingsEntries();
        saveSettings();
        return true;
    }
    /** 按下标删一条屏蔽项：同样只写设置，不碰缓存。返回删掉的那条（没有就 null）。 */
    function removeBlockedEntryAt(idx) {
        const wb = getSettings().worldbook;
        if (!Array.isArray(wb.blockedEntries)) wb.blockedEntries = [];
        if (idx < 0 || idx >= wb.blockedEntries.length) return null;
        const gone = wb.blockedEntries.splice(idx, 1)[0];
        // 同上：屏蔽列表变了，快照要重算。
        invalidateSettingsEntries();
        saveSettings();
        return gone || null;
    }
    /**
     * 按对象删屏蔽项（2026-11-20 修）：调用方原来传的是 list.indexOf(b)，
     * 但 list 是「可屏蔽条目」那份（已排序、已过滤），屏蔽项在另一个数组里，
     * 下标对不上就会删错条目、甚至删成 undefined——取消屏蔽时抛
     * Cannot read properties of undefined (reading filter)，就是屏蔽列表里被塞进了 undefined。
     * 现在按对象身份删，认不出就不动，宁可让用户再点一次。
     */
    function removeBlockedEntry(block) {
        const wb = getSettings().worldbook;
        if (!Array.isArray(wb.blockedEntries)) wb.blockedEntries = [];
        const at = wb.blockedEntries.indexOf(block);
        if (at < 0) return null;
        const gone = wb.blockedEntries.splice(at, 1)[0];
        invalidateSettingsEntries();
        saveSettings();
        return gone || null;
    }
    /**
     * 设置页的层号：每重建一次设置页 +1。
     * 屏蔽段挂在这层页面上，页面一重建，旧 DOM 里绑着的刷新按钮就成了孤儿；
     * 它回调时先比层号，对不上就什么都不做，免得往已经扔掉的面板上写。
     */
    let settingsPageGen = 0;
    /** 屏蔽段每次挂载时登记自己的重读入口；重新挂载会覆盖，页面不在时保持旧值也无害。 */
    let worldBookReload = null;
    /**
     * 重新读一遍世界书：作废世界书缓存与条目快照，再让挂载着的屏蔽段重取一次。
     * 读世界书只剩这三个时机：用户手点「刷新」、本扩展写完书、换对话或换角色。
     * 点屏蔽 / 取消屏蔽不在此列（2026-11-19 危晓）。
     */
    function reloadWorldBookEntries(reason) {
        clearWorldBookCache();
        invalidateSettingsEntries();
        // 2026-11-20：这条路径是真·书变了（刷新、写书后、换对话换角色），
        // 旧快照里的条目已经不能再用，必须扔掉，否则会用旧书的条目重算出错误结论。
        settingsEntryStale = null;
        if (!worldBookReload) return false;
        try {
            worldBookReload();
            return true;
        } catch (e) {
            warn(`重读世界书失败（${reason || '未说明'}）：${(e && e.message) || e}`);
            worldBookReload = null;
            return false;
        }
    }
    let settingsEntryCache = null;
    // 缓存版本号与「正在飞的那次读」（2026-11-19 赫尔墨斯审查结论）：
    // 冷启动时首屏、屏蔽列表补字数、未匹配核对三路同时穿透缓存，每路都从零读一遍书；
    // 旧的那次读得慢，晚完成时会把「屏蔽之前」的结论写回缓存，于是已屏蔽的条目又出现在可屏蔽列表里。
    // 这里做两件事：并发的那几次合并成同一次读；任何写操作（屏蔽、取消屏蔽、刷新书）把 seq 推进一格，
    // seq 对不上的那次读完成后直接丢弃，不许回写。
    let settingsEntrySeq = 0;
    let settingsEntryPending = null;
    // 2026-11-20：屏蔽列表变动时留下的旧快照。条目没变，只是屏蔽项变了，
    // 这份快照够重算新结论，loadPick(true) 用完就清。见 invalidateSettingsEntries。
    let settingsEntryStale = null;
    /** 作废设置页的条目缓存：下一次取数重新读书，正在飞的那次读也不再回写。 */
    function invalidateSettingsEntriesImpl() {
        settingsEntrySeq++;
        // 2026-11-20 修（危晓：点了屏蔽还是重新读取）：条目本身没变，变的只是屏蔽列表。
        // 作废时把旧快照挪进 settingsEntryStale 交给 loadPick(true) 重算，
        // 缓存位置仍清空（谁都拿不到过期结论），但数据不扔，屏蔽全程不用读书。
        // 注意：settingsEntryPending 保留，首屏没读完就点屏蔽时新一轮等它，不并发重读。
        if (settingsEntryCache) settingsEntryStale = settingsEntryCache;
        settingsEntryCache = null;
    }
    /**
     * 按屏蔽项找出它指向的条目的正文（2026-11-19 危晓：已屏蔽条目也要能展开看内容）。
     * 判据跟匹配同一套：先按原始备注名，再退回带前缀的显示名，最后才看 uid；
     * uid 只用来「认得出是哪一条」，重排过的 uid 会把不相干的条目认成同一条。
     * 认不上返回 null，由调用方自己写解释。
     */
    function pullBlockedText(block, all) {
        if (!block) return null;
        const name = String(block.name || '');
        let hit = null;
        if (name) {
            hit = all.find(r => String(r.comment || '') === name) || null;
            if (!hit) hit = all.find(r => String(r.name) === name) || null;
        }
        if (!hit && block.uid != null && block.uid !== '') {
            hit = all.find(r => String(r.uid) === String(block.uid)) || null;
        }
        return hit || null;
    }
    /**
     * 内存里最近一次读到的条目快照（冷启动还没读过时是 null）。
     * 「已屏蔽条目」展开看正文、「未匹配项核对」这些只需要条目本身、跟屏蔽设置无关的地方，
     * 直接用它，别再去 collectSettingsEntries 要一份（2026-11-20 危晓：取消屏蔽不许重新读取）。
     */
    function peekEntriesSnapshot() {
        if (settingsEntryCache) return settingsEntryCache;
        if (settingsEntryStale) return settingsEntryStale;
        return null;
    }
    /** 取条目原文的全量清单：有快照用快照，没快照才真读一次。 */
    async function entriesForLookup() {
        const snap = peekEntriesSnapshot();
        if (snap && Array.isArray(snap.all)) return snap.all;
        const res = await collectSettingsEntries();
        return (res && res.all) || [];
    }
    async function collectSettingsEntries() {
        if (settingsEntryCache) return settingsEntryCache;
        // 2026-11-20 修：屏蔽 / 取消屏蔽会先作废缓存再取数，若首屏那次读还没回来，
        // 这里就没有任何「正在飞的那次」可等，直接又发起一整轮读书——
        // 用户等好几秒，而且中间状态容易出错。现在改成：作废时保留那次读的 promise，
        // 新一轮先等它，再基于它重算（设置变了，所以拿到了也不直接当缓存使，重算交给上层）。
        if (settingsEntryPending && settingsEntryPending.promise) {
            try {
                await settingsEntryPending.promise;
            } catch (e) { /* 那一次自己会处理失败，这里只是别并发再读一遍 */ }
            if (settingsEntryCache) return settingsEntryCache;
        }
        // 2026-11-19 赫尔墨斯审查结论之一：并发的那几路本该合并成同一次读。
        // 冷启动时首屏、屏蔽列表补字数、未匹配核对三处同时要数，各自从零读书；
        // 旧的那次读得慢，晚完成时还会把「屏蔽之前」的结论写回缓存，
        // 于是已屏蔽的条目又出现在可屏蔽列表里。这里用 seq 判定：读的过程中有人写过就丢弃。
        const mySeq = settingsEntrySeq;
        if (settingsEntryPending && settingsEntryPending.seq === mySeq) {
            return settingsEntryPending.promise;
        }
        const pending = { seq: mySeq, promise: null };
        pending.promise = (async () => {
            const res = await buildSettingsEntries();
            if (mySeq !== settingsEntrySeq) {
                if (settingsEntryPending === pending) settingsEntryPending = null;
                throw new Error('条目缓存已被更新，这次读取作废');
            }
            if (settingsEntryPending === pending) settingsEntryPending = null;
            settingsEntryCache = res;
            return res;
        })();
        pending.promise.catch(() => {
            if (settingsEntryPending === pending) settingsEntryPending = null;
        });
        settingsEntryPending = pending;
        return pending.promise;
    }
    /** 真正跑一趟：读书、分类、对屏蔽；写入缓存由 collectSettingsEntries 负责。 */
    async function buildSettingsEntries() {
        // 读、分类这一段不变；算列表与配对的部分抽到 computeSettingsEntries，
        // 屏蔽 / 取消屏蔽时能拿同一份快照直接重算，不必再读一遍世界书（2026-11-19 危晓）。
        const usable = [];
        const all = [];
        // 2026-11-20 修：这一段原来直接用 names，但 names 只活在 collectSettingsEntries 里，
        // 拆成独立函数后 ReferenceError: names is not defined，整段读取失败（设置页显示「读取条目失败」）。
        const books = await collectWorldBooks();
        const names = books.map(b => b.name);
        // 2026-11-19 危晓定：五本书并发读。原来是 for + await 一趟一趟等，
        // 总耗时是各本相加；跨链路（手机、工位走 ssh 隧道）时每次往返都要几百毫秒，
        // 并发之后只剩最慢的那一本。单本的解析顺序不变，写完仍是按 names 的顺序入列。
        const datas = await Promise.all(names.map(name => (async () => {
            try {
                return { name, data: await readWorldBook(name) };
            } catch (e) {
                warn('设置页读取世界书「' + name + '」失败，跳过：' + ((e && e.message) || e));
                return null;
            }
        })()));
        for (const item of datas) {
            if (!item) continue;
            const name = item.name;
            const data = item.data;
            const entries = (data && data.entries) || {};
            for (const uid of Object.keys(entries)) {
                const raw = entries[uid];
                if (!raw) continue;
                const w = toWorkEntry(name, uid, raw);
                all.push(w);
                // 事件自己写进去的条目不用屏蔽，技术排除项也不必列——它们本来就带不进来
                if (shouldIncludeWorldEntry(raw) || shouldIncludeTriggeredEntry(raw)) {
                    usable.push(w);
                }
            }
        }
        // 2026-11-19：读完这一份就交给下面那段纯计算；
        // 点屏蔽、取消屏蔽只是换了一份屏蔽列表，同一份条目快照能直接算出新的结果。
        return computeSettingsEntries(all, usable, names);
    }
    /**
     * 读回来的条目快照 + 当前的屏蔽设置 → 列表、配对、记账。
     * 纯计算，不读书也不发请求：点屏蔽、点取消屏蔽都走这条（2026-11-19 危晓）。
     * 正文与字数在 toWorkEntry 里就算好了，这里只按名字与 uid 决定藏哪几条。
     */
    function computeSettingsEntries(all, usable, names) {
        // 2026-11-22 兜底：任何调用方漏传 usable 时退化成「把全量当可选」，
        // 最坏是多列几条本该排除的条目，不会让整块列表塌成「读取失败」。
        const allList = Array.isArray(all) ? all : [];
        const usableList = Array.isArray(usable) ? usable : allList;
        const blocked = getSettings().worldbook.blockedEntries || [];
        const sets = matchBlockedEntries(blocked, allList);
        // 二次兜底（2026-11-19 修）：matchBlockedEntries 只认「名字唯一命中」，
        // 同名多条又要 uid 也对得上。可屏蔽列表要的是「凡是屏蔽项指向的条目都不该出现」，
        // 判据可以放宽到名字——名字撞上几条就把那几条一起藏起来，
        // 宁可少列两条，也好过让用户看见自己刚屏蔽的条目又躺在列表里。
        const blockedNames = new Set();
        for (const b of blocked) {
            if (!b) continue;
            const n = String(b.name || '');
            if (n) blockedNames.add(n);
        }
        const isHidden = (r) => sets.hit.has(r) || blockedNames.has(String(r.comment || r.name || ''));
        const list = usableList
            .filter(r => !isHidden(r))
            .sort((a, b) => b.length - a.length);
        // 能对上的给回真条目里的备注名；判据跟屏蔽判定同一套，不再看指纹。
        // 2026-11-19 修：原来这里把 r 用到了 find 回调外面，ReferenceError: r is not defined，
        // 整段 collectSettingsEntries 抛错，首屏条目数永远空、列表永远画不出来。
        const matched = [];
        const unmatched = [];
        for (const b of blocked) {
            if (!b) continue;
            const name = String(b.name || '');
            let hit = null;
            if (name) {
                // 先按原始备注名比（屏蔽时存的就是原文），再退回带前缀的显示名
                hit = allList.find(r => String(r.comment || '') === name) || null;
                if (!hit) hit = allList.find(r => String(r.name) === name) || null;
            }
            // 名字一条都对不上时，退回 uid 只用来「认得出是哪一条」，
            // 但它不算命中——重排过的 uid 会把不相干的条目认成同一条。
            if (!hit && b.uid != null && b.uid !== '') {
                hit = allList.find(r => String(r.uid) === String(b.uid)) || null;
            }
            if (hit) matched.push({ block: b, entry: hit });
            else unmatched.push(b);
        }
        // 2026-11-19：空列表要说清是哪一种空——书没配上 / 读回来了没有能带的 / 全被屏蔽了。
        // 2026-11-22 修（危晓：取消屏蔽报 Cannot read properties of undefined (reading 'filter')）：
        // 这份 result 就是缓存本体，loadPick(true) / refreshUnmatched / 补字数三处都拿
        // snap.usable 回喂给本函数。上一版这里漏了 usable 字段（只有 usableTotal），
        // 于是第一次本地重算就传入 undefined，usable.filter 直接抛。
        // usable 必须存「过滤前」的那份原始清单，重算才能把取消屏蔽的条目放回来。
        const result = {
            list,
            all: allList,
            usable: usableList,
            matched,
            unmatched,
            ambiguous: sets.ambiguous, byName: sets.byName, byUid: sets.byUid,
            bookNames: names,
            usableTotal: usableList.length,
            hiddenTotal: usableList.length - list.length,
        };
        return result;
    }
    /** 设置页：盘点模式与自动盘点的楼层阈值 */
    function renderSetTrack(page, s) {
        const trSec = el('div', 'eo-sec eo-sec-inline');
        // 屏幕文案与代码里的段名统一成「盘点模式」（2026-11-19 危晓：舍弃「打勾」这个说法）
        trSec.appendChild(el('span', null, '盘点模式'));
        attachHelp(trSec, '决定盘点时由谁判断节点是否达成，以及判断到何种程度。');
        page.appendChild(trSec);
        const trRow = el('div', 'eo-row');
        const trSel = el('select', 'eo-sel');
        markKey(trSel, 'set.trackerMode');
        for (const [k, label] of Object.entries(TRACKER_MODES)) {
            const o = el('option', null, label);
            o.value = k;
            trSel.appendChild(o);
        }
        trSel.value = s.tracker.mode;
        trSel.addEventListener('change', () => {
            getSettings().tracker.mode = trSel.value;
            saveSettings();
            log(`盘点模式已切换为「${TRACKER_MODES[trSel.value] || trSel.value}」`);
            repaintPage();
        });
        trRow.appendChild(trSel);
        page.appendChild(trRow);

        // 三档各占一行，换行显示，避免糊成一段
        const modeLines = {
            auto: '自动：盘点后由模型判断节点是否达成，达成即计入，无需人工处理；如需累计楼层后自动盘点，请在「自动盘点」中设定间隔。判断有误可对节点点「撤销」，撤销后的节点不再被自动计入。',
            semi: '半自动：盘点后模型仅给出建议，列于盘点页顶部「待确认的建议」，节点标记为 ◐。点「确认」方才计入，点「忽略」则不计入；适用于保留最终判定权、又不愿逐条比对大纲的场景。',
            manual: '手动：模型不参与判断，节点全部由人工勾选。适用于希望严格按自身理解记录进度的场景。',
        };
        const modeList = el('div', 'eo-modes');
        for (const k of ['auto', 'semi', 'manual']) {
            // 三档只做说明，不标「当前」：上面那个下拉框已经写着当前选的是哪档，
            // 再在说明里标一次等于同一件事说两遍（2026-11-01 危晓要求删掉）
            const item = el('div', 'eo-mode');
            const tag = el('span', 'eo-mode-tag', TRACKER_MODES[k]);
            item.appendChild(tag);
            item.appendChild(el('span', null, modeLines[k].replace(TRACKER_MODES[k] + '：', '')));
            modeList.appendChild(item);
        }
        page.appendChild(modeList);

        page.appendChild(el('div', 'eo-hint',
            '无论哪一档，已触发的节点都会写进世界书条目，供模型下一轮参考。'));

        // --- shujuku 诊断已上移到「记忆来源」子项（见上） ---

    }

    /**
     * 设置页：自动盘点（2026-11-04 从「盘点模式与自动盘点」里拆出来）。
     * 2026-11-19 危晓：这一整组只在盘点模式为「自动」时才展示，其他模式直接隐藏——
     * 别的模式下自动盘点本来就不跑，摆出来只会让人以为设了会生效。
     */
    function renderSetAuto(page, s) {
        // 盘点模式不是自动时，自动盘点这条链路本身不成立，整组不渲染
        const mode = String((s.tracker || {}).mode || 'auto');
        if (mode !== 'auto') return;

        const auSec = el('div', 'eo-sec eo-sec-inline');
        auSec.appendChild(el('span', null, '自动盘点'));
        attachHelp(auSec, '每收到一条新回复后检查一次，累计达到设定楼层数后自动执行盘点。'
            + '填 0 表示关闭自动盘点，仅在手动点「开始盘点」时执行。');
        page.appendChild(auSec);

        const sub = el('div', 'eo-sub');
        sub.appendChild(el('div', 'eo-sub-title', '└ 自动检测间隔'));
        const afRow = el('div', 'eo-row');
        afRow.appendChild(el('label', null, '每'));
        const afIn = el('input', 'eo-input');
        markKey(afIn, 'set.autoEvery');
        afIn.type = 'number';
        afIn.min = '0';
        afIn.max = String(AUTO_EVERY_MAX);
        afIn.value = String(s.tracker.autoEveryFloors);
        afIn.style.width = '76px';
        afIn.addEventListener('change', () => {
            // 0 单独放行（关闭自动盘点），其余夹到 1..200
            const v = clampAutoEvery(afIn.value, true);
            afIn.value = String(v);
            getSettings().tracker.autoEveryFloors = v;
            saveSettings();
            repaintPage();
        });
        afRow.appendChild(afIn);
        afRow.appendChild(el('span', 'eo-hint', '层楼自动盘点一次'));
        // 奇数提示（2026-11-04）：切转述模式时这个数要折半再翻倍，奇数折半会四舍五入掉 1，
        // 来回切一次就对不上了（15→8→16）。建议偶数，漂移就没了
        const everyVal = Number(s.tracker.autoEveryFloors) || 0;
        if (everyVal > 0 && everyVal % 2 !== 0) {
            afRow.appendChild(el('span', 'eo-hint eo-hint-note', '建议填偶数'));
        }
        sub.appendChild(afRow);

        if (getCurrentEvent()) {
            const cur = countFloors();
            const narration = !!(s.memory && s.memory.narrationMode);
            // 这里也要跟 shouldAutoInventory 一样判模式：口径不同时这个数没有可比性，
            // 直接显示「已过多少层」会得到一个负数或虚高的数，用户看着莫名其妙
            const modeChanged = !!getCurrentEvent().floorBaseNarration !== narration;
            const base = Number(getCurrentEvent().floorBase);
            const since = (Number.isFinite(base) && !modeChanged) ? Math.max(0, cur - base) : 0;
            const every = Math.max(0, Number(s.tracker.autoEveryFloors) || 0);
            const unit = narration ? '层 AI 楼' : '层';
            const line = el('div', 'eo-hint',
                every > 0
                    ? `当前对话共 ${cur} ${unit}，距上次盘点已过 ${since} ${unit}，`
                    + `还差 ${Math.max(0, every - since)} ${unit}触发下一次自动盘点。`
                    // 基线口径换了，这里从 0 重新算，正好跟 shouldAutoInventory 的实际行为对上
                    + (modeChanged ? '（刚切换过转述模式，计数从此刻重新开始）' : '')
                    : `当前对话共 ${cur} ${unit}。填 0 表示关闭自动盘点，仅在手动点「开始盘点」时执行。`);
            sub.appendChild(line);
        }
        // 2026-11-19 精简：只留两件用户真要知道的事——楼层怎么数、这个数会不会被折算
        sub.appendChild(el('div', 'eo-hint',
            '楼层口径跟转述模式走：转述模式只数 AI 楼，非转述模式算玩家楼加 AI 楼，系统消息不算。'
            + '切换转述模式时间隔会自动折算，所以建议填偶数。'));

        // 手动触发一次
        const afBtn = el('button', 'eo-btn eo-primary', '现在盘点一次');
        afBtn.addEventListener('click', async () => {
            try {
                afBtn.disabled = true;
                afBtn.textContent = '盘点中…';
                await runInventory();
                repaintPage();
            } catch (e) {
                afBtn.disabled = false;
                afBtn.textContent = '现在盘点一次';
                toast('盘点失败：' + (e && e.message || e), { bad: true });
            }
        });
        const afRow2 = el('div', 'eo-row');
        afRow2.appendChild(afBtn);
        sub.appendChild(afRow2);
        page.appendChild(sub);
    }

    /** 设置页：事件类型自定义（2026-11-04） */
    function renderSetTypes(page, s) {
        const main0 = (s.preset && Array.isArray(s.preset.mainTypes)) ? s.preset.mainTypes : [];
        const sub0 = (s.preset && Array.isArray(s.preset.subTypes)) ? s.preset.subTypes : [];
        // 折叠条上标出当前用的是自定义还是内置，省得展开才知道改没改过
        const sumHint = (main0.length || sub0.length)
            ? `自定义 主 ${main0.length || '内置'} / 次 ${sub0.length || '内置'}`
            : '内置默认';
        const box = appendCollapsibleSection(page, 'types', '事件类型', sumHint);
        box.appendChild(el('div', 'eo-hint',
            '生成页「事件类型」里可选的主类型与次类型。一行一个，按这里写的顺序出现。'
            + '留空则用内置默认：主类型 '
            + EVENT_MAIN_TYPES.join(' / ')
            + '；次类型 '
            + EVENT_SUB_TYPES.join(' / ')
            + '。内置那套里已经有 NSFW。'
            + '在生成页点「＋自定义」也能直接加，加完会回到这里。'));

        const makeBox = (title, key, defaults, previewFn) => {
            box.appendChild(el('div', 'eo-sub-title', '└ ' + title));
            const ta = el('textarea', 'eo-input eo-textarea');
            ta.rows = key === 'mainTypes' ? 5 : 7;
            ta.placeholder = '每行一个。例如：\n' + defaults.slice(0, 3).join('\n');
            const custom = (s.preset && Array.isArray(s.preset[key])) ? s.preset[key] : [];
            ta.value = custom.join('\n');
            box.appendChild(ta);

            const row = el('div', 'eo-row');
            const btnSave = el('button', 'eo-btn eo-primary', '保存');
            const btnFill = el('button', 'eo-btn', '填入内置默认');
            const btnReset = el('button', 'eo-btn', '恢复默认');
            btnFill.type = 'button';
            btnFill.addEventListener('click', () => {
                ta.value = defaults.join('\n');
                out.className = 'eo-hint';
                out.textContent = '已填入内置默认值，修改后请点「保存」。';
            });
            const out = el('div', 'eo-hint');
            btnSave.addEventListener('click', () => {
                const list = String(ta.value || '').split('\n').map(x => x.trim()).filter(Boolean);
                const seen = new Set();
                const clean = [];
                for (const x of list) { if (!seen.has(x)) { seen.add(x); clean.push(x); } }
                const st = getSettings();
                st.preset[key] = clean;
                saveSettings();
                out.className = 'eo-ok';
                out.textContent = clean.length
                    ? `已保存 ${clean.length} 个：${clean.join(' / ')}`
                    : '已清空，将使用内置默认';
                log(`${title}已更新：${clean.length ? clean.join(' / ') : '（恢复默认）'}`);
                if (previewFn) previewFn();
            });
            btnReset.addEventListener('click', () => {
                ta.value = '';
                const st = getSettings();
                st.preset[key] = [];
                saveSettings();
                out.className = 'eo-ok';
                out.textContent = '已恢复默认：' + defaults.join(' / ');
                log(`${title}已恢复默认`);
                if (previewFn) previewFn();
            });
            row.appendChild(btnSave);
            row.appendChild(btnFill);
            row.appendChild(btnReset);
            box.appendChild(row);
            box.appendChild(out);
        };

        makeBox('主类型', 'mainTypes', EVENT_MAIN_TYPES);
        makeBox('次类型', 'subTypes', EVENT_SUB_TYPES);

        // ---- M7（2026-11-07）：自定义类型用哪套骨架 ----
        // 在主类型列表里手打过名字的用户，这里能把那个名字挂到某个内置类型的骨架上。
        // 不挂就一律套「其他」通用骨架（复用「其他」的六个字段：目标/障碍/资源/变数/失败代价/相关方）。
        box.appendChild(el('div', 'eo-sub-title', '└ 自定义类型用哪套骨架'));
        box.appendChild(el('div', 'eo-hint',
            '自定义类型名（不属于上方内置类型者）默认按「其他」的通用骨架生成——'
            + '六个字段：目标、障碍、资源、变数、失败代价、相关方。'
            + '若希望按某个内置类型生成（例如「盗墓」沿用探险探索的字段），请在下方添加一条映射。'
            + '没配的不影响，仍然走通用骨架。'));
        const mapBox = el('div', 'eo-map-list');
        const renderMapRows = () => {
            mapBox.innerHTML = '';
            const st = getSettings();
            const map = (st.preset && st.preset.customSkeletonMap) || {};
            const entries = Object.entries(map);
            if (!entries.length) {
                mapBox.appendChild(el('div', 'eo-hint', '（还没有配置任何映射）'));
            }
            for (const [from, to] of entries) {
                const row = el('div', 'eo-row');
                row.appendChild(el('span', 'eo-map-from', from));
                row.appendChild(el('span', 'eo-hint', ' → '));
                row.appendChild(el('span', 'eo-map-to', to || '（未配，走通用骨架）'));
                const btnDel = el('button', 'eo-btn', '删除');
                btnDel.type = 'button';
                btnDel.addEventListener('click', () => {
                    const s2 = getSettings();
                    if (s2.preset && s2.preset.customSkeletonMap) {
                        delete s2.preset.customSkeletonMap[from];
                        saveSettings();
                        log('已删除骨架映射：' + from);
                        renderMapRows();
                    }
                });
                row.appendChild(btnDel);
                mapBox.appendChild(row);
            }
        };
        renderMapRows();
        box.appendChild(mapBox);

        // 新增一行：输入自定义类型名 + 选一个内置骨架
        const addRow = el('div', 'eo-row');
        const inName = el('input', 'eo-input');
        inName.type = 'text';
        inName.placeholder = '自定义类型名，如 盗墓';
        addRow.appendChild(inName);
        const selSkel = el('select', 'eo-input');
        for (const t of EVENT_MAIN_TYPES) {
            const o = el('option', null, t);
            o.value = t;
            selSkel.appendChild(o);
        }
        // 默认选中「其他」——它就是「不配置」时的行为，放第一个不会让人误以为必须选
        selSkel.value = '其他';
        addRow.appendChild(selSkel);
        const btnAdd = el('button', 'eo-btn eo-primary', '添加映射');
        btnAdd.type = 'button';
        const addOut = el('div', 'eo-hint');
        btnAdd.addEventListener('click', () => {
            const from = String(inName.value || '').trim();
            const to = String(selSkel.value || '').trim();
            if (!from) {
                addOut.className = 'eo-err';
                addOut.textContent = '请先填自定义类型名。';
                return;
            }
            if (EVENT_MAIN_TYPES.includes(from)) {
                addOut.className = 'eo-err';
                addOut.textContent = `「${from}」是内置类型，不需要配映射——内置类型永远用它自己的骨架。`;
                return;
            }
            const st = getSettings();
            if (!st.preset) st.preset = {};
            if (!st.preset.customSkeletonMap) st.preset.customSkeletonMap = {};
            st.preset.customSkeletonMap[from] = to;
            saveSettings();
            inName.value = '';
            addOut.className = 'eo-ok';
            addOut.textContent = `已保存：「${from}」→ ${to}`;
            log(`骨架映射已保存：${from} → ${to}`);
            renderMapRows();
        });
        addRow.appendChild(btnAdd);
        box.appendChild(addRow);
        box.appendChild(addOut);
    }

    /**
     * 设置页：事件参数的自定义选项（2026-11-04 危晓要求）。
     * 他在生成页手打的话是一次性的；要反复用同一句，就在这里预存。
     * 存进 preset.customOptions[key] = ['一句', '两句']，
     * 生成页对应那一项的下拉里就会多出这几项，排在「＋ 自定义…」之前。
     */
    function renderSetPrefOptions(page, s) {
        const box = appendCollapsibleSection(page, 'prefOptions', '参数自定义项', '预存手写取值');
        box.appendChild(el('div', 'eo-hint',
            '这里填的是「以后经常要用到、想让它直接出现在下拉里」的说法。'
            + '仅本次更换写法无需在此设置——生成页各参数下拉列表均含「＋ 自定义…」。'
            + '预存值按类型分开：在经营周期预存的说法不会出现在案件推理的下拉里。'));

        // 2026-11-15（需求-事件参数按类型归属 §7.4）：预存值改成按类型存。
        // 老存档是扁平的 customOptions[key] = [...]，在这里一次性搬到
        // 「用到该键的每个类型」名下，然后置 customOptionsByType，之后永不再读旧结构。
        const storeRoot = () => {
            const st = getSettings();
            if (!st.preset || typeof st.preset !== 'object') st.preset = {};
            if (!st.preset.customOptions || typeof st.preset.customOptions !== 'object'
                || Array.isArray(st.preset.customOptions)) {
                st.preset.customOptions = {};
            }
            return st.preset.customOptions;
        };
        if (!s.customOptionsByType) {
            const root = storeRoot();
            const legacy = Object.keys(root).filter(k => Array.isArray(root[k]));
            if (legacy.length) {
                for (const t of EVENT_MAIN_TYPES) {
                    const keys = prefsForType(t).map(g => g.key);
                    for (const k of legacy) {
                        if (!keys.includes(k)) continue;
                        if (!root[t] || typeof root[t] !== 'object' || Array.isArray(root[t])) root[t] = {};
                        if (!root[t][k]) root[t][k] = root[k].slice();
                    }
                }
                for (const k of legacy) delete root[k];
                log(`预存取值迁移到按类型存：${legacy.length} 个键（只做一次）`);
            }
            s.customOptionsByType = true;
            saveSettings();
        }

        let curType = String((s.preset && s.preset.lastCustomType) || '').trim();
        if (!EVENT_MAIN_TYPES.includes(curType)) curType = EVENT_TYPE_DEFAULT;
        const bucket = () => {
            const root = storeRoot();
            if (!root[curType] || typeof root[curType] !== 'object' || Array.isArray(root[curType])) root[curType] = {};
            return root[curType];
        };

        const head = el('div', 'eo-row');
        const body = el('div');
        const countHint = el('span', 'eo-hint');

        const paint = () => {
            body.textContent = '';
            const defs = prefsForType(curType);
            const filled = defs.filter(g => {
                const b = bucket();
                return Array.isArray(b[g.key]) && b[g.key].length;
            });
            countHint.textContent = '已预存 ' + filled.length + ' 条';

            if (!filled.length) {
                body.appendChild(el('div', 'eo-hint',
                    '这一类还没预存过说法。生成页每一项的下拉里也能当场打，这里只放以后要反复用的。'));
            }

            for (const g of filled) {
                const sub = el('div', 'eo-row eo-prefopt-row');
                // 用该类型定义里的 label：经营周期显示「经营节奏」，不是「节奏结构」
                const lab = el('label', null, g.label);
                lab.style.minWidth = '130px';
                sub.appendChild(lab);

                const ta = el('textarea', 'eo-input eo-textarea');
                ta.rows = 2;
                ta.placeholder = '一行一条，例如：只留一处能要人命的地方';
                ta.value = (bucket()[g.key] || []).join('\n');
                ta.style.flex = '1';
                sub.appendChild(ta);

                const commit = () => {
                    const list = String(ta.value || '').split('\n').map(x => x.trim()).filter(Boolean);
                    const seen = new Set();
                    const clean = [];
                    for (const x of list) { if (!seen.has(x)) { seen.add(x); clean.push(x); } }
                    const b = bucket();
                    if (clean.length) b[g.key] = clean;
                    else delete b[g.key];
                    saveSettings();
                    countHint.textContent = '已预存 ' + prefsForType(curType).filter(x => {
                        const bb = bucket();
                        return Array.isArray(bb[x.key]) && bb[x.key].length;
                    }).length + ' 条';
                };
                let timer = null;
                ta.addEventListener('input', () => {
                    if (timer) clearTimeout(timer);
                    timer = setTimeout(commit, 600);
                });

                const btn = el('button', 'eo-btn', '清空');
                btn.type = 'button';
                btn.addEventListener('click', () => { ta.value = ''; commit(); paint(); });
                sub.appendChild(btn);
                body.appendChild(sub);
            }

            // 添加器：只列这一类里还没有预存值的参数
            const b = bucket();
            const rest = defs.filter(g => !(Array.isArray(b[g.key]) && b[g.key].length));
            if (rest.length) {
                const addRow = el('div', 'eo-row eo-prefopt-row');
                addRow.appendChild(el('label', null, '加一条'));
                for (const g of rest) {
                    const b2 = el('button', 'eo-btn', '＋ ' + g.label);
                    b2.type = 'button';
                    b2.addEventListener('click', () => {
                        const bb = bucket();
                        bb[g.key] = [''];
                        saveSettings();
                        paint();
                    });
                    addRow.appendChild(b2);
                }
                body.appendChild(addRow);
            }
        };

        makeSelect(head, '类型', EVENT_MAIN_TYPES.map(t => ({ value: t, label: t })), curType, (v) => {
            curType = v;
            const st = getSettings();
            if (!st.preset) st.preset = {};
            st.preset.lastCustomType = v;
            saveSettings();
            paint();
        }, '预存值按类型分开，换类型只看这一类。');
        head.appendChild(countHint);
        box.appendChild(head);
        box.appendChild(body);
        paint();
    }

    /** 设置页：历史事件保留数量 */
    function renderSetRetention(page, s) {
        const retSec = el('div', 'eo-sec eo-sec-inline');
        retSec.appendChild(el('span', null, '历史保留'));
        attachHelp(retSec, '事件完结或废弃后，事件卡转入历史并保留在此处。两个数字分别是两类历史各自的保留条数：超出上限时按结束时间由早到晚删除。进行中的事件不在清理范围内。');
        page.appendChild(retSec);
        const retRow = el('div', 'eo-row');
        retRow.appendChild(el('label', null, '完结'));
        const inDone = el('input', 'eo-input');
        markKey(inDone, 'set.retainDone');
        inDone.type = 'number';
        inDone.min = '1';
        inDone.max = '100';
        inDone.value = String(s.retention.completed);
        inDone.style.width = '76px';
        inDone.addEventListener('change', () => {
            const v = Math.max(1, Math.min(100, Number(inDone.value) || 20));
            inDone.value = String(v);
            getSettings().retention.completed = v;
            saveSettings();
        });
        retRow.appendChild(inDone);
        retRow.appendChild(el('span', 'eo-hint', '废弃'));
        const inAban = el('input', 'eo-input');
        markKey(inAban, 'set.retainAbandoned');
        inAban.type = 'number';
        inAban.min = '1';
        inAban.max = '50';
        inAban.value = String(s.retention.abandoned);
        inAban.style.width = '76px';
        inAban.addEventListener('change', () => {
            const v = Math.max(1, Math.min(50, Number(inAban.value) || 3));
            inAban.value = String(v);
            getSettings().retention.abandoned = v;
            saveSettings();
        });
        retRow.appendChild(inAban);
        page.appendChild(retRow);

        // --- 待选上限（2026-11-10 危晓定）---
        // 单事件与链各算各的，默认都是 5。改完立刻生效，不用重开面板。
        const capSec = el('div', 'eo-sec eo-sec-inline');
        capSec.appendChild(el('span', null, '待选上限'));
        page.appendChild(capSec);
        const capRow = el('div', 'eo-row');
        const mkCapInput = (key, label) => {
            capRow.appendChild(el('label', null, label));
            const inp = el('input', 'eo-input');
            inp.type = 'number';
            inp.min = String(DRAFT_CAP_MIN);
            inp.max = String(DRAFT_CAP_MAX);
            inp.value = String(draftCap(key === 'draftCapChain' ? 'chain' : 'single'));
            inp.style.width = '76px';
            inp.addEventListener('change', () => {
                let v = Math.floor(Number(inp.value));
                if (!Number.isFinite(v)) v = key === 'draftCapChain' ? MAX_CHAIN_DRAFTS_DEFAULT : MAX_DRAFTS_DEFAULT;
                v = Math.max(DRAFT_CAP_MIN, Math.min(DRAFT_CAP_MAX, v));
                inp.value = String(v);
                getSettings()[key] = v;
                saveSettings();
                log(`待选上限已改为：${key === 'draftCapChain' ? '链' : '单事件'} ${v} 个`);
            });
            markKey(inp, key === 'draftCapChain' ? 'set.draftCapChain' : 'set.draftCapSingle');
            capRow.appendChild(inp);
        };
        mkCapInput('draftCapSingle', '待选事件');
        mkCapInput('draftCapChain', '待选事件链');
        page.appendChild(capRow);

        // --- 界面 ---
    }

    // 上一次对账的报告（2026-11-27）：设置页重绘会重建 DOM，报告得存在模块里才留得住。
    // 只放到下一次对账或落完状态为止，不落盘——它是「这次扫出来什么」，不是设置。
    let reconcileReport = null;
    // 世界书条目修复的待修清单（2026-11-28 需求 §4.38）：跟对账一起扫出来，同样只放内存。
    let repairPlan = null;
    // 上一次修复的结果那句话：toast 九秒就没了，报告区要留一行结论
    let repairFlash = null;
    // 调试段「造模拟内容」跑完会整页重画（事件卡下拉要跟着更新），
    // 结果那句话放在这里，下一次渲染时补上再清空——不然刚写进节点就被重画抹掉了。
    let setDebugFlash = null;
    // 存量链条整理的报告（2026-11-27 需求 4.34 / C4②），同样只放内存
    /**
     * 按钮忙碌态（2026-11-27 危晓定）：点下去立刻置灰，功能跑完才恢复。
     * 跑得再快也至少亮 minMs——不然一秒不到就复原，用户根本看不出点没点。
     */
    async function withButtonBusy(btn, fn, minMs, opts) {
        if (!btn || btn.disabled) return undefined;
        const keepDisabled = !!(opts && opts.keepDisabled);
        const waitMs = Math.max(0, Number(minMs == null ? 600 : minMs));
        const t0 = Date.now();
        btn.disabled = true;
        try {
            return await fn();
        } finally {
            const left = waitMs - (Date.now() - t0);
            if (left > 0) await new Promise(r => setTimeout(r, left));
            if (!keepDisabled) btn.disabled = false;
        }
    }

    /**
     * 设置页「事件维护」一节（2026-11-27，需求 §4.33）。
     *
     * 对账：扫一遍事件卡对应的世界书条目，先只报数——几条条目已经不在、
     * 几条已被链条后面的节点取代、几条只是编号漂移，分别是谁。
     * 用户看到名单并按确认之后才落状态（P2①：手动触发，不做自动跑）。
     * 落状态只改事件卡，不动世界书（P5①）。
     * （2026-12-09：原在此段落的「写入/删除测试」两个按钮已随调试段一起删除，见该处注释。）
     */
    function renderSetMaint(page, s) {
        const mSec = el('div', 'eo-sec eo-sec-inline');
        mSec.appendChild(el('span', null, '事件维护'));
        attachHelp(mSec, '扫描进行中的事件卡：条目无法找到者标记为「条目已丢失」，被同一条链后续节点接替者标记为「已被后续取代」。'
            + '先出报告，确认后再改；对账只改事件卡，不改世界书。'
            + '事件卡与书中条目不一致时，另显示「修复世界书条目」按钮；仅此按钮会改动世界书，执行前列出待删除与待重写的事件名。');
        page.appendChild(mSec);

        // 报告区单独一块，动作按钮不参与重画。
        // 2026-11-27 修：原来每个动作做完都 repaintPage() 整页重画，按钮跟着被换掉，
        // 表现就是「点了变灰、要切一次页签才恢复」。现在按钮留在原地。
        const out = el('div');

        // ---- 对账 ----
        const rowScan = el('div', 'eo-row');
        const btnScan = el('button', 'eo-btn', '对账');
        btnScan.addEventListener('click', async () => {
            await withButtonBusy(btnScan, async () => {
                try {
                    reconcileReport = await reconcileEventEntries(false);
                    const r = reconcileReport;
                    // 2026-11-28 需求 §4.38：对账顺带扫一遍「书与事件卡对不上」的那几类，
                    // 有就出修复按钮。这一步只读，不写任何东西。
                    repairPlan = await scanEventEntryRepair();
                    const bits = [`条目已丢失 ${r.lost.length} 项`, `已被后续取代 ${r.superseded.length} 项`];
                    if (r.drifted.length) bits.push(`条目编号漂移 ${r.drifted.length} 项`);
                    if (r.unreadable.length) bits.push(`读不到的世界书 ${r.unreadable.length} 本（已跳过）`);
                    toast(`对账完成：扫描 ${r.scanned} 条事件卡，` + bits.join('，'));
                    log(`对账（只报数）：扫描 ${r.scanned} 条事件卡，` + bits.join('，'));
                } catch (e) {
                    repairPlan = null;
                    error('对账失败：', e);
                    toast('对账失败：' + ((e && e.message) || e), { bad: true });
                } finally {
                    paintMaintReports(out);
                    refreshClear();
                }
            }, 600);
        });
        rowScan.appendChild(btnScan);
        page.appendChild(rowScan);

        // ---- 清除异常条目 ----
        // 2026-11-27 复查：按钮原先在渲染时就把「有几条待清」算死，
        // 点完对账标出新的「已被后续取代」之后它还灰着（对账只重画报告区、不整页重画）。
        // 改成每次用的时候现算，对账跑完也顺手刷一次。
        const rowClear = el('div', 'eo-row');
        const btnClear = el('button', 'eo-btn', '清除异常条目');
        const listToClear = () => Object.values((getMeta() || {}).events || {}).filter(e =>
            e && e.status === 'superseded' && e.worldBook && e.entryUid != null);
        const refreshClear = () => {
            const list = listToClear();
            btnClear.disabled = !list.length;
            btnClear.textContent = list.length ? `清除异常条目（${list.length} 条）` : '清除异常条目';
            return list;
        };
        refreshClear();
        btnClear.addEventListener('click', async () => {
            const list = listToClear();
            if (!list.length) { refreshClear(); return; }
            const ok = await askConfirm(
                `删掉下面这 ${list.length} 条事件在世界书里的条目？\n\n`
                + list.map(e => '· ' + e.name).join('\n')
                + '\n\n删完卡片仍留在历史里（状态「已被后续取代」），只把条目编号清空。'
                + '非本扩展写入的条目将被拒绝，不会误删其他条目。',
                { okText: '删掉条目' });
            if (!ok) return;
            let failed = 0;
            await withButtonBusy(btnClear, async () => {
                try {
                    const res = await clearSupersededEntries();
                    failed = res.failed.length;
                    const bits = [`删掉 ${res.cleared.length} 条`];
                    if (res.gone.length) bits.push(`${res.gone.length} 条原本已不存在`);
                    if (res.failed.length) bits.push(`${res.failed.length} 条未删掉（见日志）`);
                    toast('清除异常条目：' + bits.join('，'), { bad: res.failed.length > 0 });
                } catch (e) {
                    failed = 1;
                    error('清除异常条目失败：', e);
                    toast('清除异常条目失败：' + ((e && e.message) || e), { bad: true });
                }
            }, 600, { keepDisabled: true });
            // 清完就没得清了；没删干净时留着重试
            refreshClear();
            if (failed > 0) btnClear.disabled = false;
        });
        rowClear.appendChild(btnClear);
        page.appendChild(rowClear);

        page.appendChild(out);
        paintMaintReports(out);
    }

    /**
     * 事件维护的报告区（2026-11-27）。
     * 只重画这一块：动作按钮留在原地，避免整页重画把按钮状态弄丢。
     * 报告存在两个模块级变量里，手动切页回来也还在。
     */
    function paintMaintReports(out) {
        if (!out) return;
        out.innerHTML = '';

        // --- 对账报告 ---
        if (reconcileReport) {
            const r = reconcileReport;
            const total = r.lost.length + r.superseded.length;
            const c = r.counts || {};
            const box = el('div', 'eo-box');
            const lines = [];
            // 2026-11-27：报告改成书面表达。原来「没有可对账的事件卡」「都对得上」这类口水话
            // 读起来像聊天，正式核对结论不该这么写。
            if (r.book) lines.push(`世界书：${r.book.name}（条目 ${r.book.total} 条，其中本扩展 ${r.book.mine} 条）`);
            const curId = (getMeta() || {}).currentEventId;
            if (!r.scanned) {
                const parts = [`进行中 ${c.active || 0} 张`];
                if (c.draftNoEntry) parts.push(`待选 ${c.draftNoEntry} 张（未写入条目）`);
                if (c.draftWithEntry) parts.push(`待选 ${c.draftWithEntry} 张（已写入条目）`);
                if (c.queued) parts.push(`排队中 ${c.queued} 张（尚未轮到）`);
                if (c.history) parts.push(`历史 ${c.history} 张`);
                if (c.noBook) parts.push(`未绑定世界书 ${c.noBook} 张`);
                lines.push('核对范围：' + parts.join('；'));
                lines.push('核对结果：本次没有需要核对的事件卡。');
            } else {
                lines.push(`核对范围：进行中或已写入条目的待选事件卡，共 ${r.scanned} 张`);
                lines.push(`核对结果：条目缺失 ${r.lost.length} 项；后续节点接替 ${r.superseded.length} 项；`
                    + `条目编号漂移 ${r.drifted.length} 项`);
                if (r.lost.length) {
                    lines.push('— 条目缺失（该事件卡登记的条目在世界书中已不存在）');
                    for (const e of r.lost) {
                        lines.push(`  · ${e.name}（原条目 ${e.entryUid == null ? '未登记' : e.entryUid}`
                            + `${e.id === curId ? '；当前事件' : ''}）`);
                    }
                }
                if (r.superseded.length) {
                    lines.push('— 后续节点接替（同一条链上更靠后的节点已承接该节）');
                    for (const e of r.superseded) {
                        lines.push(`  · ${e.name}（链「${(e.chain && e.chain.name) || '未命名'}」`
                            + `第 ${(e.chain && e.chain.pos) || '?'} 节）`);
                    }
                }
                if (r.drifted.length) {
                    lines.push('— 条目编号漂移（条目仍在，登记的编号与实际不符）');
                    for (const e of r.drifted) lines.push(`  · ${e.name}`);
                }
                if (r.unreadable.length) {
                    lines.push('— 未能读取的世界书：' + r.unreadable.join('、') + '（其中事件卡本次未作判定）');
                }
                lines.push(total
                    ? `结论：共 ${total} 项需要处理，可按下方按钮写入状态。`
                    : '结论：事件卡与世界书条目一致，无需处理。');
            }
            box.textContent = lines.join('\n');
            out.appendChild(box);

            if (total) {
                const row2 = el('div', 'eo-row');
                const btnApply = el('button', 'eo-btn eo-btn-danger', `按报告落状态（${total} 条）`);
                btnApply.addEventListener('click', async () => {
                    const ok = await askConfirm(
                        `把 ${r.lost.length} 条标成「条目已丢失」、${r.superseded.length} 条标成「已被后续取代」？\n`
                        + '只改事件卡，不动世界书。「条目已丢失」的卡会与废弃同档进历史保留上限，'
                        + '「已被后续取代」的卡会一直留着。',
                        { okText: '落状态' });
                    if (!ok) return;
                    btnApply.disabled = true;
                    try {
                        const res = await reconcileEventEntries(true);
                        reconcileReport = null;
                        toast(`已落 ${res.applied} 条：条目已丢失 ${res.lost.length}、已被后续取代 ${res.superseded.length}`);
                        log(`对账已确认落状态：应用 ${res.applied} 处`);
                    } catch (e) {
                        error('对账落状态失败：', e);
                        toast('落状态失败：' + ((e && e.message) || e), { bad: true });
                    } finally {
                        btnApply.disabled = false;
                        paintMaintReports(out);
                    }
                });
                row2.appendChild(btnApply);
                out.appendChild(row2);
            }
        }

        // --- 世界书条目修复（2026-11-28 需求 §4.38）---
        // 只在扫到问题时出框出按钮；没有问题连框都不画，避免常年挂一个灰按钮。
        if (repairPlan) {
            const todo = repairPlanTodo(repairPlan);
            const box2 = el('div', 'eo-box');
            const lines2 = [];
            if (repairFlash) lines2.push(repairFlash);
            lines2.push(`待修复项：僵尸条目 ${repairPlan.zombies.length} 项；孤儿条目 ${repairPlan.orphans.length} 项；`
                + `当前事件条目缺失 ${repairPlan.missing.length} 项；编号漂移 ${repairPlan.drifted.length} 项`);
            for (const it of repairPlan.zombies) {
                lines2.push(`  · 待删除：${it.name}（${it.status === 'abandoned' ? '已废弃' : '已完结'}事件的条目仍在书中）`);
            }
            for (const it of repairPlan.orphans) lines2.push(`  · 待删除：${it.name}（孤儿条目，事件卡已不存在）`);
            for (const it of repairPlan.missing) lines2.push(`  · 待重写：${it.name}（当前事件的条目已丢失）`);
            for (const it of repairPlan.drifted) {
                lines2.push(`  · 待重写：${it.name}（编号漂移 ${it.from == null ? '未登记' : it.from} → ${it.to}）`);
            }
            if (repairPlan.activeOthers && repairPlan.activeOthers.length) {
                lines2.push('— 其余进行中事件不在本次修复范围（仅重写当前事件）：' + repairPlan.activeOthers.join('、'));
            }
            if (repairPlan.unreadable && repairPlan.unreadable.length) {
                lines2.push('— 无法读取的世界书：' + repairPlan.unreadable.join('、') + '（本次未作判定）');
            }
            lines2.push(todo
                ? `结论：待修复 ${todo} 项，可执行下方按钮一次处理。该操作会改动世界书，删除前逐条复核条目来源。`
                : '结论：事件卡与书内条目一致，无需修复。');
            box2.textContent = lines2.join('\n');
            out.appendChild(box2);

            if (todo) {
                const row3 = el('div', 'eo-row');
                const btnFix = el('button', 'eo-btn eo-btn-danger', `修复世界书条目（${todo} 项）`);
                btnFix.addEventListener('click', async () => {
                    const plan = repairPlan;
                    const delList = [...plan.zombies, ...plan.orphans].map(x => '删除 · ' + x.name);
                    const wrList = [...plan.missing, ...plan.drifted].map(x => '重写 · ' + x.name);
                    const ok = await askConfirm(
                        (delList.length ? `将删除 ${delList.length} 条：\n` + delList.join('\n') + '\n\n' : '')
                        + (wrList.length ? `将重写 ${wrList.length} 条（按事件卡重建正文）：\n` + wrList.join('\n') + '\n\n' : '')
                        + '本次仅改动当前对话的 ▸事件｜ 条目，其余条目与其它对话的条目不作改动。\n'
                        + '执行后请关闭其它标签页与设备，重新载入页面再核对一次。',
                        { okText: '修复' });
                    if (!ok) return;
                    btnFix.disabled = true;
                    try {
                        const res = await repairEventEntries(plan);
                        const bits = [`删除 ${res.deleted.length} 条`];
                        if (res.gone.length) bits.push(`${res.gone.length} 条原本已不存在`);
                        if (res.written) bits.push(`重写「${res.written.name}」（uid ${res.written.uid}）`);
                        if (res.failed.length) bits.push(`${res.failed.length} 条失败（见日志）`);
                        repairFlash = '修复结果：' + bits.join('，') + '。请关闭其它标签页与设备，重新载入页面后核对。';
                        toast(repairFlash, { ms: 9000, bad: res.failed.length > 0 });
                        log('条目修复：' + bits.join('，'));
                        // 修完立刻重扫：报告要反映现状，别让人对着旧结论再点一次
                        repairPlan = await scanEventEntryRepair();
                        reconcileReport = await reconcileEventEntries(false);
                    } catch (e) {
                        error('条目修复失败：', e);
                        toast('条目修复失败：' + ((e && e.message) || e), { bad: true });
                    } finally {
                        btnFix.disabled = false;
                        paintMaintReports(out);
                    }
                });
                row3.appendChild(btnFix);
                out.appendChild(row3);
            }
        }

    }

    /**
     * 设置页「生成需求」一节（2026-11-30 需求 §4.39）。
     *
     * 只有一个多行框：用户自己写用词要求，禁止与方向都写在同一处。
     * 「以世界书为准」那条写死在生成提示里，界面上**不给开关**（需求 §3），所以这里没有勾选框。
     */
    function renderSetWording(page, s) {
        page.appendChild(el('div', 'eo-sec', '生成需求'));
        const note = el('div', 'eo-box');
        note.textContent = '该内容将作为生成事件时的提示词，约束模型。一条一行，每条单独生效';
        page.appendChild(note);

        const ta = elAuto('eo-genreq', String((s && s.genRequirement) || ''),
            '禁止使用中式词汇：严禁出现皇上/王爷/掌柜/江湖/灵气/丹田/衙门/银两/客栈等…\n'
            + '强制使用西幻用词：使用陛下/领主/老板/冒险者/魔力/魔法回路/公会/金盾/旅馆。\n'
            + '强制使用现代时间：绝对禁用“时辰/一炷香/打更”，必须用“小时/分钟/秒”及24小时制。\n'
            + '语气要求：白话文带西幻翻译腔');
        markKey(ta, 'set.genRequirement');
        // 每次输入就落盘（saveSettings 自身是 debounce 的），免得收起面板时丢了最后一段；
        // 日志只在失焦时写一条，避免逐字刷屏。
        ta.addEventListener('input', () => {
            getSettings().genRequirement = String(ta.value || '');
            saveSettings();
        });
        ta.addEventListener('change', () => {
            const n = String(getSettings().genRequirement || '').trim().length;
            log('生成需求已更新：' + n + ' 字，' + requirementItems().length + ' 条');
        });
        page.appendChild(ta);
    }

    /**
     * 设置页「事件链」一节（M16）。
     *
     * 目前只有一项：逐条生成模式。默认自动——三四个节点逐个点击太繁琐，
     * 真跑偏了从下游的 exit_state 也看得出来。想稳一点的自己打开。
     */
    function renderSetChain(page, s) {
        const st = getSettings();
        if (!st.chain) st.chain = { manual: false };

        // 2026-11-22：这一段原来没画节标题，设置页里只看到一段说明和一个勾选框，
        // 不知道属于哪一项。分段函数各画各的标题，这里补上。
        page.appendChild(el('div', 'eo-sec', '事件链'));

        const row = el('div', 'eo-row');
        const chk = el('input');
        chk.type = 'checkbox';
        markKey(chk, 'set.chainManual');
        chk.checked = !!st.chain.manual;
        chk.addEventListener('change', () => {
            const cur = getSettings();
            if (!cur.chain) cur.chain = { manual: false };
            cur.chain.manual = chk.checked;
            saveSettings();
            log('事件链逐条生成模式：' + (chk.checked ? '手动确认' : '自动'));
        });
        row.appendChild(chk);
        // 2026-11-22 危晓：整段精简成一行，说明文字全去
        row.appendChild(el('span', null, '逐节点生成事件时，每条生成完成后需确认'));
        page.appendChild(row);
    }

    /** 设置页：界面（悬浮球开关） */
    function renderSetUi(page, s) {
        page.appendChild(el('div', 'eo-sec', '界面'));
        const fabRow = el('div', 'eo-row');
        fabRow.appendChild(el('label', null, '悬浮窗'));
        const fabChk = el('input');
        fabChk.type = 'checkbox';
        fabChk.checked = !!s.ui.floatingEnabled;
        fabChk.addEventListener('change', () => {
            getSettings().ui.floatingEnabled = fabChk.checked;
            saveSettings();
            ensureFab();
        });
        fabRow.appendChild(fabChk);
        page.appendChild(fabRow);
        page.appendChild(fabRow);

        // --- 世界书自检 ---
    }

    /** 设置页：世界书（条目顺序、恢复默认） */
    function renderSetBook(page, s) {
        page.appendChild(el('div', 'eo-sec', '世界书'));

        // --- 条目顺序（2026-11-04 危晓要求：事件条目在世界书里往前挪） ---
        // order 一个数管两件事：世界书列表里排第几、↑Char 那一组里谁先拼进提示词。
        // 列表是降序显示，数越大越靠前；提示词那侧同样是数大的先写。
        // 2026-11-19 危晓：这段说明只留一句，后面那一长串影响面删掉。
        page.appendChild(el('div', 'eo-hint', '事件条目写进世界书时的顺序值。'));
        const ordRow = el('div', 'eo-row');
        ordRow.appendChild(el('label', null, '条目顺序'));
        const ordIn = el('input', 'eo-input');
        ordIn.type = 'number';
        ordIn.min = '0';
        ordIn.max = String(MAX_ENTRY_ORDER);
        ordIn.step = '1';
        ordIn.style.width = '90px';
        ordIn.value = String(eventOrderValue());
        markKey(ordIn, 'set.entryOrder');
        const ordOut = el('div', 'eo-hint');
        const commitOrder = () => {
            const raw = String(ordIn.value || '').trim();
            const n = Number(raw);
            if (!raw || !Number.isFinite(n)) {
                ordOut.className = 'eo-bad';
                ordOut.textContent = '请填一个 0 到 ' + MAX_ENTRY_ORDER + ' 之间的整数，已退回当前值 ' + eventOrderValue();
                ordIn.value = String(eventOrderValue());
                return;
            }
            const v = Math.min(MAX_ENTRY_ORDER, Math.max(0, Math.round(n)));
            getSettings().worldbook.entryOrder = v;
            saveSettings();
            ordIn.value = String(v);
            ordOut.className = 'eo-ok';
            ordOut.textContent = '已保存：' + v + '（默认 ' + DEFAULT_ENTRY_ORDER + '）';
            log(`事件条目的世界书顺序值改为 ${v}`);
        };
        ordIn.addEventListener('change', commitOrder);
        ordIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') commitOrder(); });
        const btnOrdDefault = el('button', 'eo-btn', '恢复默认');
        btnOrdDefault.type = 'button';
        btnOrdDefault.addEventListener('click', () => {
            ordIn.value = String(DEFAULT_ENTRY_ORDER);
            commitOrder();
        });
        ordRow.appendChild(ordIn);
        ordRow.appendChild(btnOrdDefault);
        page.appendChild(ordRow);
        page.appendChild(ordOut);

        // --- 难度等级 ---
    }

    /** 设置页：难度等级自定义（可折叠，2026-11-04）。叫法跟生成页统一，不再叫「难度档位」 */
    function renderSetLevels(page, s) {
        const custom0 = (s.preset && Array.isArray(s.preset.difficultyLevels)) ? s.preset.difficultyLevels : [];
        // 折叠条上直接把当前有几档写出来，折着也知道里面是什么状态，不用展开一个个数
        const sumHint = custom0.length
            ? `自定义 ${custom0.length} 档`
            : `内置默认 ${DEFAULT_DIFFICULTY_LEVELS.length} 档`;
        const box = appendCollapsibleSection(page, 'levels', PREF_LEVEL_ITEM.label, sumHint);
        box.appendChild(el('div', 'eo-hint',
            '生成事件时「难度等级」下拉里可选的档位。一行一个，从低到高排，下拉里就按这个顺序出现。'
            + '留空则使用内置默认档：'
            + DEFAULT_DIFFICULTY_LEVELS.join(' / ')
            + '。若角色卡自带分级体系（如 F 到 SSS，或「见习/正式/精英」），可在此整组按该体系填写。'));
        const lvInput = el('textarea', 'eo-input eo-textarea');
        lvInput.rows = 5;
        lvInput.placeholder = '每行一个档位，从低到高。例如：\nF 级\nE 级\nD 级\nC 级\nB 级';
        const custom = (s.preset && Array.isArray(s.preset.difficultyLevels)) ? s.preset.difficultyLevels : [];
        lvInput.value = custom.join('\n');
        box.appendChild(lvInput);

        const lvRow = el('div', 'eo-row');
        const btnLvSave = el('button', 'eo-btn eo-primary', '保存档位');
        const btnLvReset = el('button', 'eo-btn', '恢复默认');
        const btnLvFill = el('button', 'eo-btn', '填入内置五档');
        btnLvFill.type = 'button';
        attachHelp(btnLvFill, '将内置五档填入上方输入框，便于在其基础上调整。'
            + '此处仅填充，需点「保存档位」后生效。');
        btnLvFill.addEventListener('click', () => {
            lvInput.value = DEFAULT_DIFFICULTY_LEVELS.join('\n');
            lvOut.className = 'eo-hint';
            lvOut.textContent = '已填入内置五档，修改后请点「保存档位」。';
        });
        const lvOut = el('div', 'eo-hint');
        btnLvSave.addEventListener('click', () => {
            const list = String(lvInput.value || '').split('\n')
                .map(x => x.trim()).filter(Boolean);
            // 去重但保留顺序
            const seen = new Set();
            const clean = [];
            for (const x of list) { if (!seen.has(x)) { seen.add(x); clean.push(x); } }
            getSettings().preset.difficultyLevels = clean;
            saveSettings();
            lvOut.className = 'eo-ok';
            lvOut.textContent = clean.length
                ? `已保存 ${clean.length} 个档位：${clean.join(' / ')}`
                : '已清空，将使用内置默认档位';
            log(`难度等级已更新：${clean.length ? clean.join(' / ') : '（恢复默认）'}`);
        });
        btnLvReset.addEventListener('click', () => {
            lvInput.value = '';
            getSettings().preset.difficultyLevels = [];
            saveSettings();
            lvOut.className = 'eo-ok';
            lvOut.textContent = '已恢复默认档位：' + DEFAULT_DIFFICULTY_LEVELS.join(' / ');
            log('难度等级已恢复默认');
        });
        lvRow.appendChild(btnLvSave);
        lvRow.appendChild(btnLvFill);
        lvRow.appendChild(btnLvReset);
        box.appendChild(lvRow);
        box.appendChild(lvOut);

    }
    // ==================== 12. 设置面板入口 ====================

    function addMenuButton() {
        const menu = document.getElementById('extensionsMenu');
        if (!menu || document.getElementById('eo_menu_item')) return;
        const item = document.createElement('div');
        item.id = 'eo_menu_item';
        item.className = 'extension_container interactable';
        item.tabIndex = 0;
        item.innerHTML = '<div class="list-group-item flex-container flexGap5 interactable" tabindex="0">'
            + '<div class="fa-solid fa-list-check extensionsMenuExtensionButton"></div>'
            + '<span>事件大纲</span></div>';
        item.addEventListener('click', () => togglePanel(true));
        menu.appendChild(item);
    }

    function ownerOfEventEntry(events, name, uid) {
        const list = Array.isArray(events) ? events : [];
        if (uid != null) {
            const byUid = list.find(ev => ev && ev.entryUid != null && String(ev.entryUid) === String(uid));
            if (byUid) return byUid;
        }
        const byActive = list.find(ev => ev && String(ev.name || '') === name && ev.status === 'active');
        if (byActive) return byActive;
        return list.find(ev => ev && String(ev.name || '') === name) || null;
    }
    async function scanEventEntryRepair() {
        const plan = { chatId: '', zombies: [], orphans: [], missing: [], drifted: [], activeOthers: [], unreadable: [] };
        const meta = getMeta();
        const chatId = String((ctx() || {}).chatId || '');
        plan.chatId = chatId;
        if (!meta || !meta.events || !chatId) return plan;

        const events = Object.values(meta.events).filter(ev => ev && String(ev.chatId || '') === chatId);
        if (!events.length) return plan;
        const books = Array.from(new Set(events.map(ev => ev.worldBook).filter(Boolean)));

        // 读之前先作废缓存：这一步要判「盘上现在是什么」，读到旧快照等于自己骗自己。
        clearWorldBookCache();
        const dataByBook = {};
        for (const book of books) {
            try {
                dataByBook[String(book)] = await readWorldBookWithTimeout(String(book), 8000);
            } catch (e) {
                plan.unreadable.push(String(book));
                warn(`条目修复：读取世界书「${book}」失败，这本本次跳过`, e);
            }
        }

        for (const [book, data] of Object.entries(dataByBook)) {
            if (!data || !data.entries) continue;
            for (const [uid, entry] of Object.entries(data.entries)) {
                const comment = String((entry && entry.comment) || '');
                if (!comment.startsWith(ENTRY_PREFIX)) continue;
                if (!comment.includes(`chatId=${chatId}`)) continue;
                const name = commentNameOf(comment);
                const owner = ownerOfEventEntry(events, name, uid);
                if (!owner) {
                    // 卡片已经不存在：历史遗留、调试残留，或卡片被清掉之后留下的
                    plan.orphans.push({ book, uid: String(uid), name });
                    continue;
                }
                if (owner.status === 'completed' || owner.status === 'abandoned') {
                    plan.zombies.push({ book, uid: String(uid), name, id: owner.id, status: owner.status });
                }
            }
        }

        // 当前事件：条目找不到（missing）或登记的编号对不上（drifted）
        const cur = meta.currentEventId ? ((meta.events || {})[meta.currentEventId] || null) : null;
        if (cur && cur.status === 'active' && cur.worldBook) {
            const data = dataByBook[String(cur.worldBook)];
            if (data) {
                const found = findEventEntryUid(data, cur);
                if (found == null) {
                    plan.missing.push({ id: cur.id, name: cur.name, book: String(cur.worldBook), entryUid: cur.entryUid });
                } else if (cur.entryUid == null || String(cur.entryUid) !== String(found)) {
                    plan.drifted.push({
                        id: cur.id, name: cur.name, book: String(cur.worldBook),
                        from: cur.entryUid == null ? null : String(cur.entryUid), to: String(found),
                    });
                }
            }
        }
        // 只提醒、不动手：同一时刻常驻多张进行中条目会互相顶（需求 §4.34 的教训）
        plan.activeOthers = events
            .filter(ev => ev.status === 'active' && ev.id !== (meta.currentEventId || ''))
            .map(ev => String(ev.name || ''));

        return plan;
    }
    function repairPlanTodo(plan) {
        if (!plan) return 0;
        return (plan.zombies || []).length + (plan.orphans || []).length
            + (plan.missing || []).length + (plan.drifted || []).length;
    }
    async function repairEventEntries(plan) {
        const res = { deleted: [], gone: [], written: null, failed: [] };
        const meta = getMeta() || {};
        const todo = plan || await scanEventEntryRepair();

        for (const item of [...(todo.zombies || []), ...(todo.orphans || [])]) {
            const owner = item.id ? ((meta.events || {})[item.id] || null) : null;
            const label = owner ? (owner.status === 'abandoned' ? '已废弃事件' : '已完结事件') : '孤儿条目';
            try {
                const r = await deleteEventEntryLocked(item.book, owner || item.uid);
                if (r && r.deleted) {
                    res.deleted.push(item.name);
                    log(`条目修复：已删除「${item.name}」的条目 uid=${item.uid}（${label}）`);
                } else {
                    res.gone.push(item.name);
                    warn(`条目修复：「${item.name}」的条目 uid=${item.uid} 已不存在，跳过（${label}）`);
                }
                if (owner && owner.entryUid != null) owner.entryUid = null;
            } catch (e) {
                res.failed.push({ name: item.name, reason: (e && e.message) || String(e) });
                error(`条目修复：删除「${item.name}」的条目失败（${label}）`, e);
            }
        }

        const cur = meta.currentEventId ? ((meta.events || {})[meta.currentEventId] || null) : null;
        const needWrite = (todo.missing || []).length > 0 || (todo.drifted || []).length > 0;
        if (cur && cur.status === 'active' && cur.worldBook && needWrite) {
            try {
                cur.entryVersion = (cur.entryVersion || 1) + 1;
                const r = await upsertEventEntry(
                    cur.worldBook,
                    buildEntryContent(cur),
                    `${ENTRY_PREFIX}${cur.name}｜chatId=${cur.chatId}`,
                    cur.entryUid,
                    cur,
                );
                cur.entryUid = r.uid;
                res.written = { name: cur.name, uid: String(r.uid) };
                log(`条目修复：当前事件「${cur.name}」已写入「${cur.worldBook}」，条目 uid=${r.uid}`);
            } catch (e) {
                res.failed.push({ name: cur.name, reason: (e && e.message) || String(e) });
                error(`条目修复：写入当前事件「${cur.name}」的条目失败`, e);
            }
        }

        saveMeta();
        return res;
    }
    let panelEl = S.panelEl; // 引用指向 S，值统一存 S
    let fabEl = S.fabEl; // 引用指向 S，值统一存 S
    let backdropEl = S.backdropEl; // 引用指向 S，值统一存 S

    /**
     * 主题色板（2026-12-08 抽出独立函数，原先是 injectStyle 里的一段 :root）。
     *
     * 为什么要单独一个函数：改配色只该看这一处。以前它埋在几十行 CSS 中间，
     * 要改一个颜色得先找到 injectStyle、再往下翻。现在配色就是一个返回值。
     * 别处一律用主题变量（形如 var(--eo-名称)），不要在规则里写死色值——
     * 2026-12-08 之前有 119 处写死的色值，进度条的冷灰就是其中之一，
     * 与整体的暖棕调完全脱节。
     *
     * 色板结构（档位 → 用途）：
     *   背景四档   --eo-bg / -soft / -warm / -busy   由白到暖
     *   主色四档   --eo-accent / -soft / -deep / -2 边框、图标、强调
     *   强调底两档 --eo-hl-1 / --eo-hl-2            按钮悬停、选中底（新补）
     *   线条三档   --eo-line / -strong / -soft
     *   文字七档   --eo-text … --eo-text-7          由深到浅
     *   深色两档   --eo-dark / -2
     *   遮罩四档   --eo-mask-1 / -2 / -3 / -warm    阴影与弹层（新补）
     *   白色三档   --eo-white / -1 / -2             浮层按钮底（新补）
     *   状态色     ok / ok-2 / bad / danger 系列
     *
     * @returns {string} CSS 变量声明块，拼进 <style> 用
     */
    function buildThemeStyle() {
        return `:root{
  /* 主题色板：改配色只改这里，别处一律用 var() */
  --eo-bg:#fffdf7;--eo-bg-soft:#fffaf0;--eo-bg-warm:#fff6e0;--eo-bg-busy:#fff3d6;
  --eo-accent:#b8860b;--eo-accent-soft:#f5d080;--eo-accent-deep:#8a5b00;--eo-accent-2:#c9961a;
  /* 2026-12-08：hover 底、选中底、副标题底色原来各有各的写死值（#fdeec4 / #f5e0a8 / #fff8e2 …），
     语义是同一类「比页面底色更亮的强调底」，收成两档。 */
  --eo-hl-1:#fdeec4;--eo-hl-2:#f5e0a8;
  --eo-line:rgba(184,134,11,.35);--eo-line-strong:rgba(184,134,11,.55);
  /* 2026-12-08：细线原来散着 .18~.6 十一档透明度，肉眼分辨不出，归进 line 两档；
     只剩最淡的分隔线另给一档。 */
  --eo-line-soft:rgba(184,134,11,.22);
  --eo-text:#3c2f14;--eo-text-1:#4a3a1a;--eo-text-2:#6b5424;--eo-text-3:#8a7333;--eo-text-4:#9b8a5e;
  --eo-text-5:#7a6438;--eo-text-6:#a3946a;--eo-text-7:#a35c00;
  --eo-dark:#4a3200;--eo-dark-2:#5a3e0b;
  /* 2026-12-08：阴影与弹层遮罩。原来直接写 rgba(0,0,0,.16~.35) 与 rgba(30,22,8,.55)，
     色板里没有任何半透明黑；硬塞进棕色线条会让阴影发棕，所以单开一组。 */
  --eo-mask-1:rgba(0,0,0,.16);--eo-mask-2:rgba(0,0,0,.28);--eo-mask-3:rgba(0,0,0,.35);
  --eo-mask-warm:rgba(30,22,8,.55);
  /* 浮层上的按钮底（关闭、放弃等待），原来写 rgba(255,255,255,.55/.6/.85) 三档 */
  --eo-white:#fff;--eo-white-1:rgba(255,255,255,.6);--eo-white-2:rgba(255,255,255,.85);
  --eo-ok:#2c6e2c;--eo-ok-2:#3d8f3d;
  --eo-bad:#a11;--eo-bad-bg:#fdecea;--eo-bad-line:#e7a9a3;--eo-bad-text:#8b0000;
  --eo-danger:#c0392b;--eo-danger-deep:#a0301f;
}`;
    }

    /** 把主题色板与全部样式注入页面（2026-12-08：色板改由 buildThemeStyle 提供） */
    function injectStyle() {
        if (document.getElementById('eo_style')) return;
        const style = document.createElement('style');
        style.id = 'eo_style';
        style.textContent = buildThemeStyle() + `
#eo_fab{position:fixed;z-index:30001;display:flex;align-items:center;justify-content:center;
  width:44px;height:44px;border-radius:12px;cursor:grab;box-sizing:border-box;
  user-select:none;-webkit-user-select:none;touch-action:none;
  -webkit-tap-highlight-color:transparent;outline:none;
  background:linear-gradient(160deg,var(--eo-bg-busy),var(--eo-accent-soft));border:1px solid var(--eo-line-strong);
  box-shadow:0 2px 10px var(--eo-mask-2);color:var(--eo-dark-2);font-size:15px;font-weight:700;
  transition:width .16s ease,height .16s ease,left .16s ease,top .16s ease,filter .16s ease;}
#eo_fab:hover{filter:brightness(1.06);}
#eo_fab:active{cursor:grabbing;}
#eo_fab.eo-dragging{transition:none!important;cursor:grabbing;filter:brightness(1.08);
  box-shadow:0 6px 20px var(--eo-mask-3);}
.eo-fab-label{line-height:1;pointer-events:none;}

/* 吸附竖条：尺寸由 JS 通过内联 width/height 控制，这里只管外观 */
#eo_fab.eo-collapsed{border-radius:0;padding:0;overflow:hidden;cursor:pointer;
  background:transparent;border:0;box-shadow:none;}
#eo_fab.eo-collapsed .eo-fab-label{display:none;}
#eo_fab.eo-collapsed::after{content:"";position:absolute;top:50%;transform:translateY(-50%);
  width:10px;height:100%;background:linear-gradient(160deg,var(--eo-bg-busy),var(--eo-accent-soft));
  border:1px solid var(--eo-line-strong);box-sizing:border-box;}
#eo_fab.eo-collapsed.eo-dock-left::after{left:0;border-radius:0 6px 6px 0;border-left:0;}
#eo_fab.eo-collapsed.eo-dock-right::after{right:0;border-radius:6px 0 0 6px;border-right:0;}

/* 悬停时把竖条撑开成完整图标 */
#eo_fab.eo-collapsed.eo-hover{background:linear-gradient(160deg,var(--eo-bg-busy),var(--eo-accent-soft));
  border:1px solid var(--eo-line-strong);box-shadow:0 2px 10px var(--eo-mask-2);}
#eo_fab.eo-collapsed.eo-hover .eo-fab-label{display:inline;}
#eo_fab.eo-collapsed.eo-hover::after{display:none;}
#eo_fab.eo-collapsed.eo-hover.eo-dock-left{border-radius:0 12px 12px 0;border-left:0;}
#eo_fab.eo-collapsed.eo-hover.eo-dock-right{border-radius:12px 0 0 12px;border-right:0;}
.eo-fab-label{line-height:1;}
#eo_backdrop{position:fixed;inset:0;z-index:30000;display:none;
  background:var(--eo-mask-warm);backdrop-filter:blur(2px);}
#eo_backdrop.eo-open{display:block;}
#eo_panel.eo-open{display:flex;}
/* 面板铺满整个视口，正文区自己滚（2026-11-02 第二次修）。
   第一版把面板写成 height:auto 让高度随内容长，但它是 position:fixed——
   fixed 元素不占文档流，页面不会因它变长，而 body 滚动又被锁了，
   结果面板再长也没有任何地方能滚，手机滑动和 PC 滚轮全部失效。
   现在高度钉死在视口，正文区吃掉剩余空间自己滚，内部不出第二条页面滚动条。 */
#eo_panel{position:fixed;left:0;top:0;right:0;bottom:0;z-index:30001;display:none;flex-direction:column;
  width:100%;height:100vh;height:100dvh;overflow:hidden;
  background:var(--eo-bg);border:0;border-radius:0;box-shadow:none;
  font-size:14px;color:var(--eo-text);}
/* 正文区：吃掉剩余高度（min-height:0 是关键，否则会被内容撑破），自己滚 */
/* 上边距为 0：标签栏要贴着头栏，中间不留缝（2026-11-02 危晓指出） */
#eo_panel .eo-body{flex:1 1 auto;min-height:0;max-width:1100px;width:100%;margin:0 auto;
  padding:0 20px 48px;overflow-y:auto;overflow-x:hidden;
  -webkit-overflow-scrolling:touch;overscroll-behavior:contain;}
/* 原先是重置 .eo-box 的高度上限，2026-11-14 起内容框改自带限高自滚，这条不再需要，删掉免得与后面的定义互相矛盾 */
/* 请求体三段（2026-11-02）：三块文本域上下排，别挤成一坨 */
.eo-yaml-field{margin:8px 0 4px;}
.eo-yaml-field>textarea{font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.5;
  resize:vertical;min-height:56px;}
@media (max-width:640px){
  #eo_panel .eo-body{padding:0 12px 40px;}
  .eo-head{padding:10px 12px;}
  .eo-tabs{margin-left:-12px;margin-right:-12px;padding-left:12px;padding-right:12px;}
  /* 手机窄屏（2026-11-02）：输入类控件字号提到 16px。
     iOS Safari 对字号小于 16px 的输入控件聚焦时会把整页放大，放完不回缩。
     只提输入类，桌面不动；下拉框弹出列表会跟着大一号，这是预期的。 */
  #eo_panel .eo-input,
  #eo_panel select.eo-sel,
  #eo_panel .eo-textarea,
  #eo_panel .eo-yaml-field>textarea{font-size:16px;}
}
.eo-busy{display:none;padding:8px 12px;background:var(--eo-bg-busy);border-bottom:1px solid var(--eo-line);
  color:var(--eo-accent-deep);font-size:12px;text-align:center;}
.eo-giveup{margin-left:10px;padding:1px 8px;border:1px solid var(--eo-line-strong);border-radius:6px;
  background:var(--eo-white-1);cursor:pointer;font-size:12px;white-space:nowrap;}
.eo-giveup:hover{background:var(--eo-white);}
.eo-progress{display:none;padding:8px 12px;background:var(--eo-bg-soft);border-bottom:1px solid var(--eo-line);
  font-size:12px;transition:opacity .6s;}
/* 2026-12-08 危晓：进度条的文字原先是冷灰（#333 / #666 那两档），与整体的暖棕色系不搭，统一改用主题变量 */
.eo-progress-head{color:var(--eo-text);font-weight:600;margin-bottom:4px;}
.eo-progress-timer{color:var(--eo-text-4);font-weight:400;}
.eo-progress-row{color:var(--eo-text-3);line-height:1.7;padding-left:2px;}
.eo-progress-mark{display:inline-block;width:14px;color:var(--eo-accent);}
.eo-progress-done{color:var(--eo-text-2);}
.eo-progress-done .eo-progress-mark{color:var(--eo-ok-2);}
.eo-head{display:flex;align-items:center;gap:8px;padding:12px 20px;user-select:none;
  /* 页面交给浏览器窗口滚，标题栏和标签栏跟着吸在窗口顶上，往下翻也能关面板、切页签 */
  position:sticky;top:0;z-index:50;
  background:linear-gradient(160deg,var(--eo-bg-busy),var(--eo-accent-soft));border-bottom:1px solid var(--eo-line-strong);}
.eo-title{font-weight:700;flex:1;}
.eo-close{cursor:pointer;padding:4px 12px;border-radius:8px;background:var(--eo-white-1);font-size:15px;}
.eo-close:hover{background:var(--eo-white-2);}
.eo-body{padding:12px;overflow:visible;flex:1;}
.eo-row{display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap;}
.eo-row>label{min-width:78px;color:var(--eo-text-2);}
.eo-btn{padding:5px 12px;border-radius:8px;border:1px solid var(--eo-line-strong);
  background:var(--eo-bg-warm);cursor:pointer;color:var(--eo-dark-2);font-size:13px;}
.eo-btn:hover{background:var(--eo-hl-1);}
.eo-btn:disabled{opacity:.5;cursor:not-allowed;}
.eo-btn.eo-primary{background:var(--eo-accent-2);border-color:var(--eo-accent);font-weight:600;}
/* 2026-11-10 危晓：土黄实心块在面板里显得突兀，改成跟悬浮球、激活标签同一套渐变。
   保留「主要操作」的分量（加粗、深一点的边框），但颜色归到面板色系里。 */
.eo-btn.eo-grad{background:linear-gradient(160deg,var(--eo-bg-busy),var(--eo-accent-soft));
  border-color:var(--eo-line-strong);color:var(--eo-dark-2);font-weight:600;
  box-shadow:0 1px 3px var(--eo-line-soft);}
.eo-btn.eo-grad:hover{filter:brightness(1.04);background:linear-gradient(160deg,var(--eo-bg-busy),var(--eo-accent-soft));}
/* 待选事件的操作按钮（采用/丢弃）：默认不高亮，只有按住的那一下亮，松开就灭。
   采用不再用 eo-primary 常亮——列表里好几个草稿时，常亮的按钮容易让人以为是当前选中 */
.eo-btn.eo-press:active{background:var(--eo-accent-2);border-color:var(--eo-accent);font-weight:600;}
/* 看大纲/编辑：开关类按钮，开着高亮、关掉回原样。
   2026-11-14 危晓改口径：以前定的是「整页只由窗口滚动，内容框一律不另设滚动条」，
   那条现在废弃——一条几百行的日志或大纲会把整页拉得极长，找按钮要翻半天。
   改成各框自己限高、自己滚，整页长度因此可控。52dvh 而不是 52vh：手机地址栏收放时 vh 不变，
   用 vh 会让框比可视区高、底部被挡住。 */
.eo-box{border:1px solid var(--eo-line);border-radius:9px;padding:9px 10px;
  background:var(--eo-bg-soft);margin-bottom:9px;white-space:pre-wrap;word-break:break-word;
  max-height:52dvh;overflow-y:auto;overflow-x:auto;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch;line-height:1.55;}
.eo-hint{color:var(--eo-text-3);font-size:12px;line-height:1.5;}
/* 骨架映射表（M7 2026-11-07）：一行一条「自定义名 → 内置名」，右侧带删除 */
.eo-map-list{margin:4px 0 6px;}
.eo-map-from{font-weight:600;}
.eo-map-to{color:var(--eo-text-2);}
.eo-err{color:var(--eo-danger);font-size:12px;line-height:1.5;}
/* 行内提醒（2026-11-04）：跟着输入框走，不带边框和背景，只把字染色，免得撑开行高 */
.eo-hint-note{color:var(--eo-text-7);font-weight:600;}
/* 大纲正文：保留换行与缩进，不加高度上限（大纲本来就有几百行，截断反而看不到全貌） */
.eo-outline-text{white-space:pre-wrap;word-break:break-word;line-height:1.7;
  font-size:13px;color:var(--eo-text);background:var(--eo-bg);border:1px solid var(--eo-line);
  border-radius:9px;padding:10px 12px;margin-bottom:10px;}
/* 子项语义说明：紧跟在对应下拉框下面，小一号、更淡 */
.eo-subdesc{font-size:11px;color:var(--eo-text-4);margin:-2px 0 6px 8px;}
.eo-warn{color:var(--eo-text-7);background:var(--eo-bg-busy);border:1px solid var(--eo-line-strong);
  border-radius:8px;padding:7px 9px;margin-bottom:9px;font-size:12px;}
.eo-ok{color:var(--eo-ok);}
/* 面板内确认条（2026-11-02：替代原生 confirm，原生框在手机上阻塞且与本面板样式脱节） */
.eo-confirmbar{display:none;align-items:center;gap:10px;padding:10px 20px;
  background:var(--eo-bg-busy);border-bottom:1px solid var(--eo-line-strong);font-size:13px;color:var(--eo-text);}
.eo-confirmbar.eo-confirmbar-open{display:flex;}
.eo-confirmbar .eo-confirm-text{flex:1;line-height:1.5;}
.eo-confirmbar .eo-btn{flex:none;}
.eo-btn-danger{background:var(--eo-danger);border-color:var(--eo-danger-deep);color:var(--eo-white);}
.eo-btn-danger:hover{background:var(--eo-danger-deep);}
/* 右下角轻提示（替代 alert）：3 秒自走，失败的留 6 秒 */
.eo-toasts{position:fixed;right:16px;bottom:16px;z-index:30005;display:flex;
  flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none;}
.eo-toast{max-width:min(420px,80vw);padding:9px 14px;border-radius:8px;font-size:13px;line-height:1.5;
  background:var(--eo-bg);border:1px solid var(--eo-line-strong);color:var(--eo-text);
  box-shadow:0 4px 14px var(--eo-mask-1);pointer-events:auto;opacity:0;transform:translateY(6px);
  transition:opacity .18s,transform .18s;}
.eo-toast.eo-toast-in{opacity:1;transform:none;}
.eo-toast.eo-toast-bad{background:var(--eo-bad-bg);border-color:var(--eo-bad-line);color:var(--eo-bad-text);}
.eo-bad{color:var(--eo-bad);font-size:12px;}
.eo-bad-box{color:var(--eo-bad-text);background:var(--eo-bad-bg);border:1px solid var(--eo-bad-line);
  border-radius:8px;padding:8px 10px;margin-bottom:9px;font-size:12px;line-height:1.6;}
/* 2026-11-09：生成失败的待选事件在列表里就要标出来，不能混在正常事件里 */
.eo-bad-flag{color:var(--eo-bad-text);background:var(--eo-bad-bg);border:1px solid var(--eo-bad-line);
  border-radius:6px;padding:1px 7px;font-size:11px;white-space:nowrap;cursor:help;}

select.eo-sel{padding:4px 8px;border-radius:7px;border:1px solid var(--eo-line-strong);
  background:var(--eo-bg);color:var(--eo-text);font-size:13px;}
/* 待选事件：列表式排布，每一项带采用/丢弃/展示大纲/编辑
   按钮样式（2026-11-02 危晓定）：采用、丢弃平时不高亮，按住那一下才亮；
   展示大纲、编辑是开关，开着常亮、点一次收起就灭 */
.eo-drafts{display:flex;flex-direction:column;gap:8px;margin:6px 0 10px;}
/* M16 待选里的链分组 */
.eo-chaindraft{border:1px dashed var(--eo-line-strong);border-radius:8px;padding:6px;display:block;}
/* 2026-11-10 危晓：待选链改成可折叠。details 默认是 block，
   原来这里是 flex 排版，改成 block 之后节点卡片靠 gap 已经不够，
   用 margin 补回来，同时给 summary 一个可点的样子。 */
.eo-chaindraft>.eo-chaindraft-head-row{cursor:pointer;list-style:none;}
.eo-chaindraft>.eo-chaindraft-head-row::-webkit-details-marker{display:none;}
.eo-chaindraft>.eo-chaindraft-head-row::before{content:'▸';display:inline-block;margin-right:4px;
  color:var(--eo-accent);transition:transform .15s;}
.eo-chaindraft[open]>.eo-chaindraft-head-row::before{transform:rotate(90deg);}
.eo-chaindraft>div{margin-top:6px;}

/* 2026-11-09：链预览里的衔接条件行——两个下拉 + 输入框 + 删除按钮 */
.eo-trig-row{display:flex;flex-direction:column;gap:4px;margin-bottom:8px;}
.eo-trig-line{display:flex;gap:6px;align-items:flex-start;}
.eo-trig-line>span.eo-hint{flex:0 0 auto;padding-top:7px;white-space:nowrap;}
.eo-trig-line .eo-auto{flex:1 1 auto;min-width:0;}
.eo-trig-line select.eo-sel{flex:0 0 auto;min-width:88px;}
.eo-trig-preview{display:block;font-size:12px;color:var(--eo-text-2);opacity:.85;
  padding-left:2px;word-break:break-all;}

.eo-btn-del{padding:2px 8px;flex:0 0 auto;}

.eo-draft{background:var(--eo-bg);border:1px solid var(--eo-line);border-radius:8px;
  padding:8px 10px;}
.eo-draft-head{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;}
/* 待选卡片的操作区（2026-11-02）：左边是「只是看看」的开关，右边是真正生效的采用/丢弃。
   开关态靠左侧竖条与文案表达，不靠底色——底色会和主按钮混在一起，分不清哪个会生效。 */
.eo-draft-acts{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:6px;}
.eo-draft-acts-look{display:flex;gap:6px;align-items:center;flex-wrap:wrap;}
.eo-draft-acts-use{display:flex;gap:6px;align-items:center;margin-left:auto;}
/* 设置页顶部原本有一排锚点按钮（模型、记忆与判定、界面与世界书、难度挡位），
   2026-11-02 危晓要求删掉：页面上不需要这排快捷跳转，直接按段落顺读即可。
   各段的锚点占位 div 一并去掉，空 div 不再需要定位。 */
.eo-keybox{display:flex;gap:6px;align-items:center;flex-wrap:wrap;}
.eo-keymask{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--eo-text-4);}
.eo-btn-toggle{border-left:3px solid transparent;}
.eo-btn-toggle.eo-on{border-left-color:var(--eo-accent);font-weight:700;}
/* 进度条：失败那一步要看得出来是哪一步（2026-11-02） */
.eo-progress-row.eo-progress-failed{color:var(--eo-danger);font-weight:600;}
.eo-progress-row.eo-progress-failed .eo-progress-mark{color:var(--eo-danger);font-weight:700;}
/* 2026-12-14 NPC 页：可折叠进度条。
   摘要行常显标题、已用时与当前步骤，折起来也知道进度到哪；展开后限高自滚，
   避免分批检索时几十行步骤把下面的结果顶出首屏。 */
.eo-progress-box{font-size:12px;}
.eo-progress-sum{cursor:pointer;color:var(--eo-text);font-weight:600;list-style:none;}
.eo-progress-sum::-webkit-details-marker{display:none;}
.eo-progress-sum::before{content:'▸';display:inline-block;width:14px;color:var(--eo-text-4);}
.eo-progress-box[open]>.eo-progress-sum::before{content:'▾';}
.eo-progress-inner{max-height:32dvh;overflow-y:auto;margin-top:6px;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch;}

/* 2026-12-14 NPC 页的列表：单行紧凑条目。
   原先是「名字一行 + 按钮一行」的卡片，一页几十条时页面被拉得很长。 */
/* 2026-12-14 改用生成页参数块那套折叠写法（.eo-nodetrig），本页只补摘要行与正文的排布。
   整行就是 summary，点一下展开——不再单独给「看正文」按钮。 */
.eo-npitem{margin:4px 0;}
.eo-nplist-wrap{margin-bottom:10px;}
.eo-npitem>summary.eo-npsum{display:flex;align-items:center;gap:8px;min-height:22px;}
.eo-nprow-name{flex:1 1 auto;min-width:0;font-size:13px;color:var(--eo-text);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.eo-nprow-acts{flex:none;display:flex;gap:6px;align-items:center;}
.eo-nprow-btn{padding:1px 8px;font-size:12px;line-height:1.5;}
.eo-nprow-body{margin:0;padding:8px 10px 10px;border-top:1px dashed var(--eo-line);
  white-space:pre-wrap;word-break:break-word;line-height:1.65;font-size:12.5px;
  color:var(--eo-text-2);background:var(--eo-bg-soft);max-height:40dvh;overflow-y:auto;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch;}
/* 2026-12-14：模板原文折叠块。只在调试模式下出现，样式压得比正文更淡，
   提醒它是排查用的技术细节，不是给人读的正文。 */
.eo-nprow-rawbox{border-top:1px dashed var(--eo-line);}
.eo-nprow-rawbox>summary{padding:4px 10px;cursor:pointer;list-style:none;}
.eo-nprow-rawbox>summary::-webkit-details-marker{display:none;}
.eo-nprow-rawbox>summary::before{content:'▸';display:inline-block;width:12px;color:var(--eo-text-4);}
.eo-nprow-rawbox[open]>summary::before{content:'▾';}
.eo-nprow-body.eo-nprow-raw{color:var(--eo-text-4);font-size:12px;max-height:32dvh;}
.eo-nppager{gap:10px;}
.eo-draft-name{font-weight:700;color:var(--eo-text-2);font-size:13px;}
.eo-draft-meta{font-size:11px;color:var(--eo-text-4);}
.eo-draft-brief{font-size:12px;color:var(--eo-text-6);line-height:1.6;margin:4px 0 6px;}
/* 2026-12-14：待选场景卡片里「任务」与「场景正文」两个折叠块的小标题 */
.eo-draft-sub{font-size:12px;font-weight:700;color:var(--eo-text-3);margin:2px 0 6px;}
.eo-draft-sub::before{content:'▾ ';color:var(--eo-accent);}
.eo-draft-body{margin-top:8px;border-top:1px dashed var(--eo-line);padding-top:8px;}
/* 草稿编辑：中文表单，一格一格填，不用看 YAML */
.eo-draft-edit .eo-form-sec{font-weight:600;color:var(--eo-text-2);font-size:13px;margin:12px 0 6px;
  border-bottom:1px solid var(--eo-line);padding-bottom:4px;}
.eo-draft-edit .eo-list{display:flex;flex-direction:column;gap:8px;}
.eo-formcard{background:var(--eo-bg-soft);border:1px solid var(--eo-line);border-radius:8px;padding:8px 10px;}
.eo-formcard-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px;}
.eo-formcard-title{font-weight:700;color:var(--eo-text-2);font-size:12px;flex:1;min-width:60px;}
.eo-draft-edit .eo-field{display:flex;gap:8px;align-items:flex-start;margin-bottom:6px;}
.eo-draft-edit .eo-field-label{flex:0 0 96px;font-size:12px;color:var(--eo-text-5);padding-top:6px;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.eo-draft-edit .eo-field .eo-input{margin-bottom:0;font-size:13px;}
.eo-draft-edit .eo-field .eo-textarea{min-height:42px;}
.eo-btn.eo-sm{padding:3px 9px;font-size:12px;}
.eo-extra-keys summary{font-size:11px;color:var(--eo-text-4);cursor:pointer;margin:4px 0;}
/* YAML 编辑框用等宽字，行号对齐、编号一眼能看出跳没跳 */
.eo-draft-yaml{font-family:ui-monospace,Consolas,"Courier New",monospace;font-size:12px;
  white-space:pre;overflow-y:auto;overflow-x:auto;max-height:52dvh;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch;line-height:1.5;min-height:160px;}
.eo-draft-edit label,.eo-draft-edit .eo-label{font-size:12px;color:var(--eo-text-5);white-space:nowrap;}
.eo-draft-edit .eo-sec-inline{margin-top:6px;}
.eo-sec{border-top:1px dashed var(--eo-line);margin:10px 0 6px;padding-top:8px;
  font-weight:600;color:var(--eo-text-2);}

/* 标签栏 */
/* 标签栏贴着头栏，自己留一点上边距当呼吸，不再靠正文区的 padding 撑（2026-11-02） */
.eo-tabs{display:flex;gap:4px;border-bottom:1px solid var(--eo-line);
  margin:0 -20px 14px;padding:6px 20px 0;position:sticky;top:0;background:var(--eo-bg);z-index:40;
  box-shadow:0 -1px 0 0 var(--eo-bg) inset;}
.eo-tab{padding:9px 16px;cursor:pointer;border-radius:9px 9px 0 0;color:var(--eo-text-5);
  font-size:14px;display:flex;align-items:center;gap:6px;white-space:nowrap;}
.eo-tab:hover{background:var(--eo-bg-warm);color:var(--eo-dark-2);}
.eo-subtabs{display:flex;gap:4px;border-bottom:1px solid var(--eo-line);margin:0 0 10px;padding:0;}
.eo-subtab{padding:6px 12px;font-size:13px;}
.eo-tab-active{background:linear-gradient(160deg,var(--eo-bg-busy),var(--eo-accent-soft));color:var(--eo-dark);
.eo-tab:focus-visible,.eo-node:focus-visible,.eo-btn:focus-visible,
.eo-input:focus-visible,.eo-sel:focus-visible,.eo-close:focus-visible{
  outline:2px solid var(--eo-accent);outline-offset:2px;}
  font-weight:700;border-bottom:2px solid var(--eo-accent);margin-bottom:-1px;}
.eo-badge{background:var(--eo-accent);color:var(--eo-white);border-radius:9px;padding:0 6px;
  font-size:11px;line-height:16px;min-width:16px;text-align:center;font-weight:600;}
.eo-badge-err{background:var(--eo-danger);}
.eo-page{display:block;}

/* 折叠块 */
.eo-details{border:1px solid var(--eo-line);border-radius:9px;
  background:var(--eo-bg-soft);margin:8px 0;padding:0 10px;}
.eo-details>summary{cursor:pointer;padding:9px 0;color:var(--eo-text-2);font-weight:600;
  font-size:13px;user-select:none;list-style:none;}
.eo-details>summary::-webkit-details-marker{display:none;}
.eo-details>summary::before{content:"▸ ";color:var(--eo-accent);}
.eo-details[open]>summary::before{content:"▾ ";}
.eo-details[open]>summary{border-bottom:1px dashed var(--eo-line);margin-bottom:8px;}
/* 折叠块里的框：外面已经收了一层，可以放宽一点，但仍是有限值。
   2026-11-14 危晓要求核对小屏：原来写 70dvh，手机上一个参数组展开就吃掉大半个屏幕，
   框内滚动和页面滚动叠在一起，反而更难滑。现在按常见的窄屏可视高度重估：
   46dvh 大约留出上下各四分之一给标题和按钮，同时给 180px 下限防止横屏时框太矮。 */
.eo-details .eo-box{max-height:46dvh;min-height:180px;}
.eo-subsec{margin:12px 0 4px;color:var(--eo-text-2);font-weight:600;font-size:12px;}
/* 「从书里挑着屏蔽」的列表：有边框、有上下限，滚不滚动一眼看得出来。
   原来只写了 max-height + overflow，条数多的时候看着就是一段没有边界的文字，
   不知道下面还能滑（2026-11-19 危晓）。 */
.eo-pick-list{max-height:340px;min-height:120px;overflow-y:auto;
  border:1px solid var(--eo-line);border-radius:9px;
/* 已屏蔽条目：给个框、框内可滑，跟「世界书条目」那个列表一个观感
   （2026-11-19 危晓：屏蔽的条目也要用框框起来，框内可以滑动）。 */
.eo-block-list{max-height:220px;min-height:44px;overflow-y:auto;
  border:1px solid var(--eo-line);border-radius:9px;
  background:var(--eo-bg);padding:6px 8px;margin:7px 0;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch;}
  background:var(--eo-bg);padding:6px 8px;margin:7px 0;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch;}
.eo-pick-item{border-bottom:1px dashed var(--eo-line-soft);}
.eo-pick-item:last-child{border-bottom:none;}
.eo-pick-sum{display:flex;align-items:center;gap:8px;cursor:pointer;
  padding:7px 2px;list-style:none;font-size:13px;user-select:none;}
.eo-pick-sum::-webkit-details-marker{display:none;}
.eo-pick-sum::before{content:"▸ ";color:var(--eo-accent);flex:0 0 auto;}
.eo-pick-item[open]>.eo-pick-sum::before{content:"▾ ";}
.eo-pick-item.eo-open>.eo-pick-sum::before{content:"▾ ";}
.eo-pick-body{max-height:220px;overflow-y:auto;white-space:pre-wrap;word-break:break-word;
  font-size:12px;line-height:1.5;color:var(--eo-text-2);
  border:1px solid var(--eo-line);border-radius:7px;background:var(--eo-bg-soft);
  margin:2px 0 8px;padding:7px 9px;overscroll-behavior:contain;}

/* 输入 */
.eo-input{padding:6px 10px;border-radius:8px;border:1px solid var(--eo-line-strong);
  background:var(--eo-bg);color:var(--eo-text);font-size:13px;flex:1;min-width:0;}
.eo-input:focus{outline:2px solid var(--eo-line);outline-offset:0;}
.eo-textarea{width:100%;box-sizing:border-box;resize:vertical;line-height:1.6;
  font-family:inherit;margin-bottom:9px;}
/* 大纲原文编辑框：整份 YAML 直接改。
   底色和字色必须显式给——只挂 eo-textarea 不挂 eo-input 时是浏览器默认的深灰底白字，
   对着这份米黄界面像块补丁（2026-11-01 实测踩到）。等宽字是为了让缩进对齐看得出来。 */
.eo-outline-editor{
  background:var(--eo-bg);color:var(--eo-text);
  border:1px solid var(--eo-line);border-radius:9px;
  padding:10px 12px;margin-bottom:6px;
  font-family:ui-monospace,Consolas,"Courier New",monospace;
  font-size:12.5px;line-height:1.65;
  /* 2026-11-30 危晓要求：不横向滚动，长行自动折行。
     pre-wrap 保留原有换行与缩进（YAML 仍缩进敏感），只是把放不下的长行折到下一行；
     overflow-wrap/word-break 兜住无空格的长串（专名、连写英文），免得整段横向溢出。 */
  white-space:pre-wrap;overflow-wrap:break-word;word-break:break-word;
  overflow-y:auto;overflow-x:hidden;max-height:58dvh;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch;tab-size:2;min-height:320px;
}
.eo-outline-editor:focus{outline:2px solid var(--eo-line);outline-offset:0;
  border-color:var(--eo-line-strong);}
.eo-editor-stat{color:var(--eo-text-4);font-size:12px;margin:0 0 8px;}
.eo-editor-dirty{color:var(--eo-accent);font-weight:600;}

/* 节点行 */
.eo-node{padding:4px 6px;cursor:pointer;border-radius:6px;line-height:1.55;}
.eo-node:hover{background:var(--eo-bg-busy);}
.eo-node-on{color:var(--eo-ok);font-weight:600;}
.eo-node-suggest{color:var(--eo-accent-deep);background:var(--eo-bg-warm);}
.eo-suggest{display:flex;align-items:center;gap:8px;padding:3px 4px;border-bottom:1px dashed var(--eo-line);}
.eo-suggest span{flex:1;}

/* 运行日志框：自己滚动，进来就停在最新一条（2026-11-14 危晓反馈：日志页排版不像样）
   上一版这两行写的是 max-height:none;overflow:visible —— 与这条注释正好相反，
   于是日志框跟着整页一起变长，靠外层的 .eo-body 滚，renderLogPage 里那几行
   scrollTop = scrollHeight 落在一个根本不会滚的元素上，全是空转。
   现在定死高度上限、自己滚，用的是 dvh 而不是 vh：手机浏览器地址栏收放时 vh 不会变，
   用 vh 会出现「框比可视区还高，底部被地址栏挡掉」。 */
.eo-logbox{max-height:52dvh;min-height:120px;overflow-y:auto;overflow-x:auto;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch;
  font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.55;
  white-space:pre-wrap;word-break:break-word;}

/* 日志级别筛选按钮 */
.eo-logfilter{display:flex;flex-wrap:wrap;gap:6px;padding:2px 0 4px;}
.eo-filterbtn{padding:3px 10px;font-size:12px;}
.eo-filterbtn-on{background:var(--eo-accent-soft);color:var(--eo-dark);font-weight:700;}

/* 事件类型：次类型多选按钮 */
.eo-subtype-wrap{align-items:flex-start;}
.eo-subtypes{display:flex;flex-wrap:wrap;gap:5px;flex:1;}
.eo-subtype{padding:2px 9px;font-size:12px;line-height:1.5;}
.eo-subtype-on{background:var(--eo-accent-soft);color:var(--eo-dark);font-weight:700;border-color:var(--eo-accent-2);}

/* 事件参数：可折叠分组 + 大致/详细 */
.eo-prefgroup{margin:6px 0;border:1px solid var(--eo-line);border-radius:8px;background:var(--eo-bg);}
/* M16 事件链 */
.eo-chainmode{margin:6px 0 8px;}
/* 2026-12-02 危晓：按钮不随折叠收起。box 与 bar 是同一张卡的上中下三段：
   box 只去掉上边框，bar 只留底边框，并靠 margin-top:-9px 把两段合成一块看起来的卡。 */
.eo-chainbox{margin:8px 0 0;border:1px solid var(--eo-line-strong);border-bottom:none;border-radius:8px 8px 0 0;background:var(--eo-bg-warm);padding:8px 10px;}
.eo-chainbox .eo-sec-title{font-weight:600;color:var(--eo-text-2);font-size:13px;margin-bottom:6px;}
.eo-chainbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:-9px 0 8px;padding:6px 10px;border:1px solid var(--eo-line-strong);border-top:none;border-radius:0 0 8px 8px;background:var(--eo-bg-warm);}
.eo-chainlist{margin:6px 0;}
/* M16 链模式：每个节点一个折叠块 */
.eo-chainnodes{display:flex;flex-direction:column;gap:8px;margin:6px 0 10px;}
.eo-chainnode-box{margin:0;}
.eo-chainnode-prefs{padding:6px 0 0 6px;border-top:1px dashed var(--eo-line);margin-top:6px;}
.eo-chainnode-prefs .eo-sec{margin-top:8px;}
.eo-chainprefs{margin:4px 0 8px;padding:6px 8px;border:1px solid var(--eo-line);border-radius:8px;background:var(--eo-bg-warm);}
/* 2026-11-09 手机端显示修复（危晓：一眼看完文字，而不是只看得到开头几个字）。
   原来节点行是 display:flex 横排「编号 + 类型下拉 + 简介输入框」，
   手机宽度约 390px，减去编号 20px、下拉 96px、两处间距 12px，简介只剩 262px；
   再叠加 input 是单行框，长文本只能看到开头几个字。
   改成上下两行：第一行编号 + 类型，第二行简介独占整行、多行自适应。 */
.eo-chainnode{display:flex;flex-direction:column;gap:4px;margin:6px 0;}
.eo-chainnode .eo-chainnode-head{display:flex;gap:8px;align-items:center;}
.eo-chainnum{flex:0 0 20px;text-align:center;font-weight:600;color:var(--eo-text-2);font-size:12px;}
.eo-chainnode .eo-select{flex:0 0 auto;min-width:96px;max-width:50%;}
.eo-chaintype-txt{flex:0 0 auto;min-width:96px;max-width:50%;
  padding:4px 8px;border-radius:7px;border:1px solid var(--eo-line);
  background:var(--eo-bg-warm);color:var(--eo-text-2);font-size:12px;text-align:center;}

.eo-chainnode .eo-input{min-width:0;width:100%;box-sizing:border-box;}
/* 多行自适应框：默认一行高，内容多了自动撑高（脚本里按 scrollHeight 调）。
   2026-11-09 修：原来写成 .eo-chainnode .eo-auto / .eo-chainnode-edge .eo-auto，

   只在链骨架预览那两个容器里生效。节点配置里的衔接条件框在 .eo-nodetrig 里，
   两个选择器都不匹配，于是它用的是浏览器原生 textarea 样式——
   灰底、浅灰字、右下角一个缩放斜线柄，跟面板完全不搭（危晓截图报的）。
   直接挂类名本身，以后不管塞进哪个容器都一样。 */
.eo-auto{
  width:100%;box-sizing:border-box;resize:vertical;
  font:inherit;font-size:13px;line-height:1.5;min-height:2.2em;
  padding:6px 10px;border-radius:8px;border:1px solid var(--eo-line-strong);
  background:var(--eo-bg);color:inherit;
  -webkit-appearance:none;appearance:none;
  /* 2026-11-24 危晓：这个框的高度由脚本按内容算，不该出现滚动条。
     兜底一条——高度算差一两像素时也不给它一条竖滚条。 */
  overflow-y:hidden;
}
.eo-auto::placeholder{color:var(--eo-text-2);opacity:.55;}
.eo-auto:focus{outline:2px solid var(--eo-line);outline-offset:0;}


.eo-chaintri{margin:6px 0;}
/* 2026-11-09：节点配置里的衔接条件区 */
.eo-nodetrig{margin:8px 0 4px;padding:6px 8px;border:1px solid var(--eo-line);border-radius:8px;background:var(--eo-bg-warm);}
.eo-nodetrig{margin:8px 0 4px;padding:6px 8px;border:1px solid var(--eo-line);border-radius:8px;background:var(--eo-bg-warm);}
/* 2026-11-14：整块改成可折叠，summary 去掉默认三角、换成和别处一致的样式 */
.eo-nodetrig>summary{cursor:pointer;font-size:12px;color:var(--eo-text-3);list-style:none;}
.eo-nodetrig>summary::-webkit-details-marker{display:none;}
.eo-nodetrig>summary::before{content:"▸ ";color:var(--eo-accent);}
.eo-nodetrig[open]>summary::before{content:"▾ ";}
.eo-nodetrig[open]>summary{margin-bottom:6px;color:var(--eo-text-2);}
.eo-nodetrig-list{margin:4px 0;}
.eo-nodetrig-row{margin:6px 0;padding-bottom:6px;border-bottom:1px dashed var(--eo-line);}
.eo-nodetrig-row:last-child{border-bottom:none;padding-bottom:0;}
/* 2026-11-09：衔接条件挪进节点内部，挂在节点行下面，左边缩进对齐编号 */
.eo-chainnode-edge{margin:2px 0 6px 26px;padding-left:8px;border-left:2px solid var(--eo-line);}

.eo-chaingen{margin:6px 0;padding-top:4px;border-top:1px dashed var(--eo-line);}
.eo-chainwait{position:fixed;inset:0;background:var(--eo-mask-2);z-index:99999;
  display:flex;align-items:center;justify-content:center;}
.eo-chainwait-box{background:var(--eo-bg);border:1px solid var(--eo-line-strong);border-radius:10px;
  padding:14px 18px;max-width:420px;display:flex;flex-direction:column;gap:8px;}
.eo-chainwait-box .eo-hint{line-height:1.5;}
.eo-prefgroup-sum{cursor:pointer;padding:7px 10px;font-weight:600;color:var(--eo-text-2);font-size:13px;
  list-style:none;user-select:none;}
.eo-prefgroup-sum::-webkit-details-marker{display:none;}
.eo-prefgroup-sum::before{content:'▸ ';color:var(--eo-accent);}
.eo-prefgroup[open] .eo-prefgroup-sum::before{content:'▾ ';}
.eo-prefgroup-body{padding:2px 10px 8px;}
/* 设置页可折叠节（2026-11-04）：难度档位、事件类型、参数自定义项都用它 */
.eo-setsec{margin:4px 0 10px;border:1px solid var(--eo-line);border-radius:8px;padding:0 10px 6px;}
.eo-setsec-sum{cursor:pointer;padding:8px 2px;font-weight:700;color:var(--eo-text-2);font-size:13px;
  list-style:none;user-select:none;display:flex;align-items:center;gap:8px;}
.eo-setsec-sum::-webkit-details-marker{display:none;}
.eo-setsec-sum::before{content:'▸ ';color:var(--eo-accent);}
.eo-setsec[open] .eo-setsec-sum::before{content:'▾ ';}
.eo-setsec-title{flex:0 0 auto;}
.eo-setsec-hint{font-weight:400;font-size:12px;}
/* 偏好项的自定义输入行：缩进一格，表示从属于上面那个下拉 */
.eo-customrow{padding-left:6px;}
.eo-prefopt-row{align-items:flex-start;}
.eo-prefmode{display:flex;align-items:center;gap:6px;padding:2px 0 6px;}
.eo-modebtn{padding:3px 12px;font-size:12px;}
.eo-modebtn-on{background:var(--eo-accent-soft);color:var(--eo-dark);font-weight:700;}

/* 记忆来源的子项（shujuku 诊断） */
.eo-sub{margin:2px 0 6px 18px;padding:6px 10px;border-left:3px solid var(--eo-line-strong);background:var(--eo-bg);border-radius:0 6px 6px 0;}
.eo-sub-title{font-size:13px;font-weight:600;color:var(--eo-text-2);margin-bottom:2px;}

/* 盘点模式：标题上的问号 */
.eo-sec-inline{display:flex;align-items:center;gap:6px;}
/* 折叠块标题里同时挂着文字、问号和条目数：用 flex + gap 排开，
   否则小括号和问号会紧贴在文字上（2026-11-19 危晓） */
.eo-sum-title{display:flex;align-items:center;gap:6px;}
.eo-sum-note{margin-left:2px;font-weight:400;color:var(--eo-text-2);}
.eo-sum-btn{margin-left:auto;font-weight:400;font-size:12px;color:var(--eo-text-2);cursor:pointer;border:1px solid var(--eo-line);border-radius:6px;padding:1px 7px;}.eo-sum-btn:hover{color:var(--eo-text-1);background:var(--eo-bg-soft);}
.eo-help{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;
  border-radius:50%;border:1px solid var(--eo-accent);color:var(--eo-accent-deep);font-size:11px;font-weight:700;
  cursor:pointer;user-select:none;position:relative;background:var(--eo-hl-1);}
.eo-help:hover{background:var(--eo-hl-2);}
.eo-help-on{background:var(--eo-accent-soft);color:var(--eo-dark);}
.eo-tip{position:absolute;left:22px;top:-4px;width:260px;padding:8px 10px;border-radius:8px;
  background:var(--eo-dark);color:var(--eo-bg-warm);font-size:12px;font-weight:400;line-height:1.6;
  box-shadow:0 3px 12px var(--eo-mask-2);z-index:10;white-space:normal;}
/* 偏好项里的问号在行内偏右，提示框改成从问号正下方向右展开，
   否则 260px 的框会顶出面板右缘 */
.eo-help-inline .eo-tip{left:-6px;top:20px;}
/* 重置按钮旁边的问号：按钮外侧留白，点它只弹说明，不会误触重置 */
.eo-reset-row{display:flex;align-items:center;gap:8px;}

/* 盘点模式：三档各占一行 */
.eo-modes{display:flex;flex-direction:column;gap:5px;margin:4px 0;}
.eo-mode{display:flex;gap:8px;align-items:flex-start;padding:5px 8px;border-radius:6px;
  background:var(--eo-bg-soft);font-size:12px;line-height:1.6;color:var(--eo-text-6);}
.eo-mode-tag{flex:0 0 auto;font-weight:700;color:var(--eo-text-2);}

`;
        document.head.appendChild(style);
    }

    // ---------- 悬浮窗几何：参照 Izumi「泉此方悬浮窗」edge-dock ----------

    const FAB_DOCK_THRESHOLD = 24;   // 与展开盒边缘的距离小于此值即吸附
    const FAB_SAFE_PADDING = 4;      // 可用区内边距
    const FAB_DRAG_SLOP = 5;         // 位移阈值，超过才算拖动

    function fabIsMobile() {
        return (Number(window.innerWidth) || 0) <= 768;
    }

    /** 视口可用范围（扣掉安全区内边距） */
    function fabUsableBounds(edgeFlush) {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        // 吸附时左右贴到 0，自由悬浮时留一点内边距避免贴死角
        const padX = edgeFlush ? 0 : FAB_SAFE_PADDING;
        const padY = FAB_SAFE_PADDING;
        return {
            left: padX,
            right: Math.max(padX, vw - padX),
            top: padY,
            bottom: Math.max(padY, vh - padY),
        };
    }

    /** 展开状态下的尺寸。测量前临时去掉吸附类，否则量到的是竖条 */
    function fabExpandedSize() {
        if (!S.fabEl) return { width: 44, height: 44 };
        const folded = S.fabEl.classList.contains('eo-collapsed');
        if (folded) S.fabEl.classList.remove('eo-collapsed');
        try {
            const w = S.fabEl.offsetWidth;
            const h = S.fabEl.offsetHeight;
            return {
                width: w > 0 ? w : 44,
                height: h > 0 ? h : 44,
            };
        } finally {
            if (folded) S.fabEl.classList.add('eo-collapsed');
        }
    }

    /** 吸附时的命中区域。手机上给可见竖条留出额外的触摸余量 */
    function fabHitSize() {
        if (fabIsMobile()) {
            return { width: FAB_TAB_VISIBLE + 10, height: FAB_TAB_HEIGHT + 8 };
        }
        return { width: FAB_EXPANDED, height: 44 };
    }

    /** 把坐标夹进可用区，尺寸按展开盒算 */
    function clampFabPos(x, y) {
        const b = fabUsableBounds();
        const size = fabExpandedSize();
        return {
            x: Math.min(Math.max(b.left, x), Math.max(b.left, b.right - size.width)),
            y: Math.min(Math.max(b.top, y), Math.max(b.top, b.bottom - size.height)),
        };
    }

    /** 用展开后的完整盒子判断贴哪边 */
    function detectDockSide(anchor) {
        const b = fabUsableBounds(true);
        const size = fabExpandedSize();
        const clamped = clampFabPos(anchor.x, anchor.y);
        const dLeft = Math.abs(clamped.x - b.left);
        const dRight = Math.abs(b.right - clamped.x - size.width);
        if (dLeft <= FAB_DOCK_THRESHOLD && dLeft <= dRight) return 'left';
        if (dRight <= FAB_DOCK_THRESHOLD) return 'right';
        return null;
    }

    /** 吸附态的实际落点 */
    function fabDockPosition(side, y) {
        const b = fabUsableBounds(true);
        const hit = fabHitSize();
        const width = Math.min(hit.width, Math.max(0, b.right - b.left));
        const height = Math.min(hit.height, Math.max(0, b.bottom - b.top));
        return {
            x: side === 'right' ? b.right - width : b.left,
            y: Math.min(Math.max(b.top, y), Math.max(b.top, b.bottom - height)),
            width,
            height,
        };
    }

    /**
     * 应用悬浮窗位置。
     * state: { anchor: {x,y}, dock: 'left'|'right'|null }
     */
    function applyFabState(state, initial) {
        if (!S.fabEl) return;
        const st = state || {};
        const dock = st.dock || null;
        const anchor = clampFabPos(
            (st.anchor && st.anchor.x != null) ? st.anchor.x : FAB_SAFE_PADDING + 10,
            (st.anchor && st.anchor.y != null) ? st.anchor.y : 40,
        );

        S.fabEl.classList.toggle('eo-collapsed', !!dock);
        S.fabEl.classList.toggle('eo-dock-left', dock === 'left');
        S.fabEl.classList.toggle('eo-dock-right', dock === 'right');
        S.fabEl.classList.remove('eo-hover');

        if (dock) {
            const d = fabDockPosition(dock, anchor.y);
            S.fabEl.style.width = d.width + 'px';
            S.fabEl.style.height = d.height + 'px';
            S.fabEl.style.left = Math.round(d.x) + 'px';
            S.fabEl.style.top = Math.round(d.y) + 'px';
        } else {
            S.fabEl.style.width = '';
            S.fabEl.style.height = '';
            S.fabEl.style.left = Math.round(anchor.x) + 'px';
            S.fabEl.style.top = Math.round(anchor.y) + 'px';
        }
        S.fabEl.style.right = 'auto';

        if (initial) {
            S.fabEl.style.transition = 'none';
            requestAnimationFrame(() => { if (S.fabEl) S.fabEl.style.transition = ''; });
        }
    }

    function loadFabState() {
        const s = getSettings();
        const saved = s.ui.floatingPos || {};
        S.fabState = {
            anchor: {
                x: saved.anchor && Number.isFinite(saved.anchor.x) ? saved.anchor.x : 14,
                y: saved.anchor && Number.isFinite(saved.anchor.y) ? saved.anchor.y : 40,
            },
            dock: saved.dock === 'left' || saved.dock === 'right' ? saved.dock : null,
        };
    }

    function saveFabState() {
        const s = getSettings();
        // 2026-11-10 修（原第 15 条）：这里原来是两个来源混用。
        // anchor 取自一个早已失效的别名（loadFabState 整个替换了 S.fabState，别名还指着旧对象），
        // 永远读到初始值 {x:14,y:40}，于是拖完悬浮球、刷新又回左上角；
        // dock 却取的是新对象，两者不同步，pointercancel 时还会瞬移。
        // 现在两个字段都从 S.fabState 就地读。
        s.ui.floatingPos = { anchor: { ...S.fabState.anchor }, dock: S.fabState.dock };
        saveSettings();
    }

    function ensureFab() {
        const s = getSettings();
        if (!s.ui.floatingEnabled) {
            if (S.fabEl) { S.fabEl.remove(); S.fabEl = null; }
            return;
        }
        if (S.fabEl) return;

        loadFabState();

        S.fabEl = document.createElement('div');
        S.fabEl.id = 'eo_fab';
        S.fabEl.setAttribute('role', 'button');
        S.fabEl.tabIndex = 0;
        S.fabEl.innerHTML = '<span class="eo-fab-label">事件</span>';
        S.fabEl.title = '事件大纲';
        document.body.appendChild(S.fabEl);

        bindFabGestures(S.fabEl);
        applyFabState(S.fabState, true);

        window.addEventListener('resize', () => {
            if (!S.fabEl) return;
            S.fabState.anchor = clampFabPos(S.fabState.anchor.x, S.fabState.anchor.y);
            applyFabState(S.fabState);
        });
    }

    /** 从吸附态恢复成自由悬浮 */
    function restoreFab() {
        S.fabState.dock = null;
        S.fabState.anchor = clampFabPos(S.fabState.anchor.x, S.fabState.anchor.y);
        applyFabState(S.fabState);
        saveFabState();
    }

    /** 收起并吸附到指定侧 */
    function dockFab(side) {
        S.fabState.dock = side;
        applyFabState(S.fabState);
        saveFabState();
        showDockHintOnce();
    }

    /**
     * 吸附后球只剩一条竖条，不知道怎么恢复是第一次用最容易卡住的地方（2026-11-02）。
     * 提示只给一次，看过就记进设置，别每次都来打扰。
     */
    function showDockHintOnce() {
        const s = getSettings();
        if (s.ui.dockHintShown) return;
        s.ui.dockHintShown = true;
        saveSettings();
        toast('悬浮球已收起至边缘，轻点展开，拖出恢复悬浮', { ms: 6000 });
    }

    function activateFab() {
        if (S.fabState.dock) {
            // 吸附状态：只恢复，不打开面板
            restoreFab();
            return;
        }
        togglePanel(true);
    }

    /**
     * 手势绑定。参照 Izumi 的实现：
     * - 全程使用 Pointer Events，setPointerCapture 保证滑出元素也不断
     * - 位移 < 5px 视为点击，否则视为拖动
     * - 桌面端 pointerdown 时 preventDefault，移动端不阻止（避免影响滚动与合成事件）
     * - 点击统一由 pointerup 判定，原生 click 一律忽略
     */
    function bindFabGestures(el) {
        let gesture = null;
        let suppressClickUntil = 0;

        const finish = (cancelled) => {
            if (!gesture) return;
            const g = gesture;
            gesture = null;

            try { el.releasePointerCapture(g.id); } catch (e) { /* 忽略 */ }

            if (cancelled) {
                S.fabState.anchor = clampFabPos(g.anchor.x, g.anchor.y);
                S.fabState.dock = g.dock;
                applyFabState(S.fabState);
                suppressClickUntil = Date.now() + 320;
                return;
            }

            if (g.moved) {
                suppressClickUntil = Date.now() + 320;
                const side = detectDockSide(S.fabState.anchor);
                if (side) dockFab(side);
                else { S.fabState.dock = null; applyFabState(S.fabState); saveFabState(); }
                return;
            }

            // 轻点
            suppressClickUntil = Date.now() + 320;
            activateFab();
        };

        el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
        el.addEventListener('dragstart', (e) => e.preventDefault());

        el.addEventListener('pointerdown', (e) => {
            if (gesture) {
                if (e.pointerId !== gesture.id) finish(true);
                return;
            }
            if (e.button !== 0 || e.isPrimary === false) return;
            if (suppressClickUntil && Date.now() < suppressClickUntil) {
                suppressClickUntil = 0;
            }

            const mobile = fabIsMobile();
            if (!mobile) e.preventDefault();
            e.stopPropagation();

            const rect = el.getBoundingClientRect();
            gesture = {
                id: e.pointerId,
                moved: false,
                startX: e.clientX,
                startY: e.clientY,
                offsetX: e.clientX - (S.fabState.dock ? rect.left : S.fabState.anchor.x),
                offsetY: e.clientY - (S.fabState.dock ? rect.top : S.fabState.anchor.y),
                anchor: { ...S.fabState.anchor },
                dock: S.fabState.dock,
            };

            // 从吸附态按下：立即展开为完整图标
            if (S.fabState.dock) {
                gesture.offsetX = e.clientX - rect.left;
                gesture.offsetY = e.clientY - rect.top;
            }

            try { el.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
        });

        el.addEventListener('pointermove', (e) => {
            if (!gesture || e.pointerId !== gesture.id) return;
            if (!gesture.moved) {
                if (Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY) < FAB_DRAG_SLOP) return;
                gesture.moved = true;
                // 一旦开始拖，解除吸附，切到完整图标
                S.fabState.dock = null;
                el.classList.remove('eo-collapsed', 'eo-hover');
                el.classList.add('eo-dragging');
                el.style.width = '';
                el.style.height = '';
                el.style.transition = 'none';
            }
            if (e.cancelable) e.preventDefault();
            const p = clampFabPos(e.clientX - gesture.offsetX, e.clientY - gesture.offsetY);
            S.fabState.anchor = p;
            el.style.left = Math.round(p.x) + 'px';
            el.style.top = Math.round(p.y) + 'px';
            el.style.right = 'auto';
        });

        el.addEventListener('pointerup', (e) => {
            if (gesture && e.pointerId === gesture.id) {
                el.classList.remove('eo-dragging');
                el.style.transition = '';
                finish(false);
            }
        });

        for (const type of ['pointercancel', 'lostpointercapture']) {
            el.addEventListener(type, (e) => {
                if (gesture && e.pointerId === gesture.id) {
                    el.classList.remove('eo-dragging');
                    el.style.transition = '';
                    finish(true);
                }
            });
        }

        el.addEventListener('pointerenter', () => {
            if (!gesture && S.fabState.dock) el.classList.add('eo-hover');
        });
        el.addEventListener('pointerleave', () => {
            el.classList.remove('eo-hover');
        });

        // 原生 click 一律忽略：轻点已由 pointerup 处理
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
        }, true);

        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                activateFab();
            }
        });
    }

    function ensurePanel() {
        if (S.panelEl) return S.panelEl;

        S.backdropEl = document.createElement('div');
        S.backdropEl.id = 'eo_backdrop';
        document.body.appendChild(S.backdropEl);

        S.panelEl = document.createElement('div');
        S.panelEl.id = 'eo_panel';
        S.panelEl.innerHTML = `
<div class="eo-head" id="eo_panel_head">
  <span class="eo-title">事件大纲</span>
  <span class="eo-hint" id="eo_ver">v${VERSION}</span>
  <span class="eo-close" id="eo_close">✕ 关闭</span>
</div>
<div class="eo-busy" id="eo_busy">处理中…</div>
<div class="eo-confirmbar" id="eo_confirmbar">
  <span class="eo-confirm-text" id="eo_confirm_text"></span>
  <button type="button" class="eo-btn eo-btn-danger" id="eo_confirm_ok">确定</button>
  <button type="button" class="eo-btn" id="eo_confirm_cancel">取消</button>
</div>
<div class="eo-body" id="eo_body"></div>
<div class="eo-toasts" id="eo_toasts"></div>`;
        document.body.appendChild(S.panelEl);
        S.panelEl.querySelector('#eo_close').addEventListener('click', () => togglePanel(false));
        S.backdropEl.addEventListener('click', () => togglePanel(false));

        document.addEventListener('keydown', (ev) => {
            if (ev.key === 'Escape' && S.panelEl && S.panelEl.classList.contains('eo-open')) {
                togglePanel(false);
            }
        });
        return S.panelEl;
    }

    function togglePanel(force) {
        const p = ensurePanel();
        if (!S.backdropEl) ensurePanel();
        const open = force === undefined ? !p.classList.contains('eo-open') : force;
        p.classList.toggle('eo-open', open);
        if (S.backdropEl) S.backdropEl.classList.toggle('eo-open', open);
        // 2026-11-02 删掉这里原本的 document.body.style.overflow 写入（评审 7.3 附带项，危晓裁决 B）。
        // 酒馆 1.19 的 public/style.css 给 body 写了 overflow:hidden，遮罩 #eo_backdrop 又盖满视口吞掉点击与滚动，
        // 这行写成 hidden 等于没写，关面板写空串却会往别人共用的全局 body 样式里留下东西。
        // 4.1：面板和悬浮球同 z-index，球会盖在面板内容上。面板开着就把球藏起来
        if (S.fabEl) S.fabEl.style.visibility = open ? 'hidden' : '';
        if (open) {
            renderPanel();
            // 每次打开面板顺手校正一次条目位置，世界书被重排过也能自动纠正
            healEntryUids().then(n => { if (n) renderPanel(); })
                .catch(e => warn('校正条目位置失败', e));
        }
    }

    // 注册给 core/utils 的回调；core 不反向 import ui。
    setRepaintHandler(repaintPageImpl);
    setInvalidateSettingsEntriesHandler(invalidateSettingsEntriesImpl);
    setPanelProvider(ensurePanel);
import {
  countFloors,
} from './core/assemble.js';
import {
  ARCHIVE_LOG_MAX,
  CHAIN_NODE_CHOICES,
  DEFAULT_ENTRY_ORDER,
  DRAFT_CAP_MAX,
  DRAFT_CAP_MIN,
  EDIT_OUTER_ORDER,
  ENDINGS_HINT_MAX,
  ENTRY_PREFIX,
  EVENT_MAIN_TYPES,
  FAB_EXPANDED,
  FAB_TAB_HEIGHT,
  FAB_TAB_VISIBLE,
  LOG_LEVELS,
  LOG_LEVEL_LABEL,
  MAX_CHAIN_DRAFTS_DEFAULT,
  MAX_DRAFTS_DEFAULT,
  MAX_ENTRY_ORDER,
  MEMORY_SOURCES,
  NL,
  NPC_ALIGNMENTS,
  NPC_ALIGNMENT_NONE_LABEL,
  NPC_ALIGNMENT_NOTES,
  NPC_FIELD_PLACEHOLDERS,
  NSFW_INSPIRATION,
  OUTLINE_PACK_BY_NAME,
  PREF_AUTO_NEW,
  RUNTIME_LOG_MAX,
  S,
  SCENE_ELEMENTS,
  SCENE_RULE_FIELDS,
  STATUS_LABELS,
  SUB_AUTO,
  TASK_FIELDS,
  TRACKER_MODES,
  VERSION,
  WB_MAX_CHARS_MIN,
  WB_MAX_ENTRY_CHARS_MIN,
  chainNodeCountOf,
  chainNodeStateOf,
  chainUserEndings,
  clearArchivedLogs,
  clearChainDraft,
  compatiblePacksOf,
  contractMissingRequired,
  ctx,
  debug,
  debugEnabled,
  dropSessionMap,
  droppedUserEndings,
  editInnerOrder,
  error,
  flushArchivedLogsOnView,
  getArchivedLogs,
  getCurrentEvent,
  getMeta,
  getSettings,
  innerField,
  innerNodesOf,
  listEvents,
  loadChainDraft,
  log,
  markChainNodeDone,
  npcActivityEnabled,
  npcAlignNeighbors,
  npcFieldsOf,
  parseOutline,
  peekSessionForRun,
  saveChainDraft,
  saveMeta,
  saveMetaNow,
  saveSettings,
  sessionForRun,
  statusLabel,
  taskIsBlank,
  usableUserEndings,
  warn,
} from './core/base.js';
import {
  buildEntryContent,
  checkOutlineRefs,
  checkOutlineShape,
  clearSupersededEntries,
  closeEvent,
  commitDraft,
  confirmPending,
  createChainSkeleton,
  createEvent,
  discardDraft,
  dismissPending,
  draftCap,
  getProgressSet,
  makeMockDrafts,
  outlineToYaml,
  reconcileEventEntries,
  renderOutlineText,
  restoreVetoedNodes,
  resumeChainEvent,
  runChain,
  runInventory,
  saveDraftEdit,
  toggleNode,
  toggleProgress,
} from './core/flow.js';
import {
  OUTLINE_KEY_LABEL,
  labelOf,
  nodeId,
  nodeText,
} from './core/format.js';
import {
  testProfile,
} from './core/generate.js';
import {
  AUTO_EVERY_MAX,
  DEFAULT_DIFFICULTY_LEVELS,
  EVENT_SUB_TYPES,
  EVENT_TYPE_DEFAULT,
  FLOORS_MAX,
  FLOORS_MIN,
  MAX_SUB_TYPES,
  PREF_CUSTOM_OPTION,
  PREF_LEVEL_ITEM,
  PREF_PRESETS,
  autoByText,
  clampAutoEvery,
  clampFloors,
  customValueOf,
  defaultPrefs,
  endingsSpecOf,
  ensureGenPrefs,
  getDifficultyLevels,
  getDraftPrefs,
  getGroupModes,
  getMainTypes,
  getPrefPresetExtra,
  getSubTypes,
  getTypePrefs,
  isHardRowKey,
  loadGenForm,
  mainTypeOfOutline,
  matchPreset,
  persistGenForm,
  prefsForType,
  presetOptions,
  progressItemsOf,
  rebalanceFloorsOnModeChange,
  requirementItems,
  resetDraftPrefs,
  setTypePrefs,
  skeletonForType,
} from './core/prompts.js';
import {
  LOCAL_ONLY_OWNERS,
  appendCollapsibleSection,
  askConfirm,
  attachHelp,
  autoGrow,
  captureView,
  closeAllTips,
  copyText,
  discardPendingEdit,
  downloadText,
  el,
  failProgress,
  fileStamp,
  formRow,
  inputField,
  invalidateSettingsEntries,
  makeActivatable,
  markKey,
  maskKey,
  openPrefGroups,
  reloadProfileKey,
  renderProgress,
  repaintPage,
  resetProgress,
  restoreView,
  setBusy,
  setInvalidateSettingsEntriesHandler,
  setPanelProvider,
  setRepaintHandler,
  setSectionOpen,
  startProgress,
  step,
  toast,
  updateProfile,
} from './core/utils.js';
import {
  JIYAO_MODE_LABEL,
  MODE_LABEL,
  SHEET_CONCEPTS,
  collectSheetsFromChat,
  detectShujukuMode,
  diagnoseShujuku,
  findChronicleSheet,
  matchSheetConcept,
  resolveAdapter,
  resolveJiyaoMode,
} from './data/memory.js';
import {
  clampMaxChars,
  clampMaxEntryChars,
  clearWorldBookCache,
  collectWorldBooks,
  commentNameOf,
  currentChatTag,
  deleteEventEntry,
  deleteEventEntryLocked,
  describeWorldBookOutcome,
  eventOrderValue,
  findEventEntryUid,
  healEntryUids,
  pickWriteWorldBook,
  readWorldBook,
  readWorldBookWithTimeout,
  shouldIncludeTriggeredEntry,
  shouldIncludeWorldEntry,
  toWorkEntry,
  upsertEventEntry,
} from './data/worldbook.js';
import {
  renderNpcPage,
  renderNpcRefPicker,
} from './modes/npc-page.js';
import {
  NPC_KEYWORDS_INPUT_HINT,
  NPC_KEYWORDS_PLACEHOLDER,
  adoptNpcDraft,
  buildNpcEntryContent,
  createNpc,
  discardNpcDraft,
  getNpcActivityState,
  listAdoptedNpcs,
  listNpcActivityCandidates,
  listNpcDrafts,
  npcActivityRoleBook,
  npcActivityTextOf,
  npcAlignText,
  npcHasActivity,
  npcKeywordsWithName,
  revokeNpcDraft,
  runNpcActivityUpdate,
  saveAdoptedNpcEdit,
  saveNpcEdit,
  setNpcActivityEnabled,
  undoNpcActivityRevision,
} from './modes/npc.js';
import {
  adoptSceneDraft,
  buildSceneEntryContent,
  buildTaskEntryContent,
  createScene,
  discardSceneDraft,
  listAdoptedScenes,
  listSceneDrafts,
  makeSceneEditBuf,
  revokeSceneDraft,
  saveSceneEdit,
  sceneObjectTitle,
} from './modes/scene.js';
import {
  getTask,
  reconcileLegacySceneTaskRefs,
  renderGenTask,
  renderTaskDrafts,
  renderTaskRefPicker,
  snapshotTaskRef,
} from './modes/task.js';
export {
  CN_KEY_TO_EN,
  FAB_DOCK_THRESHOLD,
  FAB_DRAG_SLOP,
  FAB_SAFE_PADDING,
  KEEP_AS_IS,
  TABS,
  activateFab,
  activeTab,
  addBlockedEntry,
  addMenuButton,
  applyFabState,
  backdropEl,
  bindFabGestures,
  buildBlockedSection,
  buildDraftEditor,
  buildEndingRow,
  buildGoalSection,
  buildHintSection,
  buildInvActions,
  buildLikelihoodPicker,
  buildMainTypeOptions,
  buildSettingsEntries,
  buildSubTypePicker,
  buildThemeStyle,
  checkEditedRaw,
  clampFabPos,
  closeDraftEditor,
  collectSettingsEntries,
  computeSettingsEntries,
  countEnglishKeys,
  detectDockSide,
  dockFab,
  draftEditBuf,
  draftEditIssues,
  editCanonKey,
  editChildIndent,
  editKeyOfLine,
  editOrderPos,
  editSortBlocks,
  editSplitBlocks,
  editingDraftId,
  elAuto,
  ensureFab,
  ensurePanel,
  entriesForLookup,
  fabDockPosition,
  fabEl,
  fabExpandedSize,
  fabHitSize,
  fabIsMobile,
  fabUsableBounds,
  fetchModelList,
  injectStyle,
  invalidateSettingsEntriesImpl,
  inventorySummary,
  isAlreadyBlocked,
  isBlockedQuick,
  isPreviewing,
  keysToChinese,
  keysToEnglish,
  loadFabState,
  logFilter,
  logKeyword,
  makeDraftEditBuf,
  makePrefSelect,
  makeSectionLabel,
  makeSelect,
  matchBlockedEntries,
  mergedRuntimeLog,
  modelRawOf,
  npcActivityUndoBlockReason,
  openChainPreview,
  openProfiles,
  ownerOfEventEntry,
  pageLabel,
  paintMaintReports,
  panelEl,
  peekEntriesSnapshot,
  pendingDraftEditDirty,
  previewDraftIds,
  pullBlockedText,
  reconcileReport,
  regenChainNodes,
  reloadWorldBookEntries,
  removeBlockedEntry,
  removeBlockedEntryAt,
  renderAdoptedNpcList,
  renderChainContract,
  renderChainNodeEditor,
  renderChainPreview,
  renderDraftCard,
  renderDraftEditor,
  renderEventInventoryPage,
  renderExtraRow,
  renderGenChain,
  renderGenContract,
  renderGenDrafts,
  renderGenEndings,
  renderGenForm,
  renderGenGains,
  renderGenModeSwitch,
  renderGenNpc,
  renderGenPage,
  renderGenScene,
  renderGenSingle,
  renderGenStatus,
  renderInvPage,
  renderLogPage,
  renderNodeEndings,
  renderNpcActivityPage,
  renderNpcAlignNotes,
  renderNpcAlignRow,
  renderNpcCard,
  renderNpcDrafts,
  renderNpcEditBox,
  renderNsfwInspiration,
  renderPageSafe,
  renderPanel,
  renderPrefsBlock,
  renderRuntimeLogSection,
  renderSceneCard,
  renderSceneDrafts,
  renderSceneEditBox,
  renderSceneElements,
  renderSceneObjectList,
  renderSceneTask,
  renderSetAuto,
  renderSetBook,
  renderSetChain,
  renderSetDebug,
  renderSetLevels,
  renderSetMaint,
  renderSetMemory,
  renderSetModel,
  renderSetPage,
  renderSetPrefOptions,
  renderSetRetention,
  renderSetTrack,
  renderSetTypes,
  renderSetUi,
  renderSetWording,
  renderStatusSubtabs,
  reorderEditText,
  repaintPageImpl,
  repairEventEntries,
  repairFlash,
  repairPlan,
  repairPlanTodo,
  restoreChainDraft,
  restoreFab,
  saveFabState,
  scanEventEntryRepair,
  sceneBoxInit,
  setDebugFlash,
  settingsEntryCache,
  settingsEntryPending,
  settingsEntrySeq,
  settingsEntryStale,
  settingsPageGen,
  showDockHintOnce,
  showModelPicker,
  startChainRun,
  stripCodeFence,
  togglePanel,
  useChainDrafts,
  withButtonBusy,
  worldBookReload,
  wrapCodeFence,
};
