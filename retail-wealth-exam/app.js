/* ============================================================
   零售财富运营资格考试 · 考试交互
   - 单选 / 多选 / 判断答题与自动评分
   - 答题卡状态、旗标及“只看标记”
   - 每场从完整题库随机抽取 45 道题，刷新保留本场试卷
   - 30 分钟离线倒计时、本地断点续答
   - 禁止复制粘贴、离开计数、第 3 次离开自动交卷
   - 交卷后可回看原卷，逐题标注正确答案与错误选择
   ============================================================ */

(function () {
  "use strict";

  const META = window.EXAM_META;
  const BANK = Array.isArray(window.EXAM_BANK) ? window.EXAM_BANK : [];
  const TOTAL = META ? META.totalQuestions : 0;
  const DURATION = META ? META.durationSeconds : 0;
  let QUESTIONS = [];
  let byId = new Map();

  function fatal(message) {
    const notice = document.getElementById("fatalNotice");
    const msg = document.getElementById("fatalMessage");
    if (notice) {
      notice.hidden = false;
      if (msg && message) msg.textContent = message;
    }
    const app = document.getElementById("app");
    if (app) app.inert = true;
  }

  if (
    !META ||
    !Array.isArray(BANK) ||
    BANK.length < TOTAL ||
    TOTAL !== 45 ||
    !Array.isArray(META.sections) ||
    META.sections.reduce((sum, section) => sum + section.count, 0) !== TOTAL ||
    META.sections.reduce((sum, section) => sum + section.totalScore, 0) !== META.totalScore ||
    DURATION <= 0
  ) {
    fatal("试卷数据缺失或已损坏，请确认 questions.js 与 index.html 位于同一目录后刷新页面。");
    return;
  }

  const $ = (id) => document.getElementById(id);
  const BANK_BY_ID = new Map(BANK.map((q) => [q.id, q]));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const dom = {
    app: $("app"),
    paper: $("examPaper"),
    title: $("examTitle"),
    sections: $("questionSections"),
    candidateName: $("candidateName"),
    durationText: $("durationText"),
    passScoreText: $("passScoreText"),
    attemptsText: $("attemptsText"),
    answeredCount: $("answeredCount"),
    totalCount: $("totalCount"),
    timer: $("timer"),
    progressTrack: $("progressTrack"),
    progressFill: $("progressFill"),
    answerGroups: $("answerGroups"),
    answerScroll: $("answerScroll"),
    answerEmpty: $("answerEmpty"),
    onlyMarked: $("onlyMarked"),
    submitBtn: $("submitBtn"),
    watermark: $("watermarkLayer"),
    toast: $("toast"),
    confirmModal: $("confirmModal"),
    confirmText: $("confirmText"),
    cancelSubmitBtn: $("cancelSubmitBtn"),
    confirmSubmitBtn: $("confirmSubmitBtn"),
    leaveModal: $("leaveModal"),
    leaveCount: $("leaveCount"),
    leaveText: $("leaveText"),
    leaveDots: Array.from($("leaveDots").querySelectorAll(".leave-dot")),
    resumeExamBtn: $("resumeExamBtn"),
    resultModal: $("resultModal"),
    resultIcon: $("resultIcon"),
    resultTitle: $("resultTitle"),
    resultSubtitle: $("resultSubtitle"),
    scoreRing: $("scoreRing"),
    resultScore: $("resultScore"),
    resultBadge: $("resultBadge"),
    resultVerdictText: $("resultVerdictText"),
    resultCorrect: $("resultCorrect"),
    resultTime: $("resultTime"),
    resultDepartures: $("resultDepartures"),
    resultBreakdown: $("resultBreakdown"),
    viewPaperBtn: $("viewPaperBtn"),
    retryBtn: $("retryBtn"),
    reviewBanner: $("reviewBanner"),
    reviewScorePill: $("reviewScorePill"),
    reviewSummaryText: $("reviewSummaryText"),
    reviewExitBtn: $("reviewExitBtn"),
  };

  const modals = [dom.confirmModal, dom.leaveModal, dom.resultModal];
  const FLAG_OUTLINE =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M5.5 21V4"/>' +
    '<path d="M5.5 4.5c3.6-2 6.5 1.8 10.8.1.6-.2 1.2.2 1.3.8l1.1 6.2c.1.6-.2 1.1-.7 1.3-4.2 1.8-7.7-1.9-12.5-.1"/>' +
    "</svg>";
  const FLAG_MINI =
    '<svg class="mini-flag" viewBox="0 0 24 24" aria-hidden="true" hidden>' +
    '<path fill="currentColor" d="M5 3.25c.55 0 1 .45 1 1v16.5a1 1 0 0 1-2 0V4.25c0-.55.45-1 1-1Zm2.25 2.31c2.45-.9 4.74-.36 6.96.38 1.58.52 3.05.94 4.78.5a1 1 0 0 1 1.25.86l.58 5.19a1 1 0 0 1-.74 1.1c-2.22.56-4.17.08-6.16-.56-1.9-.61-3.77-.99-5.68-.44V5.56Z"/>' +
    "</svg>";
  const CHECK_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="8.7"/>' +
    '<path d="m8.1 12.2 2.6 2.6 5.2-5.6"/>' +
    "</svg>";
  const ALERT_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="8.7"/>' +
    '<path d="M12 7.2v5.7"/>' +
    '<circle cx="12" cy="16.5" r=".9" fill="currentColor" stroke="none"/>' +
    "</svg>";

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function pad2(number) {
    return String(number).padStart(2, "0");
  }

  function formatTime(totalSeconds) {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const seconds = safe % 60;
    return pad2(hours) + ":" + pad2(minutes) + ":" + pad2(seconds);
  }

  function formatDate(timestamp) {
    const d = new Date(timestamp);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  /* ---------- 考生身份（可用 URL 参数覆盖姓名与编号） ---------- */

  function readCandidate() {
    let params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch (_) {
      params = new URLSearchParams("");
    }
    const rawName = (params.get("name") || "").trim();
    const rawId = (params.get("id") || "").trim();
    return {
      name: (rawName || META.candidateName || "考生").slice(0, 20),
      id: rawId.replace(/\s+/g, "").slice(0, 24),
    };
  }

  const candidate = readCandidate();
  const STORAGE_KEY =
    "retail-wealth-exam:state:" + encodeURIComponent(candidate.id + "|" + candidate.name);

  /* ---------- 考试状态与本地持久化 ---------- */

  let state;
  let storageWarningShown = false;
  let currentQuestionId = null;
  let filterMarked = false;
  let timerId = null;
  let lastRenderedTime = null;
  let toastTimer = null;
  let isAway = false;
  let isUnloading = false;
  let lastLeaveAt = 0;
  let scrollTargetId = null;
  let scrollTargetUntil = 0;
  let scrollSpyScheduled = false;
  let focusBeforeModal = null;
  let reviewing = false;
  let reviewScrollPosition = 0;

  const optionEls = new Map();
  const flagEls = new Map();
  const cardEls = new Map();
  const bubbleEls = new Map();
  const bubbleFlagEls = new Map();

  /* ---------- 每场随机组卷：分题型无放回抽样 ---------- */

  function secureRandomInt(maxExclusive) {
    const cryptoObj = window.crypto || window.msCrypto;
    if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
      return Math.floor(Math.random() * maxExclusive);
    }
    const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
    const buffer = new Uint32Array(1);
    let value;
    do {
      cryptoObj.getRandomValues(buffer);
      value = buffer[0];
    } while (value >= limit);
    return value % maxExclusive;
  }

  function shuffledSample(pool, count) {
    const items = pool.slice();
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = secureRandomInt(i + 1);
      const temp = items[i];
      items[i] = items[j];
      items[j] = temp;
    }
    return items.slice(0, count);
  }

  function drawPaper() {
    const excluded = new Set(META.excludedSourceIds || []);
    const paper = [];
    for (const section of META.sections) {
      const pool = BANK.filter(
        (q) => q.section === section.code && !excluded.has(q.sourceId)
      );
      const picked = shuffledSample(pool, section.count);
      if (picked.length !== section.count) {
        throw new Error("题库数量不足以完成随机组卷：" + section.heading);
      }
      for (const q of picked) paper.push(q.id);
    }
    return paper;
  }

  function activatePaper(paper) {
    if (!Array.isArray(paper) || paper.length !== TOTAL) return false;
    const activated = [];
    const seen = new Set();
    let cursor = 0;
    for (const section of META.sections) {
      const segment = paper.slice(cursor, cursor + section.count);
      cursor += section.count;
      if (segment.length !== section.count) return false;
      for (let index = 0; index < segment.length; index += 1) {
        const id = segment[index];
        const bankQuestion = BANK_BY_ID.get(id);
        if (
          !bankQuestion ||
          bankQuestion.section !== section.code ||
          seen.has(id) ||
          (META.excludedSourceIds || []).includes(bankQuestion.sourceId)
        ) {
          return false;
        }
        seen.add(id);
        activated.push({
          ...bankQuestion,
          number: index + 1,
          typeLabel: section.typeLabel,
          score: section.scorePerQuestion,
        });
      }
    }
    if (cursor !== paper.length || activated.length !== TOTAL) return false;
    QUESTIONS = activated;
    byId = new Map(activated.map((q) => [q.id, q]));
    return true;
  }

  function freshState() {
    const now = Date.now();
    return {
      version: META.version,
      paper: drawPaper(),
      answers: {},
      flagged: {},
      departures: 0,
      startedAt: now,
      deadlineAt: now + DURATION * 1000,
      submitted: false,
      submittedAt: null,
      submitReason: null,
      usedSeconds: null,
    };
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== "object" || raw.version !== META.version) return null;

    const startedAt = Number(raw.startedAt);
    const rawDeadline = Number(raw.deadlineAt);
    if (!Number.isFinite(startedAt) || !Number.isFinite(rawDeadline) || rawDeadline < startedAt) {
      return null;
    }
    const paper = Array.isArray(raw.paper) ? raw.paper.slice() : [];
    if (!activatePaper(paper)) return null;

    const answers = {};
    const rawAnswers = raw.answers && typeof raw.answers === "object" ? raw.answers : {};
    for (const q of QUESTIONS) {
      const saved = rawAnswers[q.id];
      if (!Array.isArray(saved)) continue;
      const allowed = new Set(q.options.map((option) => option.key));
      const cleaned = Array.from(
        new Set(saved.filter((key) => typeof key === "string" && allowed.has(key)))
      ).sort();
      if (cleaned.length === 0) continue;
      answers[q.id] = q.section === "multi" ? cleaned : [cleaned[0]];
    }

    const flagged = {};
    const rawFlagged = raw.flagged && typeof raw.flagged === "object" ? raw.flagged : {};
    for (const q of QUESTIONS) {
      if (rawFlagged[q.id] === true) flagged[q.id] = true;
    }

    const submitted = raw.submitted === true;
    const departures = clamp(Math.floor(Number(raw.departures) || 0), 0, META.maxDepartures);
    const now = Date.now();
    const submittedAt =
      typeof raw.submittedAt === "number" && Number.isFinite(raw.submittedAt) ? raw.submittedAt : now;
    const submitReason = ["manual", "timeout", "leave"].includes(raw.submitReason)
      ? raw.submitReason
      : submitted
        ? "manual"
        : null;

    let usedSeconds = null;
    if (Number.isFinite(Number(raw.usedSeconds))) {
      usedSeconds = clamp(Math.round(Number(raw.usedSeconds)), 0, DURATION);
    } else if (submitted) {
      usedSeconds =
        submitReason === "timeout"
          ? DURATION
          : clamp(Math.round((submittedAt - startedAt) / 1000), 0, DURATION);
    }

    return {
      version: META.version,
      paper,
      answers,
      flagged,
      departures,
      startedAt,
      deadlineAt: Math.min(startedAt + DURATION * 1000, rawDeadline),
      submitted,
      submittedAt: submitted ? submittedAt : null,
      submitReason,
      usedSeconds: submitted ? usedSeconds : null,
    };
  }

  function loadState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const normalized = normalizeState(JSON.parse(raw));
        if (normalized) return normalized;
      }
    } catch (_) {
      /* 本地状态损坏或题库版本已更新：重新随机组卷。 */
    }
    const fresh = freshState();
    if (!activatePaper(fresh.paper)) throw new Error("随机组卷后无法激活本场试卷");
    return fresh;
  }

  function saveState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      if (!storageWarningShown) {
        storageWarningShown = true;
        showToast("浏览器未允许本地存储，刷新或关闭页面后本次作答可能丢失。");
      }
    }
  }

  /* ---------- 页面渲染 ---------- */

  function renderQuestions() {
    const html = [];
    for (const section of META.sections) {
      const questions = QUESTIONS.filter((q) => q.section === section.code);
      html.push(
        '<section class="question-section" data-section="' +
          section.code +
          '" aria-labelledby="section-title-' +
          section.code +
          '">'
      );
      html.push(
        '<div class="section-header"><h2 id="section-title-' +
          section.code +
          '">' +
          escapeHtml(section.heading) +
          '</h2><p class="section-instruction">（' +
          escapeHtml(section.instruction) +
          "）</p></div>"
      );

      for (const q of questions) {
        const groupRole = q.section === "multi" ? "group" : "radiogroup";
        const optionRole = q.section === "multi" ? "checkbox" : "radio";
        html.push(
          '<article class="question-card" id="question-' +
            q.id +
            '" data-qid="' +
            q.id +
            '" aria-labelledby="stem-' +
            q.id +
            '">'
        );
        html.push(
          '<div class="question-head"><div class="question-number" aria-hidden="true">' +
            q.number +
            '.</div><div class="question-content"><h3 class="question-stem" id="stem-' +
            q.id +
            '">' +
            escapeHtml(q.stem) +
            '</h3><p class="question-meta">(' +
            escapeHtml(q.typeLabel) +
            " · 本题" +
            q.score +
            "分)</p></div></div>"
        );
        html.push(
          '<button type="button" class="flag-btn" data-qid="' +
            q.id +
            '" aria-pressed="false" aria-label="标记第' +
            q.number +
            '题" title="标记本题">' +
            FLAG_OUTLINE +
            "</button>"
        );
        html.push(
          '<div class="options" role="' +
            groupRole +
            '" aria-labelledby="stem-' +
            q.id +
            '">'
        );
        for (const option of q.options) {
          html.push(
            '<button type="button" class="option" role="' +
              optionRole +
              '" aria-checked="false" data-qid="' +
              q.id +
              '" data-option="' +
              option.key +
              '"><span class="option-key" aria-hidden="true">' +
              option.key +
              '</span><span class="option-text">' +
              escapeHtml(option.text) +
              "</span></button>"
          );
        }
        html.push("</div></article>");
      }
      html.push("</section>");
    }
    dom.sections.innerHTML = html.join("");
  }

  function renderAnswerCard() {
    const html = [];
    for (const section of META.sections) {
      const questions = QUESTIONS.filter((q) => q.section === section.code);
      html.push(
        '<div class="answer-group" data-answer-group="' +
          section.code +
          '"><h3 class="answer-group-title">' +
          escapeHtml(section.heading) +
          "（共" +
          section.count +
          "道题，合计" +
          section.totalScore +
          '分）</h3><div class="answer-grid">'
      );
      for (const q of questions) {
        html.push(
          '<button type="button" class="answer-bubble" data-qid="' +
            q.id +
            '" aria-label="' +
            escapeHtml(q.typeLabel) +
            "第" +
            q.number +
            '题，未作答">' +
            q.number +
            FLAG_MINI +
            "</button>"
        );
      }
      html.push("</div></div>");
    }
    dom.answerGroups.innerHTML = html.join("");
  }

  function cacheRenderedElements() {
    for (const q of QUESTIONS) {
      const card = document.getElementById("question-" + q.id);
      const flag = dom.sections.querySelector('.flag-btn[data-qid="' + q.id + '"]');
      const bubble = dom.answerGroups.querySelector('.answer-bubble[data-qid="' + q.id + '"]');
      const map = new Map();
      for (const option of q.options) {
        const optionButton = dom.sections.querySelector(
          '.option[data-qid="' + q.id + '"][data-option="' + option.key + '"]'
        );
        if (!optionButton) {
          fatal("试卷选项渲染失败：" + q.id + " / " + option.key);
          return false;
        }
        map.set(option.key, optionButton);
      }
      if (!card || !flag || !bubble) {
        fatal("试卷渲染失败：" + q.id);
        return false;
      }
      cardEls.set(q.id, card);
      flagEls.set(q.id, flag);
      bubbleEls.set(q.id, bubble);
      bubbleFlagEls.set(q.id, bubble.querySelector(".mini-flag"));
      optionEls.set(q.id, map);
    }
    return true;
  }

  function fillStaticInfo() {
    dom.title.textContent = META.title;
    dom.candidateName.textContent = candidate.name;
    dom.candidateName.title = candidate.name;
    dom.durationText.textContent = Math.round(DURATION / 60) + "分钟";
    dom.passScoreText.textContent = String(META.passScore);
    dom.attemptsText.textContent = META.attempts;
    dom.totalCount.textContent = "/" + TOTAL;
    dom.progressTrack.setAttribute("aria-valuemax", String(TOTAL));
    document.title = META.title;
  }

  function renderWatermark() {
    const identityParts = [];
    if (candidate.id) identityParts.push(candidate.id);
    identityParts.push(candidate.name);
    identityParts.push(formatDate(state.startedAt));
    const label = identityParts.join(" ");

    const cols = Math.ceil(window.innerWidth / 280) + 3;
    const rows = Math.ceil(window.innerHeight / 155) + 3;
    const fragment = document.createDocumentFragment();
    for (let row = -1; row < rows; row += 1) {
      for (let col = -1; col < cols; col += 1) {
        const span = document.createElement("span");
        span.className = "watermark-item";
        span.textContent = label;
        span.style.left = col * 280 - 150 + "px";
        span.style.top = row * 155 - 24 + "px";
        fragment.appendChild(span);
      }
    }
    dom.watermark.replaceChildren(fragment);
  }

  /* ---------- 答题卡与选项状态 ---------- */

  function isAnswered(qid) {
    return Array.isArray(state.answers[qid]) && state.answers[qid].length > 0;
  }

  function isBubbleVisible(qid) {
    return !filterMarked || state.flagged[qid] === true;
  }

  function updateCurrentIndicators() {
    for (const q of QUESTIONS) {
      const bubble = bubbleEls.get(q.id);
      if (!bubble) continue;
      const isCurrent =
        currentQuestionId === q.id &&
        !state.submitted &&
        !bubble.hidden &&
        isBubbleVisible(q.id);
      bubble.classList.toggle("is-current", isCurrent);
      if (isCurrent) bubble.setAttribute("aria-current", "step");
      else bubble.removeAttribute("aria-current");
    }
  }

  function applyAnswerFilter() {
    let visibleCount = 0;
    for (const q of QUESTIONS) {
      const bubble = bubbleEls.get(q.id);
      if (!bubble) continue;
      const hidden = filterMarked && state.flagged[q.id] !== true;
      bubble.hidden = hidden;
      if (!hidden) visibleCount += 1;
    }

    for (const group of dom.answerGroups.querySelectorAll(".answer-group")) {
      group.hidden = filterMarked && group.querySelectorAll(".answer-bubble:not([hidden])").length === 0;
    }
    dom.answerEmpty.hidden = !(filterMarked && visibleCount === 0);
    updateCurrentIndicators();
  }

  function syncInterface() {
    let answeredTotal = 0;

    for (const q of QUESTIONS) {
      const selected = state.answers[q.id] || [];
      const answered = selected.length > 0;
      const marked = state.flagged[q.id] === true;
      if (answered) answeredTotal += 1;

      const optionMap = optionEls.get(q.id);
      if (optionMap) {
        for (const option of q.options) {
          const button = optionMap.get(option.key);
          const chosen = selected.includes(option.key);
          button.classList.toggle("is-selected", chosen);
          button.setAttribute("aria-checked", chosen ? "true" : "false");
        }
      }

      const flagButton = flagEls.get(q.id);
      if (flagButton) {
        flagButton.classList.toggle("is-marked", marked);
        flagButton.setAttribute("aria-pressed", marked ? "true" : "false");
        flagButton.setAttribute("aria-label", (marked ? "取消标记" : "标记") + "第" + q.number + "题");
        flagButton.title = marked ? "取消标记（点击移除答题卡中的旗标）" : "标记本题（在答题卡中显示旗标）";
      }

      const bubble = bubbleEls.get(q.id);
      if (bubble) {
        bubble.classList.toggle("is-done", answered);
        bubble.classList.toggle("is-marked", marked);
        bubble.setAttribute(
          "aria-label",
          q.typeLabel +
            "第" +
            q.number +
            "题，" +
            (answered ? "已作答" : "未作答") +
            (marked ? "，已标记" : "")
        );
        bubble.title =
          q.typeLabel +
          "第" +
          q.number +
          "题 · " +
          (answered ? "已作答" : "未作答") +
          (marked ? " · 已标记" : "");
      }

      const miniFlag = bubbleFlagEls.get(q.id);
      // SVGElement 没有 HTMLElement 的 hidden 属性；必须操作 hidden 特性，
      // 否则答题卡角落的旗标会一直带着初始的 hidden 特性而不可见。
      if (miniFlag) miniFlag.toggleAttribute("hidden", !marked);
    }

    dom.answeredCount.textContent = String(answeredTotal);
    dom.totalCount.textContent = "/" + TOTAL;
    dom.progressFill.style.width = ((answeredTotal / TOTAL) * 100).toFixed(3) + "%";
    dom.progressTrack.setAttribute("aria-valuenow", String(answeredTotal));
    dom.progressTrack.setAttribute(
      "aria-valuetext",
      "已完成" + answeredTotal + "题，共" + TOTAL + "题"
    );

    applyAnswerFilter();
  }

  function ensureBubbleVisible(qid) {
    const bubble = bubbleEls.get(qid);
    if (!bubble || bubble.hidden) return;
    const container = dom.answerScroll;
    const bubbleRect = bubble.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const margin = 5;
    if (bubbleRect.top < containerRect.top + margin) {
      container.scrollBy({
        top: bubbleRect.top - containerRect.top - margin - 3,
        behavior: reduceMotion.matches ? "auto" : "smooth",
      });
    } else if (bubbleRect.bottom > containerRect.bottom - margin) {
      container.scrollBy({
        top: bubbleRect.bottom - containerRect.bottom + margin + 3,
        behavior: reduceMotion.matches ? "auto" : "smooth",
      });
    }
  }

  function setCurrentQuestion(qid, options) {
    const opts = options || {};
    if (state.submitted || !byId.has(qid)) return;
    if (currentQuestionId !== qid) {
      currentQuestionId = qid;
      updateCurrentIndicators();
    }
    if (opts.scrollBubble !== false && isBubbleVisible(qid)) ensureBubbleVisible(qid);
  }

  function navigateToQuestion(qid) {
    if (state.submitted || !byId.has(qid)) return;
    setCurrentQuestion(qid, { scrollBubble: true });
    const card = cardEls.get(qid);
    if (!card) return;
    const top = window.scrollY + card.getBoundingClientRect().top - 17;
    if (Math.abs(top - window.scrollY) < 3) {
      window.scrollTo(0, Math.max(0, top));
      return;
    }
    scrollTargetId = qid;
    scrollTargetUntil = performance.now() + 2400;
    window.scrollTo({
      top: Math.max(0, top),
      behavior: reduceMotion.matches ? "auto" : "smooth",
    });
  }

  function handleScrollSpy() {
    if (state.submitted) return;
    if (scrollTargetId) {
      const targetCard = cardEls.get(scrollTargetId);
      const reached = targetCard && Math.abs(targetCard.getBoundingClientRect().top - 17) < 2;
      if (!reached && performance.now() < scrollTargetUntil) return;
      scrollTargetId = null;
    }
    if (scrollSpyScheduled) return;
    scrollSpyScheduled = true;
    window.requestAnimationFrame(() => {
      scrollSpyScheduled = false;
      if (state.submitted || scrollTargetId) return;

      const scrollTop = window.scrollY;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (maxScroll > 0 && scrollTop >= maxScroll - 2) {
        setCurrentQuestion(QUESTIONS[QUESTIONS.length - 1].id, { scrollBubble: true });
        return;
      }

      let active = QUESTIONS[0].id;
      for (const q of QUESTIONS) {
        const card = cardEls.get(q.id);
        if (!card) continue;
        if (card.getBoundingClientRect().top <= 168) active = q.id;
        else break;
      }
      setCurrentQuestion(active, { scrollBubble: true });
    });
  }

  function selectOption(qid, key) {
    if (state.submitted) return;
    const q = byId.get(qid);
    if (!q || !q.options.some((option) => option.key === key)) return;
    const previous = state.answers[qid] || [];
    let next;
    if (q.section === "multi") {
      next = previous.includes(key)
        ? previous.filter((item) => item !== key)
        : previous.concat(key).sort();
    } else {
      next = [key];
    }
    if (next.length) state.answers[qid] = next;
    else delete state.answers[qid];
    saveState();
    syncInterface();
  }

  function toggleFlag(qid) {
    if (state.submitted || !byId.has(qid)) return;
    const marked = state.flagged[qid] !== true;
    if (marked) state.flagged[qid] = true;
    else delete state.flagged[qid];
    saveState();
    syncInterface();
    if (marked) showToast("已标记本题，答题卡中已显示旗标。");
    else showToast("已取消本题标记。");
  }

  /* ---------- 倒计时、评分与交卷 ---------- */

  function getRemainingSeconds() {
    return clamp(Math.ceil((state.deadlineAt - Date.now()) / 1000), 0, DURATION);
  }

  function setTimerText(text, warning) {
    if (lastRenderedTime !== text) {
      dom.timer.textContent = text;
      lastRenderedTime = text;
    }
    dom.timer.classList.toggle("is-warning", Boolean(warning));
  }

  function tick() {
    if (state.submitted) return;
    const remaining = getRemainingSeconds();
    setTimerText(formatTime(remaining), remaining > 0 && remaining <= 300);
    if (remaining <= 0) finishExam("timeout");
  }

  function startTimer() {
    if (timerId !== null) window.clearInterval(timerId);
    tick();
    if (!state.submitted) timerId = window.setInterval(tick, 250);
  }

  function gradeExam() {
    const result = {
      score: 0,
      correctCount: 0,
      answeredCount: 0,
      unansweredCount: 0,
      passed: false,
      sections: [],
    };

    for (const section of META.sections) {
      result.sections.push({
        code: section.code,
        typeLabel: section.typeLabel,
        total: section.count,
        totalScore: section.totalScore,
        correct: 0,
        earned: 0,
      });
    }
    const sectionResult = new Map(result.sections.map((entry) => [entry.code, entry]));

    for (const q of QUESTIONS) {
      const selected = (state.answers[q.id] || []).slice().sort().join("");
      const answered = selected.length > 0;
      const correct = answered && selected === q.answer;
      if (answered) result.answeredCount += 1;
      else result.unansweredCount += 1;
      if (correct) {
        result.correctCount += 1;
        result.score += q.score;
        const sectionEntry = sectionResult.get(q.section);
        sectionEntry.correct += 1;
        sectionEntry.earned += q.score;
      }
    }
    result.passed = result.score >= META.passScore;
    return result;
  }

  function lockExamControls() {
    for (const optionMap of optionEls.values()) {
      for (const button of optionMap.values()) button.disabled = true;
    }
    for (const button of flagEls.values()) button.disabled = true;
    dom.onlyMarked.disabled = true;
    dom.submitBtn.disabled = true;
    dom.submitBtn.textContent = "已交卷";
  }

  function showResultModal(result, reason, usedSeconds) {
    const titles = {
      manual: "交卷成功",
      timeout: "考试时间已到",
      leave: "已自动交卷",
    };
    const subtitles = {
      manual: "试卷已提交，本次考试已结束。",
      timeout: Math.round(DURATION / 60) + " 分钟考试时间已用完，系统已为您自动交卷。",
      leave: "累计离开考试页面已达 3 次，系统已按考试规则自动交卷。",
    };
    const resolvedReason = Object.prototype.hasOwnProperty.call(titles, reason) ? reason : "manual";
    const gap = Math.max(0, META.passScore - result.score);

    dom.resultIcon.className = "modal-icon result-icon " + (result.passed ? "is-pass" : "is-fail");
    dom.resultIcon.innerHTML = result.passed ? CHECK_ICON : ALERT_ICON;
    dom.resultTitle.textContent = titles[resolvedReason];
    dom.resultSubtitle.textContent = subtitles[resolvedReason];
    dom.resultScore.textContent = String(result.score);
    dom.scoreRing.style.setProperty("--score-value", String(result.score));
    dom.scoreRing.style.setProperty("--ring-color", result.passed ? "#b5162b" : "#cb772f");
    dom.resultBadge.className = "verdict-badge " + (result.passed ? "is-pass" : "is-fail");
    dom.resultBadge.textContent = result.passed ? "合格" : "未合格";
    dom.resultVerdictText.textContent = result.passed
      ? "达到合格线 " + META.passScore + " 分，恭喜通过本次考试。"
      : "距合格线还差 " + gap + " 分，请复盘后再接再厉。";
    dom.resultCorrect.textContent = result.correctCount + " / " + TOTAL;
    dom.resultTime.textContent = formatTime(usedSeconds);
    dom.resultDepartures.textContent = state.departures + " / " + META.maxDepartures;
    dom.resultBreakdown.innerHTML = result.sections
      .map(
        (section) =>
          '<div class="breakdown-item"><div class="breakdown-title">' +
          escapeHtml(section.typeLabel) +
          '</div><div class="breakdown-value">对 ' +
          section.correct +
          "/" +
          section.total +
          " · " +
          section.earned +
          "/" +
          section.totalScore +
          " 分</div></div>"
      )
      .join("");

    openModal(dom.resultModal, dom.retryBtn);
  }

  /* ---------- 交卷后查看原卷 ---------- */

  function describeAnswer(q, keys) {
    if (!keys.length) return "未作答";
    if (q.section === "judge") {
      return keys
        .map((key) => {
          const option = q.options.find((item) => item.key === key);
          return key + "（" + (option ? option.text : "") + "）";
        })
        .join("、");
    }
    return keys.join("");
  }

  function renderReviewAnnotations() {
    const result = gradeExam();
    const wrongCount = result.answeredCount - result.correctCount;
    dom.reviewScorePill.textContent = "得分 " + result.score + " / " + META.totalScore + " 分";
    dom.reviewScorePill.classList.toggle("is-pass", result.passed);
    dom.reviewScorePill.classList.toggle("is-fail", !result.passed);
    dom.reviewSummaryText.textContent =
      (result.passed ? "合格" : "未合格") +
      " · 答对 " +
      result.correctCount +
      " / " +
      TOTAL +
      " 题 · 答错 " +
      wrongCount +
      " 题 · 未答 " +
      result.unansweredCount +
      " 题";

    for (const q of QUESTIONS) {
      const selected = (state.answers[q.id] || []).slice().sort();
      const correctKeys = q.answer.split("");
      const answered = selected.length > 0;
      const exact = answered && selected.join("") === q.answer;
      const missed = correctKeys.filter((key) => !selected.includes(key));
      const extra = selected.filter((key) => !correctKeys.includes(key));

      let verdictClass = "is-unanswered";
      let verdictText = "未作答 · 0 / " + q.score + " 分";
      if (exact) {
        verdictClass = "is-correct";
        verdictText = "回答正确 · +" + q.score + " 分";
      } else if (answered) {
        verdictClass = "is-wrong";
        let reason = "";
        if (q.section === "multi") {
          if (missed.length && extra.length) reason = "（漏选且多选）";
          else if (missed.length) reason = "（漏选）";
          else if (extra.length) reason = "（多选）";
        }
        verdictText = "回答错误" + reason + " · 0 / " + q.score + " 分";
      }

      const card = cardEls.get(q.id);
      const meta = card ? card.querySelector(".question-meta") : null;
      if (meta) {
        const oldSummary = card.querySelector(".review-summary-line");
        if (oldSummary) oldSummary.remove();
        const summary = document.createElement("div");
        summary.className = "review-summary-line";
        const userClass = exact ? "is-correct" : answered ? "is-wrong" : "is-empty";
        summary.innerHTML =
          '<span class="review-verdict ' +
          verdictClass +
          '">' +
          escapeHtml(verdictText) +
          '</span><span class="review-answer-compare">你的答案：<b class="review-user-answer ' +
          userClass +
          '">' +
          escapeHtml(describeAnswer(q, selected)) +
          '</b></span><span class="review-answer-compare">正确答案：<b class="review-key-answer">' +
          escapeHtml(describeAnswer(q, correctKeys)) +
          "</b></span>";
        meta.insertAdjacentElement("afterend", summary);
      }

      const optionMap = optionEls.get(q.id);
      if (optionMap) {
        for (const option of q.options) {
          const button = optionMap.get(option.key);
          button.classList.remove("is-correct-answer", "is-wrong-answer");
          const oldTag = button.querySelector(".review-option-tag");
          if (oldTag) oldTag.remove();
          const isCorrectKey = correctKeys.includes(option.key);
          const chosen = selected.includes(option.key);
          let tagText = "";
          if (isCorrectKey) {
            button.classList.add("is-correct-answer");
            if (chosen) tagText = exact ? "正确答案 · 你的选择" : "正确答案 · 已选";
            else tagText = answered ? "正确答案 · 未选" : "正确答案";
          } else if (chosen) {
            button.classList.add("is-wrong-answer");
            tagText = "你的选择 · 错误";
          }
          if (tagText) {
            const tag = document.createElement("span");
            tag.className = "review-option-tag";
            tag.textContent = tagText;
            button.appendChild(tag);
          }
        }
      }

      const bubble = bubbleEls.get(q.id);
      if (bubble) {
        bubble.classList.toggle("is-verdict-correct", exact);
        bubble.classList.toggle("is-verdict-wrong", answered && !exact);
        bubble.classList.toggle("is-verdict-empty", !answered);
      }
    }
  }

  function enterReview() {
    if (!state.submitted) return;
    reviewScrollPosition = window.scrollY;
    filterMarked = false;
    dom.onlyMarked.checked = false;
    syncInterface();
    renderReviewAnnotations();
    closeModal(dom.resultModal, { restoreFocus: false });
    reviewing = true;
    dom.reviewBanner.hidden = false;
    dom.paper.classList.add("is-reviewing");
    document.body.classList.add("is-reviewing");
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    document.title = "原卷回看 · " + META.title;
    window.requestAnimationFrame(() => dom.reviewExitBtn.focus({ preventScroll: true }));
  }

  function exitReview() {
    if (!reviewing) return;
    reviewing = false;
    dom.reviewBanner.hidden = true;
    dom.paper.classList.remove("is-reviewing");
    document.body.classList.remove("is-reviewing");
    document.title = "已交卷 · " + META.title;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: clamp(reviewScrollPosition, 0, maxScroll), left: 0, behavior: "auto" });
    const usedSeconds = clamp(state.usedSeconds == null ? DURATION : state.usedSeconds, 0, DURATION);
    showResultModal(gradeExam(), state.submitReason || "manual", usedSeconds);
  }

  function showSubmittedView() {
    const reason = state.submitReason || "manual";
    const usedSeconds = clamp(
      state.usedSeconds == null ? DURATION : state.usedSeconds,
      0,
      DURATION
    );
    const result = gradeExam();

    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    currentQuestionId = null;
    reviewing = false;
    dom.reviewBanner.hidden = true;
    dom.paper.classList.remove("is-reviewing");
    document.body.classList.remove("is-reviewing");
    updateCurrentIndicators();
    setTimerText(formatTime(Math.max(0, DURATION - usedSeconds)), false);
    lockExamControls();
    dom.app.classList.add("is-submitted");
    hideToast();
    renderReviewAnnotations();
    document.title = "已交卷 · " + META.title;
    showResultModal(result, reason, usedSeconds);
  }

  function finishExam(reason) {
    if (state.submitted) return;
    const now = Date.now();
    let resolvedReason = reason;
    if (resolvedReason === "manual" && now >= state.deadlineAt) resolvedReason = "timeout";
    const usedSeconds =
      resolvedReason === "timeout"
        ? DURATION
        : clamp(Math.round((now - state.startedAt) / 1000), 0, DURATION);

    state.submitted = true;
    state.submittedAt = now;
    state.submitReason = resolvedReason;
    state.usedSeconds = usedSeconds;
    saveState();
    syncInterface();
    showSubmittedView();
  }

  function openSubmitConfirm() {
    if (state.submitted) return;
    if (getRemainingSeconds() <= 0) {
      finishExam("timeout");
      return;
    }
    const unanswered = QUESTIONS.reduce((count, q) => count + (isAnswered(q.id) ? 0 : 1), 0);
    dom.confirmText.textContent =
      unanswered === 0
        ? "全部 " + TOTAL + " 道题均已作答。交卷后将无法修改答案，请确认后再提交。"
        : "还有 " + unanswered + " 道题未作答。交卷后将无法修改答案，请确认后再提交。";
    openModal(dom.confirmModal, dom.cancelSubmitBtn);
  }

  function cancelSubmitConfirm() {
    closeModal(dom.confirmModal);
  }

  function retryExam() {
    state = freshState();
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    saveState();
    window.location.reload();
  }

  /* ---------- 离开检测与提醒 ---------- */

  function showLeaveWarning() {
    const count = state.departures;
    const remaining = META.maxDepartures - count;
    dom.leaveCount.textContent = String(count);
    dom.leaveDots.forEach((dot, index) => {
      dot.classList.toggle("is-used", index < count);
      dot.classList.toggle("is-final", index === META.maxDepartures - 1 && index < count);
    });
    dom.leaveText.textContent =
      remaining === 1
        ? "仅剩 1 次机会。再次离开考试页面，系统将立即自动交卷。离开期间考试计时不会暂停。"
        : "本次考试累计离开 " + META.maxDepartures + " 次将自动交卷，您还剩 " + remaining + " 次机会。离开期间考试计时不会暂停。";
    openModal(dom.leaveModal, dom.resumeExamBtn);
  }

  function registerDeparture() {
    if (state.submitted || isAway || isUnloading) return;
    const now = Date.now();
    if (now - lastLeaveAt < 700) return;
    isAway = true;
    lastLeaveAt = now;
    state.departures = Math.min(META.maxDepartures, state.departures + 1);
    saveState();

    if (state.departures >= META.maxDepartures) {
      finishExam("leave");
      return;
    }
    showLeaveWarning();
  }

  function resumeFromLeave() {
    if (state.submitted) return;
    closeModal(dom.leaveModal);
    isAway = false;
    // 用户已明确点击“返回考试”，此后即使很快再次切走也应计为新的离开，
    // 因此清空去抖时间，而不是把确认返回的时刻当成一次离开。
    lastLeaveAt = 0;
    tick();
  }

  /* ---------- 弹窗、焦点和提示 ---------- */

  function visibleModal() {
    return modals.find((modal) => !modal.hidden) || null;
  }

  function openModal(modal, initialFocus) {
    const alreadyOpen = Boolean(visibleModal());
    if (!alreadyOpen) {
      focusBeforeModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    for (const candidateModal of modals) {
      if (candidateModal !== modal) candidateModal.hidden = true;
    }
    modal.hidden = false;
    dom.app.inert = true;
    document.body.classList.add("modal-open");
    const target =
      initialFocus ||
      modal.querySelector("button:not([disabled]), input:not([disabled]), [tabindex='-1']");
    window.requestAnimationFrame(() => {
      if (!modal.hidden && target && typeof target.focus === "function") {
        target.focus({ preventScroll: true });
      }
    });
  }

  function closeModal(modal, options) {
    const opts = options || {};
    modal.hidden = true;
    if (!visibleModal()) {
      dom.app.inert = false;
      document.body.classList.remove("modal-open");
      if (
        opts.restoreFocus !== false &&
        focusBeforeModal &&
        document.contains(focusBeforeModal) &&
        !focusBeforeModal.disabled &&
        !focusBeforeModal.hidden
      ) {
        focusBeforeModal.focus({ preventScroll: true });
      }
      focusBeforeModal = null;
    }
  }

  function trapModalFocus(event) {
    if (event.key !== "Tab") return;
    const modal = visibleModal();
    if (!modal) return;
    const focusable = Array.from(
      modal.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      )
    ).filter((element) => element.getClientRects().length > 0);
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !modal.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !modal.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  function showToast(message) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.classList.add("is-visible");
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      dom.toast.classList.remove("is-visible");
      toastTimer = null;
    }, 2300);
  }

  function hideToast() {
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (dom.toast) dom.toast.classList.remove("is-visible");
  }

  /* ---------- 前端防作弊 ---------- */

  function blockClipboard(event) {
    event.preventDefault();
    if (event.stopPropagation) event.stopPropagation();
    if (event.clipboardData && typeof event.clipboardData.setData === "function") {
      try {
        event.clipboardData.setData("text/plain", "");
      } catch (_) {
        /* 某些浏览器不允许在合成事件中写入剪贴板，忽略即可。 */
      }
    }
    showToast("考试期间禁止复制、粘贴或剪切内容。");
  }

  function blockContextMenu(event) {
    event.preventDefault();
    showToast("考试期间已禁用右键菜单。");
  }

  function blockShortcut(event) {
    if (!event.key) return;
    const key = event.key.toLowerCase();
    const modifier = event.ctrlKey || event.metaKey;
    const devtoolsCombo = modifier && event.shiftKey && ["i", "j", "c"].includes(key);
    const clipboardCombo = modifier && ["c", "x", "v", "a"].includes(key);
    const pageCombo = modifier && ["s", "p", "u"].includes(key);
    const devtoolsKey = event.key === "F12";
    const captureKey = key === "printscreen";
    if (!devtoolsCombo && !clipboardCombo && !pageCombo && !devtoolsKey && !captureKey) return;
    event.preventDefault();
    event.stopPropagation();
    showToast(
      captureKey || devtoolsKey || devtoolsCombo
        ? "考试期间禁止截屏、打印或打开开发者工具。"
        : "考试期间该快捷键已禁用。"
    );
  }

  function installAntiCheat() {
    ["copy", "cut", "paste"].forEach((type) => {
      document.addEventListener(type, blockClipboard, true);
    });
    document.addEventListener("contextmenu", blockContextMenu, true);
    document.addEventListener(
      "dragstart",
      (event) => {
        event.preventDefault();
      },
      true
    );
    document.addEventListener(
      "selectstart",
      (event) => {
        event.preventDefault();
      },
      true
    );
    document.addEventListener("keydown", blockShortcut, true);
  }

  /* ---------- 事件绑定与启动 ---------- */

  function bindEvents() {
    dom.sections.addEventListener("click", (event) => {
      const optionButton = event.target.closest(".option");
      if (optionButton) {
        if (optionButton.disabled) return;
        const card = optionButton.closest(".question-card");
        if (!card) return;
        setCurrentQuestion(card.dataset.qid, { scrollBubble: true });
        selectOption(card.dataset.qid, optionButton.dataset.option);
        return;
      }
      const flagButton = event.target.closest(".flag-btn");
      if (flagButton && !flagButton.disabled) toggleFlag(flagButton.dataset.qid);
    });

    dom.answerGroups.addEventListener("click", (event) => {
      const bubble = event.target.closest(".answer-bubble");
      if (bubble && !bubble.hidden) navigateToQuestion(bubble.dataset.qid);
    });

    dom.onlyMarked.addEventListener("change", () => {
      filterMarked = dom.onlyMarked.checked;
      syncInterface();
      if (filterMarked && currentQuestionId && state.flagged[currentQuestionId]) {
        ensureBubbleVisible(currentQuestionId);
      }
    });

    dom.submitBtn.addEventListener("click", openSubmitConfirm);
    dom.cancelSubmitBtn.addEventListener("click", cancelSubmitConfirm);
    dom.confirmSubmitBtn.addEventListener("click", () => finishExam("manual"));
    dom.confirmModal.addEventListener("click", (event) => {
      if (event.target === dom.confirmModal) cancelSubmitConfirm();
    });
    dom.resumeExamBtn.addEventListener("click", resumeFromLeave);
    dom.viewPaperBtn.addEventListener("click", enterReview);
    dom.reviewExitBtn.addEventListener("click", exitReview);
    dom.retryBtn.addEventListener("click", retryExam);

    window.addEventListener("scroll", handleScrollSpy, { passive: true });
    window.addEventListener(
      "scrollend",
      () => {
        if (!scrollTargetId) return;
        scrollTargetId = null;
        handleScrollSpy();
      },
      { passive: true }
    );

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        renderWatermark();
        resizeTimer = null;
      }, 160);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !dom.confirmModal.hidden) {
        event.preventDefault();
        cancelSubmitConfirm();
        return;
      }
      if (event.key === "Escape" && reviewing) {
        event.preventDefault();
        exitReview();
        return;
      }
      trapModalFocus(event);
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") registerDeparture();
    });
    window.addEventListener("blur", registerDeparture);
    // 正常刷新、重新考试或离开本页时的 pagehide 不算“切换标签/窗口”的离开。
    // 若是从往返缓存（bfcache）恢复，重置标记以继续监测。
    window.addEventListener("beforeunload", () => {
      isUnloading = true;
    });
    window.addEventListener("pagehide", () => {
      isUnloading = true;
    });
    window.addEventListener("pageshow", () => {
      isUnloading = false;
    });

    installAntiCheat();
  }

  function start() {
    state = loadState();
    fillStaticInfo();
    renderQuestions();
    renderAnswerCard();
    if (!cacheRenderedElements()) return;
    renderWatermark();
    bindEvents();
    syncInterface();

    if (state.submitted) {
      showSubmittedView();
      return;
    }

    if (getRemainingSeconds() <= 0) {
      finishExam("timeout");
      return;
    }

    setCurrentQuestion(QUESTIONS[0].id, { scrollBubble: true });
    saveState();
    startTimer();
  }

  start();
})();
