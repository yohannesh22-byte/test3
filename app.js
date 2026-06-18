(function () {
  "use strict";

  const STORAGE_KEYS = {
    inventory: "inv_inventory",
    sales: "inv_sales",
    logs: "inv_logs",
    settings: "inv_settings",
    sessions: "inv_sessions",
  };

  const DEFAULT_PIN = "192121";

  let scanMode = "checkout";
  let scanner = null;
  let scanLock = false;
  let sessionId = null;
  let heartbeatTimer = null;
  let broadcast = null;

  const $ = (id) => document.getElementById(id);

  const views = {
    scanner: $("scannerView"),
    owner: $("ownerView"),
    settings: $("settingsView"),
  };

  async function hashPin(pin) {
    const data = new TextEncoder().encode(pin);
    const hash = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  function defaultSettings() {
    return {
      pinHash: "",
      notifyEmail: "",
      emailjsPublicKey: "",
      emailjsServiceId: "",
      emailjsTemplateId: "",
      colorScheme: "purple",
      lowStockThreshold: 5,
    };
  }

  async function ensureDefaultPin(settings) {
    if (!settings.pinHash) {
      settings.pinHash = await hashPin(DEFAULT_PIN);
    }
    return settings;
  }

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  async function getSettings() {
    const settings = await ensureDefaultPin(loadJSON(STORAGE_KEYS.settings, defaultSettings()));
    saveJSON(STORAGE_KEYS.settings, settings);
    return settings;
  }

  async function saveSettings(settings) {
    saveJSON(STORAGE_KEYS.settings, settings);
    applyTheme(settings.colorScheme);
  }

  function getInventory() {
    return loadJSON(STORAGE_KEYS.inventory, []);
  }

  function saveInventory(items) {
    saveJSON(STORAGE_KEYS.inventory, items);
  }

  function getSales() {
    return loadJSON(STORAGE_KEYS.sales, []);
  }

  function saveSales(sales) {
    saveJSON(STORAGE_KEYS.sales, sales);
  }

  function getLogs() {
    return loadJSON(STORAGE_KEYS.logs, []);
  }

  function addLog(type, details) {
    const logs = getLogs();
    logs.unshift({
      id: crypto.randomUUID(),
      type,
      details,
      createdAt: new Date().toISOString(),
    });
    saveJSON(STORAGE_KEYS.logs, logs.slice(0, 200));
  }

  function getSessions() {
    return loadJSON(STORAGE_KEYS.sessions, {});
  }

  function saveSessions(sessions) {
    saveJSON(STORAGE_KEYS.sessions, sessions);
  }

  function applyTheme(scheme) {
    document.documentElement.setAttribute("data-theme", scheme || "purple");
  }

  function showView(name) {
    Object.values(views).forEach((v) => v.classList.remove("active"));
    views[name].classList.add("active");
    if (name === "owner") refreshOwnerDashboard();
    if (name === "settings") loadSettingsForm();
    if (name === "scanner") startScanner();
  }

  function showToast(message, isError) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.toggle("error", !!isError);
    toast.style.borderColor = isError ? "var(--danger)" : "var(--success)";
    toast.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.add("hidden"), 3200);
  }

  function setScanStatus(message, type) {
    const el = $("scanStatus");
    el.textContent = message || "";
    el.className = "scan-status" + (type ? " " + type : "");
  }

  function getItemStatus(qty, threshold) {
    if (qty <= 0) return "out";
    if (qty <= threshold) return "low";
    return "in";
  }

  function statusLabel(status) {
    if (status === "out") return "Out of Stock";
    if (status === "low") return "Low Stock";
    return "In Stock";
  }

  function statusClass(status) {
    if (status === "out") return "badge-out";
    if (status === "low") return "badge-low";
    return "badge-in";
  }

  function findItem(barcode) {
    return getInventory().find((item) => item.barcode === barcode);
  }

  async function sendEmail(settings, subject, message, extraParams) {
    if (!settings.notifyEmail) {
      throw new Error("Add a notification email first.");
    }
    if (
      !settings.emailjsPublicKey ||
      !settings.emailjsServiceId ||
      !settings.emailjsTemplateId
    ) {
      throw new Error("Fill in all EmailJS fields first.");
    }

    const res = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service_id: settings.emailjsServiceId,
        template_id: settings.emailjsTemplateId,
        user_id: settings.emailjsPublicKey,
        template_params: {
          to_email: settings.notifyEmail,
          subject,
          message,
          ...extraParams,
        },
      }),
    });
    if (!res.ok) throw new Error("EmailJS request failed — check your keys and template.");
    return true;
  }

  async function sendCheckoutEmail(item, remaining) {
    const settings = await getSettings();
    if (!settings.notifyEmail) return;

    const subject = `Checkout: ${item.name}`;
    const message =
      `Item checked out\n\n` +
      `Product: ${item.name}\n` +
      `Barcode: ${item.barcode}\n` +
      `Remaining stock: ${remaining}\n` +
      `Time: ${new Date().toLocaleString()}`;

    if (
      settings.emailjsPublicKey &&
      settings.emailjsServiceId &&
      settings.emailjsTemplateId
    ) {
      try {
        await sendEmail(settings, subject, message, {
          product_name: item.name,
          barcode: item.barcode,
          remaining: String(remaining),
        });
        addLog("email", `Notification sent for ${item.name}`);
      } catch (err) {
        console.warn("Email send failed:", err);
        addLog("email_failed", `Failed to notify about ${item.name}`);
      }
      return;
    }

    addLog(
      "email_skipped",
      `Email not configured — checkout: ${item.name} (${remaining} left)`
    );
  }

  async function checkoutItem(barcode) {
    const settings = await getSettings();
    const items = getInventory();
    const item = items.find((i) => i.barcode === barcode);

    if (!item) {
      setScanStatus("Item not found. Switch to Add Item mode to register it.", "error");
      showToast("Unknown barcode — add it first", true);
      return;
    }

    if (item.quantity <= 0) {
      setScanStatus(`${item.name} is out of stock.`, "error");
      addLog("checkout_failed", `${item.name} — out of stock`);
      showToast("Out of stock!", true);
      return;
    }

    item.quantity -= 1;
    item.updatedAt = new Date().toISOString();
    saveInventory(items);

    const sale = {
      id: crypto.randomUUID(),
      barcode: item.barcode,
      name: item.name,
      category: item.category || "",
      createdAt: new Date().toISOString(),
    };
    const sales = getSales();
    sales.unshift(sale);
    saveSales(sales);

    addLog("checkout", `${item.name} checked out. ${item.quantity} remaining.`);
    setScanStatus(`Checked out: ${item.name} (${item.quantity} left)`, "success");
    showToast(`Checked out: ${item.name}`);

    await sendCheckoutEmail(item, item.quantity);
  }

  function openAddItemModal(barcode) {
    $("itemBarcode").value = barcode;
    $("itemName").value = "";
    $("itemCategory").value = "";
    $("itemDescription").value = "";
    $("itemQuantity").value = "1";
    $("addItemStatus").textContent = "";
    $("addItemModal").classList.remove("hidden");
    $("itemName").focus();
  }

  async function addItem(data) {
    const items = getInventory();
    if (items.some((i) => i.barcode === data.barcode)) {
      throw new Error("This barcode is already in inventory.");
    }

    const now = new Date().toISOString();
    items.push({
      id: crypto.randomUUID(),
      barcode: data.barcode,
      name: data.name,
      category: data.category || "General",
      description: data.description || "",
      quantity: data.quantity,
      createdAt: now,
      updatedAt: now,
    });
    saveInventory(items);
    addLog(
      "register",
      `Added ${data.name} (${data.barcode}) with qty ${data.quantity}`
    );
  }

  async function processCode(code) {
    const barcode = (code || "").trim();
    if (!barcode || scanLock) return;

    scanLock = true;
    try {
      if (scanMode === "checkout") {
        await checkoutItem(barcode);
      } else {
        const existing = findItem(barcode);
        if (existing) {
          setScanStatus(`${existing.name} already exists. Use Check Out mode.`, "error");
          showToast("Item already registered", true);
        } else {
          openAddItemModal(barcode);
          setScanStatus(`Scanned: ${barcode} — fill in details to add.`, "success");
        }
      }
    } finally {
      setTimeout(() => {
        scanLock = false;
      }, 1200);
    }
  }

  function onScanSuccess(decodedText) {
    processCode(decodedText);
  }

  function onScanFailure() {}

  async function startScanner() {
    if (scanner) return;

    if (typeof Html5Qrcode === "undefined") {
      setScanStatus("Scanner library failed to load. Use manual entry.", "error");
      return;
    }

    scanner = new Html5Qrcode("reader");

    const formats = [];
    if (typeof Html5QrcodeSupportedFormats !== "undefined") {
      formats.push(
        Html5QrcodeSupportedFormats.QR_CODE,
        Html5QrcodeSupportedFormats.CODE_128,
        Html5QrcodeSupportedFormats.CODE_39,
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.EAN_8,
        Html5QrcodeSupportedFormats.UPC_A,
        Html5QrcodeSupportedFormats.UPC_E,
        Html5QrcodeSupportedFormats.ITF,
        Html5QrcodeSupportedFormats.CODABAR
      );
    }

    const config = {
      fps: 10,
      qrbox: { width: 280, height: 220 },
      aspectRatio: 1.0,
    };
    if (formats.length) config.formatsToSupport = formats;

    try {
      await scanner.start(
        { facingMode: "environment" },
        config,
        onScanSuccess,
        onScanFailure
      );
      setScanStatus("Camera ready — scan a barcode or QR code.");
    } catch {
      try {
        await scanner.start(
          { facingMode: "user" },
          config,
          onScanSuccess,
          onScanFailure
        );
        setScanStatus("Camera ready (front camera).");
      } catch {
        setScanStatus("Camera unavailable. Use manual entry below.", "error");
        scanner = null;
      }
    }
  }

  async function stopScanner() {
    if (!scanner) return;
    try {
      await scanner.stop();
      scanner.clear();
    } catch {
      /* ignore */
    }
    scanner = null;
  }

  function updateScanHint() {
    const hint = $("scanHint");
    if (scanMode === "checkout") {
      hint.textContent = "Point camera at a barcode or QR code to check out an item.";
    } else {
      hint.textContent = "Scan a new barcode or QR code to add it to inventory.";
    }
  }

  function initSessionTracking() {
    sessionId = sessionStorage.getItem("inv_session_id");
    if (!sessionId) {
      sessionId = crypto.randomUUID();
      sessionStorage.setItem("inv_session_id", sessionId);
    }

    const label =
      navigator.userAgent.includes("Mobile") ? "Mobile" : "Desktop";
    const deviceName = `${label} · ${navigator.platform || "Browser"}`;

    function ping() {
      const sessions = getSessions();
      sessions[sessionId] = {
        id: sessionId,
        name: deviceName,
        lastSeen: Date.now(),
        page: document.querySelector(".view.active")?.id || "scannerView",
      };
      const cutoff = Date.now() - 120000;
      Object.keys(sessions).forEach((key) => {
        if (sessions[key].lastSeen < cutoff) delete sessions[key];
      });
      saveSessions(sessions);
      if (broadcast) broadcast.postMessage({ type: "ping", sessionId });
    }

    ping();
    heartbeatTimer = setInterval(ping, 30000);

    try {
      broadcast = new BroadcastChannel("inv_presence");
      broadcast.onmessage = () => ping();
    } catch {
      broadcast = null;
    }
  }

  async function refreshOwnerDashboard() {
    const settings = await getSettings();
    const items = getInventory();
    const sales = getSales();
    const logs = getLogs();
    const sessions = getSessions();
    const threshold = settings.lowStockThreshold || 5;

    let inStock = 0;
    let lowStock = 0;
    let outStock = 0;
    let totalUnits = 0;

    items.forEach((item) => {
      totalUnits += item.quantity;
      const st = getItemStatus(item.quantity, threshold);
      if (st === "in") inStock += 1;
      else if (st === "low") lowStock += 1;
      else outStock += 1;
    });

    const today = new Date().toDateString();
    const checkoutsToday = sales.filter(
      (s) => new Date(s.createdAt).toDateString() === today
    ).length;

    $("statTotalSkus").textContent = String(items.length);
    $("statInStock").textContent = String(inStock);
    $("statLowStock").textContent = String(lowStock);
    $("statOutStock").textContent = String(outStock);
    $("statTotalUnits").textContent = String(totalUnits);
    $("statCheckoutsToday").textContent = String(checkoutsToday);

    const stockBars = $("stockBars");
    stockBars.innerHTML = "";
    if (!items.length) {
      stockBars.innerHTML = '<p class="empty-state">No inventory yet.</p>';
    } else {
      const maxQty = Math.max(...items.map((i) => i.quantity), 1);
      items.slice(0, 8).forEach((item) => {
        const st = getItemStatus(item.quantity, threshold);
        const pct = Math.round((item.quantity / maxQty) * 100);
        const row = document.createElement("div");
        row.className = "stock-bar-row";
        row.innerHTML = `
          <div class="stock-bar-meta">
            <span>${escapeHtml(item.name)}</span>
            <span>${item.quantity} units</span>
          </div>
          <div class="stock-bar-track">
            <div class="stock-bar-fill ${st === "low" ? "low" : st === "out" ? "out" : ""}" style="width:${pct}%"></div>
          </div>`;
        stockBars.appendChild(row);
      });
    }

    const sessionList = $("sessionList");
    sessionList.innerHTML = "";
    const activeSessions = Object.values(sessions).sort(
      (a, b) => b.lastSeen - a.lastSeen
    );
    if (!activeSessions.length) {
      sessionList.innerHTML = '<li class="empty-state">No active sessions.</li>';
    } else {
      activeSessions.forEach((s) => {
        const li = document.createElement("li");
        li.className = "online";
        const ago = Math.round((Date.now() - s.lastSeen) / 1000);
        li.textContent = `${s.name} — active ${ago < 60 ? "now" : ago + "s ago"}`;
        sessionList.appendChild(li);
      });
    }

    const tbody = $("inventoryTable");
    tbody.innerHTML = "";
    if (!items.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="empty-state">No items in inventory.</td></tr>';
    } else {
      items
        .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
        .forEach((item) => {
          const st = getItemStatus(item.quantity, threshold);
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td>${escapeHtml(item.barcode)}</td>
            <td>${escapeHtml(item.name)}</td>
            <td>${escapeHtml(item.category || "—")}</td>
            <td>${item.quantity}</td>
            <td><span class="status-badge ${statusClass(st)}">${statusLabel(st)}</span></td>
            <td>${new Date(item.updatedAt).toLocaleString()}</td>`;
          tbody.appendChild(tr);
        });
    }

    const salesList = $("salesList");
    salesList.innerHTML = "";
    if (!sales.length) {
      salesList.innerHTML = '<li class="empty-state">No sales yet.</li>';
    } else {
      sales.slice(0, 12).forEach((s) => {
        const li = document.createElement("li");
        li.textContent = `${new Date(s.createdAt).toLocaleString()} — ${s.name} (${s.barcode})`;
        salesList.appendChild(li);
      });
    }

    const activityList = $("activityList");
    activityList.innerHTML = "";
    if (!logs.length) {
      activityList.innerHTML = '<li class="empty-state">No activity yet.</li>';
    } else {
      logs.slice(0, 12).forEach((log) => {
        const li = document.createElement("li");
        li.textContent = `${new Date(log.createdAt).toLocaleString()} — ${log.details}`;
        activityList.appendChild(li);
      });
    }
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  async function verifyPin(pin) {
    const settings = await getSettings();
    const hash = await hashPin(pin);
    return hash === settings.pinHash;
  }

  async function loadSettingsForm() {
    const settings = await getSettings();
    $("notifyEmail").value = settings.notifyEmail || "";
    $("emailjsPublicKey").value = settings.emailjsPublicKey || "";
    $("emailjsServiceId").value = settings.emailjsServiceId || "";
    $("emailjsTemplateId").value = settings.emailjsTemplateId || "";
    $("colorScheme").value = settings.colorScheme || "purple";
    $("lowStockThreshold").value = settings.lowStockThreshold || 5;
    $("currentPin").value = "";
    $("newPin").value = "";
    $("confirmPin").value = "";
    $("settingsStatus").textContent = "";
  }

  function bindEvents() {
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        scanMode = btn.dataset.mode;
        updateScanHint();
        setScanStatus(`Mode: ${scanMode === "checkout" ? "Check Out" : "Add Item"}`);
      });
    });

    $("ownerAccessBtn").addEventListener("click", () => {
      $("pinInput").value = "";
      $("pinError").textContent = "";
      $("pinModal").classList.remove("hidden");
      $("pinInput").focus();
    });

    $("pinCancel").addEventListener("click", () => {
      $("pinModal").classList.add("hidden");
    });

    $("pinForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pin = $("pinInput").value.trim();
      const valid = await verifyPin(pin);
      if (!valid) {
        $("pinError").textContent = "Incorrect PIN.";
        return;
      }
      $("pinModal").classList.add("hidden");
      await stopScanner();
      showView("owner");
    });

    $("backToScannerBtn").addEventListener("click", () => showView("scanner"));
    $("settingsBtn").addEventListener("click", () => showView("settings"));
    $("backToOwnerBtn").addEventListener("click", () => showView("owner"));

    $("manualSubmit").addEventListener("click", () => {
      const code = $("manualBarcode").value;
      processCode(code);
      $("manualBarcode").value = "";
    });

    $("manualBarcode").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        $("manualSubmit").click();
      }
    });

    $("addItemCancel").addEventListener("click", () => {
      $("addItemModal").classList.add("hidden");
    });

    $("addItemForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const status = $("addItemStatus");
      status.textContent = "";
      try {
        await addItem({
          barcode: $("itemBarcode").value.trim(),
          name: $("itemName").value.trim(),
          category: $("itemCategory").value.trim(),
          description: $("itemDescription").value.trim(),
          quantity: Math.max(0, parseInt($("itemQuantity").value, 10) || 0),
        });
        status.textContent = "Item saved!";
        showToast("Item added to inventory");
        setScanStatus(`Added: ${$("itemName").value.trim()}`, "success");
        setTimeout(() => $("addItemModal").classList.add("hidden"), 600);
      } catch (err) {
        status.textContent = err.message;
        status.className = "status-msg error";
      }
    });

    $("settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const settings = await getSettings();
      const status = $("settingsStatus");

      const currentPin = $("currentPin").value.trim();
      const newPin = $("newPin").value.trim();
      const confirmPin = $("confirmPin").value.trim();

      if (newPin || confirmPin || currentPin) {
        if (!currentPin) {
          status.textContent = "Enter your current PIN to change it.";
          status.className = "status-msg error";
          return;
        }
        if (!(await verifyPin(currentPin))) {
          status.textContent = "Current PIN is incorrect.";
          status.className = "status-msg error";
          return;
        }
        if (newPin.length < 4) {
          status.textContent = "New PIN must be at least 4 characters.";
          status.className = "status-msg error";
          return;
        }
        if (newPin !== confirmPin) {
          status.textContent = "New PINs do not match.";
          status.className = "status-msg error";
          return;
        }
        settings.pinHash = await hashPin(newPin);
      }

      settings.notifyEmail = $("notifyEmail").value.trim();
      settings.emailjsPublicKey = $("emailjsPublicKey").value.trim();
      settings.emailjsServiceId = $("emailjsServiceId").value.trim();
      settings.emailjsTemplateId = $("emailjsTemplateId").value.trim();
      settings.colorScheme = $("colorScheme").value;
      settings.lowStockThreshold = Math.max(
        1,
        parseInt($("lowStockThreshold").value, 10) || 5
      );

      await saveSettings(settings);
      status.textContent = "Settings saved.";
      status.className = "status-msg";
      showToast("Settings saved");
    });

    $("testEmailBtn").addEventListener("click", async () => {
      const testStatus = $("testEmailStatus");
      testStatus.textContent = "Sending…";
      testStatus.className = "status-msg";
      const settings = {
        notifyEmail: $("notifyEmail").value.trim(),
        emailjsPublicKey: $("emailjsPublicKey").value.trim(),
        emailjsServiceId: $("emailjsServiceId").value.trim(),
        emailjsTemplateId: $("emailjsTemplateId").value.trim(),
      };
      try {
        await sendEmail(
          settings,
          "Inventory Tracker — Test Notification",
          `This is a test checkout alert from Inventory Tracker.\n\nIf you received this, email notifications are working!\n\nTime: ${new Date().toLocaleString()}`,
          { product_name: "Test Item", barcode: "TEST-001", remaining: "99" }
        );
        testStatus.textContent = "Test email sent! Check your inbox.";
        showToast("Test notification sent");
      } catch (err) {
        testStatus.textContent = err.message;
        testStatus.className = "status-msg error";
      }
    });

    $("exportDataBtn").addEventListener("click", () => {
      const blob = new Blob(
        [
          JSON.stringify(
            {
              inventory: getInventory(),
              sales: getSales(),
              logs: getLogs(),
              exportedAt: new Date().toISOString(),
            },
            null,
            2
          ),
        ],
        { type: "application/json" }
      );
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `inventory-backup-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    $("clearDataBtn").addEventListener("click", async () => {
      if (!confirm("Delete ALL inventory, sales, and logs? This cannot be undone.")) return;
      localStorage.removeItem(STORAGE_KEYS.inventory);
      localStorage.removeItem(STORAGE_KEYS.sales);
      localStorage.removeItem(STORAGE_KEYS.logs);
      addLog("system", "All data cleared by owner.");
      showToast("Data cleared");
      refreshOwnerDashboard();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stopScanner();
      else if (views.scanner.classList.contains("active")) startScanner();
    });
  }

  async function init() {
    const settings = await getSettings();
    applyTheme(settings.colorScheme);
    initSessionTracking();
    bindEvents();
    updateScanHint();
    showView("scanner");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
