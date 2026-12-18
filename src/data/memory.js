    // ==================== 5. 记忆适配器 ====================

    const MODE_LABEL = {
        classic: '经典表格',
        vector: '向量表格',
        llm: 'LLM召回',
        crossfire: '交火',
    };

    /** 纪要取用三模式的名字（2026-11-22 二期，需求 §5.3） */
    const JIYAO_MODE_LABEL = {
        follow: '跟随',
        summary: '总结模式',
        pick: '精选模式',
        window: '固定窗口',
    };

    /** 从楼层里收集 sheet 数据，返回 Map<sheetKey, sheet> */
    function collectSheetsFromChat() {
        const context = ctx();
        const chat = (context && context.chat) || [];
        const result = new Map();

        for (let i = chat.length - 1; i >= 0; i--) {
            const msg = chat[i];
            if (!msg) continue;

            const iso = msg.TavernDB_ACU_IsolatedData;
            const hasIso = !!iso && typeof iso === 'object';

            if (hasIso) {
                for (const key of Object.keys(iso)) {
                    const container = iso[key];
                    if (!container || typeof container !== 'object') continue;

                    // v2: storageFrame.logEntries
                    const entries = container.storageFrame && container.storageFrame.logEntries;
                    if (Array.isArray(entries)) {
                        // 2026-11-10 修（评审原第 17 条）：楼内按 seq 降序，让同一楼里最后一次操作胜出。
                        // 原先是升序 +「第一次命中就留」，留下来的反而是 seq 最小、最早的那一版；
                        // 而一个回合内「先追加、再改单元格」是 shujuku 的常见批量行为，
                        // 本楼的修正全被丢掉，跟楼层之间「新的赢」正好相反。
                        const sorted = entries.slice().sort((a, b) => (b.seq || 0) - (a.seq || 0));
                        for (const e of sorted) {
                            for (const op of (e.operations || [])) {
                                if (!op) continue;
                                // 2026-11-14 危晓实测（兰开斯特堡·第二卷）：shujuku 有时不做逐表操作，
                                // 而是丢一条 kind='data_replace' 的整份快照，八张表全塞在 op.data 里
                                // （key 就是 sheet_xxx，值带 name/content，与逐表操作同一个形状）。
                                // 旧代码只认 op.sheetKey + op.sheet，这种快照一条也读不到，
                                // 于是明明有 234 行纪要，面板却说「未检测到纪要数据」。
                                if (op.kind === 'data_replace' && op.data && typeof op.data === 'object') {
                                    for (const [k, v] of Object.entries(op.data)) {
                                        if (!k.startsWith('sheet_')) continue;
                                        if (!v || typeof v !== 'object' || !v.content) continue;
                                        if (!result.has(k)) result.set(k, v);
                                    }
                                    continue;
                                }
                                if (op.sheetKey && op.sheet && op.sheet.content) {
                                    // 楼层是从新到旧遍历的，第一次遇到即最新快照；
                                    // 后面更旧的楼层会带同一张表的旧版本，不能覆盖
                                    if (!result.has(op.sheetKey)) result.set(op.sheetKey, op.sheet);
                                }
                            }
                        }
                    }

                    // legacy: independentData / 直接 sheet_
                    const legacy = container.independentData || container;
                    if (legacy && typeof legacy === 'object') {
                        for (const [k, v] of Object.entries(legacy)) {
                            if (k.startsWith('sheet_') && v && typeof v === 'object' && v.content) {
                                if (!result.has(k)) result.set(k, v);
                            }
                        }
                    }
                }
            }

            // 2026-11-10 修（评审原第 18 条）：老字段兜底原来写在 iso 的 key 循环里，
            // 而循环前面有一句「没有 IsolatedData 就 continue」——正需要这段兜底的旧存档
            // 一条都扫不到，iso 是空对象时循环体也一次都不进。现在提到 iso 判断之外，每条消息只跑一次。
            //
            // 位置必须在 v2 之后：同一条消息里 v2 是这一楼的正式数据，老字段是历史残留，
            // 先跑老字段会让它的旧版本把本楼的新数据挤掉（result.has 命中就不再覆盖）。
            collectLegacySheets(msg, result);
        }
        return result;
    }

    /**
     * 老字段兜底：TavernDB_ACU_IndependentData / Data / SummaryData。
     * 抽出来是因为它原来被困在 IsolatedData 的循环里，没 IsolatedData 的旧楼层永远扫不到。
     */
    function collectLegacySheets(msg, result) {
        for (const legacyKey of ['TavernDB_ACU_IndependentData', 'TavernDB_ACU_Data', 'TavernDB_ACU_SummaryData']) {
            const box = msg[legacyKey];
            if (!box || typeof box !== 'object') continue;
            for (const [k, v] of Object.entries(box)) {
                if (k.startsWith('sheet_') && v && typeof v === 'object' && v.content) {
                    if (!result.has(k)) result.set(k, v);
                }
            }
        }
    }

    // ==================== 5.1 表识别（二期，2026-11-22） ====================
    // 需求：docs-repo/02_需求/20261116-1817-危晓-二期-shujuku适配-需求.md §4
    // shujuku 内置两套表头，同一份存档里两套并存；用户还能存模板预设、导入模板、
    // 用 patch_sheet_schema 改列名，所以列名与列序都不能预先写死。
    // 只有第 0 列 row_id 是它导入校验强制的（validateImportedTemplateObject_ACU），
    // 其余一律按列名找；认不出就跳过这一列，绝不按位置猜。

    /** 表名/列名规范化：与 shujuku 的 canonicalizeDisplayName_ACU 同一套（§4.4） */
    function canonicalName(v) {
        return String(v == null ? '' : v).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    }

    /**
     * 概念词表（§4.4 第一层）。names 里既有中文表名，也有内置 uid 的尾段——
     * 命中任意一个就算认出这张表。
     */
    const SHEET_CONCEPTS = [
        { id: 'chronicle', label: '纪要表',
          names: ['纪要表', '纪要', 'chronicle', 'summary', 'ji_yao_biao'] },
        { id: 'global', label: '全局数据表',
          names: ['全局数据表', '全局状态', 'global_data', 'quan_ju_shu_ju_biao'] },
        { id: 'protagonist', label: '主角信息表',
          names: ['主角信息表', '主角信息', 'protagonist', 'zhu_jue_xin_xi_biao'] },
        { id: 'characters', label: '重要角色表',
          names: ['重要角色表', '重要角色', 'important_non_romance', 'zhong_yao_jiao_se_biao'] },
        { id: 'skills', label: '主角技能表',
          names: ['主角技能表', '技能表', 'skill', 'zhu_jue_ji_neng_biao'] },
        { id: 'inventory', label: '背包物品表',
          names: ['背包物品表', '背包', '物品表', 'inventory', 'bei_bao_wu_pin_biao'] },
        { id: 'quests', label: '任务与事件表',
          names: ['任务与事件表', '任务表', 'quest', 'ren_wu_yu_shi_jian_biao'] },
        { id: 'options', label: '选项表',
          names: ['选项表', 'options', 'xuan_xiang_biao'] },
    ];

    /**
     * 列名概念词表（§4.4 第二层）。两套内置表头的列名都在里面：
     * 新表头的「编码索引」在第 1 列、旧表头在最后一列，所以只能按名字找。
     * 2026-11-22 真机：这里只放纪要表真正用到的五列。原来还混进了 location / time，
     * 而纪要表根本没有这两列，于是每次解析都打一条「缺少列 location、time」——
     * 用户日志里刷了十几遍，看着像出错。状态表不用这套映射（它按表头整列输出）。
     */
    const COLUMN_CONCEPTS = {
        code: ['编码索引', '编码', 'code_index'],
        span: ['时间跨度', 'time_span'],
        summary: ['概览', 'summary'],
        text: ['纪要', '纪要内容', 'chronicle_text'],
        talk: ['重要对话', 'key_dialogue'],
    };

    /** 人工指定表（§4.5）：设置里 memory.sheetManualMap = { sheet_xxx: 'chronicle' } */
    function sheetManualMap() {
        const s = getSettings();
        const m = (s.memory && s.memory.sheetManualMap) || {};
        return (m && typeof m === 'object') ? m : {};
    }

    /** 认出一张表属于哪个概念：人工指定优先，其次表名 / uid 词表 */
    function matchSheetConcept(sheet, key, manual) {
        const forced = manual && key ? manual[key] : null;
        if (forced && SHEET_CONCEPTS.some(c => c.id === forced)) return forced;
        const hay = [canonicalName(sheet && sheet.name), canonicalName(key)];
        for (const c of SHEET_CONCEPTS) {
            for (const n of c.names) {
                const w = canonicalName(n);
                if (!w) continue;
                if (hay.some(h => h && (h === w || h.includes(w)))) return c.id;
            }
        }
        return null;
    }

    /** 第三层兜底：从 sheet.sourceData.ddl 里按序取列名（用户改中文名时物理名更稳定） */
    function ddlColumnNames(sheet) {
        try {
            const ddl = sheet && sheet.sourceData && sheet.sourceData.ddl;
            if (!ddl || typeof ddl !== 'string') return [];
            const m = ddl.match(/\(([\s\S]*)\)/);
            if (!m) return [];
            return m[1].split(',')
                .map(part => String(part).trim().split(/\s+/)[0])
                .map(x => String(x || '').replace(/[`"']/g, ''))
                .filter(Boolean);
        } catch (e) {
            warn('DDL 解析失败，跳过第三层兜底：' + ((e && e.message) || e));
            return [];
        }
    }

    /** 建「概念 → 下标」映射（§4.4）：先认中文表头，再退 DDL 物理列名 */
    function buildColumnMap(sheet, concepts) {
        const content = sheet && sheet.content;
        const header = Array.isArray(content && content[0]) ? content[0].map(x => canonicalName(x)) : [];
        const ddl = ddlColumnNames(sheet).map(x => canonicalName(x));
        const map = {};
        for (const [field, words] of Object.entries(concepts)) {
            let hit = -1;
            for (const w of words) {
                const cw = canonicalName(w);
                hit = header.findIndex(h => h && (h === cw || h.includes(cw)));
                if (hit >= 0) break;
            }
            if (hit < 0) {
                for (const w of words) {
                    const cw = canonicalName(w);
                    hit = ddl.findIndex(h => h && (h === cw || h.includes(cw)));
                    if (hit >= 0) break;
                }
                if (hit >= 0) debug(`表「${(sheet && sheet.name) || ''}」的「${field}」列走 DDL 兜底，下标 ${hit}`);
            }
            map[field] = hit;
        }
        return map;
    }

    /** 把一张表拼成「列名：值｜列名：值」的行文本，跳过 row_id 与空列 */
    function sheetToText(sheet) {
        const content = sheet && sheet.content;
        if (!Array.isArray(content) || content.length < 2) return '';
        const header = content[0].map(x => String(x || '').trim());
        const lines = [];
        for (let i = 1; i < content.length; i++) {
            const r = content[i];
            if (!Array.isArray(r)) continue;
            const cells = [];
            for (let c = 1; c < header.length; c++) {
                const v = String(r[c] == null ? '' : r[c]).trim();
                if (v) cells.push(`${header[c]}：${v}`);
            }
            if (cells.length) lines.push(cells.join('｜'));
        }
        return lines.join('\n');
    }

    /** 找纪要表：先按概念词表（表名 + uid），再退回内置 key（老存档） */
    function findChronicleSheet(sheets) {
        const manual = sheetManualMap();
        for (const [k, sheet] of sheets.entries()) {
            if (matchSheetConcept(sheet, k, manual) === 'chronicle') return sheet;
        }
        for (const [k, sheet] of sheets.entries()) {
            if (k === 'sheet_ji_yao_biao') return sheet;
        }
        return null;
    }

    /**
     * 解析纪要表 -> [{rowId, code, span, summary, text, talk}]
     * 2026-11-22 二期改：纯按列名取（§4.4），删掉按位置兜底。
     * 旧写法在列认不出时按固定下标兜底取（编码找不到就用第 1 列），在旧表头上把
     * 「时间跨度」当编码读，在新表头上又蒙对——两套表头并存时，蒙对一半比全错更难查。
     * 「重要对话」原来从没取过（实测 201 条 16,536 字，全是 NPC 原话），这次一并读进来。
     */
    function parseChronicle(sheet) {
        const content = sheet && sheet.content;
        if (!Array.isArray(content) || content.length < 2) {
            debug('纪要表解析：无表数据或仅有表头，已跳过');
            return [];
        }
        const header = content[0].map(x => String(x || '').trim());
        const map = buildColumnMap(sheet, COLUMN_CONCEPTS);

        // 认不出编码列就整表跳过，不猜位置（§4.4 末条）
        if (map.code < 0) {
            error(`纪要表找不到「编码索引」列，这张表本次跳过。表头：${header.join('｜') || '（空）'}。`
                + '若确为纪要表，请在设置页的「表识别」中手动指定');
            return [];
        }
        const missing = Object.keys(COLUMN_CONCEPTS).filter(k => map[k] < 0);
        if (missing.length) debug(`纪要表缺少列：${missing.join('、')}（这些字段留空，不影响其余列）`);

        const rows = [];
        let skipped = 0;
        for (let i = 1; i < content.length; i++) {
            const r = content[i];
            if (!Array.isArray(r)) { skipped++; continue; }
            const cell = k => (map[k] >= 0 ? String(r[map[k]] == null ? '' : r[map[k]]).trim() : '');
            const code = cell('code');
            if (!code) { skipped++; continue; }
            rows.push({
                // 第 0 列恒为 row_id，这是全文唯一允许按位置读的地方（§4.3）
                rowId: String(r[0] == null ? '' : r[0]).trim(),
                code,
                span: cell('span'),
                summary: cell('summary'),
                text: cell('text'),
                talk: cell('talk'),
            });
        }
        const emptyText = rows.filter(r => !r.text).length;
        if (emptyText) warn(`纪要表有 ${emptyText} 条记录的「纪要」列为空，这些记录对生成无参考价值`);
        debug(`纪要表解析：共 ${content.length - 1} 行数据，采用 ${rows.length} 条，跳过 ${skipped} 行（无编码或不是数组）`);
        return rows;
    }

    /**
     * 读 shujuku 的会话级配置（§5.1）。
     * 位置：chat_metadata.TavernDB_ACU_ScopedConfig。
     * 隔离码优先空串，没有就取 recordedAt 最新的一条。
     */
    function shujukuScope() {
        const context = ctx();
        const meta = (context && context.chatMetadata) || {};
        const scoped = meta.TavernDB_ACU_ScopedConfig;
        if (!scoped || typeof scoped !== 'object') return null;
        const pick = (box) => {
            if (!box || typeof box !== 'object') return null;
            if (box[''] && typeof box[''] === 'object') return box[''];
            let best = null;
            for (const rec of Object.values(box)) {
                if (!rec || typeof rec !== 'object') continue;
                if (!best || (Number(rec.recordedAt) || 0) > (Number(best.recordedAt) || 0)) best = rec;
            }
            return best;
        };
        return {
            scoped,
            flight: pick(scoped.flightModeByIsolationKey),
            fill: pick(scoped.fillModeByIsolationKey),
        };
    }

    /**
     * 读 shujuku 当前生效的填表模式（§5.1）。
     * 2026-11-22 二期改：飞航开关优先。源码 resolveCurrentChatFillMode_ACU() 的第一句
     * 就是 if (isClassicModeActiveForCurrentChat_ACU()) return {mode:"classic"}——
     * 飞航一开，fillModeByIsolationKey 里选什么都被盖住。
     * 判定顺序反了，会在经典模式下按精选模式取，读到的是已经被大总结归纳掉的行。
     */
    function detectShujukuMode() {
        const scope = shujukuScope();
        if (!scope) return null;
        if (scope.flight && scope.flight.enabled === true) return 'classic';
        const mode = scope.fill && scope.fill.mode;
        return mode ? String(mode) : null;
    }

    /** 飞航模式隐藏的纪要行（§7.1）：存的是 row_id，不是编码索引 */
    function chronicleHiddenRowIds() {
        const scope = shujukuScope();
        const rec = scope && scope.flight;
        const raw = (rec && (rec.hiddenRowIds || rec.hiddenRows)) || [];
        const set = new Set();
        if (Array.isArray(raw)) raw.forEach(x => set.add(String(x == null ? '' : x).trim()));
        else if (raw && typeof raw === 'object') Object.keys(raw).forEach(k => set.add(String(k).trim()));
        return set;
    }

    /** 大总结表的 key（§7.3），只在 classic 下存在 */
    function bigSummarySheetKey() {
        const scope = shujukuScope();
        const rec = scope && scope.flight;
        const k = rec && (rec.bigSummarySheetKey || rec.bigSummaryKey);
        return k ? String(k) : null;
    }

    // ==================== 5.2 纪要取用三模式（二期，2026-11-22） ====================
    // §7.3 总结 / §7.4 精选 / §7.5 固定窗口，三者并列、不分主从。

    /** 设置里的纪要模式 → 实际生效模式（§5.3、§7.2） */
    function resolveJiyaoMode(shujukuMode, settingMode) {
        const want = String(settingMode || 'follow');
        if (want === 'summary' || want === 'pick' || want === 'window') return want;
        return shujukuMode === 'classic' ? 'summary' : 'pick';
    }

    /**
     * 语料抽词（2026-11-22 重写）。
     * 原来按标点把语料切成短语：「接到一个悬赏委托」「目标正是洛伦兹」——
     * 中文没有空格，切出来是一句话不是词，拿整段短语去表和纪要里找，一次都命不中。
     * 真机实测：事件「意外追杀」+ 目的 27 字，纪要命中 0 条、角色命中 0 人。改成两向：
     *   ① 表里有专名的（人名、地点），反过来去语料里查——这是「这次事件里的洛伦兹、石桥镇」；
     *   ② 语料本身切 3–4 字 n-gram，按在纪要里的出现频率过滤掉没区分度的，再去纪要里查。
     */
    function corpusGrams(corpusParts) {
        // 2026-11-23：走向与节点收获一并进来。它们是用户亲手写的、最可能带专名的两段
        // （「时钟塔」「北岭」「王室禁卫军的暗纹」），不加就等于这些词匹配不到纪要。
        // 最近楼层有意不进：楼层原文太长，3–4 字 n-gram 会被日常用语稀释。
        const raw = [
            corpusParts && corpusParts.eventName,
            corpusParts && corpusParts.hint,
            corpusParts && corpusParts.goal,
            corpusParts && corpusParts.endings,
            corpusParts && corpusParts.gains,
            // 2026-12-01（需求 2.11）：委托与链级压力也进纪要匹配语料
            corpusParts && corpusParts.contract,
            corpusParts && corpusParts.pressure,
        ].filter(Boolean).join('\n');
        const clean = raw.replace(/\s+/g, '');
        const out = new Set();
        for (let n = 3; n <= 4; n++) {
            for (let i = 0; i + n <= clean.length; i++) out.add(clean.slice(i, i + n));
        }
        return { text: raw, grams: Array.from(out) };
    }

    /**
     * 从状态表里抽专名：人名与地点，按「·」等分隔拆成单段。
     * 「马洛·灰木」拆成「马洛」「灰木」，「石桥镇·断桥旅店·后院」拆成三段——
     * 事件里写的是「石桥镇」还是「断桥旅店」都能命中。
     */
    function collectProperNouns(sheets) {
        const manual = sheetManualMap();
        const persons = new Set();
        const places = new Set();
        const split = (text, set) => {
            String(text == null ? '' : text).split(/[·•・\s\/、,，]+/).forEach(w => {
                const t = w.trim();
                if (t.length >= 2) set.add(t);
            });
        };
        const NAME_COLS = ['姓名', '人物名称', 'name'];
        const LOC_COLS = ['所在地点', '主角当前所在地点', '当前详细地点', 'current_location'];
        const findCol = (header, words) => {
            for (const w of words) {
                const i = header.findIndex(h => String(h || '').includes(w));
                if (i >= 0) return i;
            }
            return -1;
        };
        for (const [k, sheet] of sheets.entries()) {
            const c = matchSheetConcept(sheet, k, manual);
            if (c !== 'characters' && c !== 'protagonist' && c !== 'global') continue;
            const header = ((sheet && sheet.content) || [])[0] || [];
            const iName = findCol(header, NAME_COLS);
            const iLoc = findCol(header, LOC_COLS);
            for (const r of (((sheet && sheet.content) || []).slice(1))) {
                if (!Array.isArray(r)) continue;
                if (iName >= 0) split(r[iName], persons);
                if (iLoc >= 0) split(r[iLoc], places);
            }
        }
        return { persons, places };
    }

    /** 词在纪要里出现的条数占比；越高越没区分度（「石桥镇」这种当前所在地谁都有） */
    function chronicleTermFreq(rows, words) {
        const texts = rows.map(r => [r.summary, r.talk].join('\n'));
        const freq = {};
        for (const w of words) {
            let c = 0;
            for (const t of texts) if (t.indexOf(w) >= 0) c++;
            freq[w] = texts.length ? c / texts.length : 0;
        }
        return freq;
    }

    /**
     * 纪要本地命中（§7.4.2）：专名人名 + 过滤后的 n-gram，命中后带相关度分数。
     * 人名不设频率上限——主线人物在几十条纪要里出现是常态，按频率丢掉他，
     * 恰恰会把「这次要杀的那个人」的旧事全删掉。地名与普通 n-gram 才受 IDF 约束。
     *
     * 2026-11-22 改排序（真机实测驱动）：命中 80 条、预算只装得下 31 条时，
     * 「按表内原顺序排」等于装进最早的一批（AM0001、AM0044…），最相关的反而被挤掉。
     * 改成按相关度降序、同分取最近的：命中人名数多的优先，其次 n-gram 命中数多的，
     * 再同分取表内靠后（更新）的。实测同预算能装 41 条 11,875 字，且装的是多重命中的那些。
     */
    function chronicleHits(rows, corpusParts, proper) {
        if (!rows.length) return [];
        const { text, grams } = corpusGrams(corpusParts);
        if (!text) return [];
        // 2026-11-22 真机修：collectProperNouns 返回的是 Set，不是数组；
        // 这里直接 .filter 会抛 `persons.filter is not a function`，整段记忆被跳过。
        // 沙箱里传的是普通数组所以没炸，只有真机才暴露——测试补一条传 Set 的。
        const persons = Array.from((proper && proper.persons) || []);
        const places = Array.from((proper && proper.places) || []);
        const personCand = persons.filter(w => text.indexOf(w) >= 0);
        const placeCand = places.filter(w => text.indexOf(w) >= 0);
        const freq = chronicleTermFreq(rows, placeCand.concat(grams));
        const placeHits = placeCand.filter(w => freq[w] <= 0.5);
        const gramHits = grams.filter(w => freq[w] <= 0.10);
        if (!personCand.length && !placeHits.length && !gramHits.length) return [];

        const scored = [];
        rows.forEach((r, idx) => {
            const brief = [r.summary, r.talk].join('\n');
            const full = r.text || '';
            let person = 0;
            for (const w of personCand) if (brief.indexOf(w) >= 0 || full.indexOf(w) >= 0) person++;
            let gram = 0;
            for (const w of placeHits) if (brief.indexOf(w) >= 0 || full.indexOf(w) >= 0) gram += 2;
            for (const w of gramHits) {
                if (brief.indexOf(w) >= 0 || (w.length >= 3 && full.indexOf(w) >= 0)) gram++;
            }
            if (person || gram) scored.push({ row: r, idx, person, gram });
        });

        scored.sort((a, b) => (b.person - a.person) || (b.gram - a.gram) || (b.idx - a.idx));
        return scored.map(s => Object.assign({}, s.row, { score: { person: s.person, gram: s.gram } }));
    }

    /**
     * 按模式组装纪要上下文（§7.3 / §7.4 / §7.5）。
     * 返回 { mode, list, detail, meta }：list 是目录块（总结/固定窗口为空），detail 是正文块。
     */
    function buildJiyaoContext(rows, opts) {
        const s = getSettings();
        const m = s.memory || {};
        const shujukuMode = opts && opts.shujukuMode;
        let mode = resolveJiyaoMode(shujukuMode, m.jiyaoMode);
        const meta = { mode, shujukuMode, rows: rows.length };

        // 总结模式必须有 classic（§7.2）：切走后大总结表是化石、隐藏行也全部恢复可见
        if (mode === 'summary' && shujukuMode !== 'classic') {
            warn(`纪要模式：设的是「总结模式」，但当前不是经典表格模式（${shujukuMode || '未识别'}），`
                + '大总结表只在飞航模式下有意义，本次按精选模式取');
            mode = 'pick';
            meta.mode = mode;
            meta.note = 'summary-fallback';
        }

        if (mode === 'window') {
            // 固定窗口（§7.5）：不设字数上限，用户自己设条数
            const n = Math.max(1, Number(m.jiyaoRecentRows) || 30);
            const tail = rows.slice(-n);
            meta.kept = tail.length;
            meta.words = tail.reduce((a, r) => a + r.text.length, 0);
            return {
                mode,
                list: '',
                detail: tail.map(r => `${r.code}｜${r.span}\n${r.text}`).join('\n\n'),
                meta,
            };
        }

        if (mode === 'summary') {
            // 总结模式（§7.3）：大总结 + 可见纪要，不筛选、不截断、不调模型
            const sheets = collectSheetsFromChat();
            const key = bigSummarySheetKey();
            const summarySheet = key ? sheets.get(key) : null;
            const hidden = chronicleHiddenRowIds();
            const visible = rows.filter(r => !hidden.has(r.rowId));
            const bigText = summarySheet ? sheetToText(summarySheet) : '';
            meta.kept = visible.length;
            meta.hidden = rows.length - visible.length;
            meta.bigRows = summarySheet ? Math.max(0, (summarySheet.content || []).length - 1) : 0;
            const detail = (bigText ? `<大总结>\n${bigText}\n</大总结>\n\n` : '')
                + visible.map(r => `${r.code}｜${r.span}\n${r.text}`).join('\n\n');
            meta.words = detail.length;
            return { mode, list: '', detail, meta };
        }

        // 精选模式（§7.4）：目录 + 本地命中正文，零调用
        const catalogRows = Math.max(1, Number(m.jiyaoCatalogRows) || 100);
        const catalog = rows.slice(-catalogRows);
        const listLines = catalog.map(r => `- ${r.code}｜${r.summary}`);
        if (rows.length > catalog.length) listLines.push(`更早的 ${rows.length - catalog.length} 条概览未列出。`);

        const hits = chronicleHits(rows, opts && opts.corpusParts, opts && opts.proper);
        const budget = Math.max(0, Number(m.jiyaoMaxDetailChars) || 12000);
        const withTalk = m.jiyaoIncludeTalk !== false;
        const blocks = [];
        let used = 0;
        let cut = 0;
        for (const r of hits) {
            const body = (withTalk && r.talk) ? `${r.text}\n（重要对话）${r.talk}` : r.text;
            const block = `${r.code}｜${r.span}\n${body}`;
            if (used + block.length > budget) { cut++; continue; }
            used += block.length;
            blocks.push(block);
        }
        meta.catalog = catalog.length;
        meta.hits = hits.length;
        meta.kept = blocks.length;
        meta.cut = cut;
        meta.words = used;
        return { mode, list: listLines.join('\n'), detail: blocks.join('\n\n'), meta };
    }

    // ==================== 5.2.1 链式生成间的复用（§13.3） ====================
    // 链式生成一次事件会连着调几次 gatherContext，纪要取用与状态表在「同一对话 + 同一楼层数 +
    // 同一事件名 + 同一套纪要设置」下必然一样，没必要每层重扫一遍全部楼层。
    // 一期踩过的坑是「跨生成也复用」（外部改了书仍读旧快照），所以键里带上楼层数与设置，
    // 任何一项变了就重算，不留跨生成的旧值。
    let jiyaoMemo = null;

    function jiyaoMemoKey(event) {
        const context = ctx();
        const chat = (context && context.chat) || [];
        const st = getSettings();
        const m = (st && st.memory) || {};
        const id = (context && (context.chatId || (context.chatMetadata && context.chatMetadata.id))) || '';
        return [
            String(id || ''),
            String(chat.length),
            String((event && event.name) || ''),
            String(m.jiyaoMode || ''),
            String(m.jiyaoCatalogRows || ''),
            String(m.jiyaoRecentRows || ''),
            String(m.jiyaoIncludeTalk === false ? 0 : 1),
            String(m.jiyaoMaxDetailChars || ''),
        ].join('|');
    }

    /** 同一轮的链式节点复用一次取用结果；键不匹配就重算（§13.3） */
    function packJiyaoForEvent(event, build) {
        const key = jiyaoMemoKey(event);
        if (jiyaoMemo && jiyaoMemo.key === key) {
            debug('纪要取用：复用本轮已算好的结果（链式节点间）');
            return jiyaoMemo.value;
        }
        const value = build();
        jiyaoMemo = { key, value };
        return value;
    }

    /** 新一轮生成入口清一次，避免上一轮的结果被当成这一轮的（对照一期 beginWorldBookSession） */
    function resetJiyaoMemo() {
        jiyaoMemo = null;
    }

    // ==================== 5.3 状态表（六张，四模式通用，§6） ====================

    const STATE_TABLE_ORDER = ['global', 'protagonist', 'characters', 'skills', 'inventory', 'quests'];

    /**
     * 取六张状态表（§6）。直接读楼层里的表数据，不读 shujuku 塞进世界书的那份导出快照
     * ——快照是给生成模型看的，可能滞后一轮；事件大纲要的是最新值。
     */
    /**
     * 重要角色表按专名筛行。2026-12-07 改走「事件专名优先」，替换原来的一刀切地名匹配。
     *
     * 旧做法把姓名与所在地点拆开，任一段撞上语料就留。真机（兰开斯特堡·第二卷）实测失效：
     * 地点是「阿尔比恩王国·兰开斯特堡·坡道北段·挂灯客栈」这种层级写法，拆开后
     * 「兰开斯特堡」在语料里出现 23 次、「挂灯客栈」35 次——因为每楼都写这个地点。
     * 24 人里留下 12 人，等于没筛；而同一份数据里，真正该带的南坡村村长又不在表内。
     *
     * 现在的三层：
     *   ① 强命中：姓名或地点出现在事件自己的文本里（事件名、框架提示、目的、走向、委托）
     *      ——这是「这件事要打交道的人」，必带，不受在场状态影响。
     *   ② 在场：状态列写着在场的人，带。事件跨场景时他们是最可能出场的。
     *   ③ 只撞到通用地名的，不带。地名越往上层越宽（王国 > 城堡 > 路段 > 店铺），
     *      拿它当判据等于把所有本地住户都放进来，那正是要被筛掉的。
     *
     * 兜底：①②都没人 → 退回在场的；在场的也没有 → 全带（否则模型会以为这世界没人）。
     */
    function filterCharacterSheet(sheet, corpusText, keepAll) {
        const content = (sheet && sheet.content) || [];
        if (keepAll || content.length < 2 || !corpusText) return sheet;
        const header = content[0] || [];
        const findCol = (words) => {
            for (const w of words) {
                const i = header.findIndex(h => String(h || '').includes(w));
                if (i >= 0) return i;
            }
            return -1;
        };
        const iName = findCol(['姓名', '人物名称']);
        const iState = findCol(['在场状态']);
        const iAway = findCol(['是否离场']);
        const split = (v) => String(v == null ? '' : v).split(/[·•・\s\/、,，]+/).map(x => x.trim()).filter(x => x.length >= 2);
        const isPresent = (r) => {
            const st = iState >= 0 ? String(r[iState] || '') : '';
            const aw = iAway >= 0 ? String(r[iAway] || '') : '';
            if (st) return st.includes('在场');
            if (aw) return !(aw.includes('是') || aw.includes('离'));
            return true;   // 两列都没有 → 当未知，按在场处理，别把新角色漏光
        };
        const rows = content.slice(1).filter(r => Array.isArray(r));
        // 强命中只认姓名。地点不参与——层级地名（王国·城堡·路段·店铺）越往上层越宽，
        // 拿它撞事件文本等于把整座城的住户都算成「点名到的」，那是旧做法失效的原因。
        const named = rows.filter(r => {
            const names = split(iName >= 0 ? r[iName] : '');
            return names.some(w => corpusText.indexOf(w) >= 0);
        });
        const namedSet = new Set(named);
        const present = rows.filter(r => isPresent(r) && !namedSet.has(r));
        let picked = named.concat(present);
        let how = 'named+present';
        if (!picked.length) {
            picked = rows.filter(isPresent);
            how = 'present';
        }
        if (!picked.length) {
            picked = rows;
            how = 'all';
        }
        // 保持表内原顺序，别让强命中排到前面去改变模型对「谁在场」的直觉
        const keep = new Set(picked);
        picked = rows.filter(r => keep.has(r));
        return {
            name: sheet.name,
            content: [header].concat(picked),
            filter: { total: rows.length, kept: picked.length, how, named: named.length },
        };
    }


    function buildStateTablesText(sheets, corpusParts) {
        const manual = sheetManualMap();
        const { text: corpusText } = corpusGrams(corpusParts);
        const byConcept = new Map();
        for (const [k, sheet] of sheets.entries()) {
            const c = matchSheetConcept(sheet, k, manual);
            if (!c || c === 'chronicle' || c === 'options') continue;
            if (!byConcept.has(c)) byConcept.set(c, sheet);
        }
        const blocks = [];
        const found = [];
        let charFilter = null;
        for (const id of STATE_TABLE_ORDER) {
            let sheet = byConcept.get(id);
            if (!sheet) continue;
            if (id === 'characters') {
                sheet = filterCharacterSheet(sheet, corpusText, false);
                charFilter = sheet.filter || null;
            }
            const body = sheetToText(sheet);
            if (!body) continue;   // 空表整张跳过，不输出标题（§6.3）
            const def = SHEET_CONCEPTS.find(c => c.id === id);
            blocks.push(`# ${def ? def.label : id}\n${body}`);
            found.push(def ? def.label : id);
        }
        return { text: blocks.join('\n\n'), tables: found, charFilter };
    }

    function shujukuAdapter() {
        return {
            id: 'shujuku-jiyao',
            label: 'shujuku 纪要',
            detect() {
                const sheets = collectSheetsFromChat();
                return parseChronicle(findChronicleSheet(sheets)).length > 0;
            },
            describe() {
                const sheets = collectSheetsFromChat();
                const rows = parseChronicle(findChronicleSheet(sheets));
                if (!rows.length) return '未检测到纪要数据';
                const mode = detectShujukuMode();
                const modeText = mode ? (MODE_LABEL[mode] || mode) : '模式未识别';
                return `shujuku 纪要（${modeText}模式，${rows.length} 条可用）`;
            },
            rows() {
                return parseChronicle(findChronicleSheet(collectSheetsFromChat()));
            },
            mode() {
                return detectShujukuMode();
            },
            sheets() {
                return collectSheetsFromChat();
            },
        };
    }

    function floorsAdapter() {
        return {
            id: 'recent-floors',
            label: '最近楼层 + 世界书',
            detect() { return true; },
            describe() {
                const context = ctx();
                const n = ((context && context.chat) || []).length;
                return `最近楼层 + 世界书（共 ${n} 楼）`;
            },
        };
    }

    const ADAPTERS = [
        Object.assign(shujukuAdapter(), { priority: 1 }),
        Object.assign(floorsAdapter(), { priority: 99 }),
    ];

    /** 分步诊断 shujuku 接入状态，供设置页显示 */
    /**
     * 分步诊断 shujuku 接入状态，供设置页「体检」按钮显示。
     * 2026-11-22 二期扩：补飞航开关、表识别结果、状态表、纪要模式四项——
     * 「装了记忆插件但记得更少」这类问题，全靠这一段一次说清。
     */
    function diagnoseShujuku() {
        const out = [];
        const st = getSettings();
        const scope = shujukuScope();
        const mode = detectShujukuMode();
        const flightOn = !!(scope && scope.flight && scope.flight.enabled === true);
        out.push(mode
            ? `模式：${MODE_LABEL[mode] || mode}${flightOn ? '（飞航开关开着，填表模式被它盖住）' : ''}`
            : '模式：未识别（ScopedConfig 里没有记录）');

        const sheets = collectSheetsFromChat();
        out.push(`从楼层扫到表格：${sheets.size} 张${sheets.size ? '（' + Array.from(sheets.keys()).slice(0, 6).join('、') + '）' : ''}`);

        // 表识别结果（§4.4 三层匹配 + §4.5 人工指定）
        const manual = sheetManualMap();
        const seen = [];
        for (const [k, sh] of sheets) {
            const c = matchSheetConcept(sh, k, manual);
            const def = c ? SHEET_CONCEPTS.find(x => x.id === c) : null;
            seen.push(`${(sh && sh.name) || k}→${def ? def.label : '未识别'}${manual[k] ? '（手动指定）' : ''}`);
        }
        out.push(`表识别：${seen.length ? seen.join('；') : '（未扫描到表格）'}`);

        // 状态表（§6）：六张，四模式下都读
        const state = buildStateTablesText(sheets);
        out.push(`状态表：读到 ${state.tables.length} 张${state.tables.length ? '（' + state.tables.join('、') + '）' : ''}，${state.text.length} 字`);

        // 纪要模式（§5.3 / §7.2）：设置值 → 实际生效值
        const want = (st.memory && st.memory.jiyaoMode) || 'follow';
        const actual = resolveJiyaoMode(mode, want);
        out.push(`纪要模式：设置「${JIYAO_MODE_LABEL[want] || want}」→ 实际「${JIYAO_MODE_LABEL[actual] || actual}」`
            + (want === 'summary' && actual !== 'summary' ? '（设了总结模式但当前不是经典表格模式，已按精选模式取）' : ''));

        const sheet = findChronicleSheet(sheets);
        if (!sheet) {
            out.push('纪要表：未找到（表名与 uid 词表均未匹配；请在「表识别」中指定）');
            return out;
        }
        out.push(`纪要表：已找到（${(sheet.content || []).length} 行）`);
        const rows = parseChronicle(sheet);
        out.push(`解析出纪要：${rows.length} 条${rows.length ? '（' + rows[0].code + ' … ' + rows[rows.length - 1].code + '）' : ''}`);
        if (!rows.length && sheet.content && sheet.content.length >= 1) {
            out.push('表头：' + (sheet.content[0] || []).join(' | '));
            out.push('解析为 0 条说明「编码索引」那一列没认出来，不是表里没数据。');
        }
        return out;
    }

    // 上次判定结果，用于去重：设置页每渲染一次都会探测一次，
    // 结果没变就不该再记一条日志
    let lastAdapterSig = S.lastAdapterSig; // 引用指向 S，值统一存 S

    function resolveAdapter() {
        const s = getSettings();
        const wanted = s.memory.source || 'auto';
        const decided = (() => {
            if (wanted !== 'auto') {
                const a = ADAPTERS.find(x => x.id === wanted);
                if (a && a.detect()) return { adapter: a, degraded: false };
                const fallback = ADAPTERS.find(x => x.id === 'recent-floors');
                return { adapter: fallback, degraded: true, wanted };
            }
            const hits = ADAPTERS.filter(a => a.detect()).sort((x, y) => x.priority - y.priority);
            const picked = hits[0] || ADAPTERS[ADAPTERS.length - 1];
            // shujuku 有数据却选不到时，多半是时序问题：表格写在 AI 回复楼里，
            // 那一轮回复还没落盘就读，自然扫不到。把这点说出来，免得以为是配置错了
            const shujuku = ADAPTERS.find(a => a.id === 'shujuku-jiyao');
            if (picked.id !== 'shujuku-jiyao' && shujuku && !hits.some(a => a.id === 'shujuku-jiyao')) {
                const sheets = collectSheetsFromChat();
                const hint = sheets.size
                    ? `扫到 ${sheets.size} 张表但没有纪要表可用`
                    : '当前楼层里没有任何 shujuku 表格数据';
                warn(`记忆来源：shujuku 纪要本次未检测到（${hint}），已退回最近楼层。`
                    + '如果主对话确实在用 shujuku，可能是那一轮 AI 回复还没把表格写进楼层，等回复完成或硬刷页面后重试');
            }
            return { adapter: picked, degraded: false };
        })();

        // 只有判定结果（适配器 + 是否降级 + 数据量描述）真的变了才记日志
        const sig = decided.adapter.id + '|' + (decided.degraded ? 'degraded' : 'ok') + '|' + decided.adapter.describe();
        if (sig !== S.lastAdapterSig) {
            S.lastAdapterSig = sig;
            if (decided.degraded) {
                warn(`记忆来源：设置要「${ADAPTERS.find(x => x.id === wanted)?.label || wanted}」但检测不到数据，已降级为「${decided.adapter.label}」（${decided.adapter.describe()}）`);
            } else if (wanted === 'auto') {
                log(`记忆来源：自动选择「${decided.adapter.label}」，${decided.adapter.describe()}`);
            } else {
                // 首次判定和之后切换来源、数据量变化都报，方便一进来就确认用的是什么
                log(`记忆来源：按设置使用「${decided.adapter.label}」，${decided.adapter.describe()}`);
            }
        }
        return decided;
    }

import {
  S,
  ctx,
  debug,
  error,
  getSettings,
  log,
  warn,
} from '../core/base.js';
export {
  ADAPTERS,
  COLUMN_CONCEPTS,
  JIYAO_MODE_LABEL,
  MODE_LABEL,
  SHEET_CONCEPTS,
  STATE_TABLE_ORDER,
  bigSummarySheetKey,
  buildColumnMap,
  buildJiyaoContext,
  buildStateTablesText,
  canonicalName,
  chronicleHiddenRowIds,
  chronicleHits,
  chronicleTermFreq,
  collectLegacySheets,
  collectProperNouns,
  collectSheetsFromChat,
  corpusGrams,
  ddlColumnNames,
  detectShujukuMode,
  diagnoseShujuku,
  filterCharacterSheet,
  findChronicleSheet,
  floorsAdapter,
  jiyaoMemo,
  jiyaoMemoKey,
  lastAdapterSig,
  matchSheetConcept,
  packJiyaoForEvent,
  parseChronicle,
  resetJiyaoMemo,
  resolveAdapter,
  resolveJiyaoMode,
  sheetManualMap,
  sheetToText,
  shujukuAdapter,
  shujukuScope,
};
