    // ==================== 17. 待选任务（2026-12-14 危晓定） ====================
    //
    // 「任务」是第五个生成模式，与单事件、事件链、场景、NPC 并列。
    //
    // 与其它四个模式的根本差别：**不调模型**。用户把八项填好、点「生成」，
    // 扩展直接把这份内容存成一条待选任务——所谓「生成」只是「收下并入库」。
    //
    // 待选任务的用途只有一个：被事件、事件链、场景**引用**。它不写世界书，也没有采用这一步。
    //
    // 快照时点（危晓定）：**点击生成事件/场景/事件链的那一刻**才按引用取一份内容写进本次记录。
    // 也就是说，引用只记「用的是哪一条」；生成之后再去改这条任务，不影响已有的待选结果。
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

    /** 本对话的全部待选任务，最近建的在最前（2026-12-14：不做排序） */
    function listTasks() {
        const d = ensureTaskDrafts();
        if (!d) return [];
        return Object.values(d)
            .filter(x => x && typeof x === 'object')
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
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
        };
        saveMetaNow();
        log('已收下待选任务「' + name + '」：' + Object.keys(fields).length + ' 项');
        return d[id];
    }

    /** 编辑保存一条待选任务（危晓定：想改只能走编辑保存，与待选场景一致） */
    function saveTask(id, patch) {
        // 旧存档里的待选场景可能还没记 taskRefId，先按字段唯一匹配补上，再同步本次修改。
        reconcileLegacySceneTaskRefs();
        const d = ensureTaskDrafts();
        const t = d && d[id];
        if (!t) throw new Error('未找到该待选任务');
        const p = patch || {};
        // 2026-12-14 危晓：任务名必填，编辑时也一样，不许清空
        if (p.name != null) {
            const nm = String(p.name).trim();
            if (!nm) throw new Error('任务名不得为空');
            t.name = nm;
        }
        if (p.fields && typeof p.fields === 'object') t.fields = taskFieldsOf(p.fields);
        t.updatedAt = new Date().toISOString();
        const synced = syncTaskToPendingScenes(id);
        saveMetaNow();
        log('已保存待选任务「' + t.name + '」' + (synced ? '，同步 ' + synced + ' 个待选场景的任务快照' : ''));
        return t;
    }

    /** 把待选任务转成场景草稿里 task 快照的形状（八项字段 + taskName） */
    function taskSnapshotForScene(t) {
        if (!t) return {};
        return Object.assign({}, taskFieldsOf(t.fields || {}), { taskName: t.name });
    }

    /**
     * 兼容旧存档：早期生成的待选场景没有 taskRefId，无法直接知道出自哪条待选任务。
     * 只在能凭八项字段唯一确认（至少两项相同且没有并列）时补上引用，并同步到当前任务内容。
     * 已有 taskRefId 的记录不动；匹配不到或有并列的记录保持原快照，不做猜测。
     */
    function reconcileLegacySceneTaskRefs() {
        const meta = getMeta();
        const drafts = meta && meta.sceneDrafts;
        const tasks = listTasks();
        if (!drafts || !tasks.length) return 0;
        let linked = 0;
        for (const d of Object.values(drafts)) {
            if (!d || d.status !== 'draft' || d.taskRefId || taskIsBlank(d.task)) continue;
            const snap = d.task || {};
            const scored = tasks.map((t) => {
                let same = 0;
                for (const f of TASK_FIELDS) {
                    const a = String(taskFieldText(snap[f.key])).trim();
                    const b = String(taskFieldText(t.fields && t.fields[f.key])).trim();
                    if (a && b && a === b) same++;
                }
                return { t, same };
            }).sort((a, b) => b.same - a.same);
            const best = scored[0];
            const second = scored[1];
            if (!best || best.same < 2) continue;
            if (second && second.same === best.same) continue;
            d.taskRefId = best.t.id;
            d.task = taskSnapshotForScene(best.t);
            d.taskName = best.t.name;
            if (d.scene && typeof d.scene === 'object') d.scene.taskName = best.t.name;
            linked++;
        }
        return linked;
    }

    /** 待选任务保存后，把修改同步到仍处于待选且引用了它的场景草稿；已采用场景不动 */
    function syncTaskToPendingScenes(id) {
        const t = getTask(id);
        const meta = getMeta();
        const drafts = meta && meta.sceneDrafts;
        if (!t || !drafts) return 0;
        let synced = 0;
        for (const d of Object.values(drafts)) {
            if (!d || d.status !== 'draft' || d.taskRefId !== id) continue;
            d.task = taskSnapshotForScene(t);
            d.taskName = t.name;
            if (d.scene && typeof d.scene === 'object') d.scene.taskName = t.name;
            synced++;
        }
        return synced;
    }

    /** 改名入口（内部仍走 saveTask；待选卡不单设改名按钮，名称在编辑保存里改） */
    function renameTask(id, name) {
        return saveTask(id, { name });
    }

    /**
     * 删除一条待选任务。
     *
     * 已经被引用的地方不拦：引用只在生成时取内容，已生成的待选不受影响；
     * 尚未生成的地方引用了它，生成时会因为取不到内容而报错——这与 NPC 引用断链同一口径。
     * 这里只把「有几处还引用着」报出来，让用户自己决定。
     */
    function deleteTask(id) {
        const d = ensureTaskDrafts();
        const t = d && d[id];
        if (!t) throw new Error('未找到该待选任务');
        const users = countTaskRefs(id);
        delete d[id];
        saveMetaNow();
        log('已删除待选任务「' + (t.name || id) + '」' + (users ? '（另有 ' + users + ' 处仍引用它）' : ''));
        return { deleted: true, refs: users };
    }

    /**
     * 统计本对话里还有几处表单正引用着这条任务。
     * 单事件、链级、场景三处各查一遍；只数「引用还在」的，不数已生成的历史记录。
     */
    function countTaskRefs(id) {
        const want = String(id || '');
        if (!want) return 0;
        let n = 0;
        const walk = (prefs) => {
            if (!prefs || typeof prefs !== 'object') return;
            const refs = [prefs.contractRef, prefs.__chainContractRef];
            const sf = prefs.__sceneForm;
            if (sf && sf.taskRef) refs.push(sf.taskRef);
            for (const r of refs) if (r && String(r.id || '') === want) n++;
        };
        walk(S.draftPrefs);
        return n;
    }

    /**
     * 按引用取一份任务内容（快照）。
     *
     * 取不到就抛错：引用断了不静默降级——生成一半没有任务，比停下来说清楚更糟。
     * 返回的就是八项字段的副本，调用方直接写进 contract / task，不留 id。
     */
    function snapshotTaskRef(ref) {
        const r = ref || {};
        const id = String(r.id || '');
        if (!id) return null;
        const t = getTask(id);
        if (!t) {
            throw new Error('引用的待选任务已不存在：' + String(r.name || id) + '。请到「任务」模式重新选一条');
        }
        return {
            name: t.name,
            fields: Object.assign({}, t.fields),
        };
    }

    /**
     * 生成前把「引用」落实成「内容」，写进本次运行用的 prefs 字段。
     *
     * 三个模式各有一个存放任务内容的键：
     *   单事件   contractRef   → prefs.contract
     *   事件链   __chainContractRef → prefs.__chainContract
     *   场景     sf.taskRef    → 由调用处直接取快照（场景的 task 还带 taskName）
     *
     * 只在**点生成那一刻**调。写进去的是快照的副本，改待选任务不会回头影响它。
     * 没引用就什么都不做——任务是可选项，不提示、不拦截。
     */
    function applyTaskRefToPrefs(prefs, refKey, targetKey) {
        if (!prefs || typeof prefs !== 'object') return;
        const ref = prefs[refKey];
        if (!ref || !ref.id) return;
        const snap = snapshotTaskRef(ref);
        prefs[targetKey] = Object.assign({}, snap.fields);
        // 旧开关也一并置真：提示词与写条目那边判断「有没有委托」读的是它
        if (targetKey === 'contract') prefs.contractOn = true;
        if (targetKey === '__chainContract') prefs.__chainContractOn = true;
    }

    // ---------- 界面：任务模式（生成页）----------

    /**
     * 任务模式的生成页：八项手填 + 任务名 + 「收进待选」。
     *
     * 与其它模式不同的两处摆在明面上：按钮叫「收进待选」，不叫「生成」，
     * 因为这一步不调模型；页面上也不出现「采用」。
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
                const miss = contractMissingRequired(taskFieldsOf(tf.fields));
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

    /** 待选任务列表：预览、编辑保存、删除 */
    function renderTaskDrafts(page) {
        const list = listTasks();
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '待选任务（' + list.length + '）'));
        if (!list.length) {
            return;
        }
        const box = el('div', 'eo-nplist-wrap');
        for (const t of list) box.appendChild(renderTaskCard(t));
        page.appendChild(box);
    }

    function renderTaskCard(t) {
        const item = el('div', 'eo-draft');
        const head = el('div', 'eo-draft-head');
        head.appendChild(el('span', 'eo-draft-name', t.name || '未命名任务'));
        const n = Object.keys(t.fields || {}).length;
        head.appendChild(el('span', 'eo-draft-meta',
            n + ' 项　' + String(t.createdAt || '').slice(0, 19).replace('T', ' ')));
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

        const btnDel = el('button', 'eo-btn', '删除');
        btnDel.type = 'button';
        btnDel.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
                const r = deleteTask(t.id);
                if (r.refs) toast('已删除；另有 ' + r.refs + ' 处表单仍引用它，生成前请重选', { ms: 6000 });
                repaintPage();
            } catch (err) { toast(String((err && err.message) || err), { ms: 5000 }); }
        });
        useActs.appendChild(btnDel);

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
        wrap.appendChild(el('div', 'eo-hint', '所改者为这一条待选任务；保存后，之后新引用的地方取到的是新内容，已生成的不受影响。'));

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
        btnSave.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
                const miss = contractMissingRequired(taskFieldsOf(buf.fields));
                if (miss.length) throw new Error('尚缺必填项：' + miss.join('、'));
                saveTask(t.id, { name: buf.name, fields: buf.fields });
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

    /**
     * 「引用待选任务」选择器：三处表单共用。
     *
     * 与原 NPC 引用选择器同一套外观与手感：下拉里选一条，选中后整块只读、显示引自哪一条。
     * 不同点：任务引用**不提供手填**（2026-12-14 危晓：三处的任务块去掉，任务只能来自这里）。
     *
     * @param ref   当前引用 { id, name } 或 null
     * @param onChange 选中/取消时回调，传入 { id, name } 或 null
     */
    function renderTaskRefPicker(ref, onChange) {
        const wrap = el('div', 'eo-npref');
        const cur = ref && ref.id ? ref : null;
        const addRow = el('div', 'eo-row');
        const sel = document.createElement('select');
        sel.className = 'eo-sel';

        const list = listTasks();
        const opt0 = document.createElement('option');
        opt0.value = '';
        opt0.textContent = list.length ? '（不引用任务）' : '（还没有待选任务，先到「任务」模式收一条）';
        sel.appendChild(opt0);
        for (const t of list) {
            const o = document.createElement('option');
            o.value = t.id;
            o.textContent = String(t.name || '未命名任务');
            sel.appendChild(o);
        }
        // 引用指向的那条已经不在了：照样显示出来，让人看得见、改得掉
        if (cur && !list.some(t => t.id === cur.id)) {
            const o = document.createElement('option');
            o.value = cur.id;
            o.textContent = String(cur.name || cur.id) + '（已删除）';
            sel.appendChild(o);
        }
        sel.value = cur ? cur.id : '';

        let last = sel.value;
        sel.addEventListener('change', () => {
            const id = String(sel.value || '');
            if (!id) { last = ''; onChange(null); repaintPage(); return; }
            const t = getTask(id);
            last = id;
            onChange(t ? { id: t.id, name: t.name } : { id, name: String((cur && cur.name) || '') });
            repaintPage();
        });
        addRow.appendChild(sel);
        wrap.appendChild(addRow);

        if (cur) {
            const t = getTask(cur.id);
            if (!t) {
                wrap.appendChild(el('div', 'eo-hint',
                    '引自《' + String(cur.name || cur.id) + '》，但该任务已被删除，生成前请重选。'));
            }
        }
        return wrap;
    }
import {
  CONTRACT_FORM_FIELDS,
  S,
  TASK_FIELDS,
  contractFieldText,
  contractMissingRequired,
  ctx,
  getMeta,
  log,
  saveMetaNow,
  taskFieldText,
  taskIsBlank,
} from '../core/base.js';
import {
  persistGenForm,
} from '../core/prompts.js';
import {
  el,
  formRow,
  inputField,
  repaintPage,
  toast,
} from '../core/utils.js';
import {
  renderNpcRefPicker,
} from './npc-page.js';
import {
  buildTaskEntryContent,
} from './scene.js';
export {
  applyTaskRefToPrefs,
  countTaskRefs,
  createTask,
  deleteTask,
  ensureTaskDrafts,
  genTaskId,
  getTask,
  listTasks,
  reconcileLegacySceneTaskRefs,
  renameTask,
  renderGenTask,
  renderTaskCard,
  renderTaskDrafts,
  renderTaskEditBox,
  renderTaskRefPicker,
  saveTask,
  snapshotTaskRef,
  syncTaskToPendingScenes,
  taskFieldsOf,
  taskSnapshotForScene,
};
