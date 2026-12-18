    // ==================== 4. 世界书 ====================

    let writeChain = S.writeChain; // 引用指向 S，值统一存 S

    function withWriteLock(fn) {
        const run = S.writeChain.then(fn, fn);
        S.writeChain = run.catch(() => { });
        return run;
    }


    /**
     * 世界书读取的内存缓存。
     *
     * 跨链路读一本两三 MB 的书要几百毫秒到几秒，而同一本书在一次生成流程里内容是不变的：
     * 链式生成的多个节点会连着调 gatherContext，每次重读全书纯属浪费。
     *
     * 失效认三个动作：本扩展自己写书（writeWorldBook 里清掉）、用户在界面里点刷新
     * （clearWorldBookCache），以及**每次生成流程开始**（beginWorldBookSession）。
     * 最后这条是 2026-11-22 按需求 §4.7 补的：不做跨生成缓存——酒馆没有版本号接口，
     * 拿不到「书被别处改过」的时机，跨生成留着只会读到旧快照（表现为刚改的条目带不进来）。
     * 所以缓存的生命周期是「一次生成流程」，不是整个会话。
     */
    const worldBookCache = new Map();
    /** 清掉某本书的缓存，传空则全清 */
    function clearWorldBookCache(name) {
        if (name == null) worldBookCache.clear();
        else worldBookCache.delete(String(name));
    }
    /**
     * 一次生成流程的开始：把上一轮读到的书全部作废。
     * 流程内（链式生成的每个节点）继续复用同一份，流程结束不主动清——下一次开始时会清。
     */
    function beginWorldBookSession() {
        worldBookCache.clear();
        // 2026-11-22 二期：纪要取用结果也按「一轮生成」作废，别把上一轮的状态表/纪要
        // 当成这一轮的（键里已有楼层数与设置，这里是更早的一道闸）
        if (typeof resetJiyaoMemo === 'function') resetJiyaoMemo();
    }

    /**
     * 最近一次取用的结论，给设置页显示用（需求 §9.2：单条超限 / 筛完为空 / 蓝灯超预算
     * 这三类必须日志、设置页、生成面板结果区三处都能看到；结果区已有，日志已有，
     * 设置页缺的就是这一份"上次怎么了"）。
     * 只在内存里留最后一次，重启即失效，与需求"设置页能看到上次取用结论"一致。
     */
    let lastWorldBookResult = null;
    function rememberWorldBookResult(info) {
        lastWorldBookResult = info || null;
    }
    function getLastWorldBookResult() {
        return lastWorldBookResult;
    }
    async function readWorldBook(name) {
        const key = String(name);
        if (worldBookCache.has(key)) return worldBookCache.get(key);
        const res = await fetch('/api/worldinfo/get', {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': 'application/json' }, headers()),
            body: JSON.stringify({ name }),
        });
        if (!res.ok) throw new Error(`读取世界书失败 HTTP ${res.status}`);
        const data = await res.json();
        worldBookCache.set(key, data);
        return data;
    }

    async function writeWorldBook(name, data) {
        const res = await fetch('/api/worldinfo/edit', {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': 'application/json' }, headers()),
            body: JSON.stringify({ name, data }),
        });
        if (!res.ok) throw new Error(`写入世界书失败 HTTP ${res.status}`);
        // 写完立刻作废这本书的内存缓存：写后回读校验必须读到刚落盘的内容，
        // 缓存若还是旧的，回读校验会拿写入前的快照去比，等于自己骗自己。
        clearWorldBookCache(name);
        // 2026-11-19：书改了，设置页那份条目快照也过期了（新写的条目要能被看到、能进屏蔽列表）。
        // 这里只作废缓存，不主动重读——设置页若开着，下一次取数自然会重读；没开就别白白请求。
        invalidateSettingsEntries();
        return await res.json();
    }

    /** 简易稳定哈希，用于内容比对 */
    function hashString(str) {
        let h1 = 0x811c9dc5;
        let h2 = 0x01000193;
        for (let i = 0; i < str.length; i++) {
            const c = str.charCodeAt(i);
            h1 = (h1 ^ c) * 0x01000193 >>> 0;
            h2 = (h2 + c * (i + 1)) >>> 0;
        }
        return h1.toString(16) + '-' + h2.toString(16) + '-' + str.length;
    }

    function entryFingerprint(entry) {
        return hashString([
            String(entry.content || ''),
            String(entry.comment || ''),
            entry.constant ? 1 : 0,
            entry.disable ? 1 : 0,
            Array.isArray(entry.key) ? entry.key.join('|') : '',
        ].join('\u0000'));
    }

    /** 该条目是否由 shujuku 动态维护（它会每轮增删，不能纳入比对） */
    function isForeignManagedEntry(entry) {
        return String(entry && entry.comment || '').startsWith(SHUJUKU_EXPORT_PREFIX);
    }

    /**
     * 快照我们需要保护的外部条目。
     * 排除两类：
     *   1. 本扩展自己的事件条目（ENTRY_PREFIX）
     *   2. shujuku 动态维护的 TavernDB-ACU-CustomExport- 条目
     * 剩下的是用户手写的设定，这些必须逐字节不变。
     */
    function snapshotForeignEntries(data) {
        const map = new Map();
        const entries = (data && data.entries) || {};
        for (const [uid, entry] of Object.entries(entries)) {
            const comment = String(entry && entry.comment || '');
            if (comment.startsWith(ENTRY_PREFIX)) continue;
            if (isForeignManagedEntry(entry)) continue;
            map.set(String(uid), entryFingerprint(entry));
        }
        return map;
    }

    function verifyForeignEntriesUnchanged(before, afterData) {
        const after = snapshotForeignEntries(afterData);
        const problems = [];
        for (const [uid, hash] of before) {
            if (!after.has(uid)) {
                problems.push(`uid=${uid} 消失`);
            } else if (after.get(uid) !== hash) {
                problems.push(`uid=${uid} 内容变化`);
            }
        }
        return problems.length ? { ok: false, reason: problems.slice(0, 3).join('；') } : { ok: true };
    }

    /** 找下一个可用 uid */
    function nextUid(data) {
        let max = -1;
        for (const uid of Object.keys(data.entries || {})) {
            const n = Number(uid);
            if (Number.isFinite(n) && n > max) max = n;
        }
        return max + 1;
    }

    /**
     * 事件条目的世界书顺序值。设置里改的就是这个数（默认 200，见 DEFAULT_SETTINGS.worldbook.entryOrder）。
     * order 越大越靠前：列表按它排，↑Char 那一组也按它决定谁先拼进提示词。
     * 取值不合法（不是数字、越界）时退回 200，别让一条坏设置把条目写进 queue 外面。
     */
    function eventOrderValue() {
        const v = Number((getSettings().worldbook || {}).entryOrder);
        if (!Number.isFinite(v)) return DEFAULT_ENTRY_ORDER;
        return Math.min(MAX_ENTRY_ORDER, Math.max(0, Math.round(v)));
    }

    function buildEntry(uid, content, comment) {
        return {
            uid,
            key: [],
            keysecondary: [],
            comment,
            content,
            constant: true,
            vectorized: false,
            selective: true,
            selectiveLogic: 0,
            addMemo: true,
            order: eventOrderValue(),
            position: 0,
            disable: false,
            excludeRecursion: false,
            preventRecursion: false,
            delayUntilRecursion: false,
            probability: 100,
            useProbability: true,
            depth: 4,
            group: '',
            groupOverride: false,
            groupWeight: 100,
            scanDepth: null,
            caseSensitive: null,
            matchWholeWords: null,
            useGroupScoring: null,
            automationId: '',
            role: 0,
            sticky: 0,
            cooldown: 0,
            delay: 0,
            displayIndex: uid,
        };
    }

    /**
     * 写入或更新事件条目。返回 {uid}
     * 只在 entries 里新增/更新事件前缀条目，其余严格不动。
     *
     * 2026-11-02 去掉了「写前快照」：那份快照写进 sessionStorage 之后全文没有任何读取路径，
     * 整本世界书（实测这一本 2.7MB 量级）每写一次就多占一份配额，key 还永不清理，
     * 配额一满就静默失败。真正在保护外部条目的是下面的写后校验（foreignBefore/verifyForeignEntriesUnchanged），
     * 它逐条比对本次改动之外的所有条目，比一份没人读的快照更能兜住问题。
     */
    async function upsertEventEntry(bookName, content, comment, existingUid, event) {
        return withWriteLock(async () => {
            const data = await readWorldBook(bookName);
            if (!data || !data.entries) throw new Error('世界书数据无效');

            const foreignBefore = snapshotForeignEntries(data);
            let uid = existingUid;

            // 传了事件对象就重新定位：世界书可能被别的插件重排过 uid，
            // 记下的编号未必还指着自己那条，照着旧编号写会覆盖别人的条目。
            //
            // 2026-11-10 修（评审 P1-8）：记下的编号认不出来时，原来会把 existingUid 原样留着，
            // 后面只要那个编号上还是一条 ▸事件 条目，就照样覆盖写入——那条可能是别人的。
            // 认不出来就该老老实实当新增：多一条看得见、删得掉；顶掉别人的条目是静默丢内容。
            if (event) {
                const found = findEventEntryUid(data, event);
                if (found != null) {
                    if (String(found) !== String(existingUid)) {
                        // 2026-11-27 真机：链的第 2 节接续时打出「记录 uid=null，实际 uid=611」，
                        // 看着像出错，其实是书里已有一条同名条目（上一轮采用留下的），这次直接续写它。
                        // 两种情况的成因完全不同，分开说，别让人误以为编号漂了。
                        if (existingUid == null) {
                            warn(`事件「${event.name}」在世界书中已存在同名条目（uid=${found}），本次续写该条目，不再新增`);
                        } else {
                            warn(`事件「${event.name}」的条目编号已变：记录 uid=${existingUid}，实际 uid=${found}，按实际位置写入`);
                        }
                    }
                    uid = found;
                } else {
                    if (existingUid != null) {
                        warn(`事件「${event.name}」的记录 uid=${existingUid} 已认不出来（名字或对话对不上），本次按新增处理，不覆盖那个编号上的内容`);
                    }
                    uid = null;
                }
            }
            // 那几项用户可能在酒馆界面里手动调过，扩展没资格覆盖。
            const wantOrder = eventOrderValue();
            for (const [k, e] of Object.entries(data.entries)) {
                if (!e || !String(e.comment || '').startsWith(ENTRY_PREFIX)) continue;
                if (Number(e.order) !== wantOrder) {
                    debug(`事件条目 uid=${k} 的顺序 ${e.order} → ${wantOrder}`);
                    e.order = wantOrder;
                }
            }

            let wasUpdate = false;
            if (uid != null && data.entries[uid] &&
                String(data.entries[uid].comment || '').startsWith(ENTRY_PREFIX)) {
                data.entries[uid].content = content;
                data.entries[uid].comment = comment;
                data.entries[uid].constant = true;
                wasUpdate = true;
            } else {
                uid = nextUid(data);
                data.entries[uid] = buildEntry(uid, content, comment);
            }

            await writeWorldBook(bookName, data);
            // 更新还是新增，看实际走了哪条路，不看传进来的值：
            // 传了记录但认不出来时会按新增走，那时说「更新」是错的。
            log(`世界书已写入「${bookName}」：${wasUpdate ? '更新' : '新增'}条目 uid=${uid}，正文 ${String(content).length} 字`);
            debug(`世界书写入明细：条目总数 ${Object.keys(data.entries).length}，本次改动 uid=${uid}`);

            // 回读校验
            const after = await readWorldBook(bookName);
            const check = verifyForeignEntriesUnchanged(foreignBefore, after);
            if (!check.ok) {
                // 明细（含 uid）只进日志；界面上说「有别的条目被改动」就够，uid 用户不认识
                error(`世界书写后校验失败：${check.reason}`);
                // 2026-11-10 修（评审 P1-9）：抛出前把 uid 挂到错误上。
                // 内容这时已经真的写进世界书了，说「已中止」是假的——它没中止，是写完了才发现别处被动了。
                // 挂上 uid 让调用方能记账：不记的话，这本书里留着一条内容正确、
                // 扩展却不知道属于谁的事件条目，下次采用会在旁边再写一条重复的。
                const err = new Error('世界书写后校验失败：有其他条目内容被改动。本次内容已写入世界书，请先刷新页面检查再决定是否保留');
                err.uid = uid;
                err.written = true;
                throw err;
            }
            if (!after.entries[uid] || String(after.entries[uid].content || '') !== String(content)) {
                error(`世界书回读内容不一致：uid=${uid}，期望 ${String(content).length} 字，实际 ${String((after.entries[uid] || {}).content || '').length} 字`);
                const err = new Error('世界书回读内容不一致：条目已写入，但内容与预期不符，请刷新页面核对');
                err.uid = uid;
                err.written = true;
                throw err;
            }

            return { uid };
        });
    }

    /**
     * 删除路径的唯一实现。定位、复核、删除三步必须在同一把锁里：
     * 先读出来找 uid、再另起一次写，中间隔着一次 await，别人动了世界书就可能删错条目。
     * 2026-11-10 修（评审 P1-8 / 本方案第 10 项）：
     *   - 传了 event 时按名字+对话现查，并且再复核一次 commentMatchesEvent——
     *     findEventEntryUid 的判定口径可能与删除要求不同，删之前必须确认它就是自己那条；
     *   - 只传 uid 时（测试条目清理）按 uid 删，仍校验 ▸事件 前缀。
     */
    async function deleteEventEntryLocked(bookName, uidOrEvent) {
        return withWriteLock(async () => {
            const data = await readWorldBook(bookName);
            if (!data || !data.entries) throw new Error('世界书数据无效');

            let uid;
            let expectedEvent = null;
            if (uidOrEvent && typeof uidOrEvent === 'object') {
                const event = uidOrEvent;
                const found = findEventEntryUid(data, event);
                if (found == null) {
                    warn(`事件「${event.name}」在世界书里找不到对应条目，跳过删除`);
                    return { deleted: false, reason: '条目不存在' };
                }
                if (String(event.entryUid) !== String(found)) {
                    warn(`事件「${event.name}」的条目位置与记录不符：记录 uid=${event.entryUid}，实际 uid=${found}，按实际位置删除`);
                }
                uid = found;
                expectedEvent = event;
            } else {
                uid = uidOrEvent;
            }

            const entry = data.entries[uid];
            if (!entry) {
                warn(`删除条目 uid=${uid} 时发现该条目已不存在，可能已在其他位置被删除`);
                return { deleted: false, reason: '条目不存在' };
            }
            if (!String(entry.comment || '').startsWith(ENTRY_PREFIX)) {
                error(`拒绝删除 uid=${uid}：注释「${entry.comment}」不是本扩展创建的条目`);
                throw new Error('拒绝删除：该条目不是本扩展创建的');
            }
            if (!String(entry.comment || '').startsWith(ENTRY_PREFIX)) {
                error(`拒绝删除 uid=${uid}：注释「${entry.comment}」不是本扩展创建的条目`);
                throw new Error('拒绝删除：该条目不是本扩展创建的');
            }
            // 复核这一条到底是不是它自己的（评审原第 8 条要求）。
            // 注意判定口径要和 findEventEntryUid 一致：那个函数允许两种命中——
            //   · 事件名 + chatId 都对上；或
            //   · 条目极老、没写 chatId，靠事件名唯一认出（它的第 4 步）。
            // 所以这里不能一律要求 chatId 匹配：那就把「名字对、没写 chatId」的老条目判成别人，
            // 永远删不掉，收尾后它留在世界书里没人认领。
            // 只在明确对不上时拒绝：名字不同，或双方都写了 chatId 却不是同一个。
            if (expectedEvent) {
                const cName = commentNameOf(entry.comment);
                const nameOk = !expectedEvent.name || cName === String(expectedEvent.name);
                const entryChat = (String(entry.comment || '').match(/chatId=([^｜|]*)/) || [])[1];
                const wantChat = expectedEvent.chatId == null ? '' : String(expectedEvent.chatId);
                const chatOk = !entryChat || !wantChat || String(entryChat).trim() === wantChat;
                if (!nameOk || !chatOk) {
                    error(`拒绝删除 uid=${uid}：条目注释「${entry.comment}」与事件「${expectedEvent.name}」对不上（${!nameOk ? '名字不同' : '对话不同'}）`);
                    throw new Error('拒绝删除：世界书里这一条不是该事件的条目');
                }
            }

            const foreignBefore = snapshotForeignEntries(data);
            const beforeCount = Object.keys(data.entries).length;
            delete data.entries[uid];
            await writeWorldBook(bookName, data);
            const after = await readWorldBook(bookName);
            if (after && after.entries && after.entries[uid]) {
                // 写回成功但条目还在，说明这次删除没落盘，不能报成功
                error(`删除回读校验失败：uid=${uid} 写入后仍然存在，删除未生效`);
                throw new Error('删除后回读校验失败：条目仍在世界书里，请刷新页面确认');
            }
            const check = verifyForeignEntriesUnchanged(foreignBefore, after);
            if (!check.ok) {
                error(`删除后校验失败：${check.reason}`);
                throw new Error('删除后校验失败：有其他条目内容被改动，已中止本次删除');
            }
            log(`世界书已删除事件条目 uid=${uid}，退回 ${Object.keys(foreignBefore).length} 条外部条目（总条目 ${beforeCount} → ${Object.keys((after && after.entries) || {}).length}）`);
            return { deleted: true };
        });
    }

    /** 按 uid 删本扩展的条目（测试条目清理等）。 */
    async function deleteEventEntry(bookName, uid) {
        return deleteEventEntryLocked(bookName, uid);
    }

    /**
     * 删掉某个事件在世界书里的条目，位置由 findEventEntryUid 现查，
     * 不信 event.entryUid——它可能已经被别的插件重排成了别人的编号。
     * 定位与删除在同一把锁内完成，见 deleteEventEntryLocked。
     */
    async function deleteEventEntryForEvent(bookName, event) {
        return deleteEventEntryLocked(bookName, event);
    }

    /**
     * 校正事件卡里记的世界书条目位置。
     * 世界书被别的插件整本重写后，entryUid 会指到别人身上，
     * 这里读一次世界书，把每个进行中/待选事件的 uid 纠正回真实位置。
     * 只改本地事件卡，不动世界书内容。
     */
    async function healEntryUids() {
        const meta = getMeta();
        if (!meta || !meta.events) return 0;
        const books = new Set();
        for (const ev of Object.values(meta.events)) {
            if (ev && ev.worldBook && ev.entryUid != null) books.add(ev.worldBook);
        }
        if (!books.size) return 0;

        let fixed = 0;
        for (const book of books) {
            let data;
            try {
                data = await readWorldBook(book);
            } catch (e) {
                warn(`校正条目位置时读取世界书「${book}」失败`, e);
                continue;
            }
            if (!data || !data.entries) continue;
            for (const ev of Object.values(meta.events)) {
                if (!ev || ev.worldBook !== book || ev.entryUid == null) continue;
                const found = findEventEntryUid(data, ev);
                if (found != null && String(found) !== String(ev.entryUid)) {
                    log(`事件「${ev.name}」的条目位置已校正：uid ${ev.entryUid} → ${found}`);
                    ev.entryUid = found;
                    fixed++;
                }
            }
        }
        if (fixed) saveMeta();
        return fixed;
    }

    /** 列出当前世界书里本扩展的条目 */    async function listEventEntries(bookName) {
        const data = await readWorldBook(bookName);
        const out = [];
        for (const [uid, entry] of Object.entries((data && data.entries) || {})) {
            const comment = String(entry && entry.comment || '');
            if (comment.startsWith(ENTRY_PREFIX)) {
                out.push({ uid, comment, contentLength: String(entry.content || '').length });
            }
        }
        return out;
    }


    /**
     * 2026-11-10 批 3 第 17 项：当前对话的可读标识。
     *
     * 事件存档存在 chatMetadata 里，天然跟着对话走——换对话不会串数据。
     * 但面板上写「进行中：某某事件」时没说这事件是哪段对话里开的，
     * 用户从别的对话切回来、或者开了两个窗口，就看不出手里这个事件的出处。
     * 长期口径已定（裁定一）为「新增数据一律按对话隔离」，这一条是不改结构前提下先给出的可见性。
     *
     * 返回形如 { id, label }：id 是 chatId 原值，label 是给人看的短名。
     * 拿不到就返回 { id:'', label:'未知对话' }，不抛异常——面板不能因为这个挂掉。
     */
    function currentChatTag() {
        const context = ctx();
        if (!context) return { id: '', label: '未知对话' };
        const id = context.chatId == null ? '' : String(context.chatId);
        // 优先角色名 + 文件名：ST 的 chatId 是一串不透明的标识，单看它用户认不出是哪个对话
        const chars = context.characters || [];
        const chid = context.characterId;
        const chName = (chid != null && chars[chid] && (chars[chid].name || '')) || '';
        // fileName 形如「角色名 - 2026-11-10@20时30分.jsonl」，只去扩展名、不去时间戳：
        // 用正则切时间戳依赖文件名的具体格式，ST 换个写法就切错，宁可多显示一段也不切坏。
        // 拿到角色名与文件名就用「角色名 · 文件名」，缺一个时用另一个，都没有就退回归档 id 末 6 位。
        const chatFile = String(context.chatMetadata && context.chatMetadata.file_name || '');
        let label;
        if (chName && chatFile) label = `${chName} · ${chatFile.replace(/\.jsonl?$/i, '')}`;
        else if (chName) label = chName;
        else if (chatFile) label = chatFile.replace(/\.jsonl?$/i, '');
        else label = id ? `对话 ${id.slice(-6)}` : '当前对话';
        return { id, label };
    }

    function getCharacterBookName() {
        const context = ctx();
        if (!context) return null;
        const chid = context.characterId;
        const chars = context.characters || [];
        if (chid == null || !chars[chid]) return null;
        const ext = (chars[chid].data && chars[chid].data.extensions) || {};
        return ext.world || null;
    }

    /**
     * 事件条目写回哪本书。
     * 一期之前只认「角色绑定」那一本，没绑就直接报错；现在读设定有五个来源，
     * 角色没绑书但勾了全局书、或对话绑了书，也一样能生成——再拿角色书当闸门就把人堵死了。
     * 顺序按「写回最不会牵连别人」排：角色书最直观，其次对话书，最后才是全局书。
     * 一本都没有时才报错，并且要说清楚该怎么办。
     */
    function pickWriteWorldBook() {
        const context = ctx();
        if (!context) return { book: null, reason: '未取到酒馆上下文' };
        const chars = context.characters || [];
        const chid = context.characterId;
        const char = (chid != null && chars[chid]) || null;
        const charBook = (char && char.data && char.data.extensions && char.data.extensions.world) || '';
        if (charBook) return { book: charBook, reason: '' };
        const cm = context.chatMetadata || {};
        if (cm.world_info) return { book: String(cm.world_info), reason: '' };
        const pu = context.powerUserSettings || {};
        if (pu.persona_description_lorebook) return { book: String(pu.persona_description_lorebook), reason: '' };
        return {
            book: null,
            reason: '这次要写回哪本世界书都定不下来：角色没绑世界书、对话没绑世界书、persona 也没设描述书。'
                + '事件大纲要存进世界书才能被后续盘点认出来，请先给角色绑一本',
        };
    }

    /**
     * 在已读出的世界书数据里，给一个事件找到它的条目，返回 uid（找不到返回 null）。
     *
     * 为什么不能只信 event.entryUid：世界书是别的东西也能整本重写的，
     * shujuku 这类插件导入条目时会重排 uid，我们记下的编号就指到别人身上去了。
     * 2026-10-31 真实发生过一次：事件记的 uid=49 后来成了 shujuku 的纪要条目，
     * 真正的大纲被挤到 51，下次盘点就会去改别人的条目。
     *
     * 查找按可信度依次降级：
     *   1. 记下的 uid 还在，且注释确实是这个事件的（前缀 + 名字 + chatId 都对得上）
     *   2. 按注释里的 chatId + 事件名精确匹配（uid 被重排过）
     *   3. 按注释里的 chatId 匹配（事件改过名）
     *   4. 只有前缀 + chatId 对不上时，退回名字匹配（极老的条目可能没写 chatId）
     */
    function findEventEntryUid(data, event) {
        const entries = (data && data.entries) || {};
        const name = String(event && event.name || '');
        const chatId = String(event && event.chatId || '');

        // 1. 记下的 uid 仍然有效
        if (event && event.entryUid != null) {
            const hit = entries[event.entryUid];
            if (hit && commentMatchesEvent(hit.comment, name, chatId)) {
                return String(event.entryUid);
            }
        }

        const mine = [];
        for (const [uid, entry] of Object.entries(entries)) {
            const comment = String(entry && entry.comment || '');
            if (comment.startsWith(ENTRY_PREFIX)) mine.push({ uid, comment });
        }

        // 2. chatId + 事件名都命中
        if (chatId && name) {
            const exact = mine.find(m => m.comment.includes(`chatId=${chatId}`) &&
                commentNameOf(m.comment) === name);
            if (exact) return exact.uid;
        }

        // 3. 只有 chatId 命中（事件可能改过名）
        //
        // 2026-11-10 删掉了一条猜测规则：原来是「当前对话下只有一条事件条目就认它」。
        // 它让整条链采用时后一个节点顶掉前一个——第一个节点新增条目拿到 uid，
        // 第二个节点名字对不上，却因为「当前对话只有这一条」被认成自己，写进去把第一个覆盖了。
        // 实机现场：三节点链采用完，三个事件的 entryUid 全是 607，书里只剩最后一个节点。
        //
        // 可以安全去掉的理由：
        //   - 改名只发生在编辑待选事件时（保存大纲那一步），那时还是待选状态，
        //     世界里根本没有它的条目，不存在「条目在、名字变了」需要靠猜来认领的情形；
        //   - 真有 uid 记录时由上面第 1 条规则处理，它会校验名字与 chatId；
        //   - 实在认不出来就按新增处理。多出一条条目看得见、删得掉；
        //     顶掉别的条目是静默丢内容。两者代价不对称，宁可新增。

        // 4. 退回名字匹配，仅当恰好一条且它没带别的 chatId（极老的条目可能没写 chatId）
        if (name) {
            const byName = mine.filter(m => commentNameOf(m.comment) === name &&
                !m.comment.includes('chatId='));
            if (byName.length === 1) return byName[0].uid;
        }

        return null;
    }

    function commentMatchesEvent(comment, name, chatId) {
        const c = String(comment || '');
        if (!c.startsWith(ENTRY_PREFIX)) return false;
        if (name && commentNameOf(c) !== name) return false;
        if (chatId && !c.includes(`chatId=${chatId}`)) return false;
        return !!(name || chatId);
    }

    /**
     * 从条目注释里取出事件名。
     * 格式是 `<事件前缀><名字>｜chatId=<对话>`；最早的条目只写了 `<事件前缀><名字>`，
     * 没有第二个分隔符，所以遇到「｜」取第一段，遇不到就整段当名字。
     */
    function commentNameOf(comment) {
        const c = String(comment || '');
        if (!c.startsWith(ENTRY_PREFIX)) return '';
        const rest = c.slice(ENTRY_PREFIX.length);
        const bar = rest.indexOf('｜');
        return bar < 0 ? rest : rest.slice(0, bar);
    }

    // ---------- 世界书四来源（2026-11-19 一期）----------
    //
    // 取法与酒馆 getSortedEntries() 保持一致的四个来源，外加角色附加书：
    //   1. 全局勾选：/api/settings/get 里 settings.world_info.globalSelect
    //   2. 角色绑定：characters[chid].data.extensions.world
    //   3. 角色附加：settings.world_info.charLore 里本角色的 extraBooks
    //   4. 对话绑定：chatMetadata.world_info
    //   5. persona  ：powerUserSettings.persona_description_lorebook
    //
    // 为什么不走 getContext().loadWorldInfo：它内部有 worldInfoCache（world-info.js:2042），
    // 命中缓存就不再发请求，而 /api/worldinfo/edit 这条路不会让缓存失效——
    // 我们自己的 writeWorldBook 正是走 /api/worldinfo/edit，写完再去 loadWorldInfo 会读到旧快照。
    // 所以条目数据统一走 /api/worldinfo/get（与 loadWorldInfo 内部发的请求完全同一个），
    // 书单走 /api/settings/get。两条都是 HTTP，都不吃缓存。

    /**
     * 读酒馆设置里与书单有关的那两个字段。
     *
     * 安全边界：/api/settings/get 返回的 settings 是整个设置文件的原始文本，里面有 API key、
     * 代理口令等一切凭证。这里 parse 完只挑 globalSelect 与 charLore 两个字段返回，
     * 其余一个字都不往外出——返回值里没有 settings 对象本身，日志里也就印不出来。
     * 改动这段时别图省事把 parsed 整个 return 出去。
     */
    async function readWorldInfoSettings() {
        const empty = { globalSelect: [], charLore: [], ok: false, reason: '' };
        let res;
        try {
            res = await fetch('/api/settings/get', {
                method: 'POST',
                headers: Object.assign({ 'Content-Type': 'application/json' }, headers()),
                body: JSON.stringify({}),
                cache: 'no-cache',
            });
        } catch (e) {
            return Object.assign({}, empty, { reason: `读取酒馆设置失败：${e.message}` });
        }
        if (!res.ok) {
            return Object.assign({}, empty, { reason: `读取酒馆设置失败 HTTP ${res.status}` });
        }
        let parsed;
        try {
            const body = await res.json();
            // settings 是文件原文，不是对象，必须自己 parse
            parsed = JSON.parse(body && body.settings || '{}');
        } catch (e) {
            return Object.assign({}, empty, { reason: `酒馆设置解析失败：${e.message}` });
        }
        const wi = (parsed && parsed.world_info) || {};
        return {
            globalSelect: Array.isArray(wi.globalSelect) ? wi.globalSelect.filter(x => typeof x === 'string' && x) : [],
            charLore: Array.isArray(wi.charLore) ? wi.charLore : [],
            ok: true,
            reason: '',
        };
    }

    /**
     * 角色名 → charLore 的匹配键。
     * 酒馆用的键是 getCharaFilename()：characters[chid].avatar 去掉扩展名（utils.js:1342-1347），
     * 不是角色显示名，也不是带扩展名的头像文件名。这里必须与它完全一致，
     * 否则菜单里明明勾了附加书，我们一本都读不到。
     */
    function charLoreKeyOf(chid) {
        const context = ctx();
        if (!context) return '';
        const chars = context.characters || [];
        const id = chid == null ? context.characterId : chid;
        if (id == null || !chars[id]) return '';
        const avatar = String(chars[id].avatar || '');
        return avatar.replace(/\.[^/.]+$/, '');
    }

    /**
     * 汇总这次要考虑的全部书，按书名去重。
     * 同一本书出现在多个来源时只读一次，来源记进 sources 供日志用。
     * 返回 [{name, sources: []}]
     */
    async function collectWorldBooks() {
        const context = ctx();
        const books = [];
        const index = new Map();
        const push = (name, source) => {
            const n = String(name || '').trim();
            if (!n) return;
            if (index.has(n)) {
                const hit = index.get(n);
                if (!hit.sources.includes(source)) hit.sources.push(source);
                return;
            }
            const item = { name: n, sources: [source] };
            index.set(n, item);
            books.push(item);
        };

        if (context) {
            // 角色绑定：酒馆把角色书与附加书合成「角色来源」，顺序也是先基础书后附加书
            const chars = context.characters || [];
            const chid = context.characterId;
            const char = (chid != null && chars[chid]) || null;
            const baseWorld = char && char.data && char.data.extensions && char.data.extensions.world;
            push(baseWorld, '角色绑定');
            // 对话绑定：chat_metadata.world_info 就是书名字符串（world-info.js:94 的 METADATA_KEY）
            const cm = context.chatMetadata || {};
            push(cm.world_info, '对话绑定');
            // persona：酒馆只认 power_user.persona_description_lorebook 这一个全局字段，
            // 不看 persona_descriptions[头像].connections——那是另一套未接线的设置
            const pu = context.powerUserSettings || {};
            push(pu.persona_description_lorebook, 'persona');
        }

        const wi = await readWorldInfoSettings();
        if (!wi.ok) {
            warn(`世界书：${wi.reason}，全局勾选与本角色附加书这一轮读不到，只能用角色绑定、对话绑定与 persona 三处`);
        } else {
            for (const n of wi.globalSelect) push(n, '全局勾选');
            const key = charLoreKeyOf(context && context.characterId);
            // 2026-11-19 修：原来只按头像名（去扩展名）精确比，比不中就整本附加书都读不到；
            // 现在先精确比，再退回不分大小写、去掉扩展名的宽容比——键的形式随角色卡来源不同，
            // 酒馆自己用 getCharaFilename 生成，我们这边只能尽力对。
            const normKey = (x) => String(x || '').trim().replace(/.[^/.]+$/, '').toLowerCase();
            const wantKey = normKey(key);
            const mine = key
                ? (wi.charLore.find(e => e && e.name === key)
                    || (wantKey ? wi.charLore.find(e => e && normKey(e.name) === wantKey) : null))
                : null;
            if (mine && Array.isArray(mine.extraBooks)) {
                for (const n of mine.extraBooks) push(n, '角色附加书');
            }
            if (key) debug(`世界书：charLore 匹配键=${key}，命中附加书 ${mine ? (mine.extraBooks || []).length : 0} 本`);
        }

        if (!books.length) debug('世界书：五个来源均未取到世界书');
        else debug('世界书来源：' + books.map(b => `${b.name}(${b.sources.join('/')})`).join('、'));
        return books;
    }

    /**
     * 把书单按来源写成一行（需求 §8 / 验收 3 要求「五个来源的书都在」）。
     * 没有书的那一项也要写「无」——用户看不到 persona 那一行，就不知道是漏读了还是没设。
     */
    function describeBookSources(bookList) {
        const order = ['角色绑定', '角色附加书', '对话绑定', '全局勾选', 'persona'];
        const bySource = new Map();
        for (const b of bookList || []) {
            for (const s of b.sources || []) {
                if (!bySource.has(s)) bySource.set(s, []);
                if (bySource.get(s).indexOf(b.name) < 0) bySource.get(s).push(b.name);
            }
        }
        const parts = order.map(s => `${s}「${(bySource.get(s) || []).length ? bySource.get(s).join('」/「') : '无'}」`);
        // 兜底：将来加了新来源名，别在这一行里被吞掉
        for (const [s, names] of bySource) {
            if (order.indexOf(s) < 0) parts.push(`${s}「${names.join('」/「')}」`);
        }
        return parts.join('、');
    }

    // ---------- 条目筛选（蓝灯 / 绿灯） ----------

    /** 正文规范化：只用来算哈希，不改变实际带进去的正文 */
    function normalizeForHash(text) {
        return String(text || '').replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
    }

    /**
     * 条目正文的稳定短标识：规范化后取 sha256 的前 64 位 hex。
     * 用 sha256 而不是自造的 FNV（hashString 那个）：屏蔽项会被用户手抄到设置里，
     * 哈希要跨设备、跨浏览器稳定，还得足够长到不会撞。
     * sha256 走 WebCrypto，拿不到时退回 FNV 结果并补齐长度，保证字段形状不变。
     */
    async function textHash(text) {
        const norm = normalizeForHash(text);
        if (!norm) return '';
        const subtle = (typeof crypto !== 'undefined' && crypto && crypto.subtle) || null;
        if (subtle) {
            try {
                const buf = await subtle.digest('SHA-256', new TextEncoder().encode(norm));
                const bytes = new Uint8Array(buf);
                let hex = '';
                for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
                return hex.slice(0, WB_HASH_LEN);
            } catch (e) {
                warn(`世界书：sha256 计算失败，改用简易哈希：${e.message}`);
            }
        }
        const pad = '0'.repeat(WB_HASH_LEN);
        return (hashString(norm) + pad).slice(0, WB_HASH_LEN);
    }

    /**
     * 判断一条世界书条目是否该当蓝灯拼进生成上下文。
     * 只取蓝灯（constant: true，无条件常驻），并剔除几类技术条目：
     *   - TavernDB-ACU-*：shujuku 自动导出的表格副本与包裹标记，
     *     扩展已通过 collectSheetsFromChat 单独读表，拼进来是重复
     *   - [mvu_update]* / 变量列表：变量更新格式说明，只服务于主对话的 MVU，不产生剧情设定
     *   - ENTRY_PREFIX*：本扩展自己写的事件条目，拼进去会自我循环
     * 外加入口带 EJS 条件模板的「状态渲染」条目：它们是按当前变量动态展开的，
     * 原文里所有分支都在，直接拼会让模型看到没生效的分支。
     */
    function shouldIncludeWorldEntry(entry) {
        if (!entry) return false;
        if (!entry.constant) return false;
        return technicalEntryOk(entry);
    }

    /** 绿灯条目（非蓝灯、未禁用）在技术上是否可用：排除项与蓝灯共用一套 */
    function shouldIncludeTriggeredEntry(entry) {
        if (!entry) return false;
        if (entry.constant) return false;
        return technicalEntryOk(entry);
    }

    /** 不受蓝绿灯影响的通用排除：本扩展条目、shujuku 导出、变量说明、EJS 模板、空正文 */
    function technicalEntryOk(entry) {
        if (entry.disable) return false;
        const comment = String(entry.comment || '');
        const content = String(entry.content || '');
        if (comment.startsWith(ENTRY_PREFIX) || content.startsWith(ENTRY_PREFIX)) return false;
        if (comment.startsWith('TavernDB-ACU-') || content.trim().startsWith('TavernDB-ACU-')) return false;
        if (content.includes(SHUJUKU_EXPORT_PREFIX)) return false;
        if (comment.startsWith('[mvu_update]')) return false;
        if (comment === '变量列表') return false;
        // EJS 条件模板：原始内容里带 <% %> 说明是按变量展开的状态描述
        if (content.includes('<%')) return false;
        if (!content.trim()) return false;
        return true;
    }

    /** 条目正文里参与匹配的关键词列表（酒馆的 key 是字符串数组） */
    function entryKeys(entry) {
        const raw = entry && entry.key;
        if (Array.isArray(raw)) return raw.map(k => String(k || '')).filter(k => k);
        if (typeof raw === 'string') return raw.split(',').map(k => k.trim()).filter(k => k);
        return [];
    }

    /**
     * 把条目整理成内部统一形状。字数按正文 trim 后的长度算，
     * 与日志里报的字数是同一个口径（不把备注名算进去）。
     */
    function toWorkEntry(bookName, uid, entry) {
        const comment = String(entry && entry.comment || '');
        const content = String(entry && entry.content || '').trim();
        const keys = entryKeys(entry);
        return {
            book: bookName,
            uid,
            // 备注名保留原文：比对屏蔽项时拿它做判据，补「未命名条目」前缀会让两边对不上
            comment,
            name: comment || `未命名条目 ${uid}`,
            order: Number(entry && entry.order) || 0,
            content,
            length: content.length,
            keys,
            // 次级关键词与大小写（2026-11-22 补，需求 §4.3）：
            // selective=true 且 keysecondary 非空时按 selectiveLogic 判（0=AND ANY、2=NOT ANY）；
            // 其他档位按主关键词命中即带，并在日志里标注「该条目的次级逻辑未实现」。
            keysecondary: entryKeys({ key: entry && entry.keysecondary }),
            caseSensitive: !!(entry && entry.caseSensitive),
            selective: !!(entry && entry.selective),
            selectiveLogic: entry && entry.selectiveLogic,
            // 蓝灯/绿灯标记。屏蔽日志要分开报「其中常驻几条」，
            // 而屏蔽之后条目已经分不出来源了，所以这个标记得跟着条目走
            isConstant: !!(entry && entry.constant),
        };
    }
    /** 从一本书的数据里按类别挑出条目：蓝灯与绿灯分开 */
    function classifyBook(bookName, data) {
        const entries = (data && data.entries) || {};
        const constants = [];
        const triggered = [];
        let total = 0;
        let disabled = 0;
        for (const uid of Object.keys(entries)) {
            const e = entries[uid];
            if (!e) continue;
            total++;
            if (e.disable) { disabled++; continue; }
            if (e.constant) {
                if (shouldIncludeWorldEntry(e)) constants.push(toWorkEntry(bookName, uid, e));
            } else if (shouldIncludeTriggeredEntry(e)) {
                triggered.push(toWorkEntry(bookName, uid, e));
            }
        }
        return { total, disabled, constants, triggered };
    }

    /**
     * 屏蔽判定：uid / 名字 / 正文哈希任一命中就算同一条。
     * 三个字段是「或」不是「与」——用户可能只记得备注名，也可能只拿到正文。
     */
    async function isBlockedEntry(entry, blocked) {
        if (!blocked || !blocked.length) return false;
        const uid = String(entry.uid);
        const name = String(entry.name || '');
        let hash = '';
        for (const b of blocked) {
            if (!b) continue;
            if (b.uid != null && String(b.uid) === uid) return true;
            if (b.name && String(b.name) === name) return true;
            if (b.hash) {
                if (!hash) hash = await textHash(entry.content);
                if (String(b.hash) === hash) return true;
            }
        }
        return false;
    }

    /**
     * 屏蔽项里哪些一条都没对上。设置页要把它们单独列出来，
     * 否则用户以为屏蔽生效了，实际什么都没挡住。
     */
    async function findUnmatchedBlocks(blocked, allEntries) {
        const out = [];
        for (const b of blocked || []) {
            if (!b) continue;
            let hit = false;
            for (const e of allEntries) {
                if (b.uid != null && String(b.uid) === String(e.uid)) { hit = true; break; }
                if (b.name && String(b.name) === String(e.name)) { hit = true; break; }
                if (b.hash) {
                    const h = await textHash(e.content);
                    if (String(b.hash) === h) { hit = true; break; }
                }
            }
            if (!hit) out.push(b);
        }
        return out;
    }

    /**
     * 绿灯命中判定（需求 §4.3，2026-11-22 补齐次级词与大小写）。
     *
     * 1. 主关键词 `key` 任一出现在语料里 → 命中；
     * 2. 条目 `selective === true` 且 `keysecondary` 非空时按 `selectiveLogic` 判：
     *    0 = AND ANY（次级词至少命中一个才带）、2 = NOT ANY（次级词一个都不许命中才带）；
     *    其他档位（AND ALL / NOT ALL）一期按「主关键词命中即带」，并把条目标进 unsupported，
     *    由调用方在日志里统一写「该条目的次级逻辑未实现」；
     * 3. 子串匹配；`caseSensitive: true` 时区分大小写，否则两边都转小写比
     *    （小写语料由调用方算一次传进来，别让每条条目都 toLowerCase 一遍整段剧情）。
     *
     * 返回 { hit, hits, matched, unsupported }。hits / matched 只算主关键词——
     * 次级词只当门槛，不参与稀有度加权，也不进「命中几个词」的排序。
     */
    function matchTriggeredEntry(entry, corpusText, corpusLower) {
        const keys = entry.keys;
        if (!keys.length) return { hit: false, hits: 0, matched: [], unsupported: false };
        const cs = !!entry.caseSensitive;
        const raw = String(corpusText == null ? '' : corpusText);
        const hay = cs ? raw : String(corpusLower == null ? raw.toLowerCase() : corpusLower);
        const test = (k) => {
            const s = String(k == null ? '' : k);
            if (!s) return false;
            return hay.includes(cs ? s : s.toLowerCase());
        };
        const matched = keys.filter(test);
        if (!matched.length) return { hit: false, hits: 0, matched: [], unsupported: false };

        const sec = entry.keysecondary || [];
        if (!entry.selective || !sec.length) {
            return { hit: true, hits: matched.length, matched, unsupported: false };
        }
        const logic = Number(entry.selectiveLogic);
        const secHit = sec.filter(test).length;
        if (logic === 0) return { hit: secHit > 0, hits: matched.length, matched, unsupported: false };
        if (logic === 2) return { hit: secHit === 0, hits: matched.length, matched, unsupported: false };
        return { hit: true, hits: matched.length, matched, unsupported: true };
    }
    /**
     * 稀有度权重：一个关键词被越少的条目共用，越说明它专指这条设定。
     * score += 1/共用条数，只在本轮参与召回的绿灯条目里统计。
     * 返回 Map<keyword, weight>
     */
    function buildRarityWeights(entries) {
        const count = new Map();
        for (const e of entries) {
            for (const k of new Set(e.keys)) {
                count.set(k, (count.get(k) || 0) + 1);
            }
        }
        const weight = new Map();
        for (const [k, n] of count) weight.set(k, n > 0 ? 1 / n : 0);
        return weight;
    }

    /**
     * 绿灯四段排序（2026-11-19 一期）：
     *   1. 稀有度权重高的在前
     *   2. 命中关键词多的在前
     *   3. 字数少的在前
     *   4. uid 升序（跨书时用书名兜底，保证稳定）
     */
    function sortTriggered(hits) {
        return hits.slice().sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (b.hits !== a.hits) return b.hits - a.hits;
            if (a.entry.length !== b.entry.length) return a.entry.length - b.entry.length;
            if (a.entry.book !== b.entry.book) return a.entry.book < b.entry.book ? -1 : 1;
            const ua = Number(a.entry.uid) || 0;
            const ub = Number(b.entry.uid) || 0;
            return ua - ub;
        });
    }

    /** 预估 token：中文字数 ÷ 1.5，只用于日志给个量级 */
    function estimateTokens(chars) {
        return Math.round((Number(chars) || 0) / 1.5);
    }

    // ---------- 组装带入内容（2026-11-19 一期）----------

    /**
     * 蓝灯装填：按 order 降序逐条 unshift，装不下的跳过。
     *
     * 为什么不是「从头往下追加到装不下」：order 大的条目在世界书里排得靠前，
     * 也就更该留在结果的最前面。逐条 unshift 保证最终顺序是 order 从大到小，
     * 先放进去的（order 大的）留在尾部不被挤出。
     *
     * 2026-11-22 措辞修正：跳过装不下的那条会继续尝试后面更小的条目，
     * 所以丢掉的不一定是「order 最小的」——可能是中间某条大的装不下、
     * 而比它更小的反而装进去了。日志按实际情况写「装不下的」，不再说「order 最小」。
     */
    function fillConstants(entries, budget, maxEntryChars) {
        const sorted = entries.slice().sort((a, b) => {
            if (b.order !== a.order) return b.order - a.order;
            const ua = Number(a.uid) || 0;
            const ub = Number(b.uid) || 0;
            return ua - ub;
        });
        const picked = [];
        const overLimit = [];
        const dropped = [];
        let used = 0;
        for (const e of sorted) {
            if (maxEntryChars > 0 && e.length > maxEntryChars) {
                overLimit.push(e);
                continue;
            }
            if (used + e.length > budget) {
                dropped.push(e);
                continue;
            }
            picked.unshift(e);
            used += e.length;
        }
        return { picked, overLimit, dropped, used };
    }

    /**
     * 绿灯装填：按已排好序的命中列表往下装，装不下的往后记丢弃。
     * 单条超限的整条丢，不截半条——截断的设定比没有设定更误导。
     *
     * 2026-11-22 按需求 §4.4 改成「从末尾丢」：一旦有一条装不下，它后面（得分更低）的全部丢，
     * 不再跳过它去捡后面更短的——否则实际带进来的顺序与稀有度排名不一致，日志排序也对不上。
     */
    function fillTriggered(hits, budget, maxEntryChars, usedBefore) {
        const picked = [];
        const overLimit = [];
        const dropped = [];
        let used = usedBefore;
        let full = false;
        for (const h of hits) {
            const e = h.entry;
            if (maxEntryChars > 0 && e.length > maxEntryChars) {
                overLimit.push(e);
                continue;
            }
            if (full || used + e.length > budget) {
                full = true;
                dropped.push(e);
                continue;
            }
            picked.push(e);
            used += e.length;
        }
        return { picked, overLimit, dropped, used };
    }

    /** 把条目列表拼成最终文本，每条一行〔备注名〕+ 正文，条与条之间空一行 */
    function joinEntries(entries) {
        return entries.map(e => `〔${e.name}〕\n${e.content}`).join('\n\n');
    }

    /**
     * 一次完整的设定取用：四来源汇总 → 逐本读 → 分类 → 屏蔽 → 命中 → 排序 → 预算 → 组装。
     *
     * 返回结构化结果，不再用 null 表示失败：
     *   { ok, text, used, kept, tokens, budget, emptyKind, message, detail }
     * emptyKind 用来区分「为什么没带进来」，设置页与结果区都要按它出不同的话：
     *   'disabled'   设置里关了
     *   'no-book'    五个来源都没有书
     *   'read-fail'  有书但一本都没读成
     *   'no-entry'   有书有内容，但一条可用条目都没有（全被排除/屏蔽/超限）
     *   'no-hit'     有可用条目，但绿灯一条都没命中
     *   'dropped'    命中过，但全被预算或单条上限丢掉
     */
    async function loadWorldBookContext(options) {
        const s = getSettings();
        const wb = s.worldbook || {};
        const resolved = Object.assign({
            budget: clampMaxChars(wb.maxChars),
            maxEntryChars: clampMaxEntryChars(wb.maxEntryChars, clampMaxChars(wb.maxChars)),
        }, options || {});
        const blocked = Array.isArray(wb.blockedEntries) ? wb.blockedEntries : [];
        const result = {
            ok: false,
            text: '',
            used: 0,
            kept: 0,
            keptList: [],
            tokens: 0,
            budget: resolved.budget,
            emptyKind: '',
            message: '',
            detail: {},
        };

        if (wb.enabled === false) {
            debug('世界书：设置里已关闭，本次不带设定');
            return Object.assign(result, { emptyKind: 'disabled' });
        }

        // 一、书单
        const bookList = await collectWorldBooks();
        if (!bookList.length) {
            result.emptyKind = 'no-book';
            result.message = '当前对话没有任何世界书：角色没绑书、对话没绑书、没勾全局书、persona 也没设描述书';
            // 2026-11-22：失败路径也要打书单行——排障时最需要的就是「到底去读了哪几本」，
            // 以前只有成功路径打，出问题时反而是空的（验收 3 也因此判不了）
            log('世界书取用：书目 0 本（角色绑定「无」、角色附加书「无」、对话绑定「无」、全局勾选「无」、persona「无」）');
            debug('世界书：' + result.message);
            return result;
        }

        // 二、逐本读
        const constants = [];
        const triggered = [];
        const all = [];
        const failed = [];
        let totalEntries = 0;
        let disabledEntries = 0;
        for (const info of bookList) {
            // 2026-12-08 危晓：每本之间看一眼有没有被放弃。
            // 读世界书是最耗时的步骤之一（实测 22 秒），原来是整段跑完才轮到别的检查，
            // 用户在读到第三本时点放弃，也得等剩下几本全读完。逐本读天然有间隔，正好当检查点。
            // 提示里带上读到第几本，读者一眼知道停在哪。
            if (typeof checkAbort === 'function') checkAbort(`读取世界书（第 ${bookList.indexOf(info) + 1}/${bookList.length} 本）`);
            let data;
            try {
                data = await readWorldBook(info.name);
            } catch (e) {
                // 检查点抛出的是「已放弃等待」，不能当成「这本书读失败」吞掉，
                // 否则放弃之后还会继续读下一本。
                if (e && /已放弃等待/.test(String(e.message || ''))) throw e;
                failed.push({ name: info.name, reason: e.message });
                continue;
            }
            const cls = classifyBook(info.name, data);
            totalEntries += cls.total;
            disabledEntries += cls.disabled;
            for (const e of cls.constants) { e.sources = info.sources; constants.push(e); all.push(e); }
            for (const e of cls.triggered) { e.sources = info.sources; triggered.push(e); all.push(e); }
        }
        result.detail = {
            books: bookList.map(b => ({ name: b.name, sources: b.sources })),
            failed,
            totalEntries,
            disabledEntries,
            constantCount: constants.length,
            triggeredCount: triggered.length,
        };

        if (failed.length) {
            warn('世界书：' + failed.map(f => `「${f.name}」${f.reason}`).join('；')
                + '。这些书本次没有带上，请确认它们还在酒馆的世界书列表里');
        }
        if (!constants.length && !triggered.length) {
            result.emptyKind = failed.length === bookList.length ? 'read-fail' : 'no-entry';
            result.message = failed.length === bookList.length
                ? `这次要读的 ${bookList.length} 本书全都读取失败，一本都没读成`
                : `读了 ${bookList.length - failed.length} 本书共 ${totalEntries} 条，没有一条能用的（已排除事件条目、shujuku 导出、变量说明、禁用条目与空正文）`;
            // 同样：失败也要有书单行，并写清哪本失败、为什么
            log(`世界书取用：书目 ${bookList.length} 本（${describeBookSources(bookList)}），`
                + `读取失败 ${failed.length} 本，可用条目 0 条`
                + (failed.length ? '；失败原因：' + failed.map(f => `「${f.name}」${f.reason}`).join('；') : ''));
            debug('世界书：' + result.message);
            return result;
        }

        // 三、屏蔽
        const blockedOut = [];
        const constantsLeft = [];
        for (const e of constants) {
            if (await isBlockedEntry(e, blocked)) blockedOut.push(e);
            else constantsLeft.push(e);
        }
        const triggeredLeft = [];
        for (const e of triggered) {
            if (await isBlockedEntry(e, blocked)) blockedOut.push(e);
            else triggeredLeft.push(e);
        }

        // 四、命中与排序
        const corpusText = String(resolved.corpus || '');
        // 小写语料只算一次：每条条目都 toLowerCase 一遍整段剧情太浪费
        const corpusLower = corpusText.toLowerCase();
        // 稀有度在「参与召回的条目」里统计：蓝灯 + 绿灯（需求 §4.4），被屏蔽的不算—
        // 把 ACU / EJS 算进来会稀释真设定，但蓝灯的关键词同样是这本书的一部分，不能漏
        const weights = buildRarityWeights(constantsLeft.concat(triggeredLeft));
        const hits = [];
        const unsupportedLogic = [];
        for (const e of triggeredLeft) {
            const m = matchTriggeredEntry(e, corpusText, corpusLower);
            if (!m.hit) continue;
            if (m.unsupported) unsupportedLogic.push(e.name);
            let score = 0;
            for (const k of m.matched) score += weights.get(k) || 0;
            hits.push({ entry: e, hits: m.hits, matched: m.matched, score });
        }
        const sortedHits = sortTriggered(hits);

        // 五、预算
        const constFill = fillConstants(constantsLeft, resolved.budget, resolved.maxEntryChars);
        const trigFill = fillTriggered(sortedHits, resolved.budget, resolved.maxEntryChars, constFill.used);

        const pieces = constFill.picked.concat(trigFill.picked);
        const used = trigFill.used;
        result.used = used;
        result.kept = pieces.length;
        result.keptList = pieces;
        result.tokens = estimateTokens(used);
        result.text = joinEntries(pieces);
        result.detail = Object.assign(result.detail, {
            blocked: blockedOut.length,
            constantPicked: constFill.picked.length,
            triggeredPicked: trigFill.picked.length,
            constantOverLimit: constFill.overLimit,
            triggeredOverLimit: trigFill.overLimit,
            constantDropped: constFill.dropped,
            triggeredDropped: trigFill.dropped,
            sortedHits,
            overLimit: constFill.overLimit.concat(trigFill.overLimit),
            dropped: constFill.dropped.concat(trigFill.dropped),
        });

        // 六、判定「为什么没带进来」（2026-11-22 按需求 §9 的三分类重写：
        //     没有可筛条目 / 有可筛但没命中 / 命中但全被丢掉——三类修法不同，不能合成一句）
        const overLimitCount = result.detail.overLimit.length;
        const usableCount = constantsLeft.length + triggeredLeft.length;
        if (!pieces.length) {
            if (!usableCount) {
                result.emptyKind = 'no-entry';
                result.message = blockedOut.length
                    ? `读了 ${bookList.length - failed.length} 本书，可用的 ${blockedOut.length} 条设定全被屏蔽了，本次没有可筛的条目`
                    : `读了 ${bookList.length - failed.length} 本书共 ${totalEntries} 条，按排除项过滤后没有一条能用的`;
            } else if (!sortedHits.length) {
                result.emptyKind = 'no-hit';
                result.message = `读了 ${bookList.length - failed.length} 本书，可用设定 ${usableCount} 条`
                    + `（蓝灯 ${constantsLeft.length} 条、绿灯 ${triggeredLeft.length} 条），`
                    + `但没有一条被最近楼层、事件名、框架提示或目的里的词命中`;
            } else {
                result.emptyKind = 'dropped';
                result.message = `命中了 ${sortedHits.length} 条设定，但一条都没装进去：`
                    + (overLimitCount ? `${overLimitCount} 条超过单条上限 ${resolved.maxEntryChars} 字，` : '')
                    + `合计需要 ${sortedHits.reduce((n, h) => n + h.entry.length, 0)} 字，预算只有 ${resolved.budget} 字`;
            }
            debug('世界书：' + result.message);
            return result;
        }

        // 七、日志（带入名单是验收的唯一依据）
        result.ok = true;
        result.message = `带入 ${pieces.length} 条设定，共 ${used} 字`;
        const pct = resolved.budget ? Math.round(used / resolved.budget * 100) : 0;
        const constChars = constantsLeft.reduce((n, e) => n + e.length, 0);
        const hitChars = hits.reduce((n, h) => n + h.entry.length, 0);
        // 书目与来源（需求 §8 / 验收 3）必须走 log 不能走 debug：debug 只在设置里开了开关才进日志，
        // 验收时翻日志会什么都看不到（2026-11-22 修）
        log(`世界书取用：书目 ${bookList.length - failed.length} 本（${describeBookSources(bookList)}），`
            + `共 ${totalEntries} 条（禁用 ${disabledEntries} 条），`
            + `可用蓝灯 ${constantsLeft.length} 条 ${constChars} 字、绿灯 ${triggeredLeft.length} 条，`
            + `命中 ${hits.length} 条 ${hitChars} 字` + (failed.length ? `；读取失败 ${failed.length} 本` : ''));
        const corpus = resolved.corpusParts || {};
        // 2026-11-22 修：这里原来用中文标签当键去取（corpus['最近楼层']），而 corpusParts 的键是
        // recent / eventName / hint / goal，取不到就一律显示 0 字——日志「扫描语料全 0」但实际有命中，
        // 就是这个 bug。改成标签与键配对，并按需求 §8 把没填的标出来。
        const corpusLine = [['最近楼层', 'recent'], ['事件名', 'eventName'], ['框架提示', 'hint'],
            ['目的', 'goal'], ['走向', 'endings'], ['节点收获', 'gains']]
            .map(([label, k]) => {
                const v = String(corpus[k] || '');
                return `${label} ${v.length} 字${v ? '' : '（未填，已跳过）'}`;
            }).join('、');
        // 2026-12-04 危晓：带入名单只报条数与字数，条目逐条摊开会把日志页刷成十几行，
        // 真要看是哪几条，去世界书页面看蓝绿灯状态，日志不重复它。
        log(`世界书带入名单：共 ${pieces.length} 条（常驻 ${constantsLeft.length} 条），合计 ${used} 字，约 ${result.tokens} token，`
            + `已用 ${pct}%，预算 ${resolved.budget} 字`);
        log(`世界书扫描语料：${corpusLine}；扫描楼数 ${resolved.matchFloors || 0} 楼（不进提示词）`);
        if (pct >= 80) {
            // 需求 §8：预算使用率超 80% 用 warn——快到上限时得让人看见，不然下一次就静默丢条目了
            warn(`世界书预算已用 ${pct}%（${used}/${resolved.budget} 字），再调大命中范围或条目数会撞上限`);
        }
        if (unsupportedLogic.length) {
            log(`世界书次级逻辑未实现：${unsupportedLogic.length} 条条目的 selectiveLogic 既不是 AND ANY 也不是 NOT ANY，`
                + `按「主关键词命中即带」处理（${unsupportedLogic.join('、')}）`);
        }
        if (blockedOut.length) {
            // 屏蔽掉的单独记账，不并进「超限丢弃」：一个是你自己划掉的，一个是预算不够砍的，
            // 混在一起报就分不清该调哪个参数（需求 §4.5.1 点名要这样分）
            const blockedChars = blockedOut.reduce((n, e) => n + e.length, 0);
            const blockedConst = blockedOut.filter(e => e.order != null && e.isConstant).length;
            // 2026-12-04 危晓：同带入名单，只报条数字数，不逐条列（条目看世界书页面的屏蔽状态）
            log(`世界书屏蔽 ${blockedOut.length} 条 / ${blockedChars} 字（其中常驻 ${blockedConst} 条）`);
        }
        if (overLimitCount) {
            warn(`世界书单条超限：${overLimitCount} 条超过 ${resolved.maxEntryChars} 字未载入`
                + result.detail.overLimit.map(e => `\n  · ${e.name} ${e.length} 字`).join('')
                + '，可调高单条上限，或把这条设定拆成几条');
        }
        // 蓝灯与绿灯的超预算分开报（需求 §8）：两者丢的规则不同——蓝灯按 order 降序逐条尝试、
        // 装不下的跳过；绿灯按稀有度从末尾丢。该调的参数也不一样，
        // 合成一句「世界书超预算」等于没说是谁的预算没了
        if (constFill.dropped.length) {
            warn(`世界书蓝灯超预算：${constFill.dropped.length} 条装不进 ${resolved.budget} 字预算`
                + constFill.dropped.map(e => `\n  · ${e.name} order=${e.order} ${e.length} 字`).join('')
                + '（按 order 降序依次尝试，装不下的跳过，其后更小的条目仍可能装入）'
                + '，可调高预算，或去设置页把用不上的常驻条目屏蔽掉');
        }
        if (trigFill.dropped.length) {
            warn(`世界书绿灯超预算：按稀有度排序从末尾丢弃 ${trigFill.dropped.length} 条（预算 ${resolved.budget} 字）`
                + trigFill.dropped.map(e => `\n  · ${e.name} ${e.length} 字`).join('')
                + '，可调高预算或精简条目');
        }
        return result;
    }


    /**
     * 把这次世界书取用的结论写进结果区（2026-11-19 一期）。
     *
     * 需求点名的三类提示——单条超限、筛完为空、蓝灯超预算——必须在三处都看得见：
     * 日志、设置页、生成面板结果区。日志是给排障的，设置页是给配参数时看的，
     * 结果区才是「刚生成完，我当场要知道这次带了什么」的那一处。
     * 所以这里不重新判断，只把 loadWorldBookContext 已经算好的结论翻译成一句话
     * ——判断逻辑只留一份，免得两处口径对不上。
     */
    function describeWorldBookOutcome(info) {
        if (!info) return '';
        if (info.ok) {
            const pct = info.budget ? Math.round(info.used / info.budget * 100) : 0;
            let s = `这次带了 ${info.kept} 条设定，共 ${info.used} 字（约 ${info.tokens} token，已用 ${pct}%）`;
            const extra = [];
            if (info.overLimit && info.overLimit.length) extra.push(`${info.overLimit.length} 条超单条上限`);
            if (info.dropped && info.dropped.length) extra.push(`${info.dropped.length} 条超预算被丢`);
            if (info.blocked) extra.push(`屏蔽 ${info.blocked} 条`);
            if (extra.length) s += '；' + extra.join('，');
            return s;
        }
        const shown = info.message || '';
        switch (info.emptyKind) {
            case 'disabled':
                return '世界书读取已关闭，这次没有带任何设定。';
            case 'no-book':
                return '这次没有任何世界书可读：角色没绑书、对话没绑书、没勾全局书、persona 也没设描述书。';
            // 2026-11-22：下面四类改成「有 message 就直接用 message」。
            // 原来是把固定前缀 + message 拼起来，而 message 本身就写全了原因，
            // 结果出现「有可用的设定，但没有一条被…命中。读了 1 本书，可用设定 118 条…」这种重复。
            case 'read-fail':
                return shown || '世界书读取失败，这次没有带设定。';
            case 'no-entry':
                return shown || '读了世界书，但没有一条能用的（事件条目、shujuku 导出、变量说明、禁用条目都排除了）。';
            case 'no-hit':
                return shown || '有可用的设定，但没有一条被最近楼层、事件名、框架提示或目的里的词命中。';
            case 'dropped':
                return shown || '命中了设定，但一条都没装进去。';
            default:
                return shown || '世界书：没有可用设定';
        }
    }

    /**
     * 设定总量上限的规整：低于下限一律顶到下限，空值回默认。
     * 「0 = 不限」这个语义在 2026-11-19 一期废掉：不限等于把整本书塞进提示词，
     * 用户以为是「都带上」，实际是把上下文挤爆，所以最小值钉死在 5000。
     */
    function clampMaxChars(raw) {
        const n = Math.round(Number(raw));
        if (!Number.isFinite(n) || n <= 0) return WB_MAX_CHARS_DEFAULT;
        return Math.max(WB_MAX_CHARS_MIN, n);
    }

    /**
     * 单条上限的规整：不得大于总量预算的一半。
     * 单条就吃掉大半预算的话，剩下的条目全被挤掉，日志看着像「带了 1 条」，
     * 其实是被一条霸占了。保存时由 UI 侧拒绝并说明，这里只做最后一次兜底。
     */
    function clampMaxEntryChars(raw, maxChars) {
        const budget = clampMaxChars(maxChars);
        const half = Math.floor(budget / 2);
        const n = Math.round(Number(raw));
        const base = Number.isFinite(n) && n > 0 ? n : WB_MAX_ENTRY_CHARS_DEFAULT;
        return Math.max(WB_MAX_ENTRY_CHARS_MIN, Math.min(base, half));
    }


    /**
     * 世界书条目修复的扫描（2026-11-28 需求 §4.38）。
     *
     * 对账只管「事件卡登记的条目还在不在」，够不到另一种坏状态：
     * 已完结/已废弃（乃至卡片早已不在）的事件，条目仍以常驻身份留在书里，
     * 标着「进行中」每轮进主对话。这里把待修目标扫成一份清单，交给 repairEventEntries() 一次处理。
     *
     * 范围硬限定在当前对话：世界书是多卷共用的，
     * comment 里 chatId 不是当前卷的条目一律不看、不动。
     */
    /**
     * 条目归属（2026-11-30 自审补）。
     *
     * 世界书条目的 comment 只带事件名与 chatId，同一对话里重新生成过一次就会出现两条同名事件卡，
     * 按名字取第一条会把进行中的那张卡的事件条目判成「已完结/已废弃」的僵尸条目删掉。
     * 认领顺序：登记的 entryUid 唯一命中 → 同名且进行中 → 同名第一条。
     */


    /** 待修清单里要动手的条数（读不到的书、仅供提醒的其它进行中事件不算） */

    /**
     * 执行修复（2026-11-28 需求 §4.38）：先删僵尸与孤儿条目，再把当前事件重写进世界书。
     *
     * 删除一律走 deleteEventEntryLocked：有事件卡的按名字 + chatId 复核，
     * 孤儿条目按 uid 删、内部仍校验事件前缀。别人写的条目会被拒绝，不会误删。
     * 单条失败只记进结果、不中断其余步骤——但必须报出来，不许当成成功。
     */
    function readWorldBookWithTimeout(name, ms) {
        const limit = Number(ms) || 8000;
        return new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                reject(new Error(`读取超时（${Math.round(limit / 1000)} 秒未返回）`));
            }, limit);
            readWorldBook(name).then((d) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(d);
            }, (e) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(e);
            });
        });
    }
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
                const expected = entryOpts.expectedComment !== undefined
                    ? String(entryOpts.expectedComment) : null;
                if (!e || !String(e.comment || '').startsWith(prefix)
                    || (expected !== null && String(e.comment || '') !== expected)) {
                    // 记录的位置上已经不是自己那条了，当新增处理
                    if (e) warn('世界书条目记录的位置 uid=' + uid + ' 不是自己的条目，本次按新增写入');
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
            return { uid, wasUpdate };
        });
    }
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
import {
  DEFAULT_ENTRY_ORDER,
  ENTRY_PREFIX,
  MAX_ENTRY_ORDER,
  NPC_PREFIX,
  S,
  SCENE_PREFIX,
  SHUJUKU_EXPORT_PREFIX,
  TASK_PREFIX,
  WB_HASH_LEN,
  WB_MAX_CHARS_DEFAULT,
  WB_MAX_CHARS_MIN,
  WB_MAX_ENTRY_CHARS_DEFAULT,
  WB_MAX_ENTRY_CHARS_MIN,
  ctx,
  debug,
  error,
  getMeta,
  getSettings,
  headers,
  log,
  saveMeta,
  warn,
} from '../core/base.js';
import {
  checkAbort,
  invalidateSettingsEntries,
} from '../core/utils.js';
import {
  resetJiyaoMemo,
} from './memory.js';
export {
  beginWorldBookSession,
  buildEntry,
  buildRarityWeights,
  charLoreKeyOf,
  clampMaxChars,
  clampMaxEntryChars,
  classifyBook,
  clearWorldBookCache,
  collectWorldBooks,
  commentMatchesEvent,
  commentNameOf,
  currentChatTag,
  deleteEventEntry,
  deleteEventEntryForEvent,
  deleteEventEntryLocked,
  deleteSceneEntry,
  describeBookSources,
  describeWorldBookOutcome,
  entryFingerprint,
  entryKeys,
  estimateTokens,
  eventOrderValue,
  fillConstants,
  fillTriggered,
  findEventEntryUid,
  findUnmatchedBlocks,
  getCharacterBookName,
  getLastWorldBookResult,
  hashString,
  healEntryUids,
  isBlockedEntry,
  isForeignManagedEntry,
  joinEntries,
  lastWorldBookResult,
  listEventEntries,
  loadWorldBookContext,
  matchTriggeredEntry,
  nextUid,
  normalizeForHash,
  pickWriteWorldBook,
  readWorldBook,
  readWorldBookWithTimeout,
  readWorldInfoSettings,
  rememberWorldBookResult,
  shouldIncludeTriggeredEntry,
  shouldIncludeWorldEntry,
  snapshotForeignEntries,
  sortTriggered,
  technicalEntryOk,
  textHash,
  toWorkEntry,
  upsertEventEntry,
  upsertSceneEntry,
  verifyForeignEntriesUnchanged,
  withWriteLock,
  worldBookCache,
  writeChain,
  writeWorldBook,
};
