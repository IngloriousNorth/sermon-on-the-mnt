(() => {
  const AUDIO_FILES = [
    "audio/prophesied.mp3",
    "audio/devils.mp3",
    "audio/works.mp3",
    "audio/faithful_in_few_things.mp3",
  ];

  const SLIDE_INTERVAL_MS = 650;
  const TTS_RATE = 1.2;

  const LOCAL_IMAGES = [
    { src: "images/sermon.jpg", caption: "The Sermon on the Mount" },
    { src: "images/gethsemane.jpg", caption: "Christ in Gethsemane" },
    { src: "images/healing.jpg", caption: "Healing the Sick" },
    { src: "images/consoling.jpg", caption: "Christ Consoling" },
  ];

  const JESUS_IMAGES = [
    {
      urls: [
        "https://upload.wikimedia.org/wikipedia/commons/5/51/Transfiguration_Raphael.jpg",
        "https://upload.wikimedia.org/wikipedia/commons/3/3e/Carl_Bloch_-_The_Sermon_on_the_Mount.jpg",
      ],
      metQuery: "Transfiguration Christ",
      caption: "The Transfiguration — Raphael",
    },
    {
      urls: [
        "https://images.metmuseum.org/CRDImages/ep/original/DP-19433-001.jpg",
        "https://upload.wikimedia.org/wikipedia/commons/8/88/Heinrich_Hofmann_-_Christ_in_Gethsemane.jpg",
      ],
      metQuery: "Christ",
      caption: "Christ in Gethsemane",
    },
    {
      urls: [
        "https://images.metmuseum.org/CRDImages/rl/original/sf-rlc-1975-1-2475.JPG",
        "https://upload.wikimedia.org/wikipedia/commons/4/4a/Carl_Bloch_-_Jesus_Healing_the_Sick_at_Bethesda.jpg",
      ],
      metQuery: "Sermon on the Mount",
      caption: "Healing & Ministry",
    },
    {
      urls: [
        "https://upload.wikimedia.org/wikipedia/commons/4/4f/Johannes_%28Jan%29_Vermeer_-_Christ_in_the_House_of_Martha_and_Mary_-_Google_Art_Project.jpg",
        "https://upload.wikimedia.org/wikipedia/commons/5/59/Christ_and_the_Rich_Young_Ruler_by_Heinrich_Hofmann.jpg",
      ],
      metQuery: "Christ Martha Mary",
      caption: "Christ in the House of Martha and Mary",
    },
  ];

  const thing1Input = document.getElementById("thing1");
  const thing2Input = document.getElementById("thing2");
  const thing3Input = document.getElementById("thing3");
  const setupPanel = document.getElementById("setupPanel");
  const slideshowPanel = document.getElementById("slideshowPanel");
  const startBtn = document.getElementById("startBtn");
  const stopBtn = document.getElementById("stopBtn");
  const loopBtn = document.getElementById("loopBtn");
  const downloadWebmBtn = document.getElementById("downloadWebmBtn");
  const statusEl = document.getElementById("status");
  const slideshowEl = document.getElementById("slideshow");
  const captionEl = document.getElementById("caption");

  let isPlaying = false;
  let loopEnabled = true;
  let currentAudio = null;
  let slideTimer = null;
  let currentSlide = 0;
  let slideElements = [];
  let slideCaptions = [];

  // Recording state
  let recorder = null;
  let recordedChunks = [];
  let recordCanvas = null;
  let recordCtx = null;
  let recordDrawTimer = null;
  let audioCtx = null;
  let audioDest = null;

  function makeFallbackDataUrl(title, subtitle) {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");

    const grad = ctx.createRadialGradient(0, 0, 20, 0, 0, 1280);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.22, "#fff5c8");
    grad.addColorStop(0.55, "#faf3e0");
    grad.addColorStop(1, "#ece1c4");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1280, 720);

    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 240, 0.45)";
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(1280, i * 160);
      ctx.lineTo(1280, i * 160 + 55);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.strokeStyle = "rgba(184, 142, 54, 0.45)";
    ctx.lineWidth = 4;
    ctx.strokeRect(36, 36, 1208, 648);

    ctx.fillStyle = "#5b4214";
    ctx.textAlign = "center";
    ctx.font = "bold 46px Georgia, serif";
    ctx.fillText(title, 640, 330);

    ctx.fillStyle = "#7a643b";
    ctx.font = "26px Georgia, serif";
    ctx.fillText(subtitle, 640, 395);

    return canvas.toDataURL("image/png");
  }

  async function fetchMetOriginalImage(query) {
    try {
      const res = await fetch(
        `https://collectionapi.metmuseum.org/public/collection/v1/search?hasImages=true&q=${encodeURIComponent(query)}`
      );
      if (!res.ok) return null;
      const data = await res.json();
      const id = data.objectIDs && data.objectIDs[0];
      if (!id) return null;

      const objRes = await fetch(
        `https://collectionapi.metmuseum.org/public/collection/v1/objects/${id}`
      );
      if (!objRes.ok) return null;
      const obj = await objRes.json();
      return obj.primaryImage || null;
    } catch {
      return null;
    }
  }

  function loadImageWithFallback(img, item, localSrc) {
    const candidates = [
      ...(localSrc ? [localSrc] : []),
      ...(item.urls || []),
    ];
    let attempt = 0;
    let triedMetApi = false;
    const fallbackUrl = makeFallbackDataUrl(item.caption, "Transfiguration Light Fallback");

    img.referrerPolicy = "no-referrer";

    async function tryNext() {
      if (attempt < candidates.length) {
        img.src = candidates[attempt++];
        return;
      }
      if (!triedMetApi && item.metQuery) {
        triedMetApi = true;
        const metUrl = await fetchMetOriginalImage(item.metQuery);
        if (metUrl) {
          img.src = metUrl;
          return;
        }
      }
      img.onerror = null;
      img.src = fallbackUrl;
    }

    img.onerror = tryNext;
    tryNext();
  }

  function buildSlides() {
    slideshowEl.querySelectorAll("img").forEach((el) => el.remove());
    slideElements = [];
    slideCaptions = [];

    JESUS_IMAGES.forEach((item, idx) => {
      const img = document.createElement("img");
      img.alt = item.caption;
      if (idx === 0) img.classList.add("active");
      slideshowEl.appendChild(img);

      const localSrc = LOCAL_IMAGES[idx] ? LOCAL_IMAGES[idx].src : null;
      loadImageWithFallback(img, item, localSrc);

      slideElements.push(img);
      slideCaptions.push(item.caption);
    });
  }

  buildSlides();

  function setStatus(text) {
    statusEl.textContent = text;
  }

  async function enterFullscreenSlideshow() {
    setupPanel.style.display = "none";
    slideshowPanel.classList.add("fullscreen");
    if (slideshowPanel.requestFullscreen && !document.fullscreenElement) {
      try {
        await slideshowPanel.requestFullscreen();
      } catch {
        // Fixed fullscreen overlay still covers the viewport
      }
    }
  }

  async function exitFullscreenSlideshow() {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore
      }
    }
    slideshowPanel.classList.remove("fullscreen");
    setupPanel.style.display = "block";
  }

  function showSlide(index, overrideCaption) {
    slideElements.forEach((img, i) => {
      img.classList.toggle("active", i === index);
    });
    captionEl.textContent = overrideCaption || slideCaptions[index] || "Sermon on the Mnt";
  }

  function startSlideshow() {
    stopSlideshow();
    showSlide(currentSlide);
    slideTimer = setInterval(() => {
      currentSlide = (currentSlide + 1) % slideElements.length;
      showSlide(currentSlide);
    }, SLIDE_INTERVAL_MS);
  }

  function stopSlideshow() {
    if (slideTimer) {
      clearInterval(slideTimer);
      slideTimer = null;
    }
  }

  function drawFrameToRecordCanvas() {
    if (!recordCtx || !recordCanvas) return;
    const w = recordCanvas.width;
    const h = recordCanvas.height;

    recordCtx.fillStyle = "#fffdf7";
    recordCtx.fillRect(0, 0, w, h);

    const activeImg = slideElements[currentSlide];
    if (activeImg && activeImg.complete && activeImg.naturalWidth > 0) {
      try {
        recordCtx.drawImage(activeImg, 0, 0, w, h);
      } catch {
        // Ignore tainted external images during recording
      }
    }

    const sun = recordCtx.createRadialGradient(0, 0, 10, 0, 0, w * 0.7);
    sun.addColorStop(0, "rgba(255, 255, 245, 0.9)");
    sun.addColorStop(0.3, "rgba(255, 240, 185, 0.4)");
    sun.addColorStop(1, "rgba(255, 255, 255, 0)");
    recordCtx.fillStyle = sun;
    recordCtx.fillRect(0, 0, w, h);

    recordCtx.font = "44px Georgia, serif";
    recordCtx.fillStyle = "#ffffff";
    recordCtx.shadowColor = "rgba(0,0,0,0.45)";
    recordCtx.shadowBlur = 12;
    recordCtx.fillText("Sermon on the Mnt", 32, 66);
    recordCtx.shadowBlur = 0;

    recordCtx.fillStyle = "rgba(255, 252, 244, 0.92)";
    recordCtx.fillRect(0, h - 68, w, 68);
    recordCtx.font = "26px Georgia, serif";
    recordCtx.fillStyle = "#3a2e1b";
    recordCtx.textAlign = "center";
    recordCtx.fillText(captionEl.textContent || "", w / 2, h - 25);
    recordCtx.textAlign = "start";
  }

  function startRecording() {
    if (typeof MediaRecorder === "undefined") return;

    recordCanvas = document.createElement("canvas");
    recordCanvas.width = 1280;
    recordCanvas.height = 720;
    recordCtx = recordCanvas.getContext("2d");

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = AudioContextClass ? new AudioContextClass() : null;
    audioDest = audioCtx ? audioCtx.createMediaStreamDestination() : null;

    const tracks = [...recordCanvas.captureStream(30).getVideoTracks()];
    if (audioDest) {
      tracks.push(...audioDest.stream.getAudioTracks());
    }
    const stream = new MediaStream(tracks);

    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : "video/webm";

    recordedChunks = [];
    recorder = new MediaRecorder(stream, { mimeType });
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };
    recorder.start(250);

    drawFrameToRecordCanvas();
    recordDrawTimer = setInterval(drawFrameToRecordCanvas, 100);
  }

  function stopRecordingAndDownload() {
    return new Promise((resolve) => {
      if (recordDrawTimer) {
        clearInterval(recordDrawTimer);
        recordDrawTimer = null;
      }
      if (!recorder || recorder.state === "inactive") {
        recorder = null;
        return resolve();
      }
      recorder.onstop = () => {
        const blob = new Blob(recordedChunks, { type: "video/webm" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "sermon-on-the-mnt.webm";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);

        recorder = null;
        recordedChunks = [];
        if (audioCtx) {
          audioCtx.close().catch(() => {});
          audioCtx = null;
          audioDest = null;
        }
        resolve();
      };
      recorder.stop();
    });
  }

  function playAudio(src) {
    return new Promise((resolve) => {
      if (!isPlaying) return resolve();
      const audio = new Audio(src);
      audio.crossOrigin = "anonymous";
      currentAudio = audio;
      setStatus(`Playing ${src}...`);

      if (audioCtx && audioDest) {
        try {
          if (audioCtx.state === "suspended") audioCtx.resume();
          const source = audioCtx.createMediaElementSource(audio);
          source.connect(audioDest);
          source.connect(audioCtx.destination);
        } catch {
          // Fallback to normal element playback
        }
      }

      const done = () => {
        currentAudio = null;
        resolve();
      };

      audio.addEventListener("ended", done, { once: true });
      audio.addEventListener("error", done, { once: true });

      audio.play().catch(done);
    });
  }

  function speakText(text) {
    return new Promise((resolve) => {
      const cleaned = text.trim();
      if (!isPlaying || !cleaned || !("speechSynthesis" in window)) {
        return resolve();
      }
      setStatus(`Speaking: "${cleaned}"`);
      captionEl.textContent = cleaned;
      drawFrameToRecordCanvas();

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleaned);
      utterance.rate = TTS_RATE;
      utterance.onend = resolve;
      utterance.onerror = resolve;
      window.speechSynthesis.speak(utterance);
    });
  }

  async function runSequence({ recordOnce = false } = {}) {
    isPlaying = true;
    await enterFullscreenSlideshow();
    if (recordOnce) startRecording();
    startSlideshow();

    do {
      const things = [
        thing1Input.value,
        thing2Input.value,
        thing3Input.value,
      ];

      for (let i = 0; i < 3; i++) {
        if (!isPlaying) break;
        await playAudio(AUDIO_FILES[i]);
        if (!isPlaying) break;
        await speakText(things[i]);
      }

      if (!isPlaying) break;
      await playAudio(AUDIO_FILES[3]);
    } while (isPlaying && loopEnabled && !recordOnce);

    if (recordOnce) {
      isPlaying = false;
      stopSlideshow();
      setStatus("Saving sermon-on-the-mnt.webm...");
      await stopRecordingAndDownload();
      await exitFullscreenSlideshow();
      setStatus("Downloaded sermon-on-the-mnt.webm");
      return;
    }

    if (isPlaying) {
      await stopAll();
      setStatus("Finished playing Sermon on the Mnt.");
    }
  }

  async function stopAll() {
    isPlaying = false;
    stopSlideshow();
    if (recordDrawTimer) {
      clearInterval(recordDrawTimer);
      recordDrawTimer = null;
    }
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch {}
    }
    recorder = null;
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.currentTime = 0;
      currentAudio = null;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    await exitFullscreenSlideshow();
    setStatus("Stopped.");
  }

  startBtn.addEventListener("click", async () => {
    await stopAll();
    runSequence({ recordOnce: false });
  });

  stopBtn.addEventListener("click", () => {
    stopAll();
  });

  loopBtn.addEventListener("click", () => {
    loopEnabled = !loopEnabled;
    loopBtn.textContent = `Loop: ${loopEnabled ? "ON" : "OFF"}`;
  });

  downloadWebmBtn.addEventListener("click", async () => {
    if (recorder && recorder.state === "recording") {
      isPlaying = false;
      stopSlideshow();
      if (currentAudio) {
        currentAudio.pause();
        currentAudio = null;
      }
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      await stopRecordingAndDownload();
      await exitFullscreenSlideshow();
      setStatus("Downloaded sermon-on-the-mnt.webm");
      return;
    }

    await stopAll();
    runSequence({ recordOnce: true });
  });
})();