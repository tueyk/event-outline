    // ==================== 17. 待选任务（2026-12-14 危晓定） ====================
    //
    // 「任务」是第五个生成模式，与单事件、事件链、场景、NPC 并列。
    //
    // 与其它四个模式的根本差别：**不调模型**。用户把八项填好、点「生成」，
    // 扩展直接把这份内容存成一条待选任务——所谓「生成」只是「收下并入库」。
    //
    // 待选任务采用后写入世界书蓝灯条目；撤销删除条目并回到待选。
    // 同一对话最多一个已采用任务；任务不再被事件、事件链、场景引用。
    //
    // 存储跟着对话走，与 sceneDrafts、npcDrafts 同级，挂在 chat_metadata.event_outline.taskDrafts 下。

    /** 待选任务的存取容器 */
    function ensureTaskDrafts(meta) {
        const m = meta || getMeta();
        if (!m) return null;
        if (!m.taskDrafts || typeof m.taskDrafts !== 'object' || Array.isArray(m.taskDrafts)) m.taskDrafts = {};
        return m.taskDrafts;
    }

    function genTaskId() {
        return 'task-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5);
    }

    /** 本对话的全部任务，最近建的在最前 */
    function listTasks() {
        const d = ensureTaskDrafts();
        if (!d) return [];
        return Object.values(d)
            .filter(x => x && typeof x === 'object')
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    }

    function listDraftTasks() {
        return listTasks().filter(t => t.status === 'draft');
    }

    function listAdoptedTasks() {
        return listTasks().filter(t => t.status === 'active');
    }

    function getTask(id) {
        const d = ensureTaskDrafts();
        const k = String(id || '');
        if (!d || !k) return null;
        return d[k] || null;
    }

    /** 把八项整理成纯数据（丢掉空值，避免条目里出现「报酬：」这种空行） */
    function taskFieldsOf(src) {
        const out = {};
        for (const f of CONTRACT_FORM_FIELDS) {
            const v = contractFieldText(src && src[f.key]);
            if (v) out[f.key] = v;
        }
        return out;
    }

    /**
     * 新建一条待选任务（点「生成」时调）。
     * 不调模型、不写世界书；只是把用户填的内容存下来。
     */
    function createTask(opts) {
        const o = opts || {};
        const fields = taskFieldsOf(o.fields || {});
        // 2026-12-14 危晓：任务名必填，不再按诉求自动取名。
        // 校验放这里而不是只放界面：从别处调进来也拦得住。
        const name = String(o.name || '').trim();
        if (!name) throw new Error('任务名必填：起一个能认出它的短名');
        const missing = taskMissingRequired(fields);
        if (missing.length) throw new Error('任务尚缺必填项：' + missing.join('、'));
        const meta = getMeta();
        const d = ensureTaskDrafts(meta);
        if (!d) throw new Error('未取到聊天存档，无法保存待选任务');
        const id = genTaskId();
        d[id] = {
            id,
            name,
            fields,
            // 2026-12-14：委托方引用了哪个 NPC 一并存下，编辑保存后还能看到来源。
            // 引用的名字已经写进 fields.client，这里只留出处，不参与生成。
            clientRefs: Array.isArray(o.clientRefs) ? o.clientRefs.slice() : [],
            createdAt: new Date().toISOString(),
            chatId: (ctx() && ctx().chatId) || '',
            status: 'draft',
        };
        saveMetaNow();
        log('已收下待选任务「' + name + '」：' + Object.keys(fields).length + ' 项');
        return d[id];
    }

    /** 编辑保存任务；已采用任务同步改写世界书条目 */
    async function saveTask(id, patch) {
        const d = ensureTaskDrafts();
        const t = d && d[id];
        if (!t) throw new Error('未找到该待选任务');
        const p = patch || {};
        const nextName = p.name != null ? String(p.name).trim() : String(t.name || '').trim();
        if (!nextName) throw new Error('任务名不得为空');
        const nextFields = (p.fields && typeof p.fields === 'object')
            ? taskFieldsOf(p.fields) : taskFieldsOf(t.fields || {});
        const missing = taskMissingRequired(nextFields);
        if (missing.length) throw new Error('任务尚缺必填项：' + missing.join('、'));

        if (t.status === 'active') {
            if (S.busy) throw new Error('当前有操作正在进行，请稍后再试');
            setBusy(true, false, '正在保存任务…', 'adopt');
            try {
            const book = t.worldBook || pickWriteWorldBook().book;
            if (!book) throw new Error('无可写入的世界书');
            const chatId = String(t.chatId || (ctx() && ctx().chatId) || '');
            const comment = TASK_PREFIX + nextName + '｜chatId=' + chatId;
            const content = buildTaskEntryContent(nextFields, nextName);
            let res;
            try {
                res = await upsertSceneEntry(book, content, comment, t.entryUid, {
                    expectedComment: t.entryComment || '',
                });
            } catch (e) {
                if (e && e.written && e.uid != null) {
                    t.entryUid = e.uid;
                    t.entryComment = comment;
                    t.worldBook = book;
                    t.name = nextName;
                    t.fields = nextFields;
                    t.updatedAt = new Date().toISOString();
                    saveMetaNow();
                    error('已采用任务「' + nextName + '」的条目已写入（uid=' + e.uid + '）但校验未通过，已记账避免重复写入');
                }
                throw e;
            }
            t.entryUid = res.uid;
            t.entryComment = comment;
            t.worldBook = book;
            t.name = nextName;
            t.fields = nextFields;
            t.updatedAt = new Date().toISOString();
            saveMetaNow();
            log('已保存已采用任务「' + t.name + '」，同步更新世界书条目');
            if (!res.wasUpdate) {
                toast('原任务条目已不存在或编号已变化，已按新增写回并更新记录，请核对世界书。', { ms: 9000 });
            }
            return t;
            } finally {
                setBusy(false, true, null, 'adopt');
            }
        }

        t.name = nextName;
        t.fields = nextFields;
        t.updatedAt = new Date().toISOString();
        saveMetaNow();
        log('已保存待选任务「' + t.name + '」');
        return t;
    }

    /** 把任务块渲染成世界书条目正文（用户填的，不改写） */
    function buildTaskEntryContent(task, taskName) {
        const lines = [];
        lines.push('【任务】' + String(taskName || '未命名任务'));
        lines.push('');
        for (const f of TASK_FIELDS) {
            const v = taskFieldText(task && task[f.key]);
            if (v) lines.push('- ' + f.label + '：' + v);
        }
        return lines.join('\n').trim();
    }

    /** 改名入口（内部仍走 saveTask；待选卡不单设改名按钮，名称在编辑保存里改） */
    function renameTask(id, name) {
        return saveTask(id, { name });
    }

    /** 删除一条待选任务；已采用任务要先撤销 */
    function deleteTask(id) {
        const d = ensureTaskDrafts();
        const t = d && d[id];
        if (!t) throw new Error('未找到该待选任务');
        if (t.status === 'active') throw new Error('已采用任务请使用撤销，不能直接删除');
        delete d[id];
        saveMetaNow();
        log('已删除待选任务「' + (t.name || id) + '」');
        return { deleted: true };
    }

    /** 采用一条待选任务：写蓝灯任务条目，并记录条目归属 */
    async function adoptTask(id) {
        const d = ensureTaskDrafts();
        const t = d && d[id];
        if (!t) throw new Error('未找到该待选任务');
        if (S.busy) throw new Error('当前有操作正在进行，请稍后再试');
        if (t.status !== 'draft') throw new Error('该任务不是待选状态');
        const active = listAdoptedTasks();
        if (active.length) {
            throw new Error('当前已有已采用任务「' + (active[0].name || active[0].id) + '」，请先撤销它再采用新任务');
        }
        const name = String(t.name || '').trim();
        if (!name) throw new Error('任务名不得为空');
        const missing = taskMissingRequired(t.fields || {});
        if (missing.length) throw new Error('任务尚缺必填项：' + missing.join('、'));
        const pick = pickWriteWorldBook();
        const book = t.worldBook || pick.book;
        if (!book) throw new Error(pick.reason);

        setBusy(true, false, '正在写入世界书…', 'adopt');
        try {
            const chatId = String(t.chatId || (ctx() && ctx().chatId) || '');
            const comment = TASK_PREFIX + name + '｜chatId=' + chatId;
            const content = buildTaskEntryContent(t.fields || {}, name);
            let res;
            try {
                res = await upsertSceneEntry(book, content, comment, t.entryUid);
            } catch (e) {
                if (e && e.written && e.uid != null) {
                    t.entryUid = e.uid;
                    t.entryComment = comment;
                    t.worldBook = book;
                    t.status = 'active';
                    t.adoptedAt = new Date().toISOString();
                    saveMetaNow();
                    error('采用任务「' + name + '」时条目已写入（uid=' + e.uid + '）但校验未通过，已记账避免重复写入');
                }
                throw e;
            }
            t.entryUid = res.uid;
            t.entryComment = comment;
            t.worldBook = book;
            t.status = 'active';
            t.adoptedAt = new Date().toISOString();
            saveMetaNow();
            log('已采用任务「' + name + '」，条目 uid=' + t.entryUid);
            toast('已写入世界书。查看或手动编辑世界书前请先刷新页面（F5），否则基于旧数据修改会覆盖本次内容', { ms: 9000 });
            return t;
        } finally {
            setBusy(false, true, null, 'adopt');
        }
    }

    /** 撤销已采用任务：删任务条目，任务回到待选 */
    async function revokeTask(id) {
        const d = ensureTaskDrafts();
        const t = d && d[id];
        if (!t) throw new Error('未找到该任务');
        if (S.busy) throw new Error('当前有操作正在进行，请稍后再试');
        if (t.status !== 'active') throw new Error('该任务不是已采用状态');
        setBusy(true, false, '正在撤销…', 'adopt');
        try {
            const book = t.worldBook || pickWriteWorldBook().book;
            if (t.entryUid != null) {
                if (!book) throw new Error('无可写入的世界书');
                try {
                    await deleteSceneEntry(book, t.entryUid, t.entryComment);
                } catch (e) {
                    error('撤销任务「' + (t.name || id) + '」失败：' + (e && e.message || e));
                    throw e;
                }
            }
            t.status = 'draft';
            delete t.entryUid;
            delete t.entryComment;
            delete t.worldBook;
            delete t.adoptedAt;
            saveMetaNow();
            log('已撤销任务「' + (t.name || id) + '」，回到待选');
            toast('已从世界书删除。刷新页面（F5）后世界书面板才会同步', { ms: 9000 });
            return t;
        } finally {
            setBusy(false, true, null, 'adopt');
        }
    }

    // ---------- 界面：任务模式（生成页）----------

    /**
     * 任务模式的生成页：八项手填 + 任务名 + 「收进待选」。
     *
     * 与其它模式不同的地方：按钮叫「收进待选」，不叫「生成」，因为这一步不调模型；
     * 采用在待选任务卡片上操作。
     */
    function renderGenTask(page, prefs) {
        if (!prefs.__taskForm || typeof prefs.__taskForm !== 'object') {
            prefs.__taskForm = { name: '', fields: {} };
        }
        const tf = prefs.__taskForm;
        if (!tf.fields || typeof tf.fields !== 'object') tf.fields = {};
        const save = () => { persistGenForm(); };

        page.appendChild(el('div', 'eo-sec eo-sec-inline', '任务'));
        page.appendChild(formRow('任务名', inputField({
            value: tf.name,
            placeholder: '必填：起一个能认出它的短名',
            onCommit: v => { tf.name = v; save(); },
        }), { required: true }));

        for (const f of CONTRACT_FORM_FIELDS) {
            const row = el('div', 'eo-row');
            const lab = el('span', null, f.label);
            if (f.required === true) {
                const star = el('span', null, '*');
                star.style.color = 'var(--eo-danger)';
                star.style.marginLeft = '1px';
                lab.appendChild(star);
                lab.title = '必填';
            }
            row.appendChild(lab);
            const inp = el('input', 'eo-input');
            inp.type = 'text';
            inp.placeholder = f.hint || '';
            inp.value = String(tf.fields[f.key] || '');
            inp.addEventListener('input', () => {
                tf.fields[f.key] = inp.value;
                save();
            });
            row.appendChild(inp);
            page.appendChild(row);

            // 2026-12-14 危晓：委托方可以引用 NPC。
            // 引用是**额外**入口：选中后名字写进上面那一栏，文本框照旧能手改——
            // 组织、行会这类没有对应 NPC 的委托方仍按手写处理。
            if (f.key === 'client') {
                if (!Array.isArray(tf.clientRefs)) tf.clientRefs = [];
                const refWrap = el('div', 'eo-npref-wrap');
                refWrap.appendChild(el('div', 'eo-hint', '引用已生成或已检索的NPC：'));
                refWrap.appendChild(renderNpcRefPicker(tf.clientRefs, (refs) => {
                    // 一次只能引一个（与场景 NPC 引用同一口径）
                    tf.clientRefs = refs;
                    const names = refs.map(r => String(r.name || '')).filter(Boolean).join('、');
                    if (names) {
                        tf.fields.client = names;
                        inp.value = names;
                    }
                    save();
                }));
                page.appendChild(refWrap);
            }
        }

        const actRow = el('div', 'eo-row');
        actRow.style.marginTop = '8px';
        const btn = el('button', 'eo-btn eo-primary eo-press', '收进待选');
        btn.type = 'button';
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
                const miss = taskMissingRequired(taskFieldsOf(tf.fields));
                if (!String(tf.name || '').trim()) miss.unshift('任务名');
                if (miss.length) throw new Error('尚缺必填项：' + miss.join('、'));
                createTask({ name: tf.name, fields: tf.fields, clientRefs: tf.clientRefs });
                // 收下之后清空表单，避免连着点两次存出两条一样的
                prefs.__taskForm = { name: '', fields: {} };
                save();
                repaintPage();
            } catch (err) {
                toast(String((err && err.message) || err), { ms: 5000 });
            }
        });
        actRow.appendChild(btn);
        page.appendChild(actRow);
    }

    /** 待选任务与已采用任务列表 */
    function renderTaskDrafts(page) {
        const pending = listDraftTasks();
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '待选任务（' + pending.length + '）'));
        if (pending.length) {
            const box = el('div', 'eo-nplist-wrap');
            for (const t of pending) box.appendChild(renderTaskCard(t, false));
            page.appendChild(box);
        }
        const adopted = listAdoptedTasks();
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '已采用任务（' + adopted.length + '）'));
        if (adopted.length) {
            const box = el('div', 'eo-nplist-wrap');
            for (const t of adopted) box.appendChild(renderTaskCard(t, true));
            page.appendChild(box);
        }
    }

    function renderTaskCard(t, isAdopted) {
        const item = el('div', 'eo-draft');
        const head = el('div', 'eo-draft-head');
        head.appendChild(el('span', 'eo-draft-name', t.name || '未命名任务'));
        const n = Object.keys(t.fields || {}).length;
        const stamp = isAdopted ? (t.adoptedAt || t.createdAt) : t.createdAt;
        head.appendChild(el('span', 'eo-draft-meta',
            n + ' 项　' + String(stamp || '').slice(0, 19).replace('T', ' ')));
        item.appendChild(head);

        const brief = contractFieldText((t.fields && t.fields.request) || '');
        if (brief) item.appendChild(el('div', 'eo-draft-brief', brief));

        const acts = el('div', 'eo-draft-acts');
        const lookActs = el('div', 'eo-draft-acts-look');
        const useActs = el('div', 'eo-draft-acts-use');

        const btnLook = el('button', 'eo-btn eo-btn-toggle' + (t.__showBody ? ' eo-on' : ''), '预览');
        btnLook.type = 'button';
        btnLook.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            t.__showBody = !t.__showBody;
            repaintPage();
        });
        lookActs.appendChild(btnLook);

        const btnEdit = el('button', 'eo-btn eo-btn-toggle' + (t.__editing ? ' eo-on' : ''), '编辑');
        btnEdit.type = 'button';
        btnEdit.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            t.__editing = !t.__editing;
            if (t.__editing) t.__buf = null;
            repaintPage();
        });
        lookActs.appendChild(btnEdit);

        if (isAdopted) {
            const btnRevoke = el('button', 'eo-btn', '撤销');
            btnRevoke.type = 'button';
            btnRevoke.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const ok = await askConfirm('撤销已采用任务「' + (t.name || '未命名任务')
                    + '」？世界书条目会被删除，任务回到待选，内容保留。');
                if (!ok) return;
                try {
                    await revokeTask(t.id);
                    repaintPage();
                } catch (err) {
                    error('撤销任务失败：' + (err && err.message || err));
                    toast('撤销失败：' + (err && err.message || err));
                    repaintPage();
                }
            });
            useActs.appendChild(btnRevoke);
        } else {
            const btnDel = el('button', 'eo-btn', '删除');
            btnDel.type = 'button';
            btnDel.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                    deleteTask(t.id);
                    repaintPage();
                } catch (err) { toast(String((err && err.message) || err), { ms: 5000 }); }
            });
            useActs.appendChild(btnDel);

            const btnUse = el('button', 'eo-btn eo-primary eo-press', '采用');
            btnUse.type = 'button';
            btnUse.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                    await adoptTask(t.id);
                    repaintPage();
                } catch (err) {
                    error('采用任务失败：' + (err && err.message || err));
                    toast('采用失败：' + (err && err.message || err));
                    repaintPage();
                }
            });
            useActs.appendChild(btnUse);
        }

        acts.appendChild(lookActs);
        acts.appendChild(useActs);
        item.appendChild(acts);

        if (t.__showBody) {
            const body = el('div', 'eo-draft-body');
            body.appendChild(el('div', 'eo-outline-text', buildTaskEntryContent(t.fields, t.name)));
            item.appendChild(body);
        }

        if (t.__editing) item.appendChild(renderTaskEditBox(t));
        return item;
    }

    /** 编辑框：八项逐项可改，保存才写回（与待选场景的编辑一致） */
    function renderTaskEditBox(t) {
        if (!t.__buf || typeof t.__buf !== 'object') {
            t.__buf = { name: t.name || '', fields: Object.assign({}, t.fields || {}) };
        }
        const buf = t.__buf;
        const wrap = el('div', 'eo-draft-body eo-draft-edit');
        wrap.appendChild(el('div', 'eo-hint', t.status === 'active'
            ? '所改者为这一条已采用任务；保存后会同步改写世界书条目。'
            : '所改者为这一条待选任务；保存后内容立即更新。'));

        wrap.appendChild(formRow('任务名', inputField({
            value: buf.name,
            onCommit: v => { buf.name = v; },
        })));
        for (const f of CONTRACT_FORM_FIELDS) {
            wrap.appendChild(formRow(f.label, inputField({
                value: buf.fields[f.key] || '',
                placeholder: f.hint,
                multi: true,
                rows: 1,
                onCommit: v => { buf.fields[f.key] = v; },
            }), { required: !!f.required }));
        }

        const row = el('div', 'eo-row');
        const btnSave = el('button', 'eo-btn eo-primary eo-press', '保存编辑');
        btnSave.type = 'button';
        btnSave.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
                const miss = taskMissingRequired(taskFieldsOf(buf.fields));
                if (miss.length) throw new Error('尚缺必填项：' + miss.join('、'));
                await saveTask(t.id, { name: buf.name, fields: buf.fields });
                t.__editing = false;
                t.__buf = null;
                repaintPage();
            } catch (err) {
                toast('保存失败：' + ((err && err.message) || err), { ms: 5000 });
            }
        });
        row.appendChild(btnSave);

        const btnCancel = el('button', 'eo-btn', '取消');
        btnCancel.type = 'button';
        btnCancel.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            t.__editing = false;
            t.__buf = null;
            repaintPage();
        });
        row.appendChild(btnCancel);
        wrap.appendChild(row);
        return wrap;
    }

import {
  CONTRACT_FORM_FIELDS,
  S,
  TASK_PREFIX,
  TASK_FIELDS,
  contractFieldText,
  ctx,
  error,
  getMeta,
  log,
  saveMetaNow,
  taskFieldText,
  taskMissingRequired,
} from '../core/base.js';
import {
  persistGenForm,
} from '../core/prompts.js';
import {
  askConfirm,
  el,
  formRow,
  inputField,
  repaintPage,
  setBusy,
  toast,
} from '../core/utils.js';
import {
  renderNpcRefPicker,
} from './npc-page.js';
import {
  deleteSceneEntry,
  pickWriteWorldBook,
  upsertSceneEntry,
} from '../data/worldbook.js';
export {
  adoptTask,
  buildTaskEntryContent,
  createTask,
  deleteTask,
  ensureTaskDrafts,
  genTaskId,
  getTask,
  listAdoptedTasks,
  listDraftTasks,
  listTasks,
  renameTask,
  renderGenTask,
  renderTaskCard,
  renderTaskDrafts,
  renderTaskEditBox,
  revokeTask,
  saveTask,
  taskFieldsOf,
};
