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
        return [
            '你是跑团主持人的助手，负责把一名「非玩家角色」记述清楚，供后续撰写正文时对照使用。',
            '',
            '本文件只描写这个人自身：他的取向、所求、底线、在何种情形下会破例，以及最近在做什么。',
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
        L.push('  近况（recentActivity）必写：写他眼下最近在做什么、手头正忙哪件事；用户没填就由你依据');
        L.push('  身份、动机与近期剧情补写，不得留空；不要写成入场时机，也不要写成因主角行动才触发的条件。');
        L.push('');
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
     * 引用既有 NPC 时，从扩展自己写入的 NPC 条目正文里剔除「近况」这一行。
     * 近况只属于 NPC 档案；场景引用另有「正在做什么」，任务委托方也不需要它。
     * 只删扩展写入的「近况：…」及其续行；第三方条目的原文不改。
     */
    function stripNpcRecentForRef(text) {
        const src = String(text || '').replace(/\r\n?/g, '\n');
        const lines = src.split('\n');
        const keepLabels = npcFieldsOf(null)
            .filter(f => !f.control && f.key !== 'name' && f.key !== 'alignMain' && f.key !== 'alignSub' && f.key !== 'recentActivity')
            .map(f => f.label + '：');
        const out = [];
        let skipping = false;
        for (const line of lines) {
            if (!skipping && line.startsWith('近况：')) { skipping = true; continue; }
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
            if (f.control || f.key === 'name' || f.key === 'recentActivity') continue;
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
        const pick = pickWriteWorldBook();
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
            const book = draft.worldBook || pickWriteWorldBook().book;
            if (!book) throw new Error('无可写入的世界书');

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
            draft.name = name;
            draft.keywords = keywords;
            draft.status = 'active';
            draft.adoptedAt = new Date().toISOString();
            saveMetaNow();
            log('已采用 NPC「' + name + '」，条目 uid=' + res.uid);
            toast('已写入世界书：「' + name + '」');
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
    function saveNpcEdit(id, patch) {
        const meta = getMeta();
        const d = ensureNpcDrafts(meta);
        const draft = d[id];
        if (!draft) throw new Error('未找到该待选 NPC');
        if (draft.status !== 'draft') throw new Error('仅可编辑待选 NPC；已采用的请先删除再改');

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

        draft.npc = npc;
        draft.name = name;
        draft.keywords = keywords;
        saveMetaNow();
        log('已保存对 NPC「' + name + '」的修改');
        return draft;
    }
