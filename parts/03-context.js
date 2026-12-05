    // ==================== 2. 上下文 ====================

    function ctx() {
        return window.SillyTavern && window.SillyTavern.getContext
            ? window.SillyTavern.getContext()
            : null;
    }

    /**
     * 扩展运行日志：内存里留一份，另在聊天元数据里存档一份，两份都最多 500 条（见 04-store.js）。
     * 只记录本扩展自己的动作：挂载、读写世界书、适配器判定、生成与解析、
     * 打勾变更、错误。不记录聊天内容本身，避免把剧情抄进日志。
     * 2026-12-02（危晓）：存档那份原先只留警告与错误、单条截 500 字，现在改成所有等级都存、不截断。
     */
    const RUNTIME_LOG_MAX = 500;
    let runtimeLog = S.runtimeLog; // 引用指向 S，值统一存 S
    // 未读错误数：日志页标签上挂红点用，点进日志页就清零
    let unreadErrors = S.unreadErrors; // 引用指向 S，值统一存 S

    // 日志级别：四级都收，debug 也收（2026-12-02 危晓：存档改成全等级，内存与存档口径一致）
    const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];
    const LOG_LEVEL_LABEL = { debug: '调试', info: '信息', warn: '警告', error: '错误' };

    function debugEnabled() {
        try {
            const s = getSettings();
            return !!(s && s.debug);
        } catch (e) {
            return false;
        }
    }

    function pushRuntimeLog(level, args) {
        // 2026-12-02（危晓）：原先是「debug 且开关没开就丢」，存档改成全等级之后，
        // 内存那份再滤一遍就等于存档里有、页面上看不到，两边对不上。改成一律收。
        let text;
        try {
            text = args.map(a => {
                if (typeof a === 'string') return a;
                if (a instanceof Error) return a.message + (a.stack ? '\n' + a.stack.split('\n')[1] : '');
                try { return JSON.stringify(a); } catch (e) { return String(a); }
            }).join(' ');
        } catch (e) {
            text = String(args[0]);
        }
        // 只到秒：同一条警告在内存与存档里各有一份，两边都有秒才比得出先来后到；
        // 原来只到分钟（2026-12-03 危晓：日志看不出 13:42:08 先失败、13:43:11 才重试成功）。
        const d = new Date();
        const two = (v) => String(v).padStart(2, '0');
        const entry = {
            at: two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()),
            date: d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()),
            level,
            text,
        };
        S.runtimeLog.push(entry);
        if (S.runtimeLog.length > RUNTIME_LOG_MAX) S.runtimeLog.splice(0, S.runtimeLog.length - RUNTIME_LOG_MAX);
        // 2026-12-02（危晓）：所有等级的日志都另存一份进聊天元数据，刷新页面后还能翻到现场。
        // 存档那份的保留量与单条长度由 04-store.js 的 archiveLog 管，两处各存各的。
        try { archiveLog(level, text); } catch (e) { /* 存档没就绪不影响主流程 */ }

        // 日志页不常开着，生成失败这种提示只发 toast 容易被滚走：留到下次打开面板再说。
        // 2026-12-02 自审补的，只对错误级生效。
        if (level === 'error') {
            S.unreadErrors = Math.max(1, Number(S.unreadErrors) || 0);
        }
    }

    function log(...args) {
        pushRuntimeLog('info', args);
        console.log(LOG_PREFIX, ...args);
    }

    function warn(...args) {
        pushRuntimeLog('warn', args);
        // 警告也算未读：结构缺失这类问题以前只落 warn，没人看见就等于没报
        S.unreadErrors++;
        console.warn(LOG_PREFIX, ...args);
    }

    function error(...args) {
        pushRuntimeLog('error', args);
        S.unreadErrors++;
        console.error(LOG_PREFIX, ...args);
    }

    function debug(...args) {
        pushRuntimeLog('debug', args);
        if (debugEnabled()) console.debug(LOG_PREFIX, ...args);
    }

    // ==================== 2.1 opencode 会话头 ====================
    /**
     * 给 opencode 的请求带上会话 ID（2026-12-02 危晓）。
     *
     * 为什么要带：opencode 的 Go 订阅把所有会话攒在一个配额池里，服务端靠 `x-opencode-session`
     * 认「这还是不是同一件事」。不带的话每次请求都是一个新会话，同一件事被拆成几十份记账。
     *
     * 2026-12-04 危晓：这几段原先单独放在 parts/03b-opencode.js，排进构建要多维护一个片段，
     * 合回本文件。只做三件事：认出这是不是 opencode 的地址、拿到这条请求该用的会话 ID、
     * 把它塞进请求头。会话 ID 存在聊天元数据里（见 04-store.js 的 ensureSessionMap），
     * 粒度与生死也由那边管。只在地址命中 opencode.ai 时才动请求头，别的服务一个字节都不改。
     */
    const OPENCODE_HEADER = 'x-opencode-session';

    /** 这个地址是不是 opencode 的接口：opencode.ai 及其子域 */
    function isOpenCodeUrl(url) {
        const u = String(url || '').trim();
        if (!u) return false;
        try {
            const host = new URL(u).hostname.toLowerCase();
            return host === 'opencode.ai' || host.endsWith('.opencode.ai');
        } catch (e) {
            // 地址不规范（缺协议头之类）就按文本判一眼，不抛错
            return /^[a-z][a-z0-9+.-]*:\/\/([a-z0-9-]+\.)*opencode\.ai([/:?#]|$)/i.test(u);
        }
    }

    /**
     * 这次请求该用的会话 ID。返回空串表示不必带。
     *
     * 已经是空串就不动它——单事件、链节点、测试连接在调用前都会先取好（见 11-flow.js），
     * 走到这里还是空，说明这次调用不属于任何一件事（例如连通性测试），那就原样放过。
     */
    function openCodeSessionFor(url) {
        if (!isOpenCodeUrl(url)) return '';
        const cur = String(S.openCodeSession || '').trim();
        if (cur) return cur;
        const made = newSessionId();
        S.openCodeSession = made;
        return made;
    }

    /** 往请求头里塞会话 ID。用户自己在「包含请求标头」里写了同名头就以用户的为准，不覆盖。 */
    function applyOpenCodeHeader(headers, url) {
        // 2026-12-04：酒馆后端按分号切自定义头（yaml 解析后 split(';')），
        // 换行分隔在那边会被当成一个整头名，请求打出去就不是 opencode 要的形状了。
        // 值里本来就可能带逗号或空行，这里只保留头名与值，不做引号转义。
        mergeHeaderLines(headers);
        const sid = openCodeSessionFor(url);
        if (!sid) return headers;
        const has = Object.keys(headers || {}).some(k => String(k).toLowerCase() === OPENCODE_HEADER);
        if (has) return headers;
        headers[OPENCODE_HEADER] = sid;
        return headers;
    }

    /**
     * 2026-12-04：把请求头对象的每个值里换行统一改成分号。
     *
     * 酒馆后端的 mergeObjectWithYaml 实为 yaml.parse，按分号切分；换行分隔的
     * 「Authorization: Bearer x\nx-opencode-session: ses_y」会被当成一个整头名，
     * 打出去就是 opencode 眼中的「Not Found」（它收到的不是一个合法请求头）。
     * 这里只处理已经是字符串的值，不碰对象与数组，也不做引号转义。
     */
    function mergeHeaderLines(headers) {
        if (!headers || typeof headers !== 'object') return;
        for (const k of Object.keys(headers)) {
            const v = headers[k];
            if (typeof v === 'string' && /[\r\n]/.test(v)) headers[k] = v.replace(/[\r\n]+/g, '; ');
        }
    }

