    // ==================== 15. NPC 页：读世界书自带的角色条目（2026-12-14） ====================
    //
    // 需求：`02_需求/20261213-2357-危晓-NPC页-需求.md`（判定口径 2026-12-14 改为「模型检索」）。
    //
    // 与上一个片段（`16-npc.js`）分属两件事：那边生成新角色并采用；这边读取世界书中既有的角色条目，
    // 原样列出。本页只读，不写世界书、不采用、不编辑。
    //
    // 判据交由模型承担的原因：2026-12-14 在云酒馆实测 12 本书，人物条目的命名形式
    // 涵盖 `角色/名字`、`[角色] 名字`、`角色:名字`、`名字 · 重塑` 等多种写法，
    // 另有依正文 `<char_XXXX>` 标记识别的书，以及不含人物条目的书。静态规则换一本书即失效。
    // 因此扩展侧保留两条与书籍格式无关的护栏：**禁用条目在送入模型前剔除**、
    // **模型返回的名字须在书中真实存在**（虚构项剔除并记录日志）。

    /**
     * 检索提示词（system）。仅陈述判定原则，不列举具体条目，与具体书籍的格式无关。
     *
     * 判定原则沿用危晓 2026-12-14 的裁定：首领纳入人物、
     * 纯性格或外观的补充条目作为附属项处理，规则与变量表排除。其余条款为同一口径的延伸，
     * 目的是让模型在「一个人物及其数据卡」与「一条涉及人物的设定」之间采用统一尺度。
     */
    function buildNpcScanSystemPrompt() {
        return [
            '任务：从世界书的条目名中识别出记载人物的条目。',
            '',
            '世界书中同时存在剧情事件、地点、组织、规则说明、变量表与人物。',
            '',
            '判定原则：',
            '1. 条目记载一位具体人物（有名字、有身份）时，归入 npc。',
            '   条目名可采用带前缀的形式（如 角色/、[角色]、角色:），也可直接使用人名，',
            '   正文中可能包含一份数据卡。',
            '2. 首领、反派、幕后主使均属人物，归入 npc。',
            '3. 为某位人物补充性格或外观的附属条目，其人物主体在另一条条目中，归入附属项。',
            '4. 规则、变量表、机制说明、地点、组织、种族、物品、事件，一律归入非人物项。',
            '5. 同一人物分散在多条条目中（如基础卡与阶段卡）时，每条分别计入，逐条列出。',
            '6. 判定依据不足时，归入 uncertain。',
            '',
            '输出格式：仅输出一行 JSON，其后附任何说明文字均除外。',
            '{"npc":["条目名1","条目名2"],"uncertain":["条目名3"]}',
            '',
            '约束：条目名须逐字照抄所给清单，保持原有前缀与写法。',
            '输出前核对：两个数组内的每个条目名，均能在所给清单中逐字找到。',
        ].join('\n');
    }

    /**
     * 第一趟请求：只发送条目名清单。
     *
     * 跳过预筛的理由：条目名总是面向人阅读的，对任何书籍都成立；而正文格式各书不同，
     * 预筛等于把判据重新写死一遍。书籍较大时按 NPCPAGE_BATCH 分批，各批结果合并。
     */
    function buildNpcScanNamesPrompt(book, names, opts) {
        const o = opts || {};
        const L = [];
        L.push('世界书：《' + String(book || '未命名') + '》');
        L.push('以下为该世界书的启用条目名清单，共 ' + names.length + ' 条'
            + (o.batch && o.batch.total > 1 ? '（第 ' + o.batch.index + ' / ' + o.batch.total + ' 批）' : '')
            + '：');
        L.push('');
        for (const n of names) L.push('- ' + n);
        L.push('');
        L.push('请按判定原则挑出记载人物的条目，并按输出格式回复 JSON。');
        return L.join('\n');
    }

    /**
     * 第二趟请求：为判定依据不足的条目补充正文片段。
     *
     * 取首尾两段，而非仅取开头：关键信息的位置因书而异。
     * 实测部分书籍的条目开头为「外表类型与体貌档案」，人物身份出现在后段。
     */
    function buildNpcScanDetailPrompt(book, items) {
        const L = [];
        L.push('世界书：《' + String(book || '未命名') + '》');
        L.push('以下为上一轮判定依据不足的条目，附正文片段（首段与尾段，中段省略）：');
        L.push('');
        for (const it of items) {
            L.push('【条目】' + it.name);
            L.push(String(it.snippet || '').trim() || '（正文为空）');
            L.push('');
        }
        L.push('请按判定原则复判，并按输出格式回复一行 JSON：');
        L.push('{"npc":[...],"uncertain":[...]}');
        L.push('约束：上述每个条目名，均须原样出现在两个数组之一内。');
        return L.join('\n');
    }

    /** 取一条条目的正文开头与结尾。开头 300 字、结尾 200 字（需求 §2.3.2） */
    function npcScanSnippet(content, headChars, tailChars) {
        const t = String(content == null ? '' : content);
        const head = headChars || 300;
        const tail = tailChars || 200;
        if (t.length <= head + tail) return t;
        return t.slice(0, head) + '\n……（中间省略 ' + (t.length - head - tail) + ' 字）……\n'
            + t.slice(t.length - tail);
    }

    /**
     * 从模型回复中提取 {npc:[], uncertain:[]}。
     *
     * 解析策略从宽：定位到形如 `{"npc":` 的 JSON 起点后逐层配对，取得完整对象即按该对象处理；
     * 该对象解析失败时，退回按引号扫描清单内的条目名，全部收进 npc，
     * 多余项由后续真伪校验剔除。
     *
     * 起点须按键名定位，取首个 `{` 的做法会误判。2026-12-14 反向验证的实测结果：
     * 模型在 JSON 前附一句含引号与花括号的说明时，从首个 `{` 起配对会解析失败，
     * 整段退入兜底，清单内的条目因此丢失。
     */
    function parseNpcScanReply(raw, known) {
        const text = String(raw == null ? '' : raw);
        const out = { npc: [], uncertain: [], parsed: false };
        const clean = (arr) => {
            const seen = new Set();
            const res = [];
            for (const x of (Array.isArray(arr) ? arr : [])) {
                const n = String(x == null ? '' : x).trim();
                if (!n || seen.has(n)) continue;
                seen.add(n);
                res.push(n);
            }
            return res;
        };
        // JSON 起点按键名定位，形如 {"npc": 或 {"uncertain":。
        const reStart = /\{\s*"(npc|NPC|characters|uncertain|unsure)"\s*:/;
        const mm = reStart.exec(text);
        const a = mm ? mm.index : -1;
        if (a >= 0) {
            let depth = 0, quote = null, end = -1;
            for (let i = a; i < text.length; i++) {
                const ch = text[i];
                const prev = text[i - 1];
                if (quote) {
                    if (ch === quote && prev !== '\\') quote = null;
                    continue;
                }
                if (ch === '"' || ch === "'") { quote = ch; continue; }
                if (ch === '{') depth++;
                else if (ch === '}') { depth--; if (depth === 0) { end = i; break; } }
            }
            // 整块解析失败时，再以最后一个 '}' 收尾试一次，覆盖回复中多出括号的情形
            const candidates = [];
            if (end > a) candidates.push(text.slice(a, end + 1));
            const lastB = text.lastIndexOf('}');
            if (lastB > a && lastB !== end) candidates.push(text.slice(a, lastB + 1));
            for (const piece of candidates) {
                try {
                    const obj = JSON.parse(piece);
                    const rawNpc = obj.npc != null ? obj.npc : (obj.NPC != null ? obj.NPC : obj.characters);
                    const rawUn = obj.uncertain != null ? obj.uncertain : obj.unsure;
                    // 回复 {} 不算有效判定；但两个数组都存在且为空是合法的「本批没有人物」。
                    if (!Array.isArray(rawNpc) && !Array.isArray(rawUn)) continue;
                    const npc = clean(rawNpc);
                    const un = clean(rawUn);
                    out.npc = npc;
                    out.uncertain = un;
                    out.parsed = true;
                    return out;
                } catch (e) { /* 继续尝试下一个候选片段 */ }
            }
        }
        // 兜底：回复不符合 JSON 约定时，扫描文本中带引号的片段。
        // known 为空时收下全部带引号片段；中文回复多用「」，故两种引号一并识别。
        // 收多了由 filterNpcScanNames 的真伪校验剔除。
        const set = new Set(Array.isArray(known) ? known : []);
        const hits = [];
        const re = /["「]([^"」\n]{1,120})["」]/g;
        let m;
        while ((m = re.exec(text)) !== null) {
            const n = m[1].trim();
            if (!n) continue;
            if (!set.size || set.has(n)) hits.push(n);
        }
        if (hits.length) {
            out.npc = clean(hits);
            out.parsed = true;
        }
        return out;
    }

    /**
     * 真伪护栏：模型返回的条目名须在书中真实存在。
     *
     * 这是扩展侧保留的唯一判定规则（2026-12-14 危晓定）。自相矛盾检查与整体失败检测均不实施，
     * 检索结果由「待复核」区与人工复核承担。
     *
     * 比对前去除 Unicode 零宽字符（U+200B–200D、U+FEFF）。
     * 模型转录条目名时偶有不可见字符，严格比较会得出「虚构」的错误结论。
     */
    function filterNpcScanNames(names, known, bucket) {
        const norm = (s) => String(s == null ? '' : s).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
        const map = new Map();
        for (const k of known) map.set(norm(k), k);
        const keep = [];
        const fake = [];
        for (const n of names) {
            const hit = map.get(norm(n));
            if (hit == null) fake.push(String(n));
            else if (!keep.includes(hit)) keep.push(hit);
        }
        if (fake.length) {
            // 日志只记条数与前若干项，避免整串刷入日志页
            warn(`NPC 页检索（${bucket}）：剔除模型虚构的条目名 ${fake.length} 个`
                + (fake.length <= 5 ? '：' + fake.join('、') : '，例如 ' + fake.slice(0, 5).join('、') + ' 等'));
        }
        return keep;
    }

    /**
     * 一本书内可进入检索的条目：启用、有条目名、正文非空。
     *
     * 禁用条目的处理依据危晓 2026-12-13 的裁定：一律排除，由扩展在送入模型前滤除，
     * 模型收到的是不含该批条目的清单。正文为空的条目一并排除，
     * 其条目名不足以支撑判定，送入后只能归入「待复核」。
     *
     * 排序依据世界书原始顺序（uid 升序），对应需求 §2.5 的「按原始顺序」。
     */
    function npcScanCandidates(data) {
        const entries = (data && data.entries) || {};
        const rows = [];
        for (const key of Object.keys(entries)) {
            const e = entries[key];
            if (!e) continue;
            if (e.disable) continue;
            const name = String(e.comment == null ? '' : e.comment);
            if (!name.trim()) continue;
            if (!String(e.content == null ? '' : e.content).trim()) continue;
            rows.push({ name, uid: Number(e.uid), content: String(e.content || '') });
        }
        rows.sort((a, b) => (a.uid - b.uid) || a.name.localeCompare(b.name));
        return rows;
    }

    /**
     * 分批：每批 NPCPAGE_BATCH 条。
     *
     * 2026-12-14 真机调整：原定每批约 200 条，实测 200 条名录的请求在 120 秒内仍未返回，
     * callModel 触发自动重试后仍未收敛（进度停在 183 秒）。200 条的量取决于模型端，
     * 这里收到 80 条，让单批在超时窗口内完成。
     */
    function npcScanBatches(names, size) {
        const per = size && size > 0 ? size : NPCPAGE_BATCH;
        const out = [];
        for (let i = 0; i < names.length; i += per) out.push(names.slice(i, i + per));
        return out.length ? out : [[]];
    }

    /** 只在聊天存档里存检索快照，与 npcDrafts、sceneDrafts 同级挂在 chat_metadata.event_outline 下 */
    function ensureNpcPageStore(meta) {
        const m = meta || getMeta();
        if (!m) return null;
        if (!m.npcPage || typeof m.npcPage !== 'object' || Array.isArray(m.npcPage)) m.npcPage = {};
        const st = m.npcPage;
        if (st.npc !== undefined && !Array.isArray(st.npc)) st.npc = [];
        if (!Array.isArray(st.uncertain)) st.uncertain = [];
        if (!Array.isArray(st.manualYes)) st.manualYes = [];
        if (!Array.isArray(st.manualUndo)) st.manualUndo = [];
        // 清掉 2026-12-15 旧版「废弃即永久排除」留下的字段；废弃只影响当前列表。
        if ('manualDiscard' in st) delete st.manualDiscard;
        return st;
    }

    /** 最近一次检索快照；无快照时返回 null，页面据此区分「未检索」与「展示结果」 */
    function getNpcPageState() {
        const st = ensureNpcPageStore();
        if (!st) return null;
        if (!st.book) return null;
        return st;
    }

    /** 当前角色卡绑定的世界书（本页**只读这一本**，不合并其余四个来源） */
    function npcPageBookName() {
        return getCharacterBookName() || null;
    }

    /**
     * 重新检索后保留的人工判定（2026-12-14 危晓定：人工判定优先于模型判定）。
     *
     * 仅保留本书中仍存在且仍启用的条目。已删除或已禁用的条目名若继续保留，
     * 界面会出现可撤销但书中已无对应条目名的记录。
     */
    function npcPruneManual(list, aliveSet) {
        return list.filter(n => aliveSet.has(String(n)));
    }

    /**
     * 一次检索：两趟，第一趟分批。
     *
     * 第一趟发送全部启用条目的条目名（按 NPCPAGE_BATCH 分批，各批结果合并）；
     * 第二趟为第一趟归入 uncertain 的条目补充正文首尾片段，再次判定。
     * 两趟之后仍归入 uncertain 的条目进入「待复核」。
     *
     * 请求统一经 callModel 发出，使用设置页「模型 API」的配置，继承其超时与放弃等待机制；
     * 不另建配置档。各步之间设 checkAbort 检查点，支持中途终止。
     */
    async function runNpcScan(opts) {
        const o = opts || {};
        const context = ctx();
        if (!context) throw new Error('未取到酒馆上下文');
        const book = npcPageBookName();
        if (!book) throw new Error('当前角色卡未绑定世界书。本页只读角色卡绑定的那一本世界书');

        const data = await readWorldBook(book);
        const rows = npcScanCandidates(data);
        if (!rows.length) {
            throw new Error('本书内没有可检索的条目：启用条目中，正文为空者已排除');
        }
        const allNames = rows.map(r => r.name);
        const alive = new Set(allNames);

        beginAbortableFlow();
        // 进度条随检索展开；结束时（含失败与中途放弃）在 finally 里折叠
        S.npcProgressOpen = true;
        setBusy(true, false, '正在检索 NPC…', 'npcpage');
        let parsedHit = 0;
        try {
            startProgress('检索 NPC');
            if (S.activeTab === 'npcp' && S.panelEl && S.panelEl.classList.contains('eo-open')) repaintPage();
            step(`读取世界书《${book}》：启用条目 ${allNames.length} 条`);
            checkAbort('读取世界书');

            // ---- 第一趟：条目名清单，分批发送 ----
            const batches = npcScanBatches(allNames, NPCPAGE_BATCH);
            const sys = buildNpcScanSystemPrompt();
            const firstNpc = [];
            const firstUncertain = [];
            for (let i = 0; i < batches.length; i++) {
                checkAbort('第一趟判定（第 ' + (i + 1) + ' 批）');
                step(`第 ${i + 1} / ${batches.length} 批（${batches[i].length} 条）`);
                try {
                    const raw = await callModel(sys, buildNpcScanNamesPrompt(book, batches[i], {
                        batch: { index: i + 1, total: batches.length },
                    }), '', null);
                    const got = parseNpcScanReply(raw, batches[i]);
                    if (got.parsed) parsedHit++;
                    firstNpc.push(...got.npc);
                    firstUncertain.push(...got.uncertain);
                } catch (e) {
                    if (S.abortFlow) throw e;
                    // 单批失败不中断整次检索：其余批次继续，该批整体转入待复核
                    error(`NPC 页检索：第 ${i + 1} 批失败，该批 ${batches[i].length} 条转入待复核（`
                        + ((e && e.message) || e) + '）');
                    firstUncertain.push(...batches[i]);
                }
            }

            // 条目名须真实存在；同一批内同时归入 npc 与 uncertain 的，以 npc 为准
            let npcList = filterNpcScanNames(firstNpc, allNames, '第一趟');
            let uncertain = filterNpcScanNames(firstUncertain, allNames, '第一趟')
                .filter(n => !npcList.includes(n));

            // ---- 第二趟：为 uncertain 条目补充正文首尾片段 ----
            if (uncertain.length) {
                const byName = new Map(rows.map(r => [r.name, r]));
                const items = uncertain
                    .map(n => ({ name: n, snippet: npcScanSnippet((byName.get(n) || {}).content) }))
                    .filter(x => byName.has(x.name));
                checkAbort('第二趟复判');
                step(`第二趟判定：${items.length} 条依据不足条目`);
                try {
                    const raw2 = await callModel(buildNpcScanSystemPrompt(), buildNpcScanDetailPrompt(book, items), '', null);
                    const got2 = parseNpcScanReply(raw2, uncertain);
                    if (got2.parsed) parsedHit++;
                    const yes2 = filterNpcScanNames(got2.npc, uncertain, '第二趟');
                    const no2 = filterNpcScanNames(got2.uncertain, uncertain, '第二趟');
                    const resolvedYes = yes2.concat(uncertain.filter(n => !yes2.includes(n) && !no2.includes(n)));
                    // 明确归入非人物的条目（no2）不进入任何列表
                    for (const n of resolvedYes) if (!npcList.includes(n)) npcList.push(n);
                    uncertain = uncertain.filter(n => !npcList.includes(n));
                } catch (e) {
                    if (S.abortFlow) throw e;
                    error('NPC 页检索：第二趟失败，uncertain 条目全部留在待复核（' + ((e && e.message) || e) + '）');
                }
            }

            if (!parsedHit) {
                warn('NPC 页检索：模型两趟均未按输出格式返回，本次结果不可用');
            }

            // 保留人工判定：仍存在的条目名由待复核提回主列表
            const prev = ensureNpcPageStore();
            const prevYes = prev ? npcPruneManual(prev.manualYes || [], alive) : [];
            const keepYes = prevYes.filter(n => !npcList.includes(n));
            for (const n of keepYes) npcList.push(n);
            const keepUndo = prev ? npcPruneManual(prev.manualUndo || [], alive) : [];
            uncertain = uncertain.filter(n => !prevYes.includes(n) && !keepUndo.includes(n));

            // 主列表恢复为世界书原始顺序
            const order = new Map(allNames.map((n, i) => [n, i]));
            npcList.sort((a, b) => order.get(a) - order.get(b));

            checkAbort('保存检索结果');

            const meta = getMeta();
            const st = ensureNpcPageStore(meta);
            st.book = book;
            st.bookFingerprint = npcScanFingerprint(allNames);
            st.enabledCount = allNames.length;
            st.scannedAt = new Date().toISOString();
            st.npc = npcList;
            st.uncertain = uncertain.map(n => n);
            st.manualYes = keepYes.filter(n => npcList.includes(n));
            st.manualUndo = keepUndo;
            st.page = Number(st.page) || 1;
            saveMetaNow();

            step(`完成：判为人物 ${npcList.length} 条，待复核 ${uncertain.length} 条`, true);
            log(`NPC 页检索完成：《${book}》启用 ${allNames.length} 条，判为人物 ${npcList.length} 条，`
                + `待复核 ${uncertain.length} 条，沿用人工判定 ${st.manualYes.length} 条`);
            return st;
        } catch (e) {
            failProgress((e && e.message) || String(e));
            throw e;
        } finally {
            // 检索结束即折叠（2026-12-14 危晓定），失败与中途放弃同样折叠
            S.npcProgressOpen = false;
            setBusy(false, true, null, 'npcpage');
        }
    }

    /**
     * 「书已变动」判据：以启用条目的条目名清单计算指纹。
     *
     * 不采用文件修改时间的原因（容器内实测）：酒馆 `/api/worldinfo/get` 的返回值即源文件内容，
     * `src/endpoints/worldinfo.js:17` 的 `readWorldInfoFile` 读文件后直接 JSON.parse 返回，
     * 既无 stat 也无 mtime 字段；前端 `public/scripts/world-info.js:2045` 的 `loadWorldInfo`
     * 同样只把响应体写入缓存。接口不提供时间，改以条目名清单作为判据。
     *
     * 覆盖范围：条目增删、改名、启用状态变更，以及扩展自身写书。
     * 局限：正文改动而条目名与启用状态不变时，本指纹无法识别。
     */
    function npcScanFingerprint(names) {
        return hashString(names.join('\u0001'));
    }

    /** 当前书与检索时的指纹是否一致；未检索过或已换书时返回 true */
    function npcPageStaleOf(st, data) {
        if (!st || !st.book) return true;
        const now = npcScanCandidates(data).map(r => r.name);
        return npcScanFingerprint(now) !== st.bookFingerprint;
    }

    /**
     * 人工采用：条目由待复核移入主列表。
     * 判定写入聊天存档（2026-12-14 定），与检索结果同处存放，重进页面后保留。
     */
    function npcPageAccept(name) {
        const nm = String(name == null ? '' : name).trim();
        if (!nm) throw new Error('条目名为空');
        const st = ensureNpcPageStore();
        if (!st) throw new Error('未取到聊天存档');
        st.uncertain = (st.uncertain || []).filter(n => n !== nm);
        if (!Array.isArray(st.npc)) st.npc = [];
        if (!st.npc.includes(nm)) st.npc.push(nm);
        st.manualYes = (st.manualYes || []).filter(n => n !== nm);
        st.manualYes.push(nm);
        st.manualUndo = (st.manualUndo || []).filter(n => n !== nm);
        saveMetaNow();
        log('NPC 页：人工判为人物「' + nm + '」');
        return st;
    }

    /** 撤销人工判定：条目退回待复核，并记录该条目，避免下次检索自动将其提回主列表 */
    function npcPageUndo(name) {
        const nm = String(name == null ? '' : name).trim();
        const st = ensureNpcPageStore();
        if (!st) throw new Error('未取到聊天存档');
        st.npc = (st.npc || []).filter(n => n !== nm);
        if (!Array.isArray(st.uncertain)) st.uncertain = [];
        if (!st.uncertain.includes(nm)) st.uncertain.push(nm);
        st.manualYes = (st.manualYes || []).filter(n => n !== nm);
        if (!Array.isArray(st.manualUndo)) st.manualUndo = [];
        if (!st.manualUndo.includes(nm)) st.manualUndo.push(nm);
        saveMetaNow();
        log('NPC 页：撤销人工判定「' + nm + '」，回到待复核');
        return st;
    }

    /**
     * 废弃：只把这一条从当前待复核或 NPC 检索列表移除，不作永久排除。
     * 若此前是人工采用项，一并清掉人工采用/撤销记录；重新检索时仍按模型结果参与判定。
     */
    function npcPageReject(name) {
        const nm = String(name == null ? '' : name).trim();
        if (!nm) throw new Error('条目名为空');
        const st = ensureNpcPageStore();
        if (!st) throw new Error('未取到聊天存档');
        st.uncertain = (st.uncertain || []).filter(n => n !== nm);
        st.npc = (st.npc || []).filter(n => n !== nm);
        st.manualYes = (st.manualYes || []).filter(n => n !== nm);
        st.manualUndo = (st.manualUndo || []).filter(n => n !== nm);
        saveMetaNow();
        log('NPC 页：从当前列表废弃「' + nm + '」（重新检索仍会正常参与判定）');
        return st;
    }

    /** 取一条条目的正文原文；未取到时返回 null（只读，不渲染、不清理 EJS 模板） */
    function npcPageEntryContent(data, name) {
        const entries = (data && data.entries) || {};
        for (const key of Object.keys(entries)) {
            const e = entries[key];
            if (e && String(e.comment == null ? '' : e.comment) === String(name)) {
                return String(e.content == null ? '' : e.content);
            }
        }
        return null;
    }

    /** 按每页条数切页；「全部」返回一页 */
    function npcPageSlice(list, per, page) {
        const arr = Array.isArray(list) ? list : [];
        if (!per || per <= 0 || per === 'all') return { items: arr, page: 1, total: 1 };
        const total = Math.max(1, Math.ceil(arr.length / per));
        const p = Math.min(Math.max(1, Number(page) || 1), total);
        return { items: arr.slice((p - 1) * per, p * per), page: p, total };
    }

    // ---------- 界面：NPC 页 ----------

    /**
     * NPC 页。独立一页，页签位于盘点与日志之间（2026-12-14 危晓）。
     *
     * 页面结构自上而下：视野（每页条数）→ 检索按钮行 → 进度锚点 → 统计行 → 主列表 → 翻页 → 待复核区。
     *
     * 状态分两处存放：检索结果写入聊天存档（跨刷新保留）；
     * 每页条数与展开状态随对话保留，与生成页表单一致，存于 prefs 的 `__npcPage`。
     *
     * 本页只读：不提供采用与编辑入口，不发出任何写世界书的请求。
     * 2026-12-14：按钮下方的两句界面说明已删除。
     */
    function renderNpcPage(page, prefs) {
        const pf = prefs || ensureGenPrefs();
        if (!pf.__npcPage || typeof pf.__npcPage !== 'object') {
            pf.__npcPage = { perPage: NPCPAGE_PER_DEFAULT, show: {} };
        }
        const np = pf.__npcPage;
        const per = np.perPage === 'all' ? 'all' : (NPCPAGE_PER.indexOf(Number(np.perPage)) >= 0 ? Number(np.perPage) : NPCPAGE_PER_DEFAULT);
        if (!np.show || typeof np.show !== 'object') np.show = {};
        const savePer = (v) => { np.perPage = v; persistGenForm(); repaintPage(); };

        // ---- 视野：每页条数 ----
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '视野'));
        const optRow = el('div', 'eo-row');
        optRow.appendChild(el('label', null, '每页条数'));
        optRow.appendChild(selectField({
            value: per,
            options: NPCPAGE_PER.map(n => [String(n), String(n) + ' 条'])
                .concat([['all', '全部']]),
            onChange: (v) => savePer(v === 'all' ? 'all' : Number(v)),
        }));
        page.appendChild(optRow);

        // ---- 检索按钮 ----
        // 2026-12-14：检索仍是手动触发，页面不自动发起请求。
        // 按钮下方的两句说明（「这是一次要调模型的检索…」「点上面的『开始检索』…」）已按危晓要求删除。
        page.appendChild(el('div', 'eo-sec eo-sec-inline', '检索'));
        const actRow = el('div', 'eo-row');
        const st0 = getNpcPageState();
        const scanBtn = el('button', 'eo-btn eo-primary', st0 ? '重新检索' : '开始检索');
        scanBtn.type = 'button';
        scanBtn.disabled = !!S.busy;
        scanBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (S.busy) { toast('有操作正在执行，请等待其结束'); return; }
            try {
                await runNpcScan({});
            } catch (err) {
                const msg = String((err && err.message) || err);
                if (!/已放弃等待/.test(msg)) toast(msg, { ms: 6000 });
            }
            if (S.panelEl && S.panelEl.classList.contains('eo-open')) repaintPage();
        });
        actRow.appendChild(scanBtn);
        page.appendChild(actRow);

        // 进度锚点：紧跟按钮行，renderProgress 找不到锚点时会退回面板顶部
        const ph = el('div');
        ph.id = 'eo_progress_host';
        page.appendChild(ph);
        if (S.progress.steps.length && (!S.progress.ownerTab || S.progress.ownerTab === S.activeTab)) renderProgress();

        // ---- 统计行 ----
        const book = npcPageBookName();
        if (!book) {
            page.appendChild(el('div', 'eo-warn',
                '当前角色卡未绑定世界书。本页只读角色卡绑定的那一本世界书，'
                + '全局勾选、附加书、对话绑定与 persona 四个来源均不合并。'));
            return;
        }
        const st = getNpcPageState();
        const stat = el('div', 'eo-row eo-npstat');
        const statLine = el('span', 'eo-hint');
        if (!st || st.book !== book) {
            statLine.textContent = `《${book}》｜尚未检索`;
        } else {
            // 「启用条目」与「判为人物」是两组独立计数，二者不构成比例关系：
            // 禁用条目在送入模型前即被剔除，模型收到的是启用条目的清单
            statLine.textContent = `《${book}》｜启用条目 ${st.enabledCount != null ? st.enabledCount : '?'}`
                + `｜模型判为人物 ${(st.manualYes || []).length
                    ? ((st.npc || []).length - st.manualYes.length) + '（另有人工判定 ' + st.manualYes.length + '）'
                    : (st.npc || []).length}`
                + `｜待复核 ${(st.uncertain || []).length}`
                + `｜检索于 ${String(st.scannedAt || '').slice(0, 16).replace('T', ' ')}`;
        }
        stat.appendChild(statLine);
        page.appendChild(stat);

        if (!st || st.book !== book) {
            return;
        }

        // ---- 书变了：只提示，不自动重跑 ----
        const data = npcPageBook().data || null;
        if (data && npcPageStaleOf(st, data)) {
            page.appendChild(el('div', 'eo-warn', '世界书已变动，结果可能过期。如需更新，请重新检索。'));
        } else if (!data) {
            // 书还没读回来（异步），先不判——下一次重绘会带上
            loadNpcPageBook(book);
        }

        const entriesData = npcPageBook().data;
        const npcList = (st.npc || []).slice();
        const uncertainList = (st.uncertain || []).slice();

        // ---- 主列表 ----
        const sl = npcPageSlice(npcList, per, st.page);
        st.page = sl.page;
        page.appendChild(el('div', 'eo-sec eo-sec-inline',
            `NPC检索列表（${npcList.length} 条）`));
        if (!npcList.length) {
            page.appendChild(el('div', 'eo-hint', '本书中未找到人物条目。'));
        } else {
            const box = el('div', 'eo-nplist-wrap');
            for (const nm of sl.items) box.appendChild(renderNpcPageItem(nm, entriesData, np, false));
            page.appendChild(box);
            if (per !== 'all') {
                const pager = el('div', 'eo-row eo-nppager');
                const prev = el('button', 'eo-btn', '上一页');
                prev.type = 'button';
                prev.disabled = sl.page <= 1;
                prev.addEventListener('click', (e) => { e.preventDefault(); if (st.page > 1) { st.page--; repaintPage(); } });
                const next = el('button', 'eo-btn', '下一页');
                next.type = 'button';
                next.disabled = sl.page >= sl.total;
                next.addEventListener('click', (e) => { e.preventDefault(); if (st.page < sl.total) { st.page++; repaintPage(); } });
                pager.appendChild(prev);
                pager.appendChild(el('span', 'eo-hint', `第 ${sl.page} / ${sl.total} 页`));
                pager.appendChild(next);
                page.appendChild(pager);
            }
        }

        // ---- 待复核区 ----
        page.appendChild(el('div', 'eo-sec eo-sec-inline',
            `待复核（${uncertainList.length} 条）`));
        if (!uncertainList.length) {
            page.appendChild(el('div', 'eo-hint', '无待复核条目。'));
        } else {
            page.appendChild(el('div', 'eo-hint',
                '以下条目经两趟判定后依据仍不足。'));
            const box = el('div', 'eo-nplist-wrap');
            for (const nm of uncertainList) box.appendChild(renderNpcPageItem(nm, entriesData, np, true));
            page.appendChild(box);
        }
    }

    /**
     * 主列表与待复核区共用的一行。
     *
     * 2026-12-14 危晓：原先是「名字一行 + 按钮一行」的卡片，一页 20 条就把页面拉得很长。
     * 改为单行紧凑条目：条目名占满剩余宽度，按钮同行排列，展开正文时才向下撑开。
     *
     * 条目名按真实条目原样显示，不做任何改写——需求 §2.4 要求原样带前缀。
     *
     * 展开后的内容分两段（2026-12-14 危晓定，取代「一律给原文」的旧口径）：
     *   正文：检测到 EJS 就渲染成当前状态下的样子；没有 EJS 或渲染不了就显示原文。
     *   模板原文：只在调试模式下显示，平时不出现——它是排查用的技术细节。
     */
    function renderNpcPageItem(name, data, np, canAccept) {
        const showKey = String(name);

        // 2026-12-14 危晓：去掉「看正文」这个标识，改成生成页参数块那种折叠块——
        // 整行就是 summary，点一下展开，再点收起。展开状态仍记在 np.show 里，
        // 切页签、重绘都不会自己折回去。
        const item = el('details', 'eo-nodetrig eo-npitem');
        item.open = !!np.show[showKey];
        item.addEventListener('toggle', () => {
            if (item.open) np.show[showKey] = true;
            else delete np.show[showKey];
        });
        const sum = el('summary', 'eo-nodetrig-sum eo-npsum');
        const nm = el('span', 'eo-nprow-name', String(name));
        nm.title = String(name);
        sum.appendChild(nm);
        item.appendChild(sum);

        const acts = el('span', 'eo-nprow-acts');

        if (canAccept) {
            const btnYes = el('button', 'eo-btn eo-nprow-btn', '采用');
            btnYes.type = 'button';
            btnYes.title = '判为人物，移入主列表';
            btnYes.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                try { npcPageAccept(name); repaintPage(); } catch (err) { toast(String((err && err.message) || err), { ms: 5000 }); }
            });
            acts.appendChild(btnYes);
        } else if (getNpcPageState() && (getNpcPageState().manualYes || []).includes(String(name))) {
            // 仅人工判定项提供撤销；模型判定项无对应撤销动作
            const btnUndo = el('button', 'eo-btn eo-nprow-btn', '撤销');
            btnUndo.type = 'button';
            btnUndo.title = '退回待复核区';
            btnUndo.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                try { npcPageUndo(name); delete np.show[showKey]; repaintPage(); } catch (err) { toast(String((err && err.message) || err), { ms: 5000 }); }
            });
            acts.appendChild(btnUndo);
        }
        // 主列表与待复核都支持废弃；只从当前列表移除，操作前必须二次确认。
        const btnNo = el('button', 'eo-btn eo-nprow-btn', '废弃');
        btnNo.type = 'button';
        btnNo.title = '从当前列表移除；重新检索时仍可能再出现';
        btnNo.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const listName = canAccept ? '待复核' : 'NPC检索列表';
            if (!(await askConfirm('将「' + name + '」从' + listName + '中移除？\n只从当前列表移除，不作永久排除；重新检索时仍可能再出现。'))) return;
            try { npcPageReject(name); delete np.show[showKey]; repaintPage(); } catch (err) { toast(String((err && err.message) || err), { ms: 5000 }); }
        });
        acts.appendChild(btnNo);
        // 「采用 / 废弃 / 撤销」放在摘要行右侧；点它不能带动折叠，所以拦掉冒泡与默认行为
        if (acts.children.length) sum.appendChild(acts);
        const wrap = item;

        {
            const text = data ? npcPageEntryContent(data, name) : null;
            const pre = el('div', 'eo-nprow-body');
            if (text == null) {
                pre.textContent = '（本书中未找到条目「' + name + '」，该条目可能已被删除或改名）';
                wrap.appendChild(pre);
                return wrap;
            }
            if (!String(text).trim()) {
                pre.textContent = '（该条目正文为空）';
                wrap.appendChild(pre);
                return wrap;
            }

            // 先按「渲染结果」显示；异步渲染回来之前不留空
            // 不带 EJS 的条目同样过一遍裁空行，与渲染结果保持一个样子
            if (npcHasEjs(text)) pre.textContent = '正在渲染…';
            else pre.textContent = npcTrimBlankLines(text);
            wrap.appendChild(pre);

            if (npcHasEjs(text)) {
                // 每次展开都重新渲染：模板读的是当前剧情变量，缓存下来的那份会过期
                const wantRaw = text;
                npcRenderText(wantRaw).then((r) => {
                    if (!wrap.isConnected) return;          // 面板已重绘，这一行作废
                    pre.textContent = r.ok ? r.text : '（渲染失败，显示原文）\n' + wantRaw;
                    if (!r.ok) {
                        // 只提示一句，不把错误细节摊在页面上；细节进日志
                        warn('NPC 页渲染失败（' + name + '）：' + r.error);
                        wrap.appendChild(el('div', 'eo-hint', '渲染失败'));
                        const tb = el('pre', 'eo-nprow-body eo-nprow-raw');
                        tb.textContent = wantRaw;
                        const det = el('details', 'eo-nprow-rawbox');
                        det.appendChild(el('summary', 'eo-hint', '渲染失败，展开看原文'));
                        det.appendChild(tb);
                        wrap.appendChild(det);
                    }
                }).catch((e) => {
                    if (!wrap.isConnected) return;
                    pre.textContent = String((e && e.message) || e);
                });
            }

            // 模板原文只在调试模式下给（2026-12-14 危晓定）
            if (npcHasEjs(text) && debugEnabled()) {
                const det = el('details', 'eo-nprow-rawbox');
                det.appendChild(el('summary', 'eo-hint', '模板原文（调试模式）'));
                const tb = el('pre', 'eo-nprow-body eo-nprow-raw');
                tb.textContent = text;
                det.appendChild(tb);
                wrap.appendChild(det);
            }
        }
        return wrap;
    }

    /**
     * 本页所需的世界书原文：进入页面时读取一次，缓存在模块状态中。
     *
     * 不直接复用 readWorldBook 的缓存：其生命周期为「一次生成流程」，
     * 而本页是长驻视图，世界书变更需要即时反映。故单独持有一份，换书或重新检索时更新。
     */
    function npcPageBook() {
        return S.npcPageBook || (S.npcPageBook = { name: '', data: null, loading: false });
    }

    function loadNpcPageBook(book) {
        const holder = npcPageBook();
        if (!book || holder.loading) return;
        if (holder.name === book && holder.data) return;
        holder.loading = true;
        holder.name = book;
        beginWorldBookSession();   // 切换世界书时作废上一轮缓存，保证读到最新内容
        readWorldBook(book).then((d) => {
            holder.data = d || null;
        }).catch((e) => {
            warn('NPC 页读取世界书失败：' + ((e && e.message) || e));
            holder.data = null;
        }).then(() => {
            holder.loading = false;
            if (S.activeTab === 'npcp' && S.panelEl && S.panelEl.classList.contains('eo-open')) repaintPage();
        });
    }

    // ==================== 15.2 引用 NPC（2026-12-14 危晓定） ====================
    //
    // 委托人与场景 NPC 两处可引用既有角色。规矩见 `01-const.js` 的引用段注释，这里只记实现口径：
    //
    //   · 渲染在**生成那一刻**现场做，不把渲染结果存进存档——存下来就成了旧快照，
    //     剧情推进后这个人的年龄、状态都会变，存档里的那份立刻过期。
    //   · 判定逐条：不带 EJS 的条目在任何机器上都能引用；带 EJS 的要有 Prompt Template 才能引用。
    //   · 引用断了（书里删了、条目改名、NPC 已撤销）一律**拦下并提示**，不静默降级——
    //     委托人没了这一单就不成立，悄悄换成纯文本等于替他编一个。

    /** 模板渲染能力：Prompt Template 挂在 globalThis 上的两个内部方法都在才算可用 */
    function npcTplAvailable() {
        const t = (typeof globalThis !== 'undefined') ? globalThis.EjsTemplate : null;
        return !!(t && typeof t.evalTemplate === 'function' && typeof t.prepareContext === 'function');
    }

    /** 正文里是否带 EJS 模板 */
    function npcHasEjs(text) {
        return /<%/.test(String(text == null ? '' : text));
    }

    /**
     * 拿去显示/送进提示词的正文预处理：去掉首尾空行，以及行尾空白。
     *
     * 2026-12-14 危晓：渲染结果最前最后多出一大片空行——模板里那些不输出的
     * `<% ... %>` 代码块各自占了一整行，渲染完就留下一串空行。正文内容本身不动。
     */
    function npcTrimBlankLines(text) {
        const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
        let a = 0;
        let b = lines.length - 1;
        while (a <= b && !lines[a].trim()) a++;
        while (b >= a && !lines[b].trim()) b--;
        if (a > b) return '';
        return lines.slice(a, b + 1).map(l => l.replace(/[ \t]+$/, '')).join('\n');
    }

    /**
     * 把一段世界书正文按当前对话状态渲染出来。
     *
     * 返回 { ok, text } / { ok:false, error }，调用方据 ok 决定是拦下还是继续，不抛给上层。
     * 上下文每次现建，不复用：模板读的是 stat_data 这类随剧情变化的变量，复用会拿到上一轮的旧值。
     */
    async function npcRenderText(text) {
        const src = String(text == null ? '' : text);
        if (!npcHasEjs(src)) return { ok: true, text: src, rendered: false };
        if (!npcTplAvailable()) {
            return { ok: false, error: '未检测到模板渲染能力（需要 Prompt Template 扩展）', text: src };
        }
        try {
            const tpl = globalThis.EjsTemplate;
            const context = await tpl.prepareContext();
            const out = await tpl.evalTemplate(src, context);
            return { ok: true, text: npcTrimBlankLines(out), rendered: true };
        } catch (e) {
            return { ok: false, error: String((e && e.message) || e), text: src };
        }
    }

    /** 在当前绑定世界书里按条目名取正文；取不到返回 null */
    function npcBookEntryContent(name) {
        const data = npcPageBook().data;
        if (!data) return null;
        return npcPageEntryContent(data, name);
    }

    /**
     * 一条引用能不能用、能用的话给什么文本。纯判定，不抛错：
     * 界面上拿它决定「这条能不能选」，生成前拿它决定「这条还能不能用」。
     *
     * @returns {Promise<{ok:boolean, kind:string, text:string, reason:string}>}
     *   kind: 'self' 扩展自己的 / 'book' 世界书条目
     */
    async function resolveNpcRef(ref) {
        const r = ref || {};
        const name = String(r.name || '').trim();
        if (!name) return { ok: false, kind: r.source || '', text: '', reason: '引用项缺少名字' };

        if (r.source === NPC_REF_SELF) {
            const d = getNpcDraft(String(r.id || ''));
            if (!d) return { ok: false, kind: 'self', text: '', reason: 'NPC「' + name + '」已删除或不存在' };
            if (d.status !== 'active') {
                return { ok: false, kind: 'self', text: '', reason: 'NPC「' + name + '」尚未采用，不能引用' };
            }
            return { ok: true, kind: 'self', text: npcExpandForPrompt(d), reason: '' };
        }

        // 世界书条目
        //
        // 2026-12-14 真机：直接点「生成场景」时这里报「尚未读取世界书」——
        // 那份缓存是 NPC 页进页面时才填的，而从没打开过 NPC 页的会话里它是空的。
        // 现在按需现读：没缓存就去读一次绑定世界书，读完再核对条目。
        // 读不到世界书（角色卡没绑书）时仍然拦下，理由是「核对不了」而不是「没打开过页面」。
        let data = npcPageBook().data;
        if (!data) {
            const book = getCharacterBookName();
            if (!book) {
                return { ok: false, kind: 'book', text: '', reason: '角色卡未绑定世界书，无法核对条目「' + name + '」' };
            }
            try {
                data = await readWorldBook(book);
                npcPageBook().name = book;
                npcPageBook().data = data;
            } catch (e) {
                return {
                    ok: false, kind: 'book', text: '',
                    reason: '读取世界书失败，无法核对条目「' + name + '」：' + ((e && e.message) || e),
                };
            }
        }
        const content = npcPageEntryContent(data, name);
        if (content == null) {
            return { ok: false, kind: 'book', text: '', reason: '世界书里找不到条目「' + name + '」' };
        }
        // 动向只在 NPC 自己的档案里生效，不跟引用走：引用世界书里本扩展生成的 NPC 条目时，
        // 只从引用文本里剔除扩展写入的这一行；第三方条目的原文一字不改。
        const isOwnNpcEntry = String(name).startsWith(NPC_PREFIX) || /^\s*▸NPC｜/.test(content);
        const refContent = isOwnNpcEntry ? stripNpcActivityForRef(content) : content;
        const rr = await npcRenderText(refContent);
        if (!rr.ok) {
            return { ok: false, kind: 'book', text: '', reason: '条目「' + name + '」渲染失败：' + rr.error };
        }
        return {
            ok: true,
            kind: 'book',
            text: '【既有角色：' + name + '】（引自世界书条目，按当前剧情状态渲染）\n' + String(rr.text).trim(),
            reason: '',
        };
    }

    /**
     * 把一组引用拼成可直接放进提示词的一段。任何一条不可用就整体失败并列出原因，
     * 由调用方拦下生成——引用断了就当没引用，会让模型凭空编一个人。
     *
     * @returns {Promise<{ok:boolean, text:string, problems:string[]}>}
     */
    async function npcRefsToPromptText(refs) {
        const list = Array.isArray(refs) ? refs : [];
        if (!list.length) return { ok: true, text: '', problems: [] };
        const parts = [];
        const problems = [];
        for (const ref of list) {
            const rr = await resolveNpcRef(ref);
            if (rr.ok) parts.push(rr.text);
            else problems.push(rr.reason);
        }
        return { ok: problems.length === 0, text: parts.join('\n\n'), problems };
    }

    /**
     * 引用选择器：在候选里点一个加进来，已选的可以移除。
     *
     * 候选 = 已采用的扩展 NPC + 当前世界书里检索到的人物条目。
     * 选中后回调 onChange，由调用方把值写进 prefs。
     */
    function renderNpcRefPicker(current, onChange, opt) {
        const o = opt || {};
        const wrap = el('div', 'eo-npref');
        const refs = Array.isArray(current) ? current.slice() : [];
        const paint = () => { onChange(refs); };

        // 一次只允许引用一个（2026-12-14 危晓）：两个以上会装进同一个对象里，
        // 下游按「一个对象 = 一个人」解析，多出来的会被并成同一条。
        //
        // 选中后不另起一行显示（2026-12-14 危晓：不要把选好的放在下拉框外），
        // 直接把下拉框的显示项换成那个人；想换人或取消，就重新展开下拉选。
        const addRow = el('div', 'eo-row');
        const sel = document.createElement('select');
        sel.className = 'eo-sel';
        const opt0 = document.createElement('option');
        opt0.value = '';
        opt0.textContent = refs.length ? '（不引用）' : (o.label || '＋ 引用已生成或已检索的NPC');
        sel.appendChild(opt0);

        const selfs = listAdoptedNpcs();
        if (selfs.length) {
            const g = document.createElement('optgroup');
            g.label = '扩展生成';
            for (const d of selfs) {
                const o = document.createElement('option');
                o.value = 'self:' + d.id;
                o.textContent = String(d.name || '未命名');
                g.appendChild(o);
            }
            sel.appendChild(g);
        }

        const st = getNpcPageState();
        const book = getCharacterBookName();
        if (st && st.book && st.book === book && (st.npc || []).length) {
            // 2026-12-14：世界书原文按需读取。候选里要按正文判断「带 EJS 又渲染不了」的条目，
            // 没有原文就判不了。原来只靠 NPC 页进页面时填的那份缓存，从没打开过 NPC 页时
            // 这里全是「未知」，条目一律可选、选中后到生成时才报错。现在没缓存就补读一次。
            if (!npcPageBook().data && !npcPageBook().loading) {
                npcPageBook().loading = true;
                npcPageBook().name = book;
                readWorldBook(book).then((d) => {
                    npcPageBook().data = d || null;
                }).catch(() => {
                    npcPageBook().data = null;
                }).then(() => {
                    npcPageBook().loading = false;
                    if (S.panelEl && S.panelEl.classList.contains('eo-open')) repaintPage();
                });
            }
            const g = document.createElement('optgroup');
            g.label = '世界书（已检索）';
            const data = npcPageBook().data;
            for (const nm of st.npc) {
                const o = document.createElement('option');
                o.value = 'book:' + nm;
                // 带 EJS 又渲染不了的条目在这一档里不可选：选了也拿不到能用的文本
                const content = data ? npcPageEntryContent(data, nm) : null;
                if (content != null && npcHasEjs(content) && !npcTplAvailable()) {
                    o.disabled = true;
                    o.textContent = nm + '（需 Prompt Template，无法引用）';
                } else {
                    o.textContent = nm;
                }
                if (refs.some(r => r.source === NPC_REF_BOOK && r.name === nm)) o.disabled = true;
                g.appendChild(o);
            }
            sel.appendChild(g);
        }

        sel.addEventListener('change', () => {
            const v = String(sel.value || '');
            refs.length = 0;                    // 一次只留一个：选了新的就顶掉旧的
            if (!v) {
                paint();
                repaintPage();
                return;
            }
            const cut = v.indexOf(':');
            const src = v.slice(0, cut);
            const key = v.slice(cut + 1);
            if (src === 'self') {
                const d = getNpcDraft(key);
                if (d) refs.push({ source: NPC_REF_SELF, id: d.id, name: d.name || '未命名' });
            } else if (src === 'book') {
                refs.push({ source: NPC_REF_BOOK, name: key });
            }
            paint();
            repaintPage();
        });
        // 选中的那个要显示出来：把对应 option 选中（下拉框收起时只显示这一项）
        if (refs.length) {
            const want = refs[0].source === NPC_REF_SELF
                ? 'self:' + String(refs[0].id || '')
                : 'book:' + String(refs[0].name || '');
            sel.value = want;
            // 选中的条目在「世界书」那一档里时可能是 disabled（用于挡重复选），
            // 但作为当前值显示必须可用，否则下拉框会退回第一项
            const hit = Array.from(sel.options).find(op => op.value === want);
            if (hit) hit.disabled = false;
            if (!hit) {
                // 引用的那条已经不在候选里了（书里删了、NPC 撤销了）：照样显示出来，让用户看得见
                const op = document.createElement('option');
                op.value = want;
                op.textContent = String(refs[0].name || '') + '（已失效）';
                sel.appendChild(op);
                sel.value = want;
            }
        }
        addRow.appendChild(sel);
        wrap.appendChild(addRow);
        return wrap;
    }
