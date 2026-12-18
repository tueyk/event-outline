// 事件大纲扩展 · 共享的文本、标签与纯解析 helper。
// 这一层只放不依赖业务状态的函数与常量，供 core、data 与上层模块共同引用。

    const OUTLINE_KEY_LABEL = {
        event_name: '事件名',
        event_brief: '事件简介',
        event_type: '事件类型',
        core_truth: '核心真相',
        nodes: '信息节点',
        min_nodes_for_deduction: '推理必需节点',
        characters: '参与角色',
        paths: '推进路径',
        forbidden: '禁止事项',
        helpers: '助力者',
        obstructers: '阻碍者',
        informants: '知情者',
        behind_scenes: '幕后方',
        // 2026-11-05 M3：战斗内层的七个键与它们的子项。
        // 不补的话世界书条目与面板上会直接露英文键名（enemy_forces、depart_time 这些），
        // 与「键名一律翻中文」的既定做法不符。
        enemy_forces: '敌方编制',
        objectives: '战斗目标',
        terrain: '地形',
        // 2026-11-23 危晓：这一项一直是「敌方后续波次」（骨架示例写的就是敌人来几波），
        // 但标签叫「援军」容易被读成我方帮手，故改叫「敌方增援」。
        reinforcements: '敌方增援',
        retreat: '撤退',
        casualty: '伤亡与俘虏',
        // ---- 二期 M9（2026-11-09）：谈判交涉的内层键 ----
        // 不补的话面板与世界书会直接露英文键名（parties、bottom_line 这些），
        // 与「键名一律翻中文」的既定做法不符。
        parties: '各方立场',
        leverage: '筹码',
        intermediaries: '中间人',
        rounds: '谈判轮次',
        agreement: '协议',
        demand: '诉求',
        bottom_line: '底线',
        can_concede: '可让步',
        cannot_concede: '不可让步',
        credibility: '可信度',
        holder: '持有方',
        item: '筹码内容',
        source: '来源',
        stance: '立场',
        can_do: '可采取的行动',
        // ---- 二期 M10（2026-11-09）：生存危机的内层键 ----
        resources: '剩余资源',
        environment: '环境',
        threats: '威胁波次',
        shelters: '避难所',
        time_window: '时间窗口',
        water: '水',
        food: '食物',
        medicine: '药品',
        fire: '火',
        stamina: '体力',
        weather: '天气',
        terrain: '地形',
        visibility: '能见度',
        wave: '波次',
        intensity: '强度',
        interval: '间隔',
        gain: '能得到什么',
        start: '开始',
        end: '结束',
        // ---- 二期 M11（2026-11-09）：探险探索 ----
        sites: '地点',
        // 探险的路线清单。用复数 routes 是为了与案件的 paths[].route 分开——
        // 标签表是扁平的，同一个 route 只能有一个中文名，
        // 案件那条（「路径正文」）是既有行为，不能因为探险来改。
        routes: '路线',
        hazards: '危险',
        discoveries: '发现',
        mechanism: '机关',
        guard: '守卫',
        supplies: '补给',
        site: '地点编号',
        path: '路线描述',
        required_pass: '是否必经',
        fail_result: '失败后果',
        trigger: '触发条件',
        result: '后果',
        // ---- 二期 M12（2026-11-09）：社交博弈 ----
        factions: '阵营',
        occasions: '场合',
        favours: '人情',
        rumours: '传言',
        reputation: '声望',
        // 2026-11-09：leverage 在谈判交涉里是「筹码」，在社交博弈里是「把柄」。
        // 标签表是全局字典，一 KEY 只能一个名字，后定义会覆盖先定义——
        // 社交这条一度把谈判的「筹码」顶成了「把柄」。
        // 两个类型都要用就各用一个键：谈判用 leverage（筹码），社交用 pressure（把柄）。
        pressure: '把柄',
        when_where: '何时何地',
        stake: '待定事项',
        who: '人情往来',
        what: '欠什么',
        spread: '扩散程度',
        // 2026-11-25 危晓定：gain 在正文里一律显示「收获」，与输入框、事件卡、进度区同词。
        // 这张表后定义覆盖先定义，所以上面谈判段的 gain（能得到什么）与社交段的
        // gain（做什么会升）在运行期都会被这一行顶掉——骨架里 shelters / reputation /
        // upgrade 那几处既有 gain 的显示也跟着变成「收获」，这是有意的：
        // 「做什么会升」只说了怎么拿、没说拿到什么，跟「收获」这条需求对不上。
        gain: '收获',
        lose: '贬损项',
        // 2026-12-08 危晓：社交的名声改成「这一带的风气」，子键由 gain/lose 换成 value/disdain。
        // 这里不补的话，展示大纲与编辑框会直接露出英文键名。
        value: '看重',
        disdain: '看轻',
        // ---- 二期 M13（2026-11-09）：日常杂务 ----
        steps: '步骤',
        complications: '变数',
        what: '做什么',
        where: '地点',
        done_when: '完成条件',
        time_limit: '时间约束',
        accept: '验收标准',
        how: '处置办法',
        // contract 的子键（外层，二期 M13 用到）
        giver: '委托人',
        reward: '报酬',
        // 2026-11-26 需求 4.32：委托表的七项，缺一个展示大纲就露英文键名。
        // 2026-11-26 真机实测：client / request / acceptance / breach 四个当时没补，
        // 展示出来就是「client：桦木沟村村长」，而 报酬 / 凭据形式 是中文——同一段里两套写法。
        client: '委托人',
        request: '诉求',
        acceptance: '验收',
        breach: '违约',
        subcontract: '转包',
        status: '状态',
        proof_form: '凭据形式',
        channel: '发布渠道',
        other: '其他',
        // ---- 二期 M14（2026-11-09）：禁忌秘辛 ----
        taboo: '禁忌',
        knowers: '知情者',
        cost: '代价',
        cover_up: '掩盖手段',
        breaking: '破禁条件',
        consequences: '后果',
        silence: '沉默原因',
        method: '手段',
        trace: '痕迹',
        // ---- M15 结构包（2026-11-09）----
        trust: '信任程度',
        boundaries: '关系底线',
        history: '旧账',
        escalation: '升级条件',
        fallout: '崩了怎么收',
        procedure: '流程',
        roles: '各人角色',
        taboos: '禁忌',
        score: '判定标准',
        audience: '旁观者反应',
        alert: '警戒等级',
        patrol: '巡逻',
        disguise: '伪装',
        exposure: '暴露度',
        infiltration: '渗透深度',
        market: '行情',
        bidders: '竞价者',
        lots: '标的',
        terms: '交付与担保',
        budget: '预算',
        real: '真伪',
        value: '价值',
        can: '可以做的',
        participants: '参与关系',
        // ---- 二期 M14.5（2026-11-09）：NSFW ----
        pacing: '节奏控制',
        // 2026-11-27：consent 字段随「同意与边界」参数一起删掉，这条标签没有对应字段了
        aftermath: '收束与后效',
        wants: '想要什么',
        hesitates: '顾虑',
        line: '底线',
        confirm: '怎么确认',
        go: '可以推进',
        stop: '必须停',
        slow: '放慢',
        cannot: '不能做的',
        progress: '进展程度',
        scene: '场景',
        state: '双方状态',
        end_mark: '结束标志',
        // 2026-11-27：字段一直在 spec 里，label 表漏了这一项，展示大纲时直接漏出英文键名
        dialogue: '对白',
        round: '轮次',
        topic: '议题',
        break_point: '破裂点',
        cooldown: '冷却',
        draft_effect: '草签后果',
        winner: '得利方',
        loser: '受损方',
        // enemy_forces 每一项的四件事（定稿 §5：编制/等级/战术/士气）
        strength: '兵力',
        level: '等级',
        tactic: '战术',
        morale: '士气',
        // terrain 的三件事（定稿 §5：掩体/高低差/狭窄处）
        cover: '掩体',
        elevation: '高低差',
        chokepoint: '狭窄处',
        // reinforcements 的波次项
        wave: '波次',
        arrive: '到达时间',
        size: '规模',
        // 2026-11-05 M4：阶段数组
        phases: '阶段',
        goal: '目标',
        entry: '入场',
        exit: '退场',
        optional: '可跳过',
        avoid_condition: '避开条件',
        fields: '阶段字段',
        // objectives 的 condition / fail 在下面已有定义（案件路径也用），不在这里重复
        name: '名字',
        // 身份/动机/代价在提示词骨架里用短键（identity/motive/cost），
        // 早期模型输出用的是长键（role/motive_type/conditions），两套都认
        role: '身份',
        identity: '身份',
        motive: '动机',
        // 2026-11-23：这个键在战斗撤退里就是「代价」，旧的「条件与代价」读着像错位
        cost: '代价',
        motive_type: '动机类型',
        motive_detail: '动机详述',
        conditions: '条件与代价',
        note: '备注',
        // 2026-11-23：战斗「伤亡与俘虏」里的 expect 一直显示成英文键名
        expect: '预期结果',
        forecast: '预计伤亡',
        reason: '阻碍理由',
        resolvable_by: '化解方式',
        info_known: '掌握的信息',
        reveal: '揭示条件',
        authority: '支配关系',
        scope: '范围',
        reveal_condition: '揭示条件',
        exposure_path: '暴露路径',
        id: '编号',
        type: '类型',
        trigger: '触发条件',
        info: '信息内容',
        consequence: '后果',
        refute_by: '可被节点推翻',
        // 2026-11-05 M2：内层整体收进 structure，加上案件新补的 suspects
        structure: '事件结构',
        suspects: '嫌疑人',
        alibi: '不在场证明',
        lie: '他的谎言',
        keyword: '触发词',
        keywords: '触发词',
        desc: '描述',
        step: '步骤',
        node: '对应节点',
        detail: '说明',
        required_nodes: '必经节点',
        optional_nodes: '可跳过节点',
        risk: '风险',
        failure: '失败后果',
        fail: '失败情形',
        must: '是否必经',
        // 案件 paths.route 是「走法」，战斗撤退 route 是「撤离路线」，取通用的「路线」
        route: '路线',
        thrust: '推进作用',
        time_pressure: '时间压力',
        danger: '危险程度',
        points_to: '指向信息',
        content: '内容',
        when: '触发时机',
        why: '理由',
        behind_the_scenes: '幕后方',
        blockers: '阻碍者',
        obstructors: '阻碍者',
        can_resolve: '化解方式',
        condition: '条件',
        condition_or_cost: '条件与代价',
        expose_path: '暴露路径',
        hidden: '隐藏信息',
        holds: '掌握的信息',
        how_to_get: '获取方式',
        is_misleading: '是否误导',
        kind: '类别',
        knows: '知道什么',
        motivation_type: '动机类型',
        out_of_plan_paths: '大纲外走向',
        outcomes: '结果',
        path: '路径',
        primary: '主类型',
        reason_now: '当下的理由',
        required: '是否必需',
        resolution: '化解方式',
        resolvable: '可否化解',
        secondary: '次类型',
        steps: '步骤',
        why_now: '当下的理由',
        wont_tell: '不肯说的',
        // 时间压力 / 危险程度 两组的子键（2026-11-02 补）。
        // 中文键映射表早就收下了这些写法，但显示用的 OUTLINE_KEY_LABEL 没跟上，
        // 结果是编辑框里只有外层「时间压力：」「危险程度：」是中文，里面几个子键露着英文。
        countdown: '倒计时',
        duration: '时长',
        timeout_result: '超时后果',
        delay_cost: '拖延代价',
        lethality: '致死性',
        // 注意：failure / fail 两个名字在上面已经给过了（danger 组用 failure，paths 组用 fail），
        // 这里不要再写一遍——写重复了不报错，但标签表就出现两条一样的键，查起来费劲
        tolerance: '容错率',
        threat_source: '威胁来源',
    };
    function scalarText(v) {
        if (typeof v === 'boolean') return v ? '是' : '否';
        if (v == null) return '';
        return String(v).trim();
    }
    function isBlankValue(v) {
        if (v == null) return true;
        if (typeof v === 'string') return v.trim() === '';
        if (typeof v === 'boolean' || typeof v === 'number') return false;
        if (Array.isArray(v)) return v.every(isBlankValue);
        if (typeof v === 'object') {
            const vals = Object.values(v);
            if (!vals.length) return true;
            return vals.every(isBlankValue);
        }
        return false;
    }
    function labelOf(key) {
        const k = String(key || '');
        return OUTLINE_KEY_LABEL[k] || OUTLINE_KEY_LABEL[k.toLowerCase()] || k;
    }
    const OUTLINE_KEY_LABEL_BY_TYPE = {
        '社交博弈': { what: '所欠事项' },
        '日常杂务': { what: '本步事项', how: '处置办法' },
        '灾难事故': { what: '次生事件' },
        '谈判交涉': { what: '待办事项' },
        '经营周期': { what: '本周期事务' },
        '其他': { what: '事项' },
    };
    function labelOfType(typeKey, key) {
        const k = String(key || '');
        // 覆盖表拿不到时（例如被单独抠出来跑的测试沙箱只注入了 labelOf），直接落全局字典。
        // 少了这一层保护，任何一个没同步常量的沙箱都会在渲染时报 is not defined。
        const table = (typeof OUTLINE_KEY_LABEL_BY_TYPE !== 'undefined') ? OUTLINE_KEY_LABEL_BY_TYPE : null;
        const t = table ? table[String(typeKey || '').trim()] : null;
        if (t && Object.prototype.hasOwnProperty.call(t, k)) return t[k];
        return labelOf(k);
    }
    const NODE_TEXT_KEYS = ['info', 'desc', 'content', 'points_to', 'point_to', 'pointsTo', 'detail', 'description', 'what', 'reveal'];
    const NODE_TRIGGER_KEYS = ['trigger', 'keyword', 'keywords', 'trigger_keyword', 'when'];
    function nodeText(n) {
        if (!n || typeof n !== 'object') return '';
        for (const k of NODE_TEXT_KEYS) {
            const v = n[k];
            if (v != null && String(v).trim()) return String(v).trim();
        }
        return '';
    }
    function nodeTrigger(n) {
        if (!n || typeof n !== 'object') return '';
        for (const k of NODE_TRIGGER_KEYS) {
            const v = n[k];
            if (v != null && String(v).trim()) {
                return Array.isArray(v) ? v.join('、') : String(v).trim();
            }
        }
        return '';
    }
    function nodeId(n) {
        if (!n || typeof n !== 'object') return null;
        const v = n.id != null ? n.id : n.index;
        return v == null ? null : Number(v);
    }
    function keyText(key) {
        const labeled = labelOf(key);
        if (labeled !== String(key || '')) return labeled;
        const k = String(key || '').trim();
        if (!k) return '';
        const tail = [
            [/(countdown|timer|deadline)$/i, '倒计时'],
            [/(duration|length|span)$/i, '时长'],
            [/(_when|limit|_limit)$/i, '条件与时限'],
            [/(result|outcome|consequence)$/i, '后果'],
            [/(cost|penalty|price)$/i, '代价'],
            [/(source|origin|from)$/i, '来源'],
            [/(tolerance|margin|buffer)$/i, '容错'],
            [/(lethality|deadliness)$/i, '致死性'],
            [/(failure|fail|risk|hazard|danger)$/i, '风险后果'],
            [/(descr?|detail|note|remark|comment)$/i, '说明'],
            [/(reason|why|cause)$/i, '理由'],
            [/(path|route|way)$/i, '路径'],
            [/(name|title)$/i, '名字'],
            [/(info|content|value|text)$/i, '内容'],
        ];
        for (const [re, zh] of tail) if (re.test(k)) return zh;
        return k.replace(/[_-]+/g, ' ');
    }
    function escapeHtml(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function progressStr(v) {
        return String(v === undefined || v === null ? '' : v).trim();
    }
    function progressJoin(pairs) {
        return pairs
            .map((pr) => progressStr(pr[1]) ? pr[0] + '：' + progressStr(pr[1]) : '')
            .filter(Boolean)
            .join('｜');
    }
export {
  NODE_TEXT_KEYS,
  NODE_TRIGGER_KEYS,
  OUTLINE_KEY_LABEL,
  OUTLINE_KEY_LABEL_BY_TYPE,
  escapeHtml,
  isBlankValue,
  keyText,
  labelOf,
  labelOfType,
  nodeId,
  nodeText,
  nodeTrigger,
  progressJoin,
  progressStr,
  scalarText,
};
