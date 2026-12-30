// dsh-memory-continuum — browser half.
//
// Adds a dedicated "记忆延续" tab on the official Plugins page. The tab talks
// only to this package's own /memory-continuum/api/* routes. It never edits
// another plugin's state, profile file, or global browser objects.
window.__ModuleLoader__.load({
  id: "dsh-memory-continuum",
  factory: (require) => {
    "use strict";

    const React = require("react");
    const h = React.createElement;
    const NS = "memoryContinuum";
    const API = "/memory-continuum/api";
    const STYLE_ID = "dsh-memory-continuum/ui.css";

    const STRINGS = {
      zh: {
        tabLabel: "记忆延续",
        heading: "记忆延续",
        subtitle: "跨会话长期记忆与旧会话回溯。启动时自动只读扫描旧版 dsh-memory-evolve 记忆目录和此前的 DSH 会话；旧数据不会被改写或删除。",
        rescan: "重新扫描旧记忆",
        rescanning: "扫描中…",
        extractMemories: "提炼长期记忆",
        extracting: "提炼中…",
        refresh: "刷新",
        refreshing: "读取中…",
        statMemories: "长期记忆",
        statArchived: "已归档",
        statSessions: "历史会话",
        statTurns: "历史对话轮",
        statLogs: "旧日志",
        searchPlaceholder: "搜索记忆内容或旧会话关键词",
        searchAria: "搜索记忆",
        scopeAll: "全部范围",
        scopeUser: "用户档案",
        scopeGlobal: "全局记忆",
        scopeProject: "项目记忆",
        scopeHistory: "旧会话回溯",
        showArchived: "只看已归档",
        memoriesTitle: "长期记忆",
        historyTitle: "旧会话回溯",
        noMemories: "没有符合条件的长期记忆",
        noMemoriesHint: "可以换个关键词，或关闭“只看已归档”。",
        noHistory: "没有找到旧会话片段",
        noHistoryHint: "完成新会话后会自动增量索引；也可以点击“重新扫描旧记忆”。",
        loading: "正在读取记忆索引…",
        loadFailed: "读取记忆索引失败",
        retry: "重试",
        actionArchive: "归档",
        actionRestore: "恢复",
        actionArchiveAria: "归档记忆 ",
        actionRestoreAria: "恢复记忆 ",
        working: "处理中…",
        noticeRescanDone: "扫描完成",
        noticeArchived: "已归档，不再自动注入上下文",
        noticeRestored: "已恢复，会重新参与上下文注入",
        requestFailed: "请求失败",
        sourceTool: "会话保存",
        sourceLegacyMemory: "旧版记忆",
        sourceLegacyLog: "旧版日志",
        sourceSession: "旧会话索引",
        kindPreference: "偏好",
        kindFact: "事实",
        kindDecision: "决定",
        kindNote: "记录",
        kindLog: "日志",
        labelUser: "用户",
        labelAssistant: "助手",
        sourceSync: "云同步",
        sourceAutoExtract: "自动提炼",
        syncTitle: "跨设备云同步",
        syncSubtitle: "配置一次云端后，新设备拉取即可接上项目记忆。只交换所勾选轨道和精简项目近况，不搬完整会话或工作区文件。",
        syncProvider: "同步方式",
        syncOff: "关闭",
        syncDirectory: "云盘目录（OneDrive / 坚果云等）",
        syncGit: "Git 私有仓库",
        syncDirectoryPlaceholder: "云盘同步目录的绝对路径",
        syncRemotePlaceholder: "https://github.com/你的账号/私有记忆仓库.git",
        syncBranch: "分支",
        syncTracks: "同步内容",
        trackUser: "用户档案",
        trackGlobal: "全局记忆",
        trackProjects: "项目记忆",
        trackProjectHistory: "项目近况摘要",
        trackLogs: "旧日志",
        syncOnStart: "启动时自动拉取（不自动推送）",
        saveSync: "保存同步设置",
        savingSync: "保存中…",
        pullSync: "拉取云端",
        pullingSync: "拉取中…",
        pushSync: "合并并同步到云端",
        pushingSync: "同步中…",
        syncNotConfigured: "尚未配置云同步",
        syncNever: "还没有同步记录",
        syncSaved: "云同步设置已保存",
        syncOkBadge: "同步正常",
        syncFailedBadge: "同步失败",
        syncOffBadge: "未启用",
        syncRunningBadge: "同步中",
        syncPrivacy: "请使用私有 Git 仓库或私有云盘目录。同步包是未额外加密的 JSON，包含所选轨道的记忆和项目近况摘要；不会上传完整会话文件或项目源码。",
        syncRunningHint: "同步只按需执行；启动自动拉取只读取云端，推送需要点击按钮。",
        footerNote: "旧记忆只读导入；存储、工具、路由与界面样式均独立于“插件管家”“删除会话”等其他插件。删除旧会话后，下一次扫描会同步移除其自动索引。",
      },
      en: {
        tabLabel: "Memory Continuum",
        heading: "Memory Continuum",
        subtitle: "Long-term cross-session memory with old-session backfill. On startup it reads legacy dsh-memory-evolve memories and older DSH sessions without modifying or deleting the source data.",
        rescan: "Rescan old memory",
        rescanning: "Scanning…",
        extractMemories: "Extract memories",
        extracting: "Extracting…",
        refresh: "Refresh",
        refreshing: "Loading…",
        statMemories: "Memories",
        statArchived: "Archived",
        statSessions: "Old sessions",
        statTurns: "Old turns",
        statLogs: "Legacy logs",
        searchPlaceholder: "Search memories or old-session keywords",
        searchAria: "Search memories",
        scopeAll: "All scopes",
        scopeUser: "User profile",
        scopeGlobal: "Global memory",
        scopeProject: "Project memory",
        scopeHistory: "Old sessions",
        showArchived: "Archived only",
        memoriesTitle: "Long-term memory",
        historyTitle: "Old-session backfill",
        noMemories: "No matching long-term memories",
        noMemoriesHint: "Try another keyword or turn off Archived only.",
        noHistory: "No matching old-session excerpts",
        noHistoryHint: "New completed sessions are indexed incrementally; you can also click Rescan old memory.",
        loading: "Reading memory index…",
        loadFailed: "Could not read the memory index",
        retry: "Retry",
        actionArchive: "Archive",
        actionRestore: "Restore",
        actionArchiveAria: "Archive memory ",
        actionRestoreAria: "Restore memory ",
        working: "Working…",
        noticeRescanDone: "Scan finished",
        noticeArchived: "Archived; no longer injected into context",
        noticeRestored: "Restored; included in context again",
        requestFailed: "Request failed",
        sourceTool: "Saved in chat",
        sourceLegacyMemory: "Legacy memory",
        sourceLegacyLog: "Legacy log",
        sourceSession: "Old-session index",
        kindPreference: "Preference",
        kindFact: "Fact",
        kindDecision: "Decision",
        kindNote: "Note",
        kindLog: "Log",
        labelUser: "User",
        labelAssistant: "Assistant",
        sourceSync: "Cloud sync",
        sourceAutoExtract: "Auto-extracted",
        syncTitle: "Cross-device cloud sync",
        syncSubtitle: "Configure a cloud target once; a new device can pull compact project memory and recaps instead of the full history or workspace files.",
        syncProvider: "Sync method",
        syncOff: "Off",
        syncDirectory: "Cloud folder (OneDrive, Dropbox, etc.)",
        syncGit: "Private Git repository",
        syncDirectoryPlaceholder: "Absolute path of the cloud-synced folder",
        syncRemotePlaceholder: "https://github.com/your-name/private-memory-repo.git",
        syncBranch: "Branch",
        syncTracks: "Tracks",
        trackUser: "User profile",
        trackGlobal: "Global memory",
        trackProjects: "Project memory",
        trackProjectHistory: "Project recaps",
        trackLogs: "Legacy logs",
        syncOnStart: "Pull on startup (never auto-push)",
        saveSync: "Save sync settings",
        savingSync: "Saving…",
        pullSync: "Pull from cloud",
        pullingSync: "Pulling…",
        pushSync: "Merge & sync to cloud",
        pushingSync: "Syncing…",
        syncNotConfigured: "Cloud sync not configured",
        syncNever: "No sync yet",
        syncSaved: "Cloud sync settings saved",
        syncOkBadge: "Synced",
        syncFailedBadge: "Sync failed",
        syncOffBadge: "Off",
        syncRunningBadge: "Syncing",
        syncPrivacy: "Use a private Git repo or private cloud folder. The sync pack is unencrypted JSON containing selected memories and compact project recaps; full session files and project source are never uploaded.",
        syncRunningHint: "Sync is on demand; startup pull is read-only. Pushing always requires the sync button.",
        footerNote: "Old data is imported read-only. Storage, tools, routes and UI styles are isolated from Plugin Butler, Delete Session and other plugins. After an old session is deleted, the next scan drops its automatic index entries.",
      },
    };

    const CSS = [
      ".mc-root{box-sizing:border-box;display:flex;flex-direction:column;gap:14px;width:100%;max-width:1080px;padding-bottom:32px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5;}",
      ".mc-root *{box-sizing:border-box;}",
      ".mc-head{display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap;}",
      ".mc-headText{min-width:220px;flex:1;}",
      ".mc-title{margin:0;font-size:18px;font-weight:650;line-height:1.4;letter-spacing:.01em;color:var(--dsw-alias-label-primary);}",
      ".mc-sub{margin:4px 0 0;color:var(--dsw-alias-label-tertiary);font-size:12.5px;line-height:1.65;}",
      ".mc-headActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}",
      ".mc-stats{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}",
      ".mc-stat{display:inline-flex;align-items:baseline;gap:4px;padding:2px 9px;border:.5px solid var(--dsw-alias-border-l4);border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:1.6;white-space:nowrap;}",
      ".mc-stat strong{font-size:12.5px;font-weight:650;color:var(--dsw-alias-label-primary);}",
      ".mc-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}",
      ".mc-search{position:relative;flex:1 1 250px;min-width:200px;max-width:430px;}",
      ".mc-input{appearance:none;width:100%;height:34px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4);border-radius:9px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1.5;outline:none;}",
      ".mc-input::placeholder{color:var(--dsw-alias-label-tertiary);}",
      ".mc-input:focus-visible,.mc-select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4f7dff);outline-offset:1px;border-color:var(--dsw-alias-brand-primary,#4f7dff);}",
      ".mc-select{appearance:auto;height:34px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l4);border-radius:9px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1.5;outline:none;}",
      ".mc-check{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap;cursor:pointer;user-select:none;}",
      ".mc-check input{width:14px;height:14px;margin:0;accent-color:var(--dsw-alias-brand-primary,#4f7dff);}",
      ".mc-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;height:30px;padding:0 11px;border:.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1.5;white-space:nowrap;cursor:pointer;transition:border-color .15s,background .15s,color .15s,opacity .15s;}",
      ".mc-btn:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed);background:var(--dsw-alias-interactive-bg-hover);}",
      ".mc-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4f7dff);outline-offset:2px;}",
      ".mc-btn:disabled{opacity:.45;cursor:default;}",
      ".mc-btnPrimary{color:#fff;border-color:var(--dsw-alias-brand-primary,#4f7dff);background:var(--dsw-alias-brand-primary,#4f7dff);}",
      ".mc-btnPrimary:hover:not(:disabled){color:#fff;border-color:var(--dsw-alias-brand-primary,#4f7dff);background:var(--dsw-alias-brand-primary,#4f7dff);filter:brightness(1.06);}",
      ".mc-notice{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l4);border-radius:10px;background:var(--dsw-alias-bg-layer-3);font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);}",
      ".mc-noticeSuccess{border-color:rgba(34,160,90,.32);background:rgba(34,160,90,.075);color:var(--dsw-alias-label-primary);}",
      ".mc-noticeError{border-color:rgba(220,38,38,.32);background:rgba(220,38,38,.065);color:var(--dsw-alias-label-primary);}",
      ".mc-noticeBody{flex:1;min-width:0;overflow-wrap:anywhere;}",
      ".mc-sync{padding:13px 14px;border:.5px solid var(--dsw-alias-border-l4);border-radius:12px;background:var(--dsw-alias-bg-layer-3);display:flex;flex-direction:column;gap:10px;}",
      ".mc-syncHead{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;}",
      ".mc-syncHeadText{flex:1;min-width:220px;}",
      ".mc-syncTitle{margin:0;font-size:13px;font-weight:650;color:var(--dsw-alias-label-primary);}",
      ".mc-syncSub{margin:3px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:1.6;}",
      ".mc-syncGrid{display:flex;gap:8px 10px;flex-wrap:wrap;align-items:flex-end;}",
      ".mc-field{display:flex;flex-direction:column;gap:4px;min-width:150px;flex:1 1 220px;}",
      ".mc-fieldNarrow{flex:0 1 150px;min-width:110px;}",
      ".mc-fieldLabel{font-size:11px;color:var(--dsw-alias-label-tertiary);line-height:1.5;}",
      ".mc-syncChecks{display:flex;gap:6px 14px;flex-wrap:wrap;align-items:center;}",
      ".mc-syncActions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}",
      ".mc-syncStatus{display:flex;align-items:flex-start;gap:7px;flex-wrap:wrap;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:1.6;}",
      ".mc-syncStatusText{min-width:0;overflow-wrap:anywhere;}",
      ".mc-syncHint{margin:0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.6;}",
      ".mc-badgeSyncOk{color:var(--dsw-alias-state-success-primary,#16a34a);border-color:rgba(34,160,90,.3);background:rgba(34,160,90,.075);}",
      ".mc-badgeSyncError{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:rgba(220,38,38,.3);background:rgba(220,38,38,.065);}",
      ".mc-section{display:flex;flex-direction:column;gap:8px;}",
      ".mc-sectionHead{display:flex;align-items:center;gap:8px;min-height:26px;}",
      ".mc-sectionTitle{margin:0;font-size:13px;font-weight:650;color:var(--dsw-alias-label-primary);}",
      ".mc-count{display:inline-flex;align-items:center;height:19px;padding:0 7px;border:.5px solid var(--dsw-alias-border-l4);border-radius:999px;color:var(--dsw-alias-label-tertiary);font-size:10.5px;white-space:nowrap;background:var(--dsw-alias-bg-layer-2);}",
      ".mc-list{display:flex;flex-direction:column;gap:7px;list-style:none;margin:0;padding:0;}",
      ".mc-memory{padding:11px 13px;border:.5px solid var(--dsw-alias-border-l4);border-radius:12px;background:var(--dsw-alias-bg-layer-3);display:flex;flex-direction:column;gap:6px;}",
      ".mc-memory.mc-archived{opacity:.72;}",
      ".mc-memoryTop{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;}",
      ".mc-badges{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0;}",
      ".mc-badge{display:inline-flex;align-items:center;height:19px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l4);border-radius:5px;font-size:10.5px;line-height:1.5;font-weight:500;white-space:nowrap;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);}",
      ".mc-badgeUser{color:#2563eb;border-color:rgba(37,99,235,.28);background:rgba(37,99,235,.07);}",
      ".mc-badgeGlobal{color:#7c3aed;border-color:rgba(124,58,237,.28);background:rgba(124,58,237,.07);}",
      ".mc-badgeProject{color:#0f766e;border-color:rgba(15,118,110,.28);background:rgba(15,118,110,.07);}",
      ".mc-badgeHistory{color:#b45309;border-color:rgba(180,83,9,.28);background:rgba(180,83,9,.07);}",
      ".mc-meta{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.6;overflow-wrap:anywhere;}",
      ".mc-spacer{flex:1;}",
      ".mc-memoryText{white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);font-size:12.5px;line-height:1.65;}",
      ".mc-history{padding:11px 13px;border:.5px solid var(--dsw-alias-border-l4);border-radius:12px;background:var(--dsw-alias-bg-layer-3);display:flex;flex-direction:column;gap:6px;}",
      ".mc-historyTop{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;}",
      ".mc-historyTitle{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;}",
      ".mc-historyBody{display:flex;flex-direction:column;gap:4px;}",
      ".mc-line{display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px;align-items:start;font-size:12px;line-height:1.65;}",
      ".mc-role{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.8;white-space:nowrap;}",
      ".mc-lineText{white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary);}",
      ".mc-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:30px 14px;border:.5px dashed var(--dsw-alias-border-l4);border-radius:12px;color:var(--dsw-alias-label-tertiary);font-size:12.5px;text-align:center;}",
      ".mc-stateTitle{font-weight:600;color:var(--dsw-alias-label-secondary);}",
      ".mc-stateHint{font-size:12px;line-height:1.6;}",
      ".mc-foot{margin:2px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:1.65;}",
      "@keyframes mc-pulse{50%{opacity:.5;}}",
      ".mc-working{animation:mc-pulse 1.2s ease-in-out infinite;}",
      "@media(max-width:640px){.mc-headActions{width:100%;}.mc-btn{height:32px;}.mc-line{grid-template-columns:38px minmax(0,1fr);gap:6px;}}",
    ].join("\n");

    function detectLanguage() {
      try {
        const lang = String((typeof navigator !== "undefined" && navigator.language) || "zh").toLowerCase();
        return lang.startsWith("zh") ? "zh" : "en";
      } catch {
        return "zh";
      }
    }

    function dictString(key) {
      const lang = detectLanguage();
      return (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.zh[key] || key;
    }

    function tOf(props) {
      const t = typeof props.t === "function" ? props.t : dictString;
      return (key) => {
        try {
          const value = t(key);
          if (typeof value === "string" && value.length > 0 && value !== key) return value;
        } catch {
          // fall through to the local dictionary
        }
        return dictString(key);
      };
    }

    async function requestJson(path, options) {
      const method = options && options.method ? options.method : "GET";
      const body = options && options.body !== undefined ? options.body : undefined;
      let response;
      try {
        response = await fetch(path, {
          method,
          credentials: "same-origin",
          headers: body === undefined
            ? { accept: "application/json" }
            : { accept: "application/json", "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        throw new Error(dictString("requestFailed"));
      }
      let payload = null;
      try { payload = await response.json(); } catch { payload = null; }
      if (!response.ok || !payload || payload.ok === false) {
        throw new Error((payload && typeof payload.message === "string" && payload.message) || dictString("requestFailed"));
      }
      return payload;
    }

    const face = {
      loadState(filters) {
        const params = new URLSearchParams();
        params.set("query", filters && filters.query ? filters.query : "");
        params.set("scope", filters && filters.scope ? filters.scope : "all");
        params.set("archived", filters && filters.archived ? "1" : "0");
        return requestJson(API + "/state?" + params.toString());
      },
      rescan() {
        return requestJson(API + "/import", {
          method: "POST",
          body: { legacy: true, sessions: true, force: true },
        });
      },
      extractMemories() {
        return requestJson(API + "/extract", { method: "POST", body: {} });
      },
      memoryAction(id, action) {
        return requestJson(API + "/memory", {
          method: "POST",
          body: { id, action },
        });
      },
      saveSync(settings) {
        return requestJson(API + "/sync/config", {
          method: "POST",
          body: settings,
        });
      },
      syncNow(mode) {
        return requestJson(API + "/sync", {
          method: "POST",
          body: { mode },
        });
      },
    };

    function formatDate(value, lang) {
      if (typeof value !== "string" || value.length === 0) return "";
      if (/^\d{4}-\d{2}-\d{2}/.test(value) && value.length <= 10) return value;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return value.slice(0, 16).replace("T", " ");
      try {
        return date.toLocaleString(lang === "zh" ? "zh-CN" : "en-US", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        });
      } catch {
        return value.slice(0, 16).replace("T", " ");
      }
    }

    function shortSessionId(value) {
      const text = String(value || "");
      if (text.indexOf("session-") === 0 && text.length > 8) return text.slice(8, 16);
      return text.slice(0, 8);
    }

    function scopeTone(scope) {
      if (scope === "user") return "mc-badge mc-badgeUser";
      if (scope === "global") return "mc-badge mc-badgeGlobal";
      if (scope === "project") return "mc-badge mc-badgeProject";
      return "mc-badge mc-badgeHistory";
    }

    function sourceLabel(source, t) {
      if (source === "legacy-memory") return t("sourceLegacyMemory");
      if (source === "legacy-log") return t("sourceLegacyLog");
      if (source === "session") return t("sourceSession");
      if (source === "sync") return t("sourceSync");
      if (source === "auto-extract") return t("sourceAutoExtract");
      return t("sourceTool");
    }

    function kindLabel(kind, t) {
      if (kind === "preference") return t("kindPreference");
      if (kind === "fact") return t("kindFact");
      if (kind === "decision") return t("kindDecision");
      if (kind === "log") return t("kindLog");
      return t("kindNote");
    }

    function scopeLabel(scope, t) {
      if (scope === "user") return t("scopeUser");
      if (scope === "global") return t("scopeGlobal");
      if (scope === "project") return t("scopeProject");
      if (scope === "history") return t("scopeHistory");
      return scope;
    }

    function syncFormFromStatus(status) {
      return {
        provider: status && status.syncProvider ? status.syncProvider : "off",
        directory: status && status.syncDirectory ? status.syncDirectory : "",
        remote: status && status.syncRemote ? status.syncRemote : "",
        branch: status && status.syncBranch ? status.syncBranch : "main",
        user: !status || status.syncUser !== false,
        global: !status || status.syncGlobal !== false,
        projects: !status || status.syncProjects !== false,
        projectHistory: !status || status.syncProjectHistory !== false,
        logs: Boolean(status && status.syncLogs === true),
        onStart: Boolean(status && status.syncOnStart === true),
      };
    }

    function syncPayloadOf(form) {
      return {
        provider: form.provider,
        directory: form.directory,
        remote: form.remote,
        branch: form.branch,
        user: form.user,
        global: form.global,
        projects: form.projects,
        projectHistory: form.projectHistory,
        logs: form.logs,
        onStart: form.onStart,
      };
    }

    function MemoryRow(props) {
      const { memory, t, lang, busy, onAction } = props;
      const archived = memory.archived === true;
      const action = archived ? "restore" : "archive";
      const actionBusy = busy === "memory:" + memory.id;
      return h(
        "li",
        { className: "mc-memory" + (archived ? " mc-archived" : ""), "data-memory-id": memory.id },
        h(
          "div",
          { className: "mc-memoryTop" },
          h(
            "div",
            { className: "mc-badges" },
            h("span", { className: scopeTone(memory.scope) }, scopeLabel(memory.scope, t)),
            h("span", { className: "mc-badge" }, kindLabel(memory.kind, t)),
            memory.project ? h("span", { className: "mc-badge" }, memory.project) : null,
            h("span", { className: "mc-badge" }, sourceLabel(memory.source, t))
          ),
          h("span", { className: "mc-spacer" }),
          h("span", { className: "mc-meta" }, formatDate(memory.updatedAt || memory.createdAt, lang)),
          h(
            "button",
            {
              type: "button",
              className: "mc-btn",
              "data-action": action,
              disabled: busy !== null,
              "aria-label": (archived ? t("actionRestoreAria") : t("actionArchiveAria")) + memory.id,
              onClick: () => onAction(memory, action),
            },
            actionBusy ? t("working") : (archived ? t("actionRestore") : t("actionArchive"))
          )
        ),
        h("div", { className: "mc-memoryText" }, memory.content)
      );
    }

    function HistoryRow(props) {
      const { item, t, lang } = props;
      const title = item.title || shortSessionId(item.sessionId);
      return h(
        "li",
        { className: "mc-history", "data-history-id": item.id, "data-history-session": item.sessionId },
        h(
          "div",
          { className: "mc-historyTop" },
          h("span", { className: "mc-badge mc-badgeHistory" }, t("scopeHistory")),
          h("span", { className: "mc-historyTitle" }, title),
          item.project ? h("span", { className: "mc-badge" }, item.project) : null,
          h("span", { className: "mc-spacer" }),
          h("span", { className: "mc-meta" }, formatDate(item.date, lang)),
          h("span", { className: "mc-meta" }, shortSessionId(item.sessionId))
        ),
        h(
          "div",
          { className: "mc-historyBody" },
          item.user ? h(
            "div",
            { className: "mc-line" },
            h("span", { className: "mc-role" }, t("labelUser")),
            h("span", { className: "mc-lineText" }, item.user)
          ) : null,
          item.assistant ? h(
            "div",
            { className: "mc-line" },
            h("span", { className: "mc-role" }, t("labelAssistant")),
            h("span", { className: "mc-lineText" }, item.assistant)
          ) : null
        )
      );
    }

    function MemoryContinuumView(props) {
      const t = tOf(props);
      const lang = detectLanguage();
      const [data, setData] = React.useState(null);
      const [status, setStatus] = React.useState("loading");
      const [error, setError] = React.useState(null);
      const [query, setQuery] = React.useState("");
      const [scope, setScope] = React.useState("all");
      const [showArchived, setShowArchived] = React.useState(false);
      const [busy, setBusy] = React.useState(null);
      const [notice, setNotice] = React.useState(null);
      const aliveRef = React.useRef(true);
      const seqRef = React.useRef(0);
      const timerRef = React.useRef(null);
      const [syncForm, setSyncForm] = React.useState(null);
      const syncInitRef = React.useRef(false);

      const loadWith = React.useCallback(async (filters, options) => {
        const initial = Boolean(options && options.initial);
        const trackBusy = !options || options.trackBusy !== false;
        const seq = ++seqRef.current;
        if (initial) setStatus("loading");
        if (trackBusy) setBusy((current) => current === null ? "refresh" : current);
        try {
          const payload = await props.loadState(filters);
          if (!aliveRef.current || seq !== seqRef.current) return;
          if (!payload || payload.ok === false) throw new Error((payload && payload.message) || t("loadFailed"));
          setData(payload);
          setStatus("ready");
          setError(null);
        } catch (caught) {
          if (!aliveRef.current || seq !== seqRef.current) return;
          if (initial || !data) setStatus("error");
          setError(String((caught && caught.message) || caught || t("loadFailed")));
        } finally {
          if (aliveRef.current && seq === seqRef.current && trackBusy) {
            setBusy((current) => current === "refresh" ? null : current);
          }
        }
      }, [props, data, t]);

      const currentFilters = (overrides) => ({
        query,
        scope,
        archived: showArchived,
        ...(overrides || {}),
      });

      React.useEffect(() => {
        aliveRef.current = true;
        void loadWith({ query: "", scope: "all", archived: false }, { initial: true });
        return () => {
          aliveRef.current = false;
          seqRef.current += 1;
          if (timerRef.current !== null) clearTimeout(timerRef.current);
        };
      }, []);

      React.useEffect(() => {
        if (!data || !data.sync || syncInitRef.current) return;
        syncInitRef.current = true;
        setSyncForm(syncFormFromStatus(data.sync));
      }, [data]);

      const onQueryChange = (value) => {
        setQuery(value);
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          void loadWith({ query: value, scope, archived: showArchived }, {});
        }, 220);
      };

      const onScopeChange = (value) => {
        setScope(value);
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        void loadWith({ query, scope: value, archived: showArchived }, {});
      };

      const onArchivedChange = (value) => {
        setShowArchived(value);
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        void loadWith({ query, scope, archived: value }, {});
      };

      const onRefresh = () => {
        if (busy !== null) return;
        setNotice(null);
        void loadWith(currentFilters(), {});
      };

      const onRescan = async () => {
        if (busy !== null) return;
        setBusy("import");
        setNotice(null);
        try {
          const result = await props.rescan();
          if (!aliveRef.current) return;
          setNotice({ tone: "success", text: result.message || t("noticeRescanDone") });
          await loadWith(currentFilters(), { trackBusy: false });
        } catch (caught) {
          if (!aliveRef.current) return;
          setNotice({ tone: "error", text: String((caught && caught.message) || caught || t("requestFailed")) });
        } finally {
          if (aliveRef.current) setBusy(null);
        }
      };

      const onExtractMemories = async () => {
        if (busy !== null) return;
        setBusy("extract");
        setNotice(null);
        try {
          const result = await props.extractMemories();
          if (!aliveRef.current) return;
          setNotice({ tone: "success", text: result.message || t("extracting") });
          await loadWith(currentFilters(), { trackBusy: false });
        } catch (caught) {
          if (!aliveRef.current) return;
          setNotice({ tone: "error", text: String((caught && caught.message) || caught || t("requestFailed")) });
        } finally {
          if (aliveRef.current) setBusy(null);
        }
      };

      const onMemoryAction = async (memory, action) => {
        if (busy !== null) return;
        setBusy("memory:" + memory.id);
        setNotice(null);
        try {
          const result = await props.memoryAction(memory.id, action);
          if (!aliveRef.current) return;
          setNotice({
            tone: "success",
            text: result.message || (action === "restore" ? t("noticeRestored") : t("noticeArchived")),
          });
          await loadWith(currentFilters(), { trackBusy: false });
        } catch (caught) {
          if (!aliveRef.current) return;
          setNotice({ tone: "error", text: String((caught && caught.message) || caught || t("requestFailed")) });
        } finally {
          if (aliveRef.current) setBusy(null);
        }
      };

      const updateSyncField = (key, value) => {
        setSyncForm((current) => current ? { ...current, [key]: value } : current);
      };

      const onSaveSync = async () => {
        if (busy !== null || !syncForm) return;
        setBusy("sync:save");
        setNotice(null);
        try {
          const saved = await props.saveSync(syncPayloadOf(syncForm));
          if (!aliveRef.current) return;
          if (saved.sync) setSyncForm(syncFormFromStatus(saved.sync));
          setNotice({ tone: "success", text: saved.message || t("syncSaved") });
          await loadWith(currentFilters(), { trackBusy: false });
        } catch (caught) {
          if (!aliveRef.current) return;
          setNotice({ tone: "error", text: String((caught && caught.message) || caught || t("requestFailed")) });
        } finally {
          if (aliveRef.current) setBusy(null);
        }
      };

      const onCloudSync = async (mode) => {
        if (busy !== null || !syncForm) return;
        setBusy(mode === "pull" ? "sync:pull" : "sync:sync");
        setNotice(null);
        try {
          const saved = await props.saveSync(syncPayloadOf(syncForm));
          if (!aliveRef.current) return;
          if (saved.sync) setSyncForm(syncFormFromStatus(saved.sync));
          const result = await props.syncNow(mode);
          if (!aliveRef.current) return;
          setNotice({ tone: "success", text: result.message || t("syncSaved") });
          await loadWith(currentFilters(), { trackBusy: false });
        } catch (caught) {
          if (!aliveRef.current) return;
          setNotice({ tone: "error", text: String((caught && caught.message) || caught || t("requestFailed")) });
          try { await loadWith(currentFilters(), { trackBusy: false }); } catch { /* ignore */ }
        } finally {
          if (aliveRef.current) setBusy(null);
        }
      };

      const memStats = data && data.stats && data.stats.memory ? data.stats.memory : {};
      const histStats = data && data.stats && data.stats.history ? data.stats.history : {};
      const memories = data && Array.isArray(data.memories) ? data.memories : [];
      const historyItems = data && Array.isArray(data.history) ? data.history : [];
      const working = busy !== null;

      const statNodes = h(
        "div",
        { className: "mc-stats" },
        h("span", { className: "mc-stat" }, t("statMemories"), h("strong", null, String((memStats.activeCurated || 0) + (memStats.activeLogs || 0)))),
        h("span", { className: "mc-stat" }, t("statArchived"), h("strong", null, String(memStats.archived || 0))),
        h("span", { className: "mc-stat" }, t("statSessions"), h("strong", null, String(histStats.sessions || 0))),
        h("span", { className: "mc-stat" }, t("statTurns"), h("strong", null, String(histStats.turns || 0))),
        h("span", { className: "mc-stat" }, t("statLogs"), h("strong", null, String((memStats.activeLogs || 0) + (memStats.archivedLogs || 0))))
      );

      const toolbar = h(
        "div",
        { className: "mc-toolbar" },
        h(
          "div",
          { className: "mc-search" },
          h("input", {
            type: "search",
            className: "mc-input",
            value: query,
            placeholder: t("searchPlaceholder"),
            "aria-label": t("searchAria"),
            "data-mc-search": "",
            onChange: (event) => onQueryChange(event.target.value),
          })
        ),
        h(
          "select",
          {
            className: "mc-select",
            value: scope,
            "aria-label": t("searchAria"),
            "data-mc-scope": "",
            onChange: (event) => onScopeChange(event.target.value),
          },
          h("option", { value: "all" }, t("scopeAll")),
          h("option", { value: "user" }, t("scopeUser")),
          h("option", { value: "global" }, t("scopeGlobal")),
          h("option", { value: "project" }, t("scopeProject")),
          h("option", { value: "history" }, t("scopeHistory"))
        ),
        h(
          "label",
          { className: "mc-check" },
          h("input", {
            type: "checkbox",
            checked: showArchived,
            "data-mc-archived": "",
            onChange: (event) => onArchivedChange(event.target.checked),
          }),
          t("showArchived")
        )
      );

      const syncStatus = data && data.sync ? data.sync : null;
      const syncLast = syncStatus && syncStatus.lastSync ? syncStatus.lastSync : null;
      const syncLocked = working || Boolean(syncStatus && syncStatus.running);
      let syncCard = null;
      if (syncForm) {
        const checkbox = (key, label) => h(
          "label",
          { className: "mc-check", key },
          h("input", {
            type: "checkbox",
            checked: Boolean(syncForm[key]),
            disabled: syncLocked,
            ["data-mc-sync-" + key]: "",
            onChange: (event) => updateSyncField(key, event.target.checked),
          }),
          label
        );
        const syncBadge = syncLast
          ? (syncLast.ok ? t("syncOkBadge") : t("syncFailedBadge"))
          : (syncForm.provider !== "off"
            ? (syncStatus && syncStatus.running ? t("syncRunningBadge") : t("syncNever"))
            : t("syncOffBadge"));
        const syncBadgeClass = syncLast
          ? (syncLast.ok ? "mc-badge mc-badgeSyncOk" : "mc-badge mc-badgeSyncError")
          : "mc-badge";
        const syncStatusText = syncLast
          ? formatDate(syncLast.at, lang) + " · " + (syncLast.message || "")
          : (syncForm.provider === "off" ? t("syncNotConfigured") : t("syncNever"));
        syncCard = h(
          "section",
          { className: "mc-sync", "data-mc-sync": "" },
          h(
            "div",
            { className: "mc-syncHead" },
            h(
              "div",
              { className: "mc-syncHeadText" },
              h("h3", { className: "mc-syncTitle" }, t("syncTitle")),
              h("p", { className: "mc-syncSub" }, t("syncSubtitle"))
            )
          ),
          h(
            "div",
            { className: "mc-syncGrid" },
            h(
              "label",
              { className: "mc-field mc-fieldNarrow" },
              h("span", { className: "mc-fieldLabel" }, t("syncProvider")),
              h(
                "select",
                {
                  className: "mc-select",
                  "data-mc-sync-provider": "",
                  value: syncForm.provider,
                  disabled: syncLocked,
                  onChange: (event) => updateSyncField("provider", event.target.value),
                },
                h("option", { value: "off" }, t("syncOff")),
                h("option", { value: "directory" }, t("syncDirectory")),
                h("option", { value: "git" }, t("syncGit"))
              )
            ),
            syncForm.provider === "directory" ? h(
              "label",
              { className: "mc-field" },
              h("span", { className: "mc-fieldLabel" }, t("syncDirectory")),
              h("input", {
                type: "text",
                className: "mc-input",
                "data-mc-sync-directory": "",
                value: syncForm.directory,
                placeholder: t("syncDirectoryPlaceholder"),
                disabled: syncLocked,
                onChange: (event) => updateSyncField("directory", event.target.value),
              })
            ) : null,
            syncForm.provider === "git" ? h(
              "label",
              { className: "mc-field" },
              h("span", { className: "mc-fieldLabel" }, t("syncGit")),
              h("input", {
                type: "text",
                className: "mc-input",
                "data-mc-sync-remote": "",
                value: syncForm.remote,
                placeholder: t("syncRemotePlaceholder"),
                disabled: syncLocked,
                onChange: (event) => updateSyncField("remote", event.target.value),
              })
            ) : null,
            syncForm.provider === "git" ? h(
              "label",
              { className: "mc-field mc-fieldNarrow" },
              h("span", { className: "mc-fieldLabel" }, t("syncBranch")),
              h("input", {
                type: "text",
                className: "mc-input",
                "data-mc-sync-branch": "",
                value: syncForm.branch,
                disabled: syncLocked,
                onChange: (event) => updateSyncField("branch", event.target.value),
              })
            ) : null
          ),
          syncForm.provider !== "off" ? h(
            "div",
            { className: "mc-syncChecks" },
            checkbox("user", t("trackUser")),
            checkbox("global", t("trackGlobal")),
            checkbox("projects", t("trackProjects")),
            checkbox("projectHistory", t("trackProjectHistory")),
            checkbox("logs", t("trackLogs"))
          ) : null,
          syncForm.provider !== "off" ? h(
            "label",
            { className: "mc-check" },
            h("input", {
              type: "checkbox",
              checked: syncForm.onStart,
              disabled: syncLocked,
              "data-mc-sync-onStart": "",
              onChange: (event) => updateSyncField("onStart", event.target.checked),
            }),
            t("syncOnStart")
          ) : null,
          h(
            "div",
            { className: "mc-syncActions" },
            h(
              "button",
              {
                type: "button",
                className: "mc-btn",
                "data-action": "save-sync",
                disabled: syncLocked,
                onClick: () => void onSaveSync(),
              },
              busy === "sync:save" ? t("savingSync") : t("saveSync")
            ),
            h(
              "button",
              {
                type: "button",
                className: "mc-btn",
                "data-action": "pull-sync",
                disabled: syncLocked || syncForm.provider === "off",
                onClick: () => void onCloudSync("pull"),
              },
              busy === "sync:pull" ? t("pullingSync") : t("pullSync")
            ),
            h(
              "button",
              {
                type: "button",
                className: "mc-btn mc-btnPrimary",
                "data-action": "sync-now",
                disabled: syncLocked || syncForm.provider === "off",
                onClick: () => void onCloudSync("sync"),
              },
              busy === "sync:sync" ? t("pushingSync") : t("pushSync")
            ),
            h("span", { className: "mc-spacer" }),
            h(
              "div",
              { className: "mc-syncStatus", "data-mc-sync-status": "" },
              h("span", { className: syncBadgeClass }, syncBadge),
              h("span", { className: "mc-syncStatusText" }, syncStatusText)
            )
          ),
          h("p", { className: "mc-syncHint" }, t("syncPrivacy")),
          h("p", { className: "mc-syncHint" }, t("syncRunningHint"))
        );
      }

      const noticeNode = notice
        ? h(
          "div",
          {
            className: "mc-notice " + (notice.tone === "success" ? "mc-noticeSuccess" : "mc-noticeError"),
            role: "status",
            "data-mc-notice": notice.tone,
          },
          h("div", { className: "mc-noticeBody" }, notice.text)
        )
        : null;

      let contentNodes = null;
      if (!data && status === "loading") {
        contentNodes = h("div", { className: "mc-state" }, h("div", { className: "mc-stateTitle mc-working" }, t("loading")));
      } else if (!data && status === "error") {
        contentNodes = h(
          "div",
          { className: "mc-state", "data-mc-error": "" },
          h("div", { className: "mc-stateTitle" }, t("loadFailed")),
          h("div", { className: "mc-stateHint" }, error || ""),
          h("button", { type: "button", className: "mc-btn", onClick: () => void loadWith({ query: "", scope: "all", archived: false }, { initial: true }) }, t("retry"))
        );
      } else {
        const memoryNodes = memories.length === 0
          ? h(
            "div",
            { className: "mc-state", "data-mc-empty-memories": "" },
            h("div", { className: "mc-stateTitle" }, t("noMemories")),
            h("div", { className: "mc-stateHint" }, t("noMemoriesHint"))
          )
          : h(
            "ul",
            { className: "mc-list", "data-mc-memory-list": "" },
            memories.map((memory) => h(MemoryRow, {
              key: memory.id,
              memory,
              t,
              lang,
              busy,
              onAction: onMemoryAction,
            }))
          );
        const historyNodes = historyItems.length === 0
          ? h(
            "div",
            { className: "mc-state", "data-mc-empty-history": "" },
            h("div", { className: "mc-stateTitle" }, t("noHistory")),
            h("div", { className: "mc-stateHint" }, t("noHistoryHint"))
          )
          : h(
            "ul",
            { className: "mc-list", "data-mc-history-list": "" },
            historyItems.map((item) => h(HistoryRow, { key: item.id, item, t, lang }))
          );
        const showMemorySection = scope !== "history";
        const showHistorySection = scope === "all" || scope === "history";
        contentNodes = h(
          React.Fragment,
          null,
          showMemorySection ? h(
            "section",
            { className: "mc-section", "data-mc-section": "memories" },
            h(
              "div",
              { className: "mc-sectionHead" },
              h("h3", { className: "mc-sectionTitle" }, t("memoriesTitle")),
              h("span", { className: "mc-count" }, String(memories.length))
            ),
            memoryNodes
          ) : null,
          showHistorySection ? h(
            "section",
            { className: "mc-section", "data-mc-section": "history" },
            h(
              "div",
              { className: "mc-sectionHead" },
              h("h3", { className: "mc-sectionTitle" }, t("historyTitle")),
              h("span", { className: "mc-count" }, String(historyItems.length))
            ),
            historyNodes
          ) : null
        );
      }

      const errorNotice = error && data
        ? h("div", { className: "mc-notice mc-noticeError", role: "alert" }, h("div", { className: "mc-noticeBody" }, error))
        : null;

      return h(
        "div",
        { className: "mc-root", "data-mc-root": "", "aria-busy": working ? "true" : "false" },
        h(
          "div",
          { className: "mc-head" },
          h(
            "div",
            { className: "mc-headText" },
            h("h2", { className: "mc-title" }, t("heading")),
            h("p", { className: "mc-sub" }, t("subtitle"))
          ),
          h(
            "div",
            { className: "mc-headActions" },
            h(
              "button",
              {
                type: "button",
                className: "mc-btn mc-btnPrimary",
                "data-action": "extract",
                disabled: working,
                onClick: () => void onExtractMemories(),
              },
              busy === "extract" ? t("extracting") : t("extractMemories")
            ),
            h(
              "button",
              {
                type: "button",
                className: "mc-btn",
                "data-action": "rescan",
                disabled: working,
                onClick: () => void onRescan(),
              },
              busy === "import" ? t("rescanning") : t("rescan")
            ),
            h(
              "button",
              {
                type: "button",
                className: "mc-btn",
                "data-action": "refresh",
                disabled: working,
                onClick: onRefresh,
              },
              busy === "refresh" ? t("refreshing") : t("refresh")
            )
          )
        ),
        statNodes,
        syncCard,
        toolbar,
        noticeNode,
        errorNotice,
        contentNodes,
        h("p", { className: "mc-foot" }, t("footerNote"))
      );
    }

    function mountStyle() {
      if (typeof document === "undefined") return null;
      const selector = 'style[data-plugin-css="' + STYLE_ID + '"]';
      if (document.querySelector(selector) !== null) return null;
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-memory-continuum";
      tag.dataset.pluginCss = STYLE_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
      return tag;
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS);
      const style = mountStyle();
      ctx.effect(() => ctx.locale.register(NS, STRINGS), "memory-continuum: dictionaries");
      ctx.slots.inject("plugins.tab", () => ctx.slots.register({
        name: "plugins.tab",
        id: "memory-continuum",
        order: 45,
        label: () => t("tabLabel"),
        locale: NS,
        inject: () => face,
      }, MemoryContinuumView));
      ctx.effect(() => () => {
        if (style !== null && style.parentNode) style.parentNode.removeChild(style);
      }, "memory-continuum: cleanup");
    }

    const inject = ["slots", "locale"];
    return { apply, inject };
  },
});
