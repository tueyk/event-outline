    // ==================== 13. 场景模式（2026-12-11 需求 `20261211-1426`） ====================
    //
    // 场景是「描述世界、不约束主角」的生成模式，与单事件、事件链并列、互不依赖。
    // 本片段只做一条能跑通的最小链路：单场景 → 生成 → 待选 → 采用写书。
    // 场景链、模板、完整生命周期还没做，等这条跑通再往上加。
    //
    // 为什么另起一套而不改 createEvent / upsertEventEntry：
    //   事件那套里绑着十三种类型、结构包、节点收获，场景只需要七项要素，交集很少；
    //   硬套会把两套语义搅在一起。底层通道（callModel、gatherContext、parseSimpleYaml、
    //   世界书读写）照旧复用，只是在上层各走各的。

    /** 场景默认名称（用户没填时用任务诉求截一段） */
    function sceneDefaultName(task) {
        const req = String(taskFieldText(task && task.request) || '').trim();
        if (!req) return '未命名场景';
        return req.length > 20 ? req.slice(0, 20) + '…' : req;
    }

    /**
     * 把「用户勾了哪些小条、填了什么」整理成一份扁平清单。
     *
     * @param {object} picked 形如 { 'terrain.what': '' }，键在不在表示勾没勾；
     *                        列表型要素（`list: true`，如 object）另存为数组，不参与这套扁平键。
     * @returns {Array<{elKey,elLabel,item,text}>} 只含已勾选的小条，按 SCENE_ELEMENTS 顺序
     */
    function scenePickedList(picked) {
        const p = (picked && typeof picked === 'object') ? picked : {};
        const out = [];
        for (const el of SCENE_ELEMENTS) {
            if (el.list) continue;   // 列表型要素由 sceneObjectList 单独处理
            for (const it of el.items) {
                const k = el.key + '.' + it.key;
                if (!Object.prototype.hasOwnProperty.call(p, k)) continue;
                out.push({
                    elKey: el.key, elLabel: el.label, item: it,
                    text: String(p[k] == null ? '' : p[k]).trim(),
                });
            }
        }
        return out;
    }

    /**
     * 取某个列表型要素的条目数组。
     *
     * 存储形如 `picked.npc = [{ id, who, know, react }, …]`、
     * `picked.monster = [{ id, who, haunt, attack, retreat, fight }, …]`。
     * 没有这个键表示一个都没加；空数组同义。最少 0 个、不设上限。
     *
     * @param {object} picked
     * @param {string} elKey 要素键（'npc' / 'monster'）
     */
    function sceneListOf(picked, elKey) {
        const p = (picked && typeof picked === 'object') ? picked : {};
        const arr = p[elKey];
        if (!Array.isArray(arr)) return [];
        return arr.filter(o => o && typeof o === 'object');
    }

    /** 兼容旧名：取「对象」列表（已拆成 npc 与 monster，这个只在旧路径上兜底） */
    function sceneObjectList(picked) {
        return sceneListOf(picked, 'npc');
    }

    /**
     * 检查「勾了却空着」的可选栏目。
     *
     * 2026-12-11（危晓定）：物件的「特别之处」是可选勾选的，勾上就是必填——
     * 勾了不填，说明用户本意要写却漏了，当场拦住比默默生成一份缺内容的好。
     *
     * @returns {string[]} 缺失项的中文描述，空数组表示没问题
     */
    function sceneOptionalBlank(picked) {
        const out = [];
        for (const el of SCENE_ELEMENTS) {
            if (!el.list) continue;
            const arr = sceneListOf(picked, el.key);
            arr.forEach((row, i) => {
                const ons = (row && row.__on) || {};
                const titleIt = el.items.find(it => it.title) || el.items[0];
                const who = String((row && row[titleIt.key]) || '').trim() || ('第 ' + (i + 1) + ' 个');
                for (const it of el.items) {
                    if (it.optional !== true) continue;
                    if (ons[it.key] !== true) continue;
                    if (!String(row[it.key] || '').trim()) {
                        out.push(el.label + '「' + who + '」的' + it.label);
                    }
                }
            });
        }
        return out;
    }

    /**
     * 列表条目的显示名：优先取 `who` 那一栏（要素里标了 title: true 的就是它），
     * 没填就用序号。用来做折叠块标题，免得一堆「第 1 个 / 第 2 个」分不清谁是谁。
     */
    function sceneObjectTitle(obj, idx, elDef) {
        // 标题取该要素里标了 title 的那一栏（NPC/怪物是 who，物件是 what）。
        // 2026-12-11 修：原先写死读 obj.who，物件没有 who，标题就退回「第 1 个」。
        const titleKey = (elDef && elDef.items)
            ? ((elDef.items.find(it => it.title) || elDef.items[0] || {}).key || 'who')
            : 'who';
        const who = String((obj && obj[titleKey]) || '').trim();
        if (!who) return '第 ' + (idx + 1) + ' 个';
        return who.length > 24 ? who.slice(0, 24) + '…' : who;
    }

    /** 已勾选的小条按要素分组：{ terrain: [ {item,text}, … ] } */
    function scenePickedByElement(picked) {
        const grouped = {};
        for (const row of scenePickedList(picked)) {
            (grouped[row.elKey] = grouped[row.elKey] || []).push(row);
        }
        return grouped;
    }

    /**
     * 已勾选的推进规则。
     *
     * 与要素小条同一套存储：键是 `rules.<ruleKey>`，值是该条用户填的文本。
     * 键在不在表示勾没勾。2026-12-11 起推进规则也可勾选、可填文本。
     */
    function scenePickedRules(picked) {
        const p = (picked && typeof picked === 'object') ? picked : {};
        const out = [];
        for (const f of SCENE_RULE_FIELDS) {
            const k = 'rules.' + f.key;
            if (!Object.prototype.hasOwnProperty.call(p, k)) continue;
            out.push({ ...f, text: String(p[k] == null ? '' : p[k]).trim() });
        }
        return out;
    }

    /**
     * 场景生成的 system prompt。
     *
     * 口径（需求 §2 与 §3）：
     *   · 只生成世界，不写主角该做什么——不写「应先」「需要」「必须去」这类安排
     *   · 只写勾选的那些项，没勾的整块不出现
     *   · 用户填了文本的，按原意展开，不得写反；没填的按要素说明自己写
     *   · 够这次用即可，不堆无关细节
     */
    function buildSceneSystemPrompt() {
        return [
            '你是跑团主持人的助手，负责把一处「场景」记述清楚，供后续撰写正文使用。',
            '',
            '本文件只描写世界本身的样貌：有哪些事物、可由谁接触、在何种条件下会发生何种变化。',
            '本文件**不安排主角**——不写主角先做什么、如何行动、应达成什么。',
            '主角的行动由玩家自行决定，此处只将世界如实呈现。',
            '',
            '输出必须为 YAML。除 YAML 外不输出任何说明文字，亦不加代码块标记以外的内容。',
            '只使用给定之键，不得自增；某项若无内容，则填写空字符串，不得虚构。',
            // 2026-12-11：原先这里没接生成需求，于是「用词以世界书里出现过的为准」那条默认规则
            // 在场景模式里根本没生效，模型自己造词（真机出现过「几串铜钱与一枚银币」）。
            // 单事件与链骨架两处都接了，场景不能漏。
            ...buildRequirementLines(),
        ].join('\n');
    }

    /**
     * 场景生成的 user prompt。
     *
     * @param {object} opts
     *   - name      场景名
     *   - task      任务块（八个字段），可为空
     *   - picked    勾选与文本
     *   - worldBook 世界书上下文
     *   - ctxText   楼层与纪要等上下文
     */
    function buildScenePrompt(opts) {
        const o = opts || {};
        const lines = [];

        lines.push('【要做的事】');
        lines.push('写一处场景：' + String(o.name || '未命名场景'));
        lines.push('');

        // 任务块：用户填的，原样给模型看。它是「这一场为何而来」，不是主角的行动指南。
        if (o.task && !taskIsBlank(o.task)) {
            lines.push('【任务（用户填写，原样采用）】');
            for (const f of TASK_FIELDS) {
                const v = taskFieldText(o.task[f.key]);
                if (v) lines.push('- ' + f.label + '：' + v);
            }
            lines.push('');
            lines.push('任务所记为「此事须办成什么」，非主角之行动步骤。'
                + '撰写场景时仅据此判断此处应有哪些事物，不得将其改写为主角当行之流程。');
            lines.push('');
        }

        // 要素：普通项按勾选的小条给；列表型（NPC、怪物）单独按条目给。
        const grouped = scenePickedByElement(o.picked);
        const lists = {};   // elKey → 该列表里的条目
        for (const el of SCENE_ELEMENTS) {
            if (!el.list) continue;
            const arr = sceneListOf(o.picked, el.key);
            if (arr.length) lists[el.key] = arr;
        }
        const elKeys = Object.keys(grouped).concat(Object.keys(lists));
        if (!elKeys.length) {
            lines.push('【须写之内容】');
            lines.push('（本次未勾选任何要素。仅需撰写一处最基本的场景描述，不得自行增补其他项。）');
            lines.push('');
        } else {
            lines.push('【须写之内容：仅限下列各项，其余一律不得出现】');
            lines.push('标注「已给定」者，系用户亲笔所写。撰写时以其所写为准，并补足为可被看见的具体描述：'
            + '数量、质地、位置、状态皆须写到眼前可辨的程度，措辞另行拟定。'
            + '其本意保持不变，详略由你补全。'
            + '用户写下「少量」「数具」「若干」一类含糊数目者，须据此推定一个具体件数。');
            lines.push('未标注者，依其后所附说明自行撰写。');
            for (const el of SCENE_ELEMENTS) {
                if (el.list) continue;   // 列表型由下面单独处理
                const rows = grouped[el.key];
                if (!rows || !rows.length) continue;
                lines.push('');
                lines.push('◆ ' + el.label);
                for (const row of rows) {
                    if (row.text) {
                        // 用户填了的：按原意展开，不得写反
                        lines.push('- ' + row.item.label + '（已给定）：' + row.text);
                    } else {
                        // 没填的：按要素说明由模型自己写
                        lines.push('- ' + row.item.label + '：' + row.item.hint);
                    }
                }
            }

            // ---- 列表型要素（NPC / 怪物 / 物件）----
            for (const el of SCENE_ELEMENTS) {
                if (!el.list) continue;
                const arr = lists[el.key];
                if (!arr || !arr.length) continue;
                lines.push('');
                lines.push('◆ ' + el.label + '（列表）');
                lines.push('  下面列出的，须按同样的顺序与条数写回；未列出者不得增补，也不得几个并作一段。');
                arr.forEach((obj, i) => {
                    const titleIt = el.items.find(it => it.title) || el.items[0];
                    // 2026-12-14：引用了已有角色时，名字取引用项，三格由引用档案提供
                    const refNames = (Array.isArray(obj.__refs) ? obj.__refs : [])
                        .map(r => String((r && r.name) || '')).filter(Boolean).join('、');
                    const who = String(obj[titleIt.key] || '').trim() || refNames || ('第 ' + (i + 1) + ' 个');
                    lines.push('  ' + who + '：');
                    if (refNames) {
                        // 2026-12-14 危晓：引用之后**不是**整条都不填了。
                        // 「所处位置」「正在做什么」「所知与所不知」写的是这一场戏里的情形，
                        // 档案里没有，该由用户填；没填的由模型按剧情补。
                        // 「是谁」与「反应规则」跟着档案走，这里不重复。
                        // 位置放在引用档案之前（档案另段给出），这一段的重点只有「在场情形」。
                        const REF_KEEP = ['where', 'doing', 'know'];
                        let any = false;
                        for (const it of el.items) {
                            if (REF_KEEP.indexOf(it.key) < 0) continue;
                            const v = String(obj[it.key] == null ? '' : obj[it.key]).trim();
                            any = true;
                            if (v) {
                                lines.push('    - ' + it.label + '（已给定）：' + v);
                            } else {
                                lines.push('    - ' + it.label + '：' + it.hint
                                    + '（未给定：依其身份与本场景处境作合理延伸，'
                                    + '须与其取向、状态相容，并与其在档案中的记载一致）');
                            }
                        }
                        if (any) {
                            lines.push('    - 是谁、反应规则：见下文「引用角色」一段，本处不另撰。');
                        }
                        return;
                    }
                    for (const it of el.items) {
                        // 标了 optional 的栏目：用户没勾就整条不出现，也不许模型自己补
                        const ons = (obj.__on) || {};
                        if (it.optional === true && ons[it.key] !== true) continue;
                        const v = String(obj[it.key] == null ? '' : obj[it.key]).trim();
                        if (v) {
                            lines.push('    - ' + it.label + '（已给定）：' + v);
                        } else {
                            lines.push('    - ' + it.label + '：' + it.hint);
                        }
                    }
                });
            }
            lines.push('');
            lines.push('未列出之项不得撰写，亦不必为充篇幅而补写「此处无某某」。');
            lines.push('');
        }

        // 推进规则：与七项要素同一套逻辑——勾了才写，填了按填的写。
        // 两项都不勾就整块不出现，模型也不该自己补。
        const rulePicked = scenePickedRules(o.picked);
        if (rulePicked.length) {
            lines.push('【推进规则】');
            lines.push('标注「已给定」者，系用户亲笔所写。撰写时以其所写为准，补足为可据以行动的具体描述，本意保持不变。');
            for (const r of rulePicked) {
                if (r.text) {
                    lines.push('- ' + r.key + '：' + r.label + '（已给定）：' + r.text);
                } else {
                    lines.push('- ' + r.key + '：' + r.label + '——' + r.hint);
                }
            }
            lines.push('此项所述者为「此后将如何」，非剧本。写清触发条件即可，不得铺陈为一段叙事。');
            lines.push('');
        }

        // 2026-12-14：引用角色的档案。场景 NPC 里引用了已有角色时，三格不写，
        // 那人的身份与反应规则从这里给，两处口径必须一致。
        if (o.refText) {
            lines.push(buildNpcRefsBlock(o.refText));
            lines.push('');
        }

        // 输出格式：键与勾选项一一对应。
        lines.push('【输出格式】');
        lines.push('顶层仅写下列诸键：');
        lines.push('  scene_name: 场景名');
        lines.push('  scene_brief: 以一至二句说明此处为何地');
        lines.push('  elements:');
        lines.push('    <要素键>:');
        lines.push('      <小条键>: 内容');
        lines.push('    <列表型要素键>:              # 每个条目一个「- 」，键为该要素规定的那组');
        lines.push('      - <首条键>: …');
        lines.push('  rules:');
        lines.push('    timePace: 时间节奏');
        lines.push('    worsen: 恶化节奏');
        lines.push('');
        lines.push('elements 之下仅列已勾选之要素与小条。可用之键如下：');
        if (!elKeys.length) {
            lines.push('  （本次未勾选任何要素，elements 留空即可）');
        } else {
            for (const el of SCENE_ELEMENTS) {
                if (el.list) {
                    const arr = lists[el.key];
                    if (arr && arr.length) {
                        lines.push('  ' + el.key + '（' + el.label + '）：列表，须写 ' + arr.length
                            + ' 个条目，键为 ' + el.items.map(it => it.key).join('、'));
                    }
                    continue;
                }
                const rows = grouped[el.key];
                if (!rows || !rows.length) continue;
                lines.push('  ' + el.key + '（' + el.label + '）：' + rows.map(r => r.item.key).join('、'));
            }
        }
        lines.push('');
        // 2026-12-11 修：原来这里固定只示范 layout 一个键，模型就照着那一个写，
        // 把「构成与地标」的内容搬进「场地布置」、又把自己的布置写进 layout。
        // 现在按用户实际勾选的键逐个列出——勾几个列几个，没勾的不出现。
        // 值一律用占位话：原文紧挨在示例上方已经逐条给过，这里再贴一遍会诱导模型照抄。
        lines.push('示例（仅为格式示范，键是你这次勾的那几个，值须照其本义撰写）：');
        lines.push('  scene_name: 某某地');
        lines.push('  scene_brief: 一句话交代此处为何地。');
        lines.push('  elements:');
        {
            let wrote = false;
            // 普通要素：逐个勾选的键
            for (const el of SCENE_ELEMENTS) {
                if (el.list) continue;
                const rows = grouped[el.key];
                if (!rows || !rows.length) continue;
                lines.push('    ' + el.key + ':');
                for (const row of rows) {
                    lines.push('      ' + row.item.key + ': 此处撰写「' + row.item.label + '」一项的内容');
                }
                wrote = true;
            }
            // 列表型要素：有几个条目列几个
            for (const el of SCENE_ELEMENTS) {
                if (!el.list) continue;
                const arr = lists[el.key];
                if (!arr || !arr.length) continue;
                const titleIt = el.items.find(it => it.title) || el.items[0];
                lines.push('    ' + el.key + ':');
                arr.forEach((obj, i) => {
                    const who = sceneObjectTitle(obj, i, el);
                    lines.push('      - ' + titleIt.key + ': 此处写「' + who + '」的身份或名称');
                    for (const it of el.items) {
                        if (it.key === titleIt.key) continue;
                        const ons = (obj.__on) || {};
                        if (it.optional === true && ons[it.key] !== true) continue;
                        lines.push('        ' + it.key + ': 此处撰写「' + who + '」的' + it.label);
                    }
                });
                wrote = true;
            }
            if (!wrote) lines.push('    （留空）');
        }
        lines.push('  rules:');
        lines.push('    timePace: 何时将向前推进一步');
        lines.push('    worsen: 何种条件下将转为不利');
        lines.push('');
        // 2026-12-11：加这一句。前面「须写之内容」已逐条写明每个键要什么，
        // 这里再钉一次：键与内容一一对应，不得互相调换。
        lines.push('每个键只写它那一栏要求的內容。上面已经逐条写明各栏要什么，'
            + '不要把某一栏的内容写到另一栏名下，也不要拿一栏去代替另一栏。');
        lines.push('');

        if (o.worldBook) {
            lines.push('【世界设定（供参照，不得照抄）】');
            lines.push(String(o.worldBook).slice(0, 16000));
            lines.push('');
        }
        if (o.ctxText) {
            lines.push('【近期剧情（供参照）】');
            lines.push(String(o.ctxText).slice(0, 16000));
            lines.push('');
        }

        lines.push('现仅输出 YAML。');
        return lines.join('\n');
    }

    /**
     * 解析模型返回的场景 YAML。
     *
     * 容错口径：模型多写的键丢掉，少写的补空串——不因为格式小瑕疵判失败。
     * 真正要拦的是「整份解析不出来」和「勾了的要素一条都没写出来」。
     *
     * @returns {{ok:boolean, scene:object|null, problems:string[]}}
     */
    function parseScene(raw, picked) {
        const problems = [];
        let text = String(raw || '').trim();
        if (!text) return { ok: false, scene: null, problems: ['模型返回了空内容'] };

        // 去掉 ```yaml 围栏
        const fence = text.match(/```(?:ya?ml)?\s*([\s\S]*?)```/i);
        if (fence) text = fence[1].trim();
        // 上游错误页拦一下，别把错误信息当 YAML 解析
        const upstream = text.match(/Got response status (4\d\d|5\d\d)[^\n]*/);
        if (upstream) {
            return { ok: false, scene: null, problems: ['上游接口报错：' + upstream[0].slice(0, 80)] };
        }

        let parsed;
        try {
            parsed = parseSimpleYaml(text);
        } catch (e) {
            return { ok: false, scene: null, problems: ['YAML 解析失败：' + (e && e.message || e)] };
        }
        if (!parsed || typeof parsed !== 'object') {
            return { ok: false, scene: null, problems: ['YAML 解析结果不是对象'] };
        }

        const els = (parsed.elements && typeof parsed.elements === 'object') ? parsed.elements : {};
        const rules = (parsed.rules && typeof parsed.rules === 'object') ? parsed.rules : {};

        // 按勾选项回填：只收勾了的键，模型多写的一概不要。
        const got = {};
        // 勾了却没写出来的小条，逐条记下来。
        // 2026-12-11 真机：勾了「敌方单位·何时不打」，模型整份内容其它都写了，
        // 单单漏了这一条，而当时的判据只看「整块有没有写」，漏一条照样当成功，
        // 界面上也看不出少了东西。现在按小条逐条核，漏一条就点名。
        const missingItems = [];
        for (const row of scenePickedList(picked)) {
            const block = els[row.elKey];
            const v = (block && typeof block === 'object') ? block[row.item.key] : null;
            const sv = (v == null) ? '' : String(v).trim();
            if (!sv) {
                missingItems.push({ el: row.elKey, elLabel: row.elLabel, item: row.item.label });
                continue;
            }
            (got[row.elKey] = got[row.elKey] || {})[row.item.key] = sv;
        }

        // 推进规则同样按勾选收：勾了才要，没写就算漏；与要素小条一起计入漏写。
        const gotRules = {};
        for (const r of scenePickedRules(picked)) {
            const v = rules[r.key];
            const sv = (v == null) ? '' : String(v).trim();
            if (!sv) {
                missingItems.push({ el: 'rules', elLabel: '推进规则', item: r.label });
                continue;
            }
            gotRules[r.key] = sv;
        }

        // ---- 对象：列表型 ----
        // 判据是「数量」：用户填了几个，模型就该写几个。
        // 用户一个都没填时不作要求——那时是让模型自己看着写，写了几个都算对。
        let wantListTotal = 0;
        for (const el of SCENE_ELEMENTS) {
            if (!el.list) continue;
            const wants = sceneListOf(picked, el.key);
            if (!wants.length) continue;
            wantListTotal += wants.length;

            const rawEl = els[el.key];
            const raw = Array.isArray(rawEl)
                ? rawEl
                : (rawEl && typeof rawEl === 'object' ? [rawEl] : []);
            const gots = [];
            for (const row of raw) {
                if (!row || typeof row !== 'object') continue;
                const one = {};
                for (const it of el.items) {
                    const sv = (row[it.key] == null) ? '' : String(row[it.key]).trim();
                    if (sv) one[it.key] = sv;
                }
                gots.push(one);
            }
            if (gots.length < wants.length) {
                missingItems.push({
                    el: el.key, elLabel: el.label,
                    item: '缺 ' + (wants.length - gots.length) + ' 个（应 ' + wants.length + ' 个，实得 ' + gots.length + ' 个）',
                });
            }
            // 数量够了还要逐条核：用户在该条目里亲手填了内容的字段，模型没写出来也算漏。
            // 只核用户填过的——留空的那些本来就交给模型写，写不写由它判断。
            wants.forEach((want, i) => {
                const one = gots[i];
                if (!one) return;
                for (const it of el.items) {
                    const filled = String(want[it.key] == null ? '' : want[it.key]).trim();
                    if (!filled) continue;
                    if (!one[it.key]) {
                        missingItems.push({
                            el: el.key, elLabel: el.label,
                            item: '第 ' + (i + 1) + ' 个的「' + it.label + '」',
                        });
                    }
                }
            });
            if (gots.length) got[el.key] = gots;
        }

        // 漏写提示要放在要素与规则都收完之后算，want 也要把规则计进去
        if (missingItems.length) {
            const names = missingItems.map(m => m.elLabel + '·' + m.item);
            const want = scenePickedList(picked).length + scenePickedRules(picked).length
                + wantListTotal;
            problems.push('漏写了 ' + missingItems.length + '/' + want + ' 条：' + names.join('、'));
        }

        const scene = {
            name: String(parsed.scene_name || '').trim(),
            brief: String(parsed.scene_brief || '').trim(),
            elements: got,
            rules: gotRules,
        };

        return { ok: problems.length === 0, scene, problems, missingItems };
    }

    /**
     * 把解析后的场景渲染成世界书条目正文。
     *
     * 正文第一行要说清「这是一处场景」，因为条目名不进提示词（2026-12-11 实测），
     * 模型读到的只有正文，不写这句它就不知道这是什么。
     */
    function buildSceneEntryContent(task, scene, sceneName) {
        const lines = [];
        lines.push('【场景】' + String(sceneName || scene.name || '未命名场景'));
        if (scene.brief) lines.push(scene.brief);
        lines.push('');

        // 任务只列要点，不复述整块——任务有自己的一条。
        if (task && !taskIsBlank(task)) {
            const req = taskFieldText(task.request);
            const ch = taskFieldText(task.channel);
            if (req) lines.push('这里的任务：' + req + (ch ? '（' + ch + '）' : ''));
            const tn = String(scene.taskName || '').trim();
            if (tn) lines.push('任务本身的条目见「' + tn + '」。');
            lines.push('');
        }

        for (const el of SCENE_ELEMENTS) {
            const block = scene.elements && scene.elements[el.key];
            if (!block) continue;

            // 列表型（NPC / 怪物）：每个条目各占一段，标题取标了 title 的那一栏
            if (el.list) {
                if (!Array.isArray(block) || !block.length) continue;
                const titleIt = el.items.find(it => it.title) || el.items[0];
                lines.push('◆ ' + el.label);
                block.forEach((obj, i) => {
                    if (!obj || typeof obj !== 'object') return;
                    const head = String(obj[titleIt.key] || '').trim();
                    lines.push('· ' + (head || ('第 ' + (i + 1) + ' 个')));
                    for (const it of el.items) {
                        if (it.key === titleIt.key) continue;   // 已经当标题了
                        const v = obj[it.key];
                        if (!v) continue;
                        lines.push('  - ' + it.label + '：' + v);
                    }
                });
                lines.push('');
                continue;
            }

            if (!Object.keys(block).length) continue;
            lines.push('◆ ' + el.label);
            for (const it of el.items) {
                const v = block[it.key];
                if (!v) continue;
                lines.push('- ' + it.label + '：' + v);
            }
            lines.push('');
        }

        const r = scene.rules || {};
        if (r.timePace || r.worsen) {
            lines.push('◆ 推进规则');
            if (r.timePace) lines.push('- 时间节奏：' + r.timePace);
            if (r.worsen) lines.push('- 恶化节奏：' + r.worsen);
            lines.push('');
        }

        return lines.join('\n').trim();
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

    /** 场景待选 id */
    function genSceneId() {
        return 'scn-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    }

    /**
     * 写一条场景/任务条目。
     *
     * 为什么不复用 `upsertEventEntry`：那个函数硬绑 `▸事件｜` 前缀，
     * 还会顺手把书里所有事件条目的顺序改成统一值。场景与任务用各自前缀，
     * 走它会被它当成「不是本扩展的」，或者反过来去动事件条目。
     * 这里只做场景侧该做的事：定位自己的前缀 → 写 → 回读核字数。
     *
     * 传了 existingUid 就按更新写，认不出来（前缀对不上）就当新增，不覆盖别人的条目。
     */
    async function upsertSceneEntry(bookName, content, comment, existingUid, opts) {
        const entryOpts = opts || {};
        const entryKeys = entryOpts.key !== undefined
            ? (Array.isArray(entryOpts.key) ? entryOpts.key : [])
                .map(k => String(k == null ? '' : k).trim()).filter(Boolean)
            : null;
        const prefix = String(comment || '').startsWith(TASK_PREFIX) ? TASK_PREFIX
            : (String(comment || '').startsWith(SCENE_PREFIX) ? SCENE_PREFIX
                : (String(comment || '').startsWith(NPC_PREFIX) ? NPC_PREFIX : ''));
        if (!prefix) throw new Error('场景条目的注释前缀不合法：' + comment);

        return withWriteLock(async () => {
            const data = await readWorldBook(bookName);
            if (!data || !data.entries) throw new Error('世界书数据无效');

            let uid = existingUid;
            if (uid != null) {
                const e = data.entries[uid];
                if (!e || !String(e.comment || '').startsWith(prefix)) {
                    // 记录的位置上已经不是自己那条了，当新增处理
                    if (e) warn('场景条目记录的位置 uid=' + uid + ' 已被别的条目占用，本次按新增写入');
                    uid = null;
                }
            }

            let wasUpdate = false;
            if (uid != null) {
                const row = data.entries[uid];
                row.content = content;
                row.comment = comment;
                // 任务与场景默认常驻；NPC 等调用方可用 opts 指定绿灯关键词与常驻开关。
                row.constant = entryOpts.constant !== undefined ? !!entryOpts.constant : true;
                if (entryKeys) row.key = entryKeys.slice();
                wasUpdate = true;
            } else {
                uid = nextUid(data);
                const row = buildEntry(uid, content, comment);
                if (entryOpts.constant !== undefined) row.constant = !!entryOpts.constant;
                if (entryKeys) row.key = entryKeys.slice();
                data.entries[uid] = row;
            }

            await writeWorldBook(bookName, data);
            log('世界书已写入「' + bookName + '」：' + (wasUpdate ? '更新' : '新增')
                + '条目 uid=' + uid + '，正文 ' + String(content).length + ' 字');

            const after = await readWorldBook(bookName);
            if (!after.entries[uid] || String(after.entries[uid].content || '') !== String(content)) {
                const err = new Error('世界书回读内容不一致：条目已写入，但内容与预期不符，请刷新页面核对');
                err.uid = uid;
                err.written = true;
                throw err;
            }
            return { uid };
        });
    }

    /** 待选场景放在 meta.sceneDrafts 里，与事件待选分开存 */
    function ensureSceneDrafts(meta) {
        if (!meta.sceneDrafts || typeof meta.sceneDrafts !== 'object') meta.sceneDrafts = {};
        return meta.sceneDrafts;
    }

    /**
     * 生成一个单场景（最小链路：单场景，不做链）。
     *
     * @param {object} opts
     *   - name    场景名，可空（空则按任务诉求取名）
     *   - task    任务块
     *   - picked  勾选与文本
     */
    async function createScene(opts) {
        const o = opts || {};
        const context = ctx();
        if (!context) throw new Error('未取到酒馆上下文');
        if (!context.chatId) throw new Error('请先打开一个对话');
        const pick = pickWriteWorldBook();
        if (!pick.book) throw new Error(pick.reason);

        // 任务必填校验：诉求与发布渠道缺一不让生成（需求 §2.2 第 9 条）
        if (o.task && !taskIsBlank(o.task)) {
            const miss = taskMissingRequired(o.task);
            if (miss.length) throw new Error('任务尚缺必填项：' + miss.join('、'));
        }

        // 勾了却空着的可选项，当场拦住不让生成（2026-12-11 危晓定）。
        // 目前只有物件的「特别之处」是这种：勾了就是必填，空着不放行。
        {
            const blanks = sceneOptionalBlank(o.picked);
            if (blanks.length) throw new Error('已勾选但未填写：' + blanks.join('、'));
        }

        const sceneName = String(o.name || '').trim() || sceneDefaultName(o.task);
        // 2026-12-14 危晓：任务名要跟着**被引用的那条待选任务**走，不再一律用「场景名·任务」。
        // 真机：待选任务叫「采石场火鬃师讨伐」，条目里却写成「击杀废弃采石场的火鬃狮·任务」，
        // 两边对不上号，也没法按任务名去世界书里找。
        // 取法：调用方按引用取快照时会把任务名放在 task.taskName；没有就退回场景名拼。
        const taskName = String((o.task && o.task.taskName) || '').trim() || (sceneName + '·任务');

        // 2026-12-14：先解析引用。引用断了就拦在这里，不发请求、不进忙碌态——
        // 场景里少一个人物，模型会自己编一个补上，比报错糟得多。
        const refText = await resolveNpcRefsOrThrow(o.picked);

        setBusy(true, false, '生成中', 'gen');
        beginAbortableFlow();
        try {
            startProgress('正在生成场景');
            step('准备提示词');
            checkAbort('准备提示词');

            beginWorldBookSession();
            const ctxParts = await gatherContext(null, { eventName: sceneName });
            checkAbort('读取完世界书与楼层');

            step('组装最终 prompt');
            const prompt = buildScenePrompt({
                name: sceneName,
                task: o.task,
                picked: o.picked,
                worldBook: ctxParts.worldBook,
                ctxText: buildOutlineContextText(ctxParts),
                refText,
            });
            const systemPrompt = buildSceneSystemPrompt();

            step('请求模型');
            const raw = await callModel(systemPrompt, prompt, '', null);
            checkAbort('模型返回之后');

            step('解析场景');
            const res = parseScene(raw, o.picked);
            if (!res.ok) {
                // 2026-12-11：漏写不再一律判失败——已经写出来的内容大多可用，
                // 为一条漏写把整份丢掉太浪费。改成记警告、照常进待选，
                // 并把漏了哪些条挂在记录上，卡片里标出来，人一眼看得见。
                // 真正解析不出来（YAML 坏、上游报错、整份空）仍然拦。
                const fatal = res.problems.filter(p => !/^漏写了 /.test(p));
                if (fatal.length) {
                    error('场景解析失败：' + res.problems.join('；'));
                    throw new Error('场景解析未通过：' + res.problems.join('；'));
                }
                warn('场景「' + (res.scene && res.scene.name || sceneName) + '」' + res.problems.join('；'));
            }
            const scene = res.scene;
            if (!scene.name) scene.name = sceneName;
            scene.taskName = taskName;
            // 漏写清单跟着记录走，卡片上要显示；空数组表示一条不缺
            const missing = (res.missingItems || []).map(m => m.elLabel + '·' + m.item);

            const meta = getMeta();
            const drafts = ensureSceneDrafts(meta);
            const id = genSceneId();
            drafts[id] = {
                id,
                kind: 'single',
                name: scene.name,
                taskName,
                chatId: context.chatId,
                worldBook: pick.book,
                createdAt: new Date().toISOString(),
                status: 'draft',
                // 2026-12-15：记住任务来源，待选任务编辑保存后同步本稿的 task 快照与名称。
                taskRefId: String(o.taskRefId || ''),
                task: o.task || {},
                picked: o.picked || {},
                scene,
                rawText: String(raw || ''),
                // 勾了但模型没写出来的条目（空数组＝一条不缺），卡片上按它提示
                missing: missing,
            };
            // 2026-12-11：这里必须立即存盘，不能用一秒防抖的 saveMeta。
            // 同 2026-12-03 会话号丢失那次：防抖期间还有别的改动会叠进去，整份重写时
            // 写回的是派生更早的那份快照，刚加进去的待选场景就跟着旧快照一起没了。
            saveMetaNow();
            log('已生成待选场景「' + scene.name + '」');
            return drafts[id];
        } finally {
            setBusy(false, true, null, 'gen');
        }
    }

    /** 列出待选场景（只含 status=draft 的） */
    function listSceneDrafts() {
        const d = ensureSceneDrafts(getMeta());
        return Object.values(d)
            .filter(x => x && x.status === 'draft')
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    }

    /** 列出已采用的场景（可撤销的那一栏） */
    function listAdoptedScenes() {
        const d = ensureSceneDrafts(getMeta());
        return Object.values(d)
            .filter(x => x && x.status === 'active')
            .sort((a, b) => String(b.adoptedAt || b.createdAt).localeCompare(String(a.adoptedAt || a.createdAt)));
    }

    /** 取一个待选场景 */
    function getSceneDraft(id) {
        return ensureSceneDrafts(getMeta())[id] || null;
    }

    /**
     * 废弃并删除一条场景条目（任务或场景）。
     *
     * 与 `deleteEventEntryLocked` 同一套做法：定位与删除在同一把写锁内，
     * 删前复核这一条确实是自己的（前缀 + 名字 + 对话都对得上），
     * 删后回读确认真的没了，并核对其它条目一个字节没动。
     *
     * 不复用那个函数的原因：它把 `ENTRY_PREFIX`（▸事件｜）写死在几处校验里，
     * 场景与任务用各自的前缀，走它会一律被拒。
     */
    async function deleteSceneEntry(bookName, uid, expectComment) {
        if (uid == null) return { deleted: false, reason: '没有记录条目编号' };
        return withWriteLock(async () => {
            const data = await readWorldBook(bookName);
            if (!data || !data.entries) throw new Error('世界书数据无效');
            const entry = data.entries[uid];
            if (!entry) {
                warn('删除场景条目 uid=' + uid + ' 时发现它已不存在');
                return { deleted: false, reason: '条目不存在' };
            }
            const comment = String(entry.comment || '');
            const mine = comment.startsWith(SCENE_PREFIX) || comment.startsWith(TASK_PREFIX)
                || comment.startsWith(NPC_PREFIX);
            if (!mine) {
                error('拒绝删除 uid=' + uid + '：注释「' + comment + '」不是本扩展的场景条目');
                throw new Error('拒绝删除：该条目不是本扩展创建的');
            }
            if (expectComment && comment !== String(expectComment)) {
                error('拒绝删除 uid=' + uid + '：注释与记录不符（记录「' + expectComment + '」，实际「' + comment + '」）');
                throw new Error('拒绝删除：世界书里这一条对不上');
            }
            const foreignBefore = snapshotForeignEntries(data);
            // snapshotForeignEntries 只排除事件前缀；本函数删除的场景/任务/NPC 条目也会被拍进去，
            // 删掉自己后它自然“消失”，不能拿它当外部条目发生变化，否则删除成功也会报校验失败。
            foreignBefore.delete(String(uid));
            delete data.entries[uid];
            await writeWorldBook(bookName, data);
            const after = await readWorldBook(bookName);
            if (after && after.entries && after.entries[uid]) {
                error('删除回读校验失败：uid=' + uid + ' 写入后仍然存在');
                throw new Error('删除后回读校验失败：条目仍在世界书里，请刷新页面确认');
            }
            const check = verifyForeignEntriesUnchanged(foreignBefore, after);
            if (!check.ok) {
                error('删除后校验失败：' + check.reason);
                throw new Error('删除后校验失败：有其他条目内容被改动');
            }
            log('世界书已删除场景条目 uid=' + uid);
            return { deleted: true };
        });
    }

    /** 废弃一个待选场景 */
    function discardSceneDraft(id) {
        const meta = getMeta();
        const d = ensureSceneDrafts(meta);
        const draft = d[id];
        if (!draft) throw new Error('未找到该待选场景');
        if (draft.status !== 'draft') throw new Error('该场景已采用，请使用撤销');
        const nm = draft.name || id;
        delete d[id];
        saveMetaNow();
        log('已废弃待选场景「' + nm + '」');
    }

    /**
     * 撤销一个已采用的场景：删掉它的两条世界书条目，记录一并移除。
     *
     * 需求 §2.7：采用、废弃、完结一起走。这里就是「已采用的还能撤掉」那一步。
     * 先删场景条目再删任务条目——反过来的话，删任务成功、删场景失败时，
     * 书里会剩一条失去对手指认的场景，更难收尾。
     */
    async function revokeSceneDraft(id) {
        const meta = getMeta();
        const d = ensureSceneDrafts(meta);
        const draft = d[id];
        if (!draft) throw new Error('未找到该场景');
        if (draft.status !== 'active') throw new Error('该场景不处于已采用状态');

        setBusy(true, false, '正在撤销…', 'adopt');
        try {
            const book = draft.worldBook || pickWriteWorldBook().book;
            const problems = [];

            // 先删场景条目，再决定任务条目删不删。
            if (draft.sceneUid != null) {
                try {
                    await deleteSceneEntry(book, draft.sceneUid, draft.sceneComment);
                } catch (e) { problems.push('场景条目：' + (e && e.message || e)); }
            }

            // 链里还有别的场景已采用 → 任务条目还要留着给它们用，这次不删。
            const others = sceneChainSiblings(draft);
            const ownsTask = sceneOwnsTaskEntry(draft, others);
            let deletedTask = false;
            if (ownsTask && draft.taskUid != null) {
                try {
                    await deleteSceneEntry(book, draft.taskUid, draft.taskComment);
                    deletedTask = true;
                } catch (e) { problems.push('任务条目：' + (e && e.message || e)); }
            } else if (!ownsTask) {
                debug('场景链「' + draft.chainId + '」还有别的场景在用，任务条目保留');
            }

            if (problems.length) {
                // 有删不掉的就把记录留着，别让界面显示「已撤销」而书里还留着条目
                error('撤销场景「' + draft.name + '」未完全成功：' + problems.join('；'));
                throw new Error('部分条目未能删除：' + problems.join('；'));
            }
            const nm = draft.name;
            delete d[id];
            saveMetaNow();
            log('已撤销场景「' + nm + '」，' + (deletedTask ? '场景与任务条目均已删除' : '已删除场景条目，任务条目保留'));
            toast('已从世界书删除。刷新页面（F5）后世界书面板才会同步', { ms: 9000 });
        } finally {
            setBusy(false, true, null, 'adopt');
        }
    }

    /**
     * 采用一个待选场景：任务条目 + 场景条目一起写进世界书。
     *
     * 两个条目互写对方名字（需求 §2.2 第 7 条），靠正文里的那句指向。
     */
    /**
     * 同一条场景链下还有几个场景处于已采用状态（不含自己）。
     *
     * 需求 §2.7 第 26 条：任务条目跟随采用的第一个场景进书，跟随最后一个场景废弃时一起废弃。
     * 所以：
     *   · 采用时，链里已有别的场景已采用 → 任务条目**已经**在书里，这次只写场景条目，不动任务；
     *   · 撤销时，链里还有别的场景已采用 → 任务条目**还要留着**，这次只删场景条目。
     * 单场景（draft.chainId 为空）不参与这套：任务与场景同进同出。
     */
    function sceneChainSiblings(draft) {
        const cid = draft && draft.chainId;
        if (!cid) return [];
        const d = ensureSceneDrafts(getMeta());
        return Object.values(d).filter(x => x && x !== draft && x.chainId === cid);
    }

    /** 这条场景是否还要管任务条目（链里第一个进、最后一个出） */
    function sceneOwnsTaskEntry(draft, others) {
        if (!draft.chainId) return true;              // 单场景：一直管
        return !(others || []).some(x => x.status === 'active');
    }

    async function adoptSceneDraft(id) {
        const meta = getMeta();
        const draft = ensureSceneDrafts(meta)[id];
        if (!draft) throw new Error('未找到该待选场景');
        if (draft.status !== 'draft') throw new Error('该场景不处于待选状态');

        setBusy(true, false, '正在写入世界书…', 'adopt');
        try {
            const book = draft.worldBook || pickWriteWorldBook().book;
            if (!book) throw new Error('无可写入的世界书');

            const taskComment = TASK_PREFIX + draft.taskName + '｜chatId=' + draft.chatId;
            const sceneComment = SCENE_PREFIX + draft.name + '｜chatId=' + draft.chatId;

            // 链里已有场景在先时，任务条目已经在书里了，这次不重写它——
            // 重写会把「对应场景」那行改成后来这一个，前面的场景就指空了。
            const others = sceneChainSiblings(draft);
            const ownsTask = sceneOwnsTaskEntry(draft, others);
            let taskRes = null;
            if (ownsTask) {
                const taskContent = buildTaskEntryContent(draft.task, draft.taskName)
                    + '\n\n对应场景：' + draft.name;
                taskRes = await upsertSceneEntry(book, taskContent, taskComment, draft.taskUid);
            } else {
                debug('场景链「' + draft.chainId + '」已有场景在先，本次不重写任务条目');
            }

            // 场景条目
            const sceneContent = buildSceneEntryContent(draft.task, draft.scene, draft.name)
                + '\n\n对应任务：' + draft.taskName;
            const sceneRes = await upsertSceneEntry(book, sceneContent, sceneComment, draft.sceneUid);

            if (taskRes) draft.taskUid = taskRes.uid;
            draft.sceneUid = sceneRes.uid;
            // 记下实际写入时用的注释：撤销时按它复核「删的确实是这一条」
            draft.taskComment = taskComment;
            draft.sceneComment = sceneComment;
            draft.status = 'active';
            draft.adoptedAt = new Date().toISOString();
            draft.floorBase = countFloors();
            saveMetaNow();
            log('已采用场景「' + draft.name + '」，条目 uid=' + sceneRes.uid
                + (taskRes ? '（任务条目 uid=' + taskRes.uid + '）' : '（任务条目已在书里，未重写）'));
            toast('已写入世界书。查看或手动编辑世界书前请先刷新页面（F5）', { ms: 9000 });
            return draft;
        } finally {
            setBusy(false, true, null, 'adopt');
        }
    }

    // ---------- 待选场景的编辑（需求 §2.7 第 24 条：待选内容可编辑，与既存待选事件一致）----------
    //
    // 与事件的编辑方式不同：事件是把一份 YAML 原文交给用户改字、保存时重新解析；
    // 场景的结构只有「场景名 + 一句简介 + 要素块 + 两条推进规则」，按字段直接改更清楚，
    // 也不会因为改坏缩进把整份内容废掉。改动只落在待选记录上，不进世界书。

    /** 编辑草稿的临时缓存：打开时从记录深拷一份，保存才写回 */
    function makeSceneEditBuf(draft) {
        return {
            name: String(draft.name || ''),
            brief: String((draft.scene && draft.scene.brief) || ''),
            elements: JSON.parse(JSON.stringify((draft.scene && draft.scene.elements) || {})),
            rules: {
                timePace: String((draft.scene && draft.scene.rules && draft.scene.rules.timePace) || ''),
                worsen: String((draft.scene && draft.scene.rules && draft.scene.rules.worsen) || ''),
            },
            task: (() => {
                const t = {};
                for (const f of TASK_FIELDS) t[f.key] = String(taskFieldText(draft.task && draft.task[f.key]) || '');
                return t;
            })(),
        };
    }

    /**
     * 保存场景草稿的编辑。
     *
     * 只允许改待选的：已采用的已经写进世界书，改这里不会同步过去，
     * 与其让两边不一致，不如直接拒绝并告诉他用「撤销」。
     */
    function saveSceneEdit(id, buf) {
        const meta = getMeta();
        const d = ensureSceneDrafts(meta);
        const draft = d[id];
        if (!draft) throw new Error('未找到该待选场景');
        if (draft.status !== 'draft') throw new Error('仅可编辑待选场景；已采用者请先撤销再行修改');

        const b = buf || {};
        const name = String(b.name || '').trim();
        if (!name) throw new Error('场景名不得为空');

        // 要素块只留「已经勾着、且写出了内容」的键；
        // 空串表示这一条用户清掉了，留着它反而会让条目里出现一行空字段。
        const els = {};
        for (const elDef of SCENE_ELEMENTS) {
            const src = (b.elements && b.elements[elDef.key]);
            if (!src) continue;

            // 列表型（NPC / 怪物）：整体保留，逐条把空字段去掉，空条目丢掉。
            // 2026-12-11 修：原先这里不分列表型，把数组当普通对象遍历，
            // 保存一次就把整份列表写没了。
            if (elDef.list) {
                if (!Array.isArray(src)) continue;
                const arr = [];
                for (const row of src) {
                    if (!row || typeof row !== 'object') continue;
                    const one = {};
                    for (const it of elDef.items) {
                        const v = String(row[it.key] == null ? '' : row[it.key]).trim();
                        if (v) one[it.key] = v;
                    }
                    if (Object.keys(one).length) arr.push(one);
                }
                if (arr.length) els[elDef.key] = arr;
                continue;
            }

            const block = {};
            for (const it of elDef.items) {
                const v = String(src[it.key] == null ? '' : src[it.key]).trim();
                if (v) block[it.key] = v;
            }
            if (Object.keys(block).length) els[elDef.key] = block;
        }

        const task = {};
        for (const f of TASK_FIELDS) {
            const v = String((b.task && b.task[f.key]) || '').trim();
            if (v) task[f.key] = v;
        }
        // 任务必填照旧校验：诉求与发布渠道缺一不让保存
        if (!taskIsBlank(task)) {
            const miss = taskMissingRequired(task);
            if (miss.length) throw new Error('任务尚缺必填项：' + miss.join('、'));
        }

        draft.name = name;
        draft.taskName = draft.taskName || (name + '·任务');
        draft.scene = {
            name,
            brief: String(b.brief || '').trim(),
            elements: els,
            rules: {
                timePace: String((b.rules && b.rules.timePace) || '').trim(),
                worsen: String((b.rules && b.rules.worsen) || '').trim(),
            },
            taskName: draft.taskName,
        };
        draft.task = task;
        saveMetaNow();
        log('待选场景「' + name + '」已保存修改');
        return draft;
    }
