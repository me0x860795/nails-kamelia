(function (window) {
  "use strict";

  var ESCAPE_MAP = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, function (ch) {
      return ESCAPE_MAP[ch] || ch;
    });
  }

  function sanitizeUrl(raw, fallback) {
    var val = String(raw || "").trim();
    if (!val) return fallback || "#";
    if (val.startsWith("/")) return val;
    try {
      var u = new URL(val, window.location.origin);
      var proto = u.protocol.toLowerCase();
      if (proto === "http:" || proto === "https:" || proto === "tel:" || proto === "mailto:") {
        return u.toString();
      }
      return fallback || "#";
    } catch (_) {
      return fallback || "#";
    }
  }

  async function apiFetch(url, options) {
    var opts = options || {};
    var headers = new Headers(opts.headers || {});
    if (opts.json !== undefined) {
      headers.set("Content-Type", "application/json");
      opts.body = JSON.stringify(opts.json);
      delete opts.json;
    }

    var res = await fetch(url, {
      credentials: "same-origin",
      ...opts,
      headers: headers,
    });

    var payload = null;
    var ct = (res.headers.get("Content-Type") || "").toLowerCase();
    if (ct.includes("application/json")) {
      payload = await res.json().catch(function () {
        return null;
      });
    }

    if (!res.ok || (payload && payload.ok === false)) {
      var err = new Error((payload && payload.error) || "Eroare server (" + res.status + ")");
      err.status = res.status;
      err.payload = payload;
      throw err;
    }

    return payload && payload.ok === true ? payload.data : payload;
  }

  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function (err) {
        URL.revokeObjectURL(url);
        reject(err || new Error("Imagine coruptă."));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(
        function (blob) {
          resolve(blob);
        },
        mime,
        quality
      );
    });
  }

  async function compressImageToWebP(file, options) {
    var cfg = options || {};
    var maxSide = Number(cfg.maxSide || 1400);
    var maxBytes = Number(cfg.maxBytes || 2 * 1024 * 1024);
    var qualities = [0.85, 0.76, 0.66, 0.55];

    var source = null;
    var width = 0;
    var height = 0;

    if (typeof window.createImageBitmap === "function") {
      try {
        source = await window.createImageBitmap(file, { imageOrientation: "from-image" });
        width = source.width;
        height = source.height;
      } catch (_) {
        source = null;
      }
    }

    if (!source) {
      source = await loadImageElement(file);
      width = source.naturalWidth || source.width;
      height = source.naturalHeight || source.height;
    }

    var scale = Math.min(1, maxSide / Math.max(width || 1, height || 1));
    var outW = Math.max(1, Math.round(width * scale));
    var outH = Math.max(1, Math.round(height * scale));

    var canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    var ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Browserul nu suportă procesarea imaginii.");
    }
    ctx.drawImage(source, 0, 0, outW, outH);
    if (typeof source.close === "function") source.close();

    var bestBlob = null;
    for (var i = 0; i < qualities.length; i += 1) {
      var candidate = await canvasToBlob(canvas, "image/webp", qualities[i]);
      if (!candidate || candidate.type !== "image/webp") {
        candidate = await canvasToBlob(canvas, "image/jpeg", qualities[i]);
      }
      if (candidate) {
        bestBlob = candidate;
        if (candidate.size <= maxBytes) break;
      }
    }

    if (!bestBlob || bestBlob.size > maxBytes) {
      throw new Error("Imaginea depășește limita de 2 MB chiar și după compresie.");
    }

    var ext = bestBlob.type === "image/webp" ? "webp" : "jpg";
    var baseName = String(file.name || "photo").replace(/\.[^.]+$/, "") || "photo";
    var compressedFile = new File([bestBlob], baseName + "." + ext, { type: bestBlob.type });

    return {
      file: compressedFile,
      blob: bestBlob,
      width: outW,
      height: outH,
      sizeBytes: compressedFile.size,
      mime: compressedFile.type,
    };
  }

  function formatBytes(bytes) {
    var b = Number(bytes || 0);
    if (b < 1024) return b + " B";
    if (b < 1024 * 1024) return (b / 1024).toFixed(0) + " KB";
    return (b / (1024 * 1024)).toFixed(2) + " MB";
  }

  function mountTurnstile(container, siteKey, action) {
    if (!container || !siteKey) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var attempts = 0;
      function tryRender() {
        attempts += 1;
        if (window.turnstile && typeof window.turnstile.render === "function") {
          container.innerHTML = "";
          var wid = window.turnstile.render(container, {
            sitekey: siteKey,
            action: action || "submit",
            theme: "light",
          });
          resolve(wid);
          return;
        }
        if (attempts >= 30) {
          resolve(null);
          return;
        }
        window.setTimeout(tryRender, 200);
      }
      tryRender();
    });
  }

  var CHISINAU_LOCALES = { ro: "ro-RO", ru: "ru-RU", en: "en-GB" };
  var CHISINAU_CITY = { ro: "CHIȘINĂU", ru: "КИШИНЁВ", en: "CHISINAU" };

  function initChisinauClock(rootEl, initialLang) {
    if (!rootEl) return null;
    var activeLang = String(
      initialLang ||
        (window.KameliaI18n && window.KameliaI18n.getLang ? window.KameliaI18n.getLang() : "ro")
    ).toLowerCase();
    if (!CHISINAU_LOCALES[activeLang]) activeLang = "ro";

    var cityEl = rootEl.querySelector("[data-clock-city]");
    var timeEl = rootEl.querySelector("[data-clock-time]");
    var dateEl = rootEl.querySelector("[data-clock-date]");

    function renderTick() {
      var now = new Date();
      var locale = CHISINAU_LOCALES[activeLang] || "ro-RO";
      try {
        var timeText = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Europe/Chisinau",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }).format(now);
        if (timeText.indexOf("24:") === 0) timeText = "00:" + timeText.slice(3);

        var dateText = new Intl.DateTimeFormat(locale, {
          timeZone: "Europe/Chisinau",
          day: "numeric",
          month: "long",
          year: "numeric",
        }).format(now);

        if (cityEl) cityEl.textContent = CHISINAU_CITY[activeLang] || "CHIȘINĂU";
        if (timeEl) timeEl.textContent = timeText;
        if (dateEl) dateEl.textContent = dateText;
      } catch (_) {}
    }

    renderTick();
    var timer = window.setInterval(renderTick, 1000);
    window.addEventListener("kamelia:langchange", function (ev) {
      var next = String(ev && ev.detail && ev.detail.lang ? ev.detail.lang : "ro").toLowerCase();
      if (CHISINAU_LOCALES[next]) {
        activeLang = next;
        renderTick();
      }
    });
    return {
      destroy: function () {
        window.clearInterval(timer);
      },
      setLang: function (l) {
        if (CHISINAU_LOCALES[l]) {
          activeLang = l;
          renderTick();
        }
      },
    };
  }

  var FLAG_SVGS = {
    ro: '<svg viewBox="0 0 24 24" class="w-full h-full block" aria-hidden="true"><rect width="8" height="24" x="0" y="0" fill="#002B7F"/><rect width="8" height="24" x="8" y="0" fill="#FCD116"/><rect width="8" height="24" x="16" y="0" fill="#CE1126"/></svg>',
    ru: '<svg viewBox="0 0 24 24" class="w-full h-full block" aria-hidden="true"><rect width="24" height="8" x="0" y="0" fill="#FFFFFF"/><rect width="24" height="8" x="0" y="8" fill="#0039A6"/><rect width="24" height="8" x="0" y="16" fill="#D52B1E"/></svg>',
    en: '<svg viewBox="0 0 24 24" class="w-full h-full block" aria-hidden="true"><rect width="24" height="24" fill="#012169"/><path d="M0 0L24 24M24 0L0 24" stroke="#FFFFFF" stroke-width="4.2"/><path d="M0 0L24 24M24 0L0 24" stroke="#C8102E" stroke-width="2.1"/><path d="M12 0V24M0 12H24" stroke="#FFFFFF" stroke-width="6"/><path d="M12 0V24M0 12H24" stroke="#C8102E" stroke-width="3.6"/></svg>',
  };

  function getFlagSvg(lang) {
    var l = String(lang || "ro").toLowerCase().slice(0, 2);
    return FLAG_SVGS[l] || FLAG_SVGS.ro;
  }

  var _logoLoopStarted = false;
  function initPeriodic3dLogo() {
    if (_logoLoopStarted) return;
    var els = document.querySelectorAll(".kamelia-logo-3d-coin, .kamelia-logo-3d");
    if (!els || els.length === 0) return;
    _logoLoopStarted = true;

    var startTs = null;
    var PERIOD = 5500; // Full cycle: calm sway + 360deg jewel coin spin every 5.5s
    var FIRST_SPIN_OFFSET = 4300; // Trigger first celebratory spin ~1.2s after initial page render

    function tick(ts) {
      if (startTs === null) startTs = ts;
      if (!document.hidden) {
        var elapsed = ts - startTs + FIRST_SPIN_OFFSET;
        var phase = elapsed % PERIOD;
        var rotY = 0;
        var rotX = 0;
        var scale = 1;
        var bobY = 0;

        if (phase < 3950) {
          // Subtle living 3D medallion float/shimmer between spins
          var swaySec = (ts - startTs) / 1000;
          rotY = Math.sin(swaySec * 1.45) * 9;
          rotX = Math.cos(swaySec * 1.15) * 4.5;
          bobY = Math.sin(swaySec * 1.9) * 1.4;
        } else {
          // Graceful smooth 360deg 3D coin rotation
          var p = (phase - 3950) / (PERIOD - 3950);
          var ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
          rotY = ease * 360;
          rotX = Math.sin(p * Math.PI) * 8;
          scale = 1 + Math.sin(p * Math.PI) * 0.08;
          bobY = -Math.sin(p * Math.PI) * 2.5;
        }

        var transformStr =
          "perspective(520px) translateY(" +
          bobY.toFixed(2) +
          "px) rotateY(" +
          rotY.toFixed(1) +
          "deg) rotateX(" +
          rotX.toFixed(1) +
          "deg) scale(" +
          scale.toFixed(3) +
          ")";

        for (var i = 0; i < els.length; i += 1) {
          els[i].style.transform = transformStr;
        }
      }
      window.requestAnimationFrame(tick);
    }

    window.requestAnimationFrame(tick);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPeriodic3dLogo);
  } else {
    initPeriodic3dLogo();
  }

  window.KameliaUtils = {
    escapeHtml: escapeHtml,
    sanitizeUrl: sanitizeUrl,
    apiFetch: apiFetch,
    compressImageToWebP: compressImageToWebP,
    formatBytes: formatBytes,
    mountTurnstile: mountTurnstile,
    initChisinauClock: initChisinauClock,
    getFlagSvg: getFlagSvg,
    initPeriodic3dLogo: initPeriodic3dLogo,
  };
})(window);
