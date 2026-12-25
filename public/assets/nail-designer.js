(function () {
  "use strict";

  var PALETTE = [
    { hex: "#F7EDE8", name: "Milky Nude" },
    { hex: "#E8B4B8", name: "Rose Petal" },
    { hex: "#D18D98", name: "Dusty Pink" },
    { hex: "#9E2A3B", name: "Bordeaux" },
    { hex: "#D1193E", name: "Rouge" },
    { hex: "#244B3B", name: "Kamelia Emerald" },
    { hex: "#1B3329", name: "Forest Dark" },
    { hex: "#B69A69", name: "Soft Gold" },
    { hex: "#C8A98E", name: "Cashmere" },
    { hex: "#282824", name: "Espresso" },
    { hex: "#FFFFFF", name: "Pearl White" },
    { hex: "#8FA8B8", name: "Winter Ice" },
  ];

  // Finger geometry normalized on a 420x460 luxury hand layout
  var FINGERS = [
    {
      idx: 0,
      cx: 102,
      cy: 268,
      len: 120,
      w: 40,
      ang: -0.48,
      nailW: 25,
      nailH: 31,
      nailOffset: -30,
      baseAngle: -0.48,
    },
    {
      idx: 1,
      cx: 158,
      cy: 154,
      len: 146,
      w: 34,
      ang: -0.09,
      nailW: 23,
      nailH: 32,
      nailOffset: -42,
      baseAngle: -0.09,
    },
    {
      idx: 2,
      cx: 215,
      cy: 134,
      len: 162,
      w: 35,
      ang: 0.0,
      nailW: 24,
      nailH: 34,
      nailOffset: -49,
      baseAngle: 0.0,
    },
    {
      idx: 3,
      cx: 270,
      cy: 152,
      len: 148,
      w: 33,
      ang: 0.09,
      nailW: 22,
      nailH: 32,
      nailOffset: -43,
      baseAngle: 0.09,
    },
    {
      idx: 4,
      cx: 320,
      cy: 186,
      len: 122,
      w: 29,
      ang: 0.21,
      nailW: 19,
      nailH: 27,
      nailOffset: -33,
      baseAngle: 0.21,
    },
  ];

  function createStudio(container, options) {
    if (!container) return null;
    var opts = options || {};
    var getStrings = typeof opts.getStrings === "function"
      ? opts.getStrings
      : function () {
          return {
            title: "Colorează modelul direct pe mână",
            subtitle: "Selectează culoarea și atinge oricare unghie de pe mână.",
            mode_all: "Toate unghiile",
            mode_single: "Unghie individuală",
            shape_label: "Formă:",
            finish_label: "Finisaj:",
            shape_almond: "Migdală",
            shape_oval: "Oval",
            shape_square: "Pătrat",
            finish_glossy: "Lucios",
            finish_matte: "Mat",
            finish_french: "French tip",
            finish_sparkle: "Sclipici auriu",
            custom_color: "Altă nuanță",
            reset_btn: "Resetează",
            apply_btn: "Aplică acest model la programare",
            applied_badge: "Model aplicat!",
            fingers: ["Mare", "Arătător", "Mijlociu", "Inelar", "Mic"],
          };
        };

    var st = {
      activeColor: "#244B3B",
      activeShape: "almond",
      activeFinish: "glossy",
      paintMode: "all", // 'all' | 'single'
      selectedFinger: 3,
      nails: FINGERS.map(function () {
        return { color: "#F7EDE8", finish: "glossy" };
      }),
    };

    var canvas = null;
    var ctx = null;

    function buildUI() {
      var str = getStrings();
      container.innerHTML =
        '<div class="rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4] p-3.5 sm:p-4 space-y-3">' +
        '  <div class="flex flex-wrap items-center justify-between gap-2">' +
        "    <div>" +
        '      <div class="text-[12px] font-bold text-[#282824]">' + escapeHtml(str.title) + "</div>" +
        '      <div class="text-[11px] text-[#5A5952]">' + escapeHtml(str.subtitle) + "</div>" +
        "    </div>" +
        '    <div class="inline-flex rounded-full bg-white border border-[#E8E0D4] p-0.5 text-[11px]">' +
        '      <button type="button" data-nd-mode="all" class="px-2.5 py-1 rounded-full font-semibold transition">' + escapeHtml(str.mode_all) + "</button>" +
        '      <button type="button" data-nd-mode="single" class="px-2.5 py-1 rounded-full font-semibold transition">' + escapeHtml(str.mode_single) + "</button>" +
        "    </div>" +
        "  </div>" +
        '  <div class="grid sm:grid-cols-12 gap-3 items-center">' +
        '    <div class="sm:col-span-6 flex flex-col items-center gap-2">' +
        '      <canvas data-nd-canvas width="420" height="460" class="w-full max-w-[270px] aspect-[420/460] rounded-2xl bg-gradient-to-b from-[#F7F4EE] to-[#EFE8DC] border border-[#E8E0D4] cursor-pointer touch-manipulation shadow-inner"></canvas>' +
        '      <div class="flex flex-wrap justify-center gap-1" data-nd-finger-pills></div>' +
        "    </div>" +
        '    <div class="sm:col-span-6 space-y-3">' +
        "      <div class=\"space-y-1.5\">" +
        '        <div class="text-[10px] font-bold uppercase tracking-wider text-[#5A5952]">' + escapeHtml(str.shape_label) + "</div>" +
        '        <div class="flex flex-wrap gap-1.5" data-nd-shapes></div>' +
        "      </div>" +
        "      <div class=\"space-y-1.5\">" +
        '        <div class="text-[10px] font-bold uppercase tracking-wider text-[#5A5952]">' + escapeHtml(str.finish_label) + "</div>" +
        '        <div class="flex flex-wrap gap-1.5" data-nd-finishes></div>' +
        "      </div>" +
        "      <div class=\"space-y-1.5\">" +
        '        <div class="flex flex-wrap items-center gap-1.5" data-nd-swatches></div>' +
        '        <label class="inline-flex items-center gap-2 pt-1 text-[11px] font-semibold text-[#282824] cursor-pointer">' +
        '          <input type="color" data-nd-picker value="' + st.activeColor + '" class="w-6 h-6 rounded-full border border-[#E8E0D4] cursor-pointer bg-transparent p-0">' +
        "          <span>" + escapeHtml(str.custom_color) + "</span>" +
        "        </label>" +
        "      </div>" +
        '      <div class="flex flex-wrap gap-2 pt-1">' +
        '        <button type="button" data-nd-apply class="flex-1 px-4 py-2 rounded-full bg-[#244B3B] hover:bg-[#19372B] text-white text-[12px] font-semibold transition shadow-sm">' + escapeHtml(str.apply_btn) + "</button>" +
        '        <button type="button" data-nd-reset class="px-3 py-2 rounded-full bg-white border border-[#E8E0D4] text-[#5A5952] hover:text-[#282824] text-[11px] font-semibold transition">' + escapeHtml(str.reset_btn) + "</button>" +
        "      </div>" +
        "    </div>" +
        "  </div>" +
        "</div>";

      canvas = container.querySelector("[data-nd-canvas]");
      ctx = canvas.getContext("2d");

      bindEvents();
      syncControls();
      drawHand();
    }

    function escapeHtml(v) {
      return String(v == null ? "" : v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function syncControls() {
      var str = getStrings();

      container.querySelectorAll("[data-nd-mode]").forEach(function (b) {
        var on = b.getAttribute("data-nd-mode") === st.paintMode;
        b.className = "px-2.5 py-1 rounded-full font-semibold transition " + (on ? "bg-[#244B3B] text-white" : "text-[#5A5952] hover:text-[#282824]");
      });

      var shapesBox = container.querySelector("[data-nd-shapes]");
      shapesBox.innerHTML = [
        { k: "almond", lbl: str.shape_almond },
        { k: "oval", lbl: str.shape_oval },
        { k: "square", lbl: str.shape_square },
      ]
        .map(function (it) {
          var on = st.activeShape === it.k;
          return '<button type="button" data-nd-shape="' + it.k + '" class="px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ' + (on ? "bg-[#282824] text-white border-[#282824]" : "bg-white text-[#282824] border-[#E8E0D4] hover:border-[#244B3B]") + '">' + escapeHtml(it.lbl) + "</button>";
        })
        .join("");

      var finBox = container.querySelector("[data-nd-finishes]");
      finBox.innerHTML = [
        { k: "glossy", lbl: str.finish_glossy },
        { k: "matte", lbl: str.finish_matte },
        { k: "french", lbl: str.finish_french },
        { k: "sparkle", lbl: str.finish_sparkle },
      ]
        .map(function (it) {
          var on = st.activeFinish === it.k;
          return '<button type="button" data-nd-finish="' + it.k + '" class="px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ' + (on ? "bg-[#244B3B] text-white border-[#244B3B]" : "bg-white text-[#282824] border-[#E8E0D4] hover:border-[#244B3B]") + '">' + escapeHtml(it.lbl) + "</button>";
        })
        .join("");

      var swBox = container.querySelector("[data-nd-swatches]");
      swBox.innerHTML = PALETTE.map(function (sw) {
        var on = st.activeColor.toLowerCase() === sw.hex.toLowerCase();
        return '<button type="button" data-nd-color="' + sw.hex + '" title="' + escapeHtml(sw.name) + '" style="background:' + sw.hex + ';" class="w-7 h-7 rounded-full border transition ' + (on ? "ring-2 ring-offset-1 ring-[#244B3B] border-[#244B3B] scale-110" : "border-[#D8C5B5] hover:scale-105") + '"></button>';
      }).join("");

      var pillsBox = container.querySelector("[data-nd-finger-pills]");
      pillsBox.innerHTML = FINGERS.map(function (f, i) {
        var on = st.paintMode === "single" && st.selectedFinger === i;
        return '<button type="button" data-nd-finger="' + i + '" class="px-2 py-0.5 rounded-full text-[10px] font-semibold border transition ' + (on ? "bg-[#244B3B] text-white border-[#244B3B]" : "bg-white text-[#5A5952] border-[#E8E0D4]") + '"><span style="background:' + st.nails[i].color + ';" class="inline-block w-2 h-2 rounded-full border border-black/15 mr-1 align-middle"></span>' + escapeHtml(str.fingers[i] || String(i + 1)) + "</button>";
      }).join("");

      bindDynamicButtons();
    }

    function applyColorToSelection(hex, finishOverride) {
      var fin = finishOverride || st.activeFinish;
      if (st.paintMode === "all") {
        for (var i = 0; i < st.nails.length; i += 1) {
          st.nails[i] = { color: hex, finish: fin };
        }
      } else {
        st.nails[st.selectedFinger] = { color: hex, finish: fin };
      }
      drawHand();
      syncControls();
    }

    function bindDynamicButtons() {
      container.querySelectorAll("[data-nd-shape]").forEach(function (b) {
        b.onclick = function () {
          st.activeShape = b.getAttribute("data-nd-shape") || "almond";
          drawHand();
          syncControls();
        };
      });
      container.querySelectorAll("[data-nd-finish]").forEach(function (b) {
        b.onclick = function () {
          st.activeFinish = b.getAttribute("data-nd-finish") || "glossy";
          applyColorToSelection(st.activeColor, st.activeFinish);
        };
      });
      container.querySelectorAll("[data-nd-color]").forEach(function (b) {
        b.onclick = function () {
          st.activeColor = b.getAttribute("data-nd-color") || "#244B3B";
          var picker = container.querySelector("[data-nd-picker]");
          if (picker) picker.value = st.activeColor;
          applyColorToSelection(st.activeColor);
        };
      });
      container.querySelectorAll("[data-nd-finger]").forEach(function (b) {
        b.onclick = function () {
          st.paintMode = "single";
          st.selectedFinger = Number(b.getAttribute("data-nd-finger") || 0);
          st.nails[st.selectedFinger] = { color: st.activeColor, finish: st.activeFinish };
          drawHand();
          syncControls();
        };
      });
    }

    function bindEvents() {
      container.querySelectorAll("[data-nd-mode]").forEach(function (b) {
        b.onclick = function () {
          st.paintMode = b.getAttribute("data-nd-mode") === "single" ? "single" : "all";
          drawHand();
          syncControls();
        };
      });

      var picker = container.querySelector("[data-nd-picker]");
      if (picker) {
        picker.oninput = function () {
          st.activeColor = picker.value;
          applyColorToSelection(st.activeColor);
        };
      }

      container.querySelector("[data-nd-reset]").onclick = function () {
        st.activeColor = "#F7EDE8";
        st.activeShape = "almond";
        st.activeFinish = "glossy";
        for (var i = 0; i < st.nails.length; i += 1) {
          st.nails[i] = { color: "#F7EDE8", finish: "glossy" };
        }
        drawHand();
        syncControls();
      };

      canvas.onclick = function (ev) {
        var rect = canvas.getBoundingClientRect();
        var sx = (ev.clientX - rect.left) * (canvas.width / rect.width);
        var sy = (ev.clientY - rect.top) * (canvas.height / rect.height);
        var hit = findHitFinger(sx, sy);
        if (hit !== -1) {
          if (st.paintMode === "single") {
            st.selectedFinger = hit;
            st.nails[hit] = { color: st.activeColor, finish: st.activeFinish };
          } else {
            for (var i = 0; i < st.nails.length; i += 1) {
              st.nails[i] = { color: st.activeColor, finish: st.activeFinish };
            }
          }
          drawHand();
          syncControls();
        }
      };

      container.querySelector("[data-nd-apply]").onclick = function () {
        exportDesign();
      };
    }

    function findHitFinger(px, py) {
      var bestIdx = -1;
      var bestDist = 1e9;
      for (var i = 0; i < FINGERS.length; i += 1) {
        var f = FINGERS[i];
        var dx = px - f.cx;
        var dy = py - f.cy;
        var c = Math.cos(-f.ang);
        var s = Math.sin(-f.ang);
        var lx = dx * c - dy * s;
        var ly = dx * s + dy * c;
        if (Math.abs(lx) <= f.w * 0.68 && ly >= -f.len * 0.56 && ly <= f.len * 0.58) {
          var nailDist = Math.hypot(lx, ly - f.nailOffset);
          if (nailDist < bestDist) {
            bestDist = nailDist;
            bestIdx = i;
          }
        }
      }
      return bestIdx;
    }

    function drawRoundedRectPath(c, x, y, w, h, r) {
      if (typeof c.roundRect === "function") {
        c.roundRect(x, y, w, h, r);
        return;
      }
      var rr = Math.min(r, w / 2, h / 2);
      c.moveTo(x + rr, y);
      c.lineTo(x + w - rr, y);
      c.quadraticCurveTo(x + w, y, x + w, y + rr);
      c.lineTo(x + w, y + h - rr);
      c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      c.lineTo(x + rr, y + h);
      c.quadraticCurveTo(x, y + h, x, y + h - rr);
      c.lineTo(x, y + rr);
      c.quadraticCurveTo(x, y, x + rr, y);
    }

    function traceNailPath(c, nw, nh, shape) {
      var hw = nw / 2;
      var hh = nh / 2;
      c.beginPath();
      if (shape === "square") {
        var r = 4.5;
        c.moveTo(-hw + r, -hh);
        c.lineTo(hw - r, -hh);
        c.quadraticCurveTo(hw, -hh, hw, -hh + r);
        c.lineTo(hw, hh - hw * 0.72);
        c.quadraticCurveTo(hw, hh + 2, 0, hh + 2);
        c.quadraticCurveTo(-hw, hh + 2, -hw, hh - hw * 0.72);
        c.lineTo(-hw, -hh + r);
        c.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
      } else if (shape === "oval") {
        c.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
      } else {
        // Almond silhouette: gracefully tapered tip
        c.moveTo(0, -hh - 4);
        c.bezierCurveTo(hw * 0.95, -hh * 0.45, hw * 1.08, hh * 0.35, hw * 0.85, hh * 0.8);
        c.quadraticCurveTo(0, hh + 4, -hw * 0.85, hh * 0.8);
        c.bezierCurveTo(-hw * 1.08, hh * 0.35, -hw * 0.95, -hh * 0.45, 0, -hh - 4);
      }
      c.closePath();
    }

    function drawHand(targetCtx, w, h, exportCaption) {
      var c = targetCtx || ctx;
      var cw = w || canvas.width;
      var ch = h || canvas.height;
      c.clearRect(0, 0, cw, ch);

      // Background subtle warm gradient
      var bgGrad = c.createLinearGradient(0, 0, 0, ch);
      bgGrad.addColorStop(0, "#F9F6F0");
      bgGrad.addColorStop(1, "#EFE8DC");
      c.fillStyle = bgGrad;
      c.fillRect(0, 0, cw, ch);

      // Decorative soft sage glow behind hand
      var aura = c.createRadialGradient(210, 240, 25, 210, 240, 210);
      aura.addColorStop(0, "rgba(255, 255, 255, 0.78)");
      aura.addColorStop(1, "rgba(247, 244, 238, 0)");
      c.fillStyle = aura;
      c.fillRect(0, 0, cw, ch);

      // Unified skin palette so fingers blend seamlessly into palm
      var skinGrad = c.createLinearGradient(120, 120, 300, 460);
      skinGrad.addColorStop(0, "#F4E2D3");
      skinGrad.addColorStop(0.55, "#ECD1BD");
      skinGrad.addColorStop(1, "#E1C2AC");

      // Step 1: Finger shafts first (extending cleanly deep into the palm)
      for (var fi = 0; fi < FINGERS.length; fi += 1) {
        var fp = FINGERS[fi];
        c.save();
        c.shadowColor = "rgba(40, 40, 36, 0.10)";
        c.shadowBlur = 12;
        c.shadowOffsetY = 4;
        c.translate(fp.cx, fp.cy);
        c.rotate(fp.ang);

        var fg = c.createLinearGradient(-fp.w / 2, 0, fp.w / 2, 0);
        fg.addColorStop(0, "#E4C4AF");
        fg.addColorStop(0.45, "#F4E2D3");
        fg.addColorStop(1, "#E0BEAA");

        c.fillStyle = fg;
        c.beginPath();
        drawRoundedRectPath(c, -fp.w / 2, -fp.len * 0.50, fp.w, fp.len * 1.15, fp.w / 2);
        c.fill();
        c.restore();
      }

      // Step 2: Seamless palm & wrist over finger bases (no gaps!)
      c.save();
      c.shadowColor = "rgba(40, 40, 36, 0.12)";
      c.shadowBlur = 16;
      c.shadowOffsetY = 6;
      c.fillStyle = skinGrad;
      c.beginPath();
      c.moveTo(156, 460);
      c.lineTo(152, 368);
      c.bezierCurveTo(136, 344, 118, 326, 98, 294);
      c.quadraticCurveTo(126, 266, 138, 224);
      c.quadraticCurveTo(142, 206, 166, 204);
      c.quadraticCurveTo(215, 194, 264, 202);
      c.quadraticCurveTo(306, 208, 328, 232);
      c.bezierCurveTo(334, 276, 322, 338, 290, 378);
      c.lineTo(288, 460);
      c.closePath();
      c.fill();
      c.restore();

      // Subtle back-of-hand highlights over knuckle bridge
      var handGlow = c.createRadialGradient(215, 255, 15, 215, 255, 110);
      handGlow.addColorStop(0, "rgba(255, 248, 242, 0.34)");
      handGlow.addColorStop(1, "rgba(244, 226, 211, 0)");
      c.fillStyle = handGlow;
      c.beginPath();
      c.ellipse(218, 270, 74, 82, 0, 0, Math.PI * 2);
      c.fill();

      // Step 3: Finger details, gold ring, and painted nails
      for (var i = 0; i < FINGERS.length; i += 1) {
        var f = FINGERS[i];
        var nail = st.nails[i];

        c.save();
        c.translate(f.cx, f.cy);
        c.rotate(f.ang);

        // Subtle finger crease
        c.strokeStyle = "rgba(176, 134, 108, 0.35)";
        c.lineWidth = 1.1;
        c.beginPath();
        c.moveTo(-f.w * 0.28, -f.len * 0.04);
        c.quadraticCurveTo(0, -f.len * 0.01, f.w * 0.28, -f.len * 0.04);
        c.stroke();

        // Delicate gold band on Ring finger (idx 3) above palm edge
        if (i === 3) {
          c.fillStyle = "#B69A69";
          c.fillRect(-f.w / 2 - 0.5, f.len * 0.14, f.w + 1, 5);
          c.fillStyle = "#EAD8AF";
          c.fillRect(-f.w / 4, f.len * 0.145, f.w / 3, 2);
        }

        // Painted Nail
        c.save();
        c.translate(0, f.nailOffset);

        traceNailPath(c, f.nailW, f.nailH, st.activeShape);
        if (nail.finish === "french") {
          c.fillStyle = "#F4DCD6";
          c.fill();
          c.save();
          c.clip();
          c.fillStyle = nail.color;
          c.beginPath();
          c.ellipse(0, -f.nailH * 0.56, f.nailW * 0.72, f.nailH * 0.36, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        } else {
          c.fillStyle = nail.color;
          c.fill();
        }

        // Clip effects to nail contour
        c.save();
        traceNailPath(c, f.nailW, f.nailH, st.activeShape);
        c.clip();

        if (nail.finish === "sparkle") {
          c.fillStyle = "rgba(255, 244, 210, 0.85)";
          for (var sp = 0; sp < 9; sp += 1) {
            var sx = Math.sin(sp * 2.1 + i) * (f.nailW * 0.32);
            var sy = -f.nailH * 0.28 + (sp / 9) * (f.nailH * 0.65);
            c.beginPath();
            c.arc(sx, sy, (sp % 2 === 0 ? 1.5 : 0.9), 0, Math.PI * 2);
            c.fill();
          }
        }

        if (nail.finish !== "matte") {
          // Luxury vertical mirror gloss highlight
          var gl = c.createLinearGradient(-f.nailW * 0.35, -f.nailH * 0.4, f.nailW * 0.2, f.nailH * 0.4);
          gl.addColorStop(0, "rgba(255,255,255,0.48)");
          gl.addColorStop(0.55, "rgba(255,255,255,0.12)");
          gl.addColorStop(1, "rgba(255,255,255,0)");
          c.fillStyle = gl;
          c.beginPath();
          c.ellipse(-f.nailW * 0.14, -f.nailH * 0.04, f.nailW * 0.2, f.nailH * 0.38, 0.08, 0, Math.PI * 2);
          c.fill();
        } else {
          // Soft velvety shading
          c.fillStyle = "rgba(255,255,255,0.08)";
          c.fillRect(-f.nailW / 2, -f.nailH / 2, f.nailW, f.nailH);
        }
        c.restore();

        // Crisp cuticle contour + selected finger halo
        traceNailPath(c, f.nailW, f.nailH, st.activeShape);
        if (!exportCaption && st.paintMode === "single" && st.selectedFinger === i) {
          c.strokeStyle = "#B69A69";
          c.lineWidth = 2.4;
        } else {
          c.strokeStyle = "rgba(130, 98, 82, 0.35)";
          c.lineWidth = 1;
        }
        c.stroke();

        c.restore();
        c.restore();
      }

      if (exportCaption) {
        c.fillStyle = "rgba(36, 75, 59, 0.9)";
        c.fillRect(0, ch - 34, cw, 34);
        c.fillStyle = "#FFFFFF";
        c.font = "600 12px sans-serif";
        c.textAlign = "center";
        c.fillText("KAMELIA NAIL STUDIO · " + exportCaption, cw / 2, ch - 13);
      }
    }

    function buildSummaryText() {
      var str = getStrings();
      var shapeLbl = str["shape_" + st.activeShape] || st.activeShape;
      var finishLbl = str["finish_" + st.activeFinish] || st.activeFinish;
      var uniqueCols = [];
      st.nails.forEach(function (n) {
        if (uniqueCols.indexOf(n.color) === -1) uniqueCols.push(n.color);
      });
      return (str.studio_prefix || "Studio Mână") + " (" + shapeLbl + " · " + finishLbl + " · " + uniqueCols.join(", ") + ")";
    }

    function exportDesign() {
      var summary = buildSummaryText();
      var off = document.createElement("canvas");
      off.width = 420;
      off.height = 460;
      var octx = off.getContext("2d");
      drawHand(octx, 420, 460, summary.slice(0, 48));

      var dataUrl = "";
      try {
        dataUrl = off.toDataURL("image/webp", 0.9);
      } catch (_) {
        dataUrl = off.toDataURL("image/png");
      }

      off.toBlob(
        function (blob) {
          if (!blob) {
            off.toBlob(function (pngBlob) {
              if (pngBlob && typeof opts.onApply === "function") {
                var file = new File([pngBlob], "nail-design.png", { type: "image/png" });
                opts.onApply(file, summary, dataUrl);
              }
            }, "image/png");
            return;
          }
          var ext = blob.type === "image/webp" ? "webp" : "png";
          var file = new File([blob], "nail-design." + ext, { type: blob.type || "image/webp" });
          if (typeof opts.onApply === "function") {
            opts.onApply(file, summary, dataUrl);
          }
          var btn = container.querySelector("[data-nd-apply]");
          if (btn) {
            var str = getStrings();
            btn.textContent = "✓ " + str.applied_badge;
            window.setTimeout(function () {
              btn.textContent = getStrings().apply_btn;
            }, 1800);
          }
        },
        "image/webp",
        0.9
      );
    }

    buildUI();

    return {
      refreshLabels: function () {
        buildUI();
      },
      getSummary: buildSummaryText,
    };
  }

  window.KameliaNailDesigner = {
    mount: createStudio,
  };
})();
