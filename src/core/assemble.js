    // ==================== 8. 上下文拼装 ====================

    function getChatMessages() {
        const context = ctx();
        const chat = (context && context.chat) || [];
        return chat.filter(m => m && !m.is_system && String(m.mes || '').trim());
    }

    /** 楼层总数（玩家楼 + AI 楼，不含系统消息），用于自动盘点的计数 */
    /**
     * 按当前模式统计楼层数（2026-11-04 危晓定：口径一）。
     * 非转述模式下用户楼也在推进剧情，玩家楼与 AI 楼合计；
     * 转述模式下用户楼只是给 AI 的指令、内容会在 AI 楼里重述一遍，所以只数 AI 楼。
     * 这个函数既用于「最近楼层」，也用于自动盘点的间隔判断，两边必须是同一个口径，
     * 否则会出现「读 8 层剧情，却按 6 条消息触发盘点」这种对不上的情况。
     */
    function countFloors() {
        const msgs = getChatMessages();
        // 读设置失败时按非转述处理：宁可多算一层，也不要因为异常把楼层数成 0。
        // 注意 getSettings() 本身也要包在 try 里——它抛的话整段函数就断了，
        // 只包住读属性那一步接不住
        let narration = false;
        try {
            const s = getSettings();
            narration = !!(s && s.memory && s.memory.narrationMode);
        } catch (e) {
            narration = false;
        }
        if (!narration) return msgs.length;
        return msgs.filter(m => !m.is_user).length;
    }

    /**
     * 自动盘点是否该跑：自上次盘点以来新积累的楼层数达到设置值就返回。
     * autoEveryFloors = 0 关闭自动盘点；没有进行中事件时不跑。
     *
     * 楼层口径跟着转述模式走（2026-11-04 危晓定）：非转述时玩家楼也在推进剧情，
     * 玩家楼 + AI 楼合计；转述时用户楼只是指令、内容会在 AI 楼里重述，所以只数 AI 楼。
     * 因为口径会变，基线必须连着「当时是哪种口径」一起记：
     * 用户切了模式，旧基线就作废，按新口径在当前位置重挂一次，从这一刻重新累计。
     * 不这么做的话，一开转述，计数从「全部楼」掉成「只数 AI」，since 会突然变负；
     * 关掉转述又会让攒了很久的差额一次性冒出来，直接把盘点触发掉。
     */
    function shouldAutoInventory() {
        const s = getSettings();
        if (s.tracker.mode !== 'auto') return false;
        const every = Math.max(0, Number(s.tracker.autoEveryFloors) || 0);
        if (every <= 0) return false;
        const ev = getCurrentEvent();
        if (!ev || ev.status !== 'active') return false;
        const cur = countFloors();
        const narrationNow = !!(s.memory && s.memory.narrationMode);
        // 老事件没有 floorBase：以当前楼层为基线，从现在开始累计
        if (!Number.isFinite(Number(ev.floorBase))) {
            ev.floorBase = cur;
            ev.floorBaseNarration = narrationNow;
            saveMeta();
            return false;
        }
        // 模式换了，旧基线是按另一种口径量的，现在重挂
        if (!!ev.floorBaseNarration !== narrationNow) {
            ev.floorBase = cur;
            ev.floorBaseNarration = narrationNow;
            saveMeta();
            log(`转述模式${narrationNow ? '开启' : '关闭'}，自动盘点基线按新口径重挂到第 ${cur} 层`);
            return false;
        }
        const since = cur - Number(ev.floorBase);
        if (since < every) return false;
        return { cur, since, every };
    }

    /**
     * 收集最近楼层。
     * 转述模式（2026-11-04）：开着时只取 AI 楼。有些卡的玩家楼只是给 AI 的指令，
     * AI 楼会把内容转述一遍，两边都读等于同一段剧情读两遍，
     * 既浪费 token，又可能让模型把一件事当成发生了两次。
     * 上限按「实际取到的楼数」算，不是按扫过的消息数——转述模式下用户楼被跳过，要一直往前够到够数为止。
     */
    async function collectRecentFloors(limit) {
        const s = getSettings();
        const narration = !!(s.memory && s.memory.narrationMode);
        const msgs = getChatMessages();
        const out = [];
        // 2026-12-08 危晓：这个循环里原来没有任何中断点。
        // 它是同步循环，JS 单线程跑起来以后外部改不了它，只能自己每若干轮醒一次看信号。
        // 每轮都查会拖慢大存档（几万条消息时开销可观），所以每 64 轮查一次——
        // 中断的粒度是「最多再多处理 64 条」，相对于整段扫描可以忽略。
        let tick = 0;
        for (let i = msgs.length - 1; i >= 0 && out.length < limit; i--) {
            // 2026-12-08：带上已取到几条，读者能看出停在哪一段
            if ((++tick & 63) === 0 && typeof checkAbort === 'function') {
                checkAbort(`读取最近楼层（已取 ${out.length}/${limit} 条）`);
            }
            const m = msgs[i];
            if (narration && m.is_user) continue;
            const name = m.name || (m.is_user ? '玩家' : '角色');
            out.unshift(`${name}：\n${String(m.mes || '').trim()}`);
        }
        // 循环走完再看一眼：刚好在最后一轮点了放弃，也要能停住，不至于带回半份上下文继续跑
        if (typeof checkAbort === 'function') checkAbort(`读取最近楼层（已取 ${out.length}/${limit} 条）`);
        return out.join('\n\n');
    }

    /** 生成事件状态卡文本 */
    function buildStateCard(event, statusOverride) {
        if (!event) return '';
        const lines = [];
        const shownStatus = statusOverride || event.status;
        lines.push(`事件：${event.name}（${statusLabel(shownStatus)}）`);

        // 内层取值（2026-11-05 M1；M2 评审后收成公共函数）：
        // 内层字段只从 structure 下面取，不回落顶层。老事件的扁平形状读不出来，这是既定口径。
        const outlineOf = event.outline || {};
        const inner = k => innerField(outlineOf, k);

        // 主类型：新事件写在 event_type.primary，老事件可能没有
        const typeNode = outlineOf.event_type;
        const mainType = (typeNode && typeof typeNode === 'object')
            ? String(typeNode.primary || '').trim() : '';
        if (mainType) {
            const subs = (typeNode && Array.isArray(typeNode.secondary)) ? typeNode.secondary : [];
            lines.push(`类型：${mainType}${subs.length ? '（次类型：' + subs.join('、') + '）' : ''}`);
        }

        // 委托关系（2026-11-05 M1 新增，定稿 §4 contract）：可选，有才写
        // 2026-11-09 M14.5 真机：这段原来只认 client/request/reward/acceptance/breach/subcontract
        // 六个子键。NSFW 骨架里 contract 写的是 scope（范围）/ authority（支配关系），
        // 两个都不在名单里，整块被静默丢掉——界面上看不出「漏了」，因为连标题都没有。
        // 现在按下表统一取，表外的子键也兜住（用 keyText 出中文名），不再静默吞。
        const CONTRACT_FIELDS = [
            // 2026-12-14：与表单标签统一叫「委托方」（组织、行会也是委托方）
            ['client', '委托方'],
            ['request', '诉求'],
            ['reward', '报酬'],
            ['acceptance', '验收'],
            ['breach', '违约'],
            // 2026-11-26 需求 4.32：委托表新增的两项
            ['proof_form', '凭据形式'],
            ['channel', '发布渠道'],
            ['other', '其他'],
            ['subcontract', '转包'],
            ['scope', '范围'],
            ['authority', '支配关系'],
            ['reveal', '揭示条件'],
        ];
        const contract = outlineOf.contract;
        if (contract && typeof contract === 'object') {
            const parts = [];
            const taken = new Set();
            for (const [k, label] of CONTRACT_FIELDS) {
                taken.add(k);
                const v = contract[k];
                if (isBlankValue(v)) continue;
                parts.push(`${label}：${scalarText(v)}`);
            }
            // 表里没有的键也别吞掉，出个中文名放后面
            for (const [k, v] of Object.entries(contract)) {
                if (taken.has(k) || isBlankValue(v)) continue;
                parts.push(`${keyText(k)}：${scalarText(v)}`);
            }
            if (parts.length) {
                // 2026-12-09 危晓：子项各占一行并缩进。原来八项用「；」串成一行（真机 124 字）。
                // 状态卡有多个消费方（条目首段、生成上下文 stateCard），都按纯文本多行处理，
                // 没有按行数或单行格式解析的地方。
                lines.push('委托：');
                for (const p of parts) lines.push(`  ${p}`);
            }
        }

        const coreTruth = inner('core_truth');
        if (coreTruth) {
            lines.push(`核心真相：〔禁止透露〕${coreTruth}`);
        }
        const nodes = Array.isArray(inner('nodes')) ? inner('nodes') : [];
        if (nodes.length) {
            const triggered = new Set(event.tracker && event.tracker.triggeredNodes || []);
            lines.push('节点清单：');
            for (const n of nodes) {
                const id = nodeId(n);
                const mark = triggered.has(Number(id)) ? '已触发' : '未触发';
                lines.push(` ${id}. ${n.type || ''}${nodeText(n)} —— ${mark}`
                    + (nodeTrigger(n) ? `（触发词：${nodeTrigger(n)}）` : ''));
            }
        }
        if (inner('min_nodes_for_deduction')) {
            lines.push(`推理所需最少节点：${JSON.stringify(inner('min_nodes_for_deduction'))}`);
        }
        // 战斗目标与阶段（2026-11-06 M4 待补项）
        // 原来状态卡只写节点清单，战斗事件里模型拿不到「打到第几个目标了」，
        // 多段事件也拿不到「演到第几段」。这两个都是盘点时最该知道的东西。
        const doneProg = new Set((event.tracker && event.tracker.progress) || []);
        const objs = inner('objectives');
        if (Array.isArray(objs) && objs.length) {
            lines.push('战斗目标：');
            objs.forEach((x, i) => {
                const name = (x && typeof x === 'object')
                    ? String(x.name || x['名称'] || '').trim() || `目标 ${i + 1}`
                    : String(x || '').trim() || `目标 ${i + 1}`;
                const cond = (x && typeof x === 'object') ? String(x.condition || '').trim() : '';
                // 失败后果也要给模型看（2026-11-06 真机）：只有达成条件时，
                // 模型分不清「还没做到」和「已经失败」，盘点会把失败报成进度为零。
                const fail = (x && typeof x === 'object') ? String(x.fail || '').trim() : '';
                const mark = doneProg.has('obj:' + i) ? '已达成' : '未达成';
                // 2026-12-09：达成条件与失败后果各占一行、缩进四格。
                // 原来两者用「；」串在标题后面的括号里（真机单行 46-56 字）。
                lines.push(` ${i + 1}. ${name} —— ${mark}`);
                if (cond) lines.push(`    达成条件：${cond}`);
                if (fail) lines.push(`    失败后果：${fail}`);
            });
        }
        const stagesCard = inner('phases');
        if (Array.isArray(stagesCard) && stagesCard.length) {
            const curIdx = stagesCard.findIndex((_, i) => !doneProg.has('stage:' + i));
            lines.push(`阶段（共 ${stagesCard.length} 段，当前演到第 ${curIdx < 0 ? stagesCard.length : curIdx + 1} 段）：`);
            stagesCard.forEach((st, i) => {
                const goal = (st && typeof st === 'object')
                    ? String(st.goal || st.name || st['目标'] || st['名称'] || '').trim() || `第 ${i + 1} 段`
                    : String(st || '').trim() || `第 ${i + 1} 段`;
                const mark = doneProg.has('stage:' + i) ? '已走完' : '未走完';
                // 2026-12-08 危晓：状态卡原只取退场条件，入场、可跳过、这一段里的东西全丢，
                // 模型看不出每段怎么进、什么情况能跳过。补齐成与展示大纲一致的读法。
                // 2026-12-09：这些子项各占一行、缩进四格。原来全塞进标题后一个括号里用「；」串，
                // 真机单段 33-77 字，而且「这一段」自己的子键名也会出现在值里，串起来断不开。
                lines.push(` ${i + 1}. ${goal} —— ${mark}`);
                const sub = [];
                if (st && typeof st === 'object') {
                    if (st.entry) lines.push(`    从：${String(st.entry).trim()}`);
                    const exit = String(st.exit || '').trim();
                    if (exit) lines.push(`    退场条件：${exit}`);
                    const opt = (st.optional === true || String(st.optional).toLowerCase() === 'true'
                        || st.optional === '是' || st.optional === '可跳过');
                    if (opt) {
                        lines.push('    可跳过');
                        if (st.avoid_condition) lines.push(`    跳过条件：${String(st.avoid_condition).trim()}`);
                    }
                    if (st.fields && typeof st.fields === 'object' && !Array.isArray(st.fields)) {
                        for (const [k, v] of Object.entries(st.fields)) {
                            if (v == null || v === '') continue;
                            const s2 = (typeof v === 'object') ? JSON.stringify(v) : String(v).trim();
                            if (s2) sub.push(`${labelOf(k)}：${s2}`);
                        }
                    } else if (Array.isArray(st.fields)) {
                        for (const x of st.fields) {
                            if (x == null || x === '') continue;
                            const s2 = String(x).trim();
                            if (s2) sub.push(s2);
                        }
                    }
                }
                // 「这一段」的子项再缩进一级，跟阶段自身的子项区分开
                if (sub.length) {
                    lines.push('    这一段：');
                    for (const s3 of sub) lines.push(`      ${s3}`);
                }
            });
        }
        const refuted = (event.tracker && event.tracker.refutedMisleads) || [];
        if (refuted.length) lines.push(`已推翻误导：${refuted.join('、')}`);
        const offPath = (event.tracker && event.tracker.offPathBranches) || [];
        if (offPath.length) {
            lines.push('大纲外新路径：' + offPath.map(o => `【大纲外】${o.desc}（${o.reason}）`).join('；'));
        }
        const vetoed = (event.tracker && event.tracker.nodeVetoed) || [];
        if (vetoed.length) lines.push(`人工否决节点（不要再判为已触发）：${vetoed.join('、')}`);
        return lines.join('\n');
    }

    /**
     * 收集上下文三个部分。
     *
     * @param {object|null} event 当前事件（可为空）
     * @param {object} prefs      生成参数，用于抽专名进语料
     * @param {object} [opts]     本轮取用的裁剪开关（2026-12-13 加，为 NPC 生成而设）
     *   - skipStateTables   true 表示不带「当前状态」那几张表
     *   - floors            覆盖设置里的最近楼层数
     *   - skipProperNounRule true 表示不带上下文末尾那段【地名与专名】规则
     *
     *   事件与场景沿用原行为（不传 opts 即一切照旧）；只有 NPC 生成用这套裁剪，
     *   理由见 `16-npc.js` 里 createNpc 的注释：NPC 是静态档案，
     *   状态表讲的是主角此刻如何、地名规则约束的是地名，两者都与「这人是谁」无关。
     */
    async function gatherContext(event, prefs, opts) {
        const o = opts || {};
        const s = getSettings();
        const resolved = resolveAdapter();
        debug(`拼装上下文：适配器=${resolved.adapter.id}，降级=${!!resolved.degraded}`);
        const wbCfg = s.worldbook || {};
        const out = {
            stateCard: buildStateCard(event),
            worldBook: '',
            jiyaoList: '',
            jiyaoDetail: '',
            jiyaoMeta: null,
            stateTables: '',
            stateTablesFound: [],
            recentChat: '',
            adapterId: resolved.adapter.id,
            worldBookInfo: null,
            // 体检用：记下这一轮实际用了什么裁法，调用方拼完提示词可以核对
            __opts: { skipStateTables: !!o.skipStateTables, floors: o.floors, skipProperNounRule: !!o.skipProperNounRule },
        };

        // 扫描语料：事件名 / 框架提示 / 目的 三项不依赖异步，先算好。
        // 2026-11-22 真机修：原来它写在下面世界书那一层的 try 块里，第二层取不到，
        // 报 `corpusParts is not defined`，整段记忆被跳过——日志里只留一行 warn，很容易看漏。
        // 现在提到 try 外，第二层的纪要本地命中也用同一份语料。
        // 2026-11-23：走向与节点收获也进语料。它们是用户亲手写的内容里
        // 最可能带专名的一段（「时钟塔」「北岭」「王室禁卫军的暗纹」），
        // 不进语料就匹配不到对应世界书条目与纪要——生成时写着这些东西，附加书却是空的。
        const userEndings = (Array.isArray(prefs && prefs.endings) ? prefs.endings : [])
            .map(e => [String((e && e.when) || '').trim(), String((e && e.result) || '').trim()]
                .filter(Boolean).join(' '))
            .filter(Boolean).join(' ');
        const userGains = (Array.isArray(prefs && prefs.gains) ? prefs.gains : [])
            .map(x => String(x || '').trim()).filter(Boolean).join(' ');
        // 2026-12-01（需求 2.11）：委托与链级时间压力进语料。
        // 委托人、地点、标的、期限是用户亲手写的、专名密度最高的一段；
        // 不进语料就永远匹配不到对应世界书条目与纪要。
        const contractText = (() => {
            const c = (prefs && (prefs.__chainContract || prefs.contract)) || null;
            const on = !!(prefs && (prefs.__chainContractOn === true || prefs.contractOn === true));
            if (!on || !c || typeof c !== 'object') return '';
            if (typeof contractFieldText !== 'function' || typeof CONTRACT_FORM_FIELDS === 'undefined') return '';
            const parts = [];
            for (const f of CONTRACT_FORM_FIELDS) {
                const v = contractFieldText(c[f.key]);
                if (v) parts.push(v);
            }
            return parts.join(' ');
        })();
        const chainPressureText = String((prefs && prefs.__chainPressure) || '').trim();
        const corpusParts = {
            recent: '',
            eventName: String((event && event.name) || (prefs && prefs.eventName) || '').trim(),
            hint: String((prefs && prefs.promptHint) || '').trim(),
            goal: String((prefs && prefs.goal) || '').trim(),
            endings: userEndings,
            gains: userGains,
            contract: contractText,
            pressure: chainPressureText,
        };

        // 第一层半：世界书设定。generateRaw 不自动带世界书，必须自己拼。
        // 扫描语料是四项：最近楼层 + 事件名 + 框架提示 + 目的，空项跳过。
        // 读楼层用的是 worldbook.matchFloors（只用于匹配、不进提示词），
        // 与 memory.recentFloors（进提示词）是两个独立参数，不能互相顶替。
        step('读取世界书');
        // 2026-12-08 危晓：读世界书与读楼层是最耗时的两步，读之前先看一眼有没有被放弃。
        if (typeof checkAbort === 'function') checkAbort('读取世界书之前');
        try {
            const matchFloors = clampFloors(wbCfg.matchFloors);
            const matchChat = await collectRecentFloors(matchFloors);
            corpusParts.recent = matchChat;
            const corpus = [corpusParts.recent, corpusParts.eventName, corpusParts.hint,
                corpusParts.goal, corpusParts.endings, corpusParts.gains,
                corpusParts.contract, corpusParts.pressure]
                .filter(x => x).join('\n\n');
            // 读完楼层再查一次：这一步在前面，用户多半在这儿点的放弃
            if (typeof checkAbort === 'function') checkAbort('读完最近楼层，准备读世界书');
            const wb = await loadWorldBookContext({
                corpus,
                corpusParts,
                matchFloors,
            });
            out.worldBookInfo = {
                ok: wb.ok,
                emptyKind: wb.emptyKind,
                message: wb.message,
                kept: wb.kept,
                used: wb.used,
                tokens: wb.tokens,
                budget: wb.budget,
                // 结果区要把「丢了几条、屏蔽几条、模型挑没挑」说清楚，
                // 只留四个数字的话，用户在面板上看不到为什么少了条目
                overLimit: (wb.detail && wb.detail.overLimit) || [],
                dropped: (wb.detail && wb.detail.dropped) || [],
                blocked: (wb.detail && wb.detail.blocked) || 0,
            };
            if (wb.ok) {
                out.worldBook = wb.text;
                step(`世界书已载入：${wb.kept} 条设定，${wb.used} 字`);
            } else {
                step(wb.message || '世界书：没有可用设定');
            }
            // 设置页要能显示"上次取用怎么了"（需求 §9.2 三处提示里的设置页那一处）
            rememberWorldBookResult(out.worldBookInfo);
        } catch (e) {
            // 2026-12-08：放弃等待不是「世界书读取失败」。这里原来会把检查点抛出的
            // 「已放弃等待模型返回」当成读取失败吞掉，然后接着读记忆、接着发请求——
            // 点了放弃却还在跑，就是这个原因。放行它，交给外层收尾。
            if (e && /已放弃等待/.test(String(e.message || ''))) throw e;
            warn('世界书带入失败，本次不带设定', e);
            step('世界书读取失败，已跳过');
            out.worldBookInfo = { ok: false, emptyKind: 'read-fail', message: `世界书读取失败：${e.message}` };
            // 失败也要记一笔，否则设置页那行还停在上一次成功的结果上，看起来像这次也正常
            rememberWorldBookResult(out.worldBookInfo);
        }

        // 第二层：记忆召回（2026-11-22 二期）
        // 需求 §6 状态表四模式通用、§7 纪要三模式分流。
        // 旧实现是「llm 模式给前 60 条概览、其余给最近 30 条正文」，而且概览方向取反了（取的是开局）。
        if (resolved.adapter.id === 'shujuku-jiyao' && resolved.adapter.rows) {
            step('读取 shujuku 记忆');
            try {
                // 楼层只扫一次：表数据一次拿到，纪要从同一份 Map 里解析。
                // rows() 和 sheets() 各调一次会把全部楼层扫两遍，存档大时这个开销不小
                const sheets = resolved.adapter.sheets ? resolved.adapter.sheets() : collectSheetsFromChat();
                const rows = parseChronicle(findChronicleSheet(sheets));
                const shujukuMode = resolved.adapter.mode ? resolved.adapter.mode() : null;

                // 状态表：六张，四模式通用（§6）
                // 与纪要取用一起在链式节点间复用（§13.3）：同一轮里楼层和设置没变，没必要每层重扫
                // 专名从状态表里抽（人名、地点），角色表按它筛行、纪要按它加权（2026-11-22）
                const proper = collectProperNouns(sheets);
                const packed = packJiyaoForEvent(event, () => ({
                    // 2026-12-13：NPC 生成不带状态表。那几张表写的是主角此刻在哪、
                    // 身上多少钱、当前任务做到哪一步，与「这个人是谁」无关。
                    state: o.skipStateTables
                        ? { text: '', tables: [], charFilter: null }
                        : buildStateTablesText(sheets, corpusParts),
                    jy: buildJiyaoContext(rows, { shujukuMode, corpusParts, proper }),
                }));
                const state = packed.state;
                out.stateTables = state.text;
                out.stateTablesFound = state.tables;

                // 纪要：按生效模式分流（§7.3 总结 / §7.4 精选 / §7.5 固定窗口）
                const jy = packed.jy;
                out.jiyaoList = jy.list;
                out.jiyaoDetail = jy.detail;
                out.jiyaoMeta = jy.meta;

                const modeText = JIYAO_MODE_LABEL[jy.mode] || jy.mode;
                const shuText = MODE_LABEL[shujukuMode] || shujukuMode || '未识别';
                log(`记忆取用：记忆源=shujuku，模式=${shuText}，纪要模式=${modeText}（设置 ${s.memory.jiyaoMode || 'follow'}）`);
                if (state.tables.length) {
                    log(`状态表：读到 ${state.tables.length} 张（${state.tables.join('、')}），${state.text.length} 字`);
                } else {
                    warn('状态表：未识别到任何表格，本次不附带当前状态。表名或列名被修改时，请在设置页的「表识别」中手动指定');
                }
                // 角色表按专名筛过之后要说清筛掉了谁，否则用户只看到字数变少
                if (state.charFilter) {
                    const cf = state.charFilter;
                    const namedN = typeof cf.named === 'number' ? cf.named : 0;
                    const howText = {
                        'named+present': `事件点名 ${namedN} 人 + 在场 ${cf.kept - namedN} 人`,
                        present: '事件没点名谁，带回在场的',
                        all: '事件没点名、也认不出谁在场，全带',
                    }[cf.how] || cf.how;
                    // 2026-12-08：改筛选算法时把这一行误删了，howText 算了却没处用。
                    log(`重要角色表：${cf.total} 人 → ${cf.kept} 人（${howText}）`);
                }
                if (jy.mode === 'summary') {
                    log(`纪要取用：大总结 ${jy.meta.bigRows} 行 + 可见纪要 ${jy.meta.kept} 条 / ${jy.meta.words} 字`
                        + `（隐藏 ${jy.meta.hidden || 0} 条），未调用模型`);
                } else if (jy.mode === 'window') {
                    log(`纪要取用：固定窗口最近 ${jy.meta.kept} 条正文 / ${jy.meta.words} 字（不设字数上限），未调用模型`);
                } else {
                    log(`纪要取用：目录 ${jy.meta.catalog} 条 / ${jy.list.length} 字，本地命中 ${jy.meta.hits} 条，`
                        + `带入 ${jy.meta.kept} 条正文 / ${jy.meta.words} 字`
                        + `${jy.meta.cut ? `（超预算丢弃 ${jy.meta.cut} 条）` : ''}`);
                }
                step(`记忆已载入：状态表 ${state.tables.length} 张、纪要 ${jy.meta.kept} 条`);
            } catch (e) {
                // 2026-12-08：放弃等待不是「记忆读取失败」，放行，别吞掉接着往下跑。
                if (e && /已放弃等待/.test(String(e.message || ''))) throw e;
                warn('记忆读取失败，本次不带纪要', e);
                step('记忆读取失败，已跳过');
            }
        }

        // 第三层：最近楼层
        // 读楼也走同一套规整：手改过设置文件、存了个 0 或 9999，这里也要收在 1..100
        // 2026-12-13：调用方可用 opts.floors 覆盖（NPC 生成只要 2 楼）。
        const floors = clampFloors(o.floors != null ? o.floors : s.memory.recentFloors);
        const narration = !!(s.memory && s.memory.narrationMode);
        step(narration ? `读取最近 ${floors} 楼（转述模式，只取 AI 楼）` : `读取最近 ${floors} 楼`);
        // 2026-12-08：读层之前先看信号，这是最后一段耗时步骤
        if (typeof checkAbort === 'function') checkAbort('读取最近楼层之前');
        out.recentChat = await collectRecentFloors(floors);
        step(`最近剧情已载入：${out.recentChat.length} 字`);
        if (!out.recentChat.length) {
            error('上下文的最近楼层是空的，模型将只能凭世界书和纪要发挥；请确认当前对话有内容');
        }

        // 汇总一行，一眼看清这次到底喂了什么
        const total = out.worldBook.length + out.stateCard.length + out.stateTables.length
            + out.jiyaoList.length + out.jiyaoDetail.length + out.recentChat.length;
        log(`上下文汇总：世界书 ${out.worldBook.length} 字、事件卡 ${out.stateCard.length} 字、`
            + `状态表 ${out.stateTables.length} 字、`
            + `纪要概览 ${out.jiyaoList.length} 字、纪要正文 ${out.jiyaoDetail.length} 字、`
            + `最近楼层 ${floors} 楼${narration ? '（转述模式，只取 AI 楼）' : ''}共 ${out.recentChat.length} 字，合计 ${total} 字`);
        if (total < 500) {
            warn(`上下文总量只有 ${total} 字，模型可参考的信息很少，生成结果可能凭空发挥`);
        }
        return out;
    }

import {
  CONTRACT_FORM_FIELDS,
  contractFieldText,
  ctx,
  debug,
  error,
  getCurrentEvent,
  getSettings,
  innerField,
  log,
  saveMeta,
  statusLabel,
  warn,
} from './base.js';
import {
  isBlankValue,
  keyText,
  labelOf,
  nodeId,
  nodeText,
  nodeTrigger,
  scalarText,
} from './format.js';
import {
  clampFloors,
} from './prompts.js';
import {
  checkAbort,
  step,
} from './utils.js';
import {
  JIYAO_MODE_LABEL,
  MODE_LABEL,
  buildJiyaoContext,
  buildStateTablesText,
  collectProperNouns,
  collectSheetsFromChat,
  findChronicleSheet,
  packJiyaoForEvent,
  parseChronicle,
  resolveAdapter,
} from '../data/memory.js';
import {
  loadWorldBookContext,
  rememberWorldBookResult,
} from '../data/worldbook.js';
export {
  buildStateCard,
  collectRecentFloors,
  countFloors,
  gatherContext,
  getChatMessages,
  shouldAutoInventory,
};
