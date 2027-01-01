(() => {
  const AUDIO_FILES = [
    "audio/prophesied.mp3",
    "audio/devils.mp3",
    "audio/works.mp3",
    "audio/faithful_in_few_things.mp3",
  ];

  const LOCAL_BG_IMAGE = "images/christ-redeemer-lightning.jpg";
  const FALLBACK_BG_URLS = [
    "https://commons.wikimedia.org/wiki/Special:FilePath/Christ_the_Redeemer_-_Cristo_Redentor.jpg",
  ];
  const IMAGE_TIMEOUT_MS = 3500;
  const TTS_RATE = 1.2;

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

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function primeSpeechSynthesis() {
    if (!("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const warmup = new SpeechSynthesisUtterance(" ");
      warmup.volume = 0;
      warmup.rate = TTS_RATE;
      window.speechSynthesis.speak(warmup);
    } catch {
      // Ignore
    }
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

  function tryLoadImage(src, useCors, timeoutMs = IMAGE_TIMEOUT_MS) {
    return new Promise((resolve) => {
      let settled = false;
      const img = new Image();
      if (useCors) {
        img.crossOrigin = "anonymous";
        img.referrerPolicy = "no-referrer";
      }

      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);
      img.onload = () => finish(img);
      img.onerror = () => finish(null);
      img.src = src;
    });
  }

  async function loadBackgroundImage() {
    if (window.location.protocol === "file:") return null;

    const local = await tryLoadImage(LOCAL_BG_IMAGE, false);
    if (local) return local;

    for (const url of FALLBACK_BG_URLS) {
      const remote = await tryLoadImage(url, true);
      if (remote) return remote;
    }
    return null;
  }

  function drawLightningBolt(ctx, startX, startY, endX, endY, seed) {
    ctx.save();
    ctx.strokeStyle = "#fffbe0";
    ctx.shadowColor = "#ffd86b";
    ctx.shadowBlur = 32;
    ctx.lineWidth = 6;

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    const segments = 8;
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const jitter = Math.sin(seed * 23.1 + i * 7.7) * 48;
      const x = startX + (endX - startX) * t + jitter;
      const y = startY + (endY - startY) * t;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.restore();
  }

  function drawRedeemerSilhouette(ctx, cx, baseY) {
    ctx.save();
    ctx.fillStyle = "#1a1815";
    ctx.beginPath();
    ctx.moveTo(cx - 280, baseY);
    ctx.quadraticCurveTo(cx, baseY - 110, cx + 280, baseY);
    ctx.lineTo(cx + 280, baseY + 150);
    ctx.lineTo(cx - 280, baseY + 150);
    ctx.closePath();
    ctx.fill();

    ctx.fillRect(cx - 22, baseY - 255, 44, 200);
    ctx.fillRect(cx - 175, baseY - 220, 350, 26);
    ctx.beginPath();
    ctx.arc(cx, baseY - 280, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawFrame(ctx, w, h, bgImg, caption, nowMs) {
    const strikeCycle = nowMs % 1800;
    const isStriking = strikeCycle < 240;
    const flash = isStriking ? 0.35 : 0;

    if (bgImg && bgImg.naturalWidth > 0) {
      try {
        ctx.save();
        ctx.filter = isStriking
          ? "brightness(1.35) contrast(1.12) saturate(0.85)"
          : "brightness(0.82) contrast(1.08) saturate(0.95)";
        const scale = Math.max(w / bgImg.naturalWidth, h / bgImg.naturalHeight);
        const dw = bgImg.naturalWidth * scale;
        const dh = bgImg.naturalHeight * scale;
        ctx.drawImage(bgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
        ctx.restore();
      } catch {
        bgImg = null;
      }
    }

    if (!bgImg) {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#171d29");
      sky.addColorStop(0.55, "#364054");
      sky.addColorStop(1, "#d8ccb4");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      drawRedeemerSilhouette(ctx, w * 0.54, h - 95);
    }

    if (isStriking) {
      const boltSeed = Math.floor(nowMs / 1800);
      drawLightningBolt(ctx, w * 0.2, 0, w * 0.54, h * 0.34, boltSeed);
      drawLightningBolt(ctx, w * 0.78, 0, w * 0.54, h * 0.34, boltSeed + 3);
    }

    // Top-left Transfiguration sunlight + strike glow
    const sun = ctx.createRadialGradient(0, 0, 10, 0, 0, w * 0.72);
    sun.addColorStop(0, `rgba(255, 255, 245, ${0.8 + flash})`);
    sun.addColorStop(0.32, "rgba(255, 240, 185, 0.34)");
    sun.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    // White Aria title over top-left
    ctx.font = '48px "Aria", Georgia, serif';
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 12;
    ctx.textAlign = "left";
    ctx.fillText("Sermon on the Mnt", 32, 68);
    ctx.shadowBlur = 0;

    // Caption bar
    ctx.fillStyle = "rgba(255, 252, 244, 0.92)";
    ctx.fillRect(0, h - 68, w, 68);
    ctx.font = "26px Georgia, serif";
    ctx.fillStyle = "#3a2e1b";
    ctx.textAlign = "center";
    ctx.fillText(caption || "", w / 2, h - 25);
  }

  async function fetchArrayBuffer(src) {
    try {
      const res = await fetch(src, { cache: "no-store" });
      if (!res.ok) return null;
      return await res.arrayBuffer();
    } catch {
      return null;
    }
  }

  async function pickLocalAudioFiles() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "audio/*";
      input.multiple = true;
      input.onchange = () => resolve(Array.from(input.files || []));
      input.click();
    });
  }

  async function decodeAllAudio(ctx) {
    const map = new Map();
    const missing = [];
    if (!ctx) return { map, missing: [...AUDIO_FILES] };

    if (window.location.protocol === "file:") {
      setStatus("file:// detected — select the 4 MP3 files to include them in the WebM.");
      const files = await pickLocalAudioFiles();
      const byName = new Map(files.map((f) => [f.name, f]));

      for (const src of AUDIO_FILES) {
        const name = src.split("/").pop();
        const file = byName.get(name);
        if (!file) {
          missing.push(src);
          continue;
        }
        try {
          const raw = await file.arrayBuffer();
          const decoded = await ctx.decodeAudioData(raw);
          map.set(src, decoded);
        } catch {
          missing.push(src);
        }
      }
      return { map, missing };
    }

    await Promise.all(
      AUDIO_FILES.map(async (src) => {
        const raw = await fetchArrayBuffer(src);
        if (!raw) {
          missing.push(src);
          return;
        }
        try {
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          map.set(src, decoded);
        } catch {
          missing.push(src);
        }
      })
    );
    return { map, missing };
  }

  function playCueTone(ctx, dest, freq = 440, duration = 0.25) {
    if (!ctx || !dest) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(dest);
      osc.start();
      osc.stop(ctx.currentTime + duration + 0.02);
    } catch {
      // Ignore
    }
  }

  function playAudioTrack(src, bufferMap, ctx, dest) {
    return new Promise((resolve) => {
      if (!isRunning) return resolve();

      const decoded = bufferMap && bufferMap.get(src);
      if (ctx && decoded && dest) {
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        source.connect(ctx.destination);
        source.connect(dest);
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

      playCueTone(ctx, dest, 330, 0.35);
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

  function speakTrack(text, ctx, dest, onCaption) {
    return new Promise((resolve) => {
      if (!isRunning || !text) return resolve();
      const cleaned = text.trim();
      if (!cleaned) return resolve();

      if (onCaption) onCaption(cleaned);
      setStatus(`Speaking: "${cleaned}"`);
      playCueTone(ctx, dest, 528, 0.25);

      if (!("speechSynthesis" in window)) {
        setTimeout(resolve, Math.max(1200, cleaned.length * 70));
        return;
      }

      let settled = false;
      const estimatedMs = Math.min(12000, Math.max(1800, (cleaned.length * 75) / TTS_RATE));

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(fallbackTimer);
        resolve();
      };

      const fallbackTimer = setTimeout(finish, estimatedMs);

      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(cleaned);
        utterance.rate = TTS_RATE;
        utterance.onend = finish;
        utterance.onerror = finish;
        window.speechSynthesis.speak(utterance);
      } catch {
        finish();
      }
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

    setStatus("Loading Christ the Redeemer background & audio...");
    const bgImg = await loadBackgroundImage();

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = AudioContextClass ? new AudioContextClass() : null;
    if (audioCtx && audioCtx.state === "suspended") {
      await audioCtx.resume().catch(() => {});
    }
    const audioDest = audioCtx ? audioCtx.createMediaStreamDestination() : null;

    let keepAliveOsc = null;
    if (audioCtx && audioDest) {
      keepAliveOsc = audioCtx.createOscillator();
      const keepAliveGain = audioCtx.createGain();
      keepAliveGain.gain.value = 0.00001;
      keepAliveOsc.connect(keepAliveGain);
      keepAliveGain.connect(audioDest);
      keepAliveOsc.start();
    }

    const { map: bufferMap, missing } = await decodeAllAudio(audioCtx);

    let currentCaption = "Christ the Redeemer — Rio de Janeiro";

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

    const renderLoop = (nowMs) => {
      if (!isRunning) return;
      drawFrame(ctx, canvas.width, canvas.height, bgImg, currentCaption, nowMs);
      rafId = requestAnimationFrame(renderLoop);
    };

    activeRecorder.start(200);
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

    if (keepAliveOsc) {
      try { keepAliveOsc.stop(); } catch {}
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }

    isRunning = false;
    if (generateBtn) generateBtn.disabled = false;

    const missingNote = missing.length ? ` (failed to decode: ${missing.join(", ")})` : "";
    if (downloadBlob(blob, "sermon-on-the-mnt.webm")) {
      setStatus(`Autodownloaded sermon-on-the-mnt.webm (${blob.size} bytes)${missingNote}.`);
    } else {
      setStatus(`Could not generate WebM${missingNote}.`);
    }
  }

  if (generateBtn) {
    generateBtn.addEventListener("click", () => {
      primeSpeechSynthesis();
      generateAndAutodownloadWebm();
    });
  }
})();