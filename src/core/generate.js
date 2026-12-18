    // ==================== 9. 生成与解析 ====================

    /**
     * 发一次模型请求，外面套一层统一处理「超时」和「用户点放弃等待」。
     * 两条出路都必须让调用方的 finally 跑起来，否则 busy 不解除，界面一直转圈只能刷新页面。
     * 走酒馆 generateRaw 的那两种模式没法中断，只能等它自己回，所以放弃等待对它们只是先把界面放开。
     */
    function callModel(systemPrompt, prompt, prefill, overrideProfile) {
        // 2026-11-10 修（评审 P1-5 / P1-6）：
        //
        // 1) 登记必须在发起请求之前完成。原来它在下面几行之后才赋值，而 doCallModel 是同步进入的，
        //    它读 S.pendingRequest 去挂 controller 时拿到的还是上一轮的旧对象，
        //    「放弃等待」abort 的是已经结束的那次请求，正在跑的这次根本停不下来。
        //
        // 2) 超时原来只清定时器和置空，既不 reject 也不 abort，outer 永远悬着、调用方 await 卡死；
        //    界面上看着放开了，那个 Promise 却永远不会结束，进度条目也一直停在进行中。
        //    现在超时走 abortPendingRequest()：它 abort 直连请求，再调 giveUp() 让这里 reject。
        //    走酒馆 generateRaw 的两种模式没有取消接口，abort 是空操作，
        //    但 giveUp 照样让外层结束——调用方拿到「已放弃等待」，总比永远等着强，且说的实话。
        //
        // 写法：先把源头攥在一个对象里，giveUp 改写它的字段，S.pendingRequest 指向的就是它。
        // 这样无论谁先谁后，外面拿到的都是同一个引用，不会指向旧壳子。
        let settleReject = null;
        const pending = {
            controller: null,
            giveUp: () => { if (settleReject) settleReject(new Error('已放弃等待：模型请求返回中')); },
        };
        S.pendingRequest = pending;

        // 2026-11-23 危晓定（方案 1C）：超时 120 秒，超时就自动重试一次。
        // 真机证据：同样的 4 万字 prompt，前两次 19 秒 / 23 秒就回来了，
        // 第三次 240 秒一个字节没有——那是上游连接挂死，不是模型慢。
        // 挂死的请求等十分钟也一样，所以不靠调大超时，靠「早点发现、换条连接重发」。
        // 重试只针对超时；接口返回的 4xx/5xx 照旧直接报错，不做无意义的重复请求。
        const limit = 120000;
        // 2026-12-03 危晓拍板（定稿口径）：会话号只由自定义直连端点的请求头承载，
        // 不再写进提示词正文；酒馆主连接那条路不再适配 opencode 的会话头。
        const promptIn = prompt;
        let finished = false;   // 外层已经有结果了，迟到的 attempt 一律作废
        let retried = false;    // 只自动重试一次
        let gen = 0;            // 第几次 attempt；旧 attempt 的 settle 靠它丢掉
        let timer = null;

        const outer = new Promise((resolve, reject) => {
            const startAttempt = () => {
                if (finished) return;
                const myGen = ++gen;
                settleReject = reject;
                doCallModel(systemPrompt, promptIn, prefill, overrideProfile).then(
                    (v) => { if (!finished && myGen === gen) { finished = true; resolve(v); } },
                    (e) => { if (!finished && myGen === gen) { finished = true; reject(e); } }
                );
            };
            const onTimeout = () => {
                if (finished || S.pendingRequest !== pending) return;
                if (!retried) {
                    retried = true;
                    gen++;   // 让被掐掉的这次的结果作废，不许它 reject 外层
                    log(`模型请求超过 ${Math.round(limit / 1000)} 秒仍未收口，自动重试一次`);
                    const c = pending.controller;
                    pending.controller = null;
                    try { if (c) c.abort(); } catch (e) { /* 老浏览器没有 abort，忽略 */ }
                    timer = setTimeout(onTimeout, limit);
                    startAttempt();
                    return;
                }
                log(`模型请求超过 ${Math.round(limit / 1000)} 秒仍未收口（已重试一次），按放弃等待处理`);
                abortPendingRequest();
            };
            timer = setTimeout(onTimeout, limit);
            startAttempt();
        });

        function settle() {
            clearTimeout(timer);
            if (S.pendingRequest === pending) S.pendingRequest = null;
        }
        return outer.finally(settle);
    }

    /**
     * 真正发起请求。第三参 overrideProfile 只在「测试连接」这类场景用：
     * 指定这一次用哪套配置，不读也不改全局 activeProfileId。
     */
    function doCallModel(systemPrompt, prompt, prefill, overrideProfile) {
        const context = ctx();
        if (!context) {
            error('调用模型失败：取不到酒馆上下文');
            return Promise.reject(new Error('未取到酒馆上下文'));
        }
        const s = getSettings();
        const profile = overrideProfile
            || (s.apiProfiles || []).find(p => p.id === s.activeProfileId)
            || { id: 'main', name: '跟随酒馆主连接', mode: 'main' };
        const t0 = Date.now();
        debug(`调用模型：配置「${profile.name || profile.id}」（mode=${profile.mode || 'main'}），system ${String(systemPrompt).length} 字，prompt ${String(prompt).length} 字`);
        if (S.busy && S.progress.startedAt) {
            step(`请求模型（「${profile.name || profile.id}」，输入约 ${Math.round((String(systemPrompt).length + String(prompt).length) / 1000)} 千字）`);
        }

        const finish = (out) => {
            log(`模型返回：${String(out || '').length} 字，耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
            if (S.busy && S.progress.startedAt) step(`模型已返回 ${String(out || '').length} 字`);
            return out;
        };
        const failed = (e) => {
            error(`调用模型失败（耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒）：${e && e.message || e}`);
            // 2026-12-08 危晓：这里原来用 step() 另起一行写「模型调用失败：…」，
            // 而调用方紧接着又走 failProgress()，把同一个原因再缀到上一行后面，
            // 进度条里于是出现两条一模一样的「已放弃等待模型返回」。
            // 现在失败只用 failProgress 标一行（它会认重），这里不再另起一行。
            // 日志侧不受影响——上面那行 error() 照记，事后翻日志仍看得到耗时与原因。
            throw e;
        };

        // 2026-12-02 自审：doCallModel 里在调模型之前抛出的异常（取上下文、拼配置）原来会绕过 failed()，
        // 日志里只剩调用方那一行、没有「调用模型失败（耗时 …）」的记录，事后追不到是哪一次卡住的。
        // 下面两处返回都用 Promise.resolve(...) 包了一层，同步抛错也走同一个失败回调。
        // 直连模式：自己发 HTTP，不经过酒馆
        if (profile.mode === 'direct') {
            return Promise.resolve().then(() => callDirectApi(profile, systemPrompt, prompt)).then(finish, failed);
        }

        // 走酒馆 generateRaw 的两种模式
        if (!context.generateRaw) {
            error('调用模型失败：当前酒馆上下文没有 generateRaw，无法发起生成');
            return Promise.reject(new Error('generateRaw 不可用'));
        }
        // 只剩「跟随酒馆主连接」这一条走 generateRaw 的路：不指定连接源，也不指定模型，
        // 完全用酒馆当前选中的那套（2026-11-02 去掉了可指定连接源的旧档）
        //
        // 2026-12-03 第三轮（危晓拍板）：会话头不再写进提示词。会话 ID 只由直连那条路的请求头
        // 承载（见 callDirectApi → applyOpenCodeHeader），酒馆主连接这条路不再适配 opencode 会话头，
        // 所以这里直接把 prompt 与 systemPrompt 原样交给 generateRaw，没有任何替换动作。
        // Promise.resolve().then 包一层：generateRaw 若同步抛错，也走 failed() 记一行失败日志
        return Promise.resolve().then(() => context.generateRaw({ prompt, systemPrompt, prefill: String(prefill || '') })).then(finish, failed);
    }

    /** 直连请求的超时时间：设置里配的优先，没配或配坏就用 3 分钟 */
    function directTimeoutMs() {
        const n = Number((getSettings().request || {}).timeoutMs);
        return Number.isFinite(n) && n >= 5000 ? n : 180000;
    }

    /**
     * 极简 YAML 解析（2026-11-02）：只覆盖「键: 值」和「键:」两种行。
     * 请求体这两段本来就是给人手填的简单结构，不需要完整 YAML 能力；
     * 解析失败只返回空对象，不抛错——填错不该让整次请求失败。
     */
    function parseFlatYaml(text) {
        const out = {};
        const lines = String(text || '').replace(/\r/g, '').split(NL);
        for (const raw of lines) {
            const line = raw.trim();
            if (!line || line.startsWith('#')) continue;
            const idx = line.indexOf(':');
            if (idx <= 0) continue;
            const key = line.slice(0, idx).trim().replace(/^["']|["']$/g, '');
            let val = line.slice(idx + 1).trim();
            if (!key) continue;
            if (val === '') { out[key] = {}; continue; }
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
            } else if (val === 'true') { out[key] = true; continue; }
            else if (val === 'false') { out[key] = false; continue; }
            else if (val === 'null' || val === '~') { out[key] = null; continue; }
            else if (/^-?\d+$/.test(val)) { out[key] = Number(val); continue; }
            else if (/^-?\d+\.\d+$/.test(val)) { out[key] = Number(val); continue; }
            else if (val.startsWith('[') && val.endsWith(']')) {
                const inner = val.slice(1, -1).trim();
                out[key] = inner ? inner.split(',').map(x => x.trim().replace(/^["']|["']$/g, '')) : [];
                continue;
            }
            out[key] = val;
        }
        return out;
    }

    /** 把 YAML 文本里的键合并进目标对象（同名覆盖） */
    function mergeYamlInto(target, text) {
        if (!text || !String(text).trim()) return target;
        const parsed = parseFlatYaml(text);
        for (const k of Object.keys(parsed)) target[k] = parsed[k];
        return target;
    }

    /** 按 YAML 文本里的键名从对象里删字段 */
    function excludeYamlKeys(target, text) {
        if (!text || !String(text).trim()) return target;
        for (const raw of String(text).replace(/\r/g, '').split(NL)) {
            // 一行一个键名是最好填的写法，不用写成 YAML 列表；带冒号的也认
            let line = raw.trim();
            if (!line || line.startsWith('#')) continue;
            if (line.startsWith('- ')) line = line.slice(2).trim();
            const idx = line.indexOf(':');
            const key = (idx > 0 ? line.slice(0, idx) : line).trim().replace(/^["']|["']$/g, '');
            if (key) delete target[key];
        }
        return target;
    }

    /** 直接调用 OpenAI 兼容的 /chat/completions，不经过酒馆连接源 */
    async function callDirectApi(profile, systemPrompt, prompt) {
        const base = String(profile.baseUrl || '').trim().replace(/\/+$/, '');
        if (!base) throw new Error('直连配置缺少 base URL');
        if (!profile.model) throw new Error('直连配置缺少模型名');
        const apiKey = String(profile.apiKey || '').trim();
        if (!apiKey) throw new Error('直连配置缺少 API 密钥');

        const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
        const body = {
            model: profile.model,
            messages: [
                { role: 'system', content: String(systemPrompt || '') },
                { role: 'user', content: String(prompt || '') },
            ],
            temperature: Number.isFinite(Number(profile.temperature)) ? Number(profile.temperature) : 0.7,
            stream: false,
        };
        if (Number(profile.maxTokens) > 0) body.max_tokens = Number(profile.maxTokens);

        // 请求体三段（2026-11-02）：与酒馆里同名设置一个意思
        //   包含主体参数：往请求体里塞自定义字段，同名覆盖
        //   排除主体参数：按名字删字段
        //   包含请求标头：往请求头里塞自定义字段，同名覆盖
        const extraHeaders = {};
        mergeYamlInto(body, profile.includeBody);
        excludeYamlKeys(body, profile.excludeBody);
        mergeYamlInto(extraHeaders, profile.includeHeaders);
        // 2026-12-15：酒馆后端默认按全局 custom 连接取当前激活密钥，不看扩展配置档里的 apiKey。
        // 这里用本档的密钥生成唯一一份 Authorization，经 custom_include_headers 交给后端；
        // 后端在最终请求头里用自定义头覆盖默认头，每个配置档才真正各用各的密钥。
        // 先删掉用户「包含请求标头」里可能写的同名头，保证不由那里改写鉴权。
        Object.keys(extraHeaders).forEach((k) => {
            if (String(k).toLowerCase() === 'authorization') delete extraHeaders[k];
        });
        extraHeaders.Authorization = 'Bearer ' + apiKey;

        // 2026-12-02（危晓）：目标地址是 opencode 时补一个会话头，其余地址一个字节都不改。
        // 放在用户自定义头之后调：用户自己写了同名头就以他的为准。
        applyOpenCodeHeader(extraHeaders, url);
        // 2026-12-10 修（真机 t0 is not defined）：下面超时分支要拿「等了多久」，
        // 原先直接引用 doCallModel 里的 t0——那是另一个函数的作用域，早结束了。
        // 真超时被掐断时这里先炸 t0 is not defined，把「等了 N 秒没有返回」这句顶掉，
        // 让人分不清是真超时还是网络断了。计时起点就在本函数里立。
        const t0 = Date.now();
        // 以前这里没有任何超时：接口挂住就永远等下去，busy 不会解除，只能刷新页面
        const timeoutMs = directTimeoutMs();
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        // 2026-12-08 危晓报：点「放弃等待」之后，提示却写成「等了 180 秒没有返回」。
        // 根因是 abort 有两条来源——超时自己掐断、用户点按钮掐断——而 catch 里一律按超时写文案。
        // 这里用 S.abortReason 记下是谁掐的，catch 按它给对应的话。
        if (typeof S !== 'undefined') S.abortReason = '';
        if (S.pendingRequest && controller) {
            S.pendingRequest.controller = controller;
            // 「放弃等待」按钮走这里：abort 之后 fetch 会抛 AbortError。
            // 先标上来源再 abort，否则 abort 同步触发 catch 时标记还没写进去。
            const prevGiveUp = S.pendingRequest.giveUp;
            S.pendingRequest.giveUp = () => {
                if (typeof S !== 'undefined') S.abortReason = 'user';
                prevGiveUp();
                try { controller.abort(); } catch (e) { /* 忽略 */ }
            };
        }
        const timer = setTimeout(() => {
            if (typeof S !== 'undefined' && !S.abortReason) S.abortReason = 'timeout';
            if (controller) { try { controller.abort(); } catch (e) { /* 忽略 */ } }
        }, timeoutMs);

        let resp;
        // 2026-12-04（危晓）：opencode zen 不返回 CORS 头，浏览器直连一律 Failed to fetch。
        // 但 /chat/completions 这类路径在酒馆这边是同源的（酒馆自己的代理在同一个域名下），
        // 所以直连改为走酒馆后端代发：POST /api/backends/chat-completions/generate。
        try {
            resp = await fetch('/api/backends/chat-completions/generate', {
                method: 'POST',
                // 2026-12-04：酒馆把 X-CSRF-Token 要求写在自己的 getRequestHeaders() 里，
                // 扩展里没有全局 getCsrfToken（酒馆的 request.js 也只在模块内部用），
                // 所以这里跟世界书那几处一样借 ctx().getRequestHeaders()。
                headers: Object.assign({ 'Content-Type': 'application/json' }, headers()),
                body: JSON.stringify({
                    chat_completion_source: 'custom',
                    // 2026-12-04：后端 custom 分支自己会补 /chat/completions（chat-completions.js:2751
                    // `endpointUrl = ${apiUrl}/chat/completions`），这里只能给 base；给了全路径会变成
                    // .../v1/chat/completions/chat/completions，opencode 回 Not Found。
                    custom_url: base,
                    custom_include_headers: Object.entries(extraHeaders).map(([k, v]) => k + ': ' + v).join('\n'),
                    custom_include_body: String(profile.includeBody || ''),
                    custom_exclude_body: String(profile.excludeBody || ''),
                    model: profile.model,
                    messages: body.messages,
                    temperature: body.temperature,
                    stream: false,
                    ...(body.max_tokens ? { max_tokens: body.max_tokens } : {}),
                    chat_id: (typeof S !== 'undefined' && S.openCodeSession) || undefined,
                }),
                signal: controller ? controller.signal : undefined,
            });
        } catch (e) {
            if (e && (e.name === 'AbortError' || e.code === 20)) {
                // 2026-12-08：按来源给话。用户点「放弃等待」时不能说成「等了 180 秒」——
                // 那是用户自己结束的，与等满超时是两回事，写错了会让人以为按钮没生效。
                if (typeof S !== 'undefined' && S.abortReason === 'user') {
                    // 2026-12-08：带上停在哪一步，与其他检查点的写法一致
                    throw new Error('已放弃等待：模型请求返回中');
                }
                const waited = Math.round((Date.now() - t0) / 1000);
                throw new Error(`等了 ${waited} 秒没有返回，已放弃`);
            }
            throw new Error(`无法连接 ${url}：${e && e.message || e}`);
        } finally {
            clearTimeout(timer);
            if (typeof S !== 'undefined') S.abortReason = '';
        }
        const text = await resp.text();
        if (!resp.ok) {
            const brief = text.length > 300 ? text.slice(0, 300) + '…' : text;
            throw new Error(`HTTP ${resp.status}：${brief}`);
        }
        let data;
        try {
            data = JSON.parse(text);
        } catch (e) {
            throw new Error('返回的不是 JSON：' + (text.length > 200 ? text.slice(0, 200) + '…' : text));
        }
        const msg = data && data.choices && data.choices[0] && data.choices[0].message;
        const out = msg && (msg.content != null ? msg.content : msg.reasoning_content);
        if (out == null) {
            throw new Error('返回结构里没有 choices[0].message.content：' + JSON.stringify(data).slice(0, 200));
        }
        return String(out);
    }

    /**
     * 测试连接：发一条极短请求，返回结果文本供界面显示。
     * 以前这里收着 profile 却不用，内部读全局 activeProfileId，调用处只好临时改全局再改回来；
     * 测试期间点生成就会用测试配置去请求，白烧一次钱。现在直接用传进来的这套配置。
     */
    async function testProfile(profile) {
        const t0 = Date.now();
        const out = await callModel('你是一个连通性测试助手，只回一个字。', '只回复两个字：收到', undefined, profile);
        return { ok: true, ms: Date.now() - t0, sample: String(out || '').trim().slice(0, 60) };
    }

    /** 从文本中提取代码块内容 */

    /** 极简 YAML 解析：覆盖大纲实际会出现的结构（2-4 层映射与列表） */


    // ---------- 结构规范化 ----------

    // 中文键 → 英文键。和 OUTLINE_KEY_LABEL 方向相反，但那张表是给显示用的、
    // 这里要处理的是模型把键写成中文的情况，所以单独维护，遇到新的再补。
    // 值冲突的（比如「内容」在 paths 里是 route、在 nodes 里是 info）不放在这张表，
    // 由 normalizeOutline 按上下文判断。

    // 「节点」这个词在 paths 里模型常用来写「必经/可跳过」，在别处才是编号。
    // 这正是中文键最麻烦的地方：同名不同义，只能看上下文。

    /**
     * 把解析结果里的中文键就地规范化成英文键，返回 {obj, renamed, lost}。
     * renamed 是改掉的键数（用来在日志里记一笔「模型又没按格式来」），
     * lost 是同名冲突被合并掉的信息。
     */

    /**
     * 清掉零宽字符与方向控制字符（2026-11-15 真机）。
     *
     * 模型输出过 `"primary": "N​S​F​W"`——三个字母之间夹了 U+200B，
     * 肉眼看不出，字符串比较必然不等：类型匹配不到「NSFW」表、
     * 世界书标签也跟着带脏字符。这类字符一律在解析层清掉，
     * 不指望提示词去约束（提示词管不住模型怎么打字）。
     */

    /** 规范化整份大纲：中文键转英文，冲突的记日志 */

    /**
     * 把误写进 structure 的外层键搬回外层（2026-11-06 真机）。
     *
     * 为什么要有这一步：选禁忌秘辛时模型把 forbidden 整块写进了 structure，
     * 外层就此缺一个必填键、判 ok=false，而且那六条禁止事项从状态卡和盘点提示词
     * 里都读不到（那两个地方只读外层），等于白写。prompt 里其实写着
     * 「structure 里不许出现外层键」，但几百行提示词里这一句约束不住。
     *
     * 只搬这一种情况，不做别的修复：
     *   - 外层已经有同名键时不覆盖，原样保留，structure 里那份留着不动（可能是内层真需要的）
     *   - contract 是可选外层键，一并搬
     *   - 事件名/简介/类型不碰：它们不太可能被写进 structure，真写了多半是模型认错了整体结构，
     *     那种情况该让它照实报错，而不是替它猜
     */

    /**
     * 把 YAML 块外面的【中文段落】补回大纲（2026-11-06 真机）。
     *
     * 真实案例：战斗「独猎赤鬃」的模型输出，fence 内是完整 YAML，
     * fence 外又用中文写了三段——【推进路径】【推进所需最少信息节点编号】【参与角色】。
     * 那段占全文 18%（672 字），内容全是有用的，parseOutline 只取 fence 内，
     * 于是面板上「展示的大纲比原文少了一大截」，用户看着就是内容丢了。
     *
     * 为什么不干脆改 prompt 让它别写到外面：prompt 里本来就要求「用 YAML 输出，包含」这五项，
     * 模型仍然这么写过。几百行提示词里的一句约束不住，所以这里做兜底。
     *
     * 只补这三个键，且只在外层/内层都还没有这个键时补——模型自己写在 YAML 里的那份优先，
     * 不拿外面的文本去覆盖结构化数据。
     */


    /**
     * 检查大纲结构是否完整。返回 {ok, missing[], warnings[], summary, drift, mainType}。
     * 这里只判断，不修复——解析器出错时要让用户立刻看见，而不是静默降级。
     *
     * 2026-11-05 一期 M1：按定稿 §9 拆成两层。
     *   外层（missing）：event_name / event_brief / event_type / time_pressure / danger /
     *                     forbidden / structure，缺了就算失败、要重试。所有类型一样。
     *   内层（warnings）：按主类型取该类型的内层键，缺了只警告，不判失败。
     *                     战斗事件没有 core_truth 是正常的，不能拿案件的尺子去量。
     *
     * 拆之前的老版本把 core_truth / nodes / min_nodes_for_deduction / characters
     * 当无条件必查，等于逼着每一种事件都长成案件——这正是这次改造要治的病。
     * 现在这些留在内层，只有主类型是案件推理时才当作该看的字段。
     */

    /** 同上，但显式指定主类型（生成时拿得到用户选的那个，解析后从 event_type.primary 也能读） */
    // ---------- 阶段数组（2026-11-05 M4，定稿 1N）----------
    // structure.phases 描述「这个多段事件由哪几段组成」，最多 3 段。
    // 口径（2026-11-05 危晓定）：主类型那套完整字段仍在 structure 顶层，
    // phases 里每段只写精简字段——不把每段都做成完整骨架，否则 prompt 会膨胀数倍。
    // phases 本身可选：单段事件不写，多段事件才写。

    /**
     * 校验阶段数组。返回 { warnings, count }。
     *
     * 为什么单独成函数而不是塞进 checkOutlineQualityFor：
     * 阶段数组是跨类型的东西（案件、战斗都能是多段的），与主类型无关，
     * 塞进去会让那个函数再长一截，也不好在渲染层复用同一个口径。
     *
     * 只进 warnings 不进 missing：与内层的口径一致（硬外层、软内层），
     * 阶段写得不好不该让整份大纲作废，但要让用户看见。
     */

    /**
     * 2026-11-16：某类型某字段的 spec 是否标了 mayBeEmpty。
     * 标了的字段允许为空——参数取「无」「一个人守」时骨架里那张表就是空的，
     * 空是按要求来的，必需性检查与条目数下限都不该再挑它的毛病。
     */
    /**
     * 2026-11-16：必需性检查里「哪些 required 字段算缺失」这一段，抽成纯判定。
     *
     * 为什么抽出来：这段有三条放行规则（参数指定为空、spec 标了 mayBeEmpty、
     * 以及常规的空值判断），混在 checkOutlineQualityFor 的循环里时，测试要么
     * 把整个检查器的十几个依赖搬进沙箱，要么就只能靠字符串匹配消息——后者消息
     * 一改就假绿。抽成无副作用的纯函数后，正反两条断言零依赖即可覆盖。
     *
     * 放行规则：
     *   1. spec 标了 mayBeEmpty —— 参数取「无」「一个人守」时这张表本来就是空的；
     *   2. 本次参数把它定成「没有」—— emptyByParam 里点名了；
     *   3. 有值 —— 不缺失。
     * 其余情况才算缺失。
     *
     * @param {string} mainType      主类型名（决定读哪张 spec）
     * @param {object} outline       解析出来的大纲对象
     * @param {Set|null} emptyByParam 本次参数指定为空的字段名集合，可省略
     * @returns {string[]}           缺失的字段名
     */

    /**
     * 2026-11-16：硬约束参数取「无/最低档」时骨架里那张表会被清空，
     * 但这些字段多在 spec 的 required 里，必需性检查会报「缺失或为空」，
     * 用户按参数选「无」反倒被自家检查挑毛病。
     * emptyByParam 是「本次参数指定为空的字段名」集合，命中就跳过那条告警。
     */

    function parseInventory(raw) {
        const jsonText = extractCodeBlock(raw, 'json');
        let structured = null;
        if (!jsonText) {
            warn('盘点解析：模型回复里没有 json 代码块，本次盘点仅保留原文，节点清单不变');
        }
        if (jsonText) {
            try {
                structured = JSON.parse(jsonText);
            } catch (e) {
                // 尝试修补常见错误
                try {
                    structured = JSON.parse(jsonText.replace(/,\s*([}\]])/g, '$1'));
                    warn('盘点解析：JSON 有尾逗号等格式问题，修补后解析成功');
                } catch (e2) {
                    error('盘点 JSON 解析失败，本次盘点不更新节点', e2);
                }
            }
            if (structured) {
                const t = Array.isArray(structured.triggeredNodes) ? structured.triggeredNodes.length : 0;
                debug(`盘点解析：触发节点 ${t} 条，顶层键 ${Object.keys(structured).join('、') || '无'}`);
            }
        }
        return { structured, raw: String(raw || '') };
    }
import {
  NL,
  S,
  applyOpenCodeHeader,
  ctx,
  debug,
  error,
  extractCodeBlock,
  getSettings,
  headers,
  log,
  parseSimpleYaml,
  warn,
} from './base.js';
import {
  abortPendingRequest,
  step,
} from './utils.js';
export {
  callDirectApi,
  callModel,
  directTimeoutMs,
  doCallModel,
  excludeYamlKeys,
  mergeYamlInto,
  parseFlatYaml,
  parseInventory,
  testProfile,
};
