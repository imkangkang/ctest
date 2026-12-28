(() => {
  'use strict';

  const EXAM_SIZE = 100;
  const DURATION_SECONDS = 4 * 60;
  const DECIMAL_PLACES = 2;
  const BLOCKED_INPUT_TYPES = new Set([
    'insertFromPaste',
    'insertFromPasteAsQuotation',
    'insertFromDrop',
    'insertFromYank',
    'deleteByCut',
    'deleteByDrag',
  ]);

  // 数字总位数不包含小数点。4 位数和 10 位数刻意保持低占比，6、7 位数最多。
  const LENGTH_PLAN = Object.freeze([
    Object.freeze({ length: 4, count: 4 }),
    Object.freeze({ length: 5, count: 14 }),
    Object.freeze({ length: 6, count: 24 }),
    Object.freeze({ length: 7, count: 26 }),
    Object.freeze({ length: 8, count: 18 }),
    Object.freeze({ length: 9, count: 10 }),
    Object.freeze({ length: 10, count: 4 }),
  ]);

  const INPUT_ICON = [
    '<span class="input-icon" aria-hidden="true">',
    '  <svg class="icon icon-check" viewBox="0 0 20 20" fill="none" focusable="false">',
    '    <circle cx="10" cy="10" r="8.4" fill="currentColor" opacity=".12"/>',
    '    <path d="m6.1 10.2 2.5 2.5 5.2-5.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    '  </svg>',
    '  <svg class="icon icon-cross" viewBox="0 0 20 20" fill="none" focusable="false">',
    '    <circle cx="10" cy="10" r="8.4" fill="currentColor" opacity=".12"/>',
    '    <path d="m7.2 7.2 5.6 5.6M12.8 7.2l-5.6 5.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    '  </svg>',
    '</span>',
  ].join('');

  const els = {
    tableScroll: document.getElementById('tableScroll'),
    questionList: document.getElementById('questionList'),
    totalCount: document.getElementById('totalCount'),
    totalMetric: document.getElementById('totalMetric'),
    completedCount: document.getElementById('completedCount'),
    completionStatus: document.getElementById('completionStatus'),
    timer: document.getElementById('timer'),
    timeMetric: document.getElementById('timeMetric'),
    progressBar: document.getElementById('progressBar'),
    progressFill: document.getElementById('progressFill'),
    finishBtn: document.getElementById('finishBtn'),
    finishHint: document.getElementById('finishHint'),
    confirmDialog: document.getElementById('confirmDialog'),
    confirmDescription: document.getElementById('confirmDescription'),
    cancelFinish: document.getElementById('cancelFinish'),
    confirmFinish: document.getElementById('confirmFinish'),
    resultDialog: document.getElementById('resultDialog'),
    resultKicker: document.getElementById('resultKicker'),
    scoreValue: document.getElementById('scoreValue'),
    resultSummary: document.getElementById('resultSummary'),
    correctResult: document.getElementById('correctResult'),
    wrongResult: document.getElementById('wrongResult'),
    unansweredResult: document.getElementById('unansweredResult'),
    accuracyText: document.getElementById('accuracyText'),
    timeUsed: document.getElementById('timeUsed'),
    closeResult: document.getElementById('closeResult'),
    reviewBtn: document.getElementById('reviewBtn'),
    retryBtn: document.getElementById('retryBtn'),
    antiCheatToast: document.getElementById('antiCheatToast'),
    liveRegion: document.getElementById('liveRegion'),
  };

  let state = null;
  let inputs = [];
  let timerId = null;
  let toastTimer = null;

  /* Random question generation ------------------------------------------- */
  function randomInt(max) {
    const cryptoObject = globalThis.crypto;
    if (cryptoObject && typeof cryptoObject.getRandomValues === 'function') {
      const limit = Math.floor(0x100000000 / max) * max;
      const buffer = new Uint32Array(1);
      do {
        cryptoObject.getRandomValues(buffer);
      } while (buffer[0] >= limit);
      return buffer[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  function shuffle(items) {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function makeNumber(totalDigits) {
    const wholeDigits = totalDigits - DECIMAL_PLACES;
    let whole = String(randomInt(9) + 1);
    for (let i = 1; i < wholeDigits; i += 1) {
      whole += String(randomInt(10));
    }
    const fraction = String(randomInt(10 ** DECIMAL_PLACES)).padStart(DECIMAL_PLACES, '0');
    return `${whole}.${fraction}`;
  }

  function generateQuestions() {
    const lengths = [];
    for (const { length, count } of LENGTH_PLAN) {
      for (let i = 0; i < count; i += 1) lengths.push(length);
    }
    shuffle(lengths);

    const used = new Set();
    return lengths.map((length) => {
      let value = makeNumber(length);
      while (used.has(value)) value = makeNumber(length);
      used.add(value);
      return value;
    });
  }

  /* Rendering ------------------------------------------------------------- */
  function renderQuestionRows(questions) {
    els.questionList.innerHTML = questions.map((number, index) => [
      `<div class="number-row" role="row" data-index="${index}" data-state="empty">`,
      `  <div class="cell index-cell" role="cell">${index + 1}</div>`,
      `  <div class="cell target-cell" role="cell"><span class="target-number">${number}</span></div>`,
      '  <div class="cell input-cell" role="cell">',
      '    <div class="input-shell is-empty">',
      `      <input type="text" data-index="${index}" inputmode="decimal" maxlength="${number.length}"`,
      `        aria-label="第 ${index + 1} 题输入，目标数字 ${number}" aria-invalid="false"`,
      '        autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="next">',
      INPUT_ICON,
      '    </div>',
      '  </div>',
      '</div>',
    ].join('')).join('');

    return Array.from(els.questionList.querySelectorAll('input[data-index]'));
  }

  function renderInputStatus(index, input = inputs[index]) {
    if (!input) return 'empty';

    const raw = input.value;
    const target = state.questions[index];
    let status;

    if (state.finished) {
      status = raw === target ? 'correct' : (raw === '' ? 'empty' : 'error');
    } else if (raw === target) {
      status = 'correct';
    } else if (raw === '') {
      status = 'empty';
    } else if (!target.startsWith(raw) || state.blurred[index]) {
      status = 'error';
    } else {
      status = 'typing';
    }

    const shell = input.parentElement;
    shell.classList.remove('is-empty', 'is-typing', 'is-correct', 'is-error');
    shell.classList.add(`is-${status}`);
    input.setAttribute('aria-invalid', status === 'error' ? 'true' : 'false');

    const row = input.closest('.number-row');
    if (row) row.dataset.state = status;
    return status;
  }

  function renderTimer(seconds) {
    const safeSeconds = Math.max(0, Math.min(DURATION_SECONDS, Math.floor(seconds)));
    const minutes = Math.floor(safeSeconds / 60);
    const remainder = safeSeconds % 60;
    els.timer.textContent = `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
    els.timer.setAttribute('aria-label', `剩余时间 ${minutes} 分 ${remainder} 秒`);
  }

  function countCorrect() {
    if (!state) return 0;
    return state.values.reduce((count, value, index) => (
      count + (value === state.questions[index] ? 1 : 0)
    ), 0);
  }

  function refreshSummary() {
    if (!state) return;
    const total = state.questions.length;
    const correct = countCorrect();
    const digits = Math.max(2, String(total).length);

    els.completedCount.textContent = String(correct).padStart(digits, '0');
    els.completionStatus.textContent = `已完成 ${correct} / ${total}`;
    els.progressFill.style.width = `${total === 0 ? 0 : (correct / total) * 100}%`;
    els.progressBar.setAttribute('aria-valuenow', String(correct));
    els.progressBar.setAttribute('aria-valuemax', String(total));
  }

  function formatDuration(totalSeconds) {
    const safeSeconds = Math.max(0, Math.floor(totalSeconds));
    const minutes = Math.floor(safeSeconds / 60);
    const remainder = safeSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  }

  /* Exam lifecycle -------------------------------------------------------- */
  function startExam({ focusFirst = false } = {}) {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    els.antiCheatToast.classList.remove('is-visible');
    if (els.confirmDialog.open) els.confirmDialog.close();
    if (els.resultDialog.open) els.resultDialog.close();

    const questions = generateQuestions();
    const now = Date.now();
    state = {
      questions,
      values: Array(questions.length).fill(''),
      blurred: Array(questions.length).fill(false),
      startedAt: now,
      deadline: now + DURATION_SECONDS * 1000,
      finished: false,
      remainingAtFinish: DURATION_SECONDS,
      timeUsedSeconds: 0,
      warned60: false,
      warned30: false,
    };

    inputs = renderQuestionRows(questions);

    els.finishBtn.textContent = '结束考试';
    els.finishHint.textContent = '交卷后不可修改答案';
    els.timeMetric.classList.remove('is-urgent');
    els.tableScroll.scrollTop = 0;
    renderTimer(DURATION_SECONDS);
    refreshSummary();

    timerId = window.setInterval(tick, 250);
    tick();

    if (focusFirst) {
      window.setTimeout(() => {
        if (state && !state.finished) focusInput(0);
      }, 60);
    }
  }

  function tick() {
    if (!state || state.finished) return;

    const remaining = Math.max(0, Math.min(
      DURATION_SECONDS,
      Math.ceil((state.deadline - Date.now()) / 1000),
    ));

    renderTimer(remaining);
    els.timeMetric.classList.toggle('is-urgent', remaining > 0 && remaining <= 30);

    if (!state.warned60 && remaining <= 60 && remaining > 30) {
      state.warned60 = true;
      els.liveRegion.textContent = '还剩 1 分钟。';
    }
    if (!state.warned30 && remaining <= 30 && remaining > 0) {
      state.warned30 = true;
      els.liveRegion.textContent = '还剩 30 秒，请抓紧时间。';
    }

    if (remaining === 0) finishExam('timeout');
  }

  function handleFinishClick() {
    if (!state) return;

    if (state.finished) {
      startExam({ focusFirst: true });
      return;
    }

    if (Date.now() >= state.deadline) {
      finishExam('timeout');
      return;
    }

    const remaining = state.questions.length - countCorrect();
    els.confirmDescription.textContent = remaining === 0
      ? '所有数字均已正确录入。确认结束本次考试吗？'
      : `还有 ${remaining} 个数字未完全答对。\n结束后将无法继续修改，确认交卷吗？`;
    els.confirmDialog.showModal();
    els.cancelFinish.focus();
  }

  function handleConfirmFinish() {
    if (!state || state.finished) {
      if (els.confirmDialog.open) els.confirmDialog.close();
      return;
    }
    if (els.confirmDialog.open) els.confirmDialog.close();
    finishExam('manual');
  }

  function finishExam(requestedReason) {
    if (!state || state.finished) return;

    const remaining = Math.max(0, Math.min(
      DURATION_SECONDS,
      Math.ceil((state.deadline - Date.now()) / 1000),
    ));
    const reason = remaining === 0 ? 'timeout' : requestedReason;

    state.finished = true;
    state.remainingAtFinish = remaining;
    state.timeUsedSeconds = DURATION_SECONDS - remaining;

    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    if (els.confirmDialog.open) els.confirmDialog.close();

    renderTimer(remaining);
    els.timeMetric.classList.remove('is-urgent');

    inputs.forEach((input, index) => {
      state.values[index] = input.value;
      input.disabled = true;
      renderInputStatus(index, input);
    });

    refreshSummary();
    els.finishBtn.textContent = '重新测试';
    els.finishHint.textContent = '本次考试已结束，可重新开始一场测试';
    els.liveRegion.textContent = '考试结束，正在显示成绩。';
    populateResults(reason);

    if (!els.resultDialog.open) els.resultDialog.showModal();
  }

  function populateResults(reason) {
    const total = state.questions.length;
    let correct = 0;
    let wrong = 0;
    let unanswered = 0;

    state.values.forEach((value, index) => {
      if (value === state.questions[index]) correct += 1;
      else if (value === '') unanswered += 1;
      else wrong += 1;
    });

    const accuracy = total === 0 ? 0 : Math.round((correct / total) * 100);

    els.resultKicker.textContent = reason === 'timeout'
      ? '时间到 · 已自动交卷'
      : '考试结束 · 已交卷';
    els.scoreValue.textContent = String(accuracy);
    els.correctResult.textContent = String(correct);
    els.wrongResult.textContent = String(wrong);
    els.unansweredResult.textContent = String(unanswered);
    els.accuracyText.textContent = `${accuracy}%`;
    els.timeUsed.textContent = formatDuration(state.timeUsedSeconds);

    let summary = '先求准确，再逐步提速，下一次一定会更好。';
    if (correct === total) summary = '全部答对，数字录入既准确又利落。';
    else if (correct / total >= 0.8) summary = '整体完成得不错，再留意一下错题的位置与格式。';
    else if (correct / total >= 0.6) summary = '基础已经掌握，再练一次会更快、更准。';
    els.resultSummary.textContent = summary;
  }

  function handleRetry() {
    if (els.resultDialog.open) els.resultDialog.close();
    startExam({ focusFirst: true });
  }

  function closeResultDialog() {
    if (els.resultDialog.open) els.resultDialog.close();
  }

  /* Input interaction ----------------------------------------------------- */
  function inputFromEvent(event) {
    return event.target && typeof event.target.closest === 'function'
      ? event.target.closest('input[data-index]')
      : null;
  }

  function handleInput(event) {
    if (!state || state.finished || event.isComposing) return;
    const input = inputFromEvent(event);
    if (!input) return;

    const index = Number(input.dataset.index);
    state.values[index] = input.value;
    state.blurred[index] = false;

    renderInputStatus(index, input);
    refreshSummary();
  }

  function handleFocusIn(event) {
    if (!state || state.finished) return;
    const input = inputFromEvent(event);
    if (!input) return;

    const index = Number(input.dataset.index);
    state.values[index] = input.value;
    if (state.blurred[index]) {
      state.blurred[index] = false;
      renderInputStatus(index, input);
    }
  }

  function handleBlur(event) {
    if (!state || state.finished) return;
    const input = inputFromEvent(event);
    if (!input) return;

    const index = Number(input.dataset.index);
    state.values[index] = input.value;
    state.blurred[index] = true;
    renderInputStatus(index, input);
  }

  function handleKeyDown(event) {
    const input = inputFromEvent(event);
    if (!input) return;

    const numpadCharacter = getNumpadCharacter(event);
    if (numpadCharacter !== null) {
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (!state || state.finished) return;
      insertNumpadCharacter(input, numpadCharacter);
      return;
    }

    if (event.key !== 'Enter' || event.isComposing) return;

    event.preventDefault();
    if (!state || state.finished) return;

    const index = Number(input.dataset.index);
    state.values[index] = input.value;
    state.blurred[index] = true;
    renderInputStatus(index, input);

    if (index + 1 < state.questions.length) focusInput(index + 1);
  }

  function getNumpadCharacter(event) {
    const digitMatch = /^Numpad(\d)$/.exec(event.code || '');
    if (digitMatch) return digitMatch[1];
    if (event.code === 'NumpadDecimal') return '.';
    return null;
  }

  function insertNumpadCharacter(input, character) {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const replacing = end - start;
    const maxLength = input.maxLength;
    if (start === end && input.value.length >= maxLength) return;
    if (input.value.length - replacing + 1 > maxLength) return;

    input.setRangeText(character, start, end, 'end');
    input.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: character,
    }));
  }

  function focusInput(index) {
    const input = inputs[index];
    if (!input || !state || state.finished) return;

    input.focus({ preventScroll: true });
    const row = input.closest('.number-row');
    if (row) row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /* Clipboard and drag protection ----------------------------------------- */
  function notifyAntiCheat() {
    const toast = els.antiCheatToast;
    toast.classList.add('is-visible');
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastTimer = null;
      toast.classList.remove('is-visible');
    }, 1800);
  }

  function blockClipboardEvent(event) {
    event.preventDefault();
    notifyAntiCheat();
  }

  function blockDragOver(event) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
  }

  function handleBlockedShortcut(event) {
    if (event.isComposing) return;
    const key = (event.key || '').toLowerCase();
    const withModifier = event.ctrlKey || event.metaKey;
    const clipboardShortcut = withModifier && !event.altKey && ['c', 'x', 'v'].includes(key);
    const legacyShortcut = (
      (event.ctrlKey && key === 'insert')
      || (event.shiftKey && key === 'insert')
      || (event.shiftKey && key === 'delete')
    );

    if (!clipboardShortcut && !legacyShortcut) return;
    event.preventDefault();
    notifyAntiCheat();
  }

  function handleBeforeInput(event) {
    if (!BLOCKED_INPUT_TYPES.has(event.inputType)) return;
    event.preventDefault();
    notifyAntiCheat();
  }

  function installClipboardGuards() {
    document.addEventListener('keydown', handleBlockedShortcut, true);
    document.addEventListener('copy', blockClipboardEvent, true);
    document.addEventListener('cut', blockClipboardEvent, true);
    document.addEventListener('paste', blockClipboardEvent, true);
    document.addEventListener('contextmenu', blockClipboardEvent, true);
    document.addEventListener('dragstart', blockClipboardEvent, true);
    document.addEventListener('dragover', blockDragOver, true);
    document.addEventListener('drop', blockClipboardEvent, true);
  }

  /* Event wiring ---------------------------------------------------------- */
  function handleDialogBackdropClick(event) {
    if (event.target === event.currentTarget) event.currentTarget.close();
  }

  function init() {
    if (LENGTH_PLAN.reduce((sum, item) => sum + item.count, 0) !== EXAM_SIZE) {
      throw new Error('LENGTH_PLAN 的数量与 EXAM_SIZE 不一致');
    }

    els.totalCount.textContent = String(EXAM_SIZE);
    els.totalMetric.textContent = String(EXAM_SIZE);
    els.progressBar.setAttribute('aria-valuemax', String(EXAM_SIZE));
    els.completionStatus.textContent = `已完成 0 / ${EXAM_SIZE}`;

    els.questionList.addEventListener('input', handleInput);
    els.questionList.addEventListener('compositionend', handleInput);
    els.questionList.addEventListener('focusin', handleFocusIn);
    els.questionList.addEventListener('focusout', handleBlur);
    els.questionList.addEventListener('keydown', handleKeyDown);
    els.questionList.addEventListener('beforeinput', handleBeforeInput);

    els.finishBtn.addEventListener('click', handleFinishClick);
    els.cancelFinish.addEventListener('click', () => els.confirmDialog.close());
    els.confirmFinish.addEventListener('click', handleConfirmFinish);
    els.confirmDialog.addEventListener('click', handleDialogBackdropClick);

    els.closeResult.addEventListener('click', closeResultDialog);
    els.reviewBtn.addEventListener('click', closeResultDialog);
    els.retryBtn.addEventListener('click', handleRetry);
    els.resultDialog.addEventListener('click', handleDialogBackdropClick);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) tick();
    });
    window.addEventListener('focus', tick);

    installClipboardGuards();
    startExam();
  }

  init();
})();
