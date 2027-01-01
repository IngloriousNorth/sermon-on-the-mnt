(() => {
  const AUDIO_FILES = [
    "audio/prophesied.mp3",
    "audio/devils.mp3",
    "audio/works.mp3",
    "audio/faithful_in_few_things.mp3",
  ];

  const FALLBACK_AUDIO_DURATION_MS = 4000;
  const TTS_RATE = 1.15;
  const MALE_VOICE_HINTS = [
    "daniel", "david", "mark", "guy", "alex", "fred",
    "arthur", "george", "ryan", "aaron", "jorge", "male",
  ];

  // Background image (place jesus-bg.jpg next to this file)
  const BG_IMAGE_SRC = "jesus-bg.jpg";

  const thing1Input = document.getElementById("thing1");
  const thing2Input = document.getElementById("thing2");
  const thing3Input = document.getElementById("thing3");
  const mntSermonBtn = document.getElementById("mntSermonBtn") || document.getElementById("generateBtn");
  const loopToggleBtn = document.getElementById("loopToggleBtn");
  const statusEl = document.getElementById("status");
  const webmPreview = document.getElementById("webmPreview");

  let isPlaying = false;
  let isBuffering = false;
  let loopEnabled = false;
  let runToken = 0;
  let currentBufferSource = null;
  let cachedMaleVoice = null;
  let trackTimer = null;

  // Square (1:1) WebM recording state
  const CANVAS_SIZE = 1080;
  let audioCtx = null;
  let audioDest = null;          // MediaStreamDestination → recorder
  let monitorGain = null;        // also feeds speakers so user hears what is recorded
  let keepAliveOsc = null;
  let activeRecorder = null;
  let recorderStoppedPromise = null;
  let recordedChunks = null;
  let recordedMimeType = "video/webm";
  let recordCanvas = null;
  let recordCtx = null;
  let rafId = null;
  let currentCaption = "Sermon on the Mount";
  let previewObjectUrl = null;
  let bgImage = null;
  let bgImageReady = false;

  // Preload the smiling Jesus background
  (function loadBg() {
    const img = new Image();
    img.onload = () => {
      bgImage = img;
      bgImageReady = true;
    };
    img.onerror = () => {
      bgImage = null;
      bgImageReady = false;
      console.warn("Could not load jesus-bg.jpg — falling back to painted sky.");
    };
    img.src = BG_IMAGE_SRC;
  })();

  // Hide the video element until a finished WebM is ready and buffered
  if (webmPreview) {
    webmPreview.style.opacity = "0";
    webmPreview.style.transition = "opacity 0.9s ease";
    webmPreview.style.display = "none";
    webmPreview.muted = true;
    webmPreview.volume = 1.0;
  }

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function pickMaleVoice() {
    if (!("speechSynthesis" in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    const englishVoices = voices.filter((v) => /^en(-|_|$)/i.test(v.lang));
    const pool = englishVoices.length ? englishVoices : voices;
    for (const hint of MALE_VOICE_HINTS) {
      const match = pool.find((v) => v.name.toLowerCase().includes(hint));
      if (match) return match;
    }
    return pool[0] || null;
  }

  function ensureVoicesReady() {
    if (!("speechSynthesis" in window)) return Promise.resolve(null);
    cachedMaleVoice = pickMaleVoice();
    if (cachedMaleVoice) return Promise.resolve(cachedMaleVoice);
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        cachedMaleVoice = pickMaleVoice();
        resolve(cachedMaleVoice);
      };
      window.speechSynthesis.addEventListener("voiceschanged", finish, { once: true });
      setTimeout(finish, 800);
    });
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

  // Fetch TTS audio so it can be decoded and mixed into the WebM (same path as the MP3s).
  // Uses the unofficial Google Translate TTS endpoint for short English phrases.
  async function fetchTtsArrayBuffer(text) {
    const cleaned = (text || "").trim().slice(0, 180);
    if (!cleaned) return null;
    try {
      const url =
        "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en&q=" +
        encodeURIComponent(cleaned);
      const res = await fetch(url, { cache: "no-store", mode: "cors" });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      if (!buf || buf.byteLength < 800) return null;
      return buf;
    } catch (err) {
      console.warn("TTS fetch failed:", err);
      return null;
    }
  }

  async function decodeAllAudio(ctx, token, ttsTexts) {
    const map = new Map();
    const failed = [];
    const total = AUDIO_FILES.length + ttsTexts.length;
    let doneCount = 0;
    setStatus(`Buffering... (0/${total})`);

    // 1) Decode the four local MP3s (never played as <audio> elements)
    await Promise.all(
      AUDIO_FILES.map(async (src) => {
        const raw = await fetchArrayBuffer(src);
        doneCount++;
        if (token === runToken && isBuffering) {
          setStatus(`Buffering... (${doneCount}/${total})`);
        }
        if (!raw || !ctx) {
          failed.push(src);
          return;
        }
        try {
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          map.set(src, decoded);
        } catch {
          failed.push(src);
        }
      })
    );

    // 2) Fetch + decode TTS for the three user texts → these buffers go into the WebM
    for (let i = 0; i < ttsTexts.length; i++) {
      const key = `tts:${i}`;
      const text = ttsTexts[i];
      doneCount++;
      if (token === runToken && isBuffering) {
        setStatus(`Buffering TTS... (${doneCount}/${total})`);
      }
      if (!text || !ctx) {
        map.set(key, null);
        continue;
      }
      const raw = await fetchTtsArrayBuffer(text);
      if (!raw) {
        map.set(key, null);
        failed.push(key);
        continue;
      }
      try {
        const decoded = await ctx.decodeAudioData(raw.slice(0));
        map.set(key, decoded);
      } catch {
        map.set(key, null);
        failed.push(key);
      }
    }

    return { map, failed };
  }

  function getSevenTracks(ttsTexts) {
    return [
      { id: 1, type: "audio", src: AUDIO_FILES[0], label: "prophesied.mp3" },
      { id: 2, type: "tts", ttsIndex: 0, text: ttsTexts[0] || "", label: "Thing Jesus did 1" },
      { id: 3, type: "audio", src: AUDIO_FILES[1], label: "devils.mp3" },
      { id: 4, type: "tts", ttsIndex: 1, text: ttsTexts[1] || "", label: "Thing Jesus did 2" },
      { id: 5, type: "audio", src: AUDIO_FILES[2], label: "works.mp3" },
      { id: 6, type: "tts", ttsIndex: 2, text: ttsTexts[2] || "", label: "Thing Jesus did 3" },
      { id: 7, type: "audio", src: AUDIO_FILES[3], label: "faithful_in_few_things.mp3" },
    ];
  }

  function drawLightningBolt(ctx, startX, startY, endX, endY, seed, intensity = 1) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.strokeStyle = `rgba(255, 240, 180, ${0.35 * intensity})`;
    ctx.shadowColor = "#ffe08a";
    ctx.shadowBlur = 48;
    ctx.lineWidth = 14;
    pathBolt(ctx, startX, startY, endX, endY, seed, 1.4);
    ctx.stroke();

    ctx.strokeStyle = "#fffef0";
    ctx.shadowColor = "#ffd86b";
    ctx.shadowBlur = 18;
    ctx.lineWidth = 5;
    pathBolt(ctx, startX, startY, endX, endY, seed, 1);
    ctx.stroke();

    ctx.strokeStyle = "#ffffff";
    ctx.shadowBlur = 6;
    ctx.lineWidth = 2;
    pathBolt(ctx, startX, startY, endX, endY, seed, 0.7);
    ctx.stroke();

    ctx.restore();
  }

  function pathBolt(ctx, startX, startY, endX, endY, seed, jitterScale) {
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    const segments = 10;
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const jitter =
        Math.sin(seed * 23.1 + i * 7.7) * 52 * jitterScale +
        Math.cos(seed * 11.3 + i * 4.1) * 28 * jitterScale;
      const branch = i % 3 === 0 ? Math.sin(seed + i) * 18 : 0;
      ctx.lineTo(
        startX + (endX - startX) * t + jitter + branch,
        startY + (endY - startY) * t
      );
    }
    ctx.lineTo(endX, endY);
  }

  function drawSquareFrame(ctx, size, caption, nowMs) {
    const strikeCycle = nowMs % 1800;
    const isStriking = strikeCycle < 280;
    const flash = isStriking ? 0.42 : 0;

    // 1) Base sky
    const sky = ctx.createLinearGradient(0, 0, 0, size);
    sky.addColorStop(0, "#141a26");
    sky.addColorStop(0.45, "#2c3648");
    sky.addColorStop(1, "#c9bba0");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, size, size);

    // 2) Lightning FIRST so it sits behind the figure
    if (isStriking) {
      const boltSeed = Math.floor(nowMs / 1800);
      const intensity = 1 - strikeCycle / 280;

      // Bolts kept high and toward the sides (sky region)
      drawLightningBolt(ctx, size * 0.08, -30, size * 0.32, size * 0.28, boltSeed, intensity);
      drawLightningBolt(ctx, size * 0.92, -20, size * 0.70, size * 0.26, boltSeed + 5, intensity * 0.9);

      if (boltSeed % 2 === 0) {
        drawLightningBolt(ctx, size * 0.55, -15, size * 0.78, size * 0.22, boltSeed + 11, intensity * 0.6);
      }
    }

    // Soft flash (still behind the figure)
    if (flash > 0) {
      ctx.fillStyle = `rgba(255, 250, 220, ${flash * 0.18})`;
      ctx.fillRect(0, 0, size, size);
    }

    // 3) Jesus image on top — any bolt that would cross the face/body is covered
    if (bgImageReady && bgImage) {
      const img = bgImage;
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      const x = (size - w) / 2;
      const y = (size - h) / 2;
      ctx.drawImage(img, x, y, w, h);

      const vig = ctx.createRadialGradient(
        size * 0.5, size * 0.4, size * 0.2,
        size * 0.5, size * 0.5, size * 0.85
      );
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(0.7, "rgba(20,12,4,0.12)");
      vig.addColorStop(1, "rgba(10,6,2,0.40)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, size, size);
    }

    // Title
    ctx.font = '52px "Aria", Georgia, serif';
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,0.65)";
    ctx.shadowBlur = 14;
    ctx.textAlign = "left";
    ctx.fillText("Sermon on the Mnt", 36, 76);
    ctx.shadowBlur = 0;

    // Caption bar — never shows the spoken TTS text, only short labels
    ctx.fillStyle = "rgba(255, 252, 244, 0.92)";
    ctx.fillRect(0, size - 92, size, 92);
    ctx.font = "30px Georgia, serif";
    ctx.fillStyle = "#3a2e1b";
    ctx.textAlign = "center";
    ctx.fillText(caption || "", size / 2, size - 35);
  }

  // Play a decoded AudioBuffer into both the recorder (WebM) and the speakers
  function playBuffer(decoded, token) {
    return new Promise((resolve) => {
      if (!isPlaying || token !== runToken || !audioCtx || !decoded || !audioDest) {
        return resolve();
      }
      try {
        const source = audioCtx.createBufferSource();
        source.buffer = decoded;
        source.connect(audioDest);               // → WebM
        if (monitorGain) source.connect(monitorGain); // → speakers
        currentBufferSource = source;
        source.onended = () => {
          if (currentBufferSource === source) currentBufferSource = null;
          resolve();
        };
        source.start(0);
      } catch {
        currentBufferSource = null;
        resolve();
      }
    });
  }

  function recordAudioTrack(src, bufferMap, token) {
    return new Promise(async (resolve) => {
      if (!isPlaying || token !== runToken) return resolve();

      const decoded = bufferMap && bufferMap.get(src);
      if (decoded) {
        await playBuffer(decoded, token);
        return resolve();
      }

      // Fallback silence (no loud pop, never plays an <audio> element)
      trackTimer = setTimeout(() => {
        trackTimer = null;
        resolve();
      }, FALLBACK_AUDIO_DURATION_MS);
    });
  }

  function recordTtsTrack(ttsIndex, text, bufferMap, token) {
    return new Promise(async (resolve) => {
      if (!isPlaying || token !== runToken) return resolve();

      const key = `tts:${ttsIndex}`;
      const decoded = bufferMap && bufferMap.get(key);

      if (decoded) {
        // Real TTS audio is mixed into the WebM and also heard live
        setStatus(`Speaking (in WebM): "${(text || "").slice(0, 42)}${(text || "").length > 42 ? "…" : ""}"`);
        await playBuffer(decoded, token);
        return resolve();
      }

      // Fallback: silence of estimated length so the timeline still advances
      const estimatedMs = Math.min(12000, Math.max(1800, ((text || "").length * 85) / TTS_RATE));
      setStatus(`TTS audio unavailable — silence (${Math.round(estimatedMs / 1000)}s)`);
      trackTimer = setTimeout(() => {
        trackTimer = null;
        resolve();
      }, estimatedMs);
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

  function downloadBlob(blob, filename = "sermon-on-the-mnt-square.webm") {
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

  function cleanupRecordingState() {
    isPlaying = false;
    isBuffering = false;

    if (trackTimer) {
      clearTimeout(trackTimer);
      trackTimer = null;
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (currentBufferSource) {
      try { currentBufferSource.stop(); } catch {}
      currentBufferSource = null;
    }
    if ("speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  async function finalizeRecording() {
    let blob = new Blob([], { type: "video/webm" });

    if (activeRecorder && activeRecorder.state !== "inactive") {
      try {
        activeRecorder.requestData();
        activeRecorder.stop();
      } catch {}
    }
    if (recorderStoppedPromise) {
      try {
        blob = await recorderStoppedPromise;
      } catch {}
    }

    activeRecorder = null;
    recorderStoppedPromise = null;
    recordedChunks = null;

    if (keepAliveOsc) {
      try { keepAliveOsc.stop(); } catch {}
      keepAliveOsc = null;
    }
    if (audioCtx) {
      try { await audioCtx.close(); } catch {}
      audioCtx = null;
      audioDest = null;
      monitorGain = null;
    }

    return blob;
  }

  // Place finished WebM on the <video> element.
  // Starts hidden + silent. Only after the full file is buffered does it
  // fade in and start playing with volume on. No auto-download.
  function putBlobOnVideo(blob) {
    if (!webmPreview || !blob || blob.size === 0) return;

    try {
      webmPreview.pause();
      webmPreview.removeAttribute("src");
      webmPreview.srcObject = null;
      webmPreview.load();
    } catch {}

    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }

    // Start completely hidden and silent
    webmPreview.style.display = "block";
    webmPreview.style.opacity = "0";
    webmPreview.muted = true;
    webmPreview.volume = 1.0;
    webmPreview.controls = true;
    webmPreview.preload = "auto";

    previewObjectUrl = URL.createObjectURL(blob);
    webmPreview.src = previewObjectUrl;

    let revealed = false;
    const revealAndPlay = () => {
      if (revealed) return;
      revealed = true;

      webmPreview.removeEventListener("canplaythrough", onCanPlayThrough);
      webmPreview.removeEventListener("loadeddata", onLoadedDataFallback);

      // Volume on, then fade in
      webmPreview.muted = false;
      webmPreview.volume = 1.0;
      webmPreview.style.opacity = "1";

      webmPreview.play().catch((err) => {
        console.warn("WebM play() after buffer failed:", err);
      });
    };

    const onCanPlayThrough = () => revealAndPlay();

    const onLoadedDataFallback = () => {
      setTimeout(() => {
        if (!revealed && webmPreview.readyState >= 3) {
          revealAndPlay();
        }
      }, 500);
    };

    webmPreview.addEventListener("canplaythrough", onCanPlayThrough);
    webmPreview.addEventListener("loadeddata", onLoadedDataFallback);

    if (webmPreview.readyState >= 4) {
      revealAndPlay();
    }
  }

  async function stopAndDownload() {
    runToken++;
    cleanupRecordingState();
    if (mntSermonBtn) {
      mntSermonBtn.disabled = true;
      mntSermonBtn.textContent = "Saving...";
    }

    const blob = await finalizeRecording();
    putBlobOnVideo(blob);

    if (blob && blob.size > 0) {
      setStatus(`WebM ready (${blob.size} bytes). Fades in when fully buffered. Right-click to save.`);
    } else {
      setStatus("Stopped (no WebM data captured).");
    }

    if (mntSermonBtn) {
      mntSermonBtn.disabled = false;
      mntSermonBtn.textContent = "Mnt Sermon";
    }
  }

  async function generateSquareWebm() {
    runToken++;
    cleanupRecordingState();

    if (activeRecorder || recorderStoppedPromise) {
      await finalizeRecording();
    }

    const token = ++runToken;
    isBuffering = true;

    // Collect the three TTS texts once at the start
    const ttsTexts = [
      thing1Input ? thing1Input.value.trim() : "",
      thing2Input ? thing2Input.value.trim() : "",
      thing3Input ? thing3Input.value.trim() : "",
    ];

    if (mntSermonBtn) {
      mntSermonBtn.disabled = true;
      mntSermonBtn.textContent = "Buffering...";
    }
    setStatus("Buffering audio + TTS…");

    // Keep the preview element hidden during generation
    if (webmPreview) {
      webmPreview.style.display = "none";
      webmPreview.style.opacity = "0";
      webmPreview.srcObject = null;
      try { webmPreview.pause(); } catch {}
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = AudioContextClass ? new AudioContextClass() : null;
    if (audioCtx && audioCtx.state === "suspended") {
      await audioCtx.resume().catch(() => {});
    }

    audioDest = audioCtx ? audioCtx.createMediaStreamDestination() : null;

    // Monitor path so the user hears exactly what is being written into the WebM
    if (audioCtx) {
      monitorGain = audioCtx.createGain();
      monitorGain.gain.value = 1.0;
      monitorGain.connect(audioCtx.destination);
    }

    if (audioCtx && audioDest) {
      keepAliveOsc = audioCtx.createOscillator();
      const keepAliveGain = audioCtx.createGain();
      keepAliveGain.gain.value = 0.00001;
      keepAliveOsc.connect(keepAliveGain);
      keepAliveGain.connect(audioDest);
      keepAliveOsc.start();
    }

    // Decode MP3s + fetch/decode TTS audio so everything goes into the WebM
    const [, { map: bufferMap }] = await Promise.all([
      ensureVoicesReady(),
      decodeAllAudio(audioCtx, token, ttsTexts),
    ]);

    if (token !== runToken) return;

    recordCanvas = document.createElement("canvas");
    recordCanvas.width = CANVAS_SIZE;
    recordCanvas.height = CANVAS_SIZE;
    recordCtx = recordCanvas.getContext("2d");

    const videoTracks = recordCanvas.captureStream(30).getVideoTracks();
    const tracksToRecord = [...videoTracks];
    if (audioDest) {
      tracksToRecord.push(...audioDest.stream.getAudioTracks());
    }
    const combinedStream = new MediaStream(tracksToRecord);

    recordedMimeType = pickMimeType() || "video/webm";
    recordedChunks = [];
    activeRecorder = recordedMimeType
      ? new MediaRecorder(combinedStream, { mimeType: recordedMimeType })
      : new MediaRecorder(combinedStream);

    activeRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0 && recordedChunks) {
        recordedChunks.push(e.data);
      }
    };

    const chunksRef = recordedChunks;
    const mimeRef = recordedMimeType;
    recorderStoppedPromise = new Promise((resolve) => {
      activeRecorder.onstop = () => {
        const finalType = (activeRecorder && activeRecorder.mimeType) || mimeRef || "video/webm";
        resolve(new Blob(chunksRef, { type: finalType }));
      };
    });

    isBuffering = false;
    isPlaying = true;

    if (mntSermonBtn) {
      mntSermonBtn.disabled = false;
      mntSermonBtn.textContent = "Stop & Save";
    }

    const renderLoop = (nowMs) => {
      if (!isPlaying || token !== runToken) return;
      drawSquareFrame(recordCtx, CANVAS_SIZE, currentCaption, nowMs);
      rafId = requestAnimationFrame(renderLoop);
    };

    activeRecorder.start(250);
    rafId = requestAnimationFrame(renderLoop);

    do {
      const tracks = getSevenTracks(ttsTexts);
      for (const track of tracks) {
        if (!isPlaying || token !== runToken) break;

        // Caption never shows the free-form TTS text — only the short label
        currentCaption = track.label;
        setStatus(`Recording ${track.id}/7: ${track.label}`);

        if (track.type === "audio") {
          await recordAudioTrack(track.src, bufferMap, token);
        } else if (track.type === "tts") {
          await recordTtsTrack(track.ttsIndex, track.text, bufferMap, token);
        }
      }
    } while (loopEnabled && isPlaying && token === runToken);

    if (token !== runToken) return;

    cleanupRecordingState();
    if (mntSermonBtn) {
      mntSermonBtn.disabled = true;
      mntSermonBtn.textContent = "Saving...";
    }

    const blob = await finalizeRecording();
    putBlobOnVideo(blob);

    if (blob && blob.size > 0) {
      setStatus(`WebM ready (${blob.size} bytes). Fades in when fully buffered. Right-click to save.`);
    } else {
      setStatus("Stopped (no WebM data captured).");
    }

    if (mntSermonBtn) {
      mntSermonBtn.disabled = false;
      mntSermonBtn.textContent = "Mnt Sermon";
    }
  }

  if (loopToggleBtn) {
    loopToggleBtn.textContent = `Loop: ${loopEnabled ? "ON" : "OFF"}`;
    loopToggleBtn.addEventListener("click", () => {
      loopEnabled = !loopEnabled;
      loopToggleBtn.textContent = `Loop: ${loopEnabled ? "ON" : "OFF"}`;
    });
  }

  if (mntSermonBtn) {
    ensureVoicesReady();
    mntSermonBtn.addEventListener("click", () => {
      if (isPlaying || isBuffering) {
        stopAndDownload();
        return;
      }
      generateSquareWebm();
    });
  }
})();
