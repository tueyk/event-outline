    // ==================== 18. 入口 ====================

    function init() {
        const context = ctx();
        if (!context) {
            warn('未取到上下文，扩展未初始化');
            return;
        }
        // M6.2：先把 spec 表自检跑一遍。写错 spec 不该让扩展起不来，
        // 但必须在日志里留痕，免得等到某个类型生成出怪大纲才回头找。
        selfCheckSpecMeta();
        getSettings();
        injectStyle();

        const start = () => {
            ensureFab();
            ensurePanel();
            addMenuButton();
            log(`v${VERSION} 已加载`);
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', start, { once: true });
        } else {
            start();
        }

        // 菜单按钮可能晚于本扩展渲染
        const timer = setInterval(() => {
            addMenuButton();
            if (document.getElementById('eo_menu_item')) clearInterval(timer);
        }, 1500);
        setTimeout(() => clearInterval(timer), 30000);

        try {
            context.eventSource.on(context.eventTypes.CHAT_CHANGED, () => {
                healEntryUids().catch(e => warn('校正条目位置失败', e));
                S.npcActivityNotice = null;
                // 2026-11-19：换对话或换角色，能读到的世界书可能整本不一样，内存里那份条目快照必须作废。
                // 这是「点屏蔽不再重读」之后仅剩的三处重读时机之一（另两处：点刷新、本扩展写完书）。
                reloadWorldBookEntries('换对话或换角色');
                if (S.panelEl && S.panelEl.classList.contains('eo-open')) renderPanel();
            });
        } catch (e) {
            warn('事件绑定失败', e);
        }

        // 每次 AI 回复落地（玩家楼 + AI 楼各算一层）就检查一次自动盘点
        try {
            context.eventSource.on(context.eventTypes.MESSAGE_RECEIVED, () => {
                scheduleAutoInventoryCheck();
                scheduleAutoNpcActivityCheck();
                // shujuku 把表格写进楼里的时机比 MESSAGE_RECEIVED 晚，
                // 立刻重绘会读到还没有表格的楼层，导致记忆来源判定成「最近楼层」。
                // 延后再绘一次，让判定跑在数据落盘之后
                setTimeout(() => {
                    S.lastAdapterSig = null;  // 强制重判，否则去重会跳过这次变化
                    if (S.panelEl && S.panelEl.classList.contains('eo-open')) renderPanel();
                }, 1500);
            });
            context.eventSource.on(context.eventTypes.GENERATION_ENDED, () => {
                scheduleAutoInventoryCheck();
                scheduleAutoNpcActivityCheck();
            });
        } catch (e) {
            warn('自动盘点事件绑定失败', e);
        }
    }

    // 自动盘点：消息事件触发后延迟检查，避免和酒馆自身的渲染抢时序
    let autoCheckTimer = S.autoCheckTimer; // 引用指向 S，值统一存 S
    let autoRunning = S.autoRunning; // 引用指向 S，值统一存 S

    function scheduleAutoInventoryCheck() {
        if (S.autoCheckTimer) clearTimeout(S.autoCheckTimer);
        S.autoCheckTimer = setTimeout(() => {
            S.autoCheckTimer = null;
            checkAutoInventory().catch(e => warn('自动盘点检查失败', e));
        }, 1200);
    }

    async function checkAutoInventory() {
        if (S.autoRunning) return;
        // 2026-11-10 批 3 第 18 项：自动盘点与手动操作互斥。
        // 原来只挡自己重入（autoRunning），手动生成/采用/盘点正跑着的时候
        // 自动盘点照样会插进来抢世界书写锁，还会把对方那句 busy 提示覆盖掉。
        // 这里看一眼令牌：锁被别的流程占着就跳过这一轮，等下次消息触发再说。
        if (S.busy && S.busyOwner && S.busyOwner !== 'inv-auto') {
            log(`自动盘点跳过：${ownerLabel(S.busyOwner)}正在进行`);
            return;
        }
        const hit = shouldAutoInventory();
        if (!hit) return;
        S.autoRunning = true;
        try {
            log(`自动盘点触发：距上次盘点已过 ${hit.since} 层（阈值 ${hit.every} 层）`);
            await runInventory('inv-auto');
            log('自动盘点完成');
            if (S.panelEl && S.panelEl.classList.contains('eo-open')) renderPanel();
        } catch (e) {
            error('自动盘点失败：' + (e && e.message || e));
        } finally {
            S.autoRunning = false;
        }
    }

    // 暴露少量调试接口
    window.EventOutline = {
        version: VERSION,
        getSettings,
        resolveAdapter,
        detectShujukuMode,
        parseChronicle,
        findChronicleSheet,
        buildJiyaoContext,
        buildStateTablesText,
        canonicalName,
        matchSheetConcept,
        shujukuScope,
        chronicleHiddenRowIds,
        resetJiyaoMemo,
        collectProperNouns,
        filterCharacterSheet,
        corpusGrams,
        chronicleHits,
        listEventEntries,
        findEventEntryUid,
        commentMatchesEvent,
        getCharacterBookName,
        pickWriteWorldBook,
        loadWorldBookContext,
        collectWorldBooks,
        readWorldInfoSettings,
        readWorldBook,
        clearWorldBookCache,
        beginWorldBookSession,
        rememberWorldBookResult,
        getLastWorldBookResult,
        describeBookSources,
        textHash,
        clampMaxChars,
        clampMaxEntryChars,
        findUnmatchedBlocks,
        describeWorldBookOutcome,
        collectSheetsFromChat,
        collectSettingsEntries,
        pullBlockedText,
        // 2026-11-19：屏蔽条目的增删与「重读世界书」的时机收口，留给测试与排障直接调。
        addBlockedEntry,
        removeBlockedEntryAt,
        removeBlockedEntry,
        peekEntriesSnapshot,
        entriesForLookup,
        reloadWorldBookEntries,
        computeSettingsEntries,
        // 2026-11-10 排障入口（只读，不改任何东西）：
        // __debugState()      看忙碌、待选、进度这些运行状态；
        // __chainPrompt(pos)  打印第 pos 个节点最终发出去的提示词全文，
        //                     用来核对用户填的额外要求 / 目的 / 框架提示是不是各只出现一次。
        __debugState: () => {
            const d = S.chainDraft || null;
            return {
                busy: S.busy,
                busyText: S.busyText,
                pendingRequest: !!S.pendingRequest,
                activeTab: S.activeTab,
                progressSteps: (S.progress && S.progress.steps || []).length,
                hasChainDraft: !!(d && d.chain),
                chainName: (d && d.chain && d.chain.chain_name) || '',
                chainNodes: (d && d.chain && Array.isArray(d.chain.nodes)) ? d.chain.nodes.length : 0,
                nodePrefs: (S.draftPrefs && Array.isArray(S.draftPrefs.__chainNodePrefs))
                    ? S.draftPrefs.__chainNodePrefs.length : 0,
            };
        },
        __chainPrompt: (pos) => {
            const d = S.chainDraft;
            if (!d || !d.chain || !Array.isArray(d.chain.nodes) || !d.chain.nodes.length) {
                return '（当前没有正在编辑的事件链骨架，先在链页生成一条）';
            }
            const n = parseInt(pos, 10) || 1;
            const prefs = S.draftPrefs || {};
            try {
                return buildChainNodePrompt(d.chain, n, prefs, '', '', null);
            } catch (e) {
                return '（生成提示词出错：' + (e && e.message || e) + '）';
            }
        },
        // 场景模式（2026-12-11）：单场景最小链路的调试与测试入口。
        // createScene 会真的发请求，测试里别乱调；其余几个是纯函数，可直接核。
        scene: {
            elements: SCENE_ELEMENTS,
            itemCount: () => SCENE_ITEM_COUNT,
            pickedList: scenePickedList,
            buildPrompt: buildScenePrompt,
            buildSystemPrompt: buildSceneSystemPrompt,
            parse: parseScene,
            entryContent: buildSceneEntryContent,
            taskContent: buildTaskEntryContent,
            taskMissing: taskMissingRequired,
            create: createScene,
            list: listSceneDrafts,
            listAdopted: listAdoptedScenes,
            get: getSceneDraft,
            discard: discardSceneDraft,
            adopt: adoptSceneDraft,
            revoke: revokeSceneDraft,
            editBuf: makeSceneEditBuf,
            save: saveSceneEdit,
        },
        // NPC 模式（2026-12-13）：调试与测试入口。
        // 与 scene 同一个写法：会真发请求的只有 create，其余纯函数可直接调。
        npc: {
            fields: NPC_FIELDS,
            alignments: NPC_ALIGNMENTS,
            alignNeighbors: npcAlignNeighbors,
            placeholders: NPC_FIELD_PLACEHOLDERS,
            buildPrompt: buildNpcPrompt,
            buildSystemPrompt: buildNpcSystemPrompt,
            parse: parseNpc,
            entryContent: buildNpcEntryContent,
            expand: npcExpandForPrompt,
            create: createNpc,
            list: listNpcDrafts,
            listAdopted: listAdoptedNpcs,
            get: getNpcDraft,
            discard: discardNpcDraft,
            adopt: adoptNpcDraft,
            revoke: revokeNpcDraft,
            save: saveNpcEdit,
            // 量提示词用的只读入口：按当前设置与上下文，拼一份和真实生成时
            // 一模一样的提示词，并给出各段字数。
            //
            // 2026-12-13 加：查「哪些语料进了 NPC 提示词、有没有多余的」时，
            // 光看代码猜不准——上下文是 gatherContext 拼的，里面好几处按设置分流。
            // 这个入口不改任何状态，也不发请求，只把结果吐出来。
            promptDump: async (opts) => {
                const o = opts || {};
                const context = ctx();
                if (!context) return { error: '未取到酒馆上下文' };
                // 与 createNpc 用同一组裁剪，否则量出来的不是真实发出去的那份
                const ctxParts = await gatherContext(null, { eventName: o.name || '' }, {
                    skipStateTables: true,
                    floors: 2,
                    skipProperNounRule: true,
                });
                const ctxText = buildOutlineContextText(ctxParts, null, { skipProperNounRule: true });
                const sysPrompt = buildNpcSystemPrompt();
                const userPrompt = buildNpcPrompt({
                    name: o.name,
                    fields: o.fields || {},
                    ctxText,
                });
                const seg = (label, text) => ({ label, chars: String(text || '').length });
                return {
                    total: String(sysPrompt).length + String(userPrompt).length,
                    systemChars: String(sysPrompt).length,
                    userChars: String(userPrompt).length,
                    segments: [
                        seg('状态表', ctxParts.stateTables),
                        seg('纪要概览', ctxParts.jiyaoList),
                        seg('纪要正文', ctxParts.jiyaoDetail),
                        seg('最近剧情', ctxParts.recentChat),
                        seg('世界书', ctxParts.worldBook),
                        seg('上下文合计', ctxText),
                    ],
                    systemPrompt: sysPrompt,
                    userPrompt: userPrompt,
                };
            },
        },
    };
    init();
import {
  gatherContext,
  shouldAutoInventory,
} from './core/assemble.js';
import {
  NPC_ALIGNMENTS,
  NPC_FIELDS,
  NPC_FIELD_PLACEHOLDERS,
  S,
  SCENE_ELEMENTS,
  SCENE_ITEM_COUNT,
  VERSION,
  ctx,
  error,
  getSettings,
  log,
  npcAlignNeighbors,
  selfCheckSpecMeta,
  taskMissingRequired,
  warn,
} from './core/base.js';
import {
  runInventory,
} from './core/flow.js';
import {
  buildChainNodePrompt,
  buildOutlineContextText,
} from './core/prompts.js';
import {
  ownerLabel,
} from './core/utils.js';
import {
  buildJiyaoContext,
  buildStateTablesText,
  canonicalName,
  chronicleHiddenRowIds,
  chronicleHits,
  collectProperNouns,
  collectSheetsFromChat,
  corpusGrams,
  detectShujukuMode,
  filterCharacterSheet,
  findChronicleSheet,
  matchSheetConcept,
  parseChronicle,
  resetJiyaoMemo,
  resolveAdapter,
  shujukuScope,
} from './data/memory.js';
import {
  beginWorldBookSession,
  clampMaxChars,
  clampMaxEntryChars,
  clearWorldBookCache,
  collectWorldBooks,
  commentMatchesEvent,
  describeBookSources,
  describeWorldBookOutcome,
  findEventEntryUid,
  findUnmatchedBlocks,
  getCharacterBookName,
  getLastWorldBookResult,
  healEntryUids,
  listEventEntries,
  loadWorldBookContext,
  pickWriteWorldBook,
  readWorldBook,
  readWorldInfoSettings,
  rememberWorldBookResult,
  textHash,
} from './data/worldbook.js';
import {
  adoptNpcDraft,
  buildNpcEntryContent,
  buildNpcPrompt,
  buildNpcSystemPrompt,
  createNpc,
  discardNpcDraft,
  getNpcDraft,
  listAdoptedNpcs,
  listNpcDrafts,
  npcExpandForPrompt,
  parseNpc,
  revokeNpcDraft,
  saveNpcEdit,
  scheduleAutoNpcActivityCheck,
} from './modes/npc.js';
import {
  adoptSceneDraft,
  buildSceneEntryContent,
  buildScenePrompt,
  buildSceneSystemPrompt,
  buildTaskEntryContent,
  createScene,
  discardSceneDraft,
  getSceneDraft,
  listAdoptedScenes,
  listSceneDrafts,
  makeSceneEditBuf,
  parseScene,
  revokeSceneDraft,
  saveSceneEdit,
  scenePickedList,
} from './modes/scene.js';
import {
  addBlockedEntry,
  addMenuButton,
  collectSettingsEntries,
  computeSettingsEntries,
  ensureFab,
  ensurePanel,
  entriesForLookup,
  injectStyle,
  peekEntriesSnapshot,
  pullBlockedText,
  reloadWorldBookEntries,
  removeBlockedEntry,
  removeBlockedEntryAt,
  renderPanel,
} from './ui.js';
export {
  autoCheckTimer,
  autoRunning,
  checkAutoInventory,
  init,
  scheduleAutoInventoryCheck,
};
