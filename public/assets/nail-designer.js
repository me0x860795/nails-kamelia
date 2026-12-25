(function () {
  "use strict";

  var PALETTE = [
    { hex: "#F7EDE8", name: "Milky Nude" },
    { hex: "#EBD3CE", name: "Sheer Rose" },
    { hex: "#E8B4B8", name: "Blush Petal" },
    { hex: "#C9858E", name: "Mauve Silk" },
    { hex: "#9E2A3B", name: "Bordeaux Wine" },
    { hex: "#D1193E", name: "Classic Rouge" },
    { hex: "#9A4A2E", name: "Terracotta Glaze" },
    { hex: "#C68F5E", name: "Caramel Latte" },
    { hex: "#244B3B", name: "Kamelia Emerald" },
    { hex: "#1B3329", name: "Deep Forest" },
    { hex: "#B69A69", name: "Champagne Gold" },
    { hex: "#2B2523", name: "Dark Espresso" },
    { hex: "#FFFFFF", name: "Pearl White" },
    { hex: "#96AAB8", name: "Winter Mist" },
  ];

  var ACCENTS = [
    { hex: "#FFFFFF", name: "Pearl White" },
    { hex: "#D4B47B", name: "Gold Leaf" },
    { hex: "#9E2A3B", name: "Wine" },
    { hex: "#244B3B", name: "Emerald" },
    { hex: "#E8B4B8", name: "Rose" },
    { hex: "#2B2523", name: "Obsidian" },
  ];

  var SKINS = [
    { key: "fair", name: "Porcelain", c1: "#F4DCCD", c2: "#E7C4B0", c3: "#D5AC95", line: "rgba(116, 78, 58, 0.48)", shade: "rgba(176, 122, 92, 0.24)" },
    { key: "warm", name: "Warm Natural", c1: "#E4BA9E", c2: "#D8A889", c3: "#C5906F", line: "rgba(96, 62, 44, 0.52)", shade: "rgba(145, 92, 62, 0.25)" },
    { key: "honey", name: "Soft Olive", c1: "#CE9B7A", c2: "#BF8866", c3: "#AA7250", line: "rgba(82, 50, 34, 0.55)", shade: "rgba(118, 68, 42, 0.28)" },
    { key: "deep", name: "Cocoa", c1: "#946247", c2: "#825138", c3: "#6C402A", line: "rgba(56, 30, 18, 0.62)", shade: "rgba(58, 28, 16, 0.30)" },
  ];

  // Hand coordinate frame (pivot bottom-left, tilted up-right like an editorial beauty pose)
  var PIVOT_X = 148;
  var PIVOT_Y = 466;
  var HAND_ANGLE = 0.42;

  // Nails in upright local hand frame: 0=Thumb, 1=Index, 2=Middle, 3=Ring, 4=Pinky
  var NAILS_GEOM = [
    { idx: 0, code: "T", lx: 138, ly: -202, w: 22, h: 30, ang: 0.48 },
    { idx: 1, code: "I", lx: 56, ly: -322, w: 21, h: 31, ang: 0.04 },
    { idx: 2, code: "M", lx: 11, ly: -356, w: 22, h: 33, ang: 0.0 },
    { idx: 3, code: "R", lx: -34, ly: -328, w: 20, h: 31, ang: -0.04 },
    { idx: 4, code: "P", lx: -75, ly: -268, w: 17, h: 26, ang: -0.10 },
  ];

  function createStudio(container, options) {
    if (!container) return null;
    var opts = options || {};
    var getStrings = typeof opts.getStrings === "function"
      ? opts.getStrings
      : function () {
          return {
            title: "Colorează modelul direct pe mână",
            subtitle: "Alege nuanța și stilul sau atinge fiecare unghie individual.",
            mode_all: "Toate",
            mode_single: "Pe rând",
            shape_label: "Formă",
            finish_label: "Stil & Finish",
            shape_almond: "Migdală",
            shape_oval: "Oval",
            shape_square: "Pătrat",
            shape_stiletto: "Stiletto",
            finish_glossy: "Lucios",
            finish_matte: "Mat",
            finish_french: "French",
            finish_ombre: "Ombré",
            finish_aura: "Aura Glow",
            finish_marble: "Marmură",
            finish_sparkle: "Sclipici",
            accent_label: "Accent / Vârf French",
            skin_label: "Ton piele",
            ring_label: "Inel aur",
            custom_color: "Nuanță custom",
            reset_btn: "Resetează",
            apply_btn: "Aplică modelul desenat",
            applied_badge: "Model aplicat!",
            studio_prefix: "Studio Mână",
            fingers: ["Mare", "Arătător", "Mijlociu", "Inelar", "Mic"],
          };
        };

    var st = {
      activeColor: "#9E2A3B",
      activeAccent: "#FFFFFF",
      activeShape: "almond",
      activeFinish: "french",
      skinKey: "warm",
      showRing: true,
      paintMode: "all", // 'all' | 'single'
      selectedFinger: 3, // Ring finger default
      nails: NAILS_GEOM.map(function () {
        return { color: "#9E2A3B", accent: "#FFFFFF", finish: "french" };
      }),
    };

    var canvas = null;
    var ctx = null;

    function escapeHtml(v) {
      return String(v == null ? "" : v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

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
        '  <div class="grid sm:grid-cols-12 gap-3.5 items-start">' +
        '    <div class="sm:col-span-5 flex flex-col items-center gap-2">' +
        '      <canvas data-nd-canvas width="440" height="520" class="w-full max-w-[280px] aspect-[440/520] rounded-2xl bg-[#F5EDE4] border border-[#E8E0D4] cursor-pointer touch-manipulation shadow-sm"></canvas>' +
        '      <div class="flex flex-wrap items-center justify-center gap-1" data-nd-finger-pills></div>' +
        '      <div class="flex items-center justify-center gap-2 pt-0.5" data-nd-meta-bar></div>' +
        "    </div>" +
        '    <div class="sm:col-span-7 space-y-2.5">' +
        '      <div class="space-y-1">' +
        '        <div class="text-[10px] font-bold uppercase tracking-wider text-[#5A5952]">' + escapeHtml(str.shape_label) + "</div>" +
        '        <div class="flex flex-wrap gap-1.5" data-nd-shapes></div>' +
        "      </div>" +
        '      <div class="space-y-1">' +
        '        <div class="text-[10px] font-bold uppercase tracking-wider text-[#5A5952]">' + escapeHtml(str.finish_label) + "</div>" +
        '        <div class="flex flex-wrap gap-1.5" data-nd-finishes></div>' +
        "      </div>" +
        '      <div class="space-y-1.5">' +
        '        <div class="flex flex-wrap items-center gap-1.5" data-nd-swatches></div>' +
        '        <div class="flex flex-wrap items-center gap-3 pt-0.5">' +
        '          <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#282824] cursor-pointer">' +
        '            <input type="color" data-nd-picker value="' + st.activeColor + '" class="w-5 h-5 rounded-full border border-[#E8E0D4] cursor-pointer bg-transparent p-0">' +
        "            <span>" + escapeHtml(str.custom_color) + "</span>" +
        "          </label>" +
        "        </div>" +
        "      </div>" +
        '      <div data-nd-accent-wrap class="space-y-1 pt-1 border-t border-[#E8E0D4]/60">' +
        '        <div class="text-[10px] font-bold uppercase tracking-wider text-[#5A5952]">' + escapeHtml(str.accent_label) + "</div>" +
        '        <div class="flex flex-wrap items-center gap-1.5" data-nd-accents></div>' +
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

    function applyToTarget(hex, finishOverride, accentOverride) {
      var fin = finishOverride || st.activeFinish;
      var acc = accentOverride || st.activeAccent;
      if (st.paintMode === "all") {
        for (var i = 0; i < st.nails.length; i += 1) {
          st.nails[i] = { color: hex, finish: fin, accent: acc };
        }
      } else {
        st.nails[st.selectedFinger] = { color: hex, finish: fin, accent: acc };
      }
      drawHand();
      syncControls();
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
        { k: "stiletto", lbl: str.shape_stiletto || "Stiletto" },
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
        { k: "ombre", lbl: str.finish_ombre || "Ombré" },
        { k: "aura", lbl: str.finish_aura || "Aura" },
        { k: "marble", lbl: str.finish_marble || "Marble" },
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
        return '<button type="button" data-nd-color="' + sw.hex + '" title="' + escapeHtml(sw.name) + '" style="background:' + sw.hex + ';" class="w-6 h-6 rounded-full border transition ' + (on ? "ring-2 ring-offset-1 ring-[#244B3B] border-[#244B3B] scale-110" : "border-[#D8C5B5] hover:scale-105") + '"></button>';
      }).join("");

      var accWrap = container.querySelector("[data-nd-accent-wrap]");
      var needsAccent = st.activeFinish === "french" || st.activeFinish === "ombre" || st.activeFinish === "aura" || st.activeFinish === "marble";
      if (accWrap) accWrap.classList.toggle("hidden", !needsAccent);
      var accBox = container.querySelector("[data-nd-accents]");
      if (accBox) {
        accBox.innerHTML = ACCENTS.map(function (sw) {
          var on = st.activeAccent.toLowerCase() === sw.hex.toLowerCase();
          return '<button type="button" data-nd-accent="' + sw.hex + '" title="' + escapeHtml(sw.name) + '" style="background:' + sw.hex + ';" class="w-5 h-5 rounded-full border transition ' + (on ? "ring-2 ring-offset-1 ring-[#B69A69] border-[#282824]" : "border-[#D8C5B5]") + '"></button>';
        }).join("") +
        '<input type="color" data-nd-accent-picker value="' + st.activeAccent + '" class="w-5 h-5 rounded-full border border-[#E8E0D4] cursor-pointer bg-transparent p-0">';
      }

      var pillsBox = container.querySelector("[data-nd-finger-pills]");
      // Display in visual Pinky -> Thumb or T / I / M / R / P clean badges like studio palette
      pillsBox.innerHTML = NAILS_GEOM.map(function (g, i) {
        var on = st.paintMode === "single" && st.selectedFinger === i;
        var fLabel = (str.fingers && str.fingers[i]) || g.code;
        return '<button type="button" data-nd-finger="' + i + '" class="px-2 py-0.5 rounded-full text-[10px] font-semibold border transition ' + (on ? "bg-[#244B3B] text-white border-[#244B3B]" : "bg-white text-[#5A5952] border-[#E8E0D4]") + '"><span style="background:' + st.nails[i].color + ';" class="inline-block w-2 h-2 rounded-full border border-black/20 mr-1 align-middle"></span>' + escapeHtml(fLabel) + "</button>";
      }).join("");

      var metaBar = container.querySelector("[data-nd-meta-bar]");
      if (metaBar) {
        metaBar.innerHTML =
          '<span class="text-[10px] font-semibold text-[#5A5952]">' + escapeHtml(str.skin_label || "Ton") + ":</span>" +
          SKINS.map(function (sk) {
            var on = sk.key === st.skinKey;
            return '<button type="button" data-nd-skin="' + sk.key + '" title="' + escapeHtml(sk.name) + '" style="background:' + sk.c1 + ';" class="w-4 h-4 rounded-full border transition ' + (on ? "ring-2 ring-offset-1 ring-[#244B3B] border-[#282824]" : "border-[#D8C5B5]") + '"></button>';
          }).join("") +
          '<button type="button" data-nd-ring class="ml-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border transition ' + (st.showRing ? "bg-[#FBF6EA] border-[#B69A69] text-[#282824]" : "bg-white border-[#E8E0D4] text-[#5A5952]") + '">' + escapeHtml(str.ring_label || "Inel") + "</button>";
      }

      bindDynamicButtons();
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
          applyToTarget(st.activeColor, st.activeFinish, st.activeAccent);
        };
      });
      container.querySelectorAll("[data-nd-color]").forEach(function (b) {
        b.onclick = function () {
          st.activeColor = b.getAttribute("data-nd-color") || "#9E2A3B";
          var picker = container.querySelector("[data-nd-picker]");
          if (picker) picker.value = st.activeColor;
          applyToTarget(st.activeColor, st.activeFinish, st.activeAccent);
        };
      });
      container.querySelectorAll("[data-nd-accent]").forEach(function (b) {
        b.onclick = function () {
          st.activeAccent = b.getAttribute("data-nd-accent") || "#FFFFFF";
          applyToTarget(st.activeColor, st.activeFinish, st.activeAccent);
        };
      });
      var ap = container.querySelector("[data-nd-accent-picker]");
      if (ap) {
        ap.oninput = function () {
          st.activeAccent = ap.value;
          applyToTarget(st.activeColor, st.activeFinish, st.activeAccent);
        };
      }
      container.querySelectorAll("[data-nd-finger]").forEach(function (b) {
        b.onclick = function () {
          st.paintMode = "single";
          st.selectedFinger = Number(b.getAttribute("data-nd-finger") || 0);
          var n = st.nails[st.selectedFinger];
          st.activeColor = n.color;
          st.activeFinish = n.finish;
          st.activeAccent = n.accent;
          drawHand();
          syncControls();
        };
      });
      container.querySelectorAll("[data-nd-skin]").forEach(function (b) {
        b.onclick = function () {
          st.skinKey = b.getAttribute("data-nd-skin") || "warm";
          drawHand();
          syncControls();
        };
      });
      var ringBtn = container.querySelector("[data-nd-ring]");
      if (ringBtn) {
        ringBtn.onclick = function () {
          st.showRing = !st.showRing;
          drawHand();
          syncControls();
        };
      }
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
          applyToTarget(st.activeColor, st.activeFinish, st.activeAccent);
        };
      }

      container.querySelector("[data-nd-reset]").onclick = function () {
        st.activeColor = "#EBD3CE";
        st.activeAccent = "#FFFFFF";
        st.activeShape = "almond";
        st.activeFinish = "glossy";
        for (var i = 0; i < st.nails.length; i += 1) {
          st.nails[i] = { color: "#EBD3CE", accent: "#FFFFFF", finish: "glossy" };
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
            st.nails[hit] = { color: st.activeColor, finish: st.activeFinish, accent: st.activeAccent };
          } else {
            applyToTarget(st.activeColor, st.activeFinish, st.activeAccent);
            return;
          }
          drawHand();
          syncControls();
        }
      };

      container.querySelector("[data-nd-apply]").onclick = exportDesign;
    }

    function canvasToLocalHand(px, py) {
      var dx = px - PIVOT_X;
      var dy = py - PIVOT_Y;
      var c = Math.cos(-HAND_ANGLE);
      var s = Math.sin(-HAND_ANGLE);
      return {
        lx: dx * c - dy * s,
        ly: dx * s + dy * c,
      };
    }

    function findHitFinger(px, py) {
      var loc = canvasToLocalHand(px, py);
      var bestIdx = -1;
      var bestDist = 1e9;
      for (var i = 0; i < NAILS_GEOM.length; i += 1) {
        var g = NAILS_GEOM[i];
        var dx = loc.lx - g.lx;
        var dy = loc.ly - (g.ly + 24);
        var d = Math.hypot(dx, dy);
        if (d < 46 && d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    function traceFullHandPath(c) {
      c.beginPath();
      // Left wrist & sleek outer palm
      c.moveTo(-76, 130);
      c.bezierCurveTo(-84, 20, -90, -78, -88, -148);

      // Pinky finger (leftmost, slender taper)
      c.bezierCurveTo(-89, -198, -87, -238, -82, -264);
      c.bezierCurveTo(-78, -280, -68, -278, -64, -262);
      c.bezierCurveTo(-59, -234, -56, -206, -54, -184);

      // Soft web P-R -> Ring finger
      c.quadraticCurveTo(-51, -176, -48, -184);
      c.bezierCurveTo(-46, -234, -44, -288, -42, -324);
      c.bezierCurveTo(-38, -342, -27, -342, -23, -324);
      c.bezierCurveTo(-20, -288, -18, -236, -16, -198);

      // Soft web R-M -> Middle finger
      c.quadraticCurveTo(-13, -190, -10, -198);
      c.bezierCurveTo(-8, -254, -5, -314, 1, -354);
      c.bezierCurveTo(6, -372, 18, -372, 23, -354);
      c.bezierCurveTo(28, -314, 30, -256, 32, -198);

      // Soft web M-I -> Index finger
      c.quadraticCurveTo(35, -190, 38, -198);
      c.bezierCurveTo(41, -244, 44, -290, 48, -320);
      c.bezierCurveTo(52, -338, 63, -336, 67, -318);
      c.bezierCurveTo(72, -278, 76, -228, 78, -172);

      // Thumb web valley -> graceful tilted 3/4 Thumb
      c.bezierCurveTo(80, -148, 88, -144, 98, -158);
      c.bezierCurveTo(116, -184, 126, -206, 136, -214);
      c.bezierCurveTo(148, -220, 155, -206, 148, -190);
      c.bezierCurveTo(136, -164, 120, -132, 106, -98);

      // Outer right palm & tapered wrist
      c.bezierCurveTo(96, -54, 82, 18, 66, 130);
      c.closePath();
    }

    function traceNailPath(c, nw, nh, shape) {
      var hw = nw / 2;
      var hh = nh / 2;
      c.beginPath();
      if (shape === "square") {
        var r = 4.2;
        c.moveTo(-hw + r, -hh);
        c.lineTo(hw - r, -hh);
        c.quadraticCurveTo(hw, -hh, hw, -hh + r);
        c.lineTo(hw, hh - hw * 0.6);
        c.quadraticCurveTo(hw, hh + 1, 0, hh + 1);
        c.quadraticCurveTo(-hw, hh + 1, -hw, hh - hw * 0.6);
        c.lineTo(-hw, -hh + r);
        c.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
      } else if (shape === "oval") {
        c.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
      } else if (shape === "stiletto") {
        c.moveTo(0, -hh - 8);
        c.bezierCurveTo(hw * 0.85, -hh * 0.3, hw * 1.04, hh * 0.4, hw * 0.82, hh * 0.86);
        c.quadraticCurveTo(0, hh + 3, -hw * 0.82, hh * 0.86);
        c.bezierCurveTo(-hw * 1.04, hh * 0.4, -hw * 0.85, -hh * 0.3, 0, -hh - 8);
      } else {
        // Tapered Luxury Almond
        c.moveTo(0, -hh - 4);
        c.bezierCurveTo(hw * 0.94, -hh * 0.42, hw * 1.06, hh * 0.36, hw * 0.85, hh * 0.84);
        c.quadraticCurveTo(0, hh + 3, -hw * 0.85, hh * 0.84);
        c.bezierCurveTo(-hw * 1.06, hh * 0.36, -hw * 0.94, -hh * 0.42, 0, -hh - 4);
      }
      c.closePath();
    }

    function paintSingleNail(c, g, nail) {
      c.save();
      c.translate(g.lx, g.ly);
      c.rotate(g.ang);

      // Soft nail drop/cuticle pocket shadow
      c.save();
      c.shadowColor = "rgba(75, 44, 30, 0.25)";
      c.shadowBlur = 4;
      c.shadowOffsetY = 1.5;
      traceNailPath(c, g.w, g.h, st.activeShape);
      c.fillStyle = nail.color;
      c.fill();
      c.restore();

      // Clip art layers to nail shape
      c.save();
      traceNailPath(c, g.w, g.h, st.activeShape);
      c.clip();

      if (nail.finish === "french") {
        // Sheer rosy natural bed + bold clean painted French smile tip
        c.fillStyle = "#EED5D0";
        c.fillRect(-g.w, -g.h, g.w * 2, g.h * 2);
        c.fillStyle = nail.accent || "#FFFFFF";
        c.beginPath();
        c.moveTo(-g.w, -g.h);
        c.lineTo(g.w, -g.h);
        c.lineTo(g.w, -g.h * 0.14);
        c.quadraticCurveTo(0, g.h * 0.04, -g.w, -g.h * 0.14);
        c.closePath();
        c.fill();
        // Thin accent curve underneath if primary color != sheer
        if (nail.color && nail.color !== "#FFFFFF" && nail.color !== "#F7EDE8" && nail.color !== "#EBD3CE") {
          c.strokeStyle = nail.color;
          c.lineWidth = 2.2;
          c.beginPath();
          c.moveTo(-g.w * 0.7, -g.h * 0.14);
          c.quadraticCurveTo(0, g.h * 0.04, g.w * 0.7, -g.h * 0.14);
          c.stroke();
        }
      } else if (nail.finish === "ombre") {
        var om = c.createLinearGradient(0, -g.h * 0.55, 0, g.h * 0.55);
        om.addColorStop(0, nail.accent || "#FFFFFF");
        om.addColorStop(0.55, nail.color);
        om.addColorStop(1, nail.color);
        c.fillStyle = om;
        c.fillRect(-g.w, -g.h, g.w * 2, g.h * 2);
      } else if (nail.finish === "aura") {
        c.fillStyle = nail.color;
        c.fillRect(-g.w, -g.h, g.w * 2, g.h * 2);
        var au = c.createRadialGradient(0, 0, 1, 0, 0, g.w * 0.55);
        au.addColorStop(0, nail.accent || "#FFFFFF");
        au.addColorStop(1, "rgba(255,255,255,0)");
        c.globalAlpha = 0.78;
        c.fillStyle = au;
        c.fillRect(-g.w, -g.h, g.w * 2, g.h * 2);
        c.globalAlpha = 1;
      } else if (nail.finish === "marble") {
        c.fillStyle = nail.color;
        c.fillRect(-g.w, -g.h, g.w * 2, g.h * 2);
        c.strokeStyle = nail.accent || "#FFFFFF";
        c.globalAlpha = 0.55;
        c.lineWidth = 1.6;
        c.beginPath();
        c.moveTo(-g.w * 0.45, -g.h * 0.4);
        c.bezierCurveTo(g.w * 0.25, -g.h * 0.15, -g.w * 0.3, g.h * 0.15, g.w * 0.4, g.h * 0.45);
        c.stroke();
        c.lineWidth = 0.9;
        c.beginPath();
        c.moveTo(g.w * 0.35, -g.h * 0.35);
        c.quadraticCurveTo(0, 0, -g.w * 0.35, g.h * 0.35);
        c.stroke();
        c.globalAlpha = 1;
      } else {
        c.fillStyle = nail.color;
        c.fillRect(-g.w, -g.h, g.w * 2, g.h * 2);
      }

      if (nail.finish === "sparkle") {
        c.fillStyle = "rgba(255, 245, 214, 0.92)";
        for (var sp = 0; sp < 10; sp += 1) {
          var sx = Math.sin(sp * 2.3 + g.idx) * (g.w * 0.33);
          var sy = -g.h * 0.35 + (sp / 10) * (g.h * 0.72);
          c.beginPath();
          c.arc(sx, sy, sp % 3 === 0 ? 1.5 : 0.85, 0, Math.PI * 2);
          c.fill();
        }
      }

      // Subtle 3D cylindrical nail shading & mirror shine highlight
      var cyl = c.createLinearGradient(-g.w / 2, 0, g.w / 2, 0);
      cyl.addColorStop(0, "rgba(0,0,0,0.12)");
      cyl.addColorStop(0.28, "rgba(255,255,255,0)");
      cyl.addColorStop(0.72, "rgba(255,255,255,0)");
      cyl.addColorStop(1, "rgba(0,0,0,0.12)");
      c.fillStyle = cyl;
      c.fillRect(-g.w, -g.h, g.w * 2, g.h * 2);

      if (nail.finish !== "matte") {
        var shine = c.createLinearGradient(-g.w * 0.3, -g.h * 0.45, 0, g.h * 0.35);
        shine.addColorStop(0, "rgba(255,255,255,0.52)");
        shine.addColorStop(0.6, "rgba(255,255,255,0.14)");
        shine.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = shine;
        c.beginPath();
        c.ellipse(-g.w * 0.16, -g.h * 0.04, g.w * 0.15, g.h * 0.36, 0.06, 0, Math.PI * 2);
        c.fill();
      }
      c.restore();

      // Cuticle rim + active selection ring in Single mode
      traceNailPath(c, g.w, g.h, st.activeShape);
      c.strokeStyle = "rgba(84, 52, 38, 0.38)";
      c.lineWidth = 0.9;
      c.stroke();
      c.restore();
    }

    function drawHand(targetCtx, w, h, exportCaption) {
      var c = targetCtx || ctx;
      var cw = w || canvas.width;
      var ch = h || canvas.height;
      var skin = SKINS.find(function (s) { return s.key === st.skinKey; }) || SKINS[1];

      c.clearRect(0, 0, cw, ch);

      // Clean warm editorial studio gradient backdrop matching nailartmaker aesthetic
      var bgGrad = c.createRadialGradient(cw * 0.52, ch * 0.42, 40, cw * 0.5, ch * 0.5, cw * 0.85);
      bgGrad.addColorStop(0, "#FAF6F1");
      bgGrad.addColorStop(0.7, "#EFE5DB");
      bgGrad.addColorStop(1, "#E5D9CD");
      c.fillStyle = bgGrad;
      c.fillRect(0, 0, cw, ch);

      c.save();
      c.translate(PIVOT_X, PIVOT_Y);
      c.rotate(HAND_ANGLE);

      // Hand silhouette with soft drop shadow
      c.save();
      c.shadowColor = "rgba(56, 38, 28, 0.18)";
      c.shadowBlur = 22;
      c.shadowOffsetX = -4;
      c.shadowOffsetY = 12;
      traceFullHandPath(c);
      var skGrad = c.createLinearGradient(-90, -240, 120, 80);
      skGrad.addColorStop(0, skin.c1);
      skGrad.addColorStop(0.55, skin.c2);
      skGrad.addColorStop(1, skin.c3);
      c.fillStyle = skGrad;
      c.fill();
      c.restore();

      // Inner dimensional skin shading clipped inside hand
      c.save();
      traceFullHandPath(c);
      c.clip();

      // Soft warm back-of-hand center highlight
      var backGlow = c.createRadialGradient(8, -110, 10, 8, -110, 105);
      backGlow.addColorStop(0, "rgba(255, 244, 236, 0.30)");
      backGlow.addColorStop(1, "rgba(255, 244, 236, 0)");
      c.fillStyle = backGlow;
      c.fillRect(-120, -240, 260, 280);

      // Subtle valley shadows between fingers for 3D depth
      c.strokeStyle = skin.shade;
      c.lineWidth = 5;
      c.lineCap = "round";
      [
        [-52, -176, -50, -145],
        [-12, -190, -10, -155],
        [34, -190, 35, -152],
      ].forEach(function (seg) {
        c.beginPath();
        c.moveTo(seg[0], seg[1]);
        c.lineTo(seg[2], seg[3]);
        c.stroke();
      });

      // Delicate knuckle & phalange crease lines like realistic vector manicure hands
      c.strokeStyle = skin.line;
      c.lineWidth = 0.85;
      [
        { x: -70, y: -214, w: 12 },
        { x: -66, y: -175, w: 14 },
        { x: -34, y: -258, w: 14 },
        { x: -31, y: -202, w: 16 },
        { x: 11, y: -280, w: 15 },
        { x: 12, y: -214, w: 18 },
        { x: 56, y: -254, w: 14 },
        { x: 58, y: -198, w: 16 },
        { x: 112, y: -158, w: 12 },
      ].forEach(function (kr) {
        c.beginPath();
        c.moveTo(kr.x - kr.w / 2, kr.y);
        c.quadraticCurveTo(kr.x, kr.y + 3, kr.x + kr.w / 2, kr.y);
        c.stroke();
        c.beginPath();
        c.moveTo(kr.x - kr.w * 0.35, kr.y + 4.5);
        c.quadraticCurveTo(kr.x, kr.y + 6.5, kr.x + kr.w * 0.35, kr.y + 4.5);
        c.stroke();
      });

      // Crisp delicate gold solitaire ring on Ring finger
      if (st.showRing) {
        c.save();
        c.translate(-32, -225);
        c.rotate(-0.04);
        var rg = c.createLinearGradient(-15, 0, 15, 0);
        rg.addColorStop(0, "#A9894F");
        rg.addColorStop(0.45, "#F6E2A9");
        rg.addColorStop(1, "#9B7B42");
        c.fillStyle = rg;
        c.beginPath();
        c.roundRect ? c.roundRect(-14.5, -3.5, 29, 7, 3) : c.fillRect(-14.5, -3.5, 29, 7);
        c.fill();
        // Tiny diamond glint
        c.fillStyle = "#FFFFFF";
        c.beginPath();
        c.arc(0, 0, 2.4, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
      c.restore();

      // Delicate continuous hand outline
      traceFullHandPath(c);
      c.strokeStyle = skin.line;
      c.lineWidth = 1.4;
      c.stroke();

      // Painted Nails
      for (var i = 0; i < NAILS_GEOM.length; i += 1) {
        paintSingleNail(c, NAILS_GEOM[i], st.nails[i]);

        // Highlight halo for Single finger edit mode (not exported in image)
        if (!exportCaption && st.paintMode === "single" && st.selectedFinger === i) {
          c.save();
          c.translate(NAILS_GEOM[i].lx, NAILS_GEOM[i].ly);
          c.rotate(NAILS_GEOM[i].ang);
          traceNailPath(c, NAILS_GEOM[i].w + 4, NAILS_GEOM[i].h + 4, st.activeShape);
          c.strokeStyle = "#B69A69";
          c.lineWidth = 2;
          c.setLineDash([4, 3]);
          c.stroke();
          c.restore();
        }
      }

      c.restore();

      if (exportCaption) {
        c.fillStyle = "rgba(36, 75, 59, 0.92)";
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
      off.width = 440;
      off.height = 520;
      var octx = off.getContext("2d");
      drawHand(octx, 440, 520, summary.slice(0, 48));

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
            btn.textContent = "✓ " + getStrings().applied_badge;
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
