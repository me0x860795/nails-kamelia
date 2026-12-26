(function () {
  "use strict";

  var U = window.KameliaUtils;
  var DAY_ORDER = [
    { dow: 1, label: "Luni" },
    { dow: 2, label: "Marți" },
    { dow: 3, label: "Miercuri" },
    { dow: 4, label: "Joi" },
    { dow: 5, label: "Vineri" },
    { dow: 6, label: "Sâmbătă" },
    { dow: 0, label: "Duminică" },
  ];

  var STATUS_BADGES = {
    pending: { label: "În așteptare", cls: "bg-amber-100 text-amber-800 border-amber-200" },
    confirmed: { label: "Confirmată", cls: "bg-[#ECF2EF] text-[#244B3B] border-[#244B3B]/35" },
    completed: { label: "Finalizată", cls: "bg-emerald-100 text-emerald-900 border-emerald-300" },
    cancelled: { label: "Anulată", cls: "bg-rose-100 text-rose-800 border-rose-200" },
    no_show: { label: "Neprezentare", cls: "bg-stone-200 text-stone-700 border-stone-300" },
  };

  var state = {
    owner: null,
    authVia: null,
    security: {},
    activeTab: "dashboard",
    dashPeriod: "month",
    dashScheduleDate: "",
    dashBookings: [],
    bkView: "day",
    bkAnchorDate: "",
    bookings: [],
    clients: [],
    activeClientKey: null,
    staff: [],
    services: [],
    works: [],
    worksCursor: null,
    worksHasMore: false,
    reviews: [],
    promos: [],
    activePromoId: null,
    promoEntries: [],
    translations: [],
    settings: {},
    auditLogs: [],
    // Form media buffers
    stPhotoFile: null,
    stRemovePhoto: false,
    svcImgFile: null,
    svcRemoveImg: false,
    preparedWorks: [],
    slugTouched: false,
  };

  function getChisinauTodayIso() {
    try {
      var s = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Chisinau",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    } catch (_) {}
    return new Date().toISOString().slice(0, 10);
  }

  function addDaysIso(dateStr, delta) {
    var d = new Date(dateStr + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  }

  function showToast(msg, isError) {
    var box = document.getElementById("toast");
    if (!box) return;
    box.textContent = msg;
    box.className =
      "fixed bottom-5 right-5 z-[95] max-w-sm px-4 py-3 rounded-2xl text-[13px] font-semibold shadow-xl text-white " +
      (isError ? "bg-rose-700" : "bg-[#282824]");
    box.classList.remove("hidden");
    window.clearTimeout(box._timer);
    box._timer = window.setTimeout(function () {
      box.classList.add("hidden");
    }, 3600);
  }

  function slugify(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 72);
  }

  function formatUtcToChisinau(iso) {
    if (!iso) return "";
    try {
      var clean = String(iso).indexOf("T") !== -1 ? iso : String(iso).replace(" ", "T") + "Z";
      return new Intl.DateTimeFormat("ro-RO", {
        timeZone: "Europe/Chisinau",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(clean));
    } catch (_) {
      return String(iso);
    }
  }

  function toDatetimeLocalVal(iso) {
    if (!iso) return "";
    var clean = String(iso).indexOf("T") !== -1 ? iso : String(iso).replace(" ", "T") + "Z";
    var d = new Date(clean);
    if (Number.isNaN(d.getTime())) return "";
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function localValToIso(val) {
    if (!val) return "";
    var d = new Date(val);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  }

  // Photo lightbox preview helper
  function openAdminPhotoModal(url, caption) {
    var modal = document.getElementById("modalAdminPhoto");
    var img = document.getElementById("adminPhotoImg");
    var cap = document.getElementById("adminPhotoCap");
    if (!modal || !img || !url) return;
    img.src = url;
    img.alt = caption || "Previzualizare imagine";
    if (cap) cap.textContent = caption || "";
    modal.classList.remove("hidden");
  }

  document.getElementById("modalAdminPhoto")?.addEventListener("click", function (ev) {
    if (ev.target === this) this.classList.add("hidden");
  });

  function renderInspoBadgeHtml(bk) {
    var hasImg = Boolean(bk.inspiration_image_url);
    var hasNote = Boolean(bk.inspiration_note);
    if (!hasImg && !hasNote) return "";
    var safeImg = hasImg ? U.sanitizeUrl(bk.inspiration_image_url, "") : "";
    var label = bk.inspiration_note || "Model de stil atașat";
    return (
      '<div class="mt-1.5 flex items-center gap-2 pt-1.5 border-t border-[#E8E0D4]/60">' +
      (safeImg
        ? '<img src="' + U.escapeHtml(safeImg) + '" alt="Model" class="w-8 h-8 rounded-lg object-cover border border-[#E8E0D4] bg-white shrink-0">'
        : '<span class="w-6 h-6 rounded-md bg-[#ECF2EF] text-[#244B3B] flex items-center justify-center text-[11px] shrink-0">💅</span>') +
      '  <span class="text-[11px] text-[#244B3B] font-semibold truncate">' + U.escapeHtml(label) + "</span>" +
      "</div>"
    );
  }

  // Modal close helpers
  document.querySelectorAll("[data-close-modal]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var id = btn.getAttribute("data-close-modal");
      var el = id ? document.getElementById(id) : null;
      if (el) el.classList.add("hidden");
    });
  });

  // Sidebar logo keeps owner in Admin and navigates to Dashboard
  document.getElementById("adminLogoHomeLink")?.addEventListener("click", function (ev) {
    if (state.owner) {
      ev.preventDefault();
      switchTab("dashboard");
    }
  });

  // Mobile sidebar toggle
  document.getElementById("mobileSidebarBtn")?.addEventListener("click", function () {
    var sb = document.getElementById("adminSidebar");
    if (sb) sb.classList.toggle("hidden");
  });

  // Navigation switching
  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll(".admin-nav").forEach(function (btn) {
      var on = btn.getAttribute("data-tab") === tab;
      btn.className =
        "admin-nav w-full text-left px-3.5 py-2.5 rounded-xl text-[13px] font-semibold flex items-center justify-between transition " +
        (on ? "bg-[#244B3B] text-white shadow-sm" : "text-[#282824] hover:bg-[#FCFBF8]");
    });
    document.querySelectorAll(".tab-panel").forEach(function (sec) {
      sec.classList.toggle("hidden", sec.id !== "panel-" + tab);
    });
    if (window.innerWidth < 1024) {
      document.getElementById("adminSidebar")?.classList.add("hidden");
    }

    if (tab === "dashboard") loadDashboard();
    else if (tab === "bookings") loadBookings();
    else if (tab === "clients") loadClients();
    else if (tab === "staff") { renderStaffChecklist(); renderStaffList(); }
    else if (tab === "services") { renderServiceStaffChecklist(); renderServicesList(); }
    else if (tab === "works") { populateWorkStaffSelect(); loadAdminWorks(true); }
    else if (tab === "reviews") loadAdminReviews();
    else if (tab === "promos") loadPromos();
    else if (tab === "translations") loadTranslations();
    else if (tab === "settings") loadSettings();
    else if (tab === "security") loadSecurityPanel();
    else if (tab === "audit") loadAuditLogs();
    else if (tab === "telegram") loadTelegramPanel();
  }

  document.getElementById("sidebarQuickBookingBtn")?.addEventListener("click", function () {
    openManualBookingModal(state.dashScheduleDate || getChisinauTodayIso(), "");
  });
  document.getElementById("sidebarQuickStaffBtn")?.addEventListener("click", function () {
    switchTab("staff");
    document.getElementById("staffResetBtn")?.click();
    document.getElementById("staffForm")?.scrollIntoView({ behavior: "smooth" });
  });
  document.getElementById("dashQuickAddBkBtn")?.addEventListener("click", function () {
    openManualBookingModal(state.dashScheduleDate || getChisinauTodayIso(), "");
  });
  document.getElementById("dashSchedPrev")?.addEventListener("click", function () {
    state.dashScheduleDate = addDaysIso(state.dashScheduleDate || getChisinauTodayIso(), -1);
    renderDashScheduleAndUpcoming();
  });
  document.getElementById("dashSchedToday")?.addEventListener("click", function () {
    state.dashScheduleDate = getChisinauTodayIso();
    renderDashScheduleAndUpcoming();
  });
  document.getElementById("dashSchedNext")?.addEventListener("click", function () {
    state.dashScheduleDate = addDaysIso(state.dashScheduleDate || getChisinauTodayIso(), 1);
    renderDashScheduleAndUpcoming();
  });

  document.querySelectorAll(".admin-nav").forEach(function (btn) {
    btn.addEventListener("click", function () {
      switchTab(btn.getAttribute("data-tab"));
    });
  });

  // ======================== AUTHENTICATION & SECURITY GATE ========================
  async function initAdmin() {
    var qp = new URLSearchParams(window.location.search);
    var resetToken = qp.get("reset_token");

    if (resetToken) {
      document.getElementById("ownerLoginForm").classList.add("hidden");
      document.getElementById("resetRequestForm").classList.add("hidden");
      document.getElementById("resetConfirmForm").classList.remove("hidden");
      return;
    }

    try {
      var auth = await U.apiFetch("/api/auth");
      state.security = auth.security || {};
      if (auth.authenticated && auth.owner) {
        state.owner = auth.owner;
        state.authVia = auth.auth_via;
        enterAuthenticatedShell();
        return;
      }

      if (state.security.zero_trust_only) {
        document.getElementById("ownerLoginForm").classList.add("hidden");
        document.getElementById("authZeroTrustNotice").classList.remove("hidden");
        document.getElementById("authZtDesc").textContent =
          "Autentificarea prin parolă este dezactivată de OWNER. Intră exclusiv prin Cloudflare Zero Trust Access.";
      } else {
        if (!state.security.has_password || state.security.zero_trust_logout_url) {
          document.getElementById("authZeroTrustNotice").classList.remove("hidden");
        }
        if (state.security.totp_enabled) {
          document.getElementById("loginTotpWrap").classList.remove("hidden");
          document.getElementById("loginTotp").required = true;
        }
      }
      var swBtn = document.getElementById("zeroTrustSwitchBtn");
      if (swBtn && state.security.zero_trust_logout_url) {
        swBtn.href = state.security.zero_trust_logout_url;
        swBtn.classList.remove("hidden");
      }
    } catch (err) {
      showToast(err.message || "Eroare verificare sesiune.", true);
    }
  }

  function enterAuthenticatedShell() {
    document.getElementById("authScreen").classList.add("hidden");
    document.getElementById("adminShell").classList.remove("hidden");
    document.getElementById("ownerBadgeText").textContent = "OWNER · " + (state.owner?.email || "");

    if (U && U.initChisinauClock) {
      U.initChisinauClock(document.getElementById("adminChisinauClock"), "ro");
    }

    var alerts = [];
    if (!state.security.has_password && !state.security.zero_trust_only) {
      alerts.push("Setează o parolă locală OWNER în 11. Securitate OWNER.");
    }
    if (!state.security.totp_enabled && !state.security.zero_trust_only) {
      alerts.push("Securitate recomandată: Autentificarea în 2 pași (2FA Authenticator) este INACTIVĂ!");
    }
    var banner = document.getElementById("adminNotifBanner");
    if (alerts.length > 0) {
      banner.innerHTML =
        '<span>' + U.escapeHtml(alerts.join(" • ")) + "</span>" +
        '<button id="bannerGoSecBtn" type="button" class="px-3 py-1 rounded-full bg-amber-900 text-white text-[11px] font-bold shrink-0">Activează acum &rarr;</button>';
      banner.classList.remove("hidden");
      document.getElementById("bannerGoSecBtn")?.addEventListener("click", function () {
        switchTab("security");
        if (!state.security.totp_enabled) {
          document.getElementById("totpSetupBtn")?.click();
        }
      });
    } else {
      banner.classList.add("hidden");
    }

    state.bkAnchorDate = getChisinauTodayIso();
    state.dashScheduleDate = state.bkAnchorDate;
    var anchorInput = document.getElementById("bkAnchorDate");
    if (anchorInput) anchorInput.value = state.bkAnchorDate;

    buildScheduleGridInputs();
    Promise.allSettled([loadStaff(), loadServices(), loadAdminReviews(), loadSettings()]).then(function () {
      switchTab("dashboard");
    });
  }

  document.getElementById("ownerLoginForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var errEl = document.getElementById("loginError");
    var btn = document.getElementById("loginSubmitBtn");
    errEl.classList.add("hidden");
    btn.disabled = true;
    try {
      await U.apiFetch("/api/auth", {
        method: "POST",
        json: {
          action: "login",
          email: document.getElementById("loginEmail").value.trim(),
          password: document.getElementById("loginPassword").value,
          totp_code: document.getElementById("loginTotp").value.trim(),
        },
      });
      var check = await U.apiFetch("/api/auth");
      if (check.authenticated && check.owner) {
        state.owner = check.owner;
        state.authVia = check.auth_via;
        state.security = check.security || {};
        enterAuthenticatedShell();
      }
    } catch (err) {
      errEl.textContent = err.message || "Autentificare eșuată.";
      errEl.classList.remove("hidden");
      if (err.message && err.message.indexOf("2FA") !== -1) {
        document.getElementById("loginTotpWrap").classList.remove("hidden");
      }
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("showResetRequestBtn")?.addEventListener("click", function () {
    document.getElementById("ownerLoginForm").classList.add("hidden");
    document.getElementById("resetRequestForm").classList.remove("hidden");
  });
  document.getElementById("backToLoginBtn")?.addEventListener("click", function () {
    document.getElementById("resetRequestForm").classList.add("hidden");
    document.getElementById("ownerLoginForm").classList.remove("hidden");
  });

  document.getElementById("resetRequestForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var st = document.getElementById("resetReqStatus");
    st.className = "hidden";
    try {
      var res = await U.apiFetch("/api/auth", {
        method: "POST",
        json: { action: "request_reset", email: document.getElementById("resetReqEmail").value.trim() },
      });
      st.textContent = res.message || "Link trimis.";
      st.className = "text-[12px] font-semibold text-[#244B3B] bg-[#ECF2EF] rounded-xl px-3.5 py-2";
    } catch (err) {
      st.textContent = err.message || "Nu s-a putut trimite linkul.";
      st.className = "text-[12px] font-semibold text-rose-700 bg-rose-50 rounded-xl px-3.5 py-2";
    }
  });

  document.getElementById("resetConfirmForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var st = document.getElementById("resetConfirmStatus");
    var token = new URLSearchParams(window.location.search).get("reset_token") || "";
    try {
      var res = await U.apiFetch("/api/auth", {
        method: "POST",
        json: {
          action: "confirm_reset",
          token: token,
          new_password: document.getElementById("resetNewPwd").value,
        },
      });
      st.textContent = res.message || "Parola a fost actualizată.";
      st.className = "text-[12px] font-semibold text-[#244B3B] bg-[#ECF2EF] rounded-xl px-3.5 py-2";
      window.setTimeout(function () {
        window.location.href = "/admin/";
      }, 1500);
    } catch (err) {
      st.textContent = err.message || "Eroare la resetarea parolei.";
      st.className = "text-[12px] font-semibold text-rose-700 bg-rose-50 rounded-xl px-3.5 py-2";
    }
  });

  document.getElementById("adminLogoutBtn")?.addEventListener("click", async function () {
    try {
      await U.apiFetch("/api/auth", { method: "POST", json: { action: "logout" } });
    } catch (_) {}
    if (state.authVia === "zero_trust" && state.security.zero_trust_logout_url) {
      window.location.href = state.security.zero_trust_logout_url;
    } else {
      window.location.href = "/admin/";
    }
  });

  // ======================== 1. DASHBOARD ========================
  document.querySelectorAll(".dash-period-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.dashPeriod = btn.getAttribute("data-dash-period");
      document.querySelectorAll(".dash-period-btn").forEach(function (b) {
        var on = b === btn;
        b.className = "dash-period-btn px-3.5 py-1.5 rounded-full text-[12px] font-semibold " + (on ? "bg-[#282824] text-white" : "border border-[#E8E0D4] bg-white");
      });
      loadDashboard();
    });
  });

  document.getElementById("dashCustomApplyBtn")?.addEventListener("click", function () {
    state.dashPeriod = "custom";
    loadDashboard();
  });

  function renderDashScheduleAndUpcoming() {
    var today = getChisinauTodayIso();
    var targetDate = state.dashScheduleDate || today;
    var lbl = document.getElementById("dashSchedDateLabel");
    if (lbl) lbl.textContent = targetDate;

    var miniCal = document.getElementById("dashMiniCal");
    if (miniCal) {
      var daysHtml = [];
      for (var d = 0; d < 7; d++) {
        var iso = addDaysIso(today, d);
        var dtObj = new Date(iso + "T12:00:00Z");
        var wdShort = new Intl.DateTimeFormat("ro-RO", { weekday: "short", timeZone: "UTC" }).format(dtObj).slice(0, 3);
        var dayNum = iso.slice(8, 10);
        var activeDay = iso === targetDate;
        var hasCount = state.dashBookings.some(function (b) { return b.local_date === iso && b.status !== "cancelled"; });
        daysHtml.push(
          '<button type="button" data-dash-cal="' + iso + '" class="py-1.5 rounded-xl text-center transition ' +
          (activeDay ? "bg-[#244B3B] text-white shadow-sm" : "hover:bg-[#FCFBF8] text-[#282824]") + '">' +
          '  <div class="text-[10px] uppercase ' + (activeDay ? "text-white/80" : "text-[#5A5952]") + '">' + U.escapeHtml(wdShort) + "</div>" +
          '  <div class="text-[13px] font-bold tabular-nums">' + U.escapeHtml(dayNum) + "</div>" +
          (hasCount ? '<div class="w-1 h-1 mx-auto rounded-full mt-0.5 ' + (activeDay ? "bg-[#B69A69]" : "bg-[#244B3B]") + '"></div>' : '<div class="h-1.5"></div>') +
          "</button>"
        );
      }
      miniCal.innerHTML = daysHtml.join("");
      miniCal.querySelectorAll("[data-dash-cal]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          state.dashScheduleDate = btn.getAttribute("data-dash-cal");
          renderDashScheduleAndUpcoming();
        });
      });
    }

    var schedBox = document.getElementById("dashDayScheduleGrid");
    if (schedBox) {
      var activeStaff = state.staff.filter(function (s) { return Number(s.is_active) === 1; });
      if (activeStaff.length === 0) activeStaff = state.staff.slice(0, 4);
      var dayBks = state.dashBookings.filter(function (b) { return b.local_date === targetDate && b.status !== "cancelled"; });
      var hours = ["08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00"];
      var colColors = [
        "bg-[#ECF2EF] border-[#244B3B]/35 text-[#244B3B]",
        "bg-[#F7F4EE] border-[#B69A69]/60 text-[#282824]",
        "bg-sky-50 border-sky-200 text-sky-900",
        "bg-amber-50 border-amber-200 text-amber-900",
      ];

      if (activeStaff.length === 0) {
        schedBox.innerHTML = '<p class="text-[13px] text-[#5A5952]">Adaugă cel puțin un specialist activ pentru a vedea programul pe coloane.</p>';
      } else {
        var headerCols = activeStaff.map(function (st, idx) {
          var dotClr = ["#244B3B", "#B69A69", "#0284c7", "#d97706"][idx % 4];
          var cnt = dayBks.filter(function (b) { return Number(b.staff_id) === Number(st.id); }).length;
          return '<div class="px-3 py-2 font-bold text-[12px] text-[#282824] flex items-center gap-1.5 border-l border-[#E8E0D4]"><span class="w-2 h-2 rounded-full shrink-0" style="background:' + dotClr + '"></span><span class="truncate">' + U.escapeHtml(st.name) + '</span><span class="ml-auto text-[10px] text-[#5A5952] tabular-nums">' + cnt + "</span></div>";
        }).join("");

        var rowsHtml = hours.map(function (hr) {
          var hh = hr.slice(0, 2);
          var cells = activeStaff.map(function (st, idx) {
            var slotBks = dayBks.filter(function (b) {
              return Number(b.staff_id) === Number(st.id) && String(b.local_time || "").slice(0, 2) === hh;
            });
            var pills = slotBks.map(function (b) {
              return (
                '<button type="button" data-dash-edit-bk="' + b.id + '" class="w-full text-left px-2 py-1.5 rounded-lg border text-[11px] leading-tight transition hover:shadow-sm ' + colColors[idx % colColors.length] + '">' +
                '  <div class="font-bold truncate">' + U.escapeHtml(b.local_time) + " · " + U.escapeHtml(b.client_name) + "</div>" +
                '  <div class="opacity-80 truncate">' + U.escapeHtml(b.service) + (b.inspiration_image_url || b.inspiration_note ? " · 💅 Model" : "") + "</div>" +
                "</button>"
              );
            }).join("");
            return '<div class="p-1 border-l border-[#E8E0D4] min-h-[44px] space-y-1">' + pills + "</div>";
          }).join("");

          return (
            '<div class="grid border-t border-[#E8E0D4]/65" style="grid-template-columns:60px repeat(' + activeStaff.length + ', minmax(135px, 1fr))">' +
            '  <div class="py-2 pr-2 text-right text-[11px] font-semibold text-[#5A5952] tabular-nums">' + hr + "</div>" +
            cells +
            "</div>"
          );
        }).join("");

        schedBox.innerHTML =
          '<div class="min-w-[520px] rounded-2xl border border-[#E8E0D4] bg-[#FCFBF8]/60 overflow-hidden">' +
          '  <div class="grid bg-[#FCFBF8]" style="grid-template-columns:60px repeat(' + activeStaff.length + ', minmax(135px, 1fr))">' +
          '    <div class="py-2 text-center text-[10px] font-bold uppercase text-[#5A5952]">Oră</div>' +
          headerCols +
          "  </div>" +
          rowsHtml +
          "</div>";
      }
    }

    var upBox = document.getElementById("dashUpcomingList");
    if (upBox) {
      var upcoming = state.dashBookings
        .filter(function (b) { return b.local_date >= targetDate && (b.status === "pending" || b.status === "confirmed"); })
        .slice(0, 12);
      upBox.innerHTML = upcoming.length
        ? upcoming.map(function (b) {
            var stBadge = STATUS_BADGES[b.status] || STATUS_BADGES.pending;
            return (
              '<button type="button" data-dash-edit-bk="' + b.id + '" class="w-full text-left p-3 rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4] hover:border-[#244B3B] transition space-y-1">' +
              '  <div class="flex items-center justify-between gap-2">' +
              '    <strong class="text-[13px] text-[#282824] truncate">' + U.escapeHtml(b.client_name) + "</strong>" +
              '    <span class="px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ' + stBadge.cls + '">' + U.escapeHtml(stBadge.label) + "</span>" +
              "  </div>" +
              '  <div class="text-[11.5px] font-medium text-[#244B3B] truncate">' + U.escapeHtml(b.service) + "</div>" +
              '  <div class="flex items-center justify-between text-[11px] text-[#5A5952] tabular-nums">' +
              "    <span>" + U.escapeHtml(b.local_date + " · " + b.local_time) + " · " + U.escapeHtml(b.staff_name || b.staff_name_snapshot || "") + "</span>" +
              (Number(b.paid_amount_mdl) > 0 ? '<strong class="text-[#282824]">' + Number(b.paid_amount_mdl) + " MDL</strong>" : "") +
              "  </div>" +
              renderInspoBadgeHtml(b) +
              "</button>"
            );
          }).join("")
        : '<p class="text-[13px] text-[#5A5952] py-4 text-center">Nicio programare activă din această zi înainte.</p>';
    }

    document.querySelectorAll("[data-dash-edit-bk]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var bid = Number(btn.getAttribute("data-dash-edit-bk"));
        if (!state.bookings.some(function (b) { return Number(b.id) === bid; })) {
          var found = state.dashBookings.find(function (b) { return Number(b.id) === bid; });
          if (found) state.bookings.push(found);
        }
        openEditBookingModal(bid);
      });
    });
  }

  async function loadDashboard() {
    try {
      var today = getChisinauTodayIso();
      if (!state.dashScheduleDate) state.dashScheduleDate = today;
      var qs = new URLSearchParams({ period: state.dashPeriod });
      if (state.dashPeriod === "custom") {
        var f = document.getElementById("dashFrom").value;
        var t = document.getElementById("dashTo").value;
        if (f && t) {
          qs.set("from", f);
          qs.set("to", t);
        }
      }
      var schedQs = new URLSearchParams({ date_from: addDaysIso(today, -1), date_to: addDaysIso(today, 14) });
      var results = await Promise.all([
        U.apiFetch("/api/dashboard?" + qs.toString()),
        U.apiFetch("/api/bookings?" + schedQs.toString()),
      ]);
      var res = results[0] || {};
      state.dashBookings = (results[1] && results[1].bookings) || [];
      var sum = res.summary || {};
      var fin = res.financials || {};

      var badgeBk = document.getElementById("badgePendingBk");
      if (badgeBk) {
        badgeBk.textContent = String(sum.pending || 0);
        badgeBk.classList.toggle("hidden", !(sum.pending > 0));
      }

      var heroCards = [
        { lbl: "Programări Azi", val: sum.today_bookings || 0, sub: res.today || today, bg: "bg-[#244B3B] text-white" },
        { lbl: "Viitoare Active", val: sum.upcoming_bookings || 0, sub: (sum.pending || 0) + " în așteptare · " + (sum.confirmed || 0) + " conf.", bg: "bg-[#B69A69] text-[#282824]" },
        { lbl: "Cliente Unice", val: sum.unique_clients || 0, sub: "Contacte distincte (perioadă)", bg: "bg-[#282824] text-white" },
        { lbl: "Grad Ocupare", val: (sum.occupancy_pct || 0) + "%", sub: (sum.booked_minutes || 0) + " / " + (sum.scheduled_minutes || 0) + " min", bg: "bg-gradient-to-br from-[#244B3B] to-[#3B6E59] text-white" },
      ];
      var heroEl = document.getElementById("dashHeroCards");
      if (heroEl) {
        heroEl.innerHTML = heroCards.map(function (c) {
          return (
            '<div class="rounded-[20px] p-4 sm:p-5 shadow-sm space-y-1 ' + c.bg + '">' +
            '  <div class="text-[11px] font-bold uppercase tracking-wider opacity-85">' + U.escapeHtml(c.lbl) + "</div>" +
            '  <div class="font-editorial text-[34px] font-bold leading-none tabular-nums pt-0.5">' + U.escapeHtml(String(c.val)) + "</div>" +
            '  <div class="text-[11px] opacity-80 pt-1">' + U.escapeHtml(c.sub) + "</div>" +
            "</div>"
          );
        }).join("");
      }

      var kpis = [
        { lbl: "Total perioadă", val: sum.period_total || 0, sub: "Toate statusurile" },
        { lbl: "În așteptare", val: sum.pending || 0, sub: "Necesită confirmare" },
        { lbl: "Confirmate", val: sum.confirmed || 0, sub: "Programări validate" },
        { lbl: "Finalizate", val: sum.completed || 0, sub: "Servicii realizate" },
        { lbl: "Anulate", val: sum.cancelled || 0, sub: "În perioada selectată" },
        { lbl: "Neprezentări", val: sum.no_show || 0, sub: "Monitorizare disciplină" },
      ];
      document.getElementById("dashKpis").innerHTML = kpis
        .map(function (k) {
          return (
            '<div class="adm-card p-3.5 space-y-0.5">' +
            '  <div class="text-[10px] font-bold uppercase tracking-wider text-[#5A5952]">' + U.escapeHtml(k.lbl) + "</div>" +
            '  <div class="font-editorial text-[24px] font-bold text-[#282824] tabular-nums">' + U.escapeHtml(String(k.val)) + "</div>" +
            '  <div class="text-[10px] text-[#5A5952]">' + U.escapeHtml(k.sub) + "</div>" +
            "</div>"
          );
        })
        .join("");

      renderDashScheduleAndUpcoming();

      var topSvcs = res.top_services || [];
      document.getElementById("dashTopServices").innerHTML = topSvcs.length
        ? topSvcs
            .map(function (s) {
              return (
                '<div class="flex items-center justify-between gap-3 py-2 border-b border-[#E8E0D4]/60 last:border-0">' +
                '  <span class="font-semibold text-[#282824] truncate">' + U.escapeHtml(s.name) + "</span>" +
                '  <span class="shrink-0 text-[12px] font-bold text-[#244B3B] tabular-nums">' + s.bookings_count + " prog." + (s.revenue_mdl > 0 ? " · " + s.revenue_mdl + " MDL" : "") + "</span>" +
                "</div>"
              );
            })
            .join("")
        : '<p class="text-[#5A5952]">Încă nu există programări în această perioadă.</p>';

      var staffAct = res.staff_activity || [];
      document.getElementById("dashStaffActivity").innerHTML = staffAct.length
        ? staffAct
            .map(function (st) {
              return (
                '<div class="flex items-center justify-between gap-3 py-2 border-b border-[#E8E0D4]/60 last:border-0">' +
                '  <span class="font-semibold text-[#282824]">' + U.escapeHtml(st.staff_name) + (st.is_active ? "" : " (inactiv)") + "</span>" +
                '  <span class="shrink-0 text-[12px] tabular-nums text-[#5A5952]">' + st.total_bookings + " total · " + st.completed_bookings + " finaliz. · " + st.booked_minutes + " min" + (st.revenue_mdl > 0 ? " · " + st.revenue_mdl + " MDL" : "") + "</span>" +
                "</div>"
              );
            })
            .join("")
        : '<p class="text-[#5A5952]">Nu există date.</p>';

      var finBox = document.getElementById("dashFinancials");
      if (!fin.has_payment_data) {
        finBox.innerHTML =
          '<div class="rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4] p-4 text-[#5A5952]">' +
          "Nicio încasare reală înregistrată încă. Veniturile financiare sunt calculate exclusiv din programările marcate ca „Achitat” sau „Avans” cu suma reală introdusă." +
          "</div>";
      } else {
        finBox.innerHTML =
          '<div class="grid sm:grid-cols-3 gap-4">' +
          '  <div class="rounded-2xl bg-[#ECF2EF] border border-[#244B3B]/30 p-4">' +
          '    <div class="text-[11px] uppercase font-bold text-[#244B3B]">Total încasări reale (perioadă)</div>' +
          '    <div class="font-editorial text-[32px] font-bold text-[#282824] tabular-nums">' + U.escapeHtml(String(fin.total_paid_mdl || 0)) + " MDL</div>" +
          '    <div class="text-[11px] text-[#5A5952]">' + (fin.paid_entries_count || 0) + " programări achitate</div>" +
          "  </div>" +
          '  <div class="rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4] p-4 space-y-1">' +
          '    <div class="text-[11px] uppercase font-bold text-[#5A5952]">Încasări zilnice recente</div>' +
          (fin.daily || []).slice(0, 5).map(function (d) { return '<div class="flex justify-between tabular-nums"><span>' + U.escapeHtml(d.day) + "</span><strong>" + d.total_mdl + " MDL</strong></div>"; }).join("") +
          "  </div>" +
          '  <div class="rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4] p-4 space-y-1">' +
          '    <div class="text-[11px] uppercase font-bold text-[#5A5952]">Încasări lunare</div>' +
          (fin.monthly || []).slice(0, 5).map(function (m) { return '<div class="flex justify-between tabular-nums"><span>' + U.escapeHtml(m.month) + "</span><strong>" + m.total_mdl + " MDL</strong></div>"; }).join("") +
          "  </div>" +
          "</div>";
      }
    } catch (err) {
      showToast(err.message || "Eroare la încărcarea dashboard-ului.", true);
    }
  }

  // ======================== 2. PROGRAMĂRI & CALENDAR ========================
  document.querySelectorAll(".bk-view-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.bkView = btn.getAttribute("data-bk-view");
      document.querySelectorAll(".bk-view-btn").forEach(function (b) {
        var on = b === btn;
        b.className = "bk-view-btn px-3 py-1.5 rounded-full text-[12px] font-semibold " + (on ? "bg-[#282824] text-white" : "bg-[#FCFBF8] border border-[#E8E0D4]");
      });
      loadBookings();
    });
  });

  document.getElementById("bkCalPrev")?.addEventListener("click", function () {
    var d = state.bkAnchorDate || getChisinauTodayIso();
    state.bkAnchorDate = state.bkView === "day" ? addDaysIso(d, -1) : (state.bkView === "week" ? addDaysIso(d, -7) : addDaysIso(d.slice(0, 7) + "-15", -28).slice(0, 7) + "-01");
    document.getElementById("bkAnchorDate").value = state.bkAnchorDate;
    loadBookings();
  });

  document.getElementById("bkCalNext")?.addEventListener("click", function () {
    var d = state.bkAnchorDate || getChisinauTodayIso();
    state.bkAnchorDate = state.bkView === "day" ? addDaysIso(d, 1) : (state.bkView === "week" ? addDaysIso(d, 7) : addDaysIso(d.slice(0, 7) + "-15", 28).slice(0, 7) + "-01");
    document.getElementById("bkAnchorDate").value = state.bkAnchorDate;
    loadBookings();
  });

  document.getElementById("bkAnchorDate")?.addEventListener("change", function () {
    state.bkAnchorDate = this.value || getChisinauTodayIso();
    loadBookings();
  });
  document.getElementById("bkFilterStaff")?.addEventListener("change", loadBookings);
  document.getElementById("bkFilterStatus")?.addEventListener("change", loadBookings);
  document.getElementById("bkSearchQ")?.addEventListener("input", function () {
    window.clearTimeout(this._t);
    this._t = window.setTimeout(loadBookings, 260);
  });

  function computeCalendarWindow() {
    var anchor = state.bkAnchorDate || getChisinauTodayIso();
    if (state.bkView === "day") return { from: anchor, to: anchor };
    if (state.bkView === "week") {
      var dow = new Date(anchor + "T12:00:00Z").getUTCDay();
      var monOff = dow === 0 ? -6 : 1 - dow;
      var from = addDaysIso(anchor, monOff);
      return { from: from, to: addDaysIso(from, 6) };
    }
    if (state.bkView === "month") {
      var ym = anchor.slice(0, 7);
      var y = Number(ym.slice(0, 4));
      var m = Number(ym.slice(5, 7));
      var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return { from: ym + "-01", to: ym + "-" + String(last).padStart(2, "0") };
    }
    return { from: "", to: "" };
  }

  var calIntegrationsLoaded = false;

  async function loadCalendarIntegrations(rotate) {
    try {
      var res = await U.apiFetch("/api/calendar-ics" + (rotate ? "?rotate=1" : ""), { method: "POST" });
      calIntegrationsLoaded = true;
      state.calFeedUrl = res.feed_url || "";
      var urlInput = document.getElementById("bkCalFeedUrl");
      var subLink = document.getElementById("bkGcalSubLink");
      if (urlInput) urlInput.value = res.feed_url || "";
      if (subLink) subLink.href = res.google_subscribe_url || "#";

      var integ = res.integrations || {};
      var emailEl = document.getElementById("bkIntEmailBadge");
      if (emailEl) {
        var emailOk = Boolean(integ.email_configured || integ.gmail_configured || integ.zoho_configured);
        var provLbl = integ.gmail_configured ? "Gmail Studio" : (integ.zoho_configured ? "Zoho" : "Gmail Studio");
        emailEl.textContent = emailOk
          ? ("Email (" + provLbl + "): Activ ✓")
          : "Email: Neconfigurat (GMAIL_WEBHOOK_URL)";
        emailEl.className = "px-2.5 py-1 rounded-full border text-[11px] font-semibold " +
          (emailOk ? "bg-[#ECF2EF] text-[#244B3B] border-[#244B3B]/25" : "bg-amber-50 text-amber-800 border-amber-200");
      }
      var calEl = document.getElementById("bkIntCalBadge");
      if (calEl) {
        calEl.textContent = integ.cal_api_configured ? "Cal.com API: Sincronizare automată ✓" : "Cal.com API: Neconfigurat (CAL_API_KEY)";
        calEl.className = "px-2.5 py-1 rounded-full border text-[11px] font-semibold " +
          (integ.cal_api_configured ? "bg-[#ECF2EF] text-[#244B3B] border-[#244B3B]/25" : "bg-amber-50 text-amber-800 border-amber-200");
      }
      var tgEl = document.getElementById("bkIntTgBadge");
      if (tgEl) {
        tgEl.textContent = integ.telegram_configured ? "Telegram: Activ ✓" : "Telegram: Neconfigurat";
        tgEl.className = "px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer transition " +
          (integ.telegram_configured ? "bg-[#ECF2EF] text-[#244B3B] border-[#244B3B]/25 hover:border-[#244B3B]" : "bg-stone-100 text-stone-700 border-stone-200 hover:border-[#244B3B]");
      }
      if (rotate) showToast("Link secret Google Calendar regenerat!");
    } catch (_) {
      // ignore background badge failure
    }
  }

  document.getElementById("bkCalCopyBtn")?.addEventListener("click", async function () {
    var val = document.getElementById("bkCalFeedUrl")?.value || "";
    if (!val) {
      await loadCalendarIntegrations(false);
      val = document.getElementById("bkCalFeedUrl")?.value || "";
    }
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      showToast("Linkul .ics a fost copiat! Adaugă-l în Google Calendar → Other calendars → From URL.");
    } catch (_) {
      showToast("Copiază linkul din câmpul de mai jos.");
    }
  });

  document.getElementById("bkCalRotateBtn")?.addEventListener("click", function () {
    if (!window.confirm("Regenerezi linkul secret de calendar? Linkul vechi va înceta să funcționeze.")) return;
    loadCalendarIntegrations(true);
  });

  async function loadBookings() {
    var box = document.getElementById("bookingsViewContainer");
    if (!box) return;
    if (!calIntegrationsLoaded) {
      loadCalendarIntegrations(false);
    }
    var win = computeCalendarWindow();
    var qs = new URLSearchParams();
    if (win.from) qs.set("from", win.from);
    if (win.to) qs.set("to", win.to);
    var stf = document.getElementById("bkFilterStaff").value;
    var st = document.getElementById("bkFilterStatus").value;
    var q = document.getElementById("bkSearchQ").value.trim();
    if (stf) qs.set("staff_id", stf);
    if (st) qs.set("status", st);
    if (q) qs.set("q", q);

    try {
      var res = await U.apiFetch("/api/bookings?" + qs.toString());
      state.bookings = res.bookings || [];
      await renderBookingsView(win);
    } catch (err) {
      box.innerHTML = '<p class="text-rose-700 text-[13px]">' + U.escapeHtml(err.message || "Eroare la încărcare.") + "</p>";
    }
  }

  function bookingPillHtml(bk, compact) {
    var sb = STATUS_BADGES[bk.status] || STATUS_BADGES.pending;
    return (
      '<button type="button" data-edit-booking="' + bk.id + '" class="w-full text-left p-2.5 rounded-xl border transition hover:shadow-sm ' + sb.cls + '">' +
      '  <div class="flex items-center justify-between gap-2">' +
      '    <span class="font-bold text-[12px] tabular-nums">' + U.escapeHtml(bk.local_time || "") + (compact ? "" : " (" + (bk.duration_min || 60) + " min)") + "</span>" +
      '    <span class="text-[10px] font-bold uppercase">' + U.escapeHtml(sb.label) + "</span>" +
      "  </div>" +
      '  <div class="text-[12px] font-bold text-[#282824] truncate mt-0.5">' + U.escapeHtml(bk.client_name) + "</div>" +
      (compact ? (bk.inspiration_image_url || bk.inspiration_note ? '<div class="text-[10px] font-semibold text-[#244B3B] truncate">💅 Model</div>' : "") : '<div class="text-[11px] opacity-85 truncate">' + U.escapeHtml(bk.service) + " · " + U.escapeHtml(bk.staff_name || bk.staff_name_snapshot || "") + "</div>" + renderInspoBadgeHtml(bk)) +
      "</button>"
    );
  }

  async function renderBookingsView(win) {
    var box = document.getElementById("bookingsViewContainer");
    var list = state.bookings || [];

    if (state.bkView === "day") {
      var freeSlotsHtml = "";
      var firstSvc = state.services[0];
      if (firstSvc) {
        try {
          var stf = document.getElementById("bkFilterStaff").value || "all";
          var avail = await U.apiFetch("/api/availability?service_id=" + firstSvc.id + "&date=" + encodeURIComponent(win.from) + "&staff_id=" + encodeURIComponent(stf));
          if (avail.slots && avail.slots.length > 0) {
            freeSlotsHtml =
              '<div class="pt-4 border-t border-[#E8E0D4]/50 space-y-2">' +
              '  <div class="text-[11px] font-bold uppercase tracking-wider text-[#244B3B]">Ore libere pe ' + U.escapeHtml(win.from) + " (click pentru programare manuală):</div>" +
              '  <div class="flex flex-wrap gap-1.5">' +
              avail.slots.map(function (sl) {
                return '<button type="button" data-quick-slot="' + U.escapeHtml(sl.time) + '" class="px-3 py-1.5 rounded-lg bg-[#ECF2EF] border border-[#244B3B]/40 text-[#244B3B] text-[12px] font-bold tabular-nums hover:bg-[#244B3B] hover:text-white transition">' + U.escapeHtml(sl.time) + "</button>";
              }).join("") +
              "  </div>" +
              "</div>";
          } else {
            freeSlotsHtml = '<div class="pt-3 text-[12px] text-[#282824]/60">Fără intervale libere afișate pe ' + U.escapeHtml(win.from) + ".</div>";
          }
        } catch (_) {}
      }

      box.innerHTML =
        '<div class="space-y-4">' +
        '  <div class="flex items-center justify-between"><h3 class="font-editorial text-[22px] font-bold text-[#282824]">Ziua ' + U.escapeHtml(win.from) + ' (Europe/Chisinau)</h3><span class="text-[12px] font-semibold text-[#282824]/65">' + list.length + " programări</span></div>" +
        (list.length > 0
          ? '<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">' + list.map(function (b) { return bookingPillHtml(b, false); }).join("") + "</div>"
          : '<div class="p-6 rounded-2xl bg-[#FCFBF8] text-center text-[13px] text-[#282824]/65">Nicio programare înregistrată pe această zi.</div>') +
        freeSlotsHtml +
        "</div>";
    } else if (state.bkView === "week") {
      var cols = [];
      for (var i = 0; i < 7; i += 1) {
        var dayIso = addDaysIso(win.from, i);
        var dayItems = list.filter(function (b) { return b.local_date === dayIso; });
        cols.push(
          '<div class="rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4]/60 p-3 space-y-2 min-w-0">' +
          '  <div class="flex items-center justify-between border-b border-[#E8E0D4]/50 pb-1.5">' +
          '    <button type="button" data-jump-day="' + dayIso + '" class="text-[12px] font-bold text-[#282824] hover:text-[#244B3B] tabular-nums">' + U.escapeHtml(dayIso) + "</button>" +
          '    <span class="text-[11px] text-[#282824]/60">' + dayItems.length + "</span>" +
          "  </div>" +
          '  <div class="space-y-1.5">' +
          (dayItems.length > 0 ? dayItems.map(function (b) { return bookingPillHtml(b, true); }).join("") : '<div class="text-[11px] text-[#282824]/40 py-2">Liber</div>') +
          "  </div>" +
          "</div>"
        );
      }
      box.innerHTML = '<div class="grid md:grid-cols-7 gap-2.5">' + cols.join("") + "</div>";
    } else if (state.bkView === "month") {
      var ym = win.from.slice(0, 7);
      var y = Number(ym.slice(0, 4));
      var m = Number(ym.slice(5, 7));
      var firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
      var lead = firstDow === 0 ? 6 : firstDow - 1;
      var daysCount = new Date(Date.UTC(y, m, 0)).getUTCDate();
      var cells = [];
      for (var bl = 0; bl < lead; bl += 1) cells.push('<div class="min-h-[84px] rounded-xl bg-[#FCFBF8]/40"></div>');
      for (var d = 1; d <= daysCount; d += 1) {
        var iso = ym + "-" + String(d).padStart(2, "0");
        var items = list.filter(function (b) { return b.local_date === iso; });
        cells.push(
          '<div class="min-h-[92px] rounded-xl border border-[#E8E0D4]/55 bg-[#FCFBF8] p-2 flex flex-col justify-between gap-1">' +
          '  <div class="flex items-center justify-between">' +
          '    <button type="button" data-jump-day="' + iso + '" class="text-[12px] font-bold text-[#282824] hover:text-[#244B3B]">' + d + "</button>" +
          (items.length > 0 ? '<span class="px-1.5 py-0.5 rounded-full bg-[#244B3B] text-white text-[10px] font-bold">' + items.length + "</span>" : "") +
          "  </div>" +
          '  <div class="space-y-1">' +
          items.slice(0, 2).map(function (b) {
            return '<button type="button" data-edit-booking="' + b.id + '" class="block w-full text-left truncate text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white border border-[#E8E0D4]/60">' + U.escapeHtml(b.local_time + " " + b.client_name) + "</button>";
          }).join("") +
          "  </div>" +
          "</div>"
        );
      }
      box.innerHTML =
        '<div class="grid grid-cols-7 gap-2 text-center text-[11px] font-bold uppercase text-[#282824]/55 mb-2">' +
        DAY_ORDER.map(function (d) { return "<div>" + d.label + "</div>"; }).join("") +
        '</div><div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">' + cells.join("") + "</div>";
    } else {
      box.innerHTML = list.length > 0
        ? '<div class="space-y-2.5">' + list.map(function (b) {
            var sb = STATUS_BADGES[b.status] || STATUS_BADGES.pending;
            return (
              '<div class="rounded-2xl border border-[#E8E0D4]/65 bg-[#FCFBF8] p-4 flex flex-wrap items-center justify-between gap-3">' +
              '  <div class="space-y-0.5 min-w-0">' +
              '    <div class="flex flex-wrap items-center gap-2">' +
              '      <span class="font-bold text-[13px] tabular-nums text-[#282824]">' + U.escapeHtml(b.local_date + " " + b.local_time) + "</span>" +
              '      <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ' + sb.cls + '">' + U.escapeHtml(sb.label) + "</span>" +
              (b.payment_status !== "unpaid" ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">' + U.escapeHtml(b.paid_amount_mdl + " MDL") + "</span>" : "") +
              "    </div>" +
              '    <div class="text-[13px] font-bold text-[#282824]">' + U.escapeHtml(b.client_name) + " · " + U.escapeHtml(b.client_phone) + "</div>" +
              '    <div class="text-[12px] text-[#282824]/70">' + U.escapeHtml(b.service) + " · Specialist: " + U.escapeHtml(b.staff_name || b.staff_name_snapshot) + "</div>" +
              "  </div>" +
              '  <button type="button" data-edit-booking="' + b.id + '" class="px-4 py-2 rounded-full bg-[#282824] text-white text-[12px] font-semibold">Gestionează</button>' +
              "</div>"
            );
          }).join("") + "</div>"
        : '<p class="text-[13px] text-[#282824]/65 text-center py-6">Nicio programare găsită conform filtrelor.</p>';
    }

    box.querySelectorAll("[data-edit-booking]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        openEditBookingModal(Number(btn.getAttribute("data-edit-booking")));
      });
    });
    box.querySelectorAll("[data-jump-day]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.bkAnchorDate = btn.getAttribute("data-jump-day");
        state.bkView = "day";
        document.getElementById("bkAnchorDate").value = state.bkAnchorDate;
        document.querySelectorAll(".bk-view-btn").forEach(function (b) {
          var on = b.getAttribute("data-bk-view") === "day";
          b.className = "bk-view-btn px-3 py-1.5 rounded-full text-[12px] font-semibold " + (on ? "bg-[#282824] text-white" : "bg-[#FCFBF8] border border-[#E8E0D4]");
        });
        loadBookings();
      });
    });
    box.querySelectorAll("[data-quick-slot]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        openManualBookingModal(win.from, btn.getAttribute("data-quick-slot"));
      });
    });
  }

  function populateBookingModalSelects() {
    var svcOpts = state.services.map(function (s) {
      return '<option value="' + s.id + '">' + U.escapeHtml(s.name_ro + " (" + s.duration_min + " min · " + s.price_mdl + " MDL)") + "</option>";
    }).join("");
    var staffOpts = state.staff.filter(function (s) { return s.is_active === 1; }).map(function (m) {
      return '<option value="' + m.id + '">' + U.escapeHtml(m.name) + "</option>";
    }).join("");

    document.getElementById("mbServiceId").innerHTML = svcOpts;
    document.getElementById("mbStaffId").innerHTML = '<option value="all">Orice specialist disponibil</option>' + staffOpts;
    document.getElementById("ebServiceId").innerHTML = '<option value="">Păstrează serviciul existent</option>' + svcOpts;
    document.getElementById("ebStaffId").innerHTML = state.staff.map(function (m) {
      return '<option value="' + m.id + '">' + U.escapeHtml(m.name + (m.is_active ? "" : " (inactiv)")) + "</option>";
    }).join("");
  }

  function openManualBookingModal(prefDate, prefTime) {
    populateBookingModalSelects();
    document.getElementById("mbDate").value = prefDate || state.bkAnchorDate || getChisinauTodayIso();
    document.getElementById("mbTime").value = prefTime || "10:00";
    document.getElementById("mbSlotsHint").innerHTML = "";
    document.getElementById("modalBookingCreate").classList.remove("hidden");
  }

  document.getElementById("openManualBookingBtn")?.addEventListener("click", function () {
    openManualBookingModal(state.bkAnchorDate, "");
  });

  document.getElementById("mbFetchSlotsBtn")?.addEventListener("click", async function () {
    var sid = document.getElementById("mbServiceId").value;
    var stf = document.getElementById("mbStaffId").value || "all";
    var dt = document.getElementById("mbDate").value;
    if (!sid || !dt) return;
    var hint = document.getElementById("mbSlotsHint");
    hint.textContent = "Se verifică...";
    try {
      var res = await U.apiFetch("/api/availability?service_id=" + sid + "&date=" + dt + "&staff_id=" + stf);
      if (!res.slots || res.slots.length === 0) {
        hint.innerHTML = '<span class="text-[11px] text-rose-700">Niciun slot liber în acea zi.</span>';
      } else {
        hint.innerHTML = res.slots.map(function (sl) {
          return '<button type="button" data-mb-pick="' + sl.time + '" class="px-2.5 py-1 rounded-lg bg-[#ECF2EF] text-[#244B3B] text-[11px] font-bold">' + sl.time + "</button>";
        }).join("");
        hint.querySelectorAll("[data-mb-pick]").forEach(function (b) {
          b.addEventListener("click", function () { document.getElementById("mbTime").value = b.getAttribute("data-mb-pick"); });
        });
      }
    } catch (_) {
      hint.innerHTML = "";
    }
  });

  document.getElementById("manualBookingForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var btn = document.getElementById("mbSubmitBtn");
    btn.disabled = true;
    try {
      await U.apiFetch("/api/bookings", {
        method: "POST",
        json: {
          source: "admin",
          service_id: Number(document.getElementById("mbServiceId").value),
          staff_id: document.getElementById("mbStaffId").value,
          date: document.getElementById("mbDate").value,
          time: document.getElementById("mbTime").value,
          client_name: document.getElementById("mbClientName").value.trim(),
          client_phone: document.getElementById("mbClientPhone").value.trim(),
          client_email: document.getElementById("mbClientEmail").value.trim(),
          status: document.getElementById("mbStatus").value,
          notes: document.getElementById("mbNotes").value.trim(),
          override_schedule: document.getElementById("mbOverride").checked,
          client_lang: "ro",
        },
      });
      showToast("Programarea manuală a fost creată.");
      this.reset();
      document.getElementById("modalBookingCreate").classList.add("hidden");
      loadBookings();
      loadDashboard();
    } catch (err) {
      showToast(err.message || "Eroare la salvare.", true);
    } finally {
      btn.disabled = false;
    }
  });

  function formatIcsUtcClient(isoStr) {
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return "";
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + "T" + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + "Z";
  }

  function downloadSingleBookingIcs(bk) {
    if (!bk || !bk.booking_time) return;
    var startIcs = formatIcsUtcClient(bk.booking_time);
    var dur = Number(bk.duration_min || 60);
    var endUtc = bk.end_time || new Date(new Date(bk.booking_time).getTime() + dur * 60000).toISOString();
    var endIcs = formatIcsUtcClient(endUtc);
    var esc = function (s) { return String(s || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,"); };
    var ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Kamelia Nail Studio//RO",
      "BEGIN:VEVENT",
      "UID:kamelia-bk-" + bk.id + "@nails.kamelia.md",
      "DTSTAMP:" + formatIcsUtcClient(new Date().toISOString()),
      "DTSTART:" + startIcs,
      "DTEND:" + endIcs,
      "SUMMARY:" + esc("💅 Kamelia: " + (bk.service || "") + " — " + (bk.client_name || "")),
      "DESCRIPTION:" + esc("Clientă: " + (bk.client_name || "") + " | Tel: " + (bk.client_phone || "-") + " | Email: " + (bk.client_email || "-")),
      "LOCATION:Chișinău\\, Kamelia Nail Studio",
      "STATUS:" + (bk.status === "cancelled" ? "CANCELLED" : "CONFIRMED"),
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    var blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "kamelia-programare-" + bk.id + ".ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function openEditBookingModal(id) {
    var bk = state.bookings.find(function (b) { return Number(b.id) === Number(id); });
    if (!bk) return;
    populateBookingModalSelects();
    document.getElementById("ebId").value = bk.id;
    document.getElementById("ebIdBadge").textContent = "#" + bk.id;
    document.getElementById("ebStaffId").value = String(bk.staff_id);
    document.getElementById("ebServiceId").value = bk.service_id ? String(bk.service_id) : "";
    document.getElementById("ebDate").value = bk.local_date || "";
    document.getElementById("ebTime").value = bk.local_time || "";
    document.getElementById("ebClientName").value = bk.client_name || "";
    document.getElementById("ebClientPhone").value = bk.client_phone || "";
    document.getElementById("ebClientEmail").value = bk.client_email || "";
    document.getElementById("ebStatus").value = bk.status || "pending";
    document.getElementById("ebPayStatus").value = bk.payment_status || "unpaid";
    document.getElementById("ebPaidAmt").value = bk.paid_amount_mdl !== null && bk.paid_amount_mdl !== undefined ? String(bk.paid_amount_mdl) : "";
    document.getElementById("ebNotes").value = bk.notes || "";
    var inspoBox = document.getElementById("ebInspirationBox");
    var inspoBtn = document.getElementById("ebInspoImgBtn");
    var inspoImg = document.getElementById("ebInspoImg");
    var inspoNote = document.getElementById("ebInspoNote");
    var safeInspoUrl = bk.inspiration_image_url ? U.sanitizeUrl(bk.inspiration_image_url, "") : "";
    if (inspoBox) {
      if (safeInspoUrl || bk.inspiration_note) {
        inspoBox.classList.remove("hidden");
        if (inspoNote) inspoNote.textContent = bk.inspiration_note || "Clienta a selectat acest model ca inspirație.";
        if (inspoBtn && inspoImg) {
          if (safeInspoUrl) {
            inspoImg.src = safeInspoUrl;
            inspoBtn.classList.remove("hidden");
            inspoBtn.onclick = function () {
              openAdminPhotoModal(safeInspoUrl, (bk.client_name || "Clientă") + " — " + (bk.inspiration_note || "Model dorit"));
            };
          } else {
            inspoBtn.classList.add("hidden");
            inspoImg.src = "";
          }
        }
      } else {
        inspoBox.classList.add("hidden");
      }
    }

    var emailLbl = (bk.notification_status === "sent" || Number(bk.email_sent) === 1)
      ? "✉️ Email confirmare trimis clientei / echipei"
      : bk.notification_status === "cancel_sent"
        ? "✉️ Email anulare trimis clientei"
        : bk.notification_status === "failed"
          ? "⚠️ Eroare email: " + (bk.notification_error || "Gmail Studio")
          : "ℹ️ Email automat: Neconfigurat (adaugă GMAIL_WEBHOOK_URL)";
    var calLbl = bk.cal_external_id
      ? "📆 Cal.com sincronizat (#" + bk.cal_external_id + ")"
      : bk.cal_sync_status === "failed"
        ? "⚠️ Cal.com eroare: " + (bk.cal_sync_error || "")
        : "ℹ️ Cal.com API nesincronizat (folosește butonul Google Calendar sau .ics)";
    document.getElementById("ebNotifStatus").innerHTML =
      "<div>" + U.escapeHtml(emailLbl) + "</div><div>" + U.escapeHtml(calLbl) + "</div>";

    var gcalLink = document.getElementById("ebGcalLink");
    if (gcalLink) {
      gcalLink.href = bk.google_calendar_url || "#";
    }
    var icsBtn = document.getElementById("ebIcsBtn");
    if (icsBtn) {
      icsBtn.onclick = function () { downloadSingleBookingIcs(bk); };
    }

    document.getElementById("modalBookingEdit").classList.remove("hidden");
  }

  async function saveBookingEdit(statusOverride) {
    var btn = document.getElementById("ebSubmitBtn");
    var qConf = document.getElementById("ebQuickConfirmBtn");
    var qCanc = document.getElementById("ebQuickCancelBtn");
    if (btn) btn.disabled = true;
    if (qConf) qConf.disabled = true;
    if (qCanc) qCanc.disabled = true;

    try {
      if (statusOverride) {
        document.getElementById("ebStatus").value = statusOverride;
      }
      var paidRaw = document.getElementById("ebPaidAmt").value.trim();
      var chosenStatus = document.getElementById("ebStatus").value;
      var payload = {
        id: Number(document.getElementById("ebId").value),
        staff_id: Number(document.getElementById("ebStaffId").value),
        date: document.getElementById("ebDate").value,
        time: document.getElementById("ebTime").value,
        client_name: document.getElementById("ebClientName").value.trim(),
        client_phone: document.getElementById("ebClientPhone").value.trim(),
        client_email: document.getElementById("ebClientEmail").value.trim(),
        status: chosenStatus,
        payment_status: document.getElementById("ebPayStatus").value,
        paid_amount_mdl: paidRaw === "" ? null : Number(paidRaw),
        notes: document.getElementById("ebNotes").value.trim(),
      };
      var sid = document.getElementById("ebServiceId").value;
      if (sid) payload.service_id = Number(sid);

      var res = await U.apiFetch("/api/bookings", { method: "PUT", json: payload });
      var n = res.notifications || {};
      var msg = chosenStatus === "confirmed"
        ? "Programare confirmată!"
        : chosenStatus === "cancelled"
          ? "Programare respinsă / anulată."
          : "Programare actualizată.";
      if (chosenStatus === "confirmed" || chosenStatus === "cancelled") {
        if (n.email === "sent") {
          msg += " Email trimis clientei ✓.";
        } else if (n.email === "not_configured") {
          msg += " ⚠️ Email netrimis (adaugă GMAIL_WEBHOOK_URL).";
        } else if (n.email === "failed") {
          msg += " ⚠️ Eroare la trimitere email.";
        }
        if (n.calcom === "synced") {
          msg += " Cal.com ✓.";
        } else if (n.calcom === "failed") {
          var calErr = (res.booking && res.booking.cal_sync_error) ? res.booking.cal_sync_error : "verifică orarul în Cal.com";
          msg += " ⚠️ Cal.com nu s-a sincronizat: " + calErr + ".";
        }
      }
      showToast(msg, n.email === "failed" || n.calcom === "failed");
      document.getElementById("modalBookingEdit").classList.add("hidden");
      loadBookings();
      loadDashboard();
    } catch (err) {
      showToast(err.message || "Eroare la actualizare.", true);
    } finally {
      if (btn) btn.disabled = false;
      if (qConf) qConf.disabled = false;
      if (qCanc) qCanc.disabled = false;
    }
  }

  document.getElementById("editBookingForm")?.addEventListener("submit", function (ev) {
    ev.preventDefault();
    saveBookingEdit("");
  });

  document.getElementById("ebQuickConfirmBtn")?.addEventListener("click", function () {
    saveBookingEdit("confirmed");
  });

  document.getElementById("ebQuickCancelBtn")?.addEventListener("click", function () {
    if (!window.confirm("Sigur dorești să respingi / anulezi această programare?")) return;
    saveBookingEdit("cancelled");
  });

  // ======================== 3. ANGAJAȚI + CROPPER + PROGRAM + ABSENȚE ========================
  function buildScheduleGridInputs() {
    var box = document.getElementById("stScheduleGrid");
    if (!box) return;
    box.innerHTML = DAY_ORDER.map(function (d) {
      var defOn = d.dow !== 0;
      return (
        '<div class="grid grid-cols-12 gap-2 items-center bg-[#FCFBF8] px-3 py-2 rounded-xl border border-[#E8E0D4]/55 text-[12px]" data-sched-row="' + d.dow + '">' +
        '  <label class="col-span-4 sm:col-span-3 flex items-center gap-2 font-semibold">' +
        '    <input type="checkbox" class="st-day-on accent-[#244B3B]"' + (defOn ? " checked" : "") + "> " + d.label +
        "  </label>" +
        '  <div class="col-span-4 sm:col-span-2"><input type="time" class="st-day-start adm-input !py-1 !text-[12px]" value="09:00"></div>' +
        '  <div class="col-span-4 sm:col-span-2"><input type="time" class="st-day-end adm-input !py-1 !text-[12px]" value="20:00"></div>' +
        '  <div class="col-span-6 sm:col-span-2"><input type="time" title="Pauză start" class="st-brk-start adm-input !py-1 !text-[12px]"></div>' +
        '  <div class="col-span-6 sm:col-span-3 flex items-center gap-1"><input type="time" title="Pauză sfârșit" class="st-brk-end adm-input !py-1 !text-[12px]"><span class="hidden sm:inline text-[10px] text-[#282824]/55 shrink-0">Pauză</span></div>' +
        "</div>"
      );
    }).join("");
  }

  function renderStaffChecklist() {
    var box = document.getElementById("stServicesChecklist");
    if (!box) return;
    box.innerHTML = state.services.map(function (s) {
      return (
        '<label class="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#FCFBF8] border border-[#E8E0D4]/55 text-[12px] font-medium">' +
        '  <input type="checkbox" name="stServiceId" value="' + s.id + '" class="accent-[#244B3B]"> ' +
        U.escapeHtml(s.name_ro) +
        "</label>"
      );
    }).join("");
  }

  // Interactive Canvas Image Cropper for Staff Portrait
  var cropState = { img: null, zoom: 1, offX: 0, offY: 0, dragging: false, lastX: 0, lastY: 0 };
  var cropCanvas = document.getElementById("cropCanvas");
  var cropCtx = cropCanvas ? cropCanvas.getContext("2d") : null;

  function drawCropCanvas() {
    if (!cropCtx || !cropState.img) return;
    var W = cropCanvas.width;
    var H = cropCanvas.height;
    cropCtx.clearRect(0, 0, W, H);
    cropCtx.fillStyle = "#FCFBF8";
    cropCtx.fillRect(0, 0, W, H);
    var im = cropState.img;
    var baseScale = Math.max(W / im.width, H / im.height);
    var scale = baseScale * cropState.zoom;
    var dw = im.width * scale;
    var dh = im.height * scale;
    var x = (W - dw) / 2 + cropState.offX;
    var y = (H - dh) / 2 + cropState.offY;
    cropCtx.drawImage(im, x, y, dw, dh);
  }

  if (cropCanvas) {
    cropCanvas.addEventListener("pointerdown", function (e) {
      cropState.dragging = true;
      cropState.lastX = e.clientX;
      cropState.lastY = e.clientY;
      cropCanvas.setPointerCapture?.(e.pointerId);
    });
    cropCanvas.addEventListener("pointermove", function (e) {
      if (!cropState.dragging) return;
      cropState.offX += e.clientX - cropState.lastX;
      cropState.offY += e.clientY - cropState.lastY;
      cropState.lastX = e.clientX;
      cropState.lastY = e.clientY;
      drawCropCanvas();
    });
    cropCanvas.addEventListener("pointerup", function () { cropState.dragging = false; });
    cropCanvas.addEventListener("pointercancel", function () { cropState.dragging = false; });
  }

  document.getElementById("cropZoomSlider")?.addEventListener("input", function () {
    cropState.zoom = Number(this.value || 1);
    document.getElementById("cropZoomLabel").textContent = Math.round(cropState.zoom * 100) + "%";
    drawCropCanvas();
  });

  document.getElementById("stPhotoFileInput")?.addEventListener("change", function () {
    var f = this.files && this.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      var im = new Image();
      im.onload = function () {
        cropState = { img: im, zoom: 1, offX: 0, offY: 0, dragging: false, lastX: 0, lastY: 0 };
        document.getElementById("cropZoomSlider").value = "1";
        document.getElementById("cropZoomLabel").textContent = "100%";
        drawCropCanvas();
        document.getElementById("modalCropper").classList.remove("hidden");
      };
      im.src = String(reader.result);
    };
    reader.readAsDataURL(f);
  });

  document.getElementById("cropCancelBtn")?.addEventListener("click", function () {
    document.getElementById("modalCropper").classList.add("hidden");
    document.getElementById("stPhotoFileInput").value = "";
  });

  document.getElementById("cropConfirmBtn")?.addEventListener("click", function () {
    if (!cropState.img) return;
    var out = document.createElement("canvas");
    out.width = 640;
    out.height = 640;
    var ctx = out.getContext("2d");
    var ratio = 640 / cropCanvas.width;
    var im = cropState.img;
    var baseScale = Math.max(cropCanvas.width / im.width, cropCanvas.height / im.height);
    var scale = baseScale * cropState.zoom * ratio;
    var dw = im.width * scale;
    var dh = im.height * scale;
    var x = (640 - dw) / 2 + cropState.offX * ratio;
    var y = (640 - dh) / 2 + cropState.offY * ratio;
    ctx.drawImage(im, x, y, dw, dh);

    out.toBlob(function (blob) {
      if (!blob) return;
      state.stPhotoFile = new File([blob], "portrait.webp", { type: "image/webp" });
      state.stRemovePhoto = false;
      document.getElementById("stPhotoPreview").src = URL.createObjectURL(blob);
      document.getElementById("stPhotoMeta").textContent = "640×640 WebP • " + U.formatBytes(blob.size);
      document.getElementById("stRemovePhotoBtn").classList.remove("hidden");
      document.getElementById("modalCropper").classList.add("hidden");
    }, "image/webp", 0.88);
  });

  document.getElementById("stRemovePhotoBtn")?.addEventListener("click", function () {
    if (!window.confirm("Ești sigur(ă) că vrei să ștergi fotografia de profil?")) return;
    state.stPhotoFile = null;
    state.stRemovePhoto = true;
    document.getElementById("stPhotoFileInput").value = "";
    document.getElementById("stPhotoPreview").src = "/assets/brand-mark.svg";
    document.getElementById("stPhotoMeta").textContent = "Fotografia va fi eliminată la salvare";
    this.classList.add("hidden");
  });

  function resetStaffForm() {
    document.getElementById("staffForm").reset();
    document.getElementById("stId").value = "";
    document.getElementById("staffFormTitle").textContent = "Adaugă specialist nou";
    document.getElementById("stPhotoPreview").src = "/assets/brand-mark.svg";
    document.getElementById("stPhotoMeta").textContent = "Imagine optimizată automat WebP";
    document.getElementById("stRemovePhotoBtn").classList.add("hidden");
    document.getElementById("stAbsencesSection").classList.add("hidden");
    state.stPhotoFile = null;
    state.stRemovePhoto = false;
    buildScheduleGridInputs();
    renderStaffChecklist();
  }

  document.getElementById("staffNewBtn")?.addEventListener("click", function () {
    resetStaffForm();
    document.getElementById("staffForm").scrollIntoView({ behavior: "smooth" });
  });
  document.getElementById("staffResetBtn")?.addEventListener("click", resetStaffForm);

  document.getElementById("staffForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var btn = document.getElementById("staffSaveBtn");
    btn.disabled = true;
    try {
      var id = document.getElementById("stId").value.trim();
      var fd = new FormData();
      if (id) fd.append("id", id);
      fd.append("first_name", document.getElementById("stFirstName").value.trim());
      fd.append("last_name", document.getElementById("stLastName").value.trim());
      fd.append("phone", document.getElementById("stPhone").value.trim());
      fd.append("email", document.getElementById("stEmail").value.trim());
      fd.append("telegram_user_id", document.getElementById("stTelegramId").value.trim());
      fd.append("cal_link", document.getElementById("stCalLink").value.trim());
      fd.append("status", document.getElementById("stStatus").value);
      fd.append("show_on_site", document.getElementById("stShowOnSite").checked ? "1" : "0");
      fd.append("can_self_confirm", document.getElementById("stCanSelfConfirm")?.checked ? "1" : "0");
      fd.append("experience_years", document.getElementById("stExpYears").value || "0");
      fd.append("specialty_ro", document.getElementById("stSpecRo").value.trim());
      fd.append("specialty_ru", document.getElementById("stSpecRu").value.trim());
      fd.append("specialty_en", document.getElementById("stSpecEn").value.trim());
      fd.append("bio_ro", document.getElementById("stBioRo").value.trim());
      fd.append("bio_ru", document.getElementById("stBioRu").value.trim());
      fd.append("bio_en", document.getElementById("stBioEn").value.trim());

      var svcIds = [];
      document.querySelectorAll("input[name='stServiceId']:checked").forEach(function (cb) { svcIds.push(Number(cb.value)); });
      fd.append("service_ids", JSON.stringify(svcIds));

      var schedules = [];
      document.querySelectorAll("[data-sched-row]").forEach(function (row) {
        schedules.push({
          day_of_week: Number(row.getAttribute("data-sched-row")),
          is_working: row.querySelector(".st-day-on").checked ? 1 : 0,
          start_time: row.querySelector(".st-day-start").value || "09:00",
          end_time: row.querySelector(".st-day-end").value || "20:00",
          break_start: row.querySelector(".st-brk-start").value || "",
          break_end: row.querySelector(".st-brk-end").value || "",
        });
      });
      fd.append("schedules", JSON.stringify(schedules));

      if (state.stRemovePhoto) fd.append("remove_photo", "1");
      if (state.stPhotoFile) fd.append("photo", state.stPhotoFile);

      await U.apiFetch("/api/staff", { method: id ? "PUT" : "POST", body: fd });
      showToast(id ? "Profil specialist actualizat." : "Specialist creat.");
      resetStaffForm();
      await loadStaff();
    } catch (err) {
      showToast(err.message || "Eroare salvare specialist.", true);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("absAddBtn")?.addEventListener("click", async function () {
    var stId = Number(document.getElementById("stId").value || 0);
    if (!stId) return;
    try {
      await U.apiFetch("/api/staff", {
        method: "POST",
        json: {
          action: "add_absence",
          staff_id: stId,
          type: document.getElementById("absType").value,
          start_date: document.getElementById("absStartDate").value,
          end_date: document.getElementById("absEndDate").value || document.getElementById("absStartDate").value,
          start_time: document.getElementById("absStartTime").value,
          end_time: document.getElementById("absEndTime").value,
        },
      });
      showToast("Indisponibilitate adăugată.");
      await loadStaff();
      populateStaffForm(stId);
    } catch (err) {
      showToast(err.message || "Eroare adăugare absență.", true);
    }
  });

  async function loadStaff() {
    try {
      var res = await U.apiFetch("/api/staff");
      state.staff = res.staff || [];
      var sel = document.getElementById("bkFilterStaff");
      if (sel) {
        var cur = sel.value;
        sel.innerHTML = '<option value="">Toți specialiștii</option>' + state.staff.map(function (m) {
          return '<option value="' + m.id + '">' + U.escapeHtml(m.name) + "</option>";
        }).join("");
        sel.value = cur;
      }
      renderStaffList();
      renderServiceStaffChecklist();
      populateWorkStaffSelect();
    } catch (err) {
      showToast(err.message || "Nu s-au putut încărca angajații.", true);
    }
  }

  function populateStaffForm(staffId) {
    var m = state.staff.find(function (x) { return Number(x.id) === Number(staffId); });
    if (!m) return;
    resetStaffForm();
    document.getElementById("stId").value = m.id;
    document.getElementById("staffFormTitle").textContent = "Editează: " + m.name;
    document.getElementById("stFirstName").value = m.first_name || m.name || "";
    document.getElementById("stLastName").value = m.last_name || "";
    document.getElementById("stPhone").value = m.phone || "";
    document.getElementById("stEmail").value = m.email && m.email.indexOf("@internal.kamelia") === -1 ? m.email : "";
    document.getElementById("stTelegramId").value = m.telegram_user_id || "";
    document.getElementById("stCalLink").value = m.cal_link || "";
    document.getElementById("stStatus").value = m.status || (m.is_active ? "active" : "inactive");
    document.getElementById("stShowOnSite").checked = Number(m.show_on_site) === 1;
    var selfCb = document.getElementById("stCanSelfConfirm");
    if (selfCb) selfCb.checked = Number(m.can_self_confirm) === 1;
    document.getElementById("stExpYears").value = String(m.experience_years || 0);
    document.getElementById("stSpecRo").value = m.specialty_ro || "";
    document.getElementById("stSpecRu").value = m.specialty_ru || "";
    document.getElementById("stSpecEn").value = m.specialty_en || "";
    document.getElementById("stBioRo").value = m.bio_ro || "";
    document.getElementById("stBioRu").value = m.bio_ru || "";
    document.getElementById("stBioEn").value = m.bio_en || "";

    if (m.photo_url) {
      document.getElementById("stPhotoPreview").src = U.sanitizeUrl(m.photo_url);
      document.getElementById("stRemovePhotoBtn").classList.remove("hidden");
    }

    var svcSet = new Set((m.service_ids || []).map(Number));
    document.querySelectorAll("input[name='stServiceId']").forEach(function (cb) {
      cb.checked = svcSet.has(Number(cb.value));
    });

    (m.schedules || []).forEach(function (sc) {
      var row = document.querySelector('[data-sched-row="' + sc.day_of_week + '"]');
      if (!row) return;
      row.querySelector(".st-day-on").checked = Number(sc.is_working) === 1;
      row.querySelector(".st-day-start").value = sc.start_time || "09:00";
      row.querySelector(".st-day-end").value = sc.end_time || "20:00";
      row.querySelector(".st-brk-start").value = sc.break_start || "";
      row.querySelector(".st-brk-end").value = sc.break_end || "";
    });

    var absWrap = document.getElementById("stAbsencesSection");
    var absList = document.getElementById("stAbsencesList");
    absWrap.classList.remove("hidden");
    absList.innerHTML = (m.absences || []).length
      ? m.absences.map(function (a) {
          return (
            '<div class="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-white border border-[#E8E0D4]/60 text-[12px]">' +
            '  <span><strong>' + U.escapeHtml(a.type) + "</strong> · " + U.escapeHtml(a.start_date) + " → " + U.escapeHtml(a.end_date) + (a.start_time ? " (" + a.start_time + "-" + a.end_time + ")" : "") + "</span>" +
            '  <button type="button" data-del-abs="' + a.id + '" class="text-rose-700 font-semibold">Șterge</button>' +
            "</div>"
          );
        }).join("")
      : '<p class="text-[12px] text-[#282824]/55">Nicio absență înregistrată.</p>';

    absList.querySelectorAll("[data-del-abs]").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        if (!window.confirm("Ștergi această indisponibilitate?")) return;
        await U.apiFetch("/api/staff?absence_id=" + btn.getAttribute("data-del-abs"), { method: "DELETE" });
        await loadStaff();
        populateStaffForm(m.id);
      });
    });

    document.getElementById("staffForm").scrollIntoView({ behavior: "smooth" });
  }

  function renderStaffList() {
    var box = document.getElementById("staffList");
    if (!box) return;
    box.innerHTML = state.staff.map(function (m) {
      var stLabel = m.status === "paused" ? "Suspendat" : (m.is_active ? "Activ" : "Inactiv");
      var stCls = m.status === "paused" ? "bg-amber-100 text-amber-800" : (m.is_active ? "bg-[#ECF2EF] text-[#244B3B]" : "bg-stone-200 text-stone-700");
      var roleTag = m.role === "owner" ? "OWNER (Admin)" : "Profil echipă (fără Admin)";
      var selfTag = m.role !== "owner"
        ? (Number(m.can_self_confirm) === 1
          ? '<span class="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-semibold">🔓 Confirmă autonom</span>'
          : '<span class="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">👑 Necesită acord Principal</span>')
        : "";
      var staffEmailNote = m.email && m.email.indexOf("@internal.kamelia") === -1 ? m.email : "fără Gmail personal";
      return (
        '<div class="adm-card p-5 flex flex-col justify-between gap-4">' +
        '  <div class="flex items-start gap-3.5">' +
        '    <img src="' + U.escapeHtml(m.photo_url ? U.sanitizeUrl(m.photo_url) : "/assets/brand-mark.svg") + '" alt="" class="w-16 h-16 rounded-full object-cover border border-[#E8E0D4] shrink-0">' +
        '    <div class="min-w-0 flex-1 space-y-1">' +
        '      <div class="flex flex-wrap items-center gap-1.5">' +
        '        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ' + stCls + '">' + stLabel + "</span>" +
        '        <span class="px-2 py-0.5 rounded-full bg-[#FCFBF8] border border-[#E8E0D4] text-[10px] font-semibold">' + roleTag + "</span>" +
        selfTag +
        (Number(m.show_on_site) === 0 ? '<span class="px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 text-[10px]">Ascuns pe site</span>' : "") +
        "      </div>" +
        '      <h4 class="font-editorial text-[22px] font-bold text-[#282824] truncate">' + U.escapeHtml(m.name) + "</h4>" +
        '      <p class="text-[12px] text-[#282824]/70 truncate">' + U.escapeHtml(m.specialty_ro || "") + (m.phone ? " · " + U.escapeHtml(m.phone) : "") + "</p>" +
        '      <p class="text-[11px] text-[#282824]/60">' + (m.services ? m.services.length : 0) + " servicii · ✉️ " + U.escapeHtml(staffEmailNote) + "</p>" +
        "    </div>" +
        "  </div>" +
        '  <div class="flex flex-wrap gap-2 pt-2 border-t border-[#E8E0D4]/45">' +
        '    <button type="button" data-st-edit="' + m.id + '" class="px-3.5 py-1.5 rounded-full bg-[#282824] text-white text-[12px] font-semibold">Editează &amp; Program</button>' +
        '    <button type="button" data-st-cal="' + m.id + '" class="px-3 py-1.5 rounded-full bg-[#ECF2EF] border border-[#244B3B]/30 text-[#244B3B] text-[12px] font-semibold">📅 Calendar (.ics)</button>' +
        '    <button type="button" data-st-vis="' + m.id + '" class="px-3 py-1.5 rounded-full border border-[#E8E0D4] text-[12px] font-semibold">' + (Number(m.show_on_site) === 1 ? "Ascunde pe site" : "Arată pe site") + "</button>" +
        (m.role !== "owner"
          ? '<button type="button" data-st-self="' + m.id + '" class="px-3 py-1.5 rounded-full border border-[#244B3B]/45 text-[#244B3B] text-[12px] font-semibold">' + (Number(m.can_self_confirm) === 1 ? "Cere acord Principal" : "Permite confirmare fără Principal") + "</button>"
          : "") +
        (m.role !== "owner" && m.is_active
          ? '<button type="button" data-st-deact="' + m.id + '" class="px-3 py-1.5 rounded-full border border-rose-300 text-rose-700 text-[12px] font-semibold">Dezactivează</button>'
          : "") +
        (m.role !== "owner" && !m.is_active
          ? '<button type="button" data-st-react="' + m.id + '" class="px-3 py-1.5 rounded-full border border-[#244B3B] text-[#244B3B] text-[12px] font-semibold">Reactivează</button>'
          : "") +
        "  </div>" +
        "</div>"
      );
    }).join("");

    box.querySelectorAll("[data-st-edit]").forEach(function (b) {
      b.addEventListener("click", function () { populateStaffForm(Number(b.getAttribute("data-st-edit"))); });
    });
    box.querySelectorAll("[data-st-cal]").forEach(function (b) {
      b.addEventListener("click", async function () {
        var staffId = Number(b.getAttribute("data-st-cal"));
        if (!state.calFeedUrl) await loadCalendarIntegrations(false);
        if (!state.calFeedUrl) { showToast("Nu s-a putut genera linkul calendar.", true); return; }
        var staffUrl = state.calFeedUrl + (state.calFeedUrl.indexOf("?") >= 0 ? "&" : "?") + "staff_id=" + staffId;
        try {
          await navigator.clipboard.writeText(staffUrl);
          showToast("Link Calendar personal copiat! Trimite-l meșterului să îl adauge în Google Calendar (From URL).");
        } catch (_) {
          window.prompt("Copiază linkul Calendar personal al meșterului:", staffUrl);
        }
      });
    });
    box.querySelectorAll("[data-st-self]").forEach(function (b) {
      b.addEventListener("click", async function () {
        var m = state.staff.find(function (x) { return Number(x.id) === Number(b.getAttribute("data-st-self")); });
        if (!m) return;
        var nextVal = Number(m.can_self_confirm) === 1 ? 0 : 1;
        await U.apiFetch("/api/staff", { method: "PUT", json: { id: m.id, can_self_confirm: nextVal } });
        showToast(nextVal ? "Permisiune acordată: poate confirma fără acord Principal." : "Permisiune actualizată: necesită acord Principal.");
        loadStaff();
      });
    });
    box.querySelectorAll("[data-st-vis]").forEach(function (b) {
      b.addEventListener("click", async function () {
        var m = state.staff.find(function (x) { return Number(x.id) === Number(b.getAttribute("data-st-vis")); });
        if (!m) return;
        await U.apiFetch("/api/staff", { method: "PUT", json: { id: m.id, show_on_site: Number(m.show_on_site) === 1 ? 0 : 1 } });
        showToast("Vizibilitate actualizată.");
        loadStaff();
      });
    });
    box.querySelectorAll("[data-st-deact]").forEach(function (b) {
      b.addEventListener("click", async function () {
        if (!window.confirm("Dezactivezi acest specialist? Istoricul programărilor și lucrărilor va rămâne intact.")) return;
        await U.apiFetch("/api/staff?id=" + b.getAttribute("data-st-deact"), { method: "DELETE" });
        showToast("Specialist dezactivat.");
        loadStaff();
      });
    });
    box.querySelectorAll("[data-st-react]").forEach(function (b) {
      b.addEventListener("click", async function () {
        await U.apiFetch("/api/staff", { method: "PUT", json: { id: Number(b.getAttribute("data-st-react")), status: "active", is_active: 1 } });
        showToast("Specialist reactivat.");
        loadStaff();
      });
    });
  }

  // ======================== 4. SERVICII ========================
  function renderServiceStaffChecklist() {
    var box = document.getElementById("svcStaffChecklist");
    if (!box) return;
    box.innerHTML = state.staff.filter(function (s) { return s.is_active === 1; }).map(function (m) {
      return '<label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FCFBF8] border border-[#E8E0D4]/65 text-[12px] font-medium"><input type="checkbox" name="svcStaffId" value="' + m.id + '" class="accent-[#244B3B]"> ' + U.escapeHtml(m.name) + "</label>";
    }).join("");
  }

  document.getElementById("svcImgInput")?.addEventListener("change", async function () {
    var f = this.files && this.files[0];
    if (!f) return;
    var comp = await U.compressImageToWebP(f, { maxSide: 1200, maxBytes: 1500 * 1024 });
    state.svcImgFile = comp.file;
    state.svcRemoveImg = false;
    document.getElementById("svcImgPreview").src = URL.createObjectURL(comp.blob);
    document.getElementById("svcRemoveImgBtn").classList.remove("hidden");
  });
  document.getElementById("svcRemoveImgBtn")?.addEventListener("click", function () {
    if (!window.confirm("Ștergi fotografia serviciului?")) return;
    state.svcImgFile = null;
    state.svcRemoveImg = true;
    document.getElementById("svcImgInput").value = "";
    document.getElementById("svcImgPreview").src = "/assets/hero-manicure.svg";
    this.classList.add("hidden");
  });

  function resetSvcForm() {
    document.getElementById("serviceForm").reset();
    document.getElementById("svcId").value = "";
    document.getElementById("svcFormTitle").textContent = "Adaugă / Editează Serviciu";
    document.getElementById("svcImgPreview").src = "/assets/hero-manicure.svg";
    document.getElementById("svcRemoveImgBtn").classList.add("hidden");
    state.svcImgFile = null;
    state.svcRemoveImg = false;
    renderServiceStaffChecklist();
  }
  document.getElementById("svcResetBtn")?.addEventListener("click", resetSvcForm);

  document.getElementById("serviceForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var btn = document.getElementById("svcSaveBtn");
    btn.disabled = true;
    try {
      var id = document.getElementById("svcId").value.trim();
      var fd = new FormData();
      if (id) fd.append("id", id);
      fd.append("category", document.getElementById("svcCat").value);
      fd.append("price_mdl", document.getElementById("svcPrice").value);
      fd.append("duration_min", document.getElementById("svcDur").value);
      fd.append("sort_order", document.getElementById("svcSort").value);
      fd.append("name_ro", document.getElementById("svcNameRo").value.trim());
      fd.append("name_ru", document.getElementById("svcNameRu").value.trim());
      fd.append("name_en", document.getElementById("svcNameEn").value.trim());
      fd.append("description_ro", document.getElementById("svcDescRo").value.trim());
      fd.append("description_ru", document.getElementById("svcDescRu").value.trim());
      fd.append("description_en", document.getElementById("svcDescEn").value.trim());
      fd.append("is_active", document.getElementById("svcActive").checked ? "1" : "0");

      var sIds = [];
      document.querySelectorAll("input[name='svcStaffId']:checked").forEach(function (c) { sIds.push(Number(c.value)); });
      fd.append("staff_ids", JSON.stringify(sIds));
      if (state.svcRemoveImg) fd.append("image_url", "");
      if (state.svcImgFile) fd.append("image", state.svcImgFile);

      await U.apiFetch("/api/services", { method: id ? "PUT" : "POST", body: fd });
      showToast("Serviciu salvat.");
      resetSvcForm();
      loadServices();
    } catch (err) {
      showToast(err.message || "Eroare salvare serviciu.", true);
    } finally {
      btn.disabled = false;
    }
  });

  async function loadServices() {
    try {
      var res = await U.apiFetch("/api/services?admin=1");
      state.services = res.services || [];
      renderServicesList();
      renderStaffChecklist();
    } catch (err) {
      showToast(err.message || "Nu s-au putut încărca serviciile.", true);
    }
  }

  function renderServicesList() {
    var box = document.getElementById("servicesList");
    if (!box) return;
    box.innerHTML = state.services.map(function (s) {
      return (
        '<div class="adm-card p-4 flex items-center justify-between gap-3">' +
        '  <div class="flex items-center gap-3 min-w-0">' +
        '    <img src="' + U.escapeHtml(s.image_url ? U.sanitizeUrl(s.image_url) : "/assets/hero-manicure.svg") + '" alt="" class="w-12 h-12 rounded-xl object-cover border border-[#E8E0D4] shrink-0">' +
        '    <div class="min-w-0">' +
        '      <div class="font-bold text-[13px] text-[#282824] truncate">' + U.escapeHtml(s.name_ro) + (!s.is_active ? ' <span class="text-rose-700 text-[11px]">(Inactiv)</span>' : "") + "</div>" +
        '      <div class="text-[11px] text-[#282824]/65">' + U.escapeHtml(s.category) + " · " + s.duration_min + " min · " + s.price_mdl + " MDL · " + (s.staff_ids ? s.staff_ids.length : 0) + " spec.</div>" +
        "    </div>" +
        "  </div>" +
        '  <div class="flex gap-1.5 shrink-0">' +
        '    <button type="button" data-svc-edit="' + s.id + '" class="px-3 py-1.5 rounded-full bg-[#282824] text-white text-[11px] font-semibold">Editează</button>' +
        '    <button type="button" data-svc-del="' + s.id + '" class="px-3 py-1.5 rounded-full border border-rose-300 text-rose-700 text-[11px] font-semibold">Șterge</button>' +
        "  </div>" +
        "</div>"
      );
    }).join("");

    box.querySelectorAll("[data-svc-edit]").forEach(function (b) {
      b.addEventListener("click", function () {
        var s = state.services.find(function (x) { return Number(x.id) === Number(b.getAttribute("data-svc-edit")); });
        if (!s) return;
        resetSvcForm();
        document.getElementById("svcId").value = s.id;
        document.getElementById("svcFormTitle").textContent = "Editează: " + s.name_ro;
        document.getElementById("svcCat").value = s.category;
        document.getElementById("svcPrice").value = s.price_mdl;
        document.getElementById("svcDur").value = s.duration_min;
        document.getElementById("svcSort").value = s.sort_order;
        document.getElementById("svcNameRo").value = s.name_ro;
        document.getElementById("svcNameRu").value = s.name_ru;
        document.getElementById("svcNameEn").value = s.name_en;
        document.getElementById("svcDescRo").value = s.description_ro || "";
        document.getElementById("svcDescRu").value = s.description_ru || "";
        document.getElementById("svcDescEn").value = s.description_en || "";
        document.getElementById("svcActive").checked = Number(s.is_active) === 1;
        if (s.image_url) {
          document.getElementById("svcImgPreview").src = U.sanitizeUrl(s.image_url);
          document.getElementById("svcRemoveImgBtn").classList.remove("hidden");
        }
        var set = new Set((s.staff_ids || []).map(Number));
        document.querySelectorAll("input[name='svcStaffId']").forEach(function (c) { c.checked = set.has(Number(c.value)); });
        document.getElementById("serviceForm").scrollIntoView({ behavior: "smooth" });
      });
    });

    box.querySelectorAll("[data-svc-del]").forEach(function (b) {
      b.addEventListener("click", async function () {
        if (!window.confirm("Ștergi acest serviciu? Programările istorice rămân intacte.")) return;
        await U.apiFetch("/api/services?id=" + b.getAttribute("data-svc-del"), { method: "DELETE" });
        showToast("Serviciu șters.");
        loadServices();
      });
    });
  }

  // ======================== 5. LUCRĂRI / GALERIE ========================
  function populateWorkStaffSelect() {
    var opts = state.staff.filter(function (s) { return s.is_active === 1; }).map(function (m) {
      return '<option value="' + m.id + '">' + U.escapeHtml(m.name) + "</option>";
    }).join("");
    var s1 = document.getElementById("workStaffId");
    var s2 = document.getElementById("ewStaffId");
    if (s1) s1.innerHTML = opts;
    if (s2) s2.innerHTML = opts;
  }

  document.getElementById("workFilesInput")?.addEventListener("change", async function () {
    var files = Array.from(this.files || []).slice(0, 10);
    state.preparedWorks = [];
    var strip = document.getElementById("workPreviewStrip");
    strip.innerHTML = '<span class="text-[12px]">Se comprimă WebP...</span>';
    for (var i = 0; i < files.length; i += 1) {
      try {
        var res = await U.compressImageToWebP(files[i], { maxSide: 1400, maxBytes: 2000 * 1024 });
        state.preparedWorks.push(res);
      } catch (_) {}
    }
    strip.innerHTML = state.preparedWorks.map(function (w) {
      return '<img src="' + URL.createObjectURL(w.blob) + '" class="w-16 h-16 rounded-xl object-cover border border-[#E8E0D4]">';
    }).join("");
  });

  document.getElementById("workUploadForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    if (state.preparedWorks.length === 0) return showToast("Selectează cel puțin o poză.", true);
    var btn = document.getElementById("workUploadBtn");
    btn.disabled = true;
    try {
      var fd = new FormData();
      fd.append("category", document.getElementById("workCat").value);
      fd.append("title", document.getElementById("workTitle").value.trim());
      fd.append("description", document.getElementById("workDesc").value.trim());
      fd.append("sort_order", document.getElementById("workSort").value);
      if (document.getElementById("workStaffId").value) fd.append("staff_id", document.getElementById("workStaffId").value);
      fd.append("dimensions", JSON.stringify(state.preparedWorks.map(function (p) { return { width: p.width, height: p.height }; })));
      state.preparedWorks.forEach(function (p) { fd.append("files", p.file); });

      await U.apiFetch("/api/works", { method: "POST", body: fd });
      showToast("Lucrările au fost publicate!");
      this.reset();
      state.preparedWorks = [];
      document.getElementById("workPreviewStrip").innerHTML = "";
      loadAdminWorks(true);
    } catch (err) {
      showToast(err.message || "Eroare la încărcare.", true);
    } finally {
      btn.disabled = false;
    }
  });

  async function loadAdminWorks(reset) {
    var cat = document.getElementById("adminWorksFilter").value;
    var qs = new URLSearchParams({ limit: "24", admin: "1" });
    if (cat !== "all") qs.set("category", cat);
    if (!reset && state.worksCursor) qs.set("cursor", state.worksCursor);
    var res = await U.apiFetch("/api/works?" + qs.toString());
    state.works = reset ? (res.works || []) : state.works.concat(res.works || []);
    state.worksCursor = res.next_cursor || null;
    state.worksHasMore = Boolean(res.has_more);
    renderAdminWorks();
  }
  document.getElementById("adminWorksFilter")?.addEventListener("change", function () { loadAdminWorks(true); });
  document.getElementById("adminWorksMoreBtn")?.addEventListener("click", function () { loadAdminWorks(false); });

  function renderAdminWorks() {
    var grid = document.getElementById("adminWorksGrid");
    document.getElementById("adminWorksMoreBtn").classList.toggle("hidden", !state.worksHasMore);
    grid.innerHTML = state.works.map(function (w) {
      var isVis = Number(w.is_active === undefined || w.is_active === null ? 1 : w.is_active) === 1;
      return (
        '<div class="rounded-2xl border border-[#E8E0D4] bg-[#FCFBF8] overflow-hidden flex flex-col ' + (isVis ? "" : "opacity-65") + '">' +
        '  <div class="relative aspect-square bg-white">' +
        '    <img src="' + U.escapeHtml(U.sanitizeUrl(w.image_url)) + '" alt="" loading="lazy" class="w-full h-full object-cover">' +
        '    <span class="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold ' + (isVis ? "bg-[#ECF2EF] text-[#244B3B]" : "bg-stone-200 text-stone-700") + '">' + (isVis ? "Activă" : "Ascunsă") + "</span>" +
        "  </div>" +
        '  <div class="p-3 space-y-1.5">' +
        '    <div class="text-[12px] font-bold truncate">' + U.escapeHtml(w.title || w.category) + "</div>" +
        '    <div class="text-[11px] text-[#5A5952]">' + U.escapeHtml(w.category) + " · Ord: " + (w.sort_order || 100) + "</div>" +
        '    <div class="flex flex-wrap gap-1.5 pt-1">' +
        '      <button type="button" data-work-toggle="' + w.id + '" data-next-active="' + (isVis ? "0" : "1") + '" class="px-2.5 py-1 rounded-full border border-[#E8E0D4] bg-white text-[11px] font-semibold">' + (isVis ? "Ascunde" : "Activează") + "</button>" +
        '      <button type="button" data-work-edit="' + w.id + '" class="flex-1 py-1 rounded-full bg-[#244B3B] text-white text-[11px] font-semibold">Editează</button>' +
        '      <button type="button" data-work-del="' + w.id + '" class="px-2.5 py-1 rounded-full border border-rose-300 text-rose-700 text-[11px] font-semibold">Șterge</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }).join("");

    grid.querySelectorAll("[data-work-toggle]").forEach(function (b) {
      b.addEventListener("click", async function () {
        var fd = new FormData();
        fd.append("id", b.getAttribute("data-work-toggle"));
        fd.append("is_active", b.getAttribute("data-next-active"));
        await U.apiFetch("/api/works", { method: "PUT", body: fd });
        showToast(b.getAttribute("data-next-active") === "1" ? "Lucrare activată public." : "Lucrare ascunsă din galerie.");
        loadAdminWorks(true);
      });
    });

    grid.querySelectorAll("[data-work-edit]").forEach(function (b) {
      b.addEventListener("click", function () {
        var w = state.works.find(function (x) { return Number(x.id) === Number(b.getAttribute("data-work-edit")); });
        if (!w) return;
        document.getElementById("ewId").value = w.id;
        document.getElementById("ewCat").value = w.category;
        document.getElementById("ewSort").value = String(w.sort_order || 100);
        document.getElementById("ewTitle").value = w.title || "";
        document.getElementById("ewDesc").value = w.description || "";
        document.getElementById("ewStaffId").value = String(w.staff_id);
        var actEl = document.getElementById("ewActive");
        if (actEl) actEl.checked = Number(w.is_active === undefined || w.is_active === null ? 1 : w.is_active) === 1;
        document.getElementById("ewFile").value = "";
        document.getElementById("modalWorkEdit").classList.remove("hidden");
      });
    });

    grid.querySelectorAll("[data-work-del]").forEach(function (b) {
      b.addEventListener("click", async function () {
        if (!window.confirm("Ștergi definitiv această fotografie din galerie?")) return;
        await U.apiFetch("/api/works?id=" + b.getAttribute("data-work-del"), { method: "DELETE" });
        showToast("Lucrare ștearsă.");
        loadAdminWorks(true);
      });
    });
  }

  document.getElementById("editWorkForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var fd = new FormData();
    fd.append("id", document.getElementById("ewId").value);
    fd.append("category", document.getElementById("ewCat").value);
    fd.append("sort_order", document.getElementById("ewSort").value);
    fd.append("title", document.getElementById("ewTitle").value.trim());
    fd.append("description", document.getElementById("ewDesc").value.trim());
    fd.append("staff_id", document.getElementById("ewStaffId").value);
    var actEl = document.getElementById("ewActive");
    if (actEl) fd.append("is_active", actEl.checked ? "1" : "0");
    var file = document.getElementById("ewFile").files && document.getElementById("ewFile").files[0];
    if (file) {
      var comp = await U.compressImageToWebP(file, { maxSide: 1400, maxBytes: 2000 * 1024 });
      fd.append("image", comp.file);
    }
    await U.apiFetch("/api/works", { method: "PUT", body: fd });
    showToast("Lucrare actualizată.");
    document.getElementById("modalWorkEdit").classList.add("hidden");
    loadAdminWorks(true);
  });

  // ======================== 6. RECENZII ========================
  async function loadAdminReviews() {
    var st = document.getElementById("reviewsFilter")?.value || "";
    var res = await U.apiFetch("/api/reviews?admin=1" + (st ? "&status=" + encodeURIComponent(st) : ""));
    state.reviews = res.reviews || [];
    var pendingCount = state.reviews.filter(function (r) { return r.status === "pending"; }).length;
    var badge = document.getElementById("badgePendingRev");
    if (badge && !st) {
      badge.textContent = String(pendingCount);
      badge.classList.toggle("hidden", pendingCount === 0);
    }
    renderAdminReviews();
  }
  document.getElementById("reviewsFilter")?.addEventListener("change", loadAdminReviews);

  function renderAdminReviews() {
    var box = document.getElementById("adminReviewsList");
    if (!box) return;
    box.innerHTML = state.reviews.length
      ? state.reviews.map(function (r) {
          var safeImg = r.image_url ? U.sanitizeUrl(r.image_url, "") : "";
          return (
            '<div class="adm-card p-4 flex flex-wrap items-start justify-between gap-3">' +
            '  <div class="flex items-start gap-3.5 max-w-2xl min-w-0">' +
            (safeImg
              ? '<button type="button" data-adm-photo="' + U.escapeHtml(safeImg) + '" data-adm-photo-cap="' + U.escapeHtml("Recenzie · " + (r.client_name || "Clientă")) + '" class="relative w-20 h-20 rounded-2xl overflow-hidden border border-[#E8E0D4] bg-[#FCFBF8] shrink-0 group hover:border-[#244B3B] transition">' +
                '  <img src="' + U.escapeHtml(safeImg) + '" alt="Poză recenzie" class="w-full h-full object-cover">' +
                '  <span class="absolute inset-x-0 bottom-0 bg-[#282824]/70 text-white text-[9px] font-semibold text-center py-0.5">Vezi foto</span>' +
                "</button>"
              : "") +
            '    <div class="space-y-1 min-w-0">' +
            '      <div class="flex flex-wrap items-center gap-2">' +
            '        <strong class="text-[14px]">' + U.escapeHtml(r.client_name) + "</strong>" +
            '        <span class="text-[#B69A69] text-sm">' + "★".repeat(r.rating || 5) + "</span>" +
            '        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ' + (r.status === "approved" ? "bg-[#ECF2EF] text-[#244B3B]" : (r.status === "rejected" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800")) + '">' + U.escapeHtml(r.status) + "</span>" +
            (safeImg ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#F7F4EE] text-[#282824] border border-[#E8E0D4]">Cu poză</span>' : "") +
            "      </div>" +
            '      <p class="text-[13px] text-[#282824]/85">' + U.escapeHtml(r.comment) + "</p>" +
            '      <div class="text-[11px] text-[#282824]/55">' + U.escapeHtml(r.created_at) + (r.staff_name ? " · " + U.escapeHtml(r.staff_name) : "") + "</div>" +
            "    </div>" +
            "  </div>" +
            '  <div class="flex gap-1.5">' +
            (r.status !== "approved" ? '<button type="button" data-rev-act="approved" data-rev-id="' + r.id + '" class="px-3.5 py-1.5 rounded-full bg-[#244B3B] text-white text-[11px] font-semibold">Aprobă</button>' : "") +
            (r.status !== "rejected" ? '<button type="button" data-rev-act="rejected" data-rev-id="' + r.id + '" class="px-3.5 py-1.5 rounded-full border border-[#E8E0D4] text-[11px] font-semibold">Ascunde</button>' : "") +
            '    <button type="button" data-rev-del="' + r.id + '" class="px-3.5 py-1.5 rounded-full border border-rose-300 text-rose-700 text-[11px] font-semibold">Șterge</button>' +
            "  </div>" +
            "</div>"
          );
        }).join("")
      : '<p class="text-[13px] text-[#282824]/60">Nicio recenzie.</p>';

    box.querySelectorAll("[data-adm-photo]").forEach(function (b) {
      b.addEventListener("click", function () {
        openAdminPhotoModal(b.getAttribute("data-adm-photo"), b.getAttribute("data-adm-photo-cap") || "");
      });
    });

    box.querySelectorAll("[data-rev-act]").forEach(function (b) {
      b.addEventListener("click", async function () {
        await U.apiFetch("/api/reviews", { method: "PUT", json: { id: Number(b.getAttribute("data-rev-id")), status: b.getAttribute("data-rev-act") } });
        showToast("Status recenzie actualizat.");
        loadAdminReviews();
      });
    });
    box.querySelectorAll("[data-rev-del]").forEach(function (b) {
      b.addEventListener("click", async function () {
        if (!window.confirm("Ștergi definitiv această recenzie?")) return;
        await U.apiFetch("/api/reviews?id=" + b.getAttribute("data-rev-del"), { method: "DELETE" });
        showToast("Recenzie ștearsă.");
        loadAdminReviews();
      });
    });
  }

  // ======================== 7. PROMOȚII ========================
  document.getElementById("pTitleRo")?.addEventListener("input", function () {
    if (!state.slugTouched && !document.getElementById("pId").value) {
      document.getElementById("pSlug").value = slugify(this.value);
    }
  });
  document.getElementById("pSlug")?.addEventListener("input", function () { state.slugTouched = true; });
  document.getElementById("promoResetBtn")?.addEventListener("click", function () {
    document.getElementById("promoForm").reset();
    document.getElementById("pId").value = "";
    state.slugTouched = false;
  });

  document.getElementById("promoForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var id = document.getElementById("pId").value.trim();
    var fd = new FormData();
    if (id) fd.append("id", id);
    fd.append("type", document.getElementById("pType").value);
    fd.append("slug", document.getElementById("pSlug").value.trim());
    fd.append("discount_text", document.getElementById("pDiscount").value.trim());
    fd.append("promo_code", document.getElementById("pCode").value.trim());
    fd.append("original_price_mdl", document.getElementById("pOrigPrice")?.value.trim() || "0");
    fd.append("promo_price_mdl", document.getElementById("pPromoPrice")?.value.trim() || "0");
    fd.append("title_ro", document.getElementById("pTitleRo").value.trim());
    fd.append("title_ru", document.getElementById("pTitleRu").value.trim());
    fd.append("title_en", document.getElementById("pTitleEn").value.trim());
    fd.append("description_ro", document.getElementById("pDescRo").value.trim());
    fd.append("description_ru", document.getElementById("pDescRu").value.trim());
    fd.append("description_en", document.getElementById("pDescEn").value.trim());
    fd.append("starts_at", localValToIso(document.getElementById("pStarts").value));
    fd.append("ends_at", localValToIso(document.getElementById("pEnds").value));
    fd.append("show_on_home", document.getElementById("pShowHome").checked ? "1" : "0");
    fd.append("is_active", document.getElementById("pIsActive").checked ? "1" : "0");
    var file = document.getElementById("pImgFile").files && document.getElementById("pImgFile").files[0];
    if (file) {
      var comp = await U.compressImageToWebP(file, { maxSide: 1400, maxBytes: 1800 * 1024 });
      fd.append("image", comp.file);
    }
    try {
      await U.apiFetch("/api/promotions", { method: id ? "PUT" : "POST", body: fd });
      showToast("Promoție salvată.");
      this.reset();
      document.getElementById("pId").value = "";
      loadPromos();
    } catch (err) {
      showToast(err.message || "Eroare salvare promoție.", true);
    }
  });

  async function loadPromos() {
    var res = await U.apiFetch("/api/promotions?admin=1");
    state.promos = res.promotions || [];
    var nowMs = Date.now();
    document.getElementById("promosList").innerHTML = state.promos.length
      ? state.promos.map(function (p) {
          var endMs = Date.parse(String(p.ends_at).replace(" ", "T") + "Z");
          var expired = Number.isFinite(endMs) && nowMs >= endMs;
          return (
            '<div class="adm-card p-4 flex flex-wrap items-center justify-between gap-3">' +
            '  <div>' +
            '    <div class="flex items-center gap-2">' +
            '      <strong class="text-[14px]">' + U.escapeHtml(p.title_ro) + "</strong>" +
            (expired ? '<span class="px-2 py-0.5 rounded-full bg-stone-200 text-stone-700 text-[10px] font-bold">Expirată (ascunsă automat)</span>' : '<span class="px-2 py-0.5 rounded-full bg-[#ECF2EF] text-[#244B3B] text-[10px] font-bold">În interval</span>') +
            "    </div>" +
            '    <div class="text-[11px] text-[#282824]/65">/oferta/' + U.escapeHtml(p.slug) + " · Înscrieri: " + (p.entries_count || 0) + "</div>" +
            "  </div>" +
            '  <div class="flex gap-1.5">' +
            '    <button type="button" data-p-edit="' + p.id + '" class="px-3 py-1.5 rounded-full bg-[#282824] text-white text-[11px] font-semibold">Editează</button>' +
            (p.type === "contest" ? '<button type="button" data-p-entries="' + p.id + '" class="px-3 py-1.5 rounded-full border border-[#E8E0D4] text-[11px] font-semibold">Participanți</button>' : "") +
            '    <button type="button" data-p-del="' + p.id + '" class="px-3 py-1.5 rounded-full border border-rose-300 text-rose-700 text-[11px] font-semibold">Șterge</button>' +
            "  </div>" +
            "</div>"
          );
        }).join("")
      : '<p class="text-[13px] text-[#282824]/60">Nicio promoție creată.</p>';

    document.querySelectorAll("[data-p-edit]").forEach(function (b) {
      b.addEventListener("click", function () {
        var p = state.promos.find(function (x) { return Number(x.id) === Number(b.getAttribute("data-p-edit")); });
        if (!p) return;
        document.getElementById("pId").value = p.id;
        document.getElementById("pType").value = p.type;
        document.getElementById("pSlug").value = p.slug;
        document.getElementById("pDiscount").value = p.discount_text || "";
        document.getElementById("pCode").value = p.promo_code || "";
        if (document.getElementById("pOrigPrice")) document.getElementById("pOrigPrice").value = p.original_price_mdl > 0 ? String(p.original_price_mdl) : "";
        if (document.getElementById("pPromoPrice")) document.getElementById("pPromoPrice").value = p.promo_price_mdl > 0 ? String(p.promo_price_mdl) : "";
        document.getElementById("pTitleRo").value = p.title_ro || "";
        document.getElementById("pTitleRu").value = p.title_ru || "";
        document.getElementById("pTitleEn").value = p.title_en || "";
        document.getElementById("pDescRo").value = p.description_ro || "";
        document.getElementById("pDescRu").value = p.description_ru || "";
        document.getElementById("pDescEn").value = p.description_en || "";
        document.getElementById("pStarts").value = toDatetimeLocalVal(p.starts_at);
        document.getElementById("pEnds").value = toDatetimeLocalVal(p.ends_at);
        document.getElementById("pShowHome").checked = Number(p.show_on_home) === 1;
        document.getElementById("pIsActive").checked = Number(p.is_active) === 1;
      });
    });

    document.querySelectorAll("[data-p-entries]").forEach(function (b) {
      b.addEventListener("click", async function () {
        state.activePromoId = Number(b.getAttribute("data-p-entries"));
        var r = await U.apiFetch("/api/promotions?admin=1&entries=1&id=" + state.activePromoId);
        state.promoEntries = r.entries || [];
        document.getElementById("promoEntriesPanel").classList.remove("hidden");
        document.getElementById("promoEntriesList").innerHTML = state.promoEntries.map(function (e) {
          return '<div class="p-2 rounded-xl bg-[#FCFBF8] border border-[#E8E0D4]/50 flex justify-between"><span><strong>' + U.escapeHtml(e.client_name) + "</strong> · " + U.escapeHtml(e.client_contact) + "</span><span>" + U.escapeHtml(e.created_at) + "</span></div>";
        }).join("") || "<p>Fără înscrieri.</p>";
      });
    });

    document.querySelectorAll("[data-p-del]").forEach(function (b) {
      b.addEventListener("click", async function () {
        if (!window.confirm("Ștergi această promoție?")) return;
        await U.apiFetch("/api/promotions?id=" + b.getAttribute("data-p-del"), { method: "DELETE" });
        showToast("Promoție ștearsă.");
        loadPromos();
      });
    });
  }

  document.getElementById("closeEntriesBtn")?.addEventListener("click", function () {
    document.getElementById("promoEntriesPanel").classList.add("hidden");
  });
  document.getElementById("pickWinnerBtn")?.addEventListener("click", async function () {
    if (!state.activePromoId) return;
    try {
      var res = await U.apiFetch("/api/promotions", { method: "POST", json: { action: "pick_winner", id: state.activePromoId } });
      showToast("Câștigător extras: " + res.winner.client_name + " (" + res.winner.client_contact + ")");
    } catch (err) {
      showToast(err.message || "Eroare extragere.", true);
    }
  });
  document.getElementById("exportEntriesCsvBtn")?.addEventListener("click", function () {
    if (state.activePromoId) window.open("/api/promotions?admin=1&entries=1&format=csv&id=" + state.activePromoId, "_blank");
  });

  // ======================== 8. TRADUCERI & FAQ ========================
  document.getElementById("trResetBtn")?.addEventListener("click", function () { document.getElementById("translationForm").reset(); });

  document.getElementById("translationForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    try {
      await U.apiFetch("/api/translations", {
        method: "PUT",
        json: {
          key: document.getElementById("trKey").value.trim(),
          category: document.getElementById("trCat").value,
          ro: document.getElementById("trRo").value.trim(),
          ru: document.getElementById("trRu").value.trim(),
          en: document.getElementById("trEn").value.trim(),
        },
      });
      showToast("Traducere salvată.");
      this.reset();
      loadTranslations();
    } catch (err) {
      showToast(err.message || "Eroare salvare traducere.", true);
    }
  });

  async function loadTranslations() {
    var res = await U.apiFetch("/api/translations?admin=1");
    state.translations = res.rows || [];
    document.getElementById("translationsList").innerHTML = state.translations.length
      ? state.translations.map(function (t) {
          return (
            '<div class="adm-card p-4 flex flex-wrap items-start justify-between gap-3">' +
            '  <div class="space-y-1 max-w-3xl">' +
            '    <div class="flex items-center gap-2"><code class="text-[12px] font-bold text-[#244B3B]">' + U.escapeHtml(t.key) + '</code><span class="px-2 py-0.5 rounded-full bg-[#FCFBF8] border text-[10px] font-bold uppercase">' + U.escapeHtml(t.category) + "</span></div>" +
            '    <div class="text-[12px]"><strong>RO:</strong> ' + U.escapeHtml(t.ro) + "</div>" +
            '    <div class="text-[12px] text-[#282824]/75"><strong>RU:</strong> ' + U.escapeHtml(t.ru) + "</div>" +
            '    <div class="text-[12px] text-[#282824]/75"><strong>EN:</strong> ' + U.escapeHtml(t.en) + "</div>" +
            "  </div>" +
            '  <div class="flex gap-1.5">' +
            '    <button type="button" data-tr-edit="' + U.escapeHtml(t.key) + '" class="px-3 py-1.5 rounded-full bg-[#282824] text-white text-[11px] font-semibold">Editează</button>' +
            '    <button type="button" data-tr-del="' + U.escapeHtml(t.key) + '" class="px-3 py-1.5 rounded-full border border-rose-300 text-rose-700 text-[11px] font-semibold">Șterge</button>' +
            "  </div>" +
            "</div>"
          );
        }).join("")
      : '<p class="text-[13px] text-[#282824]/60">Nicio traducere personalizată încă.</p>';

    document.querySelectorAll("[data-tr-edit]").forEach(function (b) {
      b.addEventListener("click", function () {
        var row = state.translations.find(function (r) { return r.key === b.getAttribute("data-tr-edit"); });
        if (!row) return;
        document.getElementById("trKey").value = row.key;
        document.getElementById("trCat").value = row.category;
        document.getElementById("trRo").value = row.ro || "";
        document.getElementById("trRu").value = row.ru || "";
        document.getElementById("trEn").value = row.en || "";
        document.getElementById("translationForm").scrollIntoView({ behavior: "smooth" });
      });
    });

    document.querySelectorAll("[data-tr-del]").forEach(function (b) {
      b.addEventListener("click", async function () {
        if (!window.confirm("Ștergi cheia „" + b.getAttribute("data-tr-del") + "”?")) return;
        await U.apiFetch("/api/translations?key=" + encodeURIComponent(b.getAttribute("data-tr-del")), { method: "DELETE" });
        showToast("Cheie ștearsă.");
        loadTranslations();
      });
    });
  }

  document.querySelectorAll("[data-quick-tr-key]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var key = btn.getAttribute("data-quick-tr-key");
      var cat = btn.getAttribute("data-quick-tr-cat") || "page";
      var existing = state.translations.find(function (r) { return r.key === key; });
      document.getElementById("trKey").value = key;
      document.getElementById("trCat").value = existing ? existing.category : cat;
      document.getElementById("trRo").value = existing ? (existing.ro || "") : "";
      document.getElementById("trRu").value = existing ? (existing.ru || "") : "";
      document.getElementById("trEn").value = existing ? (existing.en || "") : "";
      document.getElementById("translationForm").scrollIntoView({ behavior: "smooth" });
    });
  });

  document.getElementById("quickNewFaqBtn")?.addEventListener("click", function () {
    document.getElementById("translationForm").reset();
    var faqNums = state.translations
      .map(function (r) { var m = /^faq_(\d+)$/.exec(r.key); return m ? Number(m[1]) : 0; })
      .filter(Boolean);
    var nextNum = faqNums.length ? Math.max.apply(null, faqNums) + 1 : 1;
    document.getElementById("trKey").value = "faq_" + nextNum;
    document.getElementById("trCat").value = "faq";
    document.getElementById("trRo").focus();
  });

  // ======================== 10. SETĂRI SALON ========================
  var SETTING_TEXT_IDS = [
    "address_ro", "address_ru", "address_en",
    "work_hours_ro", "work_hours_ru", "work_hours_en",
    "phone", "viber_whatsapp", "maps_url", "instagram_url", "tiktok_url",
    "default_lang", "seo_title_ro", "seo_title_ru", "seo_title_en",
    "seo_description_ro", "seo_description_ru", "seo_description_en",
    "sender_email", "owner_notify_email",
    "maintenance_eta", "maintenance_message_ro", "maintenance_message_ru", "maintenance_message_en"
  ];

  function updateMaintenanceBanner() {
    var b = document.getElementById("adminMaintBanner");
    if (!b) return;
    b.classList.toggle("hidden", state.settings.maintenance_mode !== "1");
  }

  document.getElementById("bannerGoSettingsBtn")?.addEventListener("click", function () {
    switchTab("settings");
  });

  async function loadSettings() {
    var res = await U.apiFetch("/api/settings");
    state.settings = res.settings || {};
    SETTING_TEXT_IDS.forEach(function (k) {
      var el = document.getElementById("set_" + k);
      if (el) el.value = state.settings[k] || "";
    });
    var priv = document.getElementById("set_privacy_review_initial_only");
    if (priv) priv.checked = state.settings.privacy_review_initial_only === "1";
    var mm = document.getElementById("set_maintenance_mode");
    if (mm) mm.checked = state.settings.maintenance_mode === "1";
    updateMaintenanceBanner();
  }

  document.getElementById("settingsForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var payload = {};
    SETTING_TEXT_IDS.forEach(function (k) {
      var el = document.getElementById("set_" + k);
      if (el) payload[k] = el.value.trim();
    });
    payload.privacy_review_initial_only = document.getElementById("set_privacy_review_initial_only").checked ? "1" : "0";
    payload.maintenance_mode = document.getElementById("set_maintenance_mode")?.checked ? "1" : "0";
    try {
      var upd = await U.apiFetch("/api/settings", { method: "PUT", json: payload });
      if (upd && upd.settings) state.settings = upd.settings;
      else state.settings.maintenance_mode = payload.maintenance_mode;
      updateMaintenanceBanner();
      showToast(payload.maintenance_mode === "1" ? "Setări salvate — Modul Mentenanță ACTIV." : "Setările salonului au fost salvate.");
    } catch (err) {
      showToast(err.message || "Eroare la salvarea setărilor.", true);
    }
  });

  // ======================== 10. SECURITATE OWNER & SESIUNI ========================
  async function loadSecurityPanel() {
    var [authRes, sessRes] = await Promise.allSettled([U.apiFetch("/api/auth"), U.apiFetch("/api/auth?sessions=1")]);
    if (authRes.status === "fulfilled") {
      state.security = authRes.value.security || {};
      document.getElementById("secStatusPills").innerHTML = [
        "OWNER: " + (authRes.value.owner?.email || ""),
        "Metodă curentă: " + (authRes.value.auth_via === "zero_trust" ? "Cloudflare Zero Trust" : "Sesiune Parolă"),
        "Parolă locală: " + (state.security.has_password ? "Setată ✓" : "Nesetată"),
        "2FA TOTP: " + (state.security.totp_enabled ? "Activ ✓" : "Inactiv"),
      ].map(function (t) { return '<span class="px-3 py-1 rounded-full bg-[#FCFBF8] border border-[#E8E0D4] text-[11px] font-semibold">' + U.escapeHtml(t) + "</span>"; }).join("");

      document.getElementById("secCurPwdWrap").classList.toggle("hidden", !state.security.has_password || state.authVia === "zero_trust");
      document.getElementById("totpStateText").textContent = state.security.totp_enabled
        ? "Autentificarea în 2 pași este ACTIVĂ — nimeni nu poate intra doar cu parola."
        : "Autentificarea în 2 pași NU este activată încă. Activeaz-o mai jos pentru protecție anti-spargere.";
      document.getElementById("totpDisableBtn").classList.toggle("hidden", !state.security.totp_enabled);

      var ztBtn = document.getElementById("ztOnlyToggleBtn");
      if (ztBtn) {
        var isZtOnly = Boolean(state.security.zero_trust_only);
        ztBtn.textContent = isZtOnly ? "Mod Exclusiv Zero Trust: ACTIV (Dezactivează)" : "Activează Mod Exclusiv Zero Trust";
        ztBtn.className = isZtOnly
          ? "shrink-0 px-4 py-2 rounded-full bg-[#244B3B] text-white text-[12px] font-semibold transition"
          : "shrink-0 px-4 py-2 rounded-full border border-[#244B3B] text-[#244B3B] hover:bg-[#ECF2EF] text-[12px] font-semibold transition";
      }
    }
    if (sessRes.status === "fulfilled") {
      var list = sessRes.value.sessions || [];
      document.getElementById("sessionsList").innerHTML = list.length
        ? list.map(function (s) {
            return (
              '<div class="p-3 rounded-xl bg-[#FCFBF8] border border-[#E8E0D4]/60 flex flex-wrap justify-between gap-2">' +
              '  <span><strong>' + (s.is_current ? "Sesiunea curentă ✓" : "Dispozitiv") + "</strong> · IP: " + U.escapeHtml(s.ip_hint || "—") + " · " + U.escapeHtml(String(s.user_agent || "").slice(0, 60)) + "</span>" +
              '  <span class="text-[#282824]/60">Expiră: ' + U.escapeHtml(formatUtcToChisinau(s.expires_at)) + "</span>" +
              "</div>"
            );
          }).join("")
        : "<p>Nicio sesiune bazată pe parolă activă.</p>";
    }
  }

  document.getElementById("ownerPwdForm")?.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    try {
      var res = await U.apiFetch("/api/auth", {
        method: "POST",
        json: {
          action: "set_password",
          current_password: document.getElementById("secCurPwd").value,
          new_password: document.getElementById("secNewPwd").value,
        },
      });
      showToast(res.message || "Parolă salvată.");
      this.reset();
      loadSecurityPanel();
    } catch (err) {
      showToast(err.message || "Eroare parolă.", true);
    }
  });

  document.getElementById("totpSetupBtn")?.addEventListener("click", async function () {
    var res = await U.apiFetch("/api/auth", { method: "POST", json: { action: "setup_2fa" } });
    document.getElementById("totpSecretCode").textContent = res.secret;
    var linkEl = document.getElementById("totpDeepLinkBtn");
    if (linkEl && res.otpauth_url) linkEl.href = res.otpauth_url;
    var qrBox = document.getElementById("totpQrBox");
    if (qrBox && window.qrcode && res.otpauth_url) {
      try {
        var qr = window.qrcode(0, "M");
        qr.addData(res.otpauth_url);
        qr.make();
        qrBox.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 3, scalable: true, alt: "Cod QR 2FA Kamelia Admin" });
        var svgEl = qrBox.querySelector("svg");
        if (svgEl) svgEl.setAttribute("class", "w-44 h-44 block mx-auto");
        qrBox.classList.remove("hidden");
      } catch (_) {
        qrBox.classList.add("hidden");
      }
    }
    document.getElementById("totpSetupBox").classList.remove("hidden");
  });

  document.getElementById("totpCopySecretBtn")?.addEventListener("click", function () {
    var code = document.getElementById("totpSecretCode")?.textContent || "";
    if (!code) return;
    navigator.clipboard?.writeText(code);
    showToast("Cheia secretă 2FA a fost copiată!");
  });

  document.getElementById("totpVerifyBtn")?.addEventListener("click", async function () {
    try {
      await U.apiFetch("/api/auth", { method: "POST", json: { action: "enable_2fa", code: document.getElementById("totpVerifyInput").value.trim() } });
      showToast("2FA TOTP a fost activat!");
      document.getElementById("totpSetupBox").classList.add("hidden");
      document.getElementById("adminNotifBanner")?.classList.add("hidden");
      loadSecurityPanel();
    } catch (err) {
      showToast(err.message || "Cod invalid.", true);
    }
  });

  document.getElementById("totpDisableBtn")?.addEventListener("click", async function () {
    if (!window.confirm("Dezactivezi verificarea în 2 pași?")) return;
    var payload = { action: "disable_2fa" };
    if (state.authVia !== "zero_trust") {
      payload.current_password = window.prompt("Confirmă parola OWNER curentă:") || "";
      payload.code = window.prompt("Confirmă codul curent de 6 cifre din Authenticator:") || "";
    }
    try {
      await U.apiFetch("/api/auth", { method: "POST", json: payload });
      showToast("2FA dezactivat.");
      loadSecurityPanel();
    } catch (err) {
      showToast(err.message || "Nu s-a putut dezactiva 2FA.", true);
    }
  });

  document.getElementById("ztOnlyToggleBtn")?.addEventListener("click", async function () {
    var nextVal = !state.security.zero_trust_only;
    if (nextVal && !window.confirm("Blochezi complet autentificarea cu parolă și permiți accesul EXCLUSIV prin Cloudflare Zero Trust Access? Asigură-te că ai testat deja accesul Zero Trust pe acest domeniu.")) {
      return;
    }
    try {
      await U.apiFetch("/api/auth", { method: "POST", json: { action: "set_zero_trust_only", enabled: nextVal } });
      showToast(nextVal ? "Autentificarea cu parolă a fost dezactivată (exclusiv Zero Trust)." : "Autentificarea cu parolă + 2FA a fost reactivată.");
      loadSecurityPanel();
    } catch (err) {
      showToast(err.message || "Eroare la actualizarea modului Zero Trust.", true);
    }
  });

  document.getElementById("revokeSessionsBtn")?.addEventListener("click", async function () {
    if (!window.confirm("Deconectezi toate celelalte sesiuni OWNER active?")) return;
    await U.apiFetch("/api/auth", { method: "POST", json: { action: "revoke_sessions" } });
    showToast("Alte sesiuni revocate.");
    loadSecurityPanel();
  });

  // ======================== 3. CLIENȚI & ISTORIC ========================
  async function loadClients() {
    var q = document.getElementById("clientsSearchQ")?.value.trim() || "";
    var qs = q ? "?q=" + encodeURIComponent(q) : "";
    try {
      var res = await U.apiFetch("/api/clients" + qs);
      state.clients = res.clients || [];
      renderClients();
    } catch (err) {
      showToast(err.message || "Eroare încărcare clienți.", true);
    }
  }

  function renderClients() {
    var box = document.getElementById("clientsList");
    var pill = document.getElementById("clientsCountPill");
    if (pill) pill.textContent = state.clients.length + " clienți";
    if (!box) return;

    box.innerHTML = state.clients.length
      ? state.clients.map(function (c) {
          var isSel = state.activeClientKey === c.client_key;
          return (
            '<div class="adm-card p-4 flex flex-wrap items-center justify-between gap-3 ' + (isSel ? "border-[#244B3B] ring-1 ring-[#244B3B]" : "") + '">' +
            '  <div class="min-w-0 space-y-0.5">' +
            '    <div class="font-bold text-[14px] text-[#282824] truncate">' + U.escapeHtml(c.client_name) + "</div>" +
            '    <div class="text-[12px] text-[#5A5952] tabular-nums">' + U.escapeHtml(c.client_phone || "—") + (c.client_email ? " · " + U.escapeHtml(c.client_email) : "") + "</div>" +
            '    <div class="flex flex-wrap gap-1.5 pt-1 text-[11px] font-semibold">' +
            '      <span class="px-2 py-0.5 rounded-full bg-[#ECF2EF] text-[#244B3B]">' + c.total_bookings + " vizite (" + c.completed_bookings + " fin.)</span>" +
            (c.total_paid_mdl > 0 ? '<span class="px-2 py-0.5 rounded-full bg-[#F7F4EE] border border-[#E8E0D4] text-[#282824]">' + c.total_paid_mdl + " MDL achitat</span>" : "") +
            (c.last_booking_date ? '<span class="text-[#5A5952]">Ultima: ' + U.escapeHtml(c.last_booking_date) + "</span>" : "") +
            "    </div>" +
            "  </div>" +
            '  <button type="button" data-client-key="' + U.escapeHtml(c.client_key) + '" class="px-3.5 py-2 rounded-full bg-[#244B3B] hover:bg-[#19372B] text-white text-[11px] font-semibold shrink-0">Vezi istoric</button>' +
            "</div>"
          );
        }).join("")
      : '<div class="adm-card p-6 text-center text-[13px] text-[#5A5952]">Nicio clientă găsită.</div>';

    box.querySelectorAll("[data-client-key]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.activeClientKey = b.getAttribute("data-client-key");
        renderClients();
        renderClientHistory(state.activeClientKey);
      });
    });

    if (state.activeClientKey) renderClientHistory(state.activeClientKey);
  }

  function renderClientHistory(key) {
    var box = document.getElementById("clientHistoryBox");
    var cl = state.clients.find(function (c) { return c.client_key === key; });
    if (!box || !cl) return;

    var histHtml = (cl.history || []).map(function (h) {
      var st = STATUS_BADGES[h.status] || STATUS_BADGES.pending;
      return (
        '<div class="p-3 rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4] space-y-1 text-[12px]">' +
        '  <div class="flex items-center justify-between gap-2">' +
        '    <strong class="text-[#282824] tabular-nums">' + U.escapeHtml(h.local_date + " " + h.local_time) + "</strong>" +
        '    <span class="px-2 py-0.5 rounded-full border text-[10px] font-bold ' + st.cls + '">' + U.escapeHtml(st.label) + "</span>" +
        "  </div>" +
        '  <div class="font-medium text-[#244B3B]">' + U.escapeHtml(h.service) + "</div>" +
        '  <div class="flex items-center justify-between text-[#5A5952] text-[11px]">' +
        '    <span>Specialist: ' + U.escapeHtml(h.staff_name || "—") + "</span>" +
        (Number(h.paid_amount_mdl) > 0 ? '<strong class="text-[#282824]">' + Number(h.paid_amount_mdl) + " MDL</strong>" : "") +
        "  </div>" +
        (h.inspiration_image_url || h.inspiration_note
          ? '<div class="flex items-center gap-2 pt-1.5 border-t border-[#E8E0D4]/60">' +
            (h.inspiration_image_url
              ? '<button type="button" data-hist-photo="' + U.escapeHtml(U.sanitizeUrl(h.inspiration_image_url, "")) + '" data-hist-cap="' + U.escapeHtml(cl.client_name + " — " + (h.inspiration_note || h.service)) + '" class="w-10 h-10 rounded-lg overflow-hidden border border-[#E8E0D4] shrink-0">' +
                '  <img src="' + U.escapeHtml(U.sanitizeUrl(h.inspiration_image_url, "")) + '" alt="Model" class="w-full h-full object-cover">' +
                "</button>"
              : "") +
            '  <div class="text-[11px] text-[#244B3B] font-medium min-w-0 break-words">' + U.escapeHtml(h.inspiration_note || "Model de stil ales") + "</div>" +
            "</div>"
          : "") +
        (h.notes ? '<div class="text-[11px] italic text-[#5A5952] pt-0.5">Notă: ' + U.escapeHtml(h.notes) + "</div>" : "") +
        "</div>"
      );
    }).join("");

    box.innerHTML =
      '<div class="flex items-start justify-between gap-2 pb-3 border-b border-[#E8E0D4]">' +
      '  <div class="min-w-0">' +
      '    <h3 class="font-editorial text-[24px] font-bold text-[#282824] truncate">' + U.escapeHtml(cl.client_name) + "</h3>" +
      '    <div class="text-[12px] text-[#5A5952] tabular-nums">' + U.escapeHtml(cl.client_phone || "—") + (cl.client_email ? " · " + U.escapeHtml(cl.client_email) : "") + "</div>" +
      "  </div>" +
      '  <button id="rebookClientBtn" type="button" class="shrink-0 px-3 py-1.5 rounded-full bg-[#244B3B] text-white text-[11px] font-semibold">+ Programează</button>' +
      "</div>" +
      '<div class="space-y-2 max-h-[480px] overflow-y-auto pr-0.5">' + (histHtml || '<p class="text-[12px] text-[#5A5952]">Fără istoric.</p>') + "</div>";

    box.querySelectorAll("[data-hist-photo]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        openAdminPhotoModal(btn.getAttribute("data-hist-photo"), btn.getAttribute("data-hist-cap") || "");
      });
    });
    document.getElementById("rebookClientBtn")?.addEventListener("click", function () {
      openManualBookingModal(getChisinauTodayIso(), "");
      document.getElementById("mbClientName").value = cl.client_name || "";
      document.getElementById("mbClientPhone").value = cl.client_phone || "";
      document.getElementById("mbClientEmail").value = cl.client_email || "";
    });
  }

  document.getElementById("clientsSearchQ")?.addEventListener("input", function () {
    loadClients();
  });

  // ======================== 12. AUDIT LOG ========================
  async function loadAuditLogs() {
    var ent = document.getElementById("auditEntityFilter")?.value || "";
    var res = await U.apiFetch("/api/audit?limit=100" + (ent ? "&entity_type=" + encodeURIComponent(ent) : ""));
    state.auditLogs = res.logs || [];
    document.getElementById("auditLogList").innerHTML = state.auditLogs.length
      ? state.auditLogs.map(function (l) {
          return (
            '<div class="adm-card p-3.5 text-[12px] space-y-1">' +
            '  <div class="flex flex-wrap items-center justify-between gap-2">' +
            '    <span><strong class="text-[#244B3B]">' + U.escapeHtml(l.action) + "</strong> · " + U.escapeHtml(l.entity_type + "#" + l.entity_id) + "</span>" +
            '    <span class="text-[#282824]/60 tabular-nums">' + U.escapeHtml(formatUtcToChisinau(l.created_at)) + " · " + U.escapeHtml(l.actor_email) + "</span>" +
            "  </div>" +
            (l.after_json ? '<pre class="text-[11px] bg-[#FCFBF8] p-2 rounded-xl overflow-x-auto text-[#282824]/80">' + U.escapeHtml(l.after_json) + "</pre>" : "") +
            "</div>"
          );
        }).join("")
      : '<p class="text-[13px] text-[#282824]/60">Nu există înregistrări în jurnal.</p>';
  }
  document.getElementById("auditEntityFilter")?.addEventListener("change", loadAuditLogs);
  document.getElementById("auditRefreshBtn")?.addEventListener("click", loadAuditLogs);

  // ======================== 13. TELEGRAM & AUTOMATIZĂRI ========================
  var TG_BOOL_IDS = [
    "tg_notify_new_booking",
    "tg_notify_cancel",
    "tg_notify_modify",
    "tg_notify_new_client",
    "tg_notify_tomorrow",
    "tg_notify_daily_summary",
    "tg_notify_monthly_report",
    "tg_auto_rem_24h",
    "tg_auto_rem_2h",
    "tg_auto_feedback",
    "tg_auto_birthday",
    "tg_auto_waitlist",
  ];
  var TG_TPL_IDS = [
    "tg_tpl_rem_24h",
    "tg_tpl_rem_2h",
    "tg_tpl_feedback",
    "tg_tpl_birthday",
    "tg_tpl_promo_prefix",
  ];

  document.getElementById("bkIntTgBadge")?.addEventListener("click", function () {
    switchTab("telegram");
  });

  document.querySelectorAll("[data-jump-tab]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var target = btn.getAttribute("data-jump-tab");
      if (target) switchTab(target);
    });
  });

  async function loadTelegramPanel() {
    var detailsEl = document.getElementById("tgWebhookDetails");
    var pillsEl = document.getElementById("tgStatusPills");
    if (detailsEl) detailsEl.textContent = "Se verifică conexiunea Telegram...";
    try {
      var res = await U.apiFetch("/api/telegram-admin");
      var st = res.status || {};
      var cfg = res.config || {};
      var uStats = res.users_stats || {};
      state.tgDefaults = res.templates_defaults || {};

      if (pillsEl) {
        var botOk = st.bot_configured && st.bot_info;
        var whUrl = st.webhook_info?.url || "";
        pillsEl.innerHTML = [
          pillHtml("Token Bot: " + (st.bot_configured ? "Configurat" : "Lipsește Secret"), st.bot_configured ? "ok" : "warn"),
          pillHtml("Webhook Secret: " + (st.webhook_secret_configured ? "Configurat" : "Lipsește Secret"), st.webhook_secret_configured ? "ok" : "warn"),
          pillHtml("Bot: " + (botOk ? "@" + st.bot_info.username : (st.live_error || "Neconectat")), botOk ? "ok" : "warn"),
          pillHtml("Webhook: " + (whUrl ? "Activ" : "Inactiv"), whUrl ? "ok" : "neutral"),
          pillHtml("Utilizatori TG: " + Number(uStats.total || 0) + " (" + Number(uStats.promo_opt_in || 0) + " abonați)", "neutral"),
          pillHtml("Ținte OWNER: " + ((st.owner_targets || []).length || 0), (st.owner_targets || []).length ? "ok" : "warn"),
        ].join("");
      }

      if (detailsEl) {
        var wi = st.webhook_info || {};
        if (!st.bot_configured) {
          detailsEl.innerHTML =
            '<strong class="text-[#282824]">Pași rapizi pentru activare:</strong> Adaugă secretele criptate <code>TELEGRAM_BOT_TOKEN</code> (de la @BotFather) și <code>TELEGRAM_WEBHOOK_SECRET</code> în Cloudflare Pages → Settings → Variables and Secrets, apoi apasă <strong>🔗 Activează Webhook Automat</strong>.';
        } else {
          detailsEl.innerHTML =
            '<div><strong>URL Webhook:</strong> <code>' + U.escapeHtml(wi.url || "Neactivat încă — apasă butonul Activează Webhook Automat") + "</code></div>" +
            '<div class="mt-1"><strong>Update-uri în așteptare:</strong> ' + Number(wi.pending_update_count || 0) +
            (wi.last_error_message ? ' · <span class="text-rose-700 font-semibold">Ultima eroare: ' + U.escapeHtml(wi.last_error_message) + "</span>" : "") +
            "</div>";
        }
      }

      var buEl = document.getElementById("tg_bot_username");
      var oidEl = document.getElementById("tg_owner_ids");
      if (buEl) buEl.value = cfg.tg_bot_username || "";
      if (oidEl) oidEl.value = cfg.tg_owner_ids || "";

      TG_BOOL_IDS.forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.checked = String(cfg[id]) === "1";
      });
      TG_TPL_IDS.forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.value = cfg[id] || "";
      });

      var stBox = document.getElementById("tgStaffTgSummary");
      if (stBox) {
        var staffList = res.staff || [];
        stBox.innerHTML = staffList.length
          ? staffList.map(function (m) {
              var hasId = /^\d{5,20}$/.test(String(m.telegram_user_id || ""));
              return (
                '<span class="px-3 py-1.5 rounded-full border text-[11px] font-semibold ' +
                (hasId ? "bg-[#ECF2EF] text-[#244B3B] border-[#244B3B]/25" : "bg-amber-50 text-amber-800 border-amber-200") + '">' +
                (m.role === "owner" ? "👑 " : "👩‍🎨 ") +
                U.escapeHtml(m.name) + " · " +
                (hasId ? "ID " + U.escapeHtml(m.telegram_user_id) : "Fără ID Telegram") +
                (m.role !== "owner" ? (Number(m.can_self_confirm) === 1 ? " · Autonom" : " · Acord Principal") : "") +
                "</span>"
              );
            }).join("")
          : '<span class="text-[#5A5952]">Niciun specialist activ.</span>';
      }

      var wlBox = document.getElementById("tgWaitlistBox");
      if (wlBox) {
        var wl = res.waitlist || [];
        wlBox.innerHTML = wl.length
          ? wl.map(function (w) {
              return (
                '<div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#FCFBF8] border border-[#E8E0D4]/70">' +
                '  <div class="min-w-0">' +
                '    <div class="font-bold text-[#282824]">' + U.escapeHtml(w.client_name) + " · " + U.escapeHtml(w.client_phone) + "</div>" +
                '    <div class="text-[11px] text-[#5A5952]">' + U.escapeHtml(w.service_name || "Orice serviciu") + " · Data dorită: " + U.escapeHtml(w.desired_date || "Oricând") +
                (w.notified_at ? " · <em>Notificat</em>" : "") + "</div>" +
                "  </div>" +
                '  <button type="button" data-del-wl="' + w.id + '" class="shrink-0 px-2.5 py-1 rounded-full border border-rose-200 text-rose-700 text-[11px] font-semibold">Șterge</button>' +
                "</div>"
              );
            }).join("")
          : '<p class="text-[#5A5952]">Lista de așteptare este goală.</p>';

        wlBox.querySelectorAll("[data-del-wl]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = Number(btn.getAttribute("data-del-wl"));
            if (id) postTelegramAction("delete_waitlist", { id: id });
          });
        });
      }

      var dlBox = document.getElementById("tgDispatchLogsBox");
      if (dlBox) {
        var logs = res.dispatch_logs || [];
        dlBox.innerHTML = logs.length
          ? logs.map(function (l) {
              return (
                '<div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#FCFBF8] border border-[#E8E0D4]/70">' +
                '  <span class="font-semibold text-[#244B3B]">' + U.escapeHtml(l.dispatch_type) + " · <code>" + U.escapeHtml(l.dispatch_key) + "</code></span>" +
                '  <span class="text-[11px] text-[#5A5952] tabular-nums">' + U.escapeHtml(formatUtcToChisinau(l.created_at)) + "</span>" +
                "</div>"
              );
            }).join("")
          : '<p class="text-[#5A5952]">Nicio notificare automată executată încă.</p>';
      }
    } catch (err) {
      if (detailsEl) {
        detailsEl.innerHTML = '<span class="text-rose-700">' + U.escapeHtml(err.message || "Eroare la încărcare Telegram.") + "</span>";
      }
    }
  }

  function pillHtml(label, tone) {
    var cls =
      tone === "ok"
        ? "bg-[#ECF2EF] text-[#244B3B] border-[#244B3B]/30"
        : tone === "warn"
          ? "bg-amber-50 text-amber-800 border-amber-200"
          : "bg-[#FCFBF8] text-[#5A5952] border-[#E8E0D4]";
    return '<span class="px-3 py-1 rounded-full border font-semibold text-[11px] ' + cls + '">' + U.escapeHtml(label) + "</span>";
  }

  async function postTelegramAction(action, payload) {
    var outEl = document.getElementById("tgCronLastResult");
    try {
      var res = await U.apiFetch("/api/telegram-admin", {
        method: "POST",
        json: Object.assign({ action: action }, payload || {}),
      });
      if (action === "set_webhook") showToast("Webhook activat pe " + (res.webhook_url || "") + "!", false);
      else if (action === "delete_webhook") showToast("Webhook deconectat.", false);
      else if (action === "test_connection") showToast("Test reușit! Mesaj trimis către @" + (res.bot?.username || "bot") + " (" + res.sent_count + " destinatari).", false);
      else if (action === "save_config") showToast("Configurarea Telegram a fost salvată.", false);
      else if (action === "broadcast_promo") showToast("Promoția a fost trimisă la " + res.sent + "/" + res.total_subscribers + " abonate!", false);
      else if (action === "delete_waitlist") showToast("Înregistrare ștearsă din lista de așteptare.", false);
      else if (action === "run_cron") {
        showToast("Verificările automate au fost executate.", false);
        if (outEl) {
          outEl.classList.remove("hidden");
          outEl.innerHTML =
            "<strong>Rezultat rulare (" + U.escapeHtml(res.chisinau_now || "") + "):</strong> " +
            "<code>" + U.escapeHtml(JSON.stringify(res.summary || {})) + "</code>";
        }
      }
      await loadTelegramPanel();
      await loadCalendarIntegrations(false);
    } catch (err) {
      showToast(err.message || "Eroare operațiune Telegram.", true);
    }
  }

  document.getElementById("tgRefreshBtn")?.addEventListener("click", loadTelegramPanel);
  document.getElementById("tgSetWebhookBtn")?.addEventListener("click", function () {
    postTelegramAction("set_webhook");
  });
  document.getElementById("tgDelWebhookBtn")?.addEventListener("click", function () {
    if (window.confirm("Sigur deconectezi webhook-ul Telegram?")) postTelegramAction("delete_webhook");
  });
  document.getElementById("tgTestConnBtn")?.addEventListener("click", function () {
    postTelegramAction("test_connection");
  });
  document.getElementById("tgRunCronAllBtn")?.addEventListener("click", function () {
    postTelegramAction("run_cron", { force_section: "" });
  });
  document.getElementById("tgRunTomorrowBtn")?.addEventListener("click", function () {
    postTelegramAction("run_cron", { force_section: "tomorrow" });
  });
  document.getElementById("tgRunDailyBtn")?.addEventListener("click", function () {
    postTelegramAction("run_cron", { force_section: "daily" });
  });
  document.getElementById("tgRunMonthlyBtn")?.addEventListener("click", function () {
    postTelegramAction("run_cron", { force_section: "monthly" });
  });
  document.getElementById("tgBroadcastPromoBtn")?.addEventListener("click", function () {
    if (!window.confirm("Trimiți promoția activă tuturor clientelor abonate pe Telegram?")) return;
    postTelegramAction("broadcast_promo");
  });
  document.getElementById("tgResetTplBtn")?.addEventListener("click", function () {
    var defs = state.tgDefaults || {};
    TG_TPL_IDS.forEach(function (id) {
      var el = document.getElementById(id);
      if (el && defs[id]) el.value = defs[id];
    });
    showToast("Șabloanele au fost completate în formular — apasă Salvează pentru aplicare.", false);
  });
  document.getElementById("tgConfigForm")?.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var payload = {
      tg_bot_username: document.getElementById("tg_bot_username")?.value.trim() || "",
      tg_owner_ids: document.getElementById("tg_owner_ids")?.value.trim() || "",
    };
    TG_BOOL_IDS.forEach(function (id) {
      payload[id] = document.getElementById(id)?.checked ? "1" : "0";
    });
    TG_TPL_IDS.forEach(function (id) {
      payload[id] = document.getElementById(id)?.value || "";
    });
    postTelegramAction("save_config", payload);
  });

  initAdmin();
})();
