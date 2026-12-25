(function () {
  "use strict";

  function getChisinauMonthDay() {
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Europe/Chisinau",
        month: "numeric",
        day: "numeric",
      }).formatToParts(new Date());
      var m = 0;
      var d = 0;
      parts.forEach(function (p) {
        if (p.type === "month") m = Number(p.value);
        if (p.type === "day") d = Number(p.value);
      });
      if (m >= 1 && m <= 12) return { month: m, day: d };
    } catch (_) {}
    var local = new Date();
    return { month: local.getMonth() + 1, day: local.getDate() };
  }

  function isNewYearSnowSeason() {
    var md = getChisinauMonthDay();
    return md.month === 12 || md.month === 1;
  }

  function startNewYearSnow() {
    if (!isNewYearSnowSeason()) return;
    if (document.getElementById("kameliaSnowCanvas")) return;

    var prefersReduced = Boolean(
      window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );

    var canvas = document.createElement("canvas");
    canvas.id = "kameliaSnowCanvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.position = "fixed";
    canvas.style.inset = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.pointerEvents = "none";
    canvas.style.zIndex = "35";
    document.body.appendChild(canvas);

    var ctx = canvas.getContext("2d");
    if (!ctx) return;

    var width = 0;
    var height = 0;
    var dpr = 1;
    var flakes = [];
    var rafId = 0;
    var lastTs = 0;
    var paused = document.hidden;
    var speedFactor = prefersReduced ? 0.45 : 1;

    function createFlake(randomY) {
      var isStar = Math.random() < 0.42;
      var isGold = Math.random() < 0.38;
      return {
        x: Math.random() * Math.max(width, 320),
        y: randomY ? Math.random() * Math.max(height, 480) : -14 - Math.random() * 80,
        r: isStar ? 4.0 + Math.random() * 4.4 : 1.9 + Math.random() * 2.8,
        vy: (18 + Math.random() * 24) * speedFactor,
        vx: (-7 + Math.random() * 14) * speedFactor,
        swayAmp: (prefersReduced ? 5 : 12) + Math.random() * 16,
        swayFreq: 0.5 + Math.random() * 0.75,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI,
        vRot: (-0.45 + Math.random() * 0.9) * speedFactor,
        alpha: isGold ? 0.42 + Math.random() * 0.34 : 0.58 + Math.random() * 0.34,
        isStar: isStar,
        isGold: isGold,
      };
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth || document.documentElement.clientWidth || 360;
      height = window.innerHeight || document.documentElement.clientHeight || 640;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      var targetCount = prefersReduced ? (width < 768 ? 14 : 22) : (width < 768 ? 26 : 48);
      while (flakes.length < targetCount) flakes.push(createFlake(true));
      if (flakes.length > targetCount) flakes.length = targetCount;
    }

    function drawCrystal(f, x) {
      ctx.save();
      ctx.translate(x, f.y);
      ctx.rotate(f.rot);
      var r = f.r;
      ctx.strokeStyle = f.isGold
        ? "rgba(182, 154, 105, " + Math.min(0.88, f.alpha).toFixed(2) + ")"
        : "rgba(255, 255, 255, " + Math.min(0.95, f.alpha + 0.08).toFixed(2) + ")";
      ctx.shadowColor = f.isGold ? "rgba(182, 154, 105, 0.35)" : "rgba(36, 75, 59, 0.25)";
      ctx.shadowBlur = 4;
      ctx.lineWidth = Math.max(1.0, r * 0.2);
      ctx.lineCap = "round";

      for (var i = 0; i < 3; i += 1) {
        var ang = (i * Math.PI) / 3;
        var dx = Math.cos(ang) * r;
        var dy = Math.sin(ang) * r;
        ctx.beginPath();
        ctx.moveTo(-dx, -dy);
        ctx.lineTo(dx, dy);
        ctx.stroke();

        if (r >= 4.2) {
          var tick = r * 0.34;
          var bx = Math.cos(ang) * (r * 0.56);
          var by = Math.sin(ang) * (r * 0.56);
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(ang + 0.65) * tick, by + Math.sin(ang + 0.65) * tick);
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(ang - 0.65) * tick, by + Math.sin(ang - 0.65) * tick);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    function drawOrb(f, x) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
      if (f.isGold) {
        ctx.fillStyle = "rgba(182, 154, 105, " + f.alpha.toFixed(2) + ")";
      } else {
        ctx.fillStyle = "rgba(255, 255, 255, " + Math.min(0.95, f.alpha + 0.1).toFixed(2) + ")";
        ctx.strokeStyle = "rgba(36, 75, 59, " + (f.alpha * 0.22).toFixed(2) + ")";
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
      ctx.fill();
      ctx.restore();
    }

    function frame(ts) {
      if (paused) {
        lastTs = ts;
        rafId = 0;
        return;
      }
      if (!lastTs) lastTs = ts;
      var dt = Math.min(0.05, Math.max(0.004, (ts - lastTs) / 1000));
      lastTs = ts;

      ctx.clearRect(0, 0, width, height);
      var sec = ts / 1000;

      for (var i = 0; i < flakes.length; i += 1) {
        var f = flakes[i];
        f.y += f.vy * dt;
        f.x += f.vx * dt;
        f.rot += f.vRot * dt;

        var drawX = f.x + Math.sin(sec * f.swayFreq + f.phase) * f.swayAmp;
        if (f.y > height + 18) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (drawX < -24) f.x += width + 48;
        if (drawX > width + 24) f.x -= width + 48;

        if (f.isStar) drawCrystal(f, drawX);
        else drawOrb(f, drawX);
      }

      rafId = window.requestAnimationFrame(frame);
    }

    resize();
    window.addEventListener("resize", resize, { passive: true });
    document.addEventListener("visibilitychange", function () {
      paused = document.hidden;
      if (!paused && !rafId) {
        lastTs = 0;
        rafId = window.requestAnimationFrame(frame);
      }
    });

    if (!paused) {
      rafId = window.requestAnimationFrame(frame);
    }

    window.KameliaSnow = {
      active: true,
      reducedMotionMode: prefersReduced,
      season: "Dec 1 - Jan 31 (Europe/Chisinau)",
      getChisinauMonthDay: getChisinauMonthDay,
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startNewYearSnow);
  } else {
    startNewYearSnow();
  }
})();
