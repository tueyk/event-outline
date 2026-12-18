    // ==================== 1. 状态 ====================
    // 界面的可变状态只有这一个对象（评审 B2，2026-11-02 收口）。
    // 新增状态一律加在这里，别在文件各处分头 let——分头写过一次就散成十几处，
    // 重绘、切对话、重连之后哪一处忘了重置都查不出来。
    // 只放「会变」的状态；设置、解析出的常量不在这里。
    const S = {
        runtimeLog: [],
        unreadErrors: 0,
        writeChain: Promise.resolve(),
        lastAdapterSig: null,
        pendingRequest: null,
        // 2026-12-08：流程中断信号。用户点「放弃等待」时置真，
        // 各耗时步骤的检查点（checkAbort）看到它就抛错退出，
        // 不光能停模型请求，也能停读世界书、读楼层这些不带请求的步骤。
        abortFlow: false,
        // abort 的来源（'user' / 'timeout'），决定界面提示怎么写
        abortReason: '',
        pendingConfirm: null,
        draftPrefs: null,
        draftGroupModes: null,
        draftName: '',
        busy: false,
        // 2026-11-10 批 3 第 18 项：谁占着这个忙碌状态。
        // 原来只有一个布尔值，任何一条流程跑完都 setBusy(false)，把别人的锁一起放了；
        // 自动盘点和手动操作抢同一把锁时更糟：手动弹「正在盘点」时，
        // 自动盘点跑完一句 setBusy(false) 就把提示条收掉了，而手动那次还在跑。
        // 令牌记的是占用者标识（'gen' / 'inv' / 'inv-auto' / 'adopt' / 'close' …），
        // 只有持有者能解锁，别人要动就被告知「正在做另一件事」。
        busyOwner: null,
        busyText: '处理中…',
        busyText: '处理中…',
        panelEl: null,
        fabEl: null,
        backdropEl: null,
        fabState: { anchor: { x: 14, y: 40 }, dock: 'left' },
        activeTab: 'gen',
        editingDraftId: null,
        draftEditBuf: null,
        draftEditIssues: null,
        pendingDraftEditDirty: false,
        logFilter: 'all',
        logKeyword: '',
    logAtBottom: true,
        autoCheckTimer: null,
        autoRunning: false,
        // NPC 动向更新：独立于事件盘点的自动检查与失败提示
        npcActivityAutoTimer: null,
        npcActivityAutoRunning: false,
        npcActivityNotice: null,
        // 状态页内的子页签：'event' 事件盘点 / 'npc' NPC 动向
        statusSubTab: 'event',
        // 2026-12-14：ownerTab 记这一轮进度是哪一页发起的，进度条只挂那一页
        progress: { steps: [], startedAt: 0, endedAt: 0, timer: null, ownerTab: '', ownerMode: '', hostKey: '' },
        previewDraftIds: new Set(),
        // 和 previewDraftIds 分开：看原文不必连大纲一起展开（2026-11-04）
        previewRawDraftIds: new Set(),
        // 当前事件的「事件大纲」「模型原始输出」两块由按钮控制显示还是收起（2026-11-04 危晓要求）。
        // 和待选事件一样做成开关，而不是只能靠折叠块自己点：以前原始输出藏在事件大纲下面，
        // 想单独看原文也得先把大纲点开。默认都收着，避免一进生成页就是几百行。
        currentShowOutline: false,
        currentShowRaw: false,
        // 2026-12-02（危晓）：这次请求要带的 opencode 会话 ID，由调用方在发起生成前置好。
        // 为什么放在这里而不是逐层传参：链路是 createEvent → callModel → doCallModel → 直连/generateRaw，
        // 中间隔着八个片段，参数一路加下去每个签名都要改；而它是一次生成的上下文，不是某个函数的入参。
        // 用完不自动清——同一件事的一个 ID 会连续用于重试与后续节点，清早了反而会换成一个没见过的 ID。
        // 2026-12-14 NPC 页：这一页要读到的世界书原文（长驻看板，书改了要看得见），
        // 结构 { name, data, loading }。这是页面缓存，不是检索结果——结果在聊天存档里。
        npcPageBook: null,
        // 2026-12-14 NPC 页：进度条的展开状态。
        // 检索开始时自动展开、结束时自动折叠（危晓定）；用户手动开合后以手动为准。
        npcProgressOpen: false,
    };
