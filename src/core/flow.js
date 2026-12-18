    // ==================== 10. 事件流程 ====================


    // ---------- 字段中文对照（界面展示用，模型返回的键名不暴露给用户） ----------


    const NODE_TYPE_LABEL = {
        物证: '物证', 证言: '证言', 环境: '环境', 时间线: '时间线', 关系: '关系',
        evidence: '物证', testimony: '证言', environment: '环境', timeline: '时间线', relation: '关系',
    };

    const EVENT_TYPE_LABEL = {
        案件: '案件', 谈判: '谈判', 探险: '探险', 危机: '危机', 社交博弈: '社交博弈', 其他: '其他',
        case: '案件', negotiation: '谈判', exploration: '探险', crisis: '危机', social: '社交博弈', other: '其他',
        // 2026-11-04 补：模型常按英文写类型，原来只认上面那几个，写 investigation 就原样显示英文。
        // 这里收的是实际见过的写法，认不得的走 keyText() 兜底，不再裸奔
        案件推理: '案件推理', investigation: '案件推理', detective: '案件推理', mystery: '悬疑',
        谈判交涉: '谈判交涉', persuasion: '谈判交涉',
        探险探索: '探险探索', adventure: '探险探索',
        生存危机: '生存危机', survival: '生存危机',
        战斗冲突: '战斗冲突', combat: '战斗冲突', battle: '战斗冲突',
        // M6（2026-11-06）：日常委托 → 日常杂务（定稿 1J）。
        // 旧名「日常委托」保留为别名，存量事件的 event_type.primary 里可能还是旧写法，
        // 认不出来会让它显示成未知类型。这只是读取时的名字归一，不是兼容性兜底。
        日常杂务: '日常杂务', daily: '日常杂务', commission: '日常杂务',
        日常委托: '日常杂务',
        禁忌秘辛: '禁忌秘辛', forbidden: '禁忌秘辛', secret: '禁忌秘辛',
        悬疑: '悬疑', suspense: '悬疑',
        恐怖: '恐怖', horror: '恐怖',
        情感: '情感', romance: '情感',
    };

    /**
     * 按 spec 表渲染一个内层字段（2026-11-09，二期 M6 收尾）。
     *
     * 为什么要这个函数：一期案件与战斗的渲染各自手写一份——案件是节点/路径那套
     * 写死的分支，战斗是 combatBlocks 数组。加一套骨架就要再抄一份，而 spec 表
     * （OUTLINE_SPEC_BY_TYPE）本来就写清了每个字段是什么形态。
     * 二期一次加六套骨架，再不收口就是九份手写分支。
     *
     * 输入是字段元数据 meta（含 kind / item / fields 等），输出若干行。
     * kind 不认识时退回「有什么显示什么」，不抛异常——模型给的东西形状再怪，
     * 也不能让整块面板白掉。
     */
    /**
     * 把标量取值转成给人看的一行文字（2026-11-09 真机）。
     *
     * bool 一律翻成「是/否」：面板上出现「是否必经：true」是漏的，
     * 而且这个字段本身就是是非题，写「是」才读得通。
     * 数字与字符串原样（去首尾空白）。
     */

    /**
     * 判断一个值是不是「写了等于没写」（2026-11-09 M14.5 真机）。
     *
     * 真机上来过一个 aftermath: {}，渲染成光秃秃一行「收束与后效：」。
     * 根因是原来只拦 null 与空字符串，空对象照样往下走，进了文本分支以后
     * String({}) 得到 '[object Object]' 会被别的判断挡下，可空对象走到 scalarText
     * 就变成空串——标题留在那里，内容没了。
     *
     * 这里把「空对象、空数组、只含空值的对象」都算空。这不涉及旧事件兼容，
     * 纯粹是模型返回的东西不保证规整，渲染层不该把空壳当内容画出来。
     */

    function renderFieldBySpec(key, meta, value, opts) {
        const out = [];
        const o = opts || {};
        if (isBlankValue(value)) return out;
        // 2026-12-07：带上当前主类型，what 这类一个键多种含义的字段才有准确标签。
        const title = o.title || labelOfType(o.typeKey, key);
        const kind = (meta && meta.kind) || 'text';
        const indent = o.indent || '  ';

        const push = (t) => out.push(indent + t);

        // 标量直接一行
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            // bool 写成「是/否」，别让 true/false 直接露到面板上（2026-11-09 真机：
            // 探险的「是否必经：true」）。语义上 bool 字段问的都是是非题。
            const t = typeof value === 'boolean' ? (value ? '是' : '否') : String(value).trim();
            if (t) { out.push(title + '：' + t); }
            return out;
        }

        if (Array.isArray(value)) {
            // 元素全是标量
            const allScalar = value.every(x => x == null || typeof x !== 'object');
            if (allScalar) {
                out.push(title + '：');
                value.forEach((x, i) => push(`${i + 1}. ${String(x)}`));
                return out;
            }
            out.push(title + '：');
            // 元素形态：优先用 spec 的 item 声明，没有就用元素自己出现的键
            const itemMeta = (meta && (meta.item || meta.sub)) || {};
            value.forEach((el, i) => {
                if (el == null || typeof el !== 'object') { push(`${i + 1}. ${String(el)}`); return; }
                renderItem(el, itemMeta, i, out, indent, o.typeKey);
            });
            return out;
        }

        if (typeof value === 'object') {
            out.push(title + '：');
            // spec 声明了 keys 时，先按它给的顺序渲染，没声明的键补在后面。
            // 只按 keys 显示会把「模型写了但 spec 没列」的内容吞掉，
            // 只按数据顺序又会让标了 keys 的字段乱序——两头都要。
            const declaredKeys = (meta && Array.isArray(meta.keys)) ? meta.keys : [];
            const actualKeys = Object.keys(value);
            const orderedKeys = [
                ...declaredKeys.filter(k => actualKeys.includes(k)),
                ...actualKeys.filter(k => !declaredKeys.includes(k)),
            ];
            for (const k of orderedKeys) {
                const v = value[k];
                if (v == null || v === '') continue;
                const sub = (meta && meta.sub && meta.sub[k]) || (meta && meta.item && meta.item[k]) || null;
                if (Array.isArray(v) || (v && typeof v === 'object')) {
                    out.push(...renderFieldBySpec(k, sub || {}, v, { indent: indent + '  ', typeKey: o.typeKey }));
                } else {
                    push(labelOfType(o.typeKey, k) + '：' + scalarText(v));
                }
            }
            return out;
        }

        return out;
    }

    /**
     * 渲染数组里的一条。字段顺序优先按 spec 的 item 声明，
     * 声明里没有的键排在后面，保证模型自造的键也能看见。
     */
    function renderItem(el, itemMeta, index, out, indent, typeKey) {
        const push = (t) => out.push(indent + t);
        const declared = itemMeta && typeof itemMeta === 'object' ? Object.keys(itemMeta) : [];
        const actual = Object.keys(el).filter(k => el[k] != null && el[k] !== '');
        const ordered = [
            ...declared.filter(k => actual.includes(k)),
            ...actual.filter(k => !declared.includes(k)),
        ];
        // 序号类字段不当标题：spec 里标了 seq 的，或者名字本身就是编号语义的。
        // 不含这一段的话「轮次 1」会渲染成「1. 1」——序号重复两遍。
        //
        // 2026-11-09 真机（探险探索「桦木沟的夜半翻篱客」）：routes 的 site 字段是
        // 「指向 sites 的编号」，标的是 ref 不是 seq，于是没被排除，渲染成「1. 1」「2. 2」——
        // 行首编号是列表序号，标题又是个纯数字，读者完全不知道这一段是哪条路。
        // 指向别处编号的字段属于引用而不是本条目的名字，一律不当标题。
        const isSeqKey = (k) => {
            const m = itemMeta && itemMeta[k];
            if (m && (m.seq || m.ref)) return true;
            return k === 'id' || k === 'round' || k === 'step' || k === 'index' || k === 'no';
        };
        const titleKeys = ordered.filter(k => !isSeqKey(k));
        const headKey = titleKeys.length ? titleKeys[0] : ordered[0];
        const headVal = headKey == null ? '' : String(el[headKey]).trim();
        // 引用类字段（如 routes.site 指向 sites 编号）不进正文子项，但也不能凭空消失——
        // 它是读者把这一段对回哪个地点的唯一线索。挂到标题行末尾，形状跟因果链里的指向一致。
        const refKeys = ordered.filter(k => {
            const m = itemMeta && itemMeta[k];
            return m && m.ref && !m.seq && k !== headKey
                && el[k] != null && el[k] !== '';
        });
        const refText = refKeys.map(k => '（' + labelOf(k) + ' ' + scalarText(el[k]) + '）').join('');
        push(`${index + 1}. ${headVal}${refText}`);
        for (const k of ordered) {
            if (k === headKey) continue;
            // 序号与引用字段都不单独占行：序号体现在行首数字里，
            // 引用已经并进标题行末尾（refText）。这两类都被 isSeqKey 判掉，
            // 所以这一句就覆盖住了，不用再为 refKeys 单独写一条（那是死代码）。
            if (isSeqKey(k)) continue;
            const v = el[k];
            const sub = itemMeta[k];
            if (Array.isArray(v) || (v && typeof v === 'object')) {
                out.push(...renderFieldBySpec(k, sub || {}, v, { indent: indent + '   ', typeKey }));
            } else {
                out.push(indent + '   ' + labelOfType(typeKey, k) + '：' + scalarText(v));
            }
        }
    }

    /** 键名转中文，认不出就保留原样 */

    /**
     * 同一个键在不同主类型里意思不同，标签要跟着分（2026-12-07 危晓定，走乙案）。
     *
     * 起因是 what 一个键在七个类型里各指一回事：社交博弈是「欠什么」，日常杂务是
     * 「这一步做什么」，灾难是「次生事件」，经营周期是「本周期的活」……全局字典只能
     * 给一个名字，统一成一个笼统词之后每个位置都读不出信息量。这里按类型给出覆盖项，
     * 查不到就落回全局字典。
     */

    /** 带类型上下文的标签：先查该类型的覆盖表，再落全局字典 */

    /**
     * 把大纲结构渲染成人类可读的中文文本块，替代直接展示原始 YAML。
     * 解析失败时返回 null，由调用方退回显示原文。
     */
    /**
     * @param {object} outline
     * @param {object} [opts] { hideType } 隐藏事件类型那一行。
     *   待选卡片用（2026-11-09 危晓：展示待选事件大纲时不用展示事件类型）：
     *   待选卡片的标题和分组已经写明了类型，正文再重复一遍是噪音。
     *   当前事件的详情页仍然显示，那里是唯一一处能看到完整信息的地方。
     */
    function renderOutlineText(outline, opts) {
        if (!outline || typeof outline !== 'object') return null;
        // 2026-11-23 真机：模型把字段名写成 mo\u200br\u200ba\u200ble。
        // 生成时 normalizeOutline 已经洗过，但**已落盘的旧数据不会再过那一层**——
        // 面板上照样显示成「moire」。这里在读取层再洗一遍，救旧数据。
        // 清洗内联，不调 stripZeroWidth：这个渲染函数在测试里是单独抠出来跑的，
        // 依赖外部函数就得同步给每个沙箱补桩，补漏就报 is not defined。读取层应该自足。
        const cleanZw = (v) => {
            if (typeof v === 'string') return v.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '');
            if (Array.isArray(v)) return v.map(cleanZw);
            if (v && typeof v === 'object') {
                const o2 = {};
                for (const k of Object.keys(v)) o2[cleanZw(k)] = cleanZw(v[k]);
                return o2;
            }
            return v;
        };
        outline = cleanZw(outline);
        const hideType = !!(opts && opts.hideType);
        const lines = [];
        // 2026-11-05 M2 复核：核心真相、节点、角色、路径都在 structure 里。
        // 这里以前直接读 outline.xxx，新事件会整块渲染成空壳——用户在面板上看不到自己的大纲。
        const inner = k => innerField(outline, k);

        if (outline.event_brief) lines.push(`一句话简介：${outline.event_brief}`);
        const et = outline.event_type;
        if (et && !hideType) {
            if (typeof et === 'string') {
                lines.push(`事件类型：${EVENT_TYPE_LABEL[et] || keyText(et)}`);
            } else {
                const main = et.primary || et.main || et['主类型'] || '';
                const subs = Array.isArray(et.secondary) ? et.secondary
                    : (Array.isArray(et.sub) ? et.sub
                    : (Array.isArray(et['次类型']) ? et['次类型'] : []));
                const mainText = EVENT_TYPE_LABEL[main] || keyText(main);
                lines.push(`事件类型：${mainText}${subs.length ? '（兼 ' + subs.map(x => EVENT_TYPE_LABEL[x] || keyText(x)).join('、') + '）' : ''}`);
            }
        }
        // 2026-11-23 危晓：删掉收获汇总段。gain 本来就挂在每一步下面，
        // 步骤正文渲染时会带出「能得到什么：……」，再单列一遍是同一件事说两遍。
        // 2026-11-23 危晓：走向要在大纲里看得到。
        // 数据一直在（顶层 endings），只是展示层从没渲染过——他生成了五条走向，面板上一个字都没有。
        const endsRaw = Array.isArray(outline.endings) ? outline.endings : [];
        if (endsRaw.length) {
            lines.push('');
            // 2026-12-07 危晓：expect 字段撤掉后，展示层一度按位置给第一条标「期望」；
            // 后来定为整块不出现「期望」字样——期望结局由生成页那个独立输入框说明，
            // 走向区只列清单，底层各条也没有区别。
            lines.push(`走向（共 ${endsRaw.length} 条）：`);
            endsRaw.forEach((e, i) => {
                if (!e || typeof e !== 'object') {
                    lines.push(`  ${i + 1}. ${String(e)}`);
                    return;
                }
                // 2026-12-08 危晓：难易留空即由剧情定，展示层写成「由剧情定」，
                // 用户与模型都没给值时不显示空括弧。
                const lk = String(e.likelihood || '').trim() || '由剧情定';
                lines.push(`  ${i + 1}. 〔${lk}〕`);
                const when = String(e.when || e.condition || e.trigger || '').trim();
                const result = String(e.result || '').trim();
                if (when) lines.push(`     触发：${when}`);
                if (result) lines.push(`     结果：${result}`);
            });
        }

        const coreTruth = inner('core_truth');
        if (coreTruth) {
            lines.push('');
            lines.push('核心真相（仅你知道，不会被透露给角色）：');
            lines.push(String(coreTruth).trim());
        }

        // 阶段数组（2026-11-05 M4）：按段的顺序展示。
        // 放在最前面（在节点与角色之前），因为它是「这一整场戏怎么分段」的骨架，
        // 读者要先知道分几段，再看每段里的细节。
        //
        // 2026-11-09 真机（危晓定）：生存危机不渲染阶段。
        // 这类型的推进单位是「熬过第几波威胁」，威胁波次已经把节奏说清了；
        // 模型还会顺手写一份 phases，两块一起显示就是同一件事说两遍。
        // 只对生存危机跳过，别的类型若写了阶段照旧显示。
        // 2026-11-09 M14.5：NSFW 的内层字段就叫 phases，与这里读的通用阶段数组同名。
        // 不跳过的话同一个数组会被渲染两遍（顶上「阶段（共 N 段）」一遍、spec 分派里再一遍），
        // 而且顶上那遍取的键对不上，显示成「第 1 段 / 第 2 段」这种空壳。
        // NSFW 的阶段一律交给 spec 分派去渲染，这里让路。
        const skipStages = (mainTypeOfOutline(outline) === '生存危机'
            || mainTypeOfOutline(outline) === 'NSFW');
        const stagesRaw = skipStages ? null : inner('phases');
        const stages = Array.isArray(stagesRaw) ? stagesRaw : [];
        if (stages.length) {
            lines.push('');
            lines.push(`阶段（共 ${stages.length} 段）：`);
            stages.forEach((st, i) => {
                if (!st || typeof st !== 'object') {
                    lines.push(`  ${i + 1}. ${String(st)}`);
                    return;
                }
                const stType = st.type ? `〔${st.type}〕` : '';
                // 2026-11-15：通用阶段读 goal，NSFW 的阶段字段叫 name。
                // 类型识别失败退到这里时，至少把名字显示出来，别只剩「第 N 段」。
                const stGoal = String(st.goal || st.name || st['目标'] || st['名称'] || '').trim()
                    || `第 ${i + 1} 段`;
                const opt = (st.optional === true || String(st.optional).toLowerCase() === 'true'
                    || st.optional === '是' || st.optional === '可跳过');
                lines.push(`  ${i + 1}. ${stType}${stGoal}${opt ? '（可跳过）' : ''}`);
                if (st.entry) lines.push(`     从：${String(st.entry).trim()}`);
                if (st.exit) lines.push(`     到：${String(st.exit).trim()}`);
                // 可跳过的段要说清什么情况下跳过，否则「可跳过」等于没说
                if (opt && st.avoid_condition) lines.push(`     跳过条件：${String(st.avoid_condition).trim()}`);
                if (st.fields && typeof st.fields === 'object') {
                    // 2026-11-09 真机：fields 有两种写法——对象（{要点: 说明}）与字符串数组。
                    // 模型按骨架写成了数组，而这里只按 Object.entries 解，
                    // 数组的下标 0/1/2 就被当成了键名，渲染成「这一段：0 千夏的态度…；1 走廊上…」。
                    // 现在两种都认，数组按顺序、对象按 键：值。
                    const sub = [];
                    if (Array.isArray(st.fields)) {
                        for (const v of st.fields) {
                            if (v == null || v === '') continue;
                            if (typeof v === 'object') {
                                // 元素本身是对象时，逐个子键摊平，别整个 JSON 甩出来
                                for (const [k, vv] of Object.entries(v)) {
                                    if (vv == null || vv === '') continue;
                                    const s = (typeof vv === 'object') ? JSON.stringify(vv) : String(vv).trim();
                                    sub.push(`${labelOf(k)}：${s}`);
                                }
                            } else {
                                sub.push(String(v).trim());
                            }
                        }
                    } else {
                        for (const [k, v] of Object.entries(st.fields)) {
                            if (v == null || v === '') continue;
                            const s = (typeof v === 'object') ? JSON.stringify(v) : String(v).trim();
                            sub.push(`${labelOf(k)}：${s}`);
                        }
                    }
                    if (sub.length) lines.push(`     这一段：${sub.join('；')}`);
                }
            });
        }

        const nodesRaw = inner('nodes');
        const nodes = Array.isArray(nodesRaw) ? nodesRaw : [];
        if (nodes.length) {
            lines.push('');
            lines.push(`信息节点（共 ${nodes.length} 条，按发现顺序）：`);
            for (const n of nodes) {
                const id = nodeId(n);
                const type = NODE_TYPE_LABEL[n.type] || (n.type ? keyText(n.type) : '');
                lines.push(`${id}.〔${type}〕${nodeText(n)}`);
                if (nodeTrigger(n)) {
                    lines.push(`   触发：${nodeTrigger(n)}`);
                }
                if (n.consequence) lines.push(`   后果：${n.consequence}`);
                // 2026-11-06：原来只写「可推翻误导：指向节点 X」。模型把这个字段用错时
                // （把普通佐证关系挂上来），面板上就变成一句读不通的话——
                // 节点本身说的是实情，却标着「可推翻」。现在把话说全：这是误导项才有的东西，
                // 且写明是被谁拆穿，读者一看就知道该不该有。
                if (n.refute_by != null) {
                    const rb = Array.isArray(n.refute_by) ? n.refute_by.join('、') : n.refute_by;
                    lines.push(`   若按此条误判，到节点 ${rb} 会被拆穿`);
                }
            }
        }

        const minNodes = inner('min_nodes_for_deduction');
        if (minNodes) {
            const arr = Array.isArray(minNodes) ? minNodes : [minNodes];
            lines.push('');
            lines.push(`推理必需节点：${arr.join('、')}（集齐这些就足以推出核心真相）`);
        }

        const chars = inner('characters');
        if (chars && typeof chars === 'object') {
            lines.push('');
            lines.push('参与角色：');
            for (const [side, list] of Object.entries(chars)) {
                const sideLabel = labelOf(side);
                if (!Array.isArray(list) || !list.length) continue;
                lines.push(`  ${sideLabel}：`);
                for (const c of list) {
                    // 模型有时整套用中文字段（名称/身份/动机），只认英文会全显示成「未命名」
                    const cname = c.name || c['名称'] || c['角色名'] || c['姓名'] || '未命名';
                    const cRole = c.role || c.identity || c['身份'] || c['职衔'];
                    const head = [cname, cRole ? `（${cRole}）` : ''].join('');
                    lines.push(`    · ${head}`);
                    if (c.motive_detail || c.motive_type) {
                        lines.push(`      动机：${[c.motive_type, c.motive_detail].filter(Boolean).join('——')}`);
                    } else if (c.motive || c['动机']) {
                        lines.push(`      动机：${c.motive || c['动机']}`);
                    }
                    if (c.reason) lines.push(`      阻碍理由：${c.reason}`);
                    if (c.resolvable_by) lines.push(`      化解方式：${c.resolvable_by}`);
                    if (c.conditions) lines.push(`      条件：${c.conditions}`);
                    const cost = c.cost || c['条件或代价'] || c['代价'];
                    if (cost) lines.push(`      条件或代价：${cost}`);
                    if (c.info || c.info_known || c['掌握信息'] || c['掌握']) {
                        lines.push(`      掌握信息：${c.info || c.info_known || c['掌握信息'] || c['掌握']}`);
                    }
                    if (c.note) lines.push(`      备注：${c.note}`);
                }
            }
        }

        const pathsRaw = inner('paths');
        const paths = Array.isArray(pathsRaw) ? pathsRaw : [];
        if (paths.length) {
            lines.push('');
            lines.push(`推进路径（共 ${paths.length} 步）：`);
            paths.forEach((p, i) => {
                if (typeof p === 'string') { lines.push(`  ${i + 1}. ${p}`); return; }
                // 模型给的键名不稳定：路线是 route/desc/detail，
                // 是否必经是 must/required，失败后果是 fail/failure。
                // 早期只认 desc/detail + failure，导致正文和失败后果都显示不出来
                // step 是数字时只是序号，不能当标题用，否则会显示成「1（节点 1，必经）」
                const stepIsIndex = p.step == null || typeof p.step === 'number'
                    || /^\d+$/.test(String(p.step).trim());
                let title = stepIsIndex ? (p.name || '') : String(p.step);
                // 路线正文：模型除了 route/desc/detail，还会直接写「内容」
                const route = p.route || p.desc || p.detail || p.description || p['内容'] || p['路线'];
                // 有些模型把「必经/可跳过」塞进 node 字段，那不是节点号，
                // 直接当号码用会渲染成「节点 必经」，所以先判断是不是纯数字
                const nodeRaw = (p.node != null ? p.node : (p['节点'] != null ? p['节点'] : '')) + '';
                const nodeRawT = nodeRaw.trim();
                const nodeIsNum = /^\d+$/.test(nodeRawT);
                const badge = [];
                if (nodeIsNum) badge.push(`节点 ${nodeRawT}`);
                const must = p.must || p.required || p.required_nodes || (nodeIsNum ? '' : nodeRawT) || '';
                const mustText = must ? (Array.isArray(must) ? must.join('、') : String(must)) : '';
                if (mustText) badge.push(mustText);
                // 没有独立标题时，用路线首句当标题，别让序号后面空着
                if (!title && route) title = String(route).split(/[，。；]/)[0];
                lines.push(`  ${i + 1}. ${title}`
                    + (badge.length ? `（${badge.join('，')}）` : ''));

                if (route) lines.push(`     路线：${route}`);
                const why = p.why || p.reason || p['存在理由'];
                if (why) lines.push(`     存在理由：${why}`);
                if (p.risk) lines.push(`     风险：${p.risk}`);
                const fail = p.fail || p.failure || p.consequence || p['失败后果'];
                if (fail) lines.push(`     失败后果：${fail}`);
            });
        }

        // ---- 内层字段按 spec 表渲染（2026-11-09，二期收口）----
        // 原先案件是写死的节点/路径分支、战斗是 combatBlocks 数组，各一份。
        // 二期一次加六套骨架，手写分支会变成九份，所以统一改成从 spec 表分派：
        // spec 里声明了什么字段、各自什么形态，渲染就按那个来。
        // 案件与战斗的字段表都在 OUTLINE_SPEC_BY_TYPE 里，输出与改造前一致。
        {
            const mainType = mainTypeOfOutline(outline);
            const spec = specOfType(mainType);
            // 案件那套已有专门的中文渲染（节点带类型角标、路径带节点号），
            // 走 spec 通用分支会丢掉这些细节，所以案件仍走上面的专用渲染；
            // 其余类型一律按 spec 分派，没有 spec 的（尚无骨架）不渲染内层。
            const genericTypes = ['战斗冲突', '谈判交涉', '生存危机', '探险探索',
                '社交博弈', '日常杂务', '禁忌秘辛', 'NSFW', '其他',
                // 2026-11-15 真机：三期这四类漏在白名单外，内层字段一个都没渲染，
                // 「经营周期」的待选卡片只剩简介、时间压力、危险、禁止四项，
                // cycle/upkeep/upgrade/cashflow/staffing 全被藏掉。
                '追捕搜索', '灾难事故', '政治程序', '经营周期'];
            if (spec && genericTypes.includes(mainType)) {
                // required 与 optional 都要渲染：optional 只是「可以不写」，
                // 写了就要显示出来。2026-11-09 只取 required，战斗的援军/撤退/伤亡全丢了。
                //
                // 顺序由 spec 的 order 显式声明。不写 order 时按 required 再 optional，
                // 交战要素排在战后结果前面，按叙事时序读更顺（2026-12-08：战前准备字段已撤掉）。
                const skip = new Set(['nodes', 'paths', 'min_nodes_for_deduction',
                    'core_truth', 'suspects', 'characters']);   // 案件专用，已在上文渲染
                const all = {};
                for (const g of [spec.required, spec.optional]) {
                    if (!g || typeof g !== 'object') continue;
                    for (const [k, m] of Object.entries(g)) if (!(k in all)) all[k] = m;
                }
                const order = (Array.isArray(spec.order) && spec.order.length)
                    ? [...spec.order.filter(k => k in all), ...Object.keys(all).filter(k => !spec.order.includes(k))]
                    : Object.keys(all);
                for (const key of order) {
                    if (skip.has(key)) continue;
                    const v = inner(key);
                    if (v == null || v === '') continue;
                    const rows = renderFieldBySpec(key, all[key], v, { typeKey: mainType });
                    if (rows.length) {
                        lines.push('');
                        lines.push(...rows);
                    }
                }
            }
        }

        // 结构包（M15，2026-11-09）：写在 structure.packs.<包名> 下面。
        // 与主类型内层字段不同命名空间，所以单独渲染，标题带包名。
        // 最多挂 1 个，但渲染层不强制——真有多余的也照实列出来，
        // 该由校验去报警，渲染层不该悄悄藏掉用户看得见的东西。
        {
            const packsRaw = inner('packs');
            // 2026-12-07：渲染字段标签要带主类型（what 这类一键多名），
            // 而 mainType 声明在上面那个块里，这里看不见，必须重新取一次。
            const packTypeKey = mainTypeOfOutline(outline);
            if (packsRaw && typeof packsRaw === 'object' && !Array.isArray(packsRaw)) {
                for (const [packName, packVal] of Object.entries(packsRaw)) {
                    if (!packVal || typeof packVal !== 'object' || Array.isArray(packVal)) continue;
                    const def = OUTLINE_PACK_BY_NAME[packName];
                    const fieldDefs = def ? def.fields : null;
                    const rows = [];
                    const known = fieldDefs ? Object.keys(fieldDefs) : [];
                    const rest = Object.keys(packVal).filter(k => !known.includes(k));
                    for (const k of [...known, ...rest]) {
                        const v = packVal[k];
                        if (isBlankValue(v)) continue;
                        const meta = fieldDefs && fieldDefs[k] ? fieldDefs[k] : { kind: 'text' };
                        rows.push(...renderFieldBySpec(k, meta, v, { indent: '  ', typeKey: packTypeKey }));
                    }
                    if (!rows.length) continue;
                    lines.push('');
                    lines.push(`${packName}（结构包）：`);
                    lines.push(...rows);
                }
            }
        }

        // contract（外层可选）：事先约定的条件，不分类型，有就渲染
        // 2026-12-08 危晓：标题由「约定条件」改成「委托」，与世界书条目里状态卡那行统一叫法。
        if (outline.contract) {
            lines.push('');
            lines.push('委托：');
            const c = outline.contract;
            if (typeof c === 'string') lines.push('  ' + c.trim());
            else if (typeof c === 'object') {
                for (const [k, v] of Object.entries(c)) {
                    if (v == null || v === '') continue;
                    lines.push(`  ${labelOf(k)}：${Array.isArray(v) ? v.join('、') : String(v).trim()}`);
                }
            }
        }

        // 时间压力与危险程度：这两块以前只写不显示，用户看不到模型对难度的判断
        const dumpGroup = (obj, title) => {
            if (!obj || typeof obj !== 'object') return;
            const entries = Object.entries(obj).filter(([, v]) => v != null && String(v).trim());
            if (!entries.length) return;
            lines.push('');
            lines.push(`${title}：`);
            for (const [k, v] of entries) {
                // 子键要走 labelOf（2026-11-04 修）。这里以前直接打原始键名 k，
                // 而历史样本全是中文键（倒计时 / 致死性），所以一直没露；
                // A2 把骨架换成英文键的完整示例后，模型开始照示例吐 countdown / lethality，
                // 展示大纲里就整段变成英文了。认不得的键也不要裸奔，见 keyText()。
                lines.push(`  ${keyText(k)}：${Array.isArray(v) ? v.join('、') : String(v).trim()}`);
            }
        };
        dumpGroup(outline.time_pressure, '时间压力');
        dumpGroup(outline.danger, '危险程度');

        if (outline.forbidden) {
            lines.push('');
            const f = outline.forbidden;
            lines.push('禁止事项：');
            const list = Array.isArray(f) ? f : String(f).split('\n');
            for (const x of list) if (String(x).trim()) lines.push(`  - ${String(x).trim()}`);
        }

        return lines.length ? lines.join('\n') : null;
    }

    // 模型给节点正文起的键名不稳定（info / desc / content / points_to…），统一取

    /** 取节点正文，取不到返回空串 */

    /** 取节点触发条件，取不到返回空串 */

    /** 取节点编号 */

    /**
     * 取一个键的中文名，取不到也不要裸奔（2026-11-04 加）。
     * 背景：标签表是手抄的白名单，模型换个写法就漏一个英文键到界面上。
     * 白名单命不中就退到这层的归纳：已知后缀按词根翻，还不行就把下划线拆成空格。
     * 宁可显示「某 描述」这种半通不通的中文，也不要让界面上出现 countdown、hazard 这类原样英文。
     */

    /** HTML 转义，进度条等少量需要拼字符串的地方用 */


    function genEventId() {
        const d = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return `evt-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
            + `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    }

    /**
     * 把事件卡状态压成世界书条目内容（800-1500 字）。
     * statusOverride：采用时正文要写「进行中」，而那时 event.status 还是 draft
     * （状态在写入成功后才改），直接读 event.status 会把 draft 写进世界书正文，
     * 用户在世界书面板看到 draft 会以为没采用成功。见 2026-11-10 批 2 遗留问题一。
     */
    function buildEntryContent(event, round, statusOverride) {
        const context = ctx();
        const lines = [];
        // 2026-12-08 危晓：原来这里写一行「〔事件大纲｜chatId=…｜v1｜更新于 …〕」。
        // 全仓没有一处代码回读它做判断（版本号存在事件卡对象里，认领条目靠备注名前缀），
        // 它对模型只有噪声，那个时间戳还可能让它误判当前时刻。整行删除。
        lines.push(buildStateCard(event, statusOverride));
        if (round) lines.push(`盘点轮次：${round}`);
        const o = event.outline || {};
        // 2026-12-08 危晓：条目里不再单独渲染委托段。
        // 状态卡（buildStateCard，09-assemble.js:146-162）本来就按 CONTRACT_FIELDS 把
        // outline.contract 逐项写成「委托：委托人：…；诉求：…」，这里再调 contractEntryLine
        // 拼一段「约定条件：」是把同一份 contract 连写两遍——真机条目里那两段逐字相同。
        // 4.32 当时以为条目不渲染 contract，实际 11-09（b1fa650）起状态卡就在渲染了。
        // 连同 contractEntryLine 的 200 字上限一起去掉：不再有第二遍，也就没有截断的对象。
        // 2026-12-08 危晓：时间压力与危险程度必须进条目。
        // 它们原来一个字都没进去（这是外层字段，下面的内层摘要只处理 structure 里面的东西），
        // 于是模型看不到「没有硬期限」，自己给委托编了一个限期；也看不到致死性是「低」，
        // 容易把威胁写重。这两块是模型每一楼都要照办的基调，漏了就会各自发挥。
        {
            // 2026-12-09 危晓：子字段各占一行并缩进。原来把「倒计时／时长／超时后果／拖延代价」
            // 用「；」串成一行（真机 142 字），中文里「。」与「；」混在一起根本断不开句子。
            const groupBlock = (obj, title) => {
                if (!obj || typeof obj !== 'object') return;
                const rows = [];
                for (const [k, v] of Object.entries(obj)) {
                    if (v == null || !String(v).trim()) continue;
                    rows.push(`  ${keyText(k)}：${Array.isArray(v) ? v.join('、') : String(v).trim()}`);
                }
                if (!rows.length) return;
                lines.push(`${title}：`);
                lines.push(...rows);
            };
            groupBlock(o.time_pressure, '时间压力');
            groupBlock(o.danger, '危险程度');
        }
        // 2026-12-08 危晓：走向全部进条目，模型要知道这件事可能收在哪几处。
        {
            const ends = Array.isArray(o.endings) ? o.endings : [];
            const rows = [];
            ends.forEach((e, i) => {
                if (!e || typeof e !== 'object') return;
                const when = String(e.when || '').trim();
                const result = String(e.result || '').trim();
                if (!when && !result) return;
                const lk = String(e.likelihood || '').trim() || '由剧情定';
                rows.push(`  ${i + 1}. 〔${lk}〕当 ${when || '（情形由你判断）'} 时 → ${result || '（结果由你补）'}`);
            });
            if (rows.length) {
                lines.push('走向：');
                lines.push(...rows);
            }
        }
        // forbidden 在外层，直接读；characters 属于内层（2026-11-05 M2 评审 4.3）：
        // M2 之后它在 structure.characters，按顶层读恒为 undefined，世界书条目会缺一整块。
        if (o.forbidden) {
            // 2026-12-09 危晓：一条一项各占一行。原来数组直接 JSON.stringify 进一行
            // （真机 225 字，满屏引号和逗号），条目里既难读，模型也分不清哪条到哪条为止。
            const list = Array.isArray(o.forbidden)
                ? o.forbidden
                : String(o.forbidden).split('\n');
            const items = list.map(x => String(x == null ? '' : x).trim()).filter(Boolean);
            if (items.length) {
                lines.push('禁止事项：');
                for (const it of items) lines.push(`  - ${it}`);
            }
        }
        const chars = innerField(o, 'characters');
        if (chars) {
            // 老形状可能是字符串，新形状是 {helpers/obstructers/informants/behind_scenes} 分组对象。
            // 只处理字符串的话，新事件永远写不进去角色——收成一段可读文本，两种都能落到底。
            if (typeof chars === 'string') {
                lines.push(`角色：${chars}`);
            } else if (typeof chars === 'object') {
                const groups = [];
                for (const [group, list] of Object.entries(chars)) {
                    const names = (Array.isArray(list) ? list : [list])
                        .map(x => (x && typeof x === 'object') ? String(x.name || '').trim() : String(x || '').trim())
                        .filter(Boolean);
                    if (names.length) groups.push(`${labelOf(group)}：${names.join('、')}`);
                }
                // 2026-12-09：每个立场一组、各占一行缩进两格。原来四组用「；」串成一行（真机 44 字）。
                // 组内的人名仍用「、」连——那是同一个立场下的并列，不是要分行读的子字段。
                if (groups.length) {
                    lines.push('角色：');
                    for (const g of groups) lines.push(`  ${g}`);
                }
            }
        }
        // 2026-11-05 M3：其余内层字段兜一段摘要。
        // 案件靠 nodes/characters 已经够了，跳过它们免得重复；战斗的敌方编制、目标、
        // 地形、准备全靠这段落地——不写的话战斗事件在世界书里是个空条目。
        // core_truth 在这一段里跳过，因为它已经由状态卡（buildStateCard）以
        // 「核心真相：〔禁止透露〕…」写进条目首段了，这里再取一次就是同一句写两遍。
        // 2026-12-09 危晓裁定：真相进条目是既定行为，这里**不是**拦截——真正决定
        // 它出不出现的是状态卡那一行，别把这条当「真相不进世界书」的依据。
        // phases 单独写一段处理，这里跳过免得被压成一行数组。
        // 2026-12-08：steps 也加进跳过表——下面单独渲染它，带上完成条件与时间约束，
        // 不再走这里「只取做什么」的压缩路径。
        const summary = innerSummaryText(o, ['nodes', 'characters', 'core_truth', 'paths',
            'min_nodes_for_deduction', 'phases', 'steps'], 600);
        if (summary) lines.push(summary);

        // 2026-12-08 危晓：步骤要带完成条件与每步的时间约束。
        // 上面那段摘要里的数组分支只取每项的「做什么」，完成条件、地点、时间约束全被丢掉；
        // 而没有完成条件，模型就判断不了这一步到底做完没有，也不知道这一步受什么时限约束。
        // 这里单独渲染一遍，并把 steps 从上面的摘要里排除，免得同样的内容写两遍。
        {
            const stepsRaw = innerField(o, 'steps');
            const steps = Array.isArray(stepsRaw) ? stepsRaw : [];
            const rows = [];
            steps.forEach((s, i) => {
                if (!s || typeof s !== 'object') return;
                const what = String(s.what || '').trim();
                const where = String(s.where || '').trim();
                const done = String(s.done_when || '').trim();
                const tlim = String(s.time_limit || '').trim();
                if (!what && !done) return;
                // 2026-12-09 危晓：编号独占一行，其下各项各占一行并缩进。
                // 原来四个子项用「；」串成一行（真机单步 180-222 字），而且子项正文自己
                // 就以「。」「；」结尾，与分隔符混在一起，模型和人都不容易分开读到。
                rows.push(`  ${i + 1}.`);
                rows.push(`    做什么：${what || '（由你判断）'}`);
                if (where) rows.push(`    地点：${where}`);
                if (done) rows.push(`    完成条件：${done}`);
                if (tlim) rows.push(`    时间约束：${tlim}`);
            });
            if (rows.length) {
                lines.push('步骤：');
                lines.push(...rows);
            }
        }

        // 2026-11-05 M4：阶段数组进展世界书。
        // 为什么必须进：多段事件的「现在演到第几段」是模型每楼都要判断的事，
        // 不写进去它就只能从最近的对话里猜，很容易还在上一段里打转。
        // 2026-12-08 危晓：阶段不在条目里再渲染一遍。
        // 状态卡（buildStateCard，09-assemble.js）已经输出「阶段（共 N 段，当前演到第 M 段）」
        // 并带进度状态，这里再写一份就是同一件事说两遍。
        // 原先这段只取 goal、压成一行箭头串——那才是和展示大纲差距的来源；
        // 现在由状态卡补全入场、退场、可跳过、这一段里的东西，两处口径一致。
        // 2026-12-08 危晓：取消 1500 字上限。
        // 原来是拼完统一截到 1490 字加省略号，截断只按顺序、不分轻重，排在后面的段先被砍掉，
        // 于是危险程度、阶段这些最容易被切。补进时间压力、危险程度、步骤完成条件、走向之后，
        // 条目本来就装不下，与其截不如让内容完整，由世界书的预算去管总量。
        return lines.filter(Boolean).join('\n');
    }

    /**
     * 内层字段摘要：把 structure 里那些「模型下一楼必须记住」的字段压成可读文本。
     *
     * 为什么需要它（2026-11-05 M3）：buildEntryContent 原来只写 forbidden 与 characters，
     * 那是案件的口径。战斗事件的世界书条目因此只剩一行标题与禁止事项——
     * 对面有多少人、要守住哪里、地形什么样，下一楼全丢了，模型会当场忘掉战场。
     *
     * 为什么不做成「战斗专用」：骨架一共十三类，一类型写一套渲染等于抄十三份，
     * 这正是 M2 那轮治过的病。这里按字段的形态通用处理（数组→列名字、对象→列子项、
     * 标量→原样），键名走 labelOf 翻中文，任何类型的骨架都能落下来。
     *
     * 跳过已经单独写过的字段：characters（上面有分组的可读写法）、nodes（状态卡里有清单）、
     * core_truth（状态卡里已以「核心真相：〔禁止透露〕…」写进条目，这里跳过只为去重）。
     *
     * @param {object} outline 大纲
     * @param {string[]} skip 已单独处理的键
     * @param {number} budget 字符预算
     */
    function innerSummaryText(outline, skip, budget) {
        const inner = outlineInner(outline);
        const out = [];
        // 2026-12-08 危晓：这一段原来自己压平——数组只取名字、对象只取子键、长值截 40 字，
        // 于是「生存危机的资源清单」被压成「resources：water 开局为零…」，
        // 追捕的搜索分区、灾难的救援窗口这类分层结构全丢。
        // 改成复用展示大纲那套按字段表渲染的公共单位（renderFieldBySpec），
        // 两边对同一字段的显示从此一致，不会再出现「展示大纲有、条目没有」。
        //
        // 渲染单位在 11-flow.js 上半部分（scalarText / isBlankValue / renderItem /
        // renderFieldBySpec / labelOfType），是一套自足的组，不依赖外面进来的东西。
        const mainType = mainTypeOfOutline(outline);
        const spec = specOfType(mainType);
        const groups = spec ? [spec.required, spec.optional] : [];
        const all = {};
        for (const g of groups) {
            if (!g || typeof g !== 'object') continue;
            for (const [k, meta] of Object.entries(g)) if (!(k in all)) all[k] = meta;
        }
        // 字段表里有 order 就按它排，没有就按 declaration 顺序，再补上表外字段
        const declared = Object.keys(all);
        const order = (spec && Array.isArray(spec.order) && spec.order.length)
            ? [...spec.order.filter(k => k in all), ...declared.filter(k => !spec.order.includes(k))]
            : declared;
        // 表里没声明的字段（模型自造的键）也要露出来，排在最后
        const extras = Object.keys(inner).filter(k => !(k in all) && skip.indexOf(k) < 0);

        const emit = (k) => {
            if (skip.indexOf(k) >= 0) return;
            if (out.join('\n').length >= (budget || 600)) return;
            const v = inner[k];
            if (v == null || v === '') return;
            const meta = all[k];
            if (meta) {
                const lines2 = renderFieldBySpec(k, meta, v, { typeKey: mainType });
                if (lines2 && lines2.length) out.push(...lines2);
            } else {
                // 没有字段表定义的键：沿用原来的朴素写法，至少让人看得见
                const label = labelOf(k);
                if (isBlankValue(v)) return;
                if (Array.isArray(v)) {
                    const items = v.map(x => (x && typeof x === 'object')
                        ? String(x.name || x['名称'] || x.title || x.what || '').trim()
                        : String(x || '').trim()).filter(Boolean);
                    // 2026-12-09 危晓：数组一条一项各占一行。原来用「、」串成一行，
                    // 真机「变数」五项串成 294 字，每项本身就带「；」，串起来断不开。
                    if (items.length) {
                        out.push(`${label}：`);
                        for (const it of items) out.push(`  ${it}`);
                    }
                } else if (typeof v === 'object') {
                    const subs = [];
                    for (const [sk, sv] of Object.entries(v)) {
                        if (sv == null || sv === '') continue;
                        const s = (typeof sv === 'object') ? JSON.stringify(sv) : String(sv).trim();
                        if (s) subs.push(`${labelOf(sk)}：${s}`);
                    }
                    // 2026-12-09：对象型表外字段的子键各占一行缩进两格，不再用「；」串成一行。
                    if (subs.length) {
                        out.push(`${label}：`);
                        for (const s2 of subs) out.push(`  ${s2}`);
                    }
                } else {
                    out.push(`${label}：${String(v).trim()}`);
                }
            }
        };
        order.forEach(emit);
        extras.forEach(emit);
        return out.join('\n');
    }

    // ---------- M16 生成引擎 ----------
    /**
     * 这条链当前的会话号（2026-12-04 危晓定稿）。
     * 骨架与节点用的是同一个号，号按「链名 + 参数指纹」记在链名底下（见 04-store.js sessionForRun）。
     * 这里只查不建：号是 createChainSkeleton 取好的，查不到说明这条链还没真正生成过。
     */
    function chainSessionId(chainName) {
        try { return peekSessionForRun('chain', String(chainName || '').trim()); } catch (e) { return ''; }
    }



    /**
     * 第一步：生成链骨架。只出目录，不落事件、不写世界书。
     * 返回 { chain, raw }，front 由界面拿去预览，用户确认后才往下生成。
     */
    async function createChainSkeleton(chainName, prefs, nodeCount, nodePrefs, pressure) {
        const context = ctx();
        if (!context) throw new Error('未取到酒馆上下文');
        if (!context.chatId) throw new Error('请先打开一个对话');

        // 2026-12-14：链级任务同样在点生成这一刻按引用拍快照（一条链上多个节点共用这一份）
        applyTaskRefToPrefs(prefs, '__chainContractRef', '__chainContract');

        // 2026-11-24 危晓定：事件链里期望结局改成必填。
        // 没有它，这一环收在哪没人定；关掉 AI 补充又没手填走向时，这一环会一条走向都没有，链子就断了。
        // 只校验用户确实要了的节点（类型或一句话填了），空节点不算。
        {
            const lack = (Array.isArray(nodePrefs) ? nodePrefs : [])
                .map((w, i) => ({ i: i + 1, w }))
                .filter(x => x.w && (String(x.w.primary || '').trim() || String(x.w.brief || '').trim()))
                .filter(x => !String((x.w.prefs && x.w.prefs.goal) || '').trim())
                .map(x => x.i);
            if (lack.length) {
                throw new Error('节点 ' + lack.join('、') + ' 还没写期望结局。'
                    + '事件链每一节都需写明收束点，否则该节走向无法确定、链条容易中断。请补齐后重新生成。');
            }
        }

        // 2026-12-04（危晓定稿）：骨架与它的节点共用一个号，号按「链名 + 参数指纹」取。
        // 参数没变就沿用上一轮的号，并把「这是重做」告诉提示词；参数改了就是新一次，换新号。
        // 取号用的参数表：用户填的东西（含各节点自己的参数表）、条数、压力档——
        // 都是重建这条链时能原样再填一遍的东西。骨架输出本身不在里面：它还没生成，无法当输入。
        // 参数表名取 chainFp：下面 return 里要把它交给界面存着重新生成时对比。
        const chainFp = prefsFingerprint({
            chainName: chainName,
            prefs: prefs, nodePrefs: nodePrefs, pressure: pressure,
        });
        const chainRun = sessionForRun('chain', chainName, chainFp);
        S.openCodeSession = chainRun.sid;
        S.openCodeRedo = !!chainRun.reused;
        // 链骨架这一步还没定节点类型，看节点里有没有 NSFW：有就按 NSFW 加强，
        // 因为整条链里只要出现一次成人向节点，骨架这一步就该按那个基调写。
        const anyNsfw = (Array.isArray(nodePrefs) ? nodePrefs : [])
            .some(w => String((w && w.primary) || '').trim() === 'NSFW');
        const systemPrompt = buildChainSystemPrompt(anyNsfw ? 'NSFW' : '');
        // 生成流程开始：作废上一轮读到的世界书，本次流程内复用（需求 §4.7）
        beginWorldBookSession();
        // 2026-12-08 危晓：链骨架这一条原来不设 busy、也不打步骤，
        // 所以界面既没有进度条也没有「放弃等待」按钮——只有一句「正在设计…」。
        // 现在跟单事件同一套：开 busy、开进度、各步之间带检查点。
        setBusy(true, false, '生成中', 'chain-skeleton');
        beginAbortableFlow();
        try {
            step('准备提示词');
            checkAbort('准备提示词');
            const ctxParts = await gatherContext(null, {
                eventName: chainName,
                promptHint: prefs && prefs.promptHint,
                goal: prefs && prefs.goal,
                __chainContractOn: prefs && prefs.__chainContractOn,
                __chainContract: prefs && prefs.__chainContract,
                __chainContractCoverage: Array.isArray(prefs && prefs.__chainContractCoverage)
                    ? prefs.__chainContractCoverage : [],
                __chainPressure: pressure,
            });
            checkAbort('读取完世界书与楼层');
            step('组装最终 prompt');
            const prompt = buildChainSkeletonPrompt(chainName, prefs, ctxParts.worldBook,
                buildOutlineContextText(ctxParts), nodeCount, nodePrefs, pressure);
            const raw = await callModel(systemPrompt, prompt, ARMOR_PREFILL, null);
            try { settleArchivedLogs(); } catch (e) { /* 日志存档失败不影响本次生成 */ }
            checkAbort('模型返回之后');
            step('解析模型返回的骨架');
            const chain = parseChainSkeleton(raw);
            return buildChainSkeletonResult(chain, nodeCount, nodePrefs, prefs, chainName, raw, chainRun, chainFp);
        } finally {
            setBusy(false, true, null, 'chain-skeleton');
        }
    }

    /**
     * 链骨架的收尾加工（从 createChainSkeleton 拆出来，让主体只关心流程与中断）。
     *
     * 2026-12-08 拆的。注意 chainRun 与 chainFp：它们都是 createChainSkeleton 里的局部变量
     * （会话号、参数指纹），拆出来之后不会再跟着过来——这就是「拆函数必查局部变量」那条踩过的坑，
     * 所以两个都显式作为参数传入。**只补了 chainRun 漏了 chainFp，返回处会抛 chainFp is not defined**，
     * 而这条路径要真的跑完一次骨架生成才走到，静态检查与测试都没抓到，是完工自查时扫出来的。
     */
    function buildChainSkeletonResult(chain, nodeCount, nodePrefs, prefs, chainName, raw, chainRun, chainFp) {

        // 2026-11-25 修：节点数按用户要的收敛。原来只有一句 problems 说明，
        // 多出来的节点照样落进预览（真机「要 2 个生成出很多个」就是这么来的）。
        const want = chainNodeCountOf(nodeCount);
        const fit = fitChainNodeCount(chain, want, nodePrefs);
        const fixed = fit.chain;
        const problems = [];
        for (const c of (fit.changes || [])) problems.push(c);
        const bad = checkChainSkeleton(fixed);
        problems.push(...bad);

        // 用户指定了类型，但模型给了别的：提醒一句，让用户在预览里当场改回来。
        // 不拦——模型有时确实会发现用户选的类型不合适，但用户得知道它没照办。
        const wanted = (Array.isArray(nodePrefs) ? nodePrefs : []).slice(0, want);
        fixed.nodes.forEach((nd, i) => {
            const w = wanted[i];
            const wt = String((w && w.primary) || '').trim();
            const got = String((nd && nd.primary) || '').trim();
            if (wt && got && wt !== got) {
                problems.push(`节点 ${i + 1} 你指定的是「${wt}」，模型给的是「${got}」`);
            }
        });

        // 2026-11-23 危晓定（需求 §3.2 / §3.3）：走向取代衔接条件。
        // 合并规则不变——用户填了就用用户的，没填就用模型想的那一组；只是数据从 triggers 换成 endings，
        // 而且是「整组替换」而不是逐条对齐：用户为这个节点写了走向，就以他写的为准。
        const users = Array.isArray(nodePrefs) ? nodePrefs : [];
        const flowNodes = Array.isArray(fixed.nodes) ? fixed.nodes : [];
        flowNodes.forEach((nd, i) => {
            const w = users[i];
            const mine = (w && Array.isArray(w.endings))
                ? usableUserEndings(w)
                : [];
            if (!mine.length) return;   // 这个节点没填过，模型给它留的照旧
            // 2026-12-08 危晓：难易只认两个来源——用户选的、模型判的。
            // 用户填了就用用户的；留空则保留模型在对应位置给出的原话。
            // 这里按下标配对是为了让模型的原话不至于丢失，但用户填了就以用户为准。
            const modelEnds = Array.isArray(nd.endings) ? nd.endings : [];
            nd.endings = mine.map((e, k) => ({
                when: String(e.when || '').trim(),
                result: String(e.result || '').trim(),
                to: (e.to == null || String(e.to).trim() === '') ? 'end' : String(e.to).trim(),
                likelihood: String(e.likelihood || '').trim()
                    || String((modelEnds[k] && modelEnds[k].likelihood) || '').trim()
                    || '',
            }));
        });

        // 2026-11-25 危晓定：这一环只剩期望结局一条走向时，收尾走向一律固定成下一节点。
        //
        // 2026-11-26 危晓纠正判据：不能只看「用户手填了几条」。开了 AI 自动补充时，
        // 手填 0 条是常态，走向会被补到目标条数，结果不止一条——那时程序若还按 0 条删，
        // 模型补出来的走向会被整组覆盖成一条期望结局，「AI 自动补充」等于白开。
        // 所以这里算的是**这一环最终会有几条**：
        //   开关开着 → 目标条数（模型会补到这么多，至少包含期望结局那一条）；
        //   开关关着 → 手填条数，再加期望结局那一条（没有手填就只有它）。
        // 只有这个总数等于 1（也就是只剩期望结局一条）时，才把收尾钉死成下一节点。
        flowNodes.forEach((nd, i) => {
            const w = users[i];
            const p = (w && w.prefs) || {};
            const g = String(p.goal || '').trim();
            const gt = String(p.goalTo || '').trim();
            const isLast = i >= flowNodes.length - 1;
            const ends = Array.isArray(nd.endings) ? nd.endings : [];
            const toNext = isLast ? 'end' : String(i + 2);
            // 手填几条：表达式与界面同源（两边都调 chainUserEndings，口径“结果必填才算一条”只在 01-const 定）。
            // 但两边“数完怎么用”不同，这是有意的：
            //   界面那边数完只看有没有手填的，有就放给用户选；
            //   这里数完要再加上期望结局与 AI 自动补充会添出来的条数，合计只剩一条才钉死到下一节点。
            // 听起来矛盾，是因为两边回答的不是同一个问题；别把它们“统一”成一套。
            // 2026-11-26 危晓报「加了走向仍被固定」：界面只认手动填写的走向，这里也必须同步，
            // 不能拿带 AI 自动补充的那份（usableUserEndings 会把自动补充的条也算进去）。
            // 节点设置只有一种存法：nodePrefs[i].prefs（12-ui.js 里 __chainNodePrefs[i].prefs）。
            // 以前这里写过 nodePrefs[i] 本体，因为当时误以为它也带 endings；实际上本体只有 primary/brief/endings，
            // 不回去读顶层 endings，否则模型补的那份也会被当成用户手填。
            const npSelf = (Array.isArray(nodePrefs) && nodePrefs[i]) ? nodePrefs[i] : null;
            const npOwn = npSelf && npSelf.prefs && typeof npSelf.prefs === 'object' ? npSelf.prefs : null;
            const mined = npOwn ? chainUserEndings(npOwn) : [];
            // AI 自动补充开着时，模型会把手填的补到目标条数（目标条数含期望结局那一条）
            const autoOn = p.endingsAuto !== false;
            const v = String(p.endingsCount || '').trim();
            const target = Math.max(1, Math.floor(Number({ '三条': 3, '四条': 4, '五条': 5 }[v] || v) || 3));
            // 总数 = 用户手填的 + AI 自动补充会添出来的 + 期望结局那一条，一个都不重复算。
            const planned = mined.length + 1 + (autoOn ? Math.max(0, target - (mined.length + 1)) : 0);
            if (planned <= 1) {
                const only = ends[0] || {};
                // 2026-12-08 危晓：难易只认用户选的与模型判的两个来源。
                // 原先末尾兜一个固定的「顺理成章」，用户留空时产出里就成了程序编的档，
                // 看着像判定结果。改成留空，展示层按「由剧情定」处理。
                nd.endings = [{
                    when: String(only.when || '').trim() || '玩家按期望走通',
                    result: String(only.result || '').trim() || g || '这一环按期望收尾',
                    to: toNext,
                    likelihood: String(p.goalLikelihood || '').trim() || String(only.likelihood || '').trim(),
                }];
                return;
            }
            // 走向不止一条：模型给的整组留下，只在缺一条指向收尾去向时补期望结局那条。
            if (gt) {
                if (!ends.some(e => String((e && e.to) || '').trim() === gt)) {
                    ends.unshift({
                        when: '玩家按期望走通',
                        result: g || '这一环按期望收尾',
                        to: gt,
                        likelihood: String(p.goalLikelihood || '').trim(),
                    });
                }
                // 2026-12-07 危晓：expect 撤掉，原先这段「把 to 等于收尾去向的那条标成 expect」
                // 一并删除——期望结局由位置决定，不再靠标记。
            }
            nd.endings = ends;
        });
        return { "chain": fixed, raw, problems, run: { sid: chainRun.sid, reused: chainRun.reused, fp: chainFp } };
    }


    /**
     * 第二步：按骨架逐条生成本节点，落成 draft 事件。
     *
     * 生成的条目与单事件完全同构（同样的 id/status/outline/entryUid 字段），
     * 只多一个 chain 字段记住它在链里的位置。这样「采用」「写世界书」「追踪器」
     * 这些现成逻辑一个都不用改。
     */
    async function createChainNode(chain, nodeIdx, chainId, prefs, prevExit) {
        const context = ctx();
        if (!context) throw new Error('未取到酒馆上下文');
        const pick = pickWriteWorldBook();
        if (!pick.book) throw new Error(pick.reason);
        const book = pick.book;

        // 2026-12-14 危晓：任务的快照在**点生成这一刻**拍。按引用取一份内容写进本次运行，
        // 之后再改那条待选任务，不影响已经生成出来的结果。没引用就是没有任务——任务可选项。
        applyTaskRefToPrefs(prefs, 'contractRef', 'contract');

        const pos = chainPosOf(chain, nodeIdx);
        const nodes = Array.isArray(chain.nodes) ? chain.nodes : [];
        const node = nodes[pos - 1] || {};

        // 2026-12-04（危晓定稿）：链的号按「链名 + 参数指纹」记在链名底下，骨架先取好存在元数据里，
        // 节点直接拿同一个号（骨架与节点是同一件事）。取号用的是建链时那份参数，节点自己的一点点参数
        // 不参与——否则只会把同一条链拆成好几个会话号。
        const chainName = String((chain && chain.chain_name) || '').trim();
        // 一个有链级参数时用的指纹（只有元数据里缺号时才会用到）
        const chainFp = prefsFingerprint({ chainName: chainName, prefs: prefs });
        let sid = peekSessionForRun('chain', chainName);
        if (!sid) sid = sessionForRun('chain', chainName, chainFp).sid;
        S.openCodeSession = sid;
        S.openCodeRedo = false;
        // 注意：这里算出的指纹只作为「这条链用的是什么参数」被记下，不用于与骨架那边比对——
        // 两边传进来的 prefs 不完全一样，比对只会误伤。拿号只看键（链名）。
        // 所以这里不用 sessionForRun：它发现指纹不同会当场换号，把骨架那一步刚取好的号顶掉。
        // 只在元数据里还没有这个链名时才现取一个。
        // 破甲段按本节点的主类型拼（2026-11-09 危晓：不管是不是 NSFW 都要挂）
        const systemPrompt = buildOutlineSystemPrompt(node.primary);
        const ctxParts = await gatherContext(null, {
            eventName: String((node && node.brief) || '').slice(0, 40),
            promptHint: prefs && prefs.promptHint,
            goal: prefs && prefs.goal,
            __chainContractOn: prefs && prefs.__chainContractOn,
            __chainContract: prefs && prefs.__chainContract,
            // 2026-12-04 审查修：界面上勾的「这份委托覆盖哪几节」到不了这里，
            // 于是 contractCoversNode 永远把所有节都当成被覆盖，委托块段白写。
            // 只透传，不改形状；缺省就让 chainContractViewOf 按「空清单＝全覆盖」处理。
            __chainContractCoverage: Array.isArray(prefs && prefs.__chainContractCoverage)
                ? prefs.__chainContractCoverage : [],
            __chainPressure: String((chain && chain.pressure) || ''),
        });
        const prompt = buildChainNodePrompt(chain, nodeIdx, prefs,
            ctxParts.worldBook, buildOutlineContextText(ctxParts), prevExit);
        const raw = await callModel(systemPrompt, prompt, ARMOR_PREFILL, null);
        // 2026-11-26：生成结果才允许剥委托（关着时），读旧档与编辑原文不走这条；
        // 链节点按链级开关判，不看单事件那个开关
        const { parsed, raw: rawText, quality } = parseOutline(raw,
            { stripContract: true, contractOn: !!(prefs && prefs.__chainContractOn) });

        // 2026-12-07 危晓：expect 字段撤掉，原先这里「模型漏标就补第一条」的兜底一并删除。
        // 期望结局由位置决定（第一条），不再需要任何标记。

        // 2026-11-09 真机：两个节点全都被模型返回了空内容，扩展照样造出事件、写进存档，
        // 用户在列表里看到两条名字正常、内容全空的东西，直到展开才看见「结构不完整」。
        // 模型为什么吐空这里管不了（可能超上下文、可能被截断），但至少要把这件事记下来、
        // 明确标废，不能让一个空壳看起来像正常事件。
        const failReasons = [];
        if (!String(raw || '').trim()) {
            failReasons.push('模型返回了空内容');
        } else if (quality && !quality.ok) {
            failReasons.push('大纲结构不完整：' + (quality.missing || []).join('；'));
        }
        const genFailed = failReasons.length > 0;
        if (genFailed) {
            warn('链节点 ' + pos + '/' + nodes.length + ' 生成失败：' + failReasons.join('；'));
        }

        const id = genEventId();
        // 节点类型：以骨架里定的为准；骨架没给才用模型的
        const mainType = String(node.primary || '').trim();
        // 骨架定的类型优先于模型自己判断的类型。
        // 注意要兜住 event_type 整个缺失的情况——只在存在时覆盖的话，
        // 模型漏写 event_type 就会变成一个没有主类型的事件，后面全部报错。
        if (mainType && parsed) {
            if (!parsed.event_type || typeof parsed.event_type !== 'object') parsed.event_type = {};
            parsed.event_type.primary = mainType;
        }
        const name = String(node.brief || (parsed && parsed.event_name) || '').trim()
            || `未命名节点（${new Date().toLocaleDateString('zh-CN')}）`;

        const event = {
            id,
            name,
            autoNamed: !node.brief,
            brief: String((parsed && parsed.event_brief) || '').trim(),
            status: 'draft',
            createdAt: new Date().toISOString(),
            closedAt: null,
            chatId: context.chatId,
            worldBook: book,
            entryUid: null,
            entryVersion: 1,
            floorBase: countFloors(),
            floorBaseNarration: !!getSettings().memory.narrationMode,
            prefs: (() => {
                const o = Object.assign({}, prefs);
                delete o._groupMode;
                // 2026-11-24 危晓：链节点的草稿要存「这个节点自己的参数」。
                // 原来只做链级 prefs 的浅拷贝，于是单事件页残留的 gains 会冒充本节点的节点收获，
                // 界面上看着像用户自己填错了。
                const nodeOwn = (Array.isArray(prefs.__chainNodePrefs)
                    ? ((prefs.__chainNodePrefs[pos - 1] || {}).prefs || null) : null);
                if (nodeOwn && typeof nodeOwn === 'object') Object.assign(o, nodeOwn);
                // 整条链的节点参数不跟着每个节点存一份：有了 nodeOwn 之后这份副本只是徒增体积
                // （实测 15 个历史事件 149KB，大头在这里）。
                delete o.__chainNodePrefs;
                delete o.__chainNodes;
                return o;
            })(),
            outline: parsed,
            outlineRaw: rawText,
            // 一手原文：模型输出的原样，编辑大纲只改 outlineRaw，不碰这一份（2026-11-30 需求 §4.40）
            outlineRawModel: rawText,
            parseQuality: quality,
            // 2026-11-27 修：这里原来没有 tracker，链节点采用后当前事件就没有它，
            // 盘点页读 triggeredNodes 直接崩（Cannot read properties of undefined）。
            // 与单事件草稿保持一致，一次补齐；老卡由 healOutline 里的 ensureTracker 兜。
            tracker: {
                triggeredNodes: [],
                pendingNodes: [],
                progress: [],
                refutedMisleads: [],
                offPathBranches: [],
                nodeVetoed: [],
                autoCommitted: [],
                manualNotes: '',
            },
            // 这次世界书取用的结论也留档（同单事件）
            worldBookInfo: (ctxParts && ctxParts.worldBookInfo) || null,
            // M16：在链里的位置
            chain: {
                id: chainId,
                name: chain.chain_name || '',
                idx: nodeIdx,
                pos,
                total: nodes.length,
            },
            exitState: exitStateOf(parsed),
            // 2026-11-09：生成失败就存下来，但打上标记。列表里会标出来、不能直接采用。
            // 老事件没这个字段，读的时候按正常处理。
            genFailed,
            genFailReasons: failReasons,
        };

        const meta = getMeta();
        // 2026-11-09：链节点原来是直接写进去的，完全不过上限。
        // 现在走同一套分配：链按条数限流，节点不占单事件的名额。
        // 注意新链的骨架刚落，此时这条链已经有两个以上节点才算「满」，
        // 所以这里传 id 排除自己后按链计数。
        enforceDraftLimits(meta, id);
        meta.events[id] = event;
        // 2026-11-09 危晓：调试模式下链节点也要能看模型原文，所以原输出必须留着。
        // 原来这行把 outlineRaw 清成 undefined，理由写的是「与单事件一致」，
        // 但单事件那边根本没清，这句注释是错的，直接导致链节点没有「展示原文」按钮。
        saveMeta();
        return event;
    }

    /**
     * 整条链跑完。mode: 'auto' 自动往下 / 'manual' 每条等用户确认。
     *
     * hooks 是界面给的两个回调：
     *   onNode(ev, i, total)  每生成完一条调用一次，用来摊开内容；返回 'stop' 就停在这
     *   waitNext(i, total)    仅手动模式用，等用户点「下一个」；返回 'stop' 就停
     * 两个回调都可省略（测试时只想要数据）。
     */
    async function runChain(chain, chainId, prefs, mode, hooks) {
        const h = hooks || {};
        const nodes = Array.isArray(chain.nodes) ? chain.nodes : [];
        // 2026-12-04 危晓：只缺几节时不整条重来。hooks.only 给出要跑的那几节编号，
        // 没给就跑整条（老行为）。
        const want = (h.only && h.only.length) ? h.only.map(x => parseInt(x, 10)) : null;
        const order = nodes.map((n, i) => (n && n.idx != null) ? parseInt(n.idx, 10) : (i + 1))
            .filter(idx => !want || want.indexOf(idx) >= 0);
        const made = [];
        let prevExit = null;
        // 整条链算一次生成流程：节点之间复用同一份世界书读取，不再每个节点重读全书（需求 §4.7）
        beginWorldBookSession();
        // 2026-12-08 完工自查补上：这条流程原来没有清上一轮的放弃信号。
        // 上一轮在事件链里点过「放弃等待」，信号留在 S.abortFlow 上没清，
        // 下一次进来第一个检查点就立刻抛错，看起来像「刚点生成就失败」。
        beginAbortableFlow();
        for (let i = 0; i < order.length; i++) {
            // 2026-12-08 危晓：每生成一节之前看一眼有没有被放弃。
            // 链是一节一节生成的，节点之间天然是检查点；不查的话，
            // 用户在第 2 节点完时点了放弃，第 3 节照样会起跑。
            checkAbort(`第 ${i + 1}/${order.length} 个节点开跑之前`);
            step(`生成第 ${i + 1}/${order.length} 个节点`);
            const ev = await createChainNode(chain, order[i], chainId, prefs, prevExit);
            made.push(ev);
            prevExit = ev.exitState;
            // 这一节生成完也查一次：放弃发生在「刚跑完、还没进下一节」这个空当里也能停住
            checkAbort(`第 ${i + 1}/${order.length} 个节点生成完之后`);
            const done = h.onNode ? await h.onNode(ev, i, order.length) : undefined;
            if (done === 'stop') break;
            if (mode === 'manual' && i < order.length - 1 && typeof h.waitNext === 'function') {
                const go = await h.waitNext(i + 1, order.length);
                if (go === 'stop') break;
            }
        }
        return made;
    }

    /**
     * 2026-11-23 危晓：用户在生成页逐条填了走向，模型漏写就用手填的兜底。
     *
     * 只在「模型完全没给 endings」时兜——模型给了就不覆盖，它带的条件与结果通常更贴当前剧情。
     * 手填的那几条不能因为模型偷懒就消失，那是他一个字一个字写的。
     */
    function withUserEndings(outline, prefs) {
        const o = outline || {};
        const userEnds = Array.isArray(prefs && prefs.endings)
            ? usableUserEndings(prefs)
            : [];
        if (!userEnds.length) return o;
        if (Array.isArray(o.endings) && o.endings.length) return o;

        const out = [];
        const goal = String((prefs && prefs.goal) || '').trim();
        if (goal) {
            // 2026-12-08 危晓：难易只认用户选的与模型判的两个来源，这里模型没给走向，只剩用户这一路；
            // 用户留空即由剧情定，留空交给展示层，不再兜一个固定档。
            out.push({ when: '玩家按期望走通', result: goal, likelihood: String((prefs && prefs.goalLikelihood) || '').trim() });
        }
        userEnds.forEach(e => {
            out.push({
                when: String(e.when || '').trim(),
                result: String(e.result || '').trim(),
                likelihood: String(e.likelihood || '').trim(),
            });
        });
        // 2026-12-07 危晓：expect 撤掉，不再补标；第一条就是期望结局。
        o.endings = out;
        return o;
    }

    /**
     * 单事件的期望结局难易兜底（2026-12-08 危晓）。
     *
     * 用户给期望结局选了难易时，第一条走向的难易以用户为准：模型照提示词写了就用它写的那一档，
     * 模型写成别的档则改回用户选的。只动第一条，其余走向一律保留原样。
     * 用户留空时整个函数不改任何东西——留空即由剧情定，交给模型。
     *
     * 为什么要有它：提示词已经把这一档交代出去了，但本项目反复验证过光靠提示词不可靠，
     * 判据要留在用户手里，不能落在模型手里。
     */
    function applyGoalLikelihood(outline, prefs) {
        const o = outline;
        const want = String((prefs && prefs.goalLikelihood) || '').trim();
        if (!want || !o || !Array.isArray(o.endings) || !o.endings.length) return o;
        const first = o.endings[0];
        if (!first || typeof first !== 'object') return o;
        o.endings[0] = Object.assign({}, first, { likelihood: want });
        return o;
    }

    async function createEvent(eventName, prefs) {
        const context = ctx();
        if (!context) throw new Error('未取到酒馆上下文');
        if (!context.chatId) throw new Error('请先打开一个对话');
        const pick = pickWriteWorldBook();
        if (!pick.book) throw new Error(pick.reason);
        const book = pick.book;

        // 2026-12-04（危晓定稿）：单事件的号按「事件名 + 参数指纹」取，在发请求之前就取好。
        // 参数没变（用户只是重新点了一次生成）就沿用上一轮的号，这一次会带「这是重做」；
        // 参数改了就是新一次，换新号。
        const run = sessionForRun('event', eventName, prefsFingerprint({
            eventName: eventName, prefs: prefs,
        }));
        S.openCodeSession = run.sid;
        S.openCodeRedo = !!run.reused;
        try { pruneSessionMaps(); } catch (e) { /* 清理失败不影响生成 */ }
        // 2026-12-08 危晓：忙碌条只留一个短词。原来写「正在生成大纲，请稍候…」，
        // 而进度条标题、按钮文字都已经说明了在做什么，这一句是第三遍；
        // 忙碌条本身要留着——它是「放弃等待」按钮的容器。
        setBusy(true, false, '生成中', 'gen');
        // 2026-12-08：开跑前清掉上一轮残留的放弃信号，否则上一轮点了放弃之后，
        // 这一轮的第一个检查点就会立刻抛错，看起来像「刚点生成就失败」。
        beginAbortableFlow();
        try {
            startProgress('正在生成事件大纲');
            step('准备提示词');
            checkAbort('准备提示词');
            // 破甲段按本次选择的主类型拼（2026-11-09 危晓：不管是不是 NSFW 都要挂）
            const systemPrompt = buildOutlineSystemPrompt(prefs && prefs.eventMainType);
            // 生成大纲同样需要剧情上下文与世界设定：楼层 + 纪要 + 世界书
            beginWorldBookSession();
            const ctxParts = await gatherContext(null, { eventName, promptHint: prefs && prefs.promptHint, goal: prefs && prefs.goal });
            // 2026-12-08：读完上下文先看一眼有没有被放弃——读取世界书与楼层是最耗时的两步，
            // 用户多半是在这两步里点的放弃，此时不该再往下发请求。
            checkAbort('读取完世界书与楼层');
            step('组装最终 prompt');
            const prompt = buildOutlinePrompt(eventName, prefs, ctxParts.worldBook, buildOutlineContextText(ctxParts));
            const raw = await callModel(systemPrompt, prompt, ARMOR_PREFILL, null);
            try { settleArchivedLogs(); } catch (e) { /* 日志存档失败不影响本次生成 */ }
            checkAbort('模型返回之后');
            step('解析模型返回的大纲');
            const { parsed, raw: rawText, quality } = parseOutline(raw,
                { stripContract: true, contractOn: !!(prefs && prefs.contractOn) });
            // 2026-12-07 危晓：expect 字段撤掉，原先这里「模型漏标就补第一条」的兜底一并删除。
            // 期望结局由位置决定（第一条），不再需要任何标记。
            // （2026-12-02 自查：这段兜底原先连写了两份，同一条警告被记两次；重复那份已删。）
            // 2026-12-02（危晓）：真正的元凶往往是上游 502 那一下——模型限流或超时，返回的是错误页
            // 而不是大纲，于是下面每一步都报一次错，日志看上去像我们自己出毛病了。
            // 在这里拦断：错误原文照实记，后续步骤不再跑。
            const upstreamErr = String(raw || '').match(/Got response status (4\d\d|5\d\d)[^\n]*/);
            if (!String(raw || '').trim() || upstreamErr) {
                const why = upstreamErr ? upstreamErr[0].split(' at ')[0].trim() : '模型返回了空内容';
                error('模型这次没有返回大纲：' + why);
                throw new Error('模型这次没有返回大纲：' + why
                    + '。这是上游接口的错误（多为限流、超时或余额不足），不是格式问题，稍后重试即可。');
            }
            // 节点收获（2026-11-23 需求 `20261123-2004`）：内容只能是用户写的，
            // 模型只决定埋在哪一步。四条校验见 checkGainsFor。
            if (quality && prefs) {
                const gq = checkGainsFor(parsed, prefs);
                // 2026-11-23 真机踩过：提示词里那段被嵌进走向的 IIFE，走向为空时整段没进 prompt，
                // 模型一个字都没写，校验却照样报「找不到原文」。留一行日志，下次一眼看出是「模型没写」
                // 还是「写了但收集不到」。
                const wantN = (Array.isArray(prefs.gains) ? prefs.gains : [])
                    .filter(x => String(x || '').trim()).length;
                debug(`节点收获：用户设 ${wantN} 条，大纲里收到 ${gainsOf(parsed).length} 处`);
                // 2026-11-23 危晓：收获的判定一律只写日志，不往生成页上放红字。
                // 理由：这些判据都只能测「数量与编号」，测不了「意思对不对」，
                // 摆在生成页上会让人以为生成坏了，而产出本身往往能用。
                // error 用 warn 级（日志里更显眼一点），其余用 debug 级。
                if (gq.errors.length) {
                    warn('节点收获：' + gq.errors.join('；'));
                }
                if (gq.warns.length) {
                    debug('节点收获提示：' + gq.warns.join('；'));
                }
                // 走向：用户手填的那几条有没有出现在输出里（只 warn，判不准）
                const eq = checkAskedEndings(parsed, prefs);
                if (eq.warns.length) {
                    debug('走向对照：' + eq.warns.join('；'));
                }
            }
            // 模型没按骨架写字段名时点一句，方便判断是不是 prompt 需要再加压
            if (quality && quality.drift && quality.drift.length) {
                warn(`字段名没有按骨架输出：${quality.drift.join('；')}（渲染层容错，仍可正常显示）`);
            }
            // 2026-11-05 M2 评审 4.2：同样改读 structure，否则进度条永远显示 0 个节点
            const nodeCount = innerNodesOf(parsed).length;
            // 2026-11-22：只有案件/推理类按信息节点跟踪进度，其他类型 nodeCount=0 是正常的
            // （10-generate.js 里早就有同一个判据）。原来一律写「未识别到节点」，
            // 生成日常杂务这类事件时会让人以为是解析失败。
            const mtOfNode = String((parsed && parsed.event_type && parsed.event_type.primary) || '').trim();
            const nodesType = !mtOfNode || /案件|推理/.test(mtOfNode);
            step(`解析完成：${nodeCount} 个信息节点`
                + (nodeCount ? ''
                    : (nodesType
                        ? '（未识别到节点，原始输出可在日志页查看）'
                        : '（本类型按自身字段推进度，不使用信息节点，属正常情况）')));
            // 结构残缺时，「解析完成」后面要跟一条醒目的步骤，让用户当场看见
            if (quality && !quality.ok) {
                step(`⚠ 结构不完整：${quality.missing.join('；')}`);
            }

            const id = genEventId();
            const meta = getMeta();
            // 事件名留空时用模型自己起的名；模型也没给就退回按日期兜底
            const givenName = String(eventName || '').trim();
            const aiName = String((parsed && parsed.event_name) || '').trim();
            const finalName = givenName || aiName || `未命名事件（${new Date().toLocaleDateString('zh-CN')}）`;
            if (!givenName) {
                if (aiName) log(`事件名留空，采用模型自动命名：「${finalName}」`);
                else warn('事件名留空且模型未返回 event_name，已按日期兜底命名');
            }
            const event = {
                id,
                name: finalName,
                autoNamed: !givenName,
                brief: String((parsed && parsed.event_brief) || '').trim(),
                // 新事件先落成待选草稿：不写世界书、不设为当前事件。
                // 用户点「采用」之后才真正生效，避免反复重生成时来回写删世界书
                status: 'draft',
                createdAt: new Date().toISOString(),
                closedAt: null,
                chatId: context.chatId,
                worldBook: book,
                entryUid: null,
                entryVersion: 1,
                // 自动盘点的计数基线：自上次盘点以来的楼层数（口径随转述模式变，见 countFloors）
                floorBase: countFloors(),
                // 记下基线是按哪种口径量的。模式一变，旧基线就失效，要按新口径重挂
                floorBaseNarration: !!getSettings().memory.narrationMode,
                // 只存真正的偏好项；界面草稿状态不进事件卡
                prefs: (() => {
                    const o = Object.assign({}, prefs);
                    delete o._groupMode;
                    return o;
                })(),
                // 2026-11-23：用户手填过走向、模型却没写时，用手填的兜底
                outline: applyGoalLikelihood(withUserEndings(parsed, prefs), prefs),
                outlineRaw: rawText,
                // 一手原文：链节点同单事件一致，留一份不可编辑的原样输出
                outlineRawModel: rawText,
                // 解析质量留档：事后在事件详情页能看到这次生成到底缺了什么
                parseQuality: quality,
                // 这次世界书取用的结论也留档：生成完的结果区要照着它说人话
                worldBookInfo: (ctxParts && ctxParts.worldBookInfo) || null,
                tracker: {
                    triggeredNodes: [],
                    pendingNodes: [],
                    // 2026-11-06：战斗目标与阶段用这套字符串 key（node 类型仍走 triggeredNodes）
                    progress: [],
                    refutedMisleads: [],
                    offPathBranches: [],
                    nodeVetoed: [],
                    autoCommitted: [],
                    manualNotes: '',
                },
                inventories: [],
            };

            // 只存成待选草稿，不写世界书。
            // 用户看到满意后点「采用」才走 commitDraft，那时才写条目、设为当前事件
            //
            // 2026-11-09 危晓指出：一条 4 节点的链会占掉 4 个待选名额，把别的待选挤掉。
            // 所以链节点与单事件分开计数：链节点不算进 MAX_DRAFTS，
            // 它们归各自那条链管，链级上限见 MAX_CHAIN_DRAFTS。
            // 2026-12-04 改：号在发请求前已经按事件名取好了（见函数开头），这里不再按事件 id 登记。
            // 事件 id 每次生成都是新的，按它登记等于每次换号——正是这次要治的问题。
            enforceDraftLimits(meta, id);
            meta.events[id] = event;
            saveMeta();
            return event;
        } catch (e) {
            // 失败也要让人看出卡在哪一步，进度列表留着（2026-11-02）
            failProgress(e && e.message || String(e));
            throw e;
        } finally {
            setBusy(false, true, null, 'gen');
        }
    }

    /**
     * 采用一个待选事件：写世界书条目、设为当前事件。
     * 生成和写入分开，就是为了反复重生成时不弄脏世界书。
     */
    async function commitDraft(id, opts) {
        const meta = getMeta();
        const event = meta.events[id];
        if (!event) throw new Error('找不到这个待选事件');
        if (event.status !== 'draft') throw new Error('这个事件不是待选状态');

        const cur = getCurrentEvent();
        if (cur) {
            // 2026-11-10 修：整条链一起采用时，前一个节点刚被设成当前事件，
            // 走到第二个节点必然撞上这道守卫，于是整条链只能落第一个。
            // 同一条链内部的节点互相接续是正常状态，不算冲突；
            // 只有「当前事件属于别的链或别的单事件」时才拦。
            const sameChain = !!(opts && opts.allowChain
                && cur.chain && cur.chain.id
                && event.chain && event.chain.id
                && String(cur.chain.id) === String(event.chain.id));
            if (!sameChain) {
                throw new Error(`「${cur.name}」还在进行中，请先完结或废弃它，再采用新的待选事件`);
            }
        }
        setBusy(true, false, '正在采用事件并写入世界书…', 'adopt');
        try {
            const pick = pickWriteWorldBook();
            const book = event.worldBook || pick.book;
            if (!book) throw new Error(pick.reason);
            // 正文按「采用后的状态」写：此时 event.status 还是 draft，不传这个就会把 draft 写进世界书
            const content = buildEntryContent(event, 0, 'active');
            const res = await upsertEventEntry(
                book,
                content,
                `${ENTRY_PREFIX}${event.name}｜chatId=${event.chatId}`,
                null,
                event,
            );
            event.entryUid = res.uid;
            event.status = 'active';
            event.floorBase = countFloors();
            event.floorBaseNarration = !!getSettings().memory.narrationMode;
            meta.currentEventId = id;
            saveMeta();
            // 采用不再清空生成页配置（2026-11-14 危晓改口径）：
            // 原来按 2026-11-01 的规矩「采用即用掉、清空表单」，放到事件链上就说不通——
            // 一条链有多个节点，采用第一个就把配置清掉，第二个得从头再填。
            // 现在只丢掉草稿名，参数与分组粗细留着，要恢复默认只能点「重置为默认」。
            clearGenFormOnAdopt();
            log(`已采用事件「${event.name}」，世界书条目 uid=${res.uid}`);
            // 2026-11-04 危晓反馈：采用后在世界书面板里搜不到条目，F5 一次才出现。
            // 根因是世界书面板读的是页面加载那一刻的数据，服务端写入不会让面板自己变新；
            // 最危险的是在那份旧数据上手动编辑再保存，会把刚写入的条目（以及 shujuku 维护的纪要条目）一起盖掉。
            // 所以写完给一句明确的动作，别让人以为没写成功。
            toast('已写入世界书。查看或手动编辑世界书前请先刷新页面（F5），否则基于旧数据修改会覆盖本次内容', { ms: 9000 });
            return event;
        } catch (e) {
            // 2026-11-10 修（评审 P1-9）：内容已经写进世界书、只是校验没过时，错误上带着 uid。
            // 这里必须记账——不记的话，书里那条属于本事件的条目从此没人认领，
            // 下次采用会在旁边再写一条，同一件事在书里出现两遍。
            // 状态也推进到进行中：条目确实已经在世界里了，装成没发生反而更乱。
            if (e && e.written && e.uid != null) {
                event.entryUid = e.uid;
                event.status = 'active';
                event.floorBase = countFloors();
                event.floorBaseNarration = !!getSettings().memory.narrationMode;
                meta.currentEventId = id;
                try { saveMeta(); } catch (e2) { /* 存盘失败不该盖住原始错误 */ }
                warn(`事件「${event.name}」的条目已写入（uid=${e.uid}）但校验未通过，已记账避免重复写入`);
            }
            failProgress(e && e.message || String(e));
            throw e;
        } finally {
            setBusy(false, true, null, 'adopt');
        }
    }

    /**
     * 读待选上限（2026-11-10 危晓定：默认 5，设置页可改）。
     *
     * 为什么做成函数而不是常量：上限现在能在设置页改，改了要立刻生效，
     * 所以每次判断都得现读。设置里存坏值（空、负数、不是数字）时回落到默认值，
     * 不能让一个非法值把「生成完立刻被自己挤掉」这种事故带进正常流程。
     */
    function draftCap(which) {
        const sm = getSettings();
        const raw = which === 'chain'
            ? (sm.draftCapChain !== undefined ? sm.draftCapChain : MAX_CHAIN_DRAFTS_DEFAULT)
            : (sm.draftCapSingle !== undefined ? sm.draftCapSingle : MAX_DRAFTS_DEFAULT);
        let n = Math.floor(Number(raw));
        if (!Number.isFinite(n)) n = which === 'chain' ? MAX_CHAIN_DRAFTS_DEFAULT : MAX_DRAFTS_DEFAULT;
        if (n < DRAFT_CAP_MIN) n = DRAFT_CAP_MIN;
        if (n > DRAFT_CAP_MAX) n = DRAFT_CAP_MAX;
        return n;
    }

    /**
     * 按某个主类型的骨架示例，造一份「值是说明文字」的 YAML（2026-12-09 危晓要）。
     *
     * 做法：直接拿该类型的骨架文本，把每个空白值（`""`、`- 0` 之外的空位）换成
     * 该行 `#` 后面的说明；结构（层级、键名、列表形状）一字不改。
     * 这样产出的 YAML 再走一遍 parseOutline，就是与真生成同一条解析路径。
     *
     * @param {string} mainType 主类型名
     * @returns {{yaml:string, noteCount:number}|null}
     */
    function buildSkeletonSampleYaml(mainType) {
        const t = String(mainType || '').trim();
        if (!t) return null;
        let skel = null;
        try { skel = skeletonForType(t, {}); } catch (e) { skel = null; }
        if (!skel || !skel.main) return null;
        // skeletonForType 返回的 main 是字符串（骨架常量都以 ].join('\n') 结尾），
        // 不是数组。这里统一成行数组再处理，别假定形状。
        const lines = Array.isArray(skel.main) ? skel.main : String(skel.main).split('\n');
        if (!lines.length) return null;
        let noteCount = 0;
        // 最近一条见过的说明：列表项（如 `- ""`）自己那行常常没有注释，
        // 说明写在上面的父键行上（如 `secondary:  # 0-3 个次类型`）。
        let lastNote = '';
        const out = lines.map(raw => {
            if (typeof raw !== 'string') return raw;
            const hashAt = raw.lastIndexOf('#');
            const note = hashAt >= 0 ? raw.slice(hashAt + 1).trim() : '';
            const head = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
            if (!note) {
                // 没有注释的行：若是 `- ""` 这种空列表项，用最近一条说明补上
                if (/^\s*-\s*""\s*$/.test(head) && lastNote) {
                    noteCount++;
                    return head.replace(/""(\s*)$/, '"' + lastNote.replace(/"/g, "'") + '"$1');
                }
                return head.replace(/\s+$/, '');
            }
            lastNote = note;
            // 把值位置换成说明。三种写法都要认：
            //   `key: ""`      → key: "说明"
            //   `- ""`         → - "说明"（列表项，说明挂在上一行或本行）
            //   `key: 0` / `- 0` → 编号/引用占位，不能塞文字，保留原值
            let line = head;
            if (/^\s*-\s*0\s*$/.test(line) || /:\s*0\s*$/.test(line)) return line;
            const quoted = line.replace(/:\s*""\s*$/, ': "' + note.replace(/"/g, "'") + '"');
            if (quoted !== line) { noteCount++; return quoted; }
            // 列表项 `- ""`：说明在这一行自己的 # 后面才有；本行没注释时沿用同块的说明
            const itemQuoted = line.replace(/^(\s*)-\s*""\s*$/, (mm, sp) => sp + '- "' + note.replace(/"/g, "'") + '"');
            if (itemQuoted !== line) { noteCount++; return itemQuoted; }
            // `key:` 后面还有结构（对象/列表头），说明作为注释挂在行尾
            if (/:\s*$/.test(line)) return line + '   # ' + note;
            return line;
        });
        return { yaml: out.join('\n'), noteCount };
    }

    /**
     * 造模拟内容（2026-11-27 危晓要，只在调试模式露面）。
     *
     * 目的：在生成页的「待选」里直接看到与真生成同形状的卡，
     * 直接走采用 → 完结 → 接续 → 对账这几条路。数据形状照 10-generate 的产物抄：
     * status=draft、outline 走 structure 内层、tracker 八键齐全、parseQuality 判为完整。
     *
     * kind：'single' 造 nodeCount 张单事件待选；'chain' 造一条 nodeCount 节的链待选。
     * 每次先清掉上一批模拟卡（id 前缀 evt-mock-），免得连点几次堆成一片。
     *
     * 2026-12-09 危晓：可以选造哪种类型；链支持每节各自选类型。
     * opts.types 是类型名数组——单事件取第一个（造多张时逐张轮转），链按节取。
     * 每个键的值不填真实剧情，填该类型骨架示例里对应那句说明（见 buildSkeletonSampleYaml）。
     */
    function makeMockDrafts(kind, nodeCount, opts) {
        const meta = getMeta();
        const chatId = (ctx() || {}).chatId || '';
        const book = (getCurrentEvent() || {}).worldBook || (pickWriteWorldBook() || {}).book || '';
        const n = Math.max(1, Math.min(8, Math.round(Number(nodeCount) || 1)));
        // 2026-12-09：类型表。没给或给空就退回原来的案件推理，保持旧调用的行为。
        const typeList = (Array.isArray(opts && opts.types) && opts.types.length)
            ? opts.types.map(x => String(x || '').trim()).filter(Boolean)
            : ['案件推理'];
        const typeAt = (i) => typeList[(i - 1) % typeList.length] || '案件推理';
        const stamp = Date.now().toString(36);
        const chainId = 'chain_mock_' + stamp;
        // 2026-11-27：名字带上造出来的时刻。原来名字是固定的，两次造同节点的链一字不差，
        // 上一轮留在世界书里的同名条目就会被当成这一次的（日志「已存在同名条目」由此而来）。
        const hhmmss = (() => {
            const d = new Date();
            const pad = (x) => String(x).padStart(2, '0');
            return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        })();
        const chainName = `模拟事件链（${n} 节）@${hhmmss}`;
        let cleared = 0;
        for (const id of Object.keys(meta.events || {})) {
            if (String(id).indexOf('evt-mock-') !== 0) continue;
            const old = meta.events[id];
            // 2026-11-27：上一批模拟卡如果采用过，书里会留下条目。只删卡不删条目，
            // 下一批同名的链节点接续时就会撞上这条残留（日志「已存在同名条目」就是这么来的），
            // 所以清卡时连带把它写过的条目删掉。
            if (old && old.entryUid != null && old.worldBook) {
                // 尽力而为：删不掉也不挡住造新卡，日志留一条。同步发起、不 await——造卡不必等这一下。
                try {
                    const pr = deleteEventEntry(old.worldBook, old.entryUid);
                    if (pr && typeof pr.catch === 'function') {
                        pr.catch(e => warn(`清上一批模拟卡时删条目失败：${old.name}（uid=${old.entryUid}）`, e));
                    }
                } catch (e) {
                    warn(`清上一批模拟卡时删条目失败：${old.name}（uid=${old.entryUid}）`, e);
                }
            }
            delete meta.events[id];
            // 2026-11-27 复查补：删掉的那张卡如果正是当前事件，指针要一起清，
            // 否则存档里留一个指向不存在卡片 currentEventId，采用新事件时守卫会照着它拦人。
            if (String(meta.currentEventId || '') === String(id)) meta.currentEventId = null;
            cleared++;
        }
        const made = [];
        for (let i = 1; i <= n; i++) {
            const isChain = kind === 'chain';
            const id = `evt-mock-${stamp}-${i}`;
            const mainType = typeAt(i);
            const name = isChain
                ? `${chainName}·第 ${i} 节·${mainType}`
                : `模拟事件 ${i}·${mainType}@${hhmmss}`;
            // 2026-12-09 危晓：按选定类型出「骨架示例」——每个键的值填该类型骨架里那句
            // # 说明，而不是编一个真实剧情。这样待选卡上看的就是「这个键该写什么」。
            // 走 parseOutline 同一条解析路径，产物与真生成同形状。
            const sample = buildSkeletonSampleYaml(mainType);
            let outline = null;
            if (sample) {
                try {
                    // parseOutline 返回 { parsed, raw, fromFallback, quality }。
                    // 注意：这里**不用**它返回的 quality——那是按骨架原文里写死的
                    // 「primary: 案件推理」判的，类型覆盖成实际选中的之后就不再作数，
                    // 下面统一用 checkOutlineQualityFor(outline, mainType) 重算。
                    const r = parseOutline(sample.yaml, { stripContract: false, contractOn: true });
                    outline = (r && r.parsed) ? r.parsed : null;
                } catch (e) {
                    outline = null;
                    warn(`造骨架示例解析失败：${mainType}`, e);
                }
            }
            // 解析不出来（类型没有骨架、或骨架本身不合法）时退回最小外框，
            // 保证「造卡」这个动作本身不会因为某个类型而失效。
            if (!outline || typeof outline !== 'object') {
                outline = {
                    event_name: name,
                    event_brief: '（该类型没有骨架示例，仅造出外层空框）',
                    event_type: { primary: mainType, secondary: [] },
                    forbidden: ['不得提前说出真相'],
                    structure: {},
                };
            }
            // 名字与类型以本函数为准：骨架里的 event_name 是说明文字，不能当卡名。
            // 骨架文本里写死的 primary 也一律覆盖成实际选的类型。
            outline.event_name = name;
            outline.event_type = { primary: mainType, secondary: [] };
            // 2026-12-09 自查修：quality 要按**实际选中的类型**判，不能用骨架里那句写死的
            // 「primary: 案件推理」。parseOutline 返回的 quality 是按骨架原文判的，
            // 造日常杂务时会拿案件的内层字段去量，报出一堆 core_truth / nodes 之类的缺失。
            // 这里覆盖类型后重算一次，并把类型作为 hint 传进去。
            const quality = checkOutlineQualityFor(outline, mainType);
            const ev = {
                id,
                name,
                autoNamed: false,
                brief: String(outline.event_brief || ''),
                status: 'draft',
                createdAt: new Date(Date.now() + i * 1000).toISOString(),
                closedAt: null,
                chatId,
                worldBook: book,
                entryUid: null,
                entryVersion: 1,
                floorBase: countFloors(),
                floorBaseNarration: false,
                prefs: {},
                outline,
                outlineRaw: sample ? sample.yaml : '',
                parseQuality: quality || checkOutlineQuality(outline),
            };
            if (isChain) {
                ev.chain = { id: chainId, name: chainName, pos: i, total: n };
            }
            ensureTracker(ev);
            meta.events[id] = ev;
            made.push(id);
        }
        saveMeta();
        log(`造模拟内容：${kind === 'chain' ? `一条 ${n} 节的链` : `${n} 个单事件`}，`
            + `清掉旧模拟卡 ${cleared} 张，新 id ${made.join('、')}`);
        return { kind, count: n, made, cleared };
    }

    /**
     * 待选上限：单事件与链分开算（2026-11-09 危晓定）。
     *
     * 原来只有一个 MAX_DRAFTS，而链的每个节点都是一个独立待选事件，
     * 于是一条 4 节点链就会把 3 个名额全占满、还挤出别人的。
     * 现在：
     *   - 链节点不参与单事件计数，它们归各自那条链管
     *   - 链按 chain.id 计条数，最多 MAX_CHAIN_DRAFTS 条；
     *     超了就丢最早那条链的全部节点
     *   - 单事件之间还是按 MAX_DRAFTS 挤掉最早的
     *
     * @param {object} meta 存档
     * @param {string} newId 即将写入的事件 id（计数时排除它自己）
     */
    function enforceDraftLimits(meta, newId) {
        if (!meta || !meta.events) return;
        const all = Object.values(meta.events).filter(e => e && e.id !== newId);

        // --- 单事件：不含链节点 ---
        const singles = all.filter(e => e.status === 'draft' && !e.chain);
        singles.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
        while (singles.length >= draftCap('single')) {
            const drop = singles.shift();
            delete meta.events[drop.id];
            cleanupDraftViewState(drop.id);
            log(`待选事件已有 ${draftCap('single')} 个，挤掉最早的「${drop.name}」`);
        }

        // --- 链：按 chain.id 数条数 ---
        // 2026-11-09 真机 bug：这里原来用 chainIds.length >= MAX_CHAIN_DRAFTS 判停，
        // 但新链是一个节点一个节点写进来的，写第 2 个节点的那一刻，
        // 旧链 2 条全在、新链已有 1 条，chainIds.length 正好等于 2，
        // 于是「还没超限就先把旧链挤掉了」。
        // 正确口径是：只有「已有链数」已经超过上限时才挤，
        // 且新链刚起头时（newId 指向的这条链还没有第 2 个节点）不参与判断。
        const byChain = {};
        for (const e of all) {
            if (e.status !== 'draft' || !e.chain || !e.chain.id) continue;
            (byChain[e.chain.id] = byChain[e.chain.id] || []).push(e);
        }
        const born = Object.keys(byChain).map(cid => {
            const evs = byChain[cid].slice()
                .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
            return {
                id: cid,
                at: String((evs[0] && evs[0].createdAt) || ''),
                evs,
                name: (evs[0] && evs[0].chain && evs[0].chain.name) || '',
            };
        }).sort((a, b) => a.at.localeCompare(b.at));

        // 严格大于才挤：允许恰好 MAX_CHAIN_DRAFTS 条并存
        //
        // 2026-11-10 修（评审第 14 条，设计债 F）：上面统计的是 all，而 all 排除了 newId。
        // 新链的第一个节点正在写入时，它自己不在 all 里，于是「已有链数」只数到旧链，
        // 判停看起来没超，可新链一进来就变成上限加一。差一就差在这里。
        // 现在把 newId 自己那条链先补进计数再判——它马上就要占一个名额。
        const capChain = draftCap('chain');
        const metaNew = meta.events[newId];
        let extraNewChain = 0;
        if (metaNew && metaNew.status === 'draft' && metaNew.chain && metaNew.chain.id
            && !byChain[metaNew.chain.id]) {
            extraNewChain = 1;
        }
        while (born.length + extraNewChain > capChain) {
            // 没有旧链可挤时不能死循环：新链自己必须留下，超出的额度只能由旧的让出来
            if (!born.length) break;
            const drop = born.shift();
            for (const e of drop.evs) { delete meta.events[e.id]; cleanupDraftViewState(e.id); }
            log(`待选链超过 ${capChain} 条，挤掉最早的「${drop.name || drop.id}」`);
        }
    }

    function discardDraft(id) {
        const meta = getMeta();
        const event = meta.events[id];
        if (!event || event.status !== 'draft') return false;
        delete meta.events[id];
        // 2026-11-10 修（评审 P1-14）：草稿没了，跟着它走的内存状态也要清。
        // 原来这里只删事件，正在编辑的是它、预览着的也是它，那些状态就留在了内存里：
        // 下次点开另一条草稿，编辑框里可能是上一个已删草稿的正文，保存下去会写回谁都不对。
        cleanupDraftViewState(id);
        saveMeta();
        log(`已丢弃待选事件「${event.name}」`);
        return true;
    }

    /**
     * 清掉属于某条草稿的编辑态与预览态。
     * 草稿被丢弃、被挤掉、被采用之后都要调一次，否则那些状态会挂在一个已经不存在的事件上。
     */
    function cleanupDraftViewState(id) {
        const key = String(id);
        if (S.editingDraftId != null && String(S.editingDraftId) === key) {
            discardPendingEdit();
        }
        if (S.previewDraftIds && S.previewDraftIds.delete && S.previewDraftIds.has(key)) {
            S.previewDraftIds.delete(key);
        }
    }

    /**
     * 保存草稿编辑（还没采用的事件）。
     *
     * 编辑方式只有一种：直接改大纲原文，像改文档一样。不再拆成表单逐格填。
     * 落点仍是 outlineRaw —— 改完先把 YAML 重新解析一遍，解析成功就整体替换
     * event.outline，让它和原本由模型生成的结构走同一条路径，
     * 后续的「展示大纲」、采用时写的世界书条目、状态卡自然都跟着变。
     *
     * 校验分两档：
     *   硬错（解析不出结构 / 没有节点）→ 抛错，拒绝保存，界面停在编辑框上
     *   软错（编号跳号、引用对不上）→ 只返回 issues 给界面提示，照常保存
     * 这样「改坏格式」不会落盘，「改得不完整」可以存一半接着改。
     *
     * 已采用（active）的事件不走这里：它的大纲已经写进世界书，中途改口径不可追溯，
     * 要换大纲请把它废弃后重新生成，再对新草稿做编辑。
     *
     * 返回 { event, quality, issues }。
     */
    function saveDraftEdit(id, patch) {
        const meta = getMeta();
        const event = meta.events[id];
        if (!event) throw new Error('找不到这个待选事件');
        if (event.status !== 'draft') {
            throw new Error('只能编辑还没采用的事件；已采用的大纲已经写进世界书，请废弃后重新生成');
        }
        const p = patch || {};

        const rawText = String(p.raw == null ? '' : p.raw);
        if (!rawText.trim()) throw new Error('大纲内容为空，保存会清空这个事件');

        const r = parseOutline(rawText);

        // ---- 硬错：格式坏到没法用，拒绝保存，原文一个字都不落盘 ----
        const fatal = [];
        if (!r.parsed || typeof r.parsed !== 'object' || !Object.keys(r.parsed).length) {
            fatal.push('解析不出任何字段，这份内容不是合法的 YAML');
        }
        if (!String(r.raw || '').trim()) {
            fatal.push('内容为空');
        }
        // 缩进被改乱时解析器很宽容：字段还在，但节点认不出来，存下去就是个空壳。
        // 大纲没有信息节点等于废了，这一条按硬错处理。
        if (!fatal.length) {
            // 2026-11-05 M2 评审：按顶层读会让新形状草稿改完保存时被判「一个节点都没有」而拒存。
            // 这是用户直接撞得上的功能中断，比日志误报严重。
            //
            // 2026-11-10 修（评审 P0-2）：这条检查的本意是「缩进被改乱、节点认不出来，
            // 存下去就是空壳」，可它只看 nodes，而九类里只有案件推理有 nodes，
            // 其余八类（战斗/谈判/生存/探险/社交/日常/禁忌/NSFW）就算内容完整也一律被拒。
            //
            // 改成：外层必备键齐全，或该类型声明的进度字段有内容，满足任一就放行。
            // 为什么不是「只认进度字段」：那样等于把 nodes 换成 phases 继续拦——
            // 一份战斗大纲写了参战者、战场、契约，只是还没排阶段，照样存不进去，
            // 和原来的毛病一模一样。真正被改坏的稿子，外层键会一起缺；
            // 外层齐全却进度为空，那是「还没填完」，不是「坏了」，该让用户存。
            const shape = checkOutlineShape(r.parsed);
            const outerOk = !!(shape && shape.ok);
            let hasProgress = false;
            try { hasProgress = progressItemsOf(r.parsed).items.length > 0; } catch (e) { hasProgress = false; }
            if (!outerOk && !hasProgress) {
                fatal.push('内容结构不完整，疑似缩进或破折号被改坏')
            }
        }
        if (fatal.length) {
            warn(`大纲编辑未保存（格式错误）：${fatal.join('；')}`);
            throw new Error('格式有问题，没有保存：' + fatal.join('；')
                + '。请检查缩进、冒号与破折号是否被删除。');
        }

        // ---- 软错：编号跳号 / 引用不存在的节点，只警告不拦 ----
        const issues = checkOutlineRefs(r.parsed);
        if (issues.length) warn(`编辑后大纲自检：${issues.join('；')}`);

        event.outline = r.parsed;
        event.outlineRaw = rawText;
        // 名字以原文里的 event_name 为准，原文没有才沿用旧的
        const parsedName = String(r.parsed.event_name || '').trim();
        if (parsedName && parsedName !== event.name) {
            event.name = parsedName;
            event.autoNamed = false;
        }
        const brief = String(r.parsed.event_brief || '').trim();
        if (brief) event.brief = brief;

        event.parseQuality = checkOutlineShape(r.parsed);
        event.editedAt = new Date().toISOString();
        event.editedCount = (event.editedCount || 0) + 1;

        saveMeta();
        log(`已保存待选事件「${event.name}」的大纲编辑（第 ${event.editedCount} 次，${rawText.length} 字）`);
        return { event, quality: event.parseQuality, issues };
    }

    /**
     * 结构自检：与 parseOutline 的 quality 保持同一套口径，供表单保存后使用
     * （2026-11-06 修为真按类型判，见下方说明）
     */
    function checkOutlineShape(outline) {
        const o = outline || {};
        // 2026-11-06：这里原来是一份独立实现的案件专用检查——
        // 只要没有 nodes 或 core_truth 就判 ok=false。可这两个都是案件的内层字段，
        // 战斗事件天生没有核心真相，于是任何战斗事件在编辑页存过一次原文，
        // 面板顶上就挂一条红警告「结构不完整：信息节点；核心真相」。
        // 注释写着「与 parseOutline 保持同一套口径」，实际是两份各写各的，
        // 口径已经分叉。现在直接复用 checkOutlineQualityFor，类型从大纲自己读
        // （编辑后的 textarea 里就有 event_type.primary，模型改类型也能跟上）。
        // 拿不到主类型时它不查内层、只报外层——这正是要的行为，不会误判战斗。
        const hinted = String((o.event_type && o.event_type.primary) || '').trim();
        return checkOutlineQualityFor(o, hinted);
    }

    /**
     * 大纲引用自检：节点编号是否连续、路径与角色是否引用了不存在的节点。
     * 只做检查不做修正 —— 编号跳号未必是错，但多半是手改时漏删了别处引用。
     */
    function checkOutlineRefs(outline) {
        if (!outline || typeof outline !== 'object') return [];
        const issues = [];
        // 2026-11-05 M2 复核：nodes 与 paths 都在 structure 里。
        // 按顶层读会同时造成两件事：常驻假警告「没有识别到任何信息节点」，
        // 以及 idSet 为空导致路径引用检查全部跳过——等于这项检查对新事件失效。
        const nodes = innerNodesOf(outline);
        const ids = nodes.map(n => Number(nodeId(n))).filter(n => Number.isFinite(n));
        for (let i = 1; i <= ids.length; i++) {
            if (!ids.includes(i)) { issues.push(`节点编号从 1 到 ${ids.length} 之间缺 ${i}`); break; }
        }
        const dup = ids.filter((n, i) => ids.indexOf(n) !== i);
        if (dup.length) issues.push(`节点编号重复：${[...new Set(dup)].join('、')}`);
        if (!nodes.length) issues.push('没有识别到任何信息节点');

        const idSet = new Set(ids);
        const pathsRaw = innerField(outline, 'paths');
        (Array.isArray(pathsRaw) ? pathsRaw : []).forEach((s, i) => {
            if (!s || typeof s !== 'object') return;
            const ref = s.node;
            if (ref == null) return;
            const refs = Array.isArray(ref) ? ref : [ref];
            refs.forEach(r => {
                const v = Number(r);
                if (Number.isFinite(v) && !idSet.has(v)) {
                    issues.push(`推进路径第 ${s.step || i + 1} 步引用了不存在的节点 ${r}`);
                }
            });
        });
        for (const n of nodes) {
            const rb = n.refute_by;
            if (rb == null) continue;
            (Array.isArray(rb) ? rb : [rb]).forEach(r => {
                const v = Number(r);
                if (Number.isFinite(v) && !idSet.has(v)) {
                    issues.push(`节点 ${nodeId(n)} 的反向证据引用了不存在的节点 ${r}`);
                }
            });
        }
        return issues;
    }

    /**
     * 把结构化大纲拼回 YAML 文本。
     * 只在两处用：草稿编辑框首次展开（原文丢了才走这条，正常永远用 outlineRaw）、
     * 以及用户把编辑框清空后点「从结构重建」。
     * 不追求和模型原输出逐字一致 —— 改过的草稿，原文本来就已经变了。
     */
    function outlineToYaml(outline) {
        if (!outline || typeof outline !== 'object') return '';
        const q = s => {
            const t = String(s).replace(/\\r/g, '');
            if (/[\\n"'#:]/.test(t) || /^\\s|\\s$/.test(t) || /^(true|false|null|~|\\d+(\\.\\d+)?)$/.test(t)) {
                return JSON.stringify(t);
            }
            return t;
        };
        const scalar = v => {
            if (v == null) return 'null';
            if (Array.isArray(v)) return '[' + v.map(x => q(typeof x === 'object' ? JSON.stringify(x) : x)).join(', ') + ']';
            if (typeof v === 'object') return null;
            return q(v);
        };
        const lines = [];
        const pushKV = (k, v, indent) => {
            const pad = ' '.repeat(indent);
            const s = scalar(v);
            lines.push(`${pad}${k}: ${s}`);
        };
        const pushBlockOrKV = (k, v, indent) => {
            const pad = ' '.repeat(indent);
            if (v == null) return;
            if (typeof v === 'string') {
                if (v.includes('\\n')) {
                    lines.push(`${pad}${k}: |`);
                    v.split('\\n').forEach(l => lines.push(`${pad}  ${l}`));
                } else pushKV(k, v, indent);
                return;
            }
            if (Array.isArray(v)) {
                if (!v.length) { lines.push(`${pad}${k}: []`); return; }
                lines.push(`${pad}${k}:`);
                for (const item of v) writeListItem(item, indent + 2, '');
                return;
            }
            if (typeof v === 'object') {
                const entries = Object.entries(v).filter(([, x]) => x !== undefined);
                if (!entries.length) { lines.push(`${pad}${k}: {}`); return; }
                lines.push(`${pad}${k}:`);
                for (const [k2, v2] of entries) pushBlockOrKV(k2, v2, indent + 2);
                return;
            }
            pushKV(k, v, indent);
        };
        // item 可以是标量或对象；path 用 '-' 打头，对象的键再缩进两格
        const writeListItem = (item, indent) => {
            const pad = ' '.repeat(indent);
            if (item == null || typeof item !== 'object') {
                lines.push(`${pad}- ${scalar(item)}`);
                return;
            }
            if (Array.isArray(item)) {
                lines.push(`${pad}-`);
                item.forEach(x => writeListItem(x, indent + 2));
                return;
            }
            const entries = Object.entries(item).filter(([, x]) => x !== undefined);
            if (!entries.length) { lines.push(`${pad}- {}`); return; }
            entries.forEach(([k, v], idx) => {
                if (idx === 0) {
                    const s = scalar(v);
                    if (s != null) return lines.push(`${pad}- ${k}: ${s}`);
                    // 第一个键本身是对象/数组/多行：先占一行 `- key:` 再往下展开
                    lines.push(`${pad}- ${k}:`);
                } else if (v === null) {
                    lines.push(`${pad}  ${k}: null`);
                } else if (typeof v === 'object') {
                    pushBlockOrKV(k, v, indent + 2);
                    return;
                } else {
                    const s = scalar(v);
                    lines.push(`${pad}  ${k}: ${s}`);
                    return;
                }
                // 第一个键就是对象/多行时，往下一层展开
                if (typeof v === 'object') {
                    if (Array.isArray(v)) {
                        if (!v.length) lines[lines.length - 1] += ' []';
                        else v.forEach(x => writeListItem(x, indent + 4));
                    } else {
                        const es = Object.entries(v).filter(([, x]) => x !== undefined);
                        if (!es.length) lines[lines.length - 1] += ' {}';
                        else es.forEach(([k2, v2]) => pushBlockOrKV(k2, v2, indent + 4));
                    }
                } else if (typeof v === 'string' && v.includes('\\n')) {
                    // 列表项里的多行文本没有块标量，退化成缩进续行
                    lines.push(`${pad}  ${k}: ${v.split('\\n').join(`\\n${pad}    `)}`);
                }
            });
        };

        for (const [k, v] of Object.entries(outline)) {
            if (v === undefined) continue;
            pushBlockOrKV(k, v, 0);
        }
        return lines.join('\\n') + '\\n';
    }

    /**
     * 盘点。owner 区分自动与手动（2026-11-10 批 3 第 18 项）：
     * 自动盘点由消息事件触发、手动由按钮触发，两者抢同一把锁。
     * 令牌不同，自动那次跑完就不会把手动那次的提示条收掉。
     * 默认 giveup:true 让「放弃等待」按钮照旧可用。
     */
    async function runInventory(owner) {
        const event = getCurrentEvent();
        if (!event) throw new Error('当前没有进行中的事件');
        if (event.status !== 'active') throw new Error('该事件已结束');
        const inventoryOwner = owner || 'inv';


        setBusy(true, false, '生成中', inventoryOwner);
        // 2026-12-08 完工自查补上：盘点本身没有检查点，但它调 gatherContext，
        // 而那里有「读取世界书之前」等三处检查点。上一轮点过放弃、信号没清，
        // 盘点走到 gatherContext 就会抛「已放弃等待：读取世界书之前」——看起来像盘点自己坏了。
        beginAbortableFlow();
        try {
            startProgress('正在盘点事件状态', 'status-event');
            step('准备提示词');
            beginWorldBookSession();
            const parts = await gatherContext(event, { eventName: event && event.name, promptHint: (event && event.prefs && event.prefs.promptHint) || '', goal: (event && event.prefs && event.prefs.goal) || '' });
            const systemPrompt = buildInventorySystemPrompt();
            const prompt = buildInventoryPrompt(parts, event);
            const raw = await callModel(systemPrompt, prompt);
            step('解析盘点结果');
            const { structured, raw: rawText } = parseInventory(raw);
            step(structured ? '结构化结果解析成功' : '未解析到结构化结果，仅保留文字报告');

            const round = (event.inventories || []).length + 1;
            const record = {
                at: new Date().toISOString(),
                round,
                raw: rawText,
                parsed: structured,
                committedToBook: false,
            };

            // 应用结构化结果
            if (structured) {
                const t = event.tracker;
                const mode = getSettings().tracker.mode;
                const vetoed = new Set(t.nodeVetoed || []);
                const triggered = new Set(t.triggeredNodes || []);
                // 半自动：把模型判出的节点收进「待确认」暂存，不直接改 tracker
                const pending = new Set();

                for (const n of (Array.isArray(structured.triggeredNodes) ? structured.triggeredNodes : [])) {
                    const num = Number(n);
                    if (!Number.isFinite(num)) continue;
                    if (vetoed.has(num)) continue;
                    if (mode === 'manual') continue;
                    if (mode === 'semi') {
                        if (!triggered.has(num)) pending.add(num);
                        continue;
                    }
                    if (!triggered.has(num)) {
                        triggered.add(num);
                        t.autoCommitted.push({ node: num, at: record.at, round });
                    }
                }
                if (mode === 'semi') {
                    // 只保留本轮的建议，上一轮没处理的自然被覆盖
                    t.pendingNodes = Array.from(pending).sort((a, b) => a - b);
                    record.suggestedNodes = t.pendingNodes.slice();
                    log(`半自动：模型建议计入 ${t.pendingNodes.length ? t.pendingNodes.join('、') : '无'}，等待确认`);
                }
                if (mode === 'auto') {
                    t.triggeredNodes = Array.from(triggered).sort((a, b) => a - b);
                }
                // 战斗目标 / 阶段：模型回 triggeredProgress（字符串 key），
                // 只认盘点页真实存在的 key，防止模型编一个不存在的条目进来把进度弄脏
                if (Array.isArray(structured.triggeredProgress) && structured.triggeredProgress.length) {
                    const valid = new Set(progressItemsOf(event.outline).items.map(it => it.key));
                    if (mode !== 'manual') {
                        const done = new Set(t.progress || []);
                        for (const k of structured.triggeredProgress) {
                            const key = String(k || '').trim();
                            if (!valid.has(key)) continue;
                            if (mode === 'semi') {
                                // 半自动下不直接改，留到确认——这里先记进本轮建议
                                if (!record.suggestedProgress) record.suggestedProgress = [];
                                if (!done.has(key)) record.suggestedProgress.push(key);
                                continue;
                            }
                            if (!done.has(key)) {
                                done.add(key);
                                t.autoCommitted.push({ progress: key, at: record.at, round });
                            }
                        }
                        if (mode === 'auto') t.progress = Array.from(done).sort();
                        if (mode === 'semi') {
                            log(`半自动：模型建议计入 ${record.suggestedProgress.length} 个进度条目，等待确认`);
                        }
                    }
                }
                if (Array.isArray(structured.refutedMisleads) && mode === 'auto') {
                    const set = new Set(t.refutedMisleads || []);
                    for (const r of structured.refutedMisleads) set.add(String(r));
                    t.refutedMisleads = Array.from(set);
                }
                if (Array.isArray(structured.offPathBranches) && mode === 'auto') {
                    t.offPathBranches = structured.offPathBranches.filter(o => o && o.desc);
                }
            }

            event.inventories = event.inventories || [];
            event.inventories.push(record);

            // 覆盖更新世界书同一条
            event.entryVersion = (event.entryVersion || 1) + 1;
            const content = buildEntryContent(event, round);
            const res = await upsertEventEntry(
                event.worldBook,
                content,
                `${ENTRY_PREFIX}${event.name}｜chatId=${event.chatId}`,
                event.entryUid,
                event,
            );
            if (String(event.entryUid) !== String(res.uid)) {
                // 位置被纠正过，同步回事件卡，避免下次又按原编号找
                event.entryUid = res.uid;
            }
            // 2026-11-10 修（评审 P1-9）：上面那条只在位置变了时才更新，
            // 而盘点这条路的记录常常本来就是空的——书里明明有对应条目，扩展却始终不知道它是自己的。
            // 这里补一句无条件记回来，保证写入成功后一定有账。
            if (res && res.uid != null) event.entryUid = res.uid;
            // 盘点成功即把计数基线挪到当前楼层，下一轮从零开始累计。
            // 基线要连模式一起记，否则用户切换转述后这个基线就按错口径算了
            event.floorBase = countFloors();
            event.floorBaseNarration = !!getSettings().memory.narrationMode;

            saveMeta();
            // 同采用：盘点也改了世界书，面板那份数据已经旧了（2026-11-04）
            toast('盘点已写回世界书。要查看或手动编辑世界书，请先刷新页面（F5），否则改的是旧数据，会把这批内容盖掉', { ms: 9000 });
            return { record, event };
        } catch (e) {
            failProgress(e && e.message || String(e));
            throw e;
        } finally {
            setBusy(false, true, null, inventoryOwner);
        }
    }

    /**
     * 收尾时清理指向已删除条目的旧记录（2026-11-10，批 1 遗留问题二）。
     *
     * 背景：uid 607 同时被三个事件记着——废弃旧链时只废弃了第三个节点，
     * 前两个还是 active、entryUid 都写 607，而那个编号已经写进新链第一个节点的内容。
     * 现在虽然「认不出来就按新增」不会覆盖别人，但脏记录留着迟早误导人，
     * 也会让 healEntryUids 反复去校正一个本来就不该存在的指向。
     *
     * 清理范围只收窄到有把握的那部分，宁可漏清也不误清：
     *   - 同一本书、同一对话下，同一条链的兄弟节点；以及状态已不是 draft/active 的历史卡片；
     *   - 且它们的 entryUid 与刚被删掉的那个编号相同（deletedUid 传 null 时只清链上未知归属的记录）。
     * 别的链、别的对话一概不碰。
     */
    function clearSiblingEntryRefs(meta, closedEvent, deletedUid) {
        if (!meta || !meta.events || !closedEvent) return 0;
        const hasUid = deletedUid != null;
        const chainId = closedEvent.chain && closedEvent.chain.id ? String(closedEvent.chain.id) : '';
        let cleared = 0;
        for (const ev of Object.values(meta.events)) {
            if (!ev || ev === closedEvent) continue;
            if (ev.entryUid == null) continue;
            if (hasUid && String(ev.entryUid) !== String(deletedUid)) continue;
            if (String(ev.worldBook || '') !== String(closedEvent.worldBook || '')) continue;
            if (String(ev.chatId || '') !== String(closedEvent.chatId || '')) continue;
            const sameChain = chainId && ev.chain && ev.chain.id && String(ev.chain.id) === chainId;
            const isHistorical = ev.status !== 'draft' && ev.status !== 'active';
            if (!sameChain && !isHistorical) continue;
            warn(`清掉事件「${ev.name}」指向 uid=${ev.entryUid} 的旧记录（${sameChain ? '同一链' : '历史卡片'}，该条目已不属于它）`);
            ev.entryUid = null;
            cleared++;
        }
        return cleared;
    }

    async function closeEvent(abandoned) {
        const event = getCurrentEvent();
        if (!event) throw new Error('当前没有事件');
        // 废弃/完结是纯本地操作：删世界书条目、改状态、清历史，不碰模型
        setBusy(true, false, abandoned ? '正在废弃事件并清理世界书条目…' : '正在完结事件并清理世界书条目…', 'close');
        try {
            let deletedUid = null;
            if (event.entryUid != null || event.worldBook) {
                // 位置现查，不用 event.entryUid —— 世界书可能被重排过
                const book = event.worldBook || pickWriteWorldBook().book;
                if (book) {
                    // 真正被删掉的是 findEventEntryUid 现查到的那个编号，不一定等于 event.entryUid
                    const before = findEventEntryUid(await readWorldBook(book), event);
                    const res = await deleteEventEntryForEvent(book, event);
                    if (res && res.deleted) deletedUid = before != null ? before : event.entryUid;
                }
                event.entryUid = null;
            }
            event.status = abandoned ? 'abandoned' : 'completed';
            event.closedAt = new Date().toISOString();
            const meta = getMeta();
            meta.currentEventId = null;
            // 2026-11-10 修（批 1 遗留问题二：uid 607 三个事件都声称属于自己）：
            // 废弃/完结只清掉当前这一个事件的 entryUid，链上其它还挂着同一个编号的兄弟节点没动，
            // 那个编号后来被新链第一个节点写进去了，旧节点就指着一个已经属于别人的条目。
            // 今天靠「认不出来就按新增」不覆盖，但脏记录悬着迟早出事。
            // 所以收尾时把世界书里所有它的残留一并清掉：同一本书、同一对话、同一链的兄弟节点，
            // 以及状态已不是 draft/active 的历史卡片。
            const cleared = clearSiblingEntryRefs(meta, event, deletedUid);
            if (cleared) log(`收尾时清掉 ${cleared} 条指向已删除条目的旧记录（同一链或同书同对话的历史卡片）`);
            await applyRetention(meta);
            // 2026-12-04 改：键换成了事件名，这里不能按事件 id 删（删不到东西，白忙）。
            // 事件完结/废弃后它的号留在表里也没事——以后再开同名事件、参数一样的话，
            // 按「参数没变就复用」的规则本来就该接着用这个号。只清掉内存里这份。
            S.openCodeSession = '';
            saveMeta();
            log(`事件「${event.name}」已${abandoned ? '废弃' : '完结'}，世界书条目已清理，事件卡转历史`);
            // 2026-11-27 需求 4.34：完结即接续——找同链 pos + 1 的节点，写它的条目并设为当前。
            // 没有下一节就把当前事件留空，这条链到此结束。
            const next = chainNextNode(meta, event);
            // 2026-12-04（危晓定稿）：链的号记在链名底下，链名可以从事件身上取。
            // 接上下一节就继续用这条链的号；没有下一节时不再销毁——参数不变的以后重做还要用它。
            try {
                const nm = String((event.chain && event.chain.name) || (next && next.chain && next.chain.name) || '').trim();
                S.openCodeSession = nm ? peekSessionForRun('chain', nm) : '';
            } catch (e) {
                S.openCodeSession = '';
            }
            if (next) {
                if (String(next.status) === 'queued') {
                    try {
                        await startQueuedEvent(next, meta);
                        toast(`已接续到第 ${next.chain.pos} 节「${next.name}」`);
                    } catch (e) {
                        // C5②：写不进去就停在这儿，当前事件保持为空，留一个重试入口
                        meta.chainResume = {
                            chainId: String((event.chain && event.chain.id) || ''),
                            pos: Number(next.chain.pos) || 0,
                            name: next.name,
                        };
                        saveMeta();
                        error(`接续第 ${next.chain.pos} 节「${next.name}」失败：`, e);
                        toast('下一节没写进世界书：' + ((e && e.message) || e)
                            + '\n到「盘点」页点「接续下一节」可以重试', { bad: true, ms: 9000 });
                    }
                } else if (String(next.status) === 'active' && next.entryUid == null) {
                    try {
                        await startQueuedEvent(next, meta);
                    // 2026-11-27 复查补：老数据里偶见「进行中但没记条目」的节点。
                    // 原来这里谁都不匹配，静默停在当前为空，用户看不出发生了什么。按排队节点处理。
                        toast(`已接续到第 ${next.chain.pos} 节「${next.name}」`);
                    } catch (e) {
                        meta.chainResume = {
                            chainId: String((event.chain && event.chain.id) || ''),
                            pos: Number(next.chain.pos) || 0,
                            name: next.name,
                        };
                        saveMeta();
                        error(`接续第 ${next.chain.pos} 节「${next.name}」失败：`, e);
                        toast('下一节没写进世界书：' + ((e && e.message) || e)
                            + '\n到「盘点」页点「接续下一节」可以重试', { bad: true, ms: 9000 });
                    }
                } else if (String(next.status) === 'active' && next.entryUid != null) {
                    // 存量数据：后面那一节老口径下早就写进书里了，直接接过去，不重复写
                    next.floorBase = countFloors();
                    next.floorBaseNarration = !!getSettings().memory.narrationMode;
                    meta.currentEventId = next.id;
                    saveMeta();
                    log(`已接续到存量节点「${next.name}」（条目本来就在，未重写）`);
                    toast(`已接续到第 ${next.chain.pos} 节「${next.name}」`);
                }
            }
            return event;
        } finally {
            setBusy(false, null, null, 'close');
        }
    }

    /** 按保留数量清理历史事件卡 */
    async function applyRetention(meta) {
        const s = getSettings();
        const all = Object.values(meta.events || {});
        const pick = (status) => all
            .filter(e => e.status === status)
            .sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || '')));

        const done = pick('completed');
        const limitDone = Math.max(1, Number(s.retention.completed) || 20);
        const dropDone = done.slice(limitDone);
        for (const e of dropDone) { delete meta.events[e.id]; }
        if (dropDone.length) log(`历史保留：完结事件超上限 ${limitDone}，清理了 ${dropDone.length} 条最旧的：${dropDone.map(e => e.name).join('、')}`);

        const ab = pick('abandoned');
        const limitAb = Math.max(1, Number(s.retention.abandoned) || 3);
        const dropAb = ab.slice(limitAb);
        for (const e of dropAb) { delete meta.events[e.id]; }
        if (dropAb.length) log(`历史保留：废弃事件超上限 ${limitAb}，清理了 ${dropAb.length} 条最旧的：${dropAb.map(e => e.name).join('、')}`);

        // 条目已丢失（2026-11-27 需求 §4.33 / P12①）：与废弃同档，用同一个上限。
        // 「已被后续取代」那类不在这里——它的条目还在世界书里，卡片一删就再没有凭据能认回来（P15②）。
        const orph = all
            .filter(e => e.status === 'orphaned')
            .sort((a, b) => String(b.reconciledAt || b.closedAt || '').localeCompare(String(a.reconciledAt || a.closedAt || '')));
        const limitOrph = Math.max(1, Number(s.retention.abandoned) || 3);
        const dropOrph = orph.slice(limitOrph);
        for (const e of dropOrph) { delete meta.events[e.id]; }
        if (dropOrph.length) log(`历史保留：条目已丢失超上限 ${limitOrph}，清理了 ${dropOrph.length} 条最旧的：${dropOrph.map(e => e.name).join('、')}`);
        // 2026-12-04 改：会话号现在按事件名记，删卡片不再连带删号（上面三处已不再调）。
        // 保留 pruneSessionMaps 这一声是为了将来换回按存档对象清孤儿时的单一入口，目前它不删东西。
    }

    /**
     * 同一条链上是否已经有更靠后、且已经轮到后面的节点（2026-11-27，讨论稿 P8②）。
     *
     * 2026-11-27 需求 4.34 收窄：光「后面节点被采用过」不算接替——采用链时其余节点是排队中，
     * 那不是「已经翻到后面」，而是「还没轮到」。所以这里要三个条件同时成立：
     *   ① 这一节真的演过（有盘点记录；宁可漏判也不误判）；
     *   ② 同一链上存在 pos 更大的节点；
     *   ③ 那个节点已经轮到（进行中 / 已终结），不是待选、也不是排队中。
     */
    function chainHasLaterAdopted(ev, events) {
        if (!ev || !Array.isArray(ev.inventories) || !ev.inventories.length) return false;
        const cid = ev.chain && ev.chain.id ? String(ev.chain.id) : '';
        if (!cid) return false;
        const pos = Number(ev.chain && ev.chain.pos) || 0;
        for (const other of Object.values(events || {})) {
            if (!other || other === ev) continue;
            if (!other.chain || String(other.chain.id || '') !== cid) continue;
            if (!(Number(other.chain.pos) > pos)) continue;
            const st = String(other.status || '');
            if (st === 'draft' || st === 'queued') continue;
            return true;
        }
        return false;
    }

    /**
     * 同一条链上紧邻的下一节（2026-11-27 需求 4.34）。接续只认 pos + 1，不做跳节。
     */
    function chainNextNode(meta, ev) {
        if (!meta || !meta.events || !ev || !ev.chain || !ev.chain.id) return null;
        const want = (Number(ev.chain.pos) || 0) + 1;
        for (const other of Object.values(meta.events)) {
            if (!other || other === ev) continue;
            if (!other.chain || String(other.chain.id || '') !== String(ev.chain.id)) continue;
            if (Number(other.chain.pos) !== want) continue;
            return other;
        }
        return null;
    }

    /**
     * 把一节「排队中」的节点变成正在演的那一节（2026-11-27 需求 4.34）。
     * 先写条目、写成功才改状态与当前指针——写失败就整节保持排队，
     * 界面留一个重试入口（C5②：保持在原节点、允许重试）。
     */
    async function startQueuedEvent(ev, meta) {
        const m = meta || getMeta();
        if (!ev) throw new Error('没有要接续的节点');
        const book = ev.worldBook || pickWriteWorldBook().book;
        if (!book) throw new Error('没有可写的世界书');
        const res = await upsertEventEntry(
            book,
            buildEntryContent(ev, 0, 'active'),
            `${ENTRY_PREFIX}${ev.name}｜chatId=${ev.chatId}`,
            ev.entryUid,
            ev,
        );
        ev.entryUid = res.uid;
        ev.status = 'active';
        ev.floorBase = countFloors();
        ev.floorBaseNarration = !!getSettings().memory.narrationMode;
        m.currentEventId = ev.id;
        m.chainResume = null;
        saveMeta();
        log(`已接续「${ev.name}」，世界书条目 uid=${res.uid}`);
        return ev;
    }

    /** 重试接续上一节没写成功的节点（2026-11-27 需求 4.34 / C5②） */
    async function resumeChainEvent() {
        const meta = getMeta();
        const r = meta && meta.chainResume;
        if (!r) throw new Error('没有待接续的节点');
        // 2026-11-27 复查补：手动重试之前先确认没有别的事件正在演，
        // 否则这一下会把当前指针从别人手里抢走。
        const cur = getCurrentEvent();
        if (cur) throw new Error(`「${cur.name}」还在进行中，请先完结或废弃它再接续`);
        const ev = Object.values(meta.events).find(e =>
            e && e.chain && String(e.chain.id || '') === String(r.chainId) && Number(e.chain.pos) === Number(r.pos));
        if (!ev) throw new Error('待接续的节点找不到了');
        return startQueuedEvent(ev, meta);
    }

    /**
     * 事件条目对账（2026-11-27，需求 §4.33）。
     *
     * 只处理「待选 / 进行中」两类卡：历史卡不参与，从没写过条目（没有世界书）的也不参与。
     * 判据只有一条——findEventEntryUid 认不认得出条目：
     *   · 认不出   → 条目已不在，标「条目已丢失」（orphaned）
     *   · 认得出，但这条链上已经有更靠后的节点被采用 → 条目还在、只是被取代（superseded）
     *   · 认得出、编号变了 → 顺手纠正（与开面板时的 healEntryUids 同一件事）
     *
     * apply=false 是报告阶段：只读，不写任何东西（P2①/P3）。
     * 扫描前先作废世界书缓存——用户可能刚在世界书面板里删过条目，
     * 缓存里还是删除前的快照，不作废就等于拿着旧账对账（讨论稿 §1.6 / P9①）。
     */
    /**
     * 读世界书带超时（2026-11-27 真机）：点「对账」后按钮一直灰着、报告不出。
     * 原因是一次 /api/worldinfo/get 挂住就一直等下去，而按钮的忙碌态在等它返回。
     * 这里给每次读取封顶 8 秒，超时按「读不到」处理——报告照出，卡片这次不判定。
     */

    async function reconcileEventEntries(apply) {
        const meta = getMeta();
        const report = { scanned: 0, lost: [], superseded: [], drifted: [], unreadable: [], applied: 0, currentCleared: '', counts: null, book: null };
        if (!meta || !meta.events) return report;
        // 账面上有多少张卡、各自为什么不参与——报告要说清楚，
        // 否则「没有可对账的事件卡」看起来像功能没生效（2026-11-27 真机第一次点就是这感觉）
        const allEv = Object.values(meta.events).filter(Boolean);
        report.counts = {
            total: allEv.length,
            active: allEv.filter(e => e.status === 'active').length,
            draftNoEntry: allEv.filter(e => e.status === 'draft' && e.entryUid == null).length,
            draftWithEntry: allEv.filter(e => e.status === 'draft' && e.entryUid != null).length,
            queued: allEv.filter(e => e.status === 'queued').length,
            history: allEv.filter(e => e.status !== 'active' && e.status !== 'draft' && e.status !== 'queued').length,
            noBook: allEv.filter(e => (e.status === 'active' || e.status === 'draft') && !e.worldBook).length,
        };
        clearWorldBookCache();
        const list = Object.values(meta.events).filter(ev =>
            ev && ev.worldBook
            // 待选卡还没写过条目，entryUid 恒为空；按「找不到就是丢了」会把每一张待选都标成丢失。
            // 所以待选只在对账时已经有编号的情况才参与（正常不会出现），进行中一律参与。
            && (ev.status === 'active' || (ev.status === 'draft' && ev.entryUid != null)));
        report.scanned = list.length;

        // 一本书读一次；读不到的跳过整本，不按「找不到条目」处理——
        // 换绑到别的书、书被改名或删掉都会走到这里，误判等于一次抖动把所有卡标成丢失。
        // 2026-11-27 复查：原来这里和三处各读一次，其中「世界书概况」那次还没走超时，
        // 请求一挂住照样卡住按钮；改成统一走这一个入口，带超时、同一本书只读一次。
        const dataByBook = {};
        const readBookOnce = async (bookName) => {
            const key = String(bookName);
            if (Object.prototype.hasOwnProperty.call(dataByBook, key)) return dataByBook[key];
            try {
                dataByBook[key] = await readWorldBookWithTimeout(key, 8000);
            } catch (e) {
                dataByBook[key] = null;
                if (report.unreadable.indexOf(key) < 0) report.unreadable.push(key);
                warn(`对账：读取世界书「${key}」失败，这本书里的事件本次跳过`, e);
            }
            return dataByBook[key];
        };

        // 世界书概况（原「自检世界书」）：先算，空报告也照样有这一段。
        // shujuku 导出条数不再报——那个数字设置页别处已经有（2026-11-27 危晓定）。
        const targetBook = (getCurrentEvent() || {}).worldBook || (pickWriteWorldBook() || {}).book || '';
        if (targetBook) {
            const data = await readBookOnce(targetBook);
            if (data) {
                const entries = Object.values((data && data.entries) || {});
                report.book = {
                    name: String(targetBook),
                    total: entries.length,
                    mine: entries.filter(e => String((e && e.comment) || '').startsWith(ENTRY_PREFIX)).length,
                };
            }
        }

        if (!list.length) return report;
        for (const ev of list) await readBookOnce(ev.worldBook);

        const nowIso = new Date().toISOString();
        for (const ev of list) {
            const data = dataByBook[String(ev.worldBook)];
            if (!data) continue;
            const found = findEventEntryUid(data, ev);
            if (found == null) {
                report.lost.push(ev);
                if (!apply) continue;
                // P13②：丢失前记的编号另存一份，原字段清空——
                // 留在 entryUid 上迟早被收尾逻辑当成脏引用抹掉，回溯就断了
                ev.lostUid = ev.entryUid == null ? null : ev.entryUid;
                ev.entryUid = null;
                ev.status = 'orphaned';
                ev.reconciledAt = nowIso;
                // P10①：被标丢失的正好是当前事件时，指针一起清掉，否则采用新事件会被守卫拦住
                if (String(meta.currentEventId || '') === String(ev.id)) {
                    meta.currentEventId = null;
                    report.currentCleared = ev.name;
                }
                report.applied++;
                continue;
            }
            if (String(found) !== String(ev.entryUid)) {
                report.drifted.push(ev);
                if (apply) { ev.entryUid = found; report.applied++; }
            }
            if (chainHasLaterAdopted(ev, meta.events)) {
                report.superseded.push(ev);
                if (apply) {
                    ev.status = 'superseded';
                    ev.reconciledAt = nowIso;
                    // 2026-11-27 复查补：被取代的卡如果正好是当前事件，指针一样要清——
                    // 否则当前事件指着一张已被取代的卡，采用新事件会被「还在进行中」拦住。
                    if (String(meta.currentEventId || '') === String(ev.id)) {
                        meta.currentEventId = null;
                        report.currentCleared = ev.name;
                    }
                    report.applied++;
                }
            }
        }

        if (apply && report.applied) {
            await applyRetention(meta);
            saveMeta();
            log(`对账已落状态：条目已丢失 ${report.lost.length} 条、已被后续取代 ${report.superseded.length} 条、`
                + `编号纠正 ${report.drifted.length} 条`
                + (report.currentCleared ? `；当前事件「${report.currentCleared}」的指针已清空` : ''));
        }
        return report;
    }

        /**
     * 清掉「已被后续取代」那些事件留在世界书里的条目（2026-11-27 追加，危晓授权）。
     *
     * 为什么需要：对账只标卡不动书（P5①），而被取代的事件条目是常驻条目，
     * 留在书里就会一直往主对话塞旧状态；完结/废弃又只作用于当前事件，历史卡没有别的删法。
     * 所以单独给一个动作，由用户明确点一次才删。
     *
     * 删除走原有路径 deleteEventEntryForEvent：位置现查、注释前缀与名字/对话名三重核对，
     * 认不出或者不是本扩展写的条目一律拒绝，不会误删别人的东西。
     * 删成功后只把卡片上的编号清空，状态仍是「已被后续取代」，卡片留在历史里（P15②：这类卡不清理）。
     */
    async function clearSupersededEntries() {
        const meta = getMeta();
        const out = { total: 0, cleared: [], gone: [], failed: [] };
        if (!meta || !meta.events) return out;
        const list = Object.values(meta.events).filter(ev =>
            ev && ev.status === 'superseded' && ev.worldBook && ev.entryUid != null);
        out.total = list.length;
        if (!list.length) return out;
        // 删除要按世界书的当前状态找位置，缓存里可能是旧的快照
        clearWorldBookCache();
        const nowIso = new Date().toISOString();
        for (const ev of list) {
            try {
                const res = await deleteEventEntryForEvent(ev.worldBook, ev);
                if (res && res.deleted) out.cleared.push(ev);
                else out.gone.push(ev);
                ev.entryUid = null;
                ev.entryClearedAt = nowIso;
            } catch (e) {
                out.failed.push(ev);
                warn(`清除异常条目：「${ev.name}」的条目删除失败`, e);
            }
        }
        if (out.cleared.length || out.gone.length) saveMeta();
        if (out.cleared.length) log(`清除异常条目：已删除 ${out.cleared.length} 条已被取代事件的条目：${out.cleared.map(e => e.name).join('、')}`);
        if (out.gone.length) log(`清除异常条目：${out.gone.length} 条事件的条目原本已不存在，仅清空卡片上的编号：${out.gone.map(e => e.name).join('、')}`);
        if (out.failed.length) error(`清除异常条目：${out.failed.length} 条删除失败，卡片编号保持不变：${out.failed.map(e => e.name).join('、')}`);
        return out;
    }

    /**
     * 进度条目：把一个大纲里「能逐项计入的东西」统一成一张清单。
     *
     * 为什么需要（2026-11-06）：文档要求盘点页按类型渲染进度条目。
     * 原来只有案件能追踪——渲染入口是 innerNodesOf + if(nodes.length)，
     * 战斗没有节点、多段事件也没有节点，这两个类型从采用那一刻起就勾不了。
     *
     * 设计口径（危晓 2026-11-06 定）：新增一套平行字段 tracker.progress，
     * key 用字符串，不去动旧的 triggeredNodes 数字数组。
     * 旧案件事件完全不受影响，回滚只需停用这批 key。
     *
     * 返回 [{key, label, detail}]：
     * - 案件：节点，key 沿用 node:<编号>，实际仍读写 triggeredNodes（为了不迁移旧数据）
     * - 战斗：目标，key 为 obj:<序号>，读写 tracker.progress
     * - 多段：阶段，key 为 stage:<序号>，读写 tracker.progress
     *
     * M5（2026-11-06）：取哪一套由骨架的 progress 声明决定，不再靠现场探测。
     * 有声明就只认那一个字段——战斗没写目标就是没有进度，不退回读它的节点，
     * 否则会把「大纲缺目标」这个缺陷掩盖成「进度正常但为空」。
     * 没声明（无骨架的类型、或 event_type 读不出主类型）保留原来的顺序探测，
     * 因为那部分类型还没有骨架，探测是当前唯一能给出进度的办法。
     */
    /**
     * 进度条目的通用字符串规整。
     * 这两个小工具原先写成 progressItemsOf 里 `if (decl)` 块内的 const，
     * 但「没有声明时按 objectives / phases 兜底探测」的那几段在同一个函数体内、块外，
     * 那里也调 str()，走到兜底路径（自定义类型、类型读不出来）就抛 ReferenceError。
     * 提到函数外，两条路径共用一份；块内保留 `const str = progressStr;` 两个别名。
     */


    /**
     * 进度单位的字段读法：每种进度字段的条目标签怎么取、详情怎么拼。
     * 放在 progressItemsOf 外面——它是纯查表，跟具体大纲无关，也没用到闭包里的任何变量；
     * 单独成函数以后，测试能直接把它抓进沙箱，不用连带整个 progressItemsOf。
     */

    /** 读一组已完成进度 key（2026-11-06 M5 前置：战斗目标 / 阶段用这套） */
    function getProgressSet(event) {
        return new Set((event && event.tracker && event.tracker.progress) || []);
    }

    /**
     * 切换一个进度条目的完成状态。
     * 案件的节点仍走 toggleNode（它还要维护 vetoed / pending 两套旧字段），
     * 战斗目标与阶段没有那套机制，只记一个 key 的有无。
     */
    function toggleProgress(key) {
        const event = getCurrentEvent();
        if (!event) return;
        if (!event.tracker) event.tracker = {};
        const done = getProgressSet(event);
        if (done.has(key)) done.delete(key);
        else done.add(key);
        event.tracker.progress = Array.from(done).sort();
        log(`手动${done.has(key) ? '计入' : '撤销'}进度 ${key}（当前已完成 ${event.tracker.progress.length} 项）`);
        saveMeta();
    }

    function toggleNode(nodeId) {
        const event = getCurrentEvent();
        if (!event) return;
        const triggered = new Set(event.tracker.triggeredNodes || []);
        const vetoed = new Set(event.tracker.nodeVetoed || []);
        const pending = new Set(event.tracker.pendingNodes || []);
        const id = Number(nodeId);
        if (triggered.has(id)) {
            triggered.delete(id);
            vetoed.add(id);
        } else {
            triggered.add(id);
            vetoed.delete(id);
        }
        // 不管勾还是撤，这个节点都不再算「待确认」
        pending.delete(id);
        event.tracker.triggeredNodes = Array.from(triggered).sort((a, b) => a - b);
        event.tracker.nodeVetoed = Array.from(vetoed).sort((a, b) => a - b);
        event.tracker.pendingNodes = Array.from(pending).sort((a, b) => a - b);
        log(`手动${triggered.has(id) ? '计入' : '撤销'}节点 ${id}（当前已触发 ${event.tracker.triggeredNodes.length} 个）`);
        saveMeta();
        // 撤勾的后果不直观：自动盘点以后也不会再勾它。这里说清楚，并给出恢复入口
        if (!triggered.has(id)) {
            toast(`已撤销节点 ${id}：自动盘点将不再勾选该节点。如需恢复，请到盘点页点击「恢复自动勾选」`, { bad: true });
        }
    }

    /**
     * 恢复被否定的节点（2026-11-02）。
     * 撤勾这件事有两种来源，不能一把清：直接清掉否决的话，
     * 模型会连你亲手里撤掉的、已经确认过的节点也重新勾上。所以分开处理：
     *   1. 自动勾选后又手撤的：从自动记录里摘掉，节点交回模型重新判断；
     *   2. 纯人工否决的：清掉否决标记即可。
     */
    function restoreVetoedNodes() {
        const event = getCurrentEvent();
        if (!event) return 0;
        const t = event.tracker || {};
        const vetoed = (t.nodeVetoed || []).slice();
        if (!vetoed.length) return 0;
        const auto = (t.autoCommitted || []).slice();
        const hitAuto = auto.filter(a => vetoed.includes(a.node)).map(a => a.node);
        let n = 0;
        if (hitAuto.length) {
            t.autoCommitted = auto.filter(a => !hitAuto.includes(a.node));
            log(`已撤回 ${hitAuto.length} 个自动勾选并交回模型判断（${hitAuto.join('、')}）`);
            n += hitAuto.length;
        }
        const rest = vetoed.filter(id => !hitAuto.includes(id));
        if (rest.length) {
            n += rest.length;
            log(`已恢复 ${rest.length} 个被否决的节点，自动盘点会重新判断（${rest.join('、')}）`);
        }
        t.nodeVetoed = [];
        saveMeta();
        return n;
    }

    /** 半自动：确认一条模型建议 */
    function confirmPending(nodeId) {
        const event = getCurrentEvent();
        if (!event) return;
        const id = Number(nodeId);
        const pending = new Set(event.tracker.pendingNodes || []);
        if (!pending.has(id)) return;
        const triggered = new Set(event.tracker.triggeredNodes || []);
        const vetoed = new Set(event.tracker.nodeVetoed || []);
        triggered.add(id);
        vetoed.delete(id);
        pending.delete(id);
        event.tracker.triggeredNodes = Array.from(triggered).sort((a, b) => a - b);
        event.tracker.nodeVetoed = Array.from(vetoed).sort((a, b) => a - b);
        event.tracker.pendingNodes = Array.from(pending).sort((a, b) => a - b);
        event.tracker.autoCommitted.push({ node: id, at: new Date().toISOString(), round: (event.inventories || []).length, confirmed: true });
        log(`确认建议：节点 ${id} 已计入（剩余待确认 ${pending.size} 个）`);
        saveMeta();
    }

    /** 半自动：忽略一条模型建议 */
    function dismissPending(nodeId) {
        const event = getCurrentEvent();
        if (!event) return;
        const id = Number(nodeId);
        const pending = new Set(event.tracker.pendingNodes || []);
        if (!pending.has(id)) return;
        pending.delete(id);
        event.tracker.pendingNodes = Array.from(pending).sort((a, b) => a - b);
        log(`忽略建议：节点 ${id}（剩余待确认 ${pending.size} 个）`);
        saveMeta();
    }


import {
  buildStateCard,
  countFloors,
  gatherContext,
} from './assemble.js';
import {
  DRAFT_CAP_MAX,
  DRAFT_CAP_MIN,
  ENTRY_PREFIX,
  MAX_CHAIN_DRAFTS_DEFAULT,
  MAX_DRAFTS_DEFAULT,
  OUTLINE_PACK_BY_NAME,
  S,
  chainNodeCountOf,
  chainPosOf,
  chainUserEndings,
  checkAskedEndings,
  checkChainSkeleton,
  checkGainsFor,
  checkOutlineQuality,
  checkOutlineQualityFor,
  ctx,
  debug,
  ensureTracker,
  error,
  exitStateOf,
  fitChainNodeCount,
  gainsOf,
  getCurrentEvent,
  getMeta,
  getSettings,
  innerField,
  innerNodesOf,
  log,
  outlineInner,
  parseOutline,
  peekSessionForRun,
  prefsFingerprint,
  pruneSessionMaps,
  saveMeta,
  sessionForRun,
  settleArchivedLogs,
  specOfType,
  usableUserEndings,
  warn,
} from './base.js';
import {
  isBlankValue,
  keyText,
  labelOf,
  labelOfType,
  nodeId,
  nodeText,
  nodeTrigger,
  scalarText,
} from './format.js';
import {
  callModel,
  parseInventory,
} from './generate.js';
import {
  ARMOR_PREFILL,
  buildChainNodePrompt,
  buildChainSkeletonPrompt,
  buildChainSystemPrompt,
  buildInventoryPrompt,
  buildInventorySystemPrompt,
  buildOutlineContextText,
  buildOutlinePrompt,
  buildOutlineSystemPrompt,
  clearGenFormOnAdopt,
  mainTypeOfOutline,
  parseChainSkeleton,
  progressItemsOf,
  skeletonForType,
} from './prompts.js';
import {
  beginAbortableFlow,
  checkAbort,
  discardPendingEdit,
  failProgress,
  setBusy,
  startProgress,
  step,
  toast,
} from './utils.js';
import {
  beginWorldBookSession,
  clearWorldBookCache,
  deleteEventEntry,
  deleteEventEntryForEvent,
  findEventEntryUid,
  pickWriteWorldBook,
  readWorldBook,
  readWorldBookWithTimeout,
  upsertEventEntry,
} from '../data/worldbook.js';
import {
  applyTaskRefToPrefs,
} from '../modes/task.js';
export {
  EVENT_TYPE_LABEL,
  NODE_TYPE_LABEL,
  applyGoalLikelihood,
  applyRetention,
  buildChainSkeletonResult,
  buildEntryContent,
  buildSkeletonSampleYaml,
  chainHasLaterAdopted,
  chainNextNode,
  chainSessionId,
  checkOutlineRefs,
  checkOutlineShape,
  cleanupDraftViewState,
  clearSiblingEntryRefs,
  clearSupersededEntries,
  closeEvent,
  commitDraft,
  confirmPending,
  createChainNode,
  createChainSkeleton,
  createEvent,
  discardDraft,
  dismissPending,
  draftCap,
  enforceDraftLimits,
  genEventId,
  getProgressSet,
  innerSummaryText,
  makeMockDrafts,
  outlineToYaml,
  reconcileEventEntries,
  renderFieldBySpec,
  renderItem,
  renderOutlineText,
  restoreVetoedNodes,
  resumeChainEvent,
  runChain,
  runInventory,
  saveDraftEdit,
  startQueuedEvent,
  toggleNode,
  toggleProgress,
  withUserEndings,
};
