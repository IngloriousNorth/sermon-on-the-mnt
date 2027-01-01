(() => {
  const AUDIO_FILES = [
    "audio/prophesied.mp3",
    "audio/devils.mp3",
    "audio/works.mp3",
    "audio/faithful_in_few_things.mp3",
  ];

  const SLIDE_INTERVAL_MS = 1200;
  const TTS_RATE = 1.2;

  const LOCAL_IMAGES = [
    { src: "images/sermon.jpg", caption: "The Sermon on the Mount" },
    { src: "images/gethsemane.jpg", caption: "Christ in Gethsemane" },
    { src: "images/healing.jpg", caption: "Healing the Sick" },
    { src: "images/consoling.jpg", caption: "Christ Consoling" },
  ];

 // Direct original images (no /thumb/ URLs) + Met Open Access API fallback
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

  const thing1Input = document.getElementById("thing1");
  const thing2Input = document.getElementById("thing2");
  const thing3Input = document.getElementById("thing3");
  const startBtn = document.getElementById("startBtn");
  const stopBtn = document.getElementById("stopBtn");
  const loopBtn = document.getElementById("loopBtn");
  const uploadBtn = document.getElementById("uploadBtn");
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

  function makeFallbackDataUrl(title, subtitle) {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");

    // Radiant top-left sunlight gradient (Transfiguration style)
    const grad = ctx.createRadialGradient(0, 0, 20, 0, 0, 1280);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.22, "#fff5c8");
    grad.addColorStop(0.55, "#faf3e0");
    grad.addColorStop(1, "#ece1c4");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1280, 720);

    // Subtle sunbeams from top-left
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

  function playAudio(src) {
    return new Promise((resolve) => {
      if (!isPlaying) return resolve();
      const audio = new Audio(src);
      currentAudio = audio;
      setStatus(`Playing ${src}...`);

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

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleaned);
      utterance.rate = TTS_RATE;
      utterance.onend = resolve;
      utterance.onerror = resolve;
      window.speechSynthesis.speak(utterance);
    });
  }

  async function runSequence() {
    isPlaying = true;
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
    } while (isPlaying && loopEnabled);

    if (isPlaying) {
      stopAll();
      setStatus("Finished playing Sermon on the Mnt.");
    }
  }

  function stopAll() {
    isPlaying = false;
    stopSlideshow();
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.currentTime = 0;
      currentAudio = null;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setStatus("Stopped.");
  }

  startBtn.addEventListener("click", () => {
    stopAll();
    runSequence();
  });

  stopBtn.addEventListener("click", stopAll);

  loopBtn.addEventListener("click", () => {
    loopEnabled = !loopEnabled;
    loopBtn.textContent = `Loop: ${loopEnabled ? "ON" : "OFF"}`;
  });

  uploadBtn.addEventListener("click", () => {
    const message =
      "To upload directly to YouTube, export/record your sermon slideshow as an .mp4/.webm video.\n\n" +
      "Click OK to open YouTube Studio Upload.";
    if (confirm(message)) {
      window.open("https://studio.youtube.com/channel/upload", "_blank", "noopener");
    }
  });
})();