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
