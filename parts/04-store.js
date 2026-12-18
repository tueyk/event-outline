    // ==================== 3. 存储 ====================

    function getSettings() {
        const context = ctx();
        if (!context) return structuredClone(DEFAULT_SETTINGS);
        if (!context.extensionSettings[MODULE]) {
            context.extensionSettings[MODULE] = structuredClone(DEFAULT_SETTINGS);
        }
        const s = context.extensionSettings[MODULE];
        // 补默认值（升级时新字段缺失）
        s.apiProfiles = s.apiProfiles || structuredClone(DEFAULT_SETTINGS.apiProfiles);
        // 至少保住「跟随酒馆主连接」这一档，否则选不到任何配置
        if (!Array.isArray(s.apiProfiles) || !s.apiProfiles.length) {
            s.apiProfiles = structuredClone(DEFAULT_SETTINGS.apiProfiles);
        }
        if (!s.apiProfiles.some(p => p && p.id === 'main')) {
            s.apiProfiles.unshift(structuredClone(DEFAULT_SETTINGS.apiProfiles[0]));
        }
        // 生成需求（2026-11-30 需求 §4.39）：一律纠正成字符串，升级上来的存档没有就补空串。
        // 同日从 wording.requirement 改成 genRequirement，旧值一次性搬过来，不静默丢。
        if (typeof s.genRequirement !== 'string') {
            const legacy = (s.wording && typeof s.wording === 'object') ? s.wording.requirement : '';
            s.genRequirement = typeof legacy === 'string' ? legacy : '';
            if (s.wording && typeof s.wording === 'object') delete s.wording;
        }
        // 「用酒馆里的连接」这一档已取消（2026-11-02）：留着它也选不出正确的连接源，
        // 所以旧配置直接删掉，只写一条日志说明，不静默处理
        const deadProfiles = s.apiProfiles.filter(p => p && p.mode === 'tavern');
        if (deadProfiles.length) {
            s.apiProfiles = s.apiProfiles.filter(p => !p || p.mode !== 'tavern');
            log('已移除 ' + deadProfiles.length + ' 个「用酒馆里的连接」旧配置（'
                + deadProfiles.map(p => p.name || p.id).join('、') + '），该方式已取消');
        }
        if (!s.activeProfileId || !s.apiProfiles.some(p => p && p.id === s.activeProfileId)) {
            s.activeProfileId = 'main';
        }
        s.ui = Object.assign(structuredClone(DEFAULT_SETTINGS.ui), s.ui || {});
        s.tracker = Object.assign({}, DEFAULT_SETTINGS.tracker, s.tracker || {});
        s.retention = Object.assign({}, DEFAULT_SETTINGS.retention, s.retention || {});
        s.memory = Object.assign({}, DEFAULT_SETTINGS.memory, s.memory || {});
        s.npcActivity = Object.assign({}, DEFAULT_SETTINGS.npcActivity,
            (s.npcActivity && typeof s.npcActivity === 'object') ? s.npcActivity : {});
        // 后加的一组也要补：老对话的设置里没有这一项，
        // 不补的话 s.worldbook 是 undefined，下面直接读 .maxChars 会抛异常
        // （2026-11-22：llm 嵌套组合并已随「LLM 选条目」拆出一期一并删除）
        s.worldbook = Object.assign({}, DEFAULT_SETTINGS.worldbook, s.worldbook || {});
        if (!Array.isArray(s.worldbook.blockedEntries)) s.worldbook.blockedEntries = [];
        s.preset = Object.assign({}, DEFAULT_SETTINGS.preset, s.preset || {});
        return s;
    }

    function saveSettings() {
        const context = ctx();
        if (context && context.saveSettingsDebounced) context.saveSettingsDebounced();
    }

    function getMeta() {
        const context = ctx();
        if (!context) return null;
        // 2026-11-10 修（评审原第 19 条）：存档里的这一块是外部数据，可能被手工改坏或来自老版本，
        // 原来是「没有就建」，但存着 null、字符串、数组时会把那个值原样返回，
        // 调用方接着 `.events` 就抛「Cannot read properties of null」——整个面板直接崩。
        // 这里只认对象，别的类型一律重建。
        const holder = context.chatMetadata;
        if (!holder || typeof holder !== 'object') return null;
        let m = holder[MODULE];
        if (!m || typeof m !== 'object' || Array.isArray(m)) m = { version: 1, currentEventId: null, events: {} };
        holder[MODULE] = m;
        if (!m.events || typeof m.events !== 'object' || Array.isArray(m.events)) m.events = {};
        // 2026-12-02：运行日志的存档标记。只有它存在才说明这份存档按新口径整体重写过一遍
        // （原来只有警告与错误、单条截 500 字），老存档首次触发时整体清空一次再按新口径累积。
        if (typeof m.logsSchema !== 'number' || m.logsSchema < 2) {
            m.logsSchema = 2;
            m.logs = [];
        }
        return m;
    }
    function saveMeta() {
        const context = ctx();
        if (context && context.saveMetadataDebounced) context.saveMetadataDebounced();
    }

    /**
     * 立即存盘的 saveMeta（2026-12-03 危晓：opencode 会话号丢了）。
     *
     * saveMetadataDebounced 有一秒防抖，而取会话号要连着改好几个键（链名一把、链 id 一把、
     * 搬完再存一次）。几次防抖叠成一两次整份重写，重写的内容却是最先派生、最旧的那份元数据，
     * 后取的号跟着旧快照一起被丢掉——实测骨架的号进了存档，节点的号没了。
     * 存盘由酒馆的 saveMetadata 负责（整份聊天重写，代价与普通存盘一样），只在取/搬会话号时用，
     * 不替换其它地方的一秒防抖。拿不到这个入口就退回防抖，晚一点也比不存强。
     */
    function saveMetaNow() {
        const context = ctx();
        if (!context) return;
        if (typeof context.saveMetadata === 'function') context.saveMetadata();
        else if (typeof context.saveMetadataDebounced === 'function') context.saveMetadataDebounced();
    }

    /**
     * 链骨架的存取（2026-11-10 危晓要）。
     *
     * 原来骨架只放在 S.chainDraft 这个内存变量里，刷新页面就没了，
     * 用户在预览里改过的时间压力、基调、节点名也跟着丢，得重新生成一次才能接着做。
     * 现在落到 chatMetadata 里，跟事件存档同一个地方——这样它天然跟着对话走，
     * 换角色卡不会串到别人身上。
     *
     * 只存「当前这一个」骨架：再次生成会覆盖，不保留历史。链本身有几个节点、
     * 节点事件生成到第几个（generated）也一并存，刷新回来能接着往下做。
     */
    function saveChainDraft(d) {
        const m = getMeta();
        if (!m) return;
        if (!d || !d.chain) { delete m.chainDraft; saveMeta(); return; }
        // running / 进度这类运行态不存，刷新回来一律当成没在跑
        m.chainDraft = {
            chain: d.chain,
            problems: Array.isArray(d.problems) ? d.problems : [],
            raw: String(d.raw || ''),
            chainId: d.chainId || ('chain_' + Date.now().toString(36)),
            generated: Array.isArray(d.generated) ? d.generated.map(x => ({
                id: x && x.id, pos: x && x.pos,
            })) : [],
            // 2026-12-04 审查修：参数指纹一并存（见 loadChainDraft）
            prefsFingerprint: String(d.prefsFingerprint || ''),
            savedAt: new Date().toISOString(),
        };
        saveMeta();
    }

    /** 读回存着的链骨架；没有就返回 null */
    function loadChainDraft() {
        const m = getMeta();
        const saved = m && m.chainDraft;
        if (!saved || !saved.chain) return null;
        return {
            chain: saved.chain,
            problems: Array.isArray(saved.problems) ? saved.problems : [],
            raw: String(saved.raw || ''),
            rawOpen: false,
            chainId: saved.chainId || ('chain_' + Date.now().toString(36)),
            // 2026-12-04 审查修：参数指纹要跟着骨架一起存。不存的话刷新后读回来是空串，
            // carry() 拿空指纹去 sessionForRun，会被当成「参数变了」当场换一个新号。
            prefsFingerprint: String(saved.prefsFingerprint || ''),
            // generated 里存的只有 id/pos，用的时候按 id 回查事件对象
            generated: Array.isArray(saved.generated) ? saved.generated : [],
            running: false,
            cur: 0,
        };
    }

    /** 丢掉存着的链骨架 */
    function clearChainDraft() {
        const m = getMeta();
        if (!m) return;
        delete m.chainDraft;
        saveMeta();
    }
    /** 写一条存档日志（2026-12-02，当日两改）。
     *
     * 运行日志默认只在内存里，刷新就没了；11-30 那次解析失败事后翻不到现场，
     * 所以另存一份进聊天元数据。只写内存那份的 pushRuntimeLog 不动它
     * （它写完再由 pushRuntimeLog 调这里），两者各存各的。
     *
     * 2026-12-02 自审后改了两处：
     *   1) 记到日期。原来只留 HH:MM:SS，跨天回看分不清是哪个上午的。
     *   2) 不逐条存盘。一条日志就调一次 saveMeta()，防抖只有 1 秒，而 saveMetadata()
     *      等价于整份聊天文件重写；生成失败时日志常常成串来，等于连着重写几次。
     *      改成先进内存缓冲（ARCHIVE_LOG_MAX 条，超出丢最旧的），3 秒内攒成一次再落盘，
     *      生成收尾时由 settleArchivedLogs() 立即落一次。
     *
     * 2026-12-02（危晓）：原先只存警告与错误、单条截 500 字；现在所有等级都存，
     * 正文不截断，与内存那份同口径。
     */
    const ARCHIVE_LOG_MAX = 500;
    // 正文一律存原文：截断后的日志常常刚好切掉报错末尾那半句，等于存了也没用
    // 待落盘的存档日志（只在这个模块里用，不进 S）
    const archivePending = [];
    // 合并成一次写的等待时长：开发里一次生成可能出好几条日志，1 秒防抖叠上就是连着几次整份重写
    const ARCHIVE_LOG_FLUSH_MS = 3000;
    let archiveTimer = null;
    // settleArchivedLogs() 执行期间置真：这期间再来的日志立即落盘，不再另排定时器
    let archiveSettling = false;

    /** 把缓冲里的存档日志并进聊天元数据。失败返回 false，缓冲不清空，下次再试 */
    function flushArchivedLogs() {
        if (!archivePending.length) return true;
        const m = getMeta();
        if (!m) return false;
        if (!Array.isArray(m.logs)) m.logs = [];
        for (const e of archivePending) m.logs.push(e);
        archivePending.length = 0;
        if (m.logs.length > ARCHIVE_LOG_MAX) m.logs.splice(0, m.logs.length - ARCHIVE_LOG_MAX);
        // 缓冲本身也留住最近 N 条，落盘失败时不至于无限涨
        saveMeta();
        return true;
    }

    function archiveLog(level, text) {
        const d = new Date();
        const two = (v) => String(v).padStart(2, '0');
        const entry = {
            at: two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()),
            date: d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()),
            level,
            text: String(text == null ? '' : text),
        };
        archivePending.push(entry);
        if (archivePending.length > ARCHIVE_LOG_MAX) archivePending.splice(0, archivePending.length - ARCHIVE_LOG_MAX);

        // 落盘节流：同一次生成里成串的警告合并成一次写；标签页切到后台时定时器会被节流，
        // 那时候立即写一次，免得关页面时最后几条丢在缓冲里。
        const hidden = (typeof document !== 'undefined') && document.hidden === true;
        if (archiveSettling) return flushArchivedLogs();
        if (hidden) return flushArchivedLogs();
        if (archiveTimer) return true;
        archiveTimer = setTimeout(() => {
            archiveTimer = null;
            try { flushArchivedLogs(); } catch (e) { /* 存盘失败就留在缓冲里，下次写入时再试 */ }
        }, ARCHIVE_LOG_FLUSH_MS);
        return true;
    }

    /** 生成/盘点这类长动作收尾时调用：立刻把攒下的日志写进存档，不等定时器 */
    function settleArchivedLogs() {
        if (archiveTimer) { clearTimeout(archiveTimer); archiveTimer = null; }
        if (!archivePending.length) return true;
        archiveSettling = true;
        let ok = true;
        try { ok = flushArchivedLogs(); } catch (e) { ok = false; }
        archiveSettling = false;
        if (!ok) {
            // 落盘失败留痕迹：否则日志页显示「有存档」，实际什么都没写进去
            try { warn('存档日志写入失败，暂存在内存里，下次有新的日志时会再试一次'); } catch (e) { /* 日志本身也坏了就不再递归 */ }
        }
        return ok;
    }

    /** 日志页渲染前调用：攒着的日志当场落盘，页面上看到的与存档里的一致 */
    function flushArchivedLogsOnView() {
        if (!archivePending.length) return true;
        if (archiveTimer) { clearTimeout(archiveTimer); archiveTimer = null; }
        try { return flushArchivedLogs(); } catch (e) { return false; }
    }
    function getArchivedLogs() {
        const m = getMeta();
        return (m && Array.isArray(m.logs)) ? m.logs : [];
    }

    /**
     * opencode 会话 ID 表（2026-12-02 危晓）。
     *
     * 为什么要有：opencode 的 Go 订阅把所有会话攒在一个配额池里，同一件事的请求如果每次换一个会话，
     * 服务端就把它当成若干个新会话，账越记越乱。一件事一个 ID，它才认得出来是一回事。
     *
     * 粒度（2026-12-04 危晓定稿）：一件事 = 同一套参数下的同一次生成。
     *   - 单事件：键是事件名，值里带参数指纹；名字与指纹都没变就复用号，任一变了就换新号。
     *   - 事件链：键是链名，规则同上。
     * 于是「参数没变就复用同一个号」在两边是一条规则，不再各写一套。
     *
     * 表放在聊天元数据里，跟事件、链骨架、日志并列——跟着对话走，换角色卡不会串。
     */
    function sessionTables(m) {
        if (!m || typeof m !== 'object') return { byChain: {}, byEvent: {} };
        const fix = (v) => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
        // 沿用旧对象：另一处拿到的引用不会因为这里重建而失效
        if (!m.ocSessions) m.ocSessions = {};
        m.ocSessions.byChain = fix(m.ocSessions.byChain);
        m.ocSessions.byEvent = fix(m.ocSessions.byEvent);
        return m.ocSessions;
    }

    /** 参数表里只有默认值的项不算「用户改过」，算指纹之前先剔掉 */
    function isBlankPrefValue(v) {
        if (v === undefined || v === null || v === '') return true;
        if (Array.isArray(v)) return v.length === 0;
        if (typeof v === 'object') return Object.keys(v).length === 0;
        return false;
    }

    /**
     * 参数指纹：把用户真正填过的东西按固定键序排成一行，再算一个短哈希。
     *
     * 三条口径（2026-12-04 危晓定）：
     *   1. 用户能改的参数全算——事件名、类型、期望结局、走向、委托、收获、各类型专属参数；
     *   2. 空值先剔掉，参数表后来增删一个默认空值的键，不会把已有数据的指纹改掉；
     *   3. 空对象按空处理，链的 __chainContract 这类占位不会被当成填写。
     * 键序固定（对象按键名排序）是为了同样的内容永远得到同样的指纹。
     */
    function prefsFingerprint(obj) {
        const norm = (v) => {
            if (Array.isArray(v)) return v.map(norm);
            if (v && typeof v === 'object') {
                const out = {};
                Object.keys(v).sort().forEach((k) => {
                    const x = norm(v[k]);
                    if (!isBlankPrefValue(x)) out[k] = x;
                });
                return out;
            }
            return v;
        };
        const text = JSON.stringify(norm(obj || {}));
        let h = 0x811c9dc5;
        for (let i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i);
            h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
        }
        return ('00000000' + h.toString(16)).slice(-8) + ':' + text.length.toString(16);
    }

    /**
     * 按「名字 + 参数指纹」取会话 ID（2026-12-04 危晓定稿）。
     *
     * 名字与指纹都和上次一样就返回原来的号，任一不一样就换一个新号并覆盖记录。
     * 返回 { sid, reused }，reused 表示这一次是不是「同一套参数下的第二次」——
     * 提示词里那句「这是重做」就挂在这个返回值上，所以它必须由取号这一处给出，
     * 别的地方再比一遍容易和这里算出两个结论。
     */
    function sessionForRun(kind, name, fingerprint) {
        const k = String(name == null ? '' : name).trim();
        const fp = String(fingerprint || '');
        if (!k) return { sid: '', reused: false };
        const m = getMeta();
        if (!m) return { sid: '', reused: false };
        const t = sessionTables(m);
        const bucket = kind === 'chain' ? t.byChain : t.byEvent;
        const rec = bucket[k];
        let cur = '';
        let oldFp = '';
        if (rec && typeof rec === 'object') {
            cur = String(rec.sid || '').trim();
            oldFp = String(rec.fp || '');
        } else if (typeof rec === 'string') {
            // 旧存档里这个位置直接存的是号本身，没有指纹。按「指纹不符」处理：
            // 宁可多换一次号，也不要把两套不同参数混进同一个会话。
            cur = String(rec).trim();
        }
        if (cur && oldFp && oldFp === fp) return { sid: cur, reused: true };
        const made = newSessionId();
        bucket[k] = { sid: made, fp, at: new Date().toISOString() };
        return { sid: made, reused: false };
    }

    /** 只查不建：这条链名底下记着的号（给需要搬号的地方用），没有就返回空串 */
    function peekSessionForRun(kind, name) {
        const k = String(name == null ? '' : name).trim();
        if (!k) return '';
        const m = getMeta();
        if (!m || !m.ocSessions) return '';
        const bucket = kind === 'chain' ? m.ocSessions.byChain : m.ocSessions.byEvent;
        const rec = bucket && bucket[k];
        if (!rec) return '';
        return String((rec && typeof rec === 'object') ? (rec.sid || '') : rec).trim();
    }

    /**
     * 现造一个会话 ID。
     * 形状与 opencode 自己的会话 ID 一致（ses_ 加 26 位小写十六进制），
     * 这样服务端不需要为「外部给的 ID」准备另一套格式。
     * 没有 crypto.getRandomValues 的老环境退回 Math.random——它只用于区分会话，不用于安全。
     */
    function newSessionId() {
        const bytes = new Uint8Array(13);
        try {
            if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
            else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        } catch (e) {
            for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        let hex = '';
        for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
        return 'ses_' + hex.slice(0, 26);
    }

    /**
     * 取（没有就建）某个键的会话 ID。
     *
     * 2026-12-03 改：原来建完顺手 saveMeta() —— 一秒防抖叠起来时，落盘的是「取号之前」那份
     * 快照，刚建的号反而被冲掉（实测骨架的号在、节点的号没了）。
     * 现在只把号写进当前这份元数据，存盘交给调用方：几次改动合成一次 saveMeta，
     * 谁都知道这一次写完就带上了。只取号不建时，不产生任何写入。
     */
    function ensureSessionMap(kind, key) {
        const k = String(key == null ? '' : key).trim();
        if (!k) return '';
        const m = getMeta();
        if (!m) return '';
        const t = sessionTables(m);
        const bucket = kind === 'chain' ? t.byChain : t.byEvent;
        const cur = String(bucket[k] || '').trim();
        if (cur) return cur;
        bucket[k] = newSessionId();
        return bucket[k];
    }

    function getSessionMap(kind, key) {
        const k = String(key == null ? '' : key).trim();
        if (!k) return '';
        const m = getMeta();
        if (!m) return '';
        const t = sessionTables(m);
        return String((kind === 'chain' ? t.byChain : t.byEvent)[k] || '');
    }

    /**
     * 删掉某个键的会话 ID。事情结束了才调这里：完结、废弃、丢弃、整条链生成完。
     * 返回是否真的删掉了东西（界面要据此决定要不要存盘）。
     */
    function dropSessionMap(kind, key) {
        const k = String(key == null ? '' : key).trim();
        if (!k) return false;
        const m = getMeta();
        if (!m || !m.ocSessions) return false;
        const bucket = kind === 'chain' ? m.ocSessions.byChain : m.ocSessions.byEvent;
        if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, k)) return false;
        delete bucket[k];
        saveMeta();
        return true;
    }

    /**
     * 清理残留条目：清掉所有找不到出处的 key。
     * 正常走销毁路径时不会留下东西；这一层是兜底——历史保留策略、手改存档、
     * 中途报错都可能让某个条目变成孤儿，不清就会一直留在聊天文件里。
     * 每次生成开始时调一次。
     *
     * 2026-12-04 改（危晓定「参数没变就复用同一个号」）：键从事件 id、chainId 换成了
     * 事件名与链名，判断孤儿不能再看有没有对应的事件——单事件那一栏的键本来就不是 id 了。
     * 现在的规则是：这两栏一律保留，因为它们记录的是「上一版是用什么参数做的」，
     * 参数不变时下次要拿它复用同一个号；清掉就等于把这件事忘掉。
     * 真正该清的只有一处：链被丢弃时按链名删（见 12-ui.js「丢弃这条链」那段），
     * 单事件那边的键跟着对话走，数量与用户换过的名字一样多，不会无限长。
     */
    function pruneSessionMaps() {
        // 保留全部条目：这里是兜底入口，只数不删。
        const m = getMeta();
        if (!m || !m.ocSessions) return 0;
        sessionTables(m);
        return 0;
    }

    function clearArchivedLogs() {
        const m = getMeta();
        if (!m) return;
        m.logs = [];
        saveMeta();
    }

    function listEvents() {
        const m = getMeta();
        if (!m) return [];
        return Object.values(m.events).map(healOutline).sort((a, b) =>
            String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    }

    /**
     * 状态的界面文字（2026-11-27，需求 §4.33）。
     * 以前界面与状态卡都是把 status 原样拼进去，新增状态会让用户直接看到英文。
     * 归到一张表，界面、状态卡、对账报告三处都从这里取。
     */
    const STATUS_LABELS = {
        draft: '待选',
        active: '进行中',
        queued: '排队中',
        completed: '已完结',
        abandoned: '已废弃',
        orphaned: '条目已丢失',
        superseded: '已被后续取代',
    };
    function statusLabel(status) {
        const k = String(status || '');
        return STATUS_LABELS[k] || k;
    }

    function getCurrentEvent() {
        const m = getMeta();
        if (!m || !m.currentEventId) return null;
        return healOutline(m.events[m.currentEventId] || null);
    }

    /**
     * 补齐事件卡上的 tracker（2026-11-27 修：盘点页崩在 triggeredNodes 上）。
     *
     * 根因：链节点的草稿在 11-flow.js 里创建时没有带 tracker，只有单事件草稿带了。
     * 于是「采用一条链」之后当前事件没有 tracker，盘点页与盘点流程读它的
     * triggeredNodes 直接抛 Cannot read properties of undefined。
     * 这里按需补齐且不覆盖已有键——老卡、链卡都在读的时候被治好。
     */
    function ensureTracker(ev) {
        if (!ev) return ev;
        const blank = () => ({
            triggeredNodes: [], pendingNodes: [], progress: [], refutedMisleads: [],
            offPathBranches: [], nodeVetoed: [], autoCommitted: [], manualNotes: '',
        });
        const t = ev.tracker;
        if (!t || typeof t !== 'object' || Array.isArray(t)) { ev.tracker = blank(); return ev; }
        for (const [k, v] of Object.entries(blank())) {
            if (Array.isArray(v)) { if (!Array.isArray(t[k])) t[k] = v; }
            else if (typeof t[k] !== 'string') t[k] = v;
        }
        return ev;
    }

    /**
     * 修复旧事件卡：早期版本的 YAML 解析器不认识 `key: |` 块标量，
     * 解析结果只剩几个标量键，nodes / characters / paths 全丢。
     * 原始输出一直完整保存着，这里发现结构不完整就重新解析一次。
     */
    function healOutline(event) {
        if (!event) return event;
        ensureTracker(event);
        // 旧事件卡的偏好字段（commissionLevel 等）迁移到新结构
        if (event.prefs) normalizePrefs(event.prefs);
        // 2026-11-26：casualty 里的 expect（预计伤亡）改名 forecast，老数据在这里搬
        // 2026-12-04：入口改成 normalizeOutlineFields，顺带抹掉 objectives[].gain 的编号与数值
        if (event.outline) normalizeOutlineFields(event.outline);
        // 质量判定规则变了（例如模型的节点正文键名是 points_to 而旧规则只认 info），
        // 旧结论可能已经不成立，按当前规则重判一次，避免红色警示一直挂着
        if (event.outline) event.parseQuality = checkOutlineQuality(event.outline);
        if (!event.outlineRaw) return event;
        const o = event.outline || {};
        // 2026-11-05 M2 评审：M2 之后 nodes 在 structure 里，还按顶层读会恒判「坏了」。
        //
        // 2026-11-10 修（评审 P1-10）：原来只认 nodes，战斗、探险这些本来就没有 nodes 的类型
        // 每次加载都被判「坏了」，白跑一遍重解析，重解析读出来的当然还是没有 nodes，于是下次继续重跑。
        // 现在按这个类型自己的 spec 判：它要求的那些内层键里，只要有一个真的解析出了东西，
        // 就算这卡没坏。类型认不出来时退回看有没有任何内层键，别一律判坏。
        const looksBroken = (() => {
            const mainType = String((o.event_type && o.event_type.primary)
                || event.mainType || '').trim();
            const spec = innerKeysOf(mainType);
            const keys = spec.known && spec.required.length ? spec.required : null;
            const inner = outlineInner(o) || {};
            if (keys) {
                return keys.every((k) => {
                    const v = inner[k];
                    if (v === undefined || v === null) return true;
                    if (Array.isArray(v)) return v.length === 0;
                    if (typeof v === 'string') return v.trim() === '';
                    if (typeof v === 'object') return Object.keys(v).length === 0;
                    return false;
                });
            }
            // 类型认不出来：只要有任何一个内层键解析出了内容，就当它没坏
            const anyFilled = Object.keys(inner).some((k) => {
                const v = inner[k];
                if (v === undefined || v === null) return false;
                if (Array.isArray(v)) return v.length > 0;
                if (typeof v === 'string') return v.trim() !== '';
                if (typeof v === 'object') return Object.keys(v).length > 0;
                return true;
            });
            return !anyFilled;
        })();
        if (!looksBroken) return event;
        try {
            const re = parseOutline(event.outlineRaw).parsed;
            const n = innerNodesOf(re).length;
            if (n > 0) {
                event.outline = re;
                event.parseQuality = checkOutlineQuality(re);
                log(`事件「${event.name}」的大纲已按新解析器重建：${n} 个信息节点`);
            }
        } catch (e) {
            warn(`事件「${event.name}」的大纲重建失败：${e && e.message || e}`);
        }
        return event;
    }
