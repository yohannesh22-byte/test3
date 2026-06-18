// ============================================================
//  INVENTORYTRACKER PRO — CLIENT APPLICATION LOGIC
// ============================================================

'use strict';

(function () {
  /* ════════════════ STATE ════════════════ */
  const state = {
    token        : sessionStorage.getItem('itp_token') || null,
    user         : null,
    workerScanner: null,
    ownerScanner : null,
    scanCooldown : false,
    registerMode : true, // true = register, false = checkout (owner scan tab)
    pendingDeleteId: null,
    inventoryCache: [],
  };

  /* ════════════════ DOM REFS ════════════════ */
  const el = (id) => document.getElementById(id);

  const views = {
    login     : el('loginView'),
    roleSelect: el('roleSelectView'),
    pinGate   : el('pinGateView'),
    worker    : el('workerView'),
    owner     : el('ownerView'),
  };

  /* ════════════════ UTILITIES ════════════════ */

  function showView(name) {
    Object.values(views).forEach((v) => (v.hidden = true));
    views[name].hidden = false;
  }

  function showToast(message, type = 'info') {
    const container = el('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('is-leaving');
      setTimeout(() => toast.remove(), 260);
    }, 3800);
  }

  function setLoading(btn, isLoading) {
    if (!btn) return;
    btn.disabled = isLoading;
    btn.classList.toggle('is-loading', isLoading);
    const spinner = btn.querySelector('.btn__spinner');
    if (spinner) spinner.hidden = !isLoading;
  }

  function formatMoney(value) {
    return `$${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function formatDate(isoString) {
    if (!isoString) return '—';
    const d = new Date(isoString.replace(' ', 'T') + 'Z');
    return d.toLocaleString('en-US', {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }

  function getStatusInfo(qty) {
    if (qty === 0) return { label: 'Out of Stock', cls: 'out' };
    if (qty <= 5) return { label: 'Low Stock', cls: 'low' };
    return { label: 'In Stock', cls: 'in' };
  }

  /* ════════════════ API WRAPPER ════════════════ */

  async function api(path, { method = 'GET', body = null, auth = true } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth && state.token) {
      headers['Authorization'] = `Bearer ${state.token}`;
    }

    let response;
    try {
      response = await fetch(`/api${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (networkErr) {
      throw { status: 0, message: 'Network error. Please check your connection.' };
    }

    let data = {};
    try {
      data = await response.json();
    } catch (_) {
      data = {};
    }

    if (!response.ok) {
      if (response.status === 401 && data.code === 'TOKEN_EXPIRED') {
        handleLogout(true);
      }
      throw { status: response.status, message: data.error || 'Request failed.', data };
    }

    return data;
  }

  /* ════════════════ SESSION PERSISTENCE ════════════════ */

  function persistToken(token) {
    state.token = token;
    sessionStorage.setItem('itp_token', token);
  }

  function clearSession() {
    state.token = null;
    state.user  = null;
    sessionStorage.removeItem('itp_token');
  }

  async function tryRestoreSession() {
    if (!state.token) {
      showView('login');
      return;
    }
    try {
      const { user } = await api('/auth/me');
      state.user = user;
      routeAfterAuth();
    } catch (_) {
      clearSession();
      showView('login');
    }
  }

  function routeAfterAuth() {
    if (state.user.role === 'owner' && state.user.ownerVerified) {
      enterOwnerView();
    } else {
      el('welcomeUsername').textContent = state.user.username;
      showView('roleSelect');
    }
  }

  /* ════════════════ LOGIN ════════════════ */

  el('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = el('loginUsername').value.trim();
    const password = el('loginPassword').value;
    const errorEl  = el('loginError');
    const btn      = el('loginSubmitBtn');

    errorEl.hidden = true;
    setLoading(btn, true);

    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body  : { username, password },
        auth  : false,
      });
      persistToken(data.token);
      state.user = data.user;
      el('loginForm').reset();
      routeAfterAuth();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    } finally {
      setLoading(btn, false);
    }
  });

  document.querySelectorAll('.field__toggle-visibility').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = el(btn.dataset.target);
      target.type = target.type === 'password' ? 'text' : 'password';
    });
  });

  /* ════════════════ ROLE SELECTION ════════════════ */

  el('enterWorkerBtn').addEventListener('click', () => {
    enterWorkerView();
  });

  el('enterOwnerBtn').addEventListener('click', () => {
    el('pinInput').value = '';
    el('pinError').hidden = true;
    showView('pinGate');
    setTimeout(() => el('pinInput').focus(), 80);
  });

  el('pinBackBtn').addEventListener('click', () => {
    showView('roleSelect');
  });

  el('logoutFromRoleBtn').addEventListener('click', () => handleLogout());

  /* ════════════════ PIN VERIFICATION ════════════════ */

  el('pinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin     = el('pinInput').value.trim();
    const errorEl = el('pinError');
    const btn     = el('pinSubmitBtn');

    errorEl.hidden = true;
    setLoading(btn, true);

    try {
      const data = await api('/auth/verify-pin', {
        method: 'POST',
        body  : { pin },
      });
      persistToken(data.token);
      state.user = data.user;
      enterOwnerView();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    } finally {
      setLoading(btn, false);
    }
  });

  /* ════════════════ LOGOUT / LOCK ════════════════ */

  function handleLogout(silent = false) {
    stopWorkerScanner();
    stopOwnerScanner();
    clearSession();
    showView('login');
    if (!silent) showToast('Signed out successfully.', 'info');
  }

  el('workerLogoutBtn').addEventListener('click', () => handleLogout());
  el('ownerLogoutBtn').addEventListener('click', () => handleLogout());

  el('lockOwnerBtn').addEventListener('click', async () => {
    try {
      const data = await api('/auth/lock', { method: 'POST' });
      persistToken(data.token);
      state.user.ownerVerified = false;
      stopOwnerScanner();
      el('welcomeUsername').textContent = state.user.username;
      showView('roleSelect');
      showToast('Owner dashboard locked.', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  /* ════════════════ WORKER VIEW ════════════════ */

  function enterWorkerView() {
    showView('worker');
    startWorkerScanner();
  }

  function startWorkerScanner() {
    if (state.workerScanner) return;
    const scanner = new Html5Qrcode('workerReaderViewport');
    state.workerScanner = scanner;

    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decodedText) => onWorkerScan(decodedText),
        () => { /* per-frame decode failures are expected and ignored */ }
      )
      .catch((err) => {
        showToast('Camera access failed: ' + err, 'error');
      });
  }

  function stopWorkerScanner() {
    if (state.workerScanner) {
      state.workerScanner.stop().catch(() => {});
      state.workerScanner.clear();
      state.workerScanner = null;
    }
  }

  async function onWorkerScan(barcode) {
    if (state.scanCooldown) return;
    state.scanCooldown = true;
    setTimeout(() => (state.scanCooldown = false), 2500);

    await processCheckout(barcode, {
      cardEl: el('scanResultCard'),
      iconEl: el('scanResultIcon'),
      titleEl: el('scanResultTitle'),
      subtitleEl: el('scanResultSubtitle'),
    });
  }

  el('toggleManualEntryBtn').addEventListener('click', () => {
    const form = el('manualEntryForm');
    form.hidden = !form.hidden;
    if (!form.hidden) el('manualBarcodeInput').focus();
  });

  el('manualEntryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = el('manualBarcodeInput');
    const code  = input.value.trim();
    if (!code) return;
    input.value = '';
    await onWorkerScan(code);
  });

  /* ════════════════ SHARED CHECKOUT LOGIC ════════════════ */

  async function processCheckout(barcode, ui) {
    ui.cardEl.hidden = false;
    try {
      const data = await api('/scan/checkout', {
        method: 'POST',
        body  : { barcode },
      });

      const status = getStatusInfo(data.item.quantity);
      renderScanResult(ui, 'success', '✅ Sale Recorded', `${data.item.productName} — ${data.item.quantity} unit(s) left (${status.label})`);
      showToast(`${data.item.productName} sold — ${data.item.quantity} left.`, 'success');

      if (!views.owner.hidden) refreshDashboardData();
    } catch (err) {
      if (err.status === 409) {
        renderScanResult(ui, 'error', '⛔ Out of Stock', err.data?.item?.productName || 'This item has no remaining stock.');
        showToast('Item is out of stock.', 'error');
      } else if (err.status === 404) {
        renderScanResult(ui, 'error', '❓ Unknown Barcode', 'No product matches this barcode.');
        showToast('Barcode not recognized.', 'error');
      } else {
        renderScanResult(ui, 'error', 'Error', err.message);
        showToast(err.message, 'error');
      }
    }
  }

  function renderScanResult(ui, type, title, subtitle) {
    ui.cardEl.className = `scan-result scan-result--${type}`;
    ui.titleEl.textContent = title;
    ui.subtitleEl.textContent = subtitle;

    const icons = {
      success: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 13l4 4L19 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      error  : '<svg viewBox="0 0 24 24" fill="none"><path d="M18 6 6 18M6 6l12 12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
      info   : '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M12 8v4M12 16h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    };
    ui.iconEl.innerHTML = icons[type] || icons.info;
  }

  /* ════════════════ OWNER VIEW ════════════════ */

  function enterOwnerView() {
    showView('owner');
    switchOwnerTab('dashboard');
    refreshDashboardData();
  }

  // ── Tab navigation ──
  el('ownerTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.topbar__tab');
    if (!btn) return;
    switchOwnerTab(btn.dataset.tab);
  });

  function switchOwnerTab(tabName) {
    document.querySelectorAll('.topbar__tab').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.tab === tabName);
    });
    document.querySelectorAll('[data-tab-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.tabPanel !== tabName;
    });

    if (tabName === 'scan') {
      startOwnerScanner();
    } else {
      stopOwnerScanner();
    }

    if (tabName === 'dashboard') refreshDashboardData();
    if (tabName === 'logs') refreshLogs();
  }

  // ── Scan mode switch (register vs checkout) ──
  document.querySelectorAll('.scan-mode-switch__btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.scan-mode-switch__btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.registerMode = btn.dataset.mode === 'register';

      el('ownerScanHeading').textContent = state.registerMode ? 'Register New Product' : 'Checkout / Sale Mode';
      el('ownerScanSubheading').textContent = state.registerMode
        ? 'Scan a barcode to link it with product details'
        : 'Scan a barcode to sell one unit instantly';
      el('ownerScanResultCard').hidden = true;
    });
  });

  function startOwnerScanner() {
    if (state.ownerScanner) return;
    const scanner = new Html5Qrcode('ownerReaderViewport');
    state.ownerScanner = scanner;

    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decodedText) => onOwnerScan(decodedText),
        () => {}
      )
      .catch((err) => showToast('Camera access failed: ' + err, 'error'));
  }

  function stopOwnerScanner() {
    if (state.ownerScanner) {
      state.ownerScanner.stop().catch(() => {});
      state.ownerScanner.clear();
      state.ownerScanner = null;
    }
  }

  async function onOwnerScan(barcode) {
    if (state.scanCooldown) return;
    state.scanCooldown = true;
    setTimeout(() => (state.scanCooldown = false), 2500);

    const ui = {
      cardEl: el('ownerScanResultCard'),
      iconEl: el('ownerScanResultIcon'),
      titleEl: el('ownerScanResultTitle'),
      subtitleEl: el('ownerScanResultSubtitle'),
    };

    if (state.registerMode) {
      await handleRegisterModeScan(barcode, ui);
    } else {
      await processCheckout(barcode, ui);
    }
  }

  async function handleRegisterModeScan(barcode, ui) {
    ui.cardEl.hidden = false;
    try {
      const data = await api('/scan/lookup', { method: 'POST', body: { barcode } });

      if (data.exists) {
        renderScanResult(ui, 'info', 'Already Registered', `${data.item.product_name} — currently ${data.item.quantity} unit(s) in stock.`);
        showToast('This barcode is already registered. Opening editor…', 'info');
        setTimeout(() => openEditModal(data.item), 600);
      } else {
        renderScanResult(ui, 'info', 'New Barcode Detected', barcode);
        openRegisterModal(barcode);
      }
    } catch (err) {
      renderScanResult(ui, 'error', 'Error', err.message);
      showToast(err.message, 'error');
    }
  }

  el('ownerToggleManualBtn').addEventListener('click', () => {
    const form = el('ownerManualForm');
    form.hidden = !form.hidden;
    if (!form.hidden) el('ownerManualBarcodeInput').focus();
  });

  el('ownerManualForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = el('ownerManualBarcodeInput');
    const code  = input.value.trim();
    if (!code) return;
    input.value = '';
    await onOwnerScan(code);
  });

  /* ════════════════ DASHBOARD: STATS + TABLE ════════════════ */

  async function refreshDashboardData() {
    await Promise.all([refreshStats(), refreshInventoryTable()]);
  }

  async function refreshStats() {
    try {
      const stats = await api('/inventory/stats');
      el('statTotalItems').textContent = stats.totalItems ?? 0;
      el('statTotalUnits').textContent = stats.totalUnits ?? 0;
      el('statTotalValue').textContent = formatMoney(stats.totalValue);
      el('statLowStock').textContent   = stats.lowStock ?? 0;
      el('statOutStock').textContent   = stats.outOfStock ?? 0;
      el('statSalesToday').textContent = stats.salesToday ?? 0;
    } catch (err) {
      showToast('Failed to load stats: ' + err.message, 'error');
    }
  }

  async function refreshInventoryTable() {
    const search = el('searchInput').value.trim();
    const status = el('statusFilter').value;
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (status) params.set('status', status);

    try {
      const data = await api(`/inventory?${params.toString()}`);
      state.inventoryCache = data.items;
      renderInventoryTable(data.items);
    } catch (err) {
      showToast('Failed to load inventory: ' + err.message, 'error');
    }
  }

  function renderInventoryTable(items) {
    const tbody = el('inventoryTableBody');
    const empty = el('inventoryEmptyState');

    if (items.length === 0) {
      tbody.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    tbody.innerHTML = items.map((item) => {
      const status = getStatusInfo(item.quantity);
      return `
        <tr data-id="${item.id}">
          <td class="cell-product">${escapeHtml(item.product_name)}</td>
          <td class="cell-barcode">${escapeHtml(item.barcode)}</td>
          <td>${item.quantity}</td>
          <td>${formatMoney(item.unit_price)}</td>
          <td><span class="status-badge status-badge--${status.cls}">${status.label}</span></td>
          <td>${formatDate(item.updated_at)}</td>
          <td>
            <div class="row-actions">
              <button class="icon-btn edit-item-btn" data-id="${item.id}" aria-label="Edit">
                <svg viewBox="0 0 24 24" fill="none"><path d="M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>
              </button>
              <button class="icon-btn delete-item-btn" data-id="${item.id}" aria-label="Delete">
                <svg viewBox="0 0 24 24" fill="none"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.edit-item-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = state.inventoryCache.find((i) => i.id === Number(btn.dataset.id));
        if (item) openEditModal(item);
      });
    });

    tbody.querySelectorAll('.delete-item-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = state.inventoryCache.find((i) => i.id === Number(btn.dataset.id));
        if (item) openConfirmDelete(item);
      });
    });
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
  }

  let searchDebounce;
  el('searchInput').addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(refreshInventoryTable, 350);
  });
  el('statusFilter').addEventListener('change', refreshInventoryTable);
  el('refreshInventoryBtn').addEventListener('click', refreshDashboardData);

  /* ════════════════ LOGS TAB ════════════════ */

  async function refreshLogs() {
    try {
      const data = await api('/inventory/logs?limit=100');
      renderLogsTable(data.logs);
    } catch (err) {
      showToast('Failed to load logs: ' + err.message, 'error');
    }
  }

  function renderLogsTable(logs) {
    const tbody = el('logsTableBody');
    const empty = el('logsEmptyState');

    if (!logs || logs.length === 0) {
      tbody.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    const actionLabels = {
      sale    : '🛒 Sale',
      register: '✨ Registered',
      lookup  : '🔍 Lookup',
      update  : '✏️ Updated',
    };

    tbody.innerHTML = logs.map((log) => `
      <tr>
        <td>${formatDate(log.timestamp)}</td>
        <td>${actionLabels[log.action] || log.action}</td>
        <td class="cell-product">${escapeHtml(log.product_name || '—')}</td>
        <td class="cell-barcode">${escapeHtml(log.barcode)}</td>
        <td>${log.quantity_before !== null && log.quantity_after !== null ? `${log.quantity_before} → ${log.quantity_after}` : '—'}</td>
        <td>${escapeHtml(log.scanned_by_name || 'System')}</td>
      </tr>
    `).join('');
  }

  el('refreshLogsBtn').addEventListener('click', refreshLogs);

  /* ════════════════ REGISTER MODAL ════════════════ */

  function openRegisterModal(barcode) {
    el('registerForm').reset();
    el('regBarcode').value = barcode;
    el('registerError').hidden = true;
    el('registerModal').hidden = false;
  }

  function closeRegisterModal() {
    el('registerModal').hidden = true;
  }

  el('closeRegisterModalBtn').addEventListener('click', closeRegisterModal);
  el('cancelRegisterBtn').addEventListener('click', closeRegisterModal);

  el('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = el('registerError');
    const btn     = el('submitRegisterBtn');
    errorEl.hidden = true;
    setLoading(btn, true);

    const payload = {
      barcode    : el('regBarcode').value.trim(),
      productName: el('regProductName').value.trim(),
      description: el('regDescription').value.trim(),
      quantity   : parseInt(el('regQuantity').value, 10),
      unitPrice  : parseFloat(el('regUnitPrice').value) || 0,
    };

    try {
      await api('/inventory', { method: 'POST', body: payload });
      closeRegisterModal();
      showToast('Product registered successfully!', 'success');
      refreshDashboardData();
      el('ownerScanResultCard').hidden = true;
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    } finally {
      setLoading(btn, false);
    }
  });

  /* ════════════════ EDIT MODAL ════════════════ */

  function openEditModal(item) {
    el('editItemId').value      = item.id;
    el('editBarcode').value     = item.barcode;
    el('editProductName').value = item.product_name;
    el('editQuantity').value    = item.quantity;
    el('editUnitPrice').value   = item.unit_price;
    el('editDescription').value = item.description || '';
    el('editError').hidden = true;
    el('editModal').hidden = false;
  }

  function closeEditModal() {
    el('editModal').hidden = true;
  }

  el('closeEditModalBtn').addEventListener('click', closeEditModal);
  el('cancelEditBtn').addEventListener('click', closeEditModal);

  el('editForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = el('editError');
    const btn     = el('submitEditBtn');
    errorEl.hidden = true;
    setLoading(btn, true);

    const id = el('editItemId').value;
    const payload = {
      productName: el('editProductName').value.trim(),
      description: el('editDescription').value.trim(),
      quantity   : parseInt(el('editQuantity').value, 10),
      unitPrice  : parseFloat(el('editUnitPrice').value) || 0,
    };

    try {
      await api(`/inventory/${id}`, { method: 'PUT', body: payload });
      closeEditModal();
      showToast('Product updated.', 'success');
      refreshDashboardData();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    } finally {
      setLoading(btn, false);
    }
  });

  el('deleteItemBtn').addEventListener('click', () => {
    const id = el('editItemId').value;
    const item = state.inventoryCache.find((i) => i.id === Number(id));
    closeEditModal();
    if (item) openConfirmDelete(item);
  });

  /* ════════════════ CONFIRM DELETE MODAL ════════════════ */

  function openConfirmDelete(item) {
    state.pendingDeleteId = item.id;
    el('confirmModalText').textContent = `Delete "${item.product_name}"? This cannot be undone.`;
    el('confirmModal').hidden = false;
  }

  function closeConfirmDelete() {
    el('confirmModal').hidden = true;
    state.pendingDeleteId = null;
  }

  el('confirmCancelBtn').addEventListener('click', closeConfirmDelete);

  el('confirmDeleteBtn').addEventListener('click', async () => {
    if (!state.pendingDeleteId) return;
    try {
      await api(`/inventory/${state.pendingDeleteId}`, { method: 'DELETE' });
      showToast('Product deleted.', 'success');
      closeConfirmDelete();
      refreshDashboardData();
    } catch (err) {
      showToast(err.message, 'error');
      closeConfirmDelete();
    }
  });

  /* ════════════════ MODAL OVERLAY CLICK-OUTSIDE ════════════════ */

  [el('registerModal'), el('editModal'), el('confirmModal')].forEach((overlay) => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.hidden = true;
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      [el('registerModal'), el('editModal'), el('confirmModal')].forEach((m) => (m.hidden = true));
    }
  });

  /* ════════════════ SERVICE WORKER REGISTRATION ════════════════ */

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service worker registration failed:', err);
      });
    });
  }

  /* ════════════════ INIT ════════════════ */

  tryRestoreSession();
})();
