(() => {
  const AUDIO_FILES = [
    "audio/prophesied.mp3",
    "audio/devils.mp3",
    "audio/works.mp3",
    "audio/faithful_in_few_things.mp3",
  ];

  const AUDIO_CAPTIONS = {
    "audio/prophesied.mp3": "Many will say to me, Lord, Lord did we not:",
    "audio/devils.mp3": "And in thy name have:",
    "audio/works.mp3": "And in thy name:",
    "audio/faithful_in_few_things.mp3":
      "Then I will say to them, well done, my good and faithful servant, you have been faithful in few things",
  };

  const FALLBACK_AUDIO_DURATION_MS = 4000;
  const TTS_RATE = 1.15;
  const MALE_VOICE_HINTS = [
    "daniel", "david", "mark", "guy", "alex", "fred",
    "arthur", "george", "ryan", "aaron", "jorge", "male",
  ];

  const BG_IMAGE_SRC = "img/jesus-bg.jpg";

  // sam-js (1982 SAM robot voice) — one small library, returns real PCM for the WebM.
  // Auto-loaded from CDN. To use a local copy instead, change this URL.
  const SAMJS_CDN = "https://cdn.jsdelivr.net/npm/sam-js@0.1.3/dist/samjs.min.js";

  // YouTube Data API OAuth2 — paste your Google Cloud OAuth 2.0 Web Client ID here.
  // Create one at https://console.cloud.google.com/ → APIs & Services → Credentials
  // Enable "YouTube Data API v3". Add your origin (localhost + github.io) to Authorized JavaScript origins.
  const YOUTUBE_CLIENT_ID = "302182274459-djr06i7vapgnvjihtjul11f2hstu080v.apps.googleusercontent.com"; // e.g. "123456789-xxxx.apps.googleusercontent.com"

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
  let activeUtterance = null;
  let trackTimer = null;
  let samReady = false;
  let samLoadPromise = null;
  let SamJsCtor = null;
  let lastWebmBlob = null;
  let ytUploadBtn = null;
  let ytTokenClient = null;

  const CANVAS_SIZE = 512;
  const CAPTURE_FPS = 15;
  const SAM_SAMPLE_RATE = 22050;

  let audioCtx = null;
  let audioDest = null;
  let monitorGain = null;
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
      setTimeout(finish, 600);
    });
  }

  function ensureSam() {
    if (samReady && SamJsCtor) return Promise.resolve(true);
    if (samLoadPromise) return samLoadPromise;

    samLoadPromise = new Promise((resolve) => {
      if (typeof window.SamJs === "function") {
        SamJsCtor = window.SamJs;
        samReady = true;
        resolve(true);
        return;
      }

      const s = document.createElement("script");
      s.src = SAMJS_CDN;
      s.async = true;
      s.onload = () => {
        SamJsCtor = window.SamJs || null;
        if (!SamJsCtor && window.samjs) SamJsCtor = window.samjs;
        samReady = !!SamJsCtor;
        if (!samReady) console.warn("sam-js loaded but SamJs constructor not found");
        resolve(samReady);
      };
      s.onerror = () => {
        console.warn("Failed to load sam-js from CDN");
        resolve(false);
      };
      document.head.appendChild(s);
      setTimeout(() => {
        if (!samReady) resolve(false);
      }, 5000);
    });

    return samLoadPromise;
  }

  // sam-js 8-bit unsigned PCM → AudioBuffer
  function samTextToAudioBuffer(ctx, text) {
    if (!SamJsCtor || !ctx || !text) return null;
    try {
      const sam = new SamJsCtor({
        pitch: 58,
        speed: 72,
        throat: 128,
        mouth: 128,
      });
      const rawU8 = sam.buf8(text);
      if (!rawU8 || !rawU8.length) return null;

      const buffer = ctx.createBuffer(1, rawU8.length, SAM_SAMPLE_RATE);
      const ch = buffer.getChannelData(0);
      for (let i = 0; i < rawU8.length; i++) {
        ch[i] = (rawU8[i] - 128) / 128;
      }
      return buffer;
    } catch (err) {
      console.warn("sam-js synthesis failed:", err);
      return null;
    }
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

  async function decodeAllAudio(ctx, token, ttsTexts) {
    const map = new Map();
    const total = AUDIO_FILES.length + ttsTexts.length;
    let doneCount = 0;
    setStatus(`Buffering... (0/${total})`);

    await Promise.all(
      AUDIO_FILES.map(async (src) => {
        const raw = await fetchArrayBuffer(src);
        doneCount++;
        if (token === runToken && isBuffering) {
          setStatus(`Buffering... (${doneCount}/${total})`);
        }
        if (!raw || !ctx) return;
        try {
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          map.set(src, decoded);
        } catch {
          // leave missing
        }
      })
    );

    const samOk = await ensureSam();
    for (let i = 0; i < ttsTexts.length; i++) {
      const key = `tts:${i}`;
      const text = ttsTexts[i];
      doneCount++;
      if (token === runToken && isBuffering) {
        setStatus(`Buffering TTS... (${doneCount}/${total})`);
      }
      if (!text || !ctx || !samOk) {
        map.set(key, null);
        continue;
      }
      map.set(key, samTextToAudioBuffer(ctx, text));
    }

    return { map };
  }

  function getSevenTracks(ttsTexts) {
    return [
      { id: 1, type: "audio", src: AUDIO_FILES[0], label: AUDIO_CAPTIONS[AUDIO_FILES[0]] },
      { id: 2, type: "tts", ttsIndex: 0, text: ttsTexts[0] || "", label: ttsTexts[0] || "" },
      { id: 3, type: "audio", src: AUDIO_FILES[1], label: AUDIO_CAPTIONS[AUDIO_FILES[1]] },
      { id: 4, type: "tts", ttsIndex: 1, text: ttsTexts[1] || "", label: ttsTexts[1] || "" },
      { id: 5, type: "audio", src: AUDIO_FILES[2], label: AUDIO_CAPTIONS[AUDIO_FILES[2]] },
      { id: 6, type: "tts", ttsIndex: 2, text: ttsTexts[2] || "", label: ttsTexts[2] || "" },
      { id: 7, type: "audio", src: AUDIO_FILES[3], label: AUDIO_CAPTIONS[AUDIO_FILES[3]] },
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
      vig.addColorStop(0.7, "rgba(20,12,4,0.15)");
      vig.addColorStop(1, "rgba(10,6,2,0.45)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, size, size);
    } else {
      const sky = ctx.createLinearGradient(0, 0, 0, size);
      sky.addColorStop(0, "#141a26");
      sky.addColorStop(0.55, "#343e52");
      sky.addColorStop(1, "#d8ccb4");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, size, size);
    }

    if (isStriking) {
      const boltSeed = Math.floor(nowMs / 1800);
      const intensity = 1 - strikeCycle / 280;
      drawLightningBolt(ctx, size * 0.12, -20, size * 0.48, size * 0.36, boltSeed, intensity);
      drawLightningBolt(ctx, size * 0.88, -10, size * 0.58, size * 0.34, boltSeed + 5, intensity * 0.9);
      if (boltSeed % 2 === 0) {
        drawLightningBolt(ctx, size * 0.55, size * 0.08, size * 0.72, size * 0.42, boltSeed + 11, intensity * 0.65);
      }
    }

    if (flash > 0) {
      ctx.fillStyle = `rgba(255, 250, 220, ${flash * 0.22})`;
      ctx.fillRect(0, 0, size, size);
    }

    ctx.font = '28px "Aria", Georgia, serif';
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,0.65)";
    ctx.shadowBlur = 10;
    ctx.textAlign = "left";
    ctx.fillText("Sermon on the Mnt", 18, 40);
    ctx.shadowBlur = 0;

    ctx.fillStyle = "rgba(255, 252, 244, 0.92)";
    ctx.fillRect(0, size - 56, size, 56);
    ctx.font = "18px Georgia, serif";
    ctx.fillStyle = "#3a2e1b";
    ctx.textAlign = "center";
    ctx.fillText(caption || "", size / 2, size - 22);
  }

  function playBuffer(decoded, token) {
    return new Promise((resolve) => {
      if (!isPlaying || token !== runToken || !audioCtx || !decoded || !audioDest) {
        return resolve();
      }
      try {
        const source = audioCtx.createBufferSource();
        source.buffer = decoded;
        // Only into the recorder — no live speaker output during generation
        source.connect(audioDest);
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
        setStatus(`Speaking (in WebM): "${(text || "").slice(0, 42)}${(text || "").length > 42 ? "…" : ""}"`);
        await playBuffer(decoded, token);
        return resolve();
      }

      const cleaned = (text || "").trim();
      if (!cleaned) return resolve();

      setStatus(`Speaking (live only): "${cleaned.slice(0, 42)}${cleaned.length > 42 ? "…" : ""}"`);

      if (!("speechSynthesis" in window)) {
        const ms = Math.max(1800, cleaned.length * 70);
        trackTimer = setTimeout(() => {
          trackTimer = null;
          resolve();
        }, ms);
        return;
      }

      let settled = false;
      const estimatedMs = Math.min(12000, Math.max(1800, (cleaned.length * 85) / TTS_RATE));
      const finish = () => {
        if (settled) return;
        settled = true;
        if (trackTimer) {
          clearTimeout(trackTimer);
          trackTimer = null;
        }
        if (activeUtterance === utterance) activeUtterance = null;
        resolve();
      };
      trackTimer = setTimeout(finish, estimatedMs);
      const utterance = new SpeechSynthesisUtterance(cleaned);
      activeUtterance = utterance;

      try {
        if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        window.speechSynthesis.cancel();
        const voice = cachedMaleVoice || pickMaleVoice();
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang || "en-US";
        } else {
          utterance.lang = "en-US";
        }
        utterance.rate = TTS_RATE;
        utterance.pitch = 0.88;
        utterance.volume = 1.0;
        utterance.onend = finish;
        utterance.onerror = () => finish();
        setTimeout(() => {
          if (!isPlaying || token !== runToken || settled) return;
          try {
            window.speechSynthesis.speak(utterance);
          } catch {
            finish();
          }
        }, 50);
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

  function cleanupRecordingState() {
    isPlaying = false;
    isBuffering = false;
    activeUtterance = null;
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

  function ensureYtUploadButton() {
    if (ytUploadBtn) return ytUploadBtn;
    ytUploadBtn = document.createElement("button");
    ytUploadBtn.id = "ytUploadBtn";
    ytUploadBtn.type = "button";
    ytUploadBtn.textContent = "Upload to YouTube";
    ytUploadBtn.style.cssText =
      "display:none;margin:12px auto 0;padding:10px 18px;font-size:15px;" +
      "cursor:pointer;background:#c00;color:#fff;border:none;border-radius:6px;";
    // Place under the video preview if possible
    if (webmPreview && webmPreview.parentNode) {
      webmPreview.parentNode.insertBefore(ytUploadBtn, webmPreview.nextSibling);
    } else if (statusEl && statusEl.parentNode) {
      statusEl.parentNode.appendChild(ytUploadBtn);
    } else {
      document.body.appendChild(ytUploadBtn);
    }
    ytUploadBtn.addEventListener("click", () => uploadWebmToYouTube());
    return ytUploadBtn;
  }

  function showYtUploadButton(show) {
    const btn = ensureYtUploadButton();
    btn.style.display = show ? "block" : "none";
    btn.disabled = false;
    btn.textContent = "Upload to YouTube";
  }

  function loadGisScript() {
    return new Promise((resolve, reject) => {
      if (window.google && window.google.accounts && window.google.accounts.oauth2) {
        resolve();
        return;
      }
      const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
      if (existing) {
        existing.addEventListener("load", () => resolve());
        existing.addEventListener("error", () => reject(new Error("GIS load failed")));
        return;
      }
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("GIS load failed"));
      document.head.appendChild(s);
    });
  }

  async function getYouTubeAccessToken() {
    if (!YOUTUBE_CLIENT_ID) {
      throw new Error(
        "Set YOUTUBE_CLIENT_ID in mnt.js (Google Cloud → Credentials → OAuth 2.0 Web client)."
      );
    }
    await loadGisScript();
    return new Promise((resolve, reject) => {
      try {
        ytTokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: YOUTUBE_CLIENT_ID,
          scope: "https://www.googleapis.com/auth/youtube.upload",
          callback: (resp) => {
            if (resp && resp.access_token) resolve(resp.access_token);
            else reject(new Error(resp && resp.error ? resp.error : "No access token"));
          },
          error_callback: (err) => reject(err || new Error("OAuth error")),
        });
        ytTokenClient.requestAccessToken({ prompt: "" });
      } catch (err) {
        reject(err);
      }
    });
  }

  async function uploadWebmToYouTube() {
    if (!lastWebmBlob || lastWebmBlob.size === 0) {
      setStatus("No WebM to upload yet.");
      return;
    }
    const btn = ensureYtUploadButton();
    btn.disabled = true;
    btn.textContent = "Signing in…";
    setStatus("YouTube: requesting permission…");

    let accessToken;
    try {
      accessToken = await getYouTubeAccessToken();
    } catch (err) {
      console.warn(err);
      setStatus("YouTube sign-in failed: " + (err && err.message ? err.message : err));
      btn.disabled = false;
      btn.textContent = "Upload to YouTube";
      return;
    }

    btn.textContent = "Uploading…";
    setStatus("YouTube: uploading WebM…");

    const metadata = {
      snippet: {
        title: "Sermon on the Mnt",
        description: "Generated by Sermon on the Mnt: ingloriousnorth.github.io/sermon-on-the-mnt",
        categoryId: "22",
      },
      status: {
        privacyStatus: "public", // change to "public" or "private" if you prefer
      },
    };

    try {
      // Resumable upload — initiate
      const initRes = await fetch(
        "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + accessToken,
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Type": lastWebmBlob.type || "video/webm",
            "X-Upload-Content-Length": String(lastWebmBlob.size),
          },
          body: JSON.stringify(metadata),
        }
      );

      if (!initRes.ok) {
        const errText = await initRes.text();
        throw new Error("Init failed (" + initRes.status + "): " + errText.slice(0, 200));
      }

      const uploadUrl = initRes.headers.get("Location");
      if (!uploadUrl) throw new Error("No upload URL returned");

      const putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + accessToken,
          "Content-Type": lastWebmBlob.type || "video/webm",
        },
        body: lastWebmBlob,
      });

      if (!putRes.ok) {
        const errText = await putRes.text();
        throw new Error("Upload failed (" + putRes.status + "): " + errText.slice(0, 200));
      }

      const result = await putRes.json();
      const videoId = result && result.id;
      const url = videoId ? "https://youtu.be/" + videoId : "(uploaded)";
      setStatus("Uploaded to YouTube: " + url);
      btn.textContent = "Uploaded ✓";
      if (videoId) {
        btn.onclick = () => window.open(url, "_blank");
        btn.style.cursor = "pointer";
        btn.disabled = false;
      }
    } catch (err) {
      console.warn(err);
      setStatus("YouTube upload failed: " + (err && err.message ? err.message : err));
      btn.disabled = false;
      btn.textContent = "Upload to YouTube";
    }
  }

  function putBlobOnVideo(blob) {
    if (!blob || blob.size === 0) return;
    lastWebmBlob = blob;

    if (!webmPreview) {
      showYtUploadButton(true);
      return;
    }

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
    webmPreview.style.display = "block";
    webmPreview.style.opacity = "0";
    webmPreview.muted = true;
    webmPreview.volume = 1.0;
    webmPreview.controls = true;
    webmPreview.preload = "auto";
    previewObjectUrl = URL.createObjectURL(blob);
    webmPreview.src = previewObjectUrl;

    showYtUploadButton(true);

    let revealed = false;
    const revealAndPlay = () => {
      if (revealed) return;
      revealed = true;
      webmPreview.removeEventListener("canplaythrough", onCanPlayThrough);
      webmPreview.removeEventListener("loadeddata", onLoadedDataFallback);
      // Only the finished WebM makes sound
      webmPreview.muted = false;
      webmPreview.volume = 1.0;
      webmPreview.style.opacity = "1";
      webmPreview.play().catch(() => {});
    };
    const onCanPlayThrough = () => revealAndPlay();
    const onLoadedDataFallback = () => {
      setTimeout(() => {
        if (!revealed && webmPreview.readyState >= 3) revealAndPlay();
      }, 400);
    };
    webmPreview.addEventListener("canplaythrough", onCanPlayThrough);
    webmPreview.addEventListener("loadeddata", onLoadedDataFallback);
    if (webmPreview.readyState >= 4) revealAndPlay();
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
      setStatus(`WebM ready (${blob.size} bytes). Fades in when buffered. Right-click to save.`);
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

    const ttsTexts = [
      thing1Input ? thing1Input.value.trim() : "",
      thing2Input ? thing2Input.value.trim() : "",
      thing3Input ? thing3Input.value.trim() : "",
    ];

    if (mntSermonBtn) {
      mntSermonBtn.disabled = true;
      mntSermonBtn.textContent = "Buffering...";
    }
    setStatus("Buffering…");
    showYtUploadButton(false);
    lastWebmBlob = null;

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
    // No monitorGain → speakers. Generation is silent; only the finished WebM plays.
    monitorGain = null;
    if (audioCtx && audioDest) {
      keepAliveOsc = audioCtx.createOscillator();
      const keepAliveGain = audioCtx.createGain();
      keepAliveGain.gain.value = 0.00001;
      keepAliveOsc.connect(keepAliveGain);
      keepAliveGain.connect(audioDest);
      keepAliveOsc.start();
    }

    const [, { map: bufferMap }] = await Promise.all([
      ensureVoicesReady(),
      decodeAllAudio(audioCtx, token, ttsTexts),
    ]);

    if (token !== runToken) return;

    recordCanvas = document.createElement("canvas");
    recordCanvas.width = CANVAS_SIZE;
    recordCanvas.height = CANVAS_SIZE;
    recordCtx = recordCanvas.getContext("2d", { alpha: false });

    const videoTracks = recordCanvas.captureStream(CAPTURE_FPS).getVideoTracks();
    const tracksToRecord = [...videoTracks];
    if (audioDest) {
      tracksToRecord.push(...audioDest.stream.getAudioTracks());
    }
    const combinedStream = new MediaStream(tracksToRecord);

    recordedMimeType = pickMimeType() || "video/webm";
    recordedChunks = [];
    activeRecorder = recordedMimeType
      ? new MediaRecorder(combinedStream, {
          mimeType: recordedMimeType,
          videoBitsPerSecond: 800000,
        })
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

    activeRecorder.start(400);
    rafId = requestAnimationFrame(renderLoop);

    do {
      const tracks = getSevenTracks(ttsTexts);
      for (const track of tracks) {
        if (!isPlaying || token !== runToken) break;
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
      setStatus(`WebM ready (${blob.size} bytes). Fades in when buffered. Right-click to save.`);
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
    ensureSam();
    mntSermonBtn.addEventListener("click", () => {
      if (isPlaying || isBuffering) {
        stopAndDownload();
        return;
      }
      generateSquareWebm();
    });
  }
})();