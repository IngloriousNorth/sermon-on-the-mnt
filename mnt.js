(() => {
  const AUDIO_FILES = [
    "audio/prophesied.mp3",
    "audio/devils.mp3",
    "audio/works.mp3",
    "audio/faithful_in_few_things.mp3",
  ];

  const SLIDE_INTERVAL_MS = 2500;
  const TTS_RATE = 1.2;
  const IMAGE_TIMEOUT_MS = 3500;

  // Full-resolution Renaissance works (no /thumb/ URLs)
  const IMAGE_SOURCES = [
    {
      urls: [
        "https://commons.wikimedia.org/wiki/Special:FilePath/Raffaello_-_Transfiguration_-_Google_Art_Project.jpg",
        "https://upload.wikimedia.org/wikipedia/commons/5/51/Transfiguration_Raphael.jpg",
      ],
      caption: "The Transfiguration — Raphael",
    },
    {
      urls: [
        "https://commons.wikimedia.org/wiki/Special:FilePath/Leonardo_da_Vinci_-_The_Last_Supper_high_res.jpg",
      ],
      caption: "The Last Supper — Leonardo da Vinci",
    },
    {
      urls: [
        "https://commons.wikimedia.org/wiki/Special:FilePath/Fra_Angelico_-_The_Transfiguration_-_WGA00462.jpg",
      ],
      caption: "The Transfiguration — Fra Angelico",
    },
    {
      urls: [
        "https://commons.wikimedia.org/wiki/Special:FilePath/Giovanni_Bellini_-_Transfiguration_of_Christ_-_Google_Art_Project.jpg",
      ],
      caption: "Transfiguration of Christ — Giovanni Bellini",
    },
  ];

  const thing1Input = document.getElementById("thing1");
  const thing2Input = document.getElementById("thing2");
  const thing3Input = document.getElementById("thing3");
  const generateBtn = document.getElementById("generateBtn");
  const statusEl = document.getElementById("status");

  let isRunning = false;
  let activeRecorder = null;
  let audioCtx = null;
  let currentSource = null;
  let currentAudio = null;
  let rafId = null;
  let slideTimer = null;

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function getSevenTracks() {
    return [
      { id: 1, type: "audio", src: AUDIO_FILES[0], label: "prophesied.mp3" },
      { id: 2, type: "tts", text: thing1Input ? thing1Input.value.trim() : "", label: "Thing Jesus did 1" },
      { id: 3, type: "audio", src: AUDIO_FILES[1], label: "devils.mp3" },
      { id: 4, type: "tts", text: thing2Input ? thing2Input.value.trim() : "", label: "Thing Jesus did 2" },
      { id: 5, type: "audio", src: AUDIO_FILES[2], label: "works.mp3" },
      { id: 6, type: "tts", text: thing3Input ? thing3Input.value.trim() : "", label: "Thing Jesus did 3" },
      { id: 7, type: "audio", src: AUDIO_FILES[3], label: "faithful_in_few_things.mp3" },
    ];
  }

  function loadImageWithTimeout(item, timeoutMs = IMAGE_TIMEOUT_MS) {
    return new Promise((resolve) => {
      if (window.location.protocol === "file:") return resolve(null);
      const urls = item.urls || [];
      let i = 0;
      let settled = false;

      const img = new Image();
      img.crossOrigin = "anonymous";
      img.referrerPolicy = "no-referrer";

      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);

      const tryNext = () => {
        if (settled) return;
        if (i >= urls.length) return finish(null);
        img.src = urls[i++];
      };

      img.onload = () => finish(img);
      img.onerror = tryNext;
      tryNext();
    });
  }

  function startNonBlockingPictureLoad(pictures) {
    IMAGE_SOURCES.forEach((item, idx) => {
      loadImageWithTimeout(item).then((img) => {
        if (img && pictures[idx]) {
          pictures[idx].img = img;
        }
      });
    });
  }

  function drawFrame(ctx, w, h, picture, caption) {
    const grad = ctx.createRadialGradient(0, 0, 10, 0, 0, w * 0.85);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.25, "#fff4c2");
    grad.addColorStop(0.6, "#faf3e0");
    grad.addColorStop(1, "#ece1c4");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    if (picture && picture.img && picture.img.naturalWidth > 0) {
      try {
        ctx.save();
        ctx.filter = "brightness(1.12) contrast(0.96) saturate(1.05)";
        ctx.drawImage(picture.img, 0, 0, w, h);
        ctx.restore();
      } catch {
        // Ignore tainted image if CORS header is missing
      }
    }

    const sun = ctx.createRadialGradient(0, 0, 10, 0, 0, w * 0.72);
    sun.addColorStop(0, "rgba(255, 255, 245, 0.9)");
    sun.addColorStop(0.3, "rgba(255, 240, 185, 0.42)");
    sun.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    ctx.font = '48px "Aria", Georgia, serif';
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 12;
    ctx.textAlign = "left";
    ctx.fillText("Sermon on the Mnt", 32, 68);
    ctx.shadowBlur = 0;

    ctx.fillStyle = "rgba(255, 252, 244, 0.92)";
    ctx.fillRect(0, h - 68, w, 68);
    ctx.font = "26px Georgia, serif";
    ctx.fillStyle = "#3a2e1b";
    ctx.textAlign = "center";
    ctx.fillText(caption || "", w / 2, h - 25);
  }

  function loadArrayBuffer(src) {
    return new Promise((resolve) => {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", src, true);
        xhr.responseType = "arraybuffer";
        xhr.timeout = 4000;
        xhr.onload = () => {
          if (xhr.status === 200 || (xhr.status === 0 && xhr.response)) {
            resolve(xhr.response);
          } else {
            resolve(null);
          }
        };
        xhr.onerror = () => resolve(null);
        xhr.ontimeout = () => resolve(null);
        xhr.send();
      } catch {
        resolve(null);
      }
    });
  }

  async function decodeAllAudio(ctx) {
    const map = new Map();
    if (!ctx) return map;

    await Promise.all(
      AUDIO_FILES.map(async (src) => {
        const raw = await loadArrayBuffer(src);
        if (!raw) return;
        try {
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          map.set(src, decoded);
        } catch {
          // Fallback in playAudioTrack
        }
      })
    );
    return map;
  }

  function playAudioTrack(src, bufferMap, ctx, dest) {
    return new Promise((resolve) => {
      if (!isRunning) return resolve();

      const decoded = bufferMap && bufferMap.get(src);
      if (ctx && decoded) {
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        source.connect(ctx.destination);
        if (dest) source.connect(dest);
        currentSource = source;
        source.onended = () => {
          if (currentSource === source) currentSource = null;
          resolve();
        };
        try {
          source.start(0);
          return;
        } catch {
          currentSource = null;
        }
      }

      const audio = new Audio(src);
      currentAudio = audio;
      const done = () => {
        currentAudio = null;
        resolve();
      };
      audio.addEventListener("ended", done, { once: true });
      audio.addEventListener("error", done, { once: true });
      audio.play().catch(done);
    });
  }

  // Plays OS speechSynthesis for the user AND emits a brief Web Audio cue into
  // `dest` so the recorded WebM audio stream is never silent at TTS boundaries.
  function speakTrack(text, ctx, dest, onCaption) {
    return new Promise((resolve) => {
      if (!isRunning || !text) return resolve();
      if (onCaption) onCaption(text);

      if (ctx && dest) {
        try {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = 528;
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.04, ctx.currentTime + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
          osc.connect(gain);
          gain.connect(dest);
          osc.start();
          osc.stop(ctx.currentTime + 0.26);
        } catch {
          // Ignore
        }
      }

      if (!("speechSynthesis" in window)) return resolve();
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = TTS_RATE;
      utterance.onend = resolve;
      utterance.onerror = resolve;
      window.speechSynthesis.speak(utterance);
    });
  }

  function pickMimeType() {
    if (typeof MediaRecorder === "undefined") return "";
    const candidates = [
      "video/webm;codecs=vp8,opus",
      "video/webm;codecs=vp9,opus",
      "video/webm",
    ];
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  }

  function downloadBlob(blob, filename = "sermon-on-the-mnt.webm") {
    if (!blob || blob.size === 0) return false;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  }

  async function generateAndAutodownloadWebm() {
    if (isRunning) return;
    isRunning = true;
    if (generateBtn) generateBtn.disabled = true;

    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");

    const pictures = IMAGE_SOURCES.map((item) => ({ img: null, caption: item.caption }));
    startNonBlockingPictureLoad(pictures);

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = AudioContextClass ? new AudioContextClass() : null;
    if (audioCtx && audioCtx.state === "suspended") {
      await audioCtx.resume().catch(() => {});
    }
    const audioDest = audioCtx ? audioCtx.createMediaStreamDestination() : null;

    setStatus("Decoding MP3s...");
    const bufferMap = await decodeAllAudio(audioCtx);

    let slideIdx = 0;
    let currentCaption = pictures[0] ? pictures[0].caption : "Sermon on the Mnt";

    const videoStream = canvas.captureStream(30);
    const streamTracks = [...videoStream.getVideoTracks()];
    if (audioDest && window.location.protocol !== "file:") {
      streamTracks.push(...audioDest.stream.getAudioTracks());
    }

    const mimeType = pickMimeType();
    const chunks = [];
    activeRecorder = mimeType
      ? new MediaRecorder(new MediaStream(streamTracks), { mimeType })
      : new MediaRecorder(new MediaStream(streamTracks));

    activeRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const recorderStopped = new Promise((resolve) => {
      activeRecorder.onstop = () => {
        const finalType = activeRecorder.mimeType || mimeType || "video/webm";
        resolve(new Blob(chunks, { type: finalType }));
      };
    });

    const renderLoop = () => {
      if (!isRunning) return;
      drawFrame(ctx, canvas.width, canvas.height, pictures[slideIdx], currentCaption);
      rafId = requestAnimationFrame(renderLoop);
    };

    activeRecorder.start(200);
    slideTimer = setInterval(() => {
      slideIdx = (slideIdx + 1) % pictures.length;
      if (pictures[slideIdx]) currentCaption = pictures[slideIdx].caption;
    }, SLIDE_INTERVAL_MS);
    rafId = requestAnimationFrame(renderLoop);

    const tracks = getSevenTracks();
    for (const track of tracks) {
      if (!isRunning) break;
      setStatus(`Track ${track.id}/7: ${track.label}`);

      if (track.type === "audio") {
        await playAudioTrack(track.src, bufferMap, audioCtx, audioDest);
      } else if (track.text) {
        await speakTrack(track.text, audioCtx, audioDest, (spoken) => {
          currentCaption = spoken;
        });
      }
    }

    if (slideTimer) {
      clearInterval(slideTimer);
      slideTimer = null;
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    let blob = new Blob([], { type: "video/webm" });
    if (activeRecorder && activeRecorder.state !== "inactive") {
      try {
        activeRecorder.requestData();
        activeRecorder.stop();
        blob = await recorderStopped;
      } catch {
        // Ignore
      }
    }
    activeRecorder = null;

    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }

    isRunning = false;
    if (generateBtn) generateBtn.disabled = false;

    if (downloadBlob(blob, "sermon-on-the-mnt.webm")) {
      setStatus(`Autodownloaded sermon-on-the-mnt.webm (${blob.size} bytes).`);
    } else {
      setStatus("Could not generate WebM (serve over http://localhost and check audio/*.mp3).");
    }
  }

  if (generateBtn) {
    generateBtn.addEventListener("click", () => {
      generateAndAutodownloadWebm();
    });
  }
})();