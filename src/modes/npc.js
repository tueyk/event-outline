    // ==================== 14. NPC 模式（2026-12-13 危晓定） ====================
    //
    // 第四个生成模式，与单事件、事件链、场景并列。
    //
    // 与场景的关系：场景里的 NPC 要素只写**路人**（三条：是谁、所知与所不知、反应规则），
    // 本片段生成的是**配角与重要角色**，单独成条目、单独待选、单独采用。
    //
    // 链路与场景一致：生成 → 待选 → 编辑 → 采用（写世界书）→ 可撤销。
    // 差异只在两处：
    //   一是字段（见 `NPC_FIELDS`），
    //   二是采用后能被「任务」与「场景」引用（展开式，见 `npcExpandForPrompt`）。
    //
    // 不做的：动态字段（态度、好感）、与主角相关的描述、桌上速演台词。
    // 理由见 `01-const.js` 的 NPC 段注释。

    /** 取 NPC 字段里的一栏；列表型不适用（NPC 不是列表型的） */
    function npcFieldOf(key) {
        return NPC_FIELDS.find(f => f.key === key) || null;
    }

    const NPC_KEYWORDS_PLACEHOLDER = '选填；以逗号、顿号或换行分隔，留空由模型拟定';
    const NPC_KEYWORDS_INPUT_HINT = '用于世界书按关键词触发；角色姓名始终包含在内。';

    /** 关键词归一：支持数组或分隔文本，去空、去重、保留原顺序与首次写法 */
    function normalizeNpcKeywords(raw) {
        const source = Array.isArray(raw)
            ? raw
            : (raw == null ? [] : String(raw).split(/[\n,，、;；]+/));
        const out = [];
        const seen = new Set();
        for (const item of source) {
            if (typeof item !== 'string' && typeof item !== 'number') continue;
            const s = String(item).trim();
            if (!s) continue;
            const key = s.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(s);
        }
        return out;
    }

    /** 最终姓名始终保留在关键词中；缺失时置顶补入 */
    function npcKeywordsWithName(raw, name) {
        const list = normalizeNpcKeywords(raw);
        const nm = String(name == null ? '' : name).trim();
        if (!nm) return list;
        const lower = nm.toLowerCase();
        if (list.some(x => x.toLowerCase() === lower)) return list;
        return [nm].concat(list);
    }

    /** 生成时的取值范围：用户已填则原样采用（仅补入姓名），留空才取模型拟定 */
    function resolveNpcKeywords(userRaw, modelRaw, name) {
        const given = normalizeNpcKeywords(userRaw);
        return npcKeywordsWithName(given.length ? given : normalizeNpcKeywords(modelRaw), name);
    }

    /** 待选编辑：名字变更时把关键词中的旧名替换为新名，其它别名保留，并确保新名在内 */
    function syncNpcKeywordsOnEdit(raw, oldName, newName) {
        const oldTrim = String(oldName == null ? '' : oldName).trim();
        const oldLower = oldTrim.toLowerCase();
        const newNameStr = String(newName == null ? '' : newName).trim();
        let list = normalizeNpcKeywords(raw);
        if (oldLower && newNameStr && oldTrim !== newNameStr) {
            list = list.map(k => k.toLowerCase() === oldLower ? newNameStr : k);
        }
        return npcKeywordsWithName(list, newNameStr);
    }

    /** 一档里实际有值的字段（空串视为没填） */
    function npcFilledOf(obj) {
        const o = obj || {};
        const out = {};
        for (const f of npcFieldsOf(null)) {
            const v = String(o[f.key] == null ? '' : o[f.key]).trim();
            if (v) out[f.key] = v;
        }
        return out;
    }

    /** 行事取向写成一句：「中立邪恶，偏守序中立」/「绝对中立」 */
    function npcAlignText(obj) {
        const o = obj || {};
        const main = npcAlignLabel(o.alignMain);
        const sub = npcAlignLabel(o.alignSub);
        if (!main) return '';
        return sub ? main + '，偏' + sub : main;
    }

    /**
     * NPC 的 system prompt。
     *
     * 与场景那条的区别：场景写「这个世界长什么样」，NPC 写「这个人是个什么人」。
     * 两者共有一条铁律——**不安排主角**。NPC 的档案只写他自己，
     * 不写「主角来了他会怎么想」，因为主角是谁这个模式并不知道。
     */
    function buildNpcSystemPrompt() {
        const activityTail = npcActivityEnabled() ? '，以及最近在做什么' : '';
        return [
            '你是跑团主持人的助手，负责把一名「非玩家角色」记述清楚，供后续撰写正文时对照使用。',
            '',
            '本文件只描写这个人自身：他的取向、所求、底线、在何种情形下会破例' + activityTail + '。',
            '「底线与禁忌」只写他绝不会做的事，不写任何打破底线的条件；破例的条件全部写在「破格点」。两栏不得互相混入。',
            '本文件**不预设主角**——不写主角如何与他相识、他对主角抱有何种看法、',
            '也不写他会不会喜欢主角。主角是谁、做了什么，此处一概不知。',
            '',
            '人物须能当场演出来：写的每一条都应可直接转化为言行，不写空泛形容。',
            '',
            '输出必须为 YAML。除 YAML 外不输出任何说明文字，亦不加代码块标记以外的内容。',
            '只使用给定之键，不得自增；某项若无内容，则填写空字符串，不得虚构。',
            ...buildRequirementLines(),
        ].join('\n');
    }

    /** 行事取向的九宫格，在提示词里的说明（给模型解释九个格子的含义） */
    function npcAlignHintLines() {
        return [
            '  行事取向之主，只可从下列九者中取其一（写中文名，原样照抄）：',
            '    守序善良、中立善良、混乱善良、守序中立、绝对中立、混乱中立、守序邪恶、中立邪恶、混乱邪恶',
            '  行事取向之副，可留空；若填写，须与主相近，不可一守序一混乱地硬配。',
            '  用户若未指定主格，须由你依据下面其他各栏（身份、为人、动机、底线）推定一格，不得留空。',
        ].join('\n');
    }

    /**
     * NPC 生成的 user prompt。
     *
     * @param {object} opts
     *   （2026-12-13 起不再分档，无 tier 参数）
     *   - name       用户填的名字，可空（空则让模型起）
     *   - fields     用户已填的其余字段（与 `NPC_FIELDS` 同键），可空
     *   - ctxText    楼层与纪要等上下文
     */
    function buildNpcPrompt(opts) {
        const o = opts || {};
        const fields = o.fields || {};
        const givenKeywords = normalizeNpcKeywords(o.keywords);
        const L = [];

        // 2026-12-13：取消档位。不再告诉模型「这是配角还是重要角色」，
        // 改为让它按内容自身需要把握详略——字段全给了，写多细由它判断。
        L.push('【要生成的角色】');
        L.push('按下面各栏如实写来，该详则详、该略则略，不要为凑字数空泛铺陈。');
        L.push('');

        L.push('【用户已给定的部分】');
        L.push(npcAlignHintLines());
        const given = [];
        for (const f of npcFieldsOf(null)) {
            if (f.control) continue;
            const v = String(fields[f.key] == null ? '' : fields[f.key]).trim();
            if (v) given.push('  ' + f.label + '：' + v);
        }
        if (givenKeywords.length) given.push('  关键词：' + givenKeywords.join('、'));
        if (given.length) {
            L.push('以下为用户已写下的内容，须照其本义展开，不得违背：');
            L.push(...given);
        } else {
            L.push('用户未填任何内容，全部由你依据上下文拟定。');
        }
        const wantName = String(o.name || '').trim();
        if (wantName) {
            L.push('  名字：' + wantName + '（已给定，不得更改）');
        } else {
            L.push('  名字：留空由你起，须与世界观相合，不用现代常见名。');
        }
        L.push('');

        L.push('【输出格式】');
        L.push('输出一个 YAML 映射，键为下列几个（只写本档位要求的键）：');
        for (const f of npcFieldsOf(null)) {
            if (f.control) continue;
            L.push('  ' + f.key + ':   # ' + f.hint);
        }
        L.push('  keywords:   # 世界书关键词列表');
        L.push('  alignMain:   # 行事取向（主），九选一');
        // 2026-12-14 危晓：原来写「可留空」，真机上模型就真的只填了主格、副格空着。
        // 两个取向都是模型该给的判断，用户没写就由模型补，不许留空。
        L.push('  alignSub:    # 行事取向（副），必写；须与主格同轴或相邻，不得与主格相同');
        L.push('');
        L.push('  行事取向两个键都必须写全，均为九格之一的中文名（守序善良／中立善良／混乱善良／守序中立／');
        L.push('  绝对中立／混乱中立／守序邪恶／中立邪恶／混乱邪恶）。用户未必写过，未写即由你依其身份、');
        L.push('  为人、动机与底线推定；副格须与主格同轴或相邻，二者不得相同。');
        L.push('');
            if (npcActivityEnabled()) {
                L.push('  动向（activity）必写：写他眼下最近在做什么、手头正忙哪件事；用户没填就由你依据');
                L.push('  身份、动机与近期剧情补写，不得留空；不要写成入场时机，也不要写成因主角行动才触发的条件。');
                L.push('');
            }
        L.push('  关键词（keywords）：以列表形式给出三到五个简短称呼，涵盖最终姓名、常用姓氏、简称或昵称，');
        L.push('  以及能明确指向此人的头衔或名号。每个关键词均应自然指向这一位角色。');
        L.push('  用户已提供关键词时，输出时原样保留该组词语并包含最终姓名；用户留空关键词时，由你依据最终姓名与身份拟定。');
        L.push('');
        L.push('  底线与禁忌（bottomline）只写他绝不会做的事；不要把「什么情况下会破例、会打破这条底线」写进这一栏。');
        L.push('  破格点（breaking）只写他会违背一贯取向或打破底线的条件，两栏不得混写。');
        L.push('');
        L.push('要求：');
        L.push('  每个键只写它那一栏要求的内容，不要把某一栏的内容写到另一栏名下。');
        L.push('  用户写了「少量」「数人」这类模糊说法时，须据此推定一个具体的量。');
        L.push('  不写主角对他的看法，不写他会不会喜欢谁。');
        L.push('');

        const ctxText = String(o.ctxText || '').trim();
        if (ctxText) {
            L.push('【世界设定与近期剧情】');
            L.push(ctxText);
            L.push('');
        }

        return L.join('\n');
    }

    /**
     * 解析模型给的 NPC YAML。与 `parseScene` 同一套宽松解析，只是键集不同。
     *
     * @returns {{ok:boolean, npc:object|null, problems:string[], missingItems:Array}}
     */
    function parseNpc(raw, opts) {
        const o = opts || {};

        const problems = [];
        const missingItems = [];

        const cleaned = String(raw || '').replace(/^\uFEFF/, '');
        const body = extractCodeBlock(cleaned);
        let data = null;
        try {
            data = parseSimpleYaml(body || cleaned);
        } catch (e) {
            problems.push('YAML 解析失败：' + (e && e.message || e));
        }
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            if (!problems.length) problems.push('解析结果不是映射');
            return { ok: false, npc: null, problems, missingItems, keywords: [] };
        }

        const npc = {};
        const want = npcFieldsOf(null);
        const modelKeywords = normalizeNpcKeywords(data.keywords);

        // 行事取向：用户选过的以用户为准，模型写的只作参考。
        //
        // 2026-12-13 修：原先让模型的值直接盖上来，于是用户在表单里选「中立邪恶」，
        // 模型回一个「守序善良」，界面显示的就是守序善良——用户的输入被悄悄改掉了，
        // 而且那条「不一致」还混进漏写清单，看起来像模型漏写。
        // 现在：用户选了就锁用户的；模型偏离只记一条提示，不算漏写。
        const userFieldsIn = o.fields || {};
        const mainRaw = String(data.alignMain == null ? '' : data.alignMain).trim();
        let modelMain = '';
        if (mainRaw) {
            const hit = NPC_ALIGNMENTS.find(a => a.label === mainRaw);
            if (hit) modelMain = hit.key;
            else problems.push('行事取向（主）「' + mainRaw + '」不在九宫格内');
        }
        const subRaw = String(data.alignSub == null ? '' : data.alignSub).trim();
        let modelSub = '';
        if (subRaw) {
            const hit = NPC_ALIGNMENTS.find(a => a.label === subRaw);
            if (hit) modelSub = hit.key;
            else problems.push('行事取向（副）「' + subRaw + '」不在九宫格内');
        }

        const userMain = String(userFieldsIn.alignMain || '').trim();
        const userSub = String(userFieldsIn.alignSub || '').trim();
        npc.alignMain = userMain || modelMain;
        npc.alignSub = userSub || modelSub;

        if (userMain && modelMain && userMain !== modelMain) {
            warn('模型给的行事取向（主）「' + npcAlignLabel(modelMain) + '」与用户所选不符，已按用户所选保留');
        }
        // 副格必须与主格同轴或相邻（资料警告过「守序+混乱硬配」）。
        //
        // 2026-12-14 危晓：副格改成必填。原来「不合格就丢掉」等于默许模型不写，
        // 真机上它只给了主格。现在：与主格相同或相距过远都不算合格，
        // 记一条问题让上层按失败处理，而不是静默删掉。
        if (npc.alignSub) {
            const same = npc.alignSub === npc.alignMain;
            const far = !npc.alignMain || !npcAlignNeighbors(npc.alignMain).some(a => a.key === npc.alignSub);
            if (same || far) {
                problems.push('行事取向（副）「' + npcAlignLabel(npc.alignSub) + '」'
                    + (same ? '与主格相同' : '与主格相距过远') + '，须与主格同轴或相邻且不相同');
                delete npc.alignSub;
            }
        } else if (!userSub) {
            // 用户没写、模型也没给：这是漏写，不能当成「本来就该空着」
            problems.push('缺少行事取向（副）：九格中取一格，须与主格同轴或相邻');
        }

        // 其余文本字段
        for (const f of want) {
            if (f.control) continue;
            const v = String(data[f.key] == null ? '' : data[f.key]).trim();
            if (v) npc[f.key] = v;
        }

        // 用户给定、模型却没写出来的，逐条记下来（与场景同一套判据）
        //
        // 2026-12-13 修：行事取向那两栏跳过——它们上面已经单独处理过（用户选了就锁用户的），
        // 再进这道判据会把「模型没照着选」误报成「漏写」，界面上的「漏写」标记就成了噪声。
        const userFields = o.fields || {};
        for (const f of want) {
            if (f.control) continue;
            const u = String(userFields[f.key] == null ? '' : userFields[f.key]).trim();
            if (u && !npc[f.key]) missingItems.push(f.label);
        }

        // 必填
        for (const k of NPC_REQUIRED_KEYS) {
            if (!String(npc[k] || '').trim() && !(k === 'name' && String(o.name || '').trim())) {
                problems.push('缺少必填项：' + ((npcFieldOf(k) || {}).label || k));
            }
        }

        return { ok: problems.length === 0, npc, problems, missingItems, keywords: modelKeywords };
    }

    /** NPC 条目正文。等级写进正文开头，名字在标题行 */
    function buildNpcEntryContent(npc) {
        const o = npc || {};
        const t = null;
        const name = String(o.name || '').trim() || '未命名';
        const L = [];

        L.push('▸NPC｜' + name);
        const align = npcAlignText(o);
        if (align) L.push('行事取向：' + align);
        L.push('');

        for (const f of npcFieldsOf(t)) {
            if (f.control) continue;
            if (f.key === 'name' || f.key === 'alignMain' || f.key === 'alignSub') continue;
            const v = String(o[f.key] == null ? '' : o[f.key]).trim();
            if (v) L.push(f.label + '：' + v);
        }

        return L.join('\n');
    }

    /**
     * 引用既有 NPC 时，从扩展自己写入的 NPC 条目正文里剔除「动向」这一行。
     * 动向只属于 NPC 档案；场景引用另有「正在做什么」，任务委托方也不需要它。
     * 只删扩展写入的「动向：…」及其续行；第三方条目的原文不改。
     */
    function stripNpcActivityForRef(text) {
        const src = String(text || '').replace(/\r\n?/g, '\n');
        const lines = src.split('\n');
        const keepLabels = npcFieldsOf(null)
            .filter(f => !f.control && f.key !== 'name' && f.key !== 'alignMain' && f.key !== 'alignSub' && f.key !== 'activity')
            .map(f => f.label + '：');
        const out = [];
        let skipping = false;
        for (const line of lines) {
            if (!skipping && line.startsWith('动向：')) { skipping = true; continue; }
            if (skipping) {
                const nextField = keepLabels.some(x => line.startsWith(x))
                    || /^(?:▸NPC｜|行事取向：)/.test(line);
                if (!nextField) continue;
                skipping = false;
            }
            out.push(line);
        }
        return out.join('\n').trim();
    }

    /**
     * 把一个已采用的 NPC 展开成可直接拼进提示词的一段。
     *
     * 2026-12-13 危晓定「引用用展开」：不是只给出名字让模型自己去找，
     * 而是把档案正文整段拼进去。理由是酒馆拼提示词只认条目正文，
     * 给个名字模型未必对得上号——那正是当初事件卡「写了等于没写」的老毛病。
     */
    function npcExpandForPrompt(draft) {
        if (!draft) return '';
        const npc = draft.npc || {};
        const name = String(npc.name || draft.name || '').trim() || '未命名';
        const L = [];
        L.push('【已定角色：' + name + '】');
        const align = npcAlignText(npc);
        if (align) L.push('行事取向：' + align);
        for (const f of npcFieldsOf(null)) {
            if (f.control || f.key === 'name' || f.key === 'activity') continue;
            const v = String(npc[f.key] == null ? '' : npc[f.key]).trim();
            if (v) L.push(f.label + '：' + v);
        }
        return L.join('\n');
    }


    // ---------- 存储与生命周期 ----------

    function genNpcId() {
        return 'npc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    }

    /** NPC 草稿存在 chat_metadata 里，与场景草稿并列 */
    function ensureNpcDrafts(meta) {
        if (!meta.npcDrafts || typeof meta.npcDrafts !== 'object') meta.npcDrafts = {};
        return meta.npcDrafts;
    }

    /** 待选（status=draft），按创建时间倒序 */
    function listNpcDrafts() {
        const d = ensureNpcDrafts(getMeta());
        return Object.values(d)
            .filter(x => x && x.status === 'draft')
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    }

    /** 已采用（status=active），可被引用 */
    function listAdoptedNpcs() {
        const d = ensureNpcDrafts(getMeta());
        return Object.values(d)
            .filter(x => x && x.status === 'active')
            .sort((a, b) => String(b.adoptedAt || b.createdAt).localeCompare(String(a.adoptedAt || a.createdAt)));
    }

    function getNpcDraft(id) {
        return ensureNpcDrafts(getMeta())[id] || null;
    }

    /**
     * 生成一个 NPC。
     *
     * @param {object} opts
     *   （2026-12-13 起不再分档，无 tier 参数）
     *   - name    用户填的名字，可空
     *   - fields  用户已填的其余字段
     *   - keywords 用户填写的世界书关键词，可空（留空由模型拟定）
     */
    async function createNpc(opts) {
        const o = opts || {};
        const context = ctx();
        if (!context) throw new Error('未取到酒馆上下文');
        if (!context.chatId) throw new Error('请先打开一个对话');
        const pick = npcActivityEnabled()
            ? (() => {
                const book = getCharacterBookName() || '';
                return book
                    ? { book, reason: '' }
                    : { book: '', reason: 'NPC 动向已开启：当前角色未绑定世界书，不能生成 NPC' };
            })()
            : pickWriteWorldBook();
        if (!pick.book) throw new Error(pick.reason);


        const fields = o.fields || {};

        // 用户填了取向却不在九宫格里（理论上下拉框挡住了，防一手）
        if (fields.alignMain && !NPC_ALIGNMENTS.some(a => a.key === fields.alignMain)) {
            throw new Error('行事取向（主）不合法');
        }
        if (fields.alignMain && fields.alignSub) {
            const ok = npcAlignNeighbors(fields.alignMain).some(a => a.key === fields.alignSub);
            if (!ok) throw new Error('行事取向（副）与主相距过远，请改选相邻的格子');
        }

        setBusy(true, false, '正在生成 NPC…', 'gen');
        beginAbortableFlow();
        try {
            let prompt = '';
            let systemPrompt = '';
            // 2026-12-15：进度条必须在第一次 await 之前立起来。原来放在 gatherContext 之后，
            // 读取世界书与楼层的整段时间里只有顶部忙碌条、没有步骤进度，界面上看起来像进度条丢了。
            startProgress('正在生成 NPC');
            step('准备提示词');
            checkAbort('准备提示词');
            beginWorldBookSession();
            // 上下文：复用事件那套的拼装，但裁掉三样（2026-12-13 危晓定）。
            //
            // 2026-12-13 修：这里原先漏了 await。gatherContext 是异步的，
            // 少了 await，ctxParts 拿到的是 Promise，buildOutlineContextText 读它的
            // 属性全是 undefined，于是拼出来的上下文整段是「（无）」——
            // 进度条照样显示「世界书已载入 N 条」「最近剧情已载入 N 字」（那是函数内部的日志），
            // 但那些内容一个字都没进提示词。NPC 一直是在没有世界观的情况下凭空生成的。
            //
            // 同时给 NPC 单独裁一组：
            //   · 不要状态表——那几张讲主角此刻在哪、有多少钱、任务做到哪，与「这人是谁」无关；
            //   · 最近只取 2 楼——原来跟着设置的 4 楼走，一万七千多字，
            //     而 NPC 只需要知道「现在大概什么情况、周围什么氛围」；
            //   · 不要地名规则——那段约束的是地名，NPC 档案里不写地名。
            // 事件与场景不传 opts，行为一切照旧。
            const ctxParts = await gatherContext(null, { eventName: o.name || '' }, {
                skipStateTables: true,
                floors: 2,
                skipProperNounRule: true,
            });
            checkAbort('读取完世界书与楼层');

            step('组装最终 prompt');
            prompt = buildNpcPrompt({

                name: o.name,
                fields,
                keywords: o.keywords,
                ctxText: buildOutlineContextText(ctxParts, null, { skipProperNounRule: true }),
            });
            systemPrompt = buildNpcSystemPrompt();
            checkAbort('组装最终 prompt');

            step('请求模型');
            const raw = await callModel(systemPrompt, prompt, '', null);
            checkAbort('模型返回之后');

            step('解析 NPC');
            const res = parseNpc(raw, { fields, name: o.name, keywords: o.keywords });
            if (!res.ok) {
                // 与场景一致：漏写记警告照常进待选，真解析不出来才拦
                // 2026-12-14：缺行事取向（主/副）算硬错，不放行——这是模型的判断，不该空着进来
                const fatal = res.problems.filter(p => !/^漏写了 /.test(p) && !/^缺少必填项/.test(p));
                if (fatal.length) {
                    error('NPC 解析失败：' + res.problems.join('；'));
                    throw new Error('NPC 解析未通过：' + res.problems.join('；'));
                }
                warn('NPC 解析有问题：' + res.problems.join('；'));
            }
            const npc = res.npc;
            // 用户指定了名字就以用户的为准
            const wantName = String(o.name || '').trim();
            if (wantName) npc.name = wantName;
            const finalName = String(npc.name || '').trim() || '未命名';
            const keywords = resolveNpcKeywords(o.keywords, res.keywords, finalName);

            const meta = getMeta();
            const drafts = ensureNpcDrafts(meta);
            const id = genNpcId();
            drafts[id] = {
                id,

                name: npc.name || '未命名',
                chatId: context.chatId,
                worldBook: pick.book,
                createdAt: new Date().toISOString(),
                status: 'draft',
                fields,          // 用户填的那份，编辑时要用
                npc,             // 模型产出（已合并用户输入）
                keywords,        // 世界书绿灯关键词（姓名始终包含在内）
                rawText: String(raw || ''),
                missing: (res.missingItems || []).slice(),
            };
            // 立刻存盘，理由同 createScene：防抖期间会被旧快照覆盖
            saveMetaNow();
            log('已生成待选 NPC「' + (npc.name || '未命名') + '」');
            step('已生成待选 NPC', true);
            return drafts[id];
        } catch (e) {
            failProgress((e && e.message) || String(e));
            throw e;
        } finally {
            setBusy(false, true, null, 'gen');
        }
    }

    /** 废弃一个待选 NPC：只删记录，不碰世界书 */
    function discardNpcDraft(id) {
        const meta = getMeta();
        const d = ensureNpcDrafts(meta);
        const draft = d[id];
        if (!draft) throw new Error('未找到该待选 NPC');
        if (draft.status !== 'draft') throw new Error('该 NPC 已采用，请使用删除');
        const nm = draft.name || id;
        delete d[id];
        saveMetaNow();
        log('已废弃待选 NPC「' + nm + '」');
    }

    /**
     * 采用一个待选 NPC：写一条世界书条目，状态改 active。
     *
     * 只写一条。场景要写两条是因为任务与场景分属用户输入与模型产出，
     * NPC 只有一份产出，一条就够。
     */
    async function adoptNpcDraft(id) {
        const meta = getMeta();
        const draft = ensureNpcDrafts(meta)[id];
        if (!draft) throw new Error('未找到该待选 NPC');
        if (draft.status !== 'draft') throw new Error('该 NPC 不处于待选状态');

        setBusy(true, false, '正在写入世界书…', 'adopt');
        try {
            const book = npcActivityEnabled()
                ? (getCharacterBookName() || '')
                : (draft.worldBook || pickWriteWorldBook().book);
            if (!book) {
                throw new Error(npcActivityEnabled()
                    ? 'NPC 动向已开启：当前角色未绑定世界书，不能采用 NPC'
                    : '无可写入的世界书');
            }

            const name = String(draft.name || (draft.npc && draft.npc.name) || '未命名').trim();
            const comment = NPC_PREFIX + name + '｜chatId=' + draft.chatId;
            const content = buildNpcEntryContent(draft.npc, null);
            const keywords = npcKeywordsWithName(draft.keywords, name);

            // NPC 采用后走绿灯：按关键词触发，不再常驻；关键词单独存条目 key，不写进正文。
            const res = await upsertSceneEntry(book, content, comment, draft.entryUid, {
                key: keywords,
                constant: false,
            });

            draft.entryUid = res.uid;
            draft.entryComment = comment;
            draft.worldBook = book;
            draft.lastEntryContent = content;
            draft.name = name;
            draft.keywords = keywords;
            draft.status = 'active';
            draft.adoptedAt = new Date().toISOString();
            if (npcActivityEnabled() && npcHasActivity(draft)) npcActivityEnsureBaseline(meta);
            saveMetaNow();
            log('已采用 NPC「' + name + '」，条目 uid=' + res.uid);
            toast('已采用「' + name + '」，见「状态 → 已采用 NPC」', { ms: 7000 });
            return draft;
        } finally {
            setBusy(false, true, null, 'adopt');
        }
    }

    /**
     * 删除一个已采用的 NPC：删掉它的世界书条目，记录一并移除。
     *
     * 先删条目再删记录——反过来一旦删条目失败，记录没了，书里那条就成了孤儿。
     */
    async function revokeNpcDraft(id) {
        const meta = getMeta();
        const d = ensureNpcDrafts(meta);
        const draft = d[id];
        if (!draft) throw new Error('未找到该 NPC');
        if (draft.status !== 'active') throw new Error('该 NPC 不处于已采用状态');

        setBusy(true, false, '正在删除…', 'adopt');
        try {
            const book = draft.worldBook || pickWriteWorldBook().book;
            const problems = [];
            if (draft.entryUid != null) {
                try {
                    await deleteSceneEntry(book, draft.entryUid, draft.entryComment);
                } catch (e) {
                    problems.push('条目：' + (e && e.message || e));
                }
            }
            if (problems.length) throw new Error('删除未完成：' + problems.join('；'));

            delete d[id];
            npcActivityAfterNpcRemoved(meta, id);
            saveMetaNow();
            log('已删除 NPC「' + (draft.name || id) + '」');
            toast('已从世界书删除。刷新页面（F5）后世界书面板才会同步', { ms: 9000 });
        } finally {
            setBusy(false, true, null, 'adopt');
        }
    }

    /**
     * 保存对某个待选 NPC 的编辑。
     *
     * 与场景不同：NPC 只有一个对象，不需要「列表型整体保留」那套处理，
     * 逐字段取非空值即可。
     */
    function buildNpcEditedState(draft, patch) {
        const p = patch || {};
        const oldName = String(draft.name || (draft.npc && draft.npc.name) || '').trim();
        const npc = Object.assign({}, draft.npc || {});

        for (const f of npcFieldsOf(null)) {
            if (f.control) continue;
            if (p[f.key] === undefined) continue;
            const v = String(p[f.key] == null ? '' : p[f.key]).trim();
            if (v) npc[f.key] = v;
            else delete npc[f.key];
        }
        if (p.alignMain !== undefined) {
            if (p.alignMain && !NPC_ALIGNMENTS.some(a => a.key === p.alignMain)) throw new Error('行事取向（主）不合法');
            if (p.alignMain) npc.alignMain = p.alignMain; else delete npc.alignMain;
        }
        if (p.alignSub !== undefined) {
            if (p.alignSub) {
                if (!NPC_ALIGNMENTS.some(a => a.key === p.alignSub)) throw new Error('行事取向（副）不合法');
                if (npc.alignMain && !npcAlignNeighbors(npc.alignMain).some(a => a.key === p.alignSub)) {
                    throw new Error('行事取向（副）与主相距过远，请改选相邻的格子');
                }
                npc.alignSub = p.alignSub;
            } else {
                delete npc.alignSub;
            }
        }

        const name = String(npc.name || '').trim();
        if (!name) throw new Error('名字不得为空');
        const keywords = syncNpcKeywordsOnEdit(
            p.keywords !== undefined ? p.keywords : (draft.keywords || []), oldName, name);
        return { npc, name, keywords };
    }

    function saveNpcEdit(id, patch) {
        const meta = getMeta();
        const d = ensureNpcDrafts(meta);
        const draft = d[id];
        if (!draft) throw new Error('未找到该待选 NPC');
        if (draft.status !== 'draft') throw new Error('仅可编辑待选 NPC');

        const next = buildNpcEditedState(draft, patch);
        draft.npc = next.npc;
        draft.name = next.name;
        draft.keywords = next.keywords;
        saveMetaNow();
        log('已保存对 NPC「' + next.name + '」的修改');
        return draft;
    }

    function npcKeywordSetSig(raw) {
        return normalizeNpcKeywords(raw).map(x => x.toLowerCase()).sort().join('\u0000');
    }

    function npcEntryKeywordsMatch(entryKey, keywords, name) {
        return npcKeywordSetSig(entryKey) === npcKeywordSetSig(npcKeywordsWithName(keywords, name));
    }

    /**
     * 保存对已采用 NPC 的编辑：先核对并改写世界书里的那一条，再同步本地记录。
     * 不支持缺少 lastEntryContent 的旧记录。
     */
    async function saveAdoptedNpcEdit(id, patch) {
        if (S.busy) throw new Error('当前有操作进行中');
        const meta = getMeta();
        const d = ensureNpcDrafts(meta);
        const draft = d[id];
        if (!draft) throw new Error('未找到该 NPC');
        if (draft.status !== 'active') throw new Error('该 NPC 不是已采用状态');
        if (!npcActivityDraftInCurrentChat(draft)) throw new Error('该 NPC 不属于当前对话');
        if (typeof draft.lastEntryContent !== 'string') throw new Error('该 NPC 缺少条目写入快照，无法编辑');
        const book = String(draft.worldBook || '');
        if (!book) throw new Error('该 NPC 缺少世界书归属，无法编辑');
        const oldComment = String(draft.entryComment || '');
        if (!oldComment.startsWith(NPC_PREFIX)) throw new Error('该 NPC 的记录缺少有效条目归属');
        const hadActivity = npcHasActivity(draft);
        if (!npcActivityEnabled() && hadActivity) throw new Error('NPC 动向未开启，无法编辑仍带动向的 NPC');
        const next = buildNpcEditedState(draft, patch);
        const hasNextActivity = !!String(next.npc.activity || '').trim();
        if (!npcActivityEnabled() && hasNextActivity) throw new Error('NPC 动向未开启，不能添加动向');
        const newComment = NPC_PREFIX + next.name + '｜chatId=' + String(draft.chatId || '');
        const newContent = buildNpcEntryContent(next.npc, null);
        const keywords = next.keywords;

        setBusy(true, false, '正在保存 NPC 修改…', 'npc-edit');
        try {
            const res = await withWriteLock(async () => {
                let data;
                try {
                    data = await readNpcActivityBookFresh(book);
                } catch (e) {
                    throw new Error('读取世界书失败：' + ((e && e.message) || e));
                }
                if (!data || !data.entries) throw new Error('世界书数据无效');
                const found = findNpcActivityEntry(data, draft);
                if (!found.entry) throw new Error(found.reason || '世界书条目已找不到');
                if (String(found.entry.comment || '') !== oldComment) throw new Error('世界书条目的注释与扩展记录不一致');
                if (String(found.entry.content || '') !== draft.lastEntryContent) {
                    throw new Error('世界书条目内容与扩展记录不一致');
                }
                if (!npcEntryKeywordsMatch(found.entry.key, draft.keywords, draft.name)) {
                    throw new Error('世界书条目的关键词与扩展记录不一致');
                }
                for (const [otherId, other] of Object.entries(d)) {
                    if (otherId === id || !other || other.status !== 'active') continue;
                    if (String(other.name || '').trim().toLowerCase() === next.name.toLowerCase()) {
                        throw new Error('当前对话已有同名已采用 NPC');
                    }
                }
                for (const [uid, entry] of Object.entries(data.entries)) {
                    if (String(uid) === String(found.uid)) continue;
                    if (String(entry && entry.comment || '') === newComment) {
                        throw new Error('世界书已有同名 NPC 条目');
                    }
                }

                const foreignBefore = npcActivitySnapshotForeign(data, [found.uid]);
                const target = data.entries[found.uid];
                target.content = newContent;
                target.comment = newComment;
                target.key = keywords.slice();
                await writeWorldBook(book, data);
                let after;
                try {
                    after = await readNpcActivityBookFresh(book);
                } catch (e) {
                    const err = new Error('世界书回读失败：' + ((e && e.message) || e) + '；内容可能已写入，请先刷新核对');
                    err.written = true;
                    throw err;
                }
                if (!after || !after.entries) {
                    const err = new Error('世界书回读数据无效；内容可能已写入，请先刷新核对');
                    err.written = true;
                    throw err;
                }
                const got = after.entries[found.uid];
                if (!got || String(got.content || '') !== newContent
                    || String(got.comment || '') !== newComment
                    || !npcEntryKeywordsMatch(got.key, keywords, next.name)) {
                    const err = new Error('世界书回读内容不一致，请先刷新核对');
                    err.written = true;
                    throw err;
                }
                const check = npcActivityVerifyForeign(foreignBefore, after, [found.uid]);
                if (!check.ok) {
                    const err = new Error('世界书写后校验失败：其他条目被改动。本次已写入，请先刷新核对');
                    err.written = true;
                    throw err;
                }
                return { uid: String(found.uid) };
            });

            draft.npc = next.npc;
            draft.name = next.name;
            draft.keywords = keywords;
            draft.entryUid = res.uid;
            draft.entryComment = newComment;
            draft.worldBook = book;
            draft.lastEntryContent = newContent;
            if (hadActivity && !hasNextActivity) npcActivityAfterNpcRemoved(meta, id);
            if (!hadActivity && hasNextActivity) npcActivityEnsureBaseline(meta);
            saveMetaNow();
            log('已保存对已采用 NPC「' + next.name + '」的修改');
            toast('已保存。请先刷新页面（F5）再查看世界书。', { ms: 9000 });
            return draft;
        } finally {
            setBusy(false, true, null, 'npc-edit');
        }
    }

    // ==================== 14.1 NPC 动向更新（2026-12-17） ====================


    function npcActivityRoleBook() {
        return getCharacterBookName() || '';
    }

    function npcActivityTextOf(d) {
        if (!d || !d.npc) return '';
        const v = d.npc.activity;
        return v == null ? '' : String(v).trim();
    }

    function npcHasActivity(d) {
        return !!npcActivityTextOf(d);
    }

    function npcActivityDraftInCurrentChat(d) {
        const c = ctx();
        const cid = String((c && c.chatId) || '');
        return !!cid && String((d && d.chatId) || '') === cid;
    }

    function npcActivityCommentName(comment) {
        const c = String(comment || '');
        if (!c.startsWith(NPC_PREFIX)) return '';
        return c.slice(NPC_PREFIX.length).split('｜')[0] || '';
    }

    function npcEntryHasActivityLine(content) {
        const lines = String(content == null ? '' : content).replace(/\r\n?/g, '\n').split('\n');
        return lines.some(l => l.startsWith('动向：'));
    }

    async function readNpcActivityBookFresh(name) {
        clearWorldBookCache(name);
        const data = await readWorldBook(name);
        // readWorldBook 会把对象放进缓存；后面若原地改它，写书失败会把没落盘的内容留在缓存里。
        return JSON.parse(JSON.stringify(data));
    }

    function npcActivityFloorFinite(v) {
        if (v == null || v === '') return false;
        return Number.isFinite(Number(v));
    }

    function getNpcActivityState(meta) {
        const st = meta && meta.npcActivityState;
        return (st && typeof st === 'object' && !Array.isArray(st)) ? st : null;
    }

    function npcActivityStateShape(floorBase, narration) {
        return {
            floorBase,
            floorBaseNarration: !!narration,
            lastRun: null,
            revisions: [],
            conflict: null,
        };
    }

    /** 第一个开启后新生成、带动向且被采用的 NPC 出现时建立基线；无动向旧 NPC 不触发 */
    function npcActivityEnsureBaseline(meta) {
        if (!meta) return null;
        const cur = countFloors();
        const narration = !!(getSettings().memory && getSettings().memory.narrationMode);
        let st = getNpcActivityState(meta);
        if (!st) {
            st = npcActivityStateShape(cur, narration);
            meta.npcActivityState = st;
            return st;
        }
        if (!npcActivityFloorFinite(st.floorBase) || !!st.floorBaseNarration !== narration) {
            st.floorBase = cur;
            st.floorBaseNarration = narration;
        }
        if (!Array.isArray(st.revisions)) st.revisions = [];
        if (!('lastRun' in st)) st.lastRun = null;
        if (!('conflict' in st)) st.conflict = null;
        return st;
    }

    function npcActivityAfterNpcRemoved(meta, removedId) {
        const st = getNpcActivityState(meta);
        if (!st) return;
        const drafts = (meta && meta.npcDrafts) || {};
        const any = Object.values(drafts).some(d => d && d.status === 'active' && npcHasActivity(d));
        if (!any) {
            st.floorBase = null;
            st.floorBaseNarration = null;
        }
        if (st.conflict && Array.isArray(st.conflict.items)) {
            st.conflict.items = st.conflict.items.filter(it => String(it && it.npcId) !== String(removedId));
            if (!st.conflict.items.length) st.conflict = null;
        }
    }

    function collectLocalNpcActivityBlockers() {
        const items = [];
        const meta = getMeta();
        const drafts = (meta && meta.npcDrafts) || {};
        for (const [id, d] of Object.entries(drafts)) {
            if (!d || !npcHasActivity(d)) continue;
            const nm = d.name || (d.npc && d.npc.name) || '未命名';
            if (d.status === 'active') {
                items.push({ kind: 'active', id, label: `已采用 NPC「${nm}」` });
            } else if (d.status === 'draft') {
                items.push({ kind: 'draft', id, label: `待选 NPC「${nm}」` });
            }
        }
        return items;
    }

    async function findNpcActivityDisableBlockers() {
        const items = collectLocalNpcActivityBlockers();
        const book = npcActivityRoleBook();
        if (book) {
            let data;
            try {
                data = await readNpcActivityBookFresh(book);
            } catch (e) {
                throw new Error('读取角色绑定世界书失败，无法检查关闭条件：' + ((e && e.message) || e));
            }
            const entries = (data && data.entries) || {};
            for (const [uid, entry] of Object.entries(entries)) {
                const comment = String((entry && entry.comment) || '');
                if (!comment.startsWith(NPC_PREFIX)) continue;
                if (!npcEntryHasActivityLine(entry && entry.content)) continue;
                const nm = npcActivityCommentName(comment) || '未命名';
                items.push({ kind: 'worldbook', id: String(uid), label: `世界书条目「${nm}」` });
            }
        }
        // 读世界书期间可能有同步的待选编辑完成，返回前再补一遍本地名单，避免快照过时。
        for (const b of collectLocalNpcActivityBlockers()) {
            if (!items.some(x => x.kind === b.kind && String(x.id) === String(b.id))) items.push(b);
        }
        return items;
    }

    async function setNpcActivityEnabled(next) {
        const want = !!next;
        if (S.busy) throw new Error('当前有操作进行中，无法切换开关');
        const s = getSettings();
        if (!!s.npcActivity.enabled === want) {
            S.npcActivityNotice = null;
            return;
        }
        if (want) {
            s.npcActivity.enabled = true;
            saveSettings();
            S.npcActivityNotice = null;
            log('NPC 动向已开启');
            return;
        }
        // 关闭检查与“置为关闭”放在同一把世界书写锁里，期间采用/写入不能插队完成。
        const out = await withWriteLock(async () => {
            if (S.busy) return { kind: 'busy' };
            const blockers = await findNpcActivityDisableBlockers();
            if (S.busy) return { kind: 'busy' };
            if (blockers.length) return { kind: 'blocked', blockers };
            s.npcActivity.enabled = false;
            saveSettings();
            const meta = getMeta();
            if (meta && Object.prototype.hasOwnProperty.call(meta, 'npcActivityState')) {
                delete meta.npcActivityState;
                saveMetaNow();
            }
            S.npcActivityNotice = null;
            log('NPC 动向已关闭');
            return { kind: 'ok' };
        });
        if (out.kind === 'busy') throw new Error('当前有操作进行中，无法切换开关');
        if (out.kind === 'blocked') {
            S.npcActivityNotice = {
                chatId: (ctx() && ctx().chatId) || '',
                items: out.blockers.map(b => b.label),
            };
            log('无法关闭 NPC 动向：仍有 ' + out.blockers.length + ' 个带动向对象');
            const err = new Error('无法关闭：仍有带动向对象，详情见页面提示');
            err.blocked = true;
            throw err;
        }
    }

    /** 取本次可检查区间；基线不存在/转述口径变化时重挂并返回不触发 */
    function npcActivityWindowInfo(meta) {
        let state = getNpcActivityState(meta);
        if (!state) {
            state = npcActivityEnsureBaseline(meta);
            return { ok: false, state, dirty: true, reason: '暂无新增剧情' };
        }
        const cur = countFloors();
        const narration = !!(getSettings().memory && getSettings().memory.narrationMode);
        const oldBase = Number(state.floorBase);
        const oldNarr = !!state.floorBaseNarration;
        const valid = npcActivityFloorFinite(state.floorBase);
        if (!valid || oldNarr !== narration) {
            state.floorBase = cur;
            state.floorBaseNarration = narration;
            if (!Array.isArray(state.revisions)) state.revisions = [];
            return {
                ok: false,
                state,
                dirty: true,
                reason: '暂无新增剧情',
            };
        }
        if (cur <= oldBase) return { ok: false, state, dirty: false, reason: '没有新增剧情' };
        return { ok: true, state, fromFloor: oldBase, toFloor: cur, narration, dirty: false };
    }

    function npcSheetsFromMessage(msg) {
        const result = new Map();
        if (!msg) return result;
        const iso = msg.TavernDB_ACU_IsolatedData;
        if (iso && typeof iso === 'object') {
            for (const key of Object.keys(iso)) {
                const container = iso[key];
                if (!container || typeof container !== 'object') continue;
                const entries = container.storageFrame && container.storageFrame.logEntries;
                if (Array.isArray(entries)) {
                    const sorted = entries.slice().sort((a, b) => (b.seq || 0) - (a.seq || 0));
                    for (const item of sorted) {
                        for (const op of (item && item.operations || [])) {
                            if (!op) continue;
                            if (op.kind === 'data_replace' && op.data && typeof op.data === 'object') {
                                for (const [k, v] of Object.entries(op.data)) {
                                    if (!k.startsWith('sheet_') || !v || typeof v !== 'object' || !v.content) continue;
                                    if (!result.has(k)) result.set(k, v);
                                }
                                continue;
                            }
                            if (op.sheetKey && op.sheet && op.sheet.content) {
                                if (!result.has(op.sheetKey)) result.set(op.sheetKey, op.sheet);
                            }
                        }
                    }
                }
                const legacy = container.independentData || container;
                if (legacy && typeof legacy === 'object') {
                    for (const [k, v] of Object.entries(legacy)) {
                        if (k.startsWith('sheet_') && v && typeof v === 'object' && v.content && !result.has(k)) {
                            result.set(k, v);
                        }
                    }
                }
            }
        }
        collectLegacySheets(msg, result);
        return result;
    }

    function npcChronicleRowsFromMessage(msg) {
        const sheets = npcSheetsFromMessage(msg);
        const sheet = findChronicleSheet(sheets);
        if (!sheet) return null;
        const hidden = chronicleHiddenRowIds();
        return parseChronicle(sheet).filter(r => !hidden.has(String(r.rowId == null ? '' : r.rowId).trim()));
    }

    function npcChronicleSig(row) {
        return [String(row && row.span || ''), String(row && row.summary || ''), String(row && row.text || '')].join('\u0000');
    }

    function npcChronicleRowMap(rows) {
        const map = new Map();
        for (const r of rows) {
            const code = String(r && r.code || '').trim();
            if (code) map.set(code, npcChronicleSig(r));
        }
        return map;
    }

    /**
     * 本次窗口的剧情语料：每层有可用轮次纪要就用纪要，没有就退回该层原文。
     * 不把长期“大总结”当增量；找不到可稳定归属的纪要时只影响该层，仍会用原文。
     */
    function buildNpcActivityCorpus(fromFloor, toFloor) {
        const s = getSettings();
        const narration = !!(s && s.memory && s.memory.narrationMode);
        const all = getChatMessages();
        const eligible = narration ? all.filter(m => !m.is_user) : all;
        const end = Math.max(0, Math.min(Number(toFloor) || 0, eligible.length));
        const start = Math.max(0, Math.min(Number(fromFloor) || 0, end));
        let useChronicle = false;
        try {
            const resolved = resolveAdapter();
            useChronicle = !!(resolved && resolved.adapter && resolved.adapter.id === 'shujuku-jiyao');
        } catch (e) {
            useChronicle = false;
        }
        let prev = null;
        if (useChronicle) {
            for (let i = start - 1; i >= 0; i--) {
                const rows = npcChronicleRowsFromMessage(eligible[i]);
                if (rows && rows.length) {
                    prev = npcChronicleRowMap(rows);
                    break;
                }
            }
        }
        const blocks = [];
        const floors = [];
        const codes = [];
        const refTexts = {};
        const context = ctx();
        const rawChat = (context && Array.isArray(context.chat)) ? context.chat : [];
        let summaryCount = 0;
        let rawCount = 0;
        for (let i = start; i < end; i++) {
            const msg = eligible[i];
            const floorNo = i + 1;
            let picked = null;
            if (useChronicle) {
                const rows = npcChronicleRowsFromMessage(msg);
                if (rows && rows.length) {
                    const next = npcChronicleRowMap(rows);
                    const changed = rows.filter(r => {
                        const code = String(r && r.code || '').trim();
                        if (!code) return false;
                        if (!prev) return true;
                        const old = prev.get(code);
                        return old === undefined || old !== npcChronicleSig(r);
                    });
                    if (changed.length === 1 && String(changed[0].text || '').trim()) picked = changed[0];
                    prev = next;
                }
            }
            if (picked) {
                const code = String(picked.code || '').trim();
                const head = [code || '未编号纪要', String(picked.span || '时间未记').trim(),
                    String(picked.summary || '').trim()].filter(Boolean).join('｜');
                blocks.push('[' + head + ']\n' + String(picked.text || '').trim());
                if (code) {
                    codes.push(code);
                    refTexts[code] = [String(picked.summary || ''), String(picked.text || '')].join('\n');
                }
                summaryCount++;
            } else {
                const speaker = msg.name || (msg.is_user ? '玩家' : '角色');
                const rawIdx = rawChat.indexOf(msg);
                const shownFloor = rawIdx >= 0 ? rawIdx + 1 : floorNo;
                const rawText = String(msg.mes || '').trim();
                blocks.push(`[楼层 ${shownFloor}｜${speaker}]\n${rawText}`);
                floors.push(shownFloor);
                refTexts['楼层 ' + shownFloor] = rawText;
                rawCount++;
            }
        }
        return {
            text: blocks.join('\n\n'),
            blocks: blocks.length,
            floors,
            chronicleCodes: codes,
            summaryCount,
            rawCount,
            refTexts,
            fromFloor: start,
            toFloor: end,
        };
    }

    function listNpcActivityCandidates() {
        if (!npcActivityEnabled()) return [];
        return listAdoptedNpcs().filter(d => d && npcHasActivity(d) && npcActivityDraftInCurrentChat(d));
    }

    function buildNpcActivityCandidates() {
        const list = listNpcActivityCandidates();
        return list.map((d, idx) => {
            const npc = d.npc || {};
            return {
                code: 'C' + (idx + 1),
                npcId: d.id,
                name: String(d.name || npc.name || '').trim() || '未命名',
                identity: String(npc.identity == null ? '' : npc.identity).trim(),
                keywords: npcKeywordsWithName(d.keywords, d.name || npc.name || '').join('、'),
                oldActivity: npcActivityTextOf(d),
            };
        });
    }

    function buildNpcActivitySystemPrompt() {
        return [
            '你是剧情状态记录员，只负责根据给出的候选 NPC 与本次新增剧情，核对 NPC 的当前动向是否发生变化。',
            '只做整理和事实提取，不推进剧情，不代替角色行动，不编造对话中未发生的事。',
            '只有新增剧情明确写到某位候选 NPC 眼下在做什么、手头正忙哪件事发生变化时，才更新该 NPC 的动向；没有提到或依据不足时保持当前动向，不凭性格、旧事或常识猜测。',
            '只输出给定的 JSON 代码块，不输出任何解释文字。',
        ].join('\n');
    }

    function buildNpcActivityPrompt(candidates, corpus) {
        const L = [];
        L.push('OOC: 暂停扮演，核对以下候选 NPC 在本次新增剧情中是否有新的动向。');
        L.push('');
        L.push('【可更新 NPC】（只可从下列临时编号中选择，名称与身份仅用于辨认）');
        for (const c of candidates) {
            L.push(`${c.code}｜姓名：${c.name}｜身份：${c.identity || '（未填）'}｜关键词：${c.keywords || '（无）'}｜当前动向：${c.oldActivity}`);
        }
        L.push('');
        L.push(`【本次新增剧情】（本轮纳入 ${corpus.blocks} 层，按时间顺序）`);
        L.push(corpus.text || '（无）');
        L.push('');
        L.push('【输出要求】');
        L.push('1. 只为明确出现新事实、需要改动当前动向的候选输出更新；没有变化时 updates 返回空数组。');
        L.push('2. activity 必须是替换后的完整动向正文，用一两句写清他眼下最近在做什么、手头正忙哪件事；不要只写改动片段，不要写成入场条件或对主角的态度。');
        L.push('3. 每条更新至少带一条 evidence。ref 只能抄本轮语料中实际出现的 AM 编码或“楼层 N”；quote 摘录对应的原文短句。没有可用依据就不要更新该 NPC。');
        L.push('4. 每个候选编号最多出现一次；只改动向，不要改写姓名、身份、关键词或其他档案字段。');
        L.push('5. 只输出一个 json 代码块，不要解释；格式示意如下（编号、AM 编码、文字均为占位，不得照抄）：');
        L.push('```json');
        L.push('{"updates":[{"id":"C1","activity":"新的完整动向","evidence":[{"ref":"AM0001","quote":"原文短句"}]}]}');
        L.push('```');
        return L.join('\n');
    }

    function normalizeNpcActivityEvidenceRef(raw, allowed) {
        const s = String(raw == null ? '' : raw).trim();
        const am = s.match(/^AM\d+$/i);
        if (am) {
            const code = s.toUpperCase();
            return (allowed && allowed.chronicleCodes.has(code)) ? code : null;
        }
        const fm = s.match(/^(?:楼层\s*)?(\d+)$/);
        if (fm) {
            const n = Number(fm[1]);
            return (allowed && allowed.floors.has(n)) ? ('楼层 ' + n) : null;
        }
        return null;
    }

    function npcActivityNormQuote(text) {
        return String(text == null ? '' : text)
            .replace(/\s+/g, '')
            .replace(/[“”"'‘’「」『』]/g, '');
    }

    function parseNpcActivityUpdates(raw, candidates, corpus) {
        const jsonText = extractCodeBlock(String(raw || ''), 'json');
        if (!jsonText) return { ok: false, error: '模型回复里没有 json 代码块' };
        let data;
        try {
            data = JSON.parse(jsonText);
        } catch (e) {
            try {
                data = JSON.parse(jsonText.replace(/,\s*([\]\x7d])/g, '$1'));
            } catch (e2) {
                return { ok: false, error: '盘点 JSON 解析失败：' + ((e2 && e2.message) || e2) };
            }
        }
        if (!data || typeof data !== 'object' || !Array.isArray(data.updates)) {
            return { ok: false, error: '模型回复的 JSON 缺少 updates 数组' };
        }
        const byCode = new Map();
        for (const c of candidates) byCode.set(c.code, c);
        const allowed = {
            floors: new Set(Array.isArray(corpus && corpus.floors) ? corpus.floors : []),
            chronicleCodes: new Set(Array.isArray(corpus && corpus.chronicleCodes) ? corpus.chronicleCodes : []),
        };
        const refTexts = (corpus && corpus.refTexts && typeof corpus.refTexts === 'object') ? corpus.refTexts : {};
        const accepted = new Map();
        const dropped = [];
        for (const item of data.updates) {
            const o = item && typeof item === 'object' ? item : {};
            const cand = byCode.get(String(o.id || '').trim());
            if (!cand) {
                dropped.push('未知候选编号：' + String(o.id || '').trim());
                continue;
            }
            const activity = String(o.activity == null ? '' : o.activity).trim();
            if (!activity) {
                dropped.push('候选 ' + cand.code + ' 的 activity 为空');
                continue;
            }
            const ev = [];
            const list = Array.isArray(o.evidence) ? o.evidence : [];
            for (const rawEv of list) {
                const x = rawEv && typeof rawEv === 'object' ? rawEv : {};
                const ref = normalizeNpcActivityEvidenceRef(x.ref, allowed);
                const quote = String(x.quote == null ? '' : x.quote).trim();
                if (!ref || !quote) continue;
                const sourceText = Object.prototype.hasOwnProperty.call(refTexts, ref) ? String(refTexts[ref] || '') : '';
                const nq = npcActivityNormQuote(quote);
                if (!nq || !npcActivityNormQuote(sourceText).includes(nq)) continue;
                ev.push({ ref, quote });
            }
            if (!ev.length) {
                dropped.push('候选 ' + cand.code + ' 缺少本轮有效依据');
                continue;
            }
            if (activity === cand.oldActivity) {
                dropped.push('候选 ' + cand.code + ' 的动向没有变化');
                continue;
            }
            if (accepted.has(cand.npcId)) {
                warn('NPC 动向解析：候选 ' + cand.code + ' 重复出现，只保留最后一条');
            }
            accepted.set(cand.npcId, {
                npcId: cand.npcId,
                code: cand.code,
                name: cand.name,
                oldActivity: cand.oldActivity,
                newActivity: activity,
                evidence: ev,
            });
        }
        return { ok: true, updates: Array.from(accepted.values()), dropped };
    }

    function findNpcActivityEntry(data, draft) {
        const entries = (data && data.entries) || {};
        const comment = String((draft && draft.entryComment) || '');
        if (!comment.startsWith(NPC_PREFIX)) {
            return { entry: null, uid: null, relocated: false, reason: '记录缺少有效的 NPC 条目归属' };
        }
        const atUid = entries[String(draft.entryUid)];
        if (atUid && String(atUid.comment || '') === comment) {
            return { uid: String(draft.entryUid), entry: atUid, relocated: false, reason: '' };
        }
        const hits = [];
        for (const [uid, entry] of Object.entries(entries)) {
            if (String(entry && entry.comment || '') === comment) hits.push({ uid: String(uid), entry });
        }
        if (hits.length === 1) return { uid: hits[0].uid, entry: hits[0].entry, relocated: true, reason: '' };
        return {
            entry: null, uid: null, relocated: false,
            reason: hits.length > 1 ? '同一注释匹配到多条 NPC 条目' : '世界书条目已找不到',
        };
    }

    /** 与事件写入同口径：事件条目与 shujuku 动态导出不计入外部指纹，另排除本轮目标 uid */
    function npcActivitySnapshotForeign(data, targetUids) {
        const skip = new Set((targetUids || []).map(x => String(x)));
        const map = new Map();
        const entries = (data && data.entries) || {};
        for (const [uid, entry] of Object.entries(entries)) {
            if (skip.has(String(uid))) continue;
            const comment = String(entry && entry.comment || '');
            if (comment.startsWith(ENTRY_PREFIX)) continue;
            if (isForeignManagedEntry(entry)) continue;
            map.set(String(uid), entryFingerprint(entry));
        }
        return map;
    }

    function npcActivityVerifyForeign(before, afterData, targetUids) {
        const after = npcActivitySnapshotForeign(afterData, targetUids);
        const problems = [];
        for (const [uid, hash] of before) {
            if (!after.has(uid)) problems.push('uid=' + uid + ' 消失');
            else if (after.get(uid) !== hash) problems.push('uid=' + uid + ' 内容变化');
        }
        return problems.length ? { ok: false, reason: problems.slice(0, 3).join('；') } : { ok: true };
    }

    function npcActivityConflictText(items) {
        return (Array.isArray(items) ? items : [])
            .map(it => `${it && it.name ? it.name : 'NPC'}：${it && it.reason ? it.reason : '条目不一致'}`)
            .join('；');
    }

    function npcActivityCommitNoChange(state, trigger, fromFloor, toFloor, narration) {
        const at = new Date().toISOString();
        state.lastRun = {
            at, trigger, fromFloor, toFloor,
            changedCount: 0,
            noChange: true,
        };
        state.floorBase = toFloor;
        state.floorBaseNarration = !!narration;
        state.conflict = null;
        if (!Array.isArray(state.revisions)) state.revisions = [];
        saveMetaNow();
        return { skipped: false, noChange: true, changedCount: 0 };
    }

    async function applyNpcActivityUpdates(book, updates, candidates, trigger, fromFloor, toFloor, narration) {
        return withWriteLock(async () => {
            const meta = getMeta();
            const drafts = ensureNpcDrafts(meta);
            const state = getNpcActivityState(meta);
            if (!state) {
                return { ok: false, conflict: [{ npcId: null, name: '', reason: 'NPC 动向运行状态缺失' }] };
            }
            let data;
            try {
                data = await readNpcActivityBookFresh(book);
            } catch (e) {
                throw new Error('读取角色绑定世界书失败：' + ((e && e.message) || e));
            }
            if (!data || !data.entries) throw new Error('世界书数据无效');

            const byId = new Map(candidates.map(c => [c.npcId, c]));
            const problems = [];
            const plans = [];
            for (const u of updates) {
                const cand = byId.get(u.npcId);
                const d = drafts[u.npcId];
                const name = (cand && cand.name) || (d && d.name) || u.name || u.npcId;
                let reason = '';
                if (!cand) reason = '候选不在本轮快照';
                else if (!d) reason = 'NPC 记录已不存在';
                else if (d.status !== 'active') reason = 'NPC 已不是已采用状态';
                else if (!npcActivityDraftInCurrentChat(d)) reason = 'NPC 记录不属于当前对话';
                else if (!npcHasActivity(d)) reason = 'NPC 已不带动向';
                else if (npcActivityTextOf(d) !== cand.oldActivity) reason = '动向在本次运行期间被改动';
                else if (String(d.worldBook || '') !== book) reason = '记录不在当前角色绑定世界书';
                else if (typeof d.lastEntryContent !== 'string') reason = '缺少上次同步的条目正文快照';
                let found = null;
                if (!reason) {
                    found = findNpcActivityEntry(data, d);
                    if (!found.entry) reason = found.reason || '世界书条目已找不到';
                    else if (String(found.entry.content || '') !== d.lastEntryContent) {
                        reason = '世界书条目内容与扩展记录不一致';
                    }
                }
                if (reason) {
                    problems.push({ npcId: u.npcId, name, reason });
                    continue;
                }
                const npcNext = Object.assign({}, d.npc, { activity: u.newActivity });
                plans.push({
                    update: u,
                    draft: d,
                    name,
                    oldActivity: cand.oldActivity,
                    newActivity: u.newActivity,
                    evidence: u.evidence,
                    uid: found.uid,
                    newContent: buildNpcEntryContent(npcNext, null),
                });
            }
            if (problems.length) return { ok: false, conflict: problems };
            if (!plans.length) return { ok: true, applied: [], revision: null };

            const targetUids = plans.map(p => String(p.uid));
            const foreignBefore = npcActivitySnapshotForeign(data, targetUids);
            for (const p of plans) data.entries[p.uid].content = p.newContent;

            await writeWorldBook(book, data);
            let after;
            try {
                after = await readNpcActivityBookFresh(book);
            } catch (e) {
                const err = new Error('世界书回读失败：' + ((e && e.message) || e) + '；内容可能已写入，请先刷新核对');
                err.written = true;
                err.uid = targetUids[0];
                throw err;
            }
            if (!after || !after.entries) {
                const err = new Error('世界书回读数据无效；内容可能已写入，请先刷新核对');
                err.written = true;
                err.uid = targetUids[0];
                throw err;
            }
            const badTargets = [];
            for (const p of plans) {
                const e = after.entries[p.uid];
                if (!e || String(e.content || '') !== p.newContent
                    || String(e.comment || '') !== String(p.draft.entryComment || '')) {
                    badTargets.push(p.uid);
                }
            }
            if (badTargets.length) {
                const err = new Error('世界书回读内容不一致，请先刷新核对');
                err.written = true;
                err.uid = badTargets[0];
                throw err;
            }
            const check = npcActivityVerifyForeign(foreignBefore, after, targetUids);
            if (!check.ok) {
                const err = new Error('世界书写后校验失败：其他条目被改动。本次已写入，请先刷新核对');
                err.written = true;
                err.uid = targetUids[0];
                throw err;
            }

            const at = new Date().toISOString();
            const changes = [];
            for (const p of plans) {
                const d = p.draft;
                d.npc.activity = p.newActivity;
                d.lastEntryContent = p.newContent;
                d.entryUid = p.uid;
                changes.push({
                    npcId: p.update.npcId,
                    name: p.name,
                    oldActivity: p.oldActivity,
                    newActivity: p.newActivity,
                    evidence: p.evidence,
                });
            }
            const revision = {
                id: 'npa-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
                at, trigger, fromFloor, toFloor, changes, undoneAt: null,
            };
            if (!Array.isArray(state.revisions)) state.revisions = [];
            state.revisions.push(revision);
            state.lastRun = { at, trigger, fromFloor, toFloor, changedCount: changes.length, noChange: false };
            state.floorBase = toFloor;
            state.floorBaseNarration = !!narration;
            state.conflict = null;
            saveMetaNow();
            return { ok: true, applied: changes.length, revision };
        });
    }

    async function recheckNpcActivityConflict(state, book) {
        const old = state.conflict && Array.isArray(state.conflict.items) ? state.conflict.items.slice() : [];
        if (!old.length) return { ok: true, remaining: [] };
        let data;
        try {
            data = await readNpcActivityBookFresh(book);
        } catch (e) {
            throw new Error('读取角色绑定世界书失败：' + ((e && e.message) || e));
        }
        if (!data || !data.entries) throw new Error('世界书数据无效');
        const drafts = ensureNpcDrafts(getMeta());
        const remaining = [];
        for (const item of old) {
            const d = drafts[item.npcId];
            if (!d || d.status !== 'active' || !npcHasActivity(d)) continue;
            const name = d.name || (d.npc && d.npc.name) || item.name || 'NPC';
            let reason = '';
            if (!npcActivityDraftInCurrentChat(d)) reason = 'NPC 记录不属于当前对话';
            else if (String(d.worldBook || '') !== book) reason = '记录不在当前角色绑定世界书';
            else {
                const found = findNpcActivityEntry(data, d);
                if (!found.entry) reason = found.reason || '世界书条目已找不到';
                else if (String(found.entry.content || '') !== String(d.lastEntryContent || '')) {
                    reason = '世界书条目内容与扩展记录不一致';
                } else if (found.relocated) {
                    d.entryUid = found.uid;
                }
            }
            if (reason) remaining.push({ npcId: item.npcId, name, reason });
        }
        if (remaining.length) {
            state.conflict.items = remaining;
            return { ok: false, remaining };
        }
        state.conflict = null;
        return { ok: true, remaining: [] };
    }

    async function runNpcActivityUpdate(trigger) {
        const trig = trigger === 'auto' ? 'auto' : 'manual';
        if (!npcActivityEnabled()) throw new Error('NPC 动向功能未开启');
        if (S.busy) throw new Error('当前有操作进行中');
        const book = npcActivityRoleBook();
        if (!book) throw new Error('当前角色未绑定世界书，无法更新 NPC 动向');
        const meta0 = getMeta();
        const state0 = getNpcActivityState(meta0);
        const preCandidates = buildNpcActivityCandidates();
        const hasConflict = !!(state0 && state0.conflict);
        if (!preCandidates.length && !hasConflict) {
            return { skipped: true, reason: '暂无可更新的 NPC' };
        }
        if (!hasConflict) {
            const preWin = npcActivityWindowInfo(meta0);
            if (preWin.dirty) {
                saveMetaNow();
                if (preWin.reason) log('NPC 动向更新：' + preWin.reason);
            }
            if (!preWin.ok) return { skipped: true, reason: preWin.reason };
        }

        const owner = trig === 'auto' ? 'npc-activity-auto' : 'npc-activity';
        setBusy(true, false, '正在更新 NPC 动向…', owner);
        beginAbortableFlow();
        try {
            startProgress('正在更新 NPC 动向', 'npc-activity');
            S.progress.ownerTab = 'inv';
            step('核对 NPC 动向条件');
            const meta = getMeta();
            const state = getNpcActivityState(meta);
            if (!state) throw new Error('NPC 动向状态缺失');
            if (state.conflict) {
                const rc = await recheckNpcActivityConflict(state, book);
                if (!rc.ok) {
                    saveMetaNow();
                    throw new Error('NPC 动向更新冲突尚未解除：' + npcActivityConflictText(rc.remaining));
                }
                saveMetaNow();
            }
            const candidates = buildNpcActivityCandidates();
            if (!candidates.length) {
                step('没有可更新的 NPC 动向', true);
                return { skipped: true, reason: '暂无可更新的 NPC' };
            }
            const win = npcActivityWindowInfo(meta);
            if (win.dirty) {
                saveMetaNow();
                if (win.reason) log('NPC 动向更新：' + win.reason);
            }
            if (!win.ok) {
                step(win.reason || '没有新增剧情', true);
                return { skipped: true, reason: win.reason || '没有新增剧情' };
            }
            const fromFloor = win.fromFloor;
            const toFloor = win.toFloor;
            const narration = win.narration;
            step('读取本次新增剧情');
            const corpus = buildNpcActivityCorpus(fromFloor, toFloor);
            checkAbort('整理 NPC 动向语料之后');
            if (!corpus.blocks) {
                step('没有可核对的新增剧情', true);
                return { skipped: true, reason: '暂无可核对的新增剧情' };
            }
            step(`新增剧情 ${corpus.blocks} 层：纪要 ${corpus.summaryCount} 层、原文 ${corpus.rawCount} 层`);
            checkAbort('请求 NPC 动向之前');
            step('请求模型');
            const systemPrompt = buildNpcActivitySystemPrompt();
            const prompt = buildNpcActivityPrompt(candidates, corpus);
            const raw = await callModel(systemPrompt, prompt);
            checkAbort('模型返回之后');
            step('解析 NPC 动向');
            const parsed = parseNpcActivityUpdates(raw, candidates, corpus);
            if (!parsed.ok) throw new Error(parsed.error);
            if (parsed.dropped.length) warn('NPC 动向解析丢弃条目：' + parsed.dropped.join('；'));
            if (!parsed.updates.length) {
                const none = npcActivityCommitNoChange(state, trig, fromFloor, toFloor, narration);
                step('无变更', true);
                log(`NPC 动向更新：新增剧情 ${corpus.blocks} 层无变化（楼层 ${fromFloor + 1}–${toFloor}）`);
                return none;
            }
            step('核对并写回世界书');
            const applied = await applyNpcActivityUpdates(
                book, parsed.updates, candidates, trig, fromFloor, toFloor, narration);
            if (!applied.ok) {
                state.conflict = { at: new Date().toISOString(), trigger: trig, items: applied.conflict };
                saveMetaNow();
                const err = new Error('NPC 动向更新冲突：' + npcActivityConflictText(applied.conflict));
                err.conflict = true;
                throw err;
            }
            step('已更新 NPC 动向', true);
            log(`NPC 动向已更新 ${applied.applied} 人（楼层 ${fromFloor + 1}–${toFloor}，纪要 ${corpus.summaryCount} 层、原文 ${corpus.rawCount} 层）`);
            toast('已写入世界书。请先刷新页面（F5）再查看或编辑。', { ms: 9000 });
            return { changedCount: applied.applied, revision: applied.revision };
        } catch (e) {
            failProgress((e && e.message) || String(e));
            throw e;
        } finally {
            setBusy(false, true, null, owner);
        }
    }

    async function undoNpcActivityRevision(revId) {
        if (!npcActivityEnabled()) throw new Error('NPC 动向功能未开启');
        if (S.busy) throw new Error('当前有操作进行中');
        const book = npcActivityRoleBook();
        if (!book) throw new Error('当前角色未绑定世界书，无法撤销 NPC 动向');
        const meta = getMeta();
        const state = getNpcActivityState(meta);
        if (!state || !Array.isArray(state.revisions)) throw new Error('没有可撤销的更新');
        let latestIdx = -1;
        for (let i = state.revisions.length - 1; i >= 0; i--) {
            const r = state.revisions[i];
            if (r && !r.undoneAt) { latestIdx = i; break; }
        }
        const idx = state.revisions.findIndex(r => r && r.id === revId && !r.undoneAt);
        if (idx < 0 || idx !== latestIdx) throw new Error('仅可撤销最近一条有效更新');

        const owner = 'npc-activity-undo';
        setBusy(true, false, '正在撤销 NPC 动向更新…', owner);
        try {
            startProgress('正在撤销 NPC 动向更新', 'npc-activity');
            S.progress.ownerTab = 'inv';
            step('核对本次更新涉及的条目');
            const res = await withWriteLock(async () => {
                const rev = state.revisions && state.revisions[idx];
                if (!rev || rev.id !== revId || rev.undoneAt || !Array.isArray(rev.changes) || !rev.changes.length) {
                    throw new Error('该修订无可撤销变更');
                }
                let data;
                try {
                    data = await readNpcActivityBookFresh(book);
                } catch (e) {
                    throw new Error('读取角色绑定世界书失败：' + ((e && e.message) || e));
                }
                if (!data || !data.entries) throw new Error('世界书数据无效');
                const drafts = ensureNpcDrafts(getMeta());
                const plans = [];
                const problems = [];
                for (const ch of rev.changes) {
                    const d = drafts[ch.npcId];
                    const name = (d && d.name) || ch.name || 'NPC';
                    let reason = '';
                    if (!d) reason = 'NPC 记录已不存在';
                    else if (d.status !== 'active') reason = 'NPC 已不是已采用状态';
                    else if (!npcActivityDraftInCurrentChat(d)) reason = 'NPC 记录不属于当前对话';
                    else if (!npcHasActivity(d)) reason = 'NPC 已不带动向';
                    else if (npcActivityTextOf(d) !== ch.newActivity) reason = '当前动向与待撤销修订不一致';
                    else if (String(d.worldBook || '') !== book) reason = '记录不在当前角色绑定世界书';
                    else if (typeof d.lastEntryContent !== 'string') reason = '缺少上次同步的条目正文快照';
                    let found = null;
                    if (!reason) {
                        found = findNpcActivityEntry(data, d);
                        if (!found.entry) reason = found.reason || '世界书条目已找不到';
                        else if (String(found.entry.content || '') !== d.lastEntryContent) {
                            reason = '世界书条目内容与扩展记录不一致';
                        }
                    }
                    if (reason) {
                        problems.push({ npcId: ch.npcId, name, reason });
                        continue;
                    }
                    const oldContent = buildNpcEntryContent(Object.assign({}, d.npc, { activity: ch.oldActivity }), null);
                    plans.push({ ch, draft: d, uid: found.uid, oldContent });
                }
                if (problems.length) {
                    state.conflict = { at: new Date().toISOString(), trigger: 'undo', items: problems };
                    saveMetaNow();
                    throw new Error('撤销冲突：' + npcActivityConflictText(problems));
                }
                const targetUids = plans.map(p => String(p.uid));
                const foreignBefore = npcActivitySnapshotForeign(data, targetUids);
                for (const p of plans) data.entries[p.uid].content = p.oldContent;
                await writeWorldBook(book, data);
                let after;
                try {
                    after = await readNpcActivityBookFresh(book);
                } catch (e) {
                    const err = new Error('世界书回读失败：' + ((e && e.message) || e) + '；撤销可能已写入，请先刷新核对');
                    err.written = true;
                    throw err;
                }
                if (!after || !after.entries) {
                    const err = new Error('世界书回读数据无效；撤销可能已写入，请先刷新核对');
                    err.written = true;
                    throw err;
                }
                for (const p of plans) {
                    const e = after.entries[p.uid];
                    if (!e || String(e.content || '') !== p.oldContent) {
                        const err = new Error('世界书回读内容不一致，请先刷新核对');
                        err.written = true;
                        throw err;
                    }
                }
                const check = npcActivityVerifyForeign(foreignBefore, after, targetUids);
                if (!check.ok) {
                    const err = new Error('世界书写后校验失败：其他条目被改动。本次撤销已写入，请先刷新核对');
                    err.written = true;
                    throw err;
                }
                for (const p of plans) {
                    p.draft.npc.activity = p.ch.oldActivity;
                    p.draft.lastEntryContent = p.oldContent;
                    p.draft.entryUid = p.uid;
                }
                rev.undoneAt = new Date().toISOString();
                saveMetaNow();
                return { undone: plans.length };
            });
            step('已撤销本次更新', true);
            log('已撤销 NPC 动向更新，恢复 ' + res.undone + ' 个 NPC');
            toast('已撤销更新。请先刷新页面（F5）再查看或编辑世界书。', { ms: 9000 });
            return res;
        } catch (e) {
            failProgress((e && e.message) || String(e));
            throw e;
        } finally {
            setBusy(false, true, null, owner);
        }
    }

    async function checkAutoNpcActivity() {
        if (S.npcActivityAutoRunning) return;
        if (!npcActivityEnabled()) return;
        const s = getSettings();
        const every = clampAutoEvery(s.npcActivity.autoEveryFloors, true);
        if (every <= 0) return;
        if (S.busy) {
            log(`自动 NPC 动向更新跳过：${ownerLabel(S.busyOwner || '')}正在进行`);
            return;
        }
        const candidates = listNpcActivityCandidates();
        if (!candidates.length) return;
        if (!npcActivityRoleBook()) return;
        const meta = getMeta();
        const state = getNpcActivityState(meta);
        if (!state || state.conflict) return;
        const win = npcActivityWindowInfo(meta);
        if (win.dirty) {
            saveMetaNow();
            if (win.reason) log('自动 NPC 动向更新：' + win.reason);
        }
        if (!win.ok) return;
        const since = win.toFloor - win.fromFloor;
        if (since < every) return;
        S.npcActivityAutoRunning = true;
        try {
            log(`自动 NPC 动向更新触发：距上次成功更新已过 ${since} 层（阈值 ${every} 层）`);
            const res = await runNpcActivityUpdate('auto');
            if (res && res.skipped) log('自动 NPC 动向更新跳过：' + res.reason);
            else log('自动 NPC 动向更新完成');
            if (S.panelEl && S.panelEl.classList.contains('eo-open')) repaintPage();
        } catch (e) {
            error('自动 NPC 动向更新失败：' + ((e && e.message) || e));
        } finally {
            S.npcActivityAutoRunning = false;
        }
    }

    function scheduleAutoNpcActivityCheck() {
        if (!npcActivityEnabled()) return;
        if (S.npcActivityAutoTimer) clearTimeout(S.npcActivityAutoTimer);
        S.npcActivityAutoTimer = setTimeout(() => {
            S.npcActivityAutoTimer = null;
            checkAutoNpcActivity().catch(e => warn('自动 NPC 动向更新检查失败：' + ((e && e.message) || e)));
        }, 1800);
    }
    // ==================== 16. 引用 NPC：生成前的校验与提示词拼装（2026-12-14 危晓定） ====================
    //
    // 本片段只做两件事：
    //   1. `collectNpcRefsOfPrefs` 从生成页参数里收集所有引用（委托人 + 场景 NPC 两条）；
    //   2. `resolveNpcRefsOrThrow` 在发请求之前把它们逐条解析成文本，任何一条断了就抛错拦下。
    //
    // 为什么不静默降级成纯文本：委托人没了这一单就不成立，场景里少一个人物模型会自己编一个，
    // 两种结果都比「报错让人改」更糟。
    //
    // 渲染在这里现做（见 17-npcpage.js 的 `resolveNpcRef`），不缓存、不落盘：
    // 模板读的是当前剧情状态，存下来的那份一推进剧情就过期。

    /**
     * 收齐一处生成要用到的全部引用项。
     *
     * 两处入口（2026-12-14 危晓定）：
     *   · 场景任务块的委托人（`task.taskClientRefs`）——场景页；
     *   · 场景要素里每个 NPC 条目（`picked.npc[i].__refs`）——场景页。
     * 单事件页的委托块**不做引用**，组织、行会仍按自由文本填。
     *
     * 入口对象按页面不同：场景页传 `picked`，其余按原样传 prefs。
     */
    function collectNpcRefs(source) {
        const o = source || {};
        const out = [];
        const push = (arr) => {
            if (!Array.isArray(arr)) return;
            for (const r of arr) if (r && r.name) out.push(r);
        };
        // 场景任务块的委托人
        push(o.taskClientRefs);
        if (o.task && typeof o.task === 'object') push(o.task.taskClientRefs);
        // 场景要素里的 NPC 条目
        const list = Array.isArray(o.npc) ? o.npc : [];
        for (const obj of list) if (obj && Array.isArray(obj.__refs)) push(obj.__refs);
        // 兼容旧形状：早期把引用挂在 prefs 上的写法，读到就一并清掉不算数
        return out;
    }

    /**
     * 生成前把引用全部解析成文本。任何一条不可用就整体抛错。
     *
     * 抛出的错误信息里列全部问题，不逐条弹——用户要一次看到所有断掉的引用，
     * 一条条报会逼他连着点好几次生成。
     */
    async function resolveNpcRefsOrThrow(source) {
        const refs = collectNpcRefs(source);
        if (!refs.length) return '';
        const texts = [];
        const problems = [];
        for (const r of refs) {
            const rr = await resolveNpcRef(r);
            if (rr.ok) texts.push(rr.text);
            else problems.push(rr.reason);
        }
        if (problems.length) {
            error('引用角色不可用，已拦下本次生成：' + problems.join('；'));
            throw new Error('引用角色不可用：' + problems.join('；'));
        }
        return texts.join('\n\n');
    }

    /**
     * 把引用档案拼进提示词。放在上下文之后、用户要求之前：
     * 它是「这些人是谁」的事实层，与既有世界书那段同类，不参与撰写要求。
     */
    function buildNpcRefsBlock(refText) {
        const t = String(refText || '').trim();
        if (!t) return '';
        const L = [];
        L.push('【引用角色（已给定，为唯一可信来源）】');
        L.push('下列角色的档案取自既有设定，撰写本场景时以它为准。');
        L.push('');
        L.push('沿用规则：');
        L.push('1. 姓名、身份、来历、取向、立场、当前状态，一律照档案写，措辞可随场景调整，所指不变。');
        L.push('2. 人物未曾写到的经历、关系与能力，一律视为不存在，不得替其补写背景。');
        L.push('3. 该角色在本场景中的位置、正在做之事、所知情由若已由用户给定，照原样沿用；')
        L.push('   未给定者，依其身份与当前处境的合理延伸撰写，且须与其取向、状态相容。');
        L.push('4. 角色的言行须与其取向、底线、所处状态一致。档案注明敌对、警戒、受伤、冷淡者，')
        L.push('   撰写时保持该态势，语气、动作、反应均照此推演。');
        L.push('5. 同一角色在本场景内的表现前后一致：不得一处冷淡、一处亲近，')
        L.push('   也不得因剧情需要而临时改变其立场或好恶。');
        L.push('6. 档案中未记载之能力、物品、关系，不予推定，亦不以其为描写重点。');
        L.push('');
        L.push(t);
        return L.join('\n');
    }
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
    function npcPageBook() {
        return S.npcPageBook || (S.npcPageBook = { name: '', data: null, loading: false });
    }
    function npcTplAvailable() {
        const t = (typeof globalThis !== 'undefined') ? globalThis.EjsTemplate : null;
        return !!(t && typeof t.evalTemplate === 'function' && typeof t.prepareContext === 'function');
    }
    function npcHasEjs(text) {
        return /<%/.test(String(text == null ? '' : text));
    }
    function npcTrimBlankLines(text) {
        const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
        let a = 0;
        let b = lines.length - 1;
        while (a <= b && !lines[a].trim()) a++;
        while (b >= a && !lines[b].trim()) b--;
        if (a > b) return '';
        return lines.slice(a, b + 1).map(l => l.replace(/[ \t]+$/, '')).join('\n');
    }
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
import {
  countFloors,
  gatherContext,
  getChatMessages,
} from '../core/assemble.js';
import {
  ENTRY_PREFIX,
  NPC_ALIGNMENTS,
  NPC_FIELDS,
  NPC_PREFIX,
  NPC_REF_SELF,
  NPC_REQUIRED_KEYS,
  S,
  ctx,
  error,
  extractCodeBlock,
  getMeta,
  getSettings,
  log,
  npcActivityEnabled,
  npcAlignLabel,
  npcAlignNeighbors,
  npcFieldsOf,
  parseSimpleYaml,
  saveMetaNow,
  saveSettings,
  warn,
} from '../core/base.js';
import {
  callModel,
} from '../core/generate.js';
import {
  buildOutlineContextText,
  buildRequirementLines,
  clampAutoEvery,
} from '../core/prompts.js';
import {
  beginAbortableFlow,
  checkAbort,
  failProgress,
  ownerLabel,
  repaintPage,
  setBusy,
  startProgress,
  step,
  toast,
} from '../core/utils.js';
import {
  chronicleHiddenRowIds,
  collectLegacySheets,
  findChronicleSheet,
  parseChronicle,
  resolveAdapter,
} from '../data/memory.js';
import {
  beginWorldBookSession,
  clearWorldBookCache,
  deleteSceneEntry,
  entryFingerprint,
  getCharacterBookName,
  isForeignManagedEntry,
  pickWriteWorldBook,
  readWorldBook,
  upsertSceneEntry,
  withWriteLock,
  writeWorldBook,
} from '../data/worldbook.js';
export {
  NPC_KEYWORDS_INPUT_HINT,
  NPC_KEYWORDS_PLACEHOLDER,
  adoptNpcDraft,
  applyNpcActivityUpdates,
  buildNpcActivityCandidates,
  buildNpcActivityCorpus,
  buildNpcActivityPrompt,
  buildNpcActivitySystemPrompt,
  buildNpcEditedState,
  buildNpcEntryContent,
  buildNpcPrompt,
  buildNpcRefsBlock,
  buildNpcSystemPrompt,
  checkAutoNpcActivity,
  collectLocalNpcActivityBlockers,
  collectNpcRefs,
  createNpc,
  discardNpcDraft,
  ensureNpcDrafts,
  findNpcActivityDisableBlockers,
  findNpcActivityEntry,
  genNpcId,
  getNpcActivityState,
  getNpcDraft,
  listAdoptedNpcs,
  listNpcActivityCandidates,
  listNpcDrafts,
  normalizeNpcActivityEvidenceRef,
  normalizeNpcKeywords,
  npcActivityAfterNpcRemoved,
  npcActivityCommentName,
  npcActivityCommitNoChange,
  npcActivityConflictText,
  npcActivityDraftInCurrentChat,
  npcActivityEnsureBaseline,
  npcActivityFloorFinite,
  npcActivityNormQuote,
  npcActivityRoleBook,
  npcActivitySnapshotForeign,
  npcActivityStateShape,
  npcActivityTextOf,
  npcActivityVerifyForeign,
  npcActivityWindowInfo,
  npcAlignHintLines,
  npcAlignText,
  npcChronicleRowMap,
  npcChronicleRowsFromMessage,
  npcChronicleSig,
  npcEntryHasActivityLine,
  npcEntryKeywordsMatch,
  npcExpandForPrompt,
  npcFieldOf,
  npcFilledOf,
  npcHasActivity,
  npcHasEjs,
  npcKeywordSetSig,
  npcKeywordsWithName,
  npcPageBook,
  npcPageEntryContent,
  npcRenderText,
  npcSheetsFromMessage,
  npcTplAvailable,
  npcTrimBlankLines,
  parseNpc,
  parseNpcActivityUpdates,
  readNpcActivityBookFresh,
  recheckNpcActivityConflict,
  resolveNpcKeywords,
  resolveNpcRef,
  resolveNpcRefsOrThrow,
  revokeNpcDraft,
  runNpcActivityUpdate,
  saveAdoptedNpcEdit,
  saveNpcEdit,
  scheduleAutoNpcActivityCheck,
  setNpcActivityEnabled,
  stripNpcActivityForRef,
  syncNpcKeywordsOnEdit,
  undoNpcActivityRevision,
};
