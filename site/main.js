/**
 * 全站只有两处交互：复制给 Agent 的话、技能横滑的键盘与滚轮支持。
 * 其余全部由 CSS 完成，脚本失败也不影响阅读。
 */
(function () {
  "use strict";

  /* ---------- 复制给 Agent ---------- */
  var copyBtn = document.getElementById("copyPrompt");
  var promptText = document.getElementById("agentPrompt");

  if (copyBtn && promptText) {
    var label = copyBtn.textContent;
    var raw = promptText.textContent.trim();

    var reset = function () {
      copyBtn.textContent = label;
      copyBtn.classList.remove("done");
    };

    var markDone = function () {
      copyBtn.textContent = "已复制";
      copyBtn.classList.add("done");
      window.setTimeout(reset, 1800);
    };

    // 剪贴板不可用时退化为选中文本，用户仍能手动复制
    var selectText = function () {
      var range = document.createRange();
      range.selectNodeContents(promptText);
      var selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    };

    copyBtn.addEventListener("click", function () {
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(raw).then(markDone, function () {
          selectText();
        });
        return;
      }
      selectText();
    });
  }

  /* ---------- 技能横滑 ---------- */
  var carousel = document.querySelector(".carousel");
  if (!carousel) return;

  // 触控板横向滚动在多数浏览器已原生支持；这里补三件事：
  // 1) 竖滚轮在横滑区里转为横滑，避免整页跳走
  // 2) 左右方向键逐张切换
  // 3) 首页第一张卡与正文左缘对齐
  carousel.addEventListener(
    "wheel",
    function (event) {
      if (event.deltaX !== 0) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      var max = carousel.scrollWidth - carousel.clientWidth;
      if (max <= 0) return;
      var atStart = carousel.scrollLeft <= 0 && event.deltaY < 0;
      var atEnd = carousel.scrollLeft >= max - 1 && event.deltaY > 0;
      if (atStart || atEnd) return;
      event.preventDefault();
      carousel.scrollLeft += event.deltaY;
    },
    { passive: false }
  );

  carousel.addEventListener("keydown", function (event) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    var card = carousel.querySelector(".skill");
    if (!card) return;
    var step = card.getBoundingClientRect().width + 16;
    event.preventDefault();
    carousel.scrollLeft += event.key === "ArrowRight" ? step : -step;
  });

  carousel.setAttribute("tabindex", "0");
})();