# ctest · 前端测试网页合集

本仓库包含三个纯前端、可离线运行的测试 / 练习网页，均为原生 HTML、CSS、JavaScript，无后端依赖。

| 目录 | 页面 | 简介 |
| --- | --- | --- |
| [typing-practice](typing-practice/) | [index.html](typing-practice/index.html) | 打字速度测试练习：限时 1 / 2 / 3 / 5 / 10 分钟，逐行输入，统计字/分钟（CPM） |
| [numpad-test](numpad-test/) | [index.html](numpad-test/index.html) | 小键盘数字录入测试：4 分钟 100 题随机出题，实时判错、自动交卷；详见 [README](numpad-test/README.md) |
| [retail-wealth-exam](retail-wealth-exam/) | [index.html](retail-wealth-exam/index.html) | 零售财富运营资格考试模拟：随机组卷 45 题 / 30 分钟，内置题库，交卷后可回看原卷；详见 [README](retail-wealth-exam/README.md) |

## 在线访问

已通过 GitHub Pages 发布，直接打开即可使用：

| 页面 | 在线地址 |
| --- | --- |
| 入口首页 | <https://imkangkang.github.io/ctest/> |
| 打字速度测试 | <https://imkangkang.github.io/ctest/typing-practice/> |
| 小键盘数字录入测试 | <https://imkangkang.github.io/ctest/numpad-test/> |
| 零售财富运营资格考试 | <https://imkangkang.github.io/ctest/retail-wealth-exam/> |

GitHub 仓库：<https://github.com/imkangkang/ctest> · CNB 仓库：<https://cnb.cool/cmbcat/ctest>

## 打开方式

- **直接使用**：双击各目录下的 `index.html` 即可离线运行，无需安装或构建。
- **本地服务器（可选）**：在本仓库根目录执行 `python -m http.server 8080`，然后访问 `http://localhost:8080/typing-practice/`、`http://localhost:8080/numpad-test/` 或 `http://localhost:8080/retail-wealth-exam/`。
- 建议使用 Chrome / Edge 等桌面浏览器。

## 目录结构

```text
.
├── index.html            # 入口首页（GitHub Pages 站点根）
├── typing-practice/
│   └── index.html
├── numpad-test/
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   ├── fonts/
│   └── tests/
└── retail-wealth-exam/
    ├── index.html
    ├── app.js
    ├── questions.js
    ├── styles.css
    ├── fonts/
    ├── docs/
    └── tools/
```

## 说明

- 三个页面均不加载外部网络字体、脚本、图片或接口，题库与字体都已随仓库内置。
- `numpad-test` 的自动化测试为可选项，需要 Node.js 与 Playwright：在该目录执行 `pnpm install` 后再执行 `pnpm test`；页面本身无需任何安装。
