/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const APP_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const DURATION_SECONDS = 240;
const EXPECTED_DISTRIBUTION = { 4: 4, 5: 14, 6: 24, 7: 26, 8: 18, 9: 10, 10: 4 };

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function findChrome() {
  const found = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error('未找到 Chrome / Edge。请设置环境变量 CHROME_PATH 后重试。');
  }
  return found;
}

function isFakeNumber(value) {
  return /^[1-9]\d{1,7}\.\d{2}$/.test(value);
}

function validateExam(targets) {
  assert.equal(targets.length, 100, '每次测试应生成 100 个数字');
  assert.equal(new Set(targets).size, 100, '同一场测试中不应出现重复数字');

  const distribution = {};
  for (const value of targets) {
    assert.ok(isFakeNumber(value), `数字格式不符合要求：${value}`);
    const length = value.replace('.', '').length;
    assert.ok(length >= 4 && length <= 10, `数字总位数越界：${value}`);
    distribution[length] = (distribution[length] || 0) + 1;
  }
  assert.deepEqual(distribution, EXPECTED_DISTRIBUTION, '数字长度分布不符合设计');
}

function flipLastDigit(value) {
  return value.slice(0, -1) + (value.endsWith('1') ? '2' : '1');
}

function toSeconds(mmss) {
  const [minutes, seconds] = mmss.split(':').map(Number);
  return minutes * 60 + seconds;
}

async function openSession(browser, {
  width = 1366,
  height = 768,
  useClock = false,
  useClipboard = false,
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  if (useClipboard) {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  const page = await context.newPage();
  const errors = [];
  const externalRequests = [];

  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('requestfailed', (request) => {
    errors.push(`requestfailed: ${request.url()} (${request.failure()?.errorText || 'unknown'})`);
  });
  page.on('request', (request) => {
    if (!/^(file:|data:)/.test(request.url())) externalRequests.push(request.url());
  });

  if (useClock) {
    await page.clock.install({ time: new Date('2026-12-23T14:00:00+08:00') });
  }
  await page.goto(APP_URL, { waitUntil: 'load' });

  return { context, page, errors, externalRequests };
}

function assertClean(session) {
  assert.deepEqual(session.errors, [], '页面不应出现脚本错误、资源错误或控制台错误');
  assert.deepEqual(session.externalRequests, [], '页面应完全离线，不应请求外部资源');
}

async function targetsOf(page) {
  return page.locator('.target-number').allTextContents();
}

async function activeInputIndex(page) {
  return page.evaluate(() => (
    document.activeElement && document.activeElement.matches('input[data-index]')
      ? Number(document.activeElement.dataset.index)
      : -1
  ));
}

const tests = [];
function test(name, run) {
  tests.push({ name, run });
}

test('初始页面、随机出题和长度分布', async (browser) => {
  const session = await openSession(browser, { width: 1708, height: 964 });
  try {
    const { page } = session;
    assert.equal(await page.title(), '小键盘录入题 · 数字输入测试');

    const samples = [];
    for (let round = 0; round < 5; round += 1) {
      if (round > 0) await page.reload({ waitUntil: 'load' });
      const targets = await targetsOf(page);
      validateExam(targets);
      samples.push(targets.join('|'));
    }
    assert.equal(new Set(samples).size, 5, '每次刷新都应重新随机生成一套不同的题目');

    const targets = await targetsOf(page);
    assert.equal(await page.locator('#totalCount').textContent(), '100');
    assert.equal(await page.locator('#totalMetric').textContent(), '100');
    assert.equal(await page.locator('#completedCount').textContent(), '000');
    assert.equal(await page.locator('#completionStatus').textContent(), '已完成 0 / 100');
    assert.match(await page.locator('#timer').textContent(), /^(04:00|03:59)$/);
    assert.equal(await page.locator('#progressBar').getAttribute('aria-valuemax'), '100');
    assert.equal(await page.locator('#progressBar').getAttribute('aria-valuenow'), '0');
    assert.equal(await page.locator('#finishBtn').textContent(), '结束考试');

    const rows = await page.locator('.number-row').evaluateAll((nodes) => nodes.map((row) => row.dataset.state));
    assert.equal(rows.length, 100);
    assert.ok(rows.every((state) => state === 'empty'));

    const inputs = page.locator('input[data-index]');
    assert.equal(await inputs.count(), 100);
    const inputInfo = await inputs.evaluateAll((nodes) => nodes.map((input) => ({
      value: input.value,
      disabled: input.disabled,
      maxlength: input.maxLength,
      inputmode: input.getAttribute('inputmode'),
      labelled: input.getAttribute('aria-label'),
      autocomplete: input.getAttribute('autocomplete'),
    })));
    inputInfo.forEach((info, index) => {
      assert.equal(info.value, '');
      assert.equal(info.disabled, false);
      assert.equal(info.maxlength, targets[index].length);
      assert.equal(info.inputmode, 'decimal');
      assert.equal(info.autocomplete, 'off');
      assert.ok(info.labelled.includes(targets[index]));
    });

    const layout = await page.evaluate(() => {
      const firstTarget = document.querySelector('.target-number').getBoundingClientRect();
      const firstInput = document.querySelector('input[data-index]').getBoundingClientRect();
      return {
        targetIsLeftOfInput: firstTarget.right < firstInput.left,
        horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
        fitsViewport: document.documentElement.scrollHeight <= window.innerHeight + 1,
      };
    });
    assert.equal(layout.targetIsLeftOfInput, true, '数字应位于输入框左侧');
    assert.equal(layout.horizontalOverflow, 0);
    assert.equal(layout.fitsViewport, true);

    const fontInfo = await page.evaluate(async () => {
      await document.fonts.ready;
      const node = document.querySelector('.target-number');
      const style = getComputedStyle(node);
      return {
        family: style.fontFamily,
        weight: style.fontWeight,
        size: parseFloat(style.fontSize),
        faces: Array.from(document.fonts).map((face) => ({
          family: face.family,
          weight: face.weight,
          status: face.status,
        })),
      };
    });
    assert.match(fontInfo.family, /Noto Sans SC Digits/, '左侧数字应使用与原图匹配的 Noto Sans SC Medium 数字字体');
    assert.equal(fontInfo.weight, '500', '左侧数字应使用 Medium（500）字重');
    assert.ok(fontInfo.size >= 27 && fontInfo.size <= 32, '左侧数字字号应在设计范围内');
    assert.ok(
      fontInfo.faces.some((face) => face.family.includes('Noto Sans SC Digits') && face.weight === '500' && face.status === 'loaded'),
      '离线字体子集应已成功加载',
    );
    assertClean(session);
  } finally {
    await session.context.close();
  }
});

test('倒计时、时间提醒与到时自动交卷', async (browser) => {
  const session = await openSession(browser, { width: 1366, height: 768, useClock: true });
  try {
    const { page } = session;
    const targets = await targetsOf(page);
    await page.locator('input[data-index="0"]').fill(targets[0]);
    await page.locator('input[data-index="1"]').fill(flipLastDigit(targets[1]));
    assert.equal(await page.locator('#completedCount').textContent(), '001');

    assert.equal(await page.locator('#timer').textContent(), '04:00');
    await page.clock.fastForward(1000);
    assert.equal(await page.locator('#timer').textContent(), '03:59');

    await page.clock.fastForward(179000);
    assert.equal(await page.locator('#timer').textContent(), '01:00');
    assert.equal(await page.locator('#liveRegion').textContent(), '还剩 1 分钟。');
    assert.equal((await page.locator('#timeMetric').getAttribute('class')).includes('is-urgent'), false);

    await page.clock.fastForward(30000);
    assert.equal(await page.locator('#timer').textContent(), '00:30');
    assert.equal((await page.locator('#timeMetric').getAttribute('class')).includes('is-urgent'), true);
    assert.equal(await page.locator('#liveRegion').textContent(), '还剩 30 秒，请抓紧时间。');
    assert.equal(await page.locator('#resultDialog').evaluate((dialog) => dialog.open), false);

    await page.clock.fastForward(30000);
    assert.equal(await page.locator('#timer').textContent(), '00:00');
    assert.equal(await page.locator('#resultDialog').evaluate((dialog) => dialog.open), true);
    assert.equal(await page.locator('#resultKicker').textContent(), '时间到 · 已自动交卷');
    assert.equal(await page.locator('#scoreValue').textContent(), '1');
    assert.equal(await page.locator('#correctResult').textContent(), '1');
    assert.equal(await page.locator('#wrongResult').textContent(), '1');
    assert.equal(await page.locator('#unansweredResult').textContent(), '98');
    assert.equal(await page.locator('#accuracyText').textContent(), '1%');
    assert.equal(await page.locator('#timeUsed').textContent(), '04:00');

    const disabledStates = await page.locator('input[data-index]').evaluateAll((nodes) => nodes.map((input) => input.disabled));
    assert.ok(disabledStates.every(Boolean), '交卷后所有输入框应被禁用');
    assert.equal(await page.locator('#finishBtn').textContent(), '重新测试');

    await page.locator('#reviewBtn').click();
    assert.equal(await page.locator('#resultDialog').evaluate((dialog) => dialog.open), false);
    await page.clock.fastForward(1000);
    assert.equal(await page.locator('#timer').textContent(), '00:00', '交卷后倒计时应停止');

    const oldSignature = targets.join('|');
    await page.locator('#finishBtn').click();
    await page.clock.fastForward(100);
    assert.equal(await page.locator('#resultDialog').evaluate((dialog) => dialog.open), false);
    assert.equal(await page.locator('.number-row').count(), 100);
    assert.equal(await page.locator('#completedCount').textContent(), '000');
    assert.equal(await page.locator('#timer').textContent(), '04:00');
    assert.equal(await activeInputIndex(page), 0, '重新测试后应聚焦第一题');
    assert.notEqual((await targetsOf(page)).join('|'), oldSignature, '重新测试应生成新题');
    assert.equal(await page.locator('input[data-index]:disabled').count(), 0);

    await page.clock.fastForward(1000);
    assert.equal(await page.locator('#timer').textContent(), '03:59', '重新测试后倒计时应重新启动');
    assertClean(session);
  } finally {
    await session.context.close();
  }
});

test('即时判错、红色文字、失焦校验与回车切题', async (browser) => {
  const session = await openSession(browser, { width: 1366, height: 768 });
  try {
    const { page } = session;
    const targets = await targetsOf(page);
    const input0 = page.locator('input[data-index="0"]');
    const input1 = page.locator('input[data-index="1"]');
    const input2 = page.locator('input[data-index="2"]');
    const rowState = async (index) => page.locator(`.number-row[data-index="${index}"]`).getAttribute('data-state');
    const inputColors = async (locator) => locator.evaluate((input) => {
      const style = getComputedStyle(input);
      return {
        color: style.color,
        border: style.borderTopColor,
        background: style.backgroundColor,
      };
    });

    await input0.fill(flipLastDigit(targets[0]));
    assert.equal(await rowState(0), 'error');
    assert.equal(await input0.getAttribute('aria-invalid'), 'true');
    assert.deepEqual(await inputColors(input0), {
      color: 'rgb(193, 15, 45)',
      border: 'rgb(193, 15, 45)',
      background: 'rgb(255, 242, 244)',
    }, '输入数字错误时，输入内容应立即显示为红色');
    assert.equal(await page.locator('#completedCount').textContent(), '000', '错误作答不计入完成情况');

    await input0.fill(targets[0].slice(0, -1));
    assert.equal(await rowState(0), 'typing', '尚未输完但仍是正确前缀时，不应立即判错');
    assert.equal(await input0.getAttribute('aria-invalid'), 'false');
    assert.equal((await inputColors(input0)).color, 'rgb(24, 23, 22)');

    await input1.focus();
    assert.equal(await rowState(0), 'error', '未输完整就离开输入框应判错');
    assert.equal((await inputColors(input0)).color, 'rgb(193, 15, 45)');
    assert.equal(await activeInputIndex(page), 1);

    await input0.fill(targets[0]);
    assert.equal(await rowState(0), 'correct');
    assert.equal(await input0.getAttribute('aria-invalid'), 'false');
    assert.deepEqual(await inputColors(input0), {
      color: 'rgb(14, 118, 84)',
      border: 'rgb(43, 146, 112)',
      background: 'rgb(242, 250, 247)',
    }, '正确输入应显示绿色；当前输入框仍有焦点，因此使用聚焦态边框');
    assert.equal(await input0.locator('xpath=..').locator('.icon-check').evaluate((node) => getComputedStyle(node).opacity), '1');
    assert.equal(await page.locator('#completedCount').textContent(), '001');
    assert.equal(await page.locator('#progressBar').getAttribute('aria-valuenow'), '1');

    await page.waitForTimeout(300);
    assert.equal(await activeInputIndex(page), 0, '完全输入正确后不应自动跳到下一行');
    await page.keyboard.press('Enter');
    assert.equal(await activeInputIndex(page), 1, '按 Enter 应进入下一行');

    await input1.fill('abc');
    assert.equal(await rowState(1), 'error', '字母等非法字符应被判定为错误');
    assert.equal((await inputColors(input1)).color, 'rgb(193, 15, 45)');
    assert.equal(await page.locator('#completedCount').textContent(), '001');

    await input1.fill('');
    assert.equal(await rowState(1), 'empty');
    assert.equal(await input1.getAttribute('aria-invalid'), 'false');
    assert.equal(await page.locator('#completedCount').textContent(), '001');

    await input1.fill(targets[1].slice(0, -1));
    assert.equal(await rowState(1), 'typing');
    await input1.press('Tab');
    assert.equal(await rowState(1), 'error', '按 Tab 离开未输完的输入框后应标红');
    assert.equal(await activeInputIndex(page), 2);

    await input1.fill(targets[1]);
    assert.equal(await rowState(1), 'correct');
    assert.equal(await page.locator('#completedCount').textContent(), '002');
    await page.waitForTimeout(300);
    assert.equal(await activeInputIndex(page), 1, '第二题输入正确后焦点也应留在原位');
    await page.keyboard.press('Enter');
    assert.equal(await activeInputIndex(page), 2, '再次按 Enter 才进入第三行');

    await input2.fill('0' + targets[2].slice(1));
    assert.equal(await rowState(2), 'error', '多输前导 0 应判错');
    assert.equal(await page.locator('#completedCount').textContent(), '002');
    await input2.fill('');
    assert.equal(await rowState(2), 'empty');

    await input2.fill(targets[2]);
    assert.equal(await rowState(2), 'correct');
    assert.equal(await page.locator('#completedCount').textContent(), '003');
    await page.waitForTimeout(300);
    assert.equal(await activeInputIndex(page), 2, '第三题输入正确后仍不应自动跳转');
    await page.keyboard.press('Enter');
    assert.equal(await activeInputIndex(page), 3, '按 Enter 应进入第四行');
    assertClean(session);
  } finally {
    await session.context.close();
  }
});

test('手动交卷、确认弹窗、成绩统计、回顾与再测', async (browser) => {
  const session = await openSession(browser, { width: 1708, height: 964 });
  try {
    const { page } = session;
    const targets = await targetsOf(page);
    const firstTargets = targets.join('|');
    const input0 = page.locator('input[data-index="0"]');
    const input1 = page.locator('input[data-index="1"]');

    await input0.fill(targets[0]);
    await input1.fill(flipLastDigit(targets[1]));
    assert.equal(await page.locator('#completedCount').textContent(), '001');
    assert.equal(await page.locator('#progressBar').getAttribute('aria-valuenow'), '1');

    await page.locator('#finishBtn').click();
    assert.equal(await page.locator('#confirmDialog').evaluate((dialog) => dialog.open), true);
    assert.equal(
      await page.locator('#confirmDescription').textContent(),
      '还有 99 个数字未完全答对。\n结束后将无法继续修改，确认交卷吗？',
    );
    await page.locator('#cancelFinish').click();
    assert.equal(await page.locator('#confirmDialog').evaluate((dialog) => dialog.open), false);
    assert.equal(await input0.isEnabled(), true);
    assert.equal(await page.locator('#resultDialog').evaluate((dialog) => dialog.open), false);

    await page.locator('#finishBtn').click();
    await page.locator('#confirmFinish').click();
    assert.equal(await page.locator('#confirmDialog').evaluate((dialog) => dialog.open), false);
    assert.equal(await page.locator('#resultDialog').evaluate((dialog) => dialog.open), true);
    assert.equal(await page.locator('#resultKicker').textContent(), '考试结束 · 已交卷');
    assert.equal(await page.locator('#scoreValue').textContent(), '1');
    assert.equal(await page.locator('#correctResult').textContent(), '1');
    assert.equal(await page.locator('#wrongResult').textContent(), '1');
    assert.equal(await page.locator('#unansweredResult').textContent(), '98');
    assert.equal(await page.locator('#accuracyText').textContent(), '1%');
    assert.equal(await page.locator('#resultSummary').textContent(), '先求准确，再逐步提速，下一次一定会更好。');

    const frozenSeconds = toSeconds(await page.locator('#timer').textContent());
    const usedSeconds = toSeconds(await page.locator('#timeUsed').textContent());
    assert.equal(frozenSeconds + usedSeconds, DURATION_SECONDS, '已用时间与提交时剩余时间之和应为 4 分钟');
    assert.equal(await page.locator('input[data-index]:disabled').count(), 100);

    await page.waitForTimeout(1100);
    assert.equal(toSeconds(await page.locator('#timer').textContent()), frozenSeconds, '交卷后倒计时应冻结');
    assert.equal(await page.locator('.number-row[data-index="0"]').getAttribute('data-state'), 'correct');
    assert.equal(await page.locator('.number-row[data-index="1"]').getAttribute('data-state'), 'error');
    assert.equal(await page.locator('.number-row[data-index="2"]').getAttribute('data-state'), 'empty');
    assert.equal(await page.locator('#finishBtn').textContent(), '重新测试');

    await page.locator('#reviewBtn').click();
    assert.equal(await page.locator('#resultDialog').evaluate((dialog) => dialog.open), false);
    assert.equal(await input0.isDisabled(), true);
    assert.equal(await page.locator('.input-shell.is-correct').first().locator('input').evaluate((input) => getComputedStyle(input).color), 'rgb(14, 118, 84)');
    assert.equal(await page.locator('.input-shell.is-error').first().locator('input').evaluate((input) => getComputedStyle(input).color), 'rgb(193, 15, 45)');

    await page.locator('#finishBtn').click();
    await page.waitForTimeout(130);
    assert.equal(await page.locator('.number-row').count(), 100);
    assert.equal(await page.locator('#completedCount').textContent(), '000');
    assert.notEqual((await targetsOf(page)).join('|'), firstTargets, '点击重新测试应生成新题');
    assert.equal(await page.locator('input[data-index]:disabled').count(), 0);
    assert.equal(await page.locator('input[data-index]').first().inputValue(), '');
    assert.equal(await activeInputIndex(page), 0, '开始新一轮后应聚焦第一题');
    assert.match(await page.locator('#timer').textContent(), /^(04:00|03:59)$/);
    assert.equal(await page.locator('#finishBtn').textContent(), '结束考试');

    const newTargets = await targetsOf(page);
    await page.locator('input[data-index]').evaluateAll((nodes, values) => {
      nodes.forEach((input, index) => {
        input.value = values[index];
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }, newTargets);
    assert.equal(await page.locator('#completedCount').textContent(), '100');
    assert.equal(await page.locator('#progressBar').getAttribute('aria-valuenow'), '100');
    assert.equal(await page.locator('#progressFill').evaluate((node) => node.style.width), '100%');

    await page.locator('#finishBtn').click();
    assert.equal(
      await page.locator('#confirmDescription').textContent(),
      '所有数字均已正确录入。确认结束本次考试吗？',
    );
    await page.locator('#confirmFinish').click();
    assert.equal(await page.locator('#scoreValue').textContent(), '100');
    assert.equal(await page.locator('#correctResult').textContent(), '100');
    assert.equal(await page.locator('#wrongResult').textContent(), '0');
    assert.equal(await page.locator('#unansweredResult').textContent(), '0');
    assert.equal(await page.locator('#accuracyText').textContent(), '100%');
    assert.equal(await page.locator('#resultSummary').textContent(), '全部答对，数字录入既准确又利落。');

    const allCorrectSignature = newTargets.join('|');
    await page.locator('#retryBtn').click();
    await page.waitForTimeout(130);
    assert.equal(await page.locator('#resultDialog').evaluate((dialog) => dialog.open), false);
    assert.notEqual((await targetsOf(page)).join('|'), allCorrectSignature);
    assert.equal(await page.locator('#completedCount').textContent(), '000');
    assert.equal(await page.locator('input[data-index]:disabled').count(), 0);
    assert.equal(await activeInputIndex(page), 0, '点击再测一次后应聚焦第一题');
    assertClean(session);
  } finally {
    await session.context.close();
  }
});

test('数字小键盘、常规键盘与 Enter 切题', async (browser) => {
  const session = await openSession(browser, { width: 1366, height: 768 });
  try {
    const { page } = session;
    const targets = await targetsOf(page);
    const rowState = async (index) => page.locator(`.number-row[data-index="${index}"]`).getAttribute('data-state');
    const active = () => activeInputIndex(page);

    await page.locator('input[data-index="0"]').click();
    for (const character of targets[0]) {
      await page.keyboard.press(character === '.' ? 'NumpadDecimal' : `Numpad${character}`);
    }
    assert.equal(await page.locator('input[data-index="0"]').inputValue(), targets[0]);
    assert.equal(await rowState(0), 'correct');
    assert.equal(await page.locator('#completedCount').textContent(), '001');
    await page.waitForTimeout(300);
    assert.equal(await active(), 0, '小键盘录完一个数字后不应自动跳到下一行');
    await page.keyboard.press('Enter');
    assert.equal(await active(), 1, '按 Enter 才进入下一行');

    await page.keyboard.type(targets[1].slice(0, -1));
    assert.equal(await page.locator('input[data-index="1"]').inputValue(), targets[1].slice(0, -1));
    assert.equal(await rowState(1), 'typing');
    await page.keyboard.press('Enter');
    assert.equal(await rowState(1), 'error', '按 Enter 离开未输完的内容时应标红');
    assert.equal(await active(), 2);
    assert.equal(await page.locator('#completedCount').textContent(), '001');

    await page.keyboard.type(targets[2]);
    assert.equal(await rowState(2), 'correct');
    assert.equal(await page.locator('#completedCount').textContent(), '002');
    await page.waitForTimeout(300);
    assert.equal(await active(), 2, '常规键盘输入正确后也不应自动跳行');
    await page.keyboard.press('Enter');
    assert.equal(await active(), 3);

    await page.keyboard.type(targets[3]);
    assert.equal(await rowState(3), 'correct');
    assert.equal(await page.locator('#completedCount').textContent(), '003');
    await page.waitForTimeout(300);
    assert.equal(await active(), 3);
    await page.keyboard.press('Enter');
    assert.equal(await active(), 4);
    assertClean(session);
  } finally {
    await session.context.close();
  }
});

test('禁止复制、剪切、粘贴、右键菜单和拖放', async (browser) => {
  const session = await openSession(browser, { width: 1366, height: 768, useClipboard: true });
  try {
    const { page } = session;
    const targets = await targetsOf(page);
    const input0 = page.locator('input[data-index="0"]');
    const sentinel = 'CLIPBOARD-SENTINEL-禁止覆盖';
    const readClipboard = () => page.evaluate(() => navigator.clipboard.readText());
    const toastVisible = () => page.locator('#antiCheatToast').evaluate((node) => node.classList.contains('is-visible'));

    await page.evaluate((text) => navigator.clipboard.writeText(text), sentinel);
    assert.equal(await readClipboard(), sentinel);

    assert.equal(
      await page.locator('.target-number').first().evaluate((node) => getComputedStyle(node).userSelect),
      'none',
      '页面文字应禁止选中',
    );
    assert.equal(
      await input0.evaluate((node) => getComputedStyle(node).userSelect),
      'text',
      '输入框内仍应允许选中文字进行编辑',
    );

    await page.evaluate(() => {
      const node = document.querySelector('.target-number');
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.keyboard.press('Control+c');
    assert.equal(await readClipboard(), sentinel, 'Ctrl+C 不应把题目数字写入剪贴板');
    assert.equal(await toastVisible(), true, '拦截复制后应显示防作弊提示');
    assert.equal(await input0.inputValue(), '');

    const prefix = targets[0].slice(0, -1);
    await input0.fill(prefix);
    await input0.evaluate((input) => input.select());
    await page.evaluate(() => document.execCommand('copy'));
    assert.equal(await readClipboard(), sentinel, '浏览器复制命令也不应写入剪贴板');
    assert.equal(await input0.inputValue(), prefix);

    await page.keyboard.press('Control+c');
    assert.equal(await readClipboard(), sentinel, '输入框内 Ctrl+C 也应被拦截');
    assert.equal(await input0.inputValue(), prefix);

    await page.keyboard.press('Control+x');
    assert.equal(await readClipboard(), sentinel, 'Ctrl+X 不应写入剪贴板');
    assert.equal(await input0.inputValue(), prefix, 'Ctrl+X 不应剪切掉已输入内容');
    assert.equal(await toastVisible(), true);

    await page.keyboard.press('Control+v');
    assert.equal(await input0.inputValue(), prefix, 'Ctrl+V 不应替换或追加输入内容');
    assert.equal(await readClipboard(), sentinel);

    await input0.fill('');
    await page.evaluate((text) => navigator.clipboard.writeText(text), targets[0]);
    await input0.focus();
    await page.keyboard.press('Control+v');
    assert.equal(await input0.inputValue(), '', '把题目数字放入剪贴板后按 Ctrl+V 也不应粘贴');
    assert.equal(await page.locator('.number-row[data-index="0"]').getAttribute('data-state'), 'empty');
    assert.equal(await page.locator('#completedCount').textContent(), '000');
    assert.equal(await readClipboard(), targets[0]);

    await page.evaluate(() => navigator.clipboard.writeText('123.45'));
    await input0.focus();
    await page.keyboard.press('Shift+Insert');
    assert.equal(await input0.inputValue(), '', 'Shift+Insert 不应粘贴');
    assert.equal(await readClipboard(), '123.45');
    assert.equal(await toastVisible(), true);

    await page.evaluate(() => {
      window.__contextPrevented = null;
      document.addEventListener('contextmenu', (event) => {
        window.__contextPrevented = event.defaultPrevented;
      });
    });
    await page.locator('.target-number').first().click({ button: 'right' });
    assert.equal(await page.evaluate(() => window.__contextPrevented), true, '右键菜单应被禁用');

    const dragResult = await page.evaluate(() => {
      const input = document.querySelector('input[data-index="0"]');
      const target = document.querySelector('.target-number');
      const data = new DataTransfer();
      data.setData('text/plain', '999.99');
      const dragstart = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data });
      const dragover = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data });
      const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data });
      const dragstartResult = target.dispatchEvent(dragstart);
      const dragoverResult = input.dispatchEvent(dragover);
      const dropResult = input.dispatchEvent(drop);
      const beforeinput = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertFromPaste',
        data: '999.99',
      });
      const beforeinputResult = input.dispatchEvent(beforeinput);
      return {
        dragstartResult,
        dragstartPrevented: dragstart.defaultPrevented,
        dragoverResult,
        dragoverPrevented: dragover.defaultPrevented,
        dropResult,
        dropPrevented: drop.defaultPrevented,
        beforeinputResult,
        beforeinputPrevented: beforeinput.defaultPrevented,
        value: input.value,
      };
    });
    assert.equal(dragResult.dragstartResult, false);
    assert.equal(dragResult.dragstartPrevented, true, '拖拽复制应被禁止');
    assert.equal(dragResult.dragoverResult, false);
    assert.equal(dragResult.dragoverPrevented, true, '应禁止把外部内容拖到输入区域');
    assert.equal(dragResult.dropResult, false);
    assert.equal(dragResult.dropPrevented, true, '拖放内容应被禁止');
    assert.equal(dragResult.beforeinputResult, false);
    assert.equal(dragResult.beforeinputPrevented, true, '粘贴 / 拖放类 beforeinput 应被取消');
    assert.equal(dragResult.value, '');

    await input0.focus();
    await page.keyboard.type(targets[0]);
    assert.equal(await input0.inputValue(), targets[0], '防作弊开启后，正常键盘输入不应受影响');
    assert.equal(await page.locator('.number-row[data-index="0"]').getAttribute('data-state'), 'correct');
    assert.equal(await page.locator('#completedCount').textContent(), '001');
    assertClean(session);
  } finally {
    await session.context.close();
  }
});

test('PC 端多视口布局与长数字适配', async (browser) => {
  const viewports = [
    { name: '全高清 1920', width: 1920, height: 1080 },
    { name: '宽屏 1708', width: 1708, height: 964 },
    { name: '桌面 1440', width: 1440, height: 900 },
    { name: '笔记本 1366', width: 1366, height: 768 },
    { name: '紧凑 1024', width: 1024, height: 768 },
    { name: '小桌面 960', width: 960, height: 768 },
  ];

  for (const viewport of viewports) {
    const session = await openSession(browser, viewport);
    try {
      const { page } = session;
      const layout = await page.evaluate(() => {
        const rect = (node) => {
          const box = node.getBoundingClientRect();
          return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
        };
        const rows = Array.from(document.querySelectorAll('.number-row'));
        const pairs = rows.map((row) => {
          const target = row.querySelector('.target-number');
          const input = row.querySelector('input');
          const cell = target.parentElement;
          const targetRect = target.getBoundingClientRect();
          const cellRect = cell.getBoundingClientRect();
          const inputRect = input.getBoundingClientRect();
          return {
            targetBeforeInput: targetRect.right < inputRect.left,
            targetOverflow: Math.max(0, cellRect.left - targetRect.left, targetRect.right - cellRect.right),
          };
        });
        const table = rect(document.querySelector('.table-card'));
        const side = rect(document.querySelector('.side-panel'));
        const heading = rect(document.querySelector('.exam-heading'));
        const metricNumbers = Array.from(document.querySelectorAll('.metric-number')).map((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return rect(range);
        });
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          documentWidth: document.documentElement.scrollWidth,
          documentHeight: document.documentElement.scrollHeight,
          bodyWidth: document.body.scrollWidth,
          table,
          side,
          heading,
          metricNumbers,
          pairs,
          tableScrollHeight: document.querySelector('.table-scroll').scrollHeight,
          tableScrollClientHeight: document.querySelector('.table-scroll').clientHeight,
        };
      });

      assert.ok(layout.documentWidth <= layout.innerWidth, `${viewport.name} 出现横向滚动：${layout.documentWidth} > ${layout.innerWidth}`);
      assert.ok(layout.bodyWidth <= layout.innerWidth, `${viewport.name} body 出现横向溢出`);
      assert.ok(layout.documentHeight <= layout.innerHeight + 1, `${viewport.name} 出现纵向页面滚动：${layout.documentHeight} > ${layout.innerHeight}`);
      assert.ok(layout.pairs.every((pair) => pair.targetBeforeInput), `${viewport.name} 数字应始终在输入框左侧`);
      assert.ok(layout.pairs.every((pair) => pair.targetOverflow <= 0.5), `${viewport.name} 存在被截断的目标数字`);
      assert.ok(layout.tableScrollHeight > layout.tableScrollClientHeight, `${viewport.name} 题目列表应在卡片内滚动`);
      assert.ok(layout.side.left >= layout.table.right, `${viewport.name} 状态栏应位于题目右侧`);
      assert.ok(layout.heading.top < layout.table.top, `${viewport.name} 标题应在题目上方`);
      assert.ok(
        layout.metricNumbers.length === 2 && layout.metricNumbers[0].right < layout.metricNumbers[1].left,
        `${viewport.name} 的完成情况与倒计时文字不应重叠`,
      );
      assert.equal(await page.locator('.guide-card').isVisible(), true, `${viewport.name} 应显示作答须知`);

      const targets = await targetsOf(page);
      const longIndex = targets.findIndex((value) => value.length === 11);
      assert.ok(longIndex >= 0, '应至少有一个 10 位数字');
      const longInput = page.locator(`input[data-index="${longIndex}"]`);
      await longInput.fill(targets[longIndex]);
      await page.waitForTimeout(40);

      const fit = await page.evaluate((index) => {
        const input = document.querySelector(`input[data-index="${index}"]`);
        const style = getComputedStyle(input);
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const letterSpacing = parseFloat(style.letterSpacing) || 0;
        const textWidth = context.measureText(input.value).width + Math.max(0, input.value.length - 1) * letterSpacing;
        const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
        return {
          textWidth,
          room: input.getBoundingClientRect().width - padding - borders,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          state: input.closest('.number-row').dataset.state,
        };
      }, longIndex);
      assert.equal(fit.state, 'correct');
      assert.ok(fit.textWidth <= fit.room + 0.5, `${viewport.name} 的 10 位数字输入后显示不全：${fit.textWidth.toFixed(1)} > ${fit.room.toFixed(1)}`);
      assert.ok(fit.scrollWidth <= fit.innerWidth, `${viewport.name} 输入长数字后出现横向滚动`);
      assertClean(session);
    } finally {
      await session.context.close();
    }
  }
});

(async () => {
  let browser;
  let failures = 0;
  try {
    browser = await chromium.launch({ executablePath: findChrome(), headless: true });
    for (const { name, run } of tests) {
      const startedAt = Date.now();
      try {
        await run(browser);
        console.log(`✓ ${name} (${Date.now() - startedAt} ms)`);
      } catch (error) {
        failures += 1;
        console.error(`✗ ${name}`);
        console.error(error && error.stack ? error.stack : error);
      }
    }
  } finally {
    if (browser) await browser.close();
  }

  if (failures > 0) {
    console.error(`\n${failures} 项测试未通过。`);
    process.exitCode = 1;
  } else {
    console.log(`\n全部 ${tests.length} 项端到端测试通过。`);
  }
})();
