(() => {
  const renderMode = new URLSearchParams(location.search).has("render");
  const scenes = [...document.querySelectorAll("[data-composition-src]")];
  const captions = document.querySelector("#captions-comp");
  const captionText = document.querySelector("#caption-text");

  const read = async (path) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`无法读取模板资源 ${path}`);
    return response;
  };

  async function loadComposition(host) {
    const markup = document.createElement("template");
    markup.innerHTML = await (await read(host.dataset.compositionSrc)).text();
    const fragment = markup.content.querySelector("template").content.cloneNode(true);
    const scripts = [...fragment.querySelectorAll("script")];
    scripts.forEach((node) => node.remove());
    host.append(fragment);
    for (const node of scripts) {
      const script = document.createElement("script");
      script.textContent = node.textContent;
      host.append(script);
    }
    if (!window.__timelines[host.dataset.compositionId]) throw new Error("模板镜头缺少动画时间线");
  }

  function waitForMedia(video, event) {
    return new Promise((resolve, reject) => {
      const done = (ok) => {
        clearTimeout(timer);
        video.removeEventListener(event, loaded);
        video.removeEventListener("error", failed);
        if (ok) resolve();
        else reject(new Error("无法解码演示视频，或视频定位超时"));
      };
      const loaded = () => done(true);
      const failed = () => done(false);
      const timer = setTimeout(failed, 10000);
      video.addEventListener(event, loaded, { once: true });
      video.addEventListener("error", failed, { once: true });
    });
  }

  window.prepareProductPromo = async (input) => {
    const { defaults, duration, fps } = await (await read("./slots.json")).json();
    const slots = input ?? defaults;
    for (const host of scenes) await loadComposition(host);
    document.querySelector("[data-promo-title]").textContent = slots.title;
    document.querySelector("[data-promo-ending]").textContent = slots.ending;
    captionText.textContent = slots.subtitle;

    const operation = document.querySelector(".promoOperation");
    const result = document.querySelector(".promoResult");
    await Promise.all([operation, result].map(async (video, index) => {
      const ready = waitForMedia(video, "loadeddata");
      video.src = index === 0 ? slots.operationPath : slots.resultPath;
      await ready;
      if (Number.isNaN(video.duration) || video.duration <= 0 || !video.videoWidth) {
        throw new Error("演示素材必须包含有效的视频画面");
      }
    }));
    await document.fonts.ready;
    await Promise.all([...document.images].map((image) => image.decode()));

    async function seekVideo(video, seconds) {
      const target = Math.max(0, Math.min(video.duration - 1 / fps, seconds));
      if (Math.abs(video.currentTime - target) < 0.003) return;
      const seeked = waitForMedia(video, "seeked");
      video.currentTime = target;
      await seeked;
    }

    window.renderFrame = async (time) => {
      const t = Math.min(duration - 0.001, Math.max(0, time));
      for (const host of [...scenes, captions]) {
        const local = t - Number(host.dataset.start);
        const visible = local >= 0 && local < Number(host.dataset.duration);
        host.style.visibility = visible ? "visible" : "hidden";
        if (visible) window.__timelines[host.dataset.compositionId].seek(local);
      }
      window.__timelines.main.seek(t);
      if (t >= 1.5 && t < 14) {
        const local = t - 1.5;
        captionText.textContent = local < 3.5 ? "导入素材，写下你的主题"
          : local < 8 ? slots.subtitle : "在时间线上调整，再导出成片";
        // The operation stays beneath the result until the 0.52s crossfade completes.
        await Promise.all([
          t < 7.62 ? seekVideo(operation, local) : undefined,
          t >= 7.1 ? seekVideo(result, t - 7.1) : undefined,
        ]);
      }
    };
    await window.renderFrame(0);
    return duration;
  };

  if (!renderMode) {
    const ready = window.prepareProductPromo();
    const scale = () => {
      document.body.style.transform = `scale(${Math.min(innerWidth / 1920, innerHeight / 1080)})`;
    };
    document.body.style.transformOrigin = "top left";
    scale();
    addEventListener("resize", scale);
    const audio = new Audio("./media/templateTrack.wav");
    audio.loop = true;
    audio.volume = 0.34;
    const begin = async () => {
      await ready;
      audio.currentTime = 0;
      await audio.play().catch(() => {});
      const start = performance.now();
      const tick = async (now) => {
        const time = (now - start) / 1000;
        await window.renderFrame(time);
        if (time < 20) requestAnimationFrame(tick);
        else {
          audio.pause();
          addEventListener("click", begin, { once: true });
        }
      };
      requestAnimationFrame(tick);
    };
    addEventListener("click", begin, { once: true });
  }
})();
