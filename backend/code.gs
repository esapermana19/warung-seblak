/**
 * Backend Google Apps Script untuk Sistem Warung Seblak
 * Sesuai dengan docs/SHARED-API-CONTRACT.md (SSOT)
 *
 * Sheet yang dibutuhkan di Google Spreadsheet (DB_WarungSeblak):
 * 1. Menu: id | category | name | price | img | status | updated_at
 * 2. Transactions: trx_id | created_at | customer_name | customer_wa | order_type | level | kuah | items_json | items_summary | total | notes | status | source | updated_at
 * 3. Settings: key | value
 */

var TIMEZONE = "Asia/Jakarta";

var VALID_CATEGORIES = ["seblak", "minuman"];
var VALID_MENU_STATUSES = ["tersedia", "habis"];
var VALID_ORDER_TYPES = ["Dine-in", "Takeaway", "Delivery"];
var VALID_LEVELS = ["0", "1/2", "1", "2", "3", "4", "5", "-"];
var VALID_KUAH = ["Asin Gurih", "Manis Gurih", "-"];
var VALID_TRX_STATUSES = ["Menunggu", "Diproses", "Selesai", "Dibatalkan"];
var VALID_SOURCES = ["Web", "Kasir"];

var DEFAULT_SETTINGS = {
  store_name: "Warung Seblak",
  wa_number: "6282214011646",
  admin_pin: "123456",
  delivery_note: "Estimasi ongkos kirim Rp 2.000 - Rp 5.000 menyesuaikan jarak.",
  drive_folder_id: "",
  is_open: "true",
  open_hours: "10:00 - 21:00"
};

// ==========================================
// ROUTER HTTP GET & POST
// ==========================================

function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var action = String(params.action || "").trim();

    switch (action) {
      case "getPublicConfig":
        return handleGetPublicConfig();
      case "getOrderStatus":
        return handleGetOrderStatus(params.trx_id);
      case "checkClientOrder":
        return handleCheckClientOrder(params.client_order_id);
      case "verifyPin":
        return handleVerifyPin(params.pin);
      case "getMenu":
        return handleGetMenu(params.pin);
      case "getTransactions":
        return handleGetTransactions(params.pin, params.start_date, params.end_date);
      case "getReport":
        return handleGetReport(params.pin, params.start_date, params.end_date);
      case "getAdminSettings":
        return handleGetAdminSettings(params.pin);
      default:
        return jsonError("Action GET tidak dikenali: " + action);
    }
  } catch (err) {
    return jsonError("Terjadi kesalahan server: " + err.message);
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonError("Body request kosong.");
    }

    var payload = JSON.parse(e.postData.contents);
    var action = String(payload.action || "").trim();

    lock.waitLock(15000);

    switch (action) {
      case "createOrder":
        return handleCreateOrder(payload);
      case "addOrderItems":
        return handleAddOrderItems(payload);
      case "updateOrderStatus":
        return handleUpdateOrderStatus(payload);
      case "saveMenu":
        return handleSaveMenu(payload);
      case "toggleMenuStatus":
        return handleToggleMenuStatus(payload);
      case "deleteMenu":
        return handleDeleteMenu(payload);
      case "updateSettings":
        return handleUpdateSettings(payload);
      default:
        return jsonError("Action POST tidak dikenali: " + action);
    }
  } catch (err) {
    return jsonError("Gagal memproses permintaan: " + err.message);
  } finally {
    try {
      lock.releaseLock();
    } catch (ignore) {}
  }
}

// ==========================================
// HANDLER GET
// ==========================================

function handleGetPublicConfig() {
  var settings = getSettingsMap();
  var menuItems = readMenuList().map(function (item) {
    return {
      id: item.id,
      category: item.category,
      name: item.name,
      price: item.price,
      img: item.img,
      status: item.status
    };
  });

  // PENTING: Jangan pernah kembalikan admin_pin atau drive_folder_id di endpoint publik
  return jsonSuccess({
    menu: menuItems,
    settings: {
      store_name: settings.store_name,
      wa_number: settings.wa_number,
      delivery_note: settings.delivery_note,
      is_open: settings.is_open,
      open_hours: settings.open_hours
    }
  });
}

function handleGetOrderStatus(trxId) {
  var id = String(trxId || "").trim();
  if (!id) {
    return jsonError("trx_id wajib diisi.");
  }

  var sheet = getRequiredSheet("Transactions");
  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) {
    return jsonError("Transaksi tidak ditemukan.");
  }

  var h = getHeaderIndexMap(data[0]);
  for (var r = 1; r < data.length; r++) {
    var rowId = String(data[r][h.trx_id] || "").trim();
    if (rowId === id) {
      return jsonSuccess({
        trx_id: rowId,
        status: String(data[r][h.status] || "").trim(),
        updated_at: formatCellTimestamp(data[r][h.updated_at]),
        total: h.total !== undefined ? (Number(data[r][h.total]) || 0) : 0,
        items_summary: h.items_summary !== undefined ? String(data[r][h.items_summary] || "").trim() : ""
      });
    }
  }

  return jsonError("Transaksi tidak ditemukan: " + id);
}

function handleCheckClientOrder(clientOrderId) {
  var id = String(clientOrderId || "").trim();
  if (!id) {
    return jsonError("client_order_id wajib diisi.");
  }

  var cached = CacheService.getScriptCache().get("idem_" + id);
  if (cached) {
    return jsonSuccess(JSON.parse(cached));
  }

  return jsonError("Pesanan belum tercatat");
}

function handleVerifyPin(pin) {
  var valid = validatePin(pin);
  return jsonSuccess({ valid: valid });
}

function handleGetMenu(pin) {
  if (pin !== undefined && pin !== null && String(pin).trim() !== "") {
    if (!validatePin(pin)) {
      return jsonError("PIN admin tidak valid.");
    }
  }
  return jsonSuccess(readMenuList());
}

function handleGetTransactions(pin, startDate, endDate) {
  if (!validatePin(pin)) {
    return jsonError("PIN admin tidak valid.");
  }

  var list = readTransactionList(startDate, endDate);
  // Urutkan terbaru di atas
  list.sort(function (a, b) {
    if (a.created_at > b.created_at) return -1;
    if (a.created_at < b.created_at) return 1;
    return a.trx_id > b.trx_id ? -1 : 1;
  });

  return jsonSuccess(list);
}

function handleGetReport(pin, startDate, endDate) {
  if (!validatePin(pin)) {
    return jsonError("PIN admin tidak valid.");
  }

  var list = readTransactionList(startDate, endDate);
  var totalRevenue = 0;
  var completedCount = 0;
  var pendingCount = 0;
  var cancelledCount = 0;

  var itemAgg = {};
  var dailyAgg = {};

  for (var i = 0; i < list.length; i++) {
    var trx = list[i];
    if (trx.status === "Selesai") {
      completedCount++;
      totalRevenue += trx.total;

      var dateKey = String(trx.created_at || "").substring(0, 10);
      if (dateKey) {
        if (!dailyAgg[dateKey]) {
          dailyAgg[dateKey] = { date: dateKey, revenue: 0, count: 0 };
        }
        dailyAgg[dateKey].revenue += trx.total;
        dailyAgg[dateKey].count += 1;
      }

      var parsedItems = [];
      try {
        parsedItems = JSON.parse(trx.items_json || "[]");
      } catch (e) {
        parsedItems = [];
      }

      for (var j = 0; j < parsedItems.length; j++) {
        var it = parsedItems[j];
        var itemName = String(it.name || it.id || "Item");
        var qty = Number(it.qty) || 0;
        var subtotal = Number(it.subtotal);
        if (isNaN(subtotal)) {
          subtotal = (Number(it.price) || 0) * qty;
        }

        if (!itemAgg[itemName]) {
          itemAgg[itemName] = { name: itemName, qty: 0, revenue: 0 };
        }
        itemAgg[itemName].qty += qty;
        itemAgg[itemName].revenue += subtotal;
      }
    } else if (trx.status === "Menunggu" || trx.status === "Diproses") {
      pendingCount++;
    } else if (trx.status === "Dibatalkan") {
      cancelledCount++;
    }
  }

  var avgOrder = completedCount > 0 ? Math.round(totalRevenue / completedCount) : 0;

  var topItems = Object.keys(itemAgg).map(function (k) {
    return itemAgg[k];
  });
  topItems.sort(function (a, b) {
    if (b.qty !== a.qty) return b.qty - a.qty;
    return b.revenue - a.revenue;
  });

  var dailyBreakdown = Object.keys(dailyAgg).map(function (k) {
    return dailyAgg[k];
  });
  dailyBreakdown.sort(function (a, b) {
    return a.date > b.date ? -1 : (a.date < b.date ? 1 : 0);
  });

  return jsonSuccess({
    total_revenue: totalRevenue,
    completed_count: completedCount,
    pending_count: pendingCount,
    cancelled_count: cancelledCount,
    avg_order: avgOrder,
    top_items: topItems,
    daily_breakdown: dailyBreakdown
  });
}

function handleGetAdminSettings(pin) {
  if (!validatePin(pin)) {
    return jsonError("PIN admin tidak valid.");
  }

  var settings = getSettingsMap();
  return jsonSuccess({
    store_name: settings.store_name,
    wa_number: settings.wa_number,
    delivery_note: settings.delivery_note,
    drive_folder_id: settings.drive_folder_id,
    is_open: settings.is_open,
    open_hours: settings.open_hours
  });
}

// ==========================================
// HANDLER POST
// ==========================================

function handleCreateOrder(payload) {
  var clientOrderId = String(payload.client_order_id || "").trim();
  if (clientOrderId) {
    var cachedOrder = CacheService.getScriptCache().get("idem_" + clientOrderId);
    if (cachedOrder) {
      return jsonSuccess(JSON.parse(cachedOrder));
    }
  }

  var settings = getSettingsMap();
  if (settings.is_open === "false") {
    return jsonError("Maaf, toko sedang tutup.");
  }

  var customerName = String(payload.customer_name || "").trim();
  if (!customerName) {
    return jsonError("Nama pemesan wajib diisi.");
  }

  var source = String(payload.source || "Web").trim();
  if (VALID_SOURCES.indexOf(source) === -1) {
    return jsonError("Source pesanan tidak valid.");
  }

  var customerWa = normalizeWhatsapp(payload.customer_wa);
  if (source === "Web" && !/^[0-9]{10,15}$/.test(customerWa)) {
    return jsonError("Nomor WhatsApp tidak valid.");
  }

  var orderType = String(payload.order_type || "").trim();
  if (VALID_ORDER_TYPES.indexOf(orderType) === -1) {
    return jsonError("Tipe pesanan tidak valid.");
  }

  var level = String(payload.level !== undefined && payload.level !== null ? payload.level : "-").trim();
  if (VALID_LEVELS.indexOf(level) === -1) {
    return jsonError("Level pedas tidak valid.");
  }

  var kuah = String(payload.kuah || "-").trim();
  if (VALID_KUAH.indexOf(kuah) === -1) {
    return jsonError("Pilihan kuah tidak valid.");
  }

  var notes = String(payload.notes || "").trim();
  if (orderType === "Delivery" && !notes) {
    return jsonError("Alamat / catatan wajib diisi untuk Delivery.");
  }

  var rawItems = payload.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return jsonError("Keranjang pesanan masih kosong.");
  }

  // Ambil harga & nama asli dari sheet Menu (jangan percaya harga dari client)
  var menuList = readMenuList();
  var menuMap = {};
  for (var i = 0; i < menuList.length; i++) {
    menuMap[menuList[i].id] = menuList[i];
  }

  var resolvedItems = [];
  var summaryParts = [];
  var total = 0;

  for (var j = 0; j < rawItems.length; j++) {
    var reqItem = rawItems[j];
    var itemId = String(reqItem.id || "").trim();
    var qty = parseInt(reqItem.qty, 10);

    if (!itemId || isNaN(qty) || qty <= 0) {
      return jsonError("Data item pesanan tidak valid.");
    }

    var menuItem = menuMap[itemId];
    if (!menuItem) {
      return jsonError("Menu tidak ditemukan: " + itemId);
    }
    if (menuItem.status === "habis") {
      return jsonError("Menu " + menuItem.name + " sedang habis.");
    }

    var price = Number(menuItem.price) || 0;
    var subtotal = price * qty;
    total += subtotal;

    resolvedItems.push({
      id: menuItem.id,
      name: menuItem.name,
      qty: qty,
      price: price,
      subtotal: subtotal
    });
    summaryParts.push(qty + "x " + menuItem.name);
  }

  var status = "Menunggu";
  if (source === "Kasir" && payload.status === "Selesai") {
    status = "Selesai";
  }

  var txSheet = getRequiredSheet("Transactions");
  var trxId = generateTrxId(txSheet);
  var now = nowWib();

  var summaryText = summaryParts.join(", ");

  var rowValuesByCol = {
    trx_id: trxId,
    created_at: now,
    customer_name: customerName,
    customer_wa: customerWa,
    order_type: orderType,
    level: level,
    kuah: kuah,
    items_json: JSON.stringify(resolvedItems),
    items_summary: summaryText,
    total: total,
    notes: notes,
    status: status,
    source: source,
    updated_at: now
  };
  appendTransactionRowByHeader(txSheet, rowValuesByCol);

  var orderResult = {
    trx_id: trxId,
    total: total,
    status: status
  };

  if (clientOrderId) {
    try {
      CacheService.getScriptCache().put("idem_" + clientOrderId, JSON.stringify(orderResult), 600);
    } catch (ignore) {}
  }

  if (source === "Web") {
    sendFcmOrderNotification({
      trx_id: trxId,
      customer_name: customerName,
      order_type: orderType,
      total: total,
      items_summary: summaryText
    });
  }

  return jsonSuccess(orderResult);
}

function handleAddOrderItems(payload) {
  var trxId = String(payload.trx_id || "").trim();
  if (!trxId) {
    return jsonError("trx_id wajib diisi.");
  }

  var rawItems = payload.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return jsonError("Pilih minimal 1 menu tambahan.");
  }

  var txSheet = getRequiredSheet("Transactions");
  var data = txSheet.getDataRange().getValues();
  if (data.length <= 1) {
    return jsonError("Transaksi tidak ditemukan.");
  }

  var h = getHeaderIndexMap(data[0]);
  var targetRowIndex = -1;
  for (var r = 1; r < data.length; r++) {
    if (String(data[r][h.trx_id] || "").trim() === trxId) {
      targetRowIndex = r;
      break;
    }
  }

  if (targetRowIndex === -1) {
    return jsonError("Transaksi tidak ditemukan: " + trxId);
  }

  var currentStatus = String(data[targetRowIndex][h.status] || "").trim();
  if (currentStatus !== "Menunggu") {
    return jsonError("Pesanan sudah diproses oleh dapur, tidak bisa menambah menu. Silakan buat pesanan baru.");
  }

  var menuList = readMenuList();
  var menuMap = {};
  for (var i = 0; i < menuList.length; i++) {
    menuMap[menuList[i].id] = menuList[i];
  }

  var existingItems = [];
  try {
    existingItems = JSON.parse(String(data[targetRowIndex][h.items_json] || "[]"));
    if (!Array.isArray(existingItems)) existingItems = [];
  } catch (e) {
    existingItems = [];
  }

  var mergedMap = {};
  var mergedOrder = [];
  for (var k = 0; k < existingItems.length; k++) {
    var ex = existingItems[k];
    var exId = String(ex.id || "").trim();
    if (!exId) continue;
    var exPrice = Number(ex.price) || 0;
    var exQty = parseInt(ex.qty, 10) || 0;
    if (exQty <= 0) continue;
    mergedMap[exId] = {
      id: exId,
      name: String(ex.name || ""),
      qty: exQty,
      price: exPrice,
      subtotal: exPrice * exQty
    };
    mergedOrder.push(exId);
  }

  for (var j = 0; j < rawItems.length; j++) {
    var reqItem = rawItems[j];
    var itemId = String(reqItem.id || "").trim();
    var addQty = parseInt(reqItem.qty, 10);

    if (!itemId || isNaN(addQty) || addQty <= 0) {
      return jsonError("Data menu tambahan tidak valid.");
    }

    var menuItem = menuMap[itemId];
    if (!menuItem) {
      return jsonError("Menu tidak ditemukan: " + itemId);
    }
    if (menuItem.status === "habis") {
      return jsonError("Menu " + menuItem.name + " sedang habis.");
    }

    var unitPrice = Number(menuItem.price) || 0;
    if (mergedMap[itemId]) {
      mergedMap[itemId].qty += addQty;
      mergedMap[itemId].price = unitPrice;
      mergedMap[itemId].name = menuItem.name;
      mergedMap[itemId].subtotal = mergedMap[itemId].qty * unitPrice;
    } else {
      mergedMap[itemId] = {
        id: menuItem.id,
        name: menuItem.name,
        qty: addQty,
        price: unitPrice,
        subtotal: addQty * unitPrice
      };
      mergedOrder.push(itemId);
    }
  }

  var finalItems = [];
  var summaryParts = [];
  var total = 0;
  for (var m = 0; m < mergedOrder.length; m++) {
    var itemObj = mergedMap[mergedOrder[m]];
    finalItems.push(itemObj);
    summaryParts.push(itemObj.qty + "x " + itemObj.name);
    total += itemObj.subtotal;
  }

  var summaryText = summaryParts.join(", ");
  var now = nowWib();
  var rowNum = targetRowIndex + 1;

  txSheet.getRange(rowNum, h.items_json + 1).setValue(JSON.stringify(finalItems));
  txSheet.getRange(rowNum, h.items_summary + 1).setValue(summaryText);
  txSheet.getRange(rowNum, h.total + 1).setValue(total);
  txSheet.getRange(rowNum, h.updated_at + 1).setValue(now);
  SpreadsheetApp.flush();

  var customerName = String(data[targetRowIndex][h.customer_name] || "").trim();
  var orderType = String(data[targetRowIndex][h.order_type] || "").trim();

  sendFcmOrderNotification({
    type: "ORDER_UPDATED",
    trx_id: trxId,
    customer_name: customerName,
    order_type: orderType,
    total: total,
    items_summary: summaryText
  });

  return jsonSuccess({
    trx_id: trxId,
    total: total,
    items_summary: summaryText,
    status: "Menunggu"
  });
}

function handleUpdateOrderStatus(payload) {
  if (!validatePin(payload.pin)) {
    return jsonError("PIN admin tidak valid.");
  }

  var trxId = String(payload.trx_id || "").trim();
  var newStatus = String(payload.status || "").trim();

  if (!trxId) {
    return jsonError("trx_id wajib diisi.");
  }
  if (VALID_TRX_STATUSES.indexOf(newStatus) === -1) {
    return jsonError("Status transaksi tidak valid.");
  }

  var sheet = getRequiredSheet("Transactions");
  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) {
    return jsonError("Transaksi tidak ditemukan.");
  }

  var headers = getHeaderIndexMap(data[0]);
  var trxCol = headers.trx_id;
  var statusCol = headers.status;
  var updatedCol = headers.updated_at;

  for (var r = 1; r < data.length; r++) {
    if (String(data[r][trxCol]).trim() === trxId) {
      var now = nowWib();
      sheet.getRange(r + 1, statusCol + 1).setValue(newStatus);
      sheet.getRange(r + 1, updatedCol + 1).setValue(now);
      return jsonSuccess({
        trx_id: trxId,
        status: newStatus,
        updated_at: now
      });
    }
  }

  return jsonError("Transaksi tidak ditemukan: " + trxId);
}

function handleSaveMenu(payload) {
  if (!validatePin(payload.pin)) {
    return jsonError("PIN admin tidak valid.");
  }

  var item = payload.item;
  if (!item || typeof item !== "object") {
    return jsonError("Data item menu tidak valid.");
  }

  var id = String(item.id || "").trim();
  var category = String(item.category || "").trim().toLowerCase();
  var name = String(item.name || "").trim();
  var price = parseInt(item.price, 10);
  var status = String(item.status || "tersedia").trim().toLowerCase();
  var img = String(item.img || "").trim();
  var imageBase64 = String(item.image_base64 || "").trim();

  if (VALID_CATEGORIES.indexOf(category) === -1) {
    return jsonError("Kategori harus 'seblak' atau 'minuman'.");
  }
  if (!name) {
    return jsonError("Nama menu wajib diisi.");
  }
  if (isNaN(price) || price < 0) {
    return jsonError("Harga menu tidak valid.");
  }
  if (VALID_MENU_STATUSES.indexOf(status) === -1) {
    return jsonError("Status menu harus 'tersedia' atau 'habis'.");
  }

  if (imageBase64) {
    var settings = getSettingsMap();
    if (!settings.drive_folder_id) {
      return jsonError("drive_folder_id belum diatur di Settings.");
    }
    var safeFileName = (id || ("menu_" + Date.now())) + "_" + name.replace(/[^a-zA-Z0-9_-]/g, "_") + ".jpg";
    img = uploadImageToDrive(imageBase64, safeFileName, settings.drive_folder_id);
  } else if (!img) {
    img = "img/default.jpg";
  }

  var sheet = getRequiredSheet("Menu");
  var data = sheet.getDataRange().getValues();
  var headers = getHeaderIndexMap(data[0]);
  var now = nowWib();

  if (!id) {
    id = "m_" + Date.now();
    sheet.appendRow([id, category, name, price, img, status, now]);
    return jsonSuccess({
      id: id,
      category: category,
      name: name,
      price: price,
      img: img,
      status: status,
      updated_at: now
    });
  }

  for (var r = 1; r < data.length; r++) {
    if (String(data[r][headers.id]).trim() === id) {
      var rowNum = r + 1;
      sheet.getRange(rowNum, headers.category + 1).setValue(category);
      sheet.getRange(rowNum, headers.name + 1).setValue(name);
      sheet.getRange(rowNum, headers.price + 1).setValue(price);
      sheet.getRange(rowNum, headers.img + 1).setValue(img);
      sheet.getRange(rowNum, headers.status + 1).setValue(status);
      sheet.getRange(rowNum, headers.updated_at + 1).setValue(now);

      return jsonSuccess({
        id: id,
        category: category,
        name: name,
        price: price,
        img: img,
        status: status,
        updated_at: now
      });
    }
  }

  // Jika id diberikan tapi belum ada di sheet, tambahkan baris baru
  sheet.appendRow([id, category, name, price, img, status, now]);
  return jsonSuccess({
    id: id,
    category: category,
    name: name,
    price: price,
    img: img,
    status: status,
    updated_at: now
  });
}

function handleToggleMenuStatus(payload) {
  if (!validatePin(payload.pin)) {
    return jsonError("PIN admin tidak valid.");
  }

  var id = String(payload.id || "").trim();
  var status = String(payload.status || "").trim().toLowerCase();

  if (!id) {
    return jsonError("ID menu wajib diisi.");
  }
  if (VALID_MENU_STATUSES.indexOf(status) === -1) {
    return jsonError("Status menu harus 'tersedia' atau 'habis'.");
  }

  var sheet = getRequiredSheet("Menu");
  var data = sheet.getDataRange().getValues();
  var headers = getHeaderIndexMap(data[0]);

  for (var r = 1; r < data.length; r++) {
    if (String(data[r][headers.id]).trim() === id) {
      var now = nowWib();
      sheet.getRange(r + 1, headers.status + 1).setValue(status);
      sheet.getRange(r + 1, headers.updated_at + 1).setValue(now);
      return jsonSuccess({
        id: id,
        status: status,
        updated_at: now
      });
    }
  }

  return jsonError("Menu tidak ditemukan: " + id);
}

function handleDeleteMenu(payload) {
  if (!validatePin(payload.pin)) {
    return jsonError("PIN admin tidak valid.");
  }

  var id = String(payload.id || "").trim();
  if (!id) {
    return jsonError("ID menu wajib diisi.");
  }

  var sheet = getRequiredSheet("Menu");
  var data = sheet.getDataRange().getValues();
  var headers = getHeaderIndexMap(data[0]);

  for (var r = 1; r < data.length; r++) {
    if (String(data[r][headers.id]).trim() === id) {
      sheet.deleteRow(r + 1);
      return jsonSuccess({ id: id, deleted: true });
    }
  }

  return jsonError("Menu tidak ditemukan: " + id);
}

function handleUpdateSettings(payload) {
  if (!validatePin(payload.pin)) {
    return jsonError("PIN admin tidak valid.");
  }

  var sheet = getRequiredSheet("Settings");
  var updates = {};

  if (payload.store_name !== undefined) {
    updates.store_name = String(payload.store_name).trim();
  }
  if (payload.wa_number !== undefined) {
    updates.wa_number = String(payload.wa_number).trim();
  }
  if (payload.delivery_note !== undefined) {
    updates.delivery_note = String(payload.delivery_note).trim();
  }
  if (payload.drive_folder_id !== undefined) {
    updates.drive_folder_id = String(payload.drive_folder_id).trim();
  }
  if (payload.new_pin !== undefined && String(payload.new_pin).trim() !== "") {
    updates.admin_pin = String(payload.new_pin).trim();
  }
  if (payload.is_open !== undefined) {
    var openVal = String(payload.is_open).trim().toLowerCase();
    updates.is_open = openVal === "false" ? "false" : "true";
  }
  if (payload.open_hours !== undefined) {
    updates.open_hours = String(payload.open_hours).trim();
  }

  var data = sheet.getDataRange().getValues();
  var existingRowByKey = {};
  for (var r = 0; r < data.length; r++) {
    var k = String(data[r][0] || "").trim();
    if (k && k !== "key") {
      existingRowByKey[k] = r + 1;
    }
  }

  var keys = Object.keys(updates);
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    if (existingRowByKey[key]) {
      sheet.getRange(existingRowByKey[key], 2).setValue(updates[key]);
    } else {
      sheet.appendRow([key, updates[key]]);
    }
  }

  return jsonSuccess({ updated: true });
}

// ==========================================
// HELPER FUNCTIONS
// ==========================================

function jsonSuccess(data) {
  return jsonResponse({ ok: true, data: data });
}

function jsonError(message) {
  return jsonResponse({ ok: false, error: message });
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getRequiredSheet(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    throw new Error("Sheet '" + name + "' tidak ditemukan.");
  }
  return sheet;
}

function getHeaderIndexMap(headerRow) {
  var map = {};
  for (var c = 0; c < headerRow.length; c++) {
    var key = String(headerRow[c] || "").trim();
    if (key) {
      map[key] = c;
    }
  }
  return map;
}

function getSettingsMap() {
  var result = {
    store_name: DEFAULT_SETTINGS.store_name,
    wa_number: DEFAULT_SETTINGS.wa_number,
    admin_pin: DEFAULT_SETTINGS.admin_pin,
    delivery_note: DEFAULT_SETTINGS.delivery_note,
    drive_folder_id: DEFAULT_SETTINGS.drive_folder_id,
    is_open: DEFAULT_SETTINGS.is_open,
    open_hours: DEFAULT_SETTINGS.open_hours
  };

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("Settings");
  if (!sheet) {
    return result;
  }

  var data = sheet.getDataRange().getValues();
  for (var r = 0; r < data.length; r++) {
    var key = String(data[r][0] || "").trim();
    if (!key || key === "key") continue;
    var val = data[r][1];
    result[key] = val !== undefined && val !== null ? String(val).trim() : "";
  }
  result.is_open = String(result.is_open).toLowerCase() === "false" ? "false" : "true";
  return result;
}

function validatePin(pin) {
  var settings = getSettingsMap();
  var provided = String(pin !== undefined && pin !== null ? pin : "").trim();
  return provided !== "" && provided === String(settings.admin_pin).trim();
}

function nowWib() {
  return Utilities.formatDate(new Date(), TIMEZONE, "yyyy-MM-dd HH:mm:ss");
}

function todayCompactWib() {
  return Utilities.formatDate(new Date(), TIMEZONE, "yyyyMMdd");
}

function generateTrxId(txSheet) {
  var dateStr = todayCompactWib();
  var prefix = "TRX-" + dateStr + "-";
  var data = txSheet.getDataRange().getValues();
  var maxSeq = 0;

  if (data.length > 1) {
    var headers = getHeaderIndexMap(data[0]);
    var trxCol = headers.trx_id !== undefined ? headers.trx_id : 0;
    for (var r = 1; r < data.length; r++) {
      var id = String(data[r][trxCol] || "").trim();
      if (id.indexOf(prefix) === 0) {
        var seqPart = parseInt(id.substring(prefix.length), 10);
        if (!isNaN(seqPart) && seqPart > maxSeq) {
          maxSeq = seqPart;
        }
      }
    }
  }

  var nextSeq = String(maxSeq + 1);
  while (nextSeq.length < 3) {
    nextSeq = "0" + nextSeq;
  }
  return prefix + nextSeq;
}

function readMenuList() {
  var sheet = getRequiredSheet("Menu");
  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];

  var h = getHeaderIndexMap(data[0]);
  var list = [];
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var id = String(row[h.id] || "").trim();
    if (!id) continue;

    list.push({
      id: id,
      category: String(row[h.category] || "").trim().toLowerCase(),
      name: String(row[h.name] || "").trim(),
      price: Number(row[h.price]) || 0,
      img: String(row[h.img] || "").trim(),
      status: String(row[h.status] || "tersedia").trim().toLowerCase(),
      updated_at: String(row[h.updated_at] || "").trim()
    });
  }
  return list;
}

function readTransactionList(startDate, endDate) {
  var sheet = getRequiredSheet("Transactions");
  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];

  var h = getHeaderIndexMap(data[0]);
  var start = String(startDate || "").trim();
  var end = String(endDate || "").trim();
  var list = [];

  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var trxId = String(row[h.trx_id] || "").trim();
    if (!trxId) continue;

    var createdAt = formatCellTimestamp(row[h.created_at]);
    var dateOnly = createdAt.substring(0, 10);

    if (start && dateOnly < start) continue;
    if (end && dateOnly > end) continue;

    list.push({
      trx_id: trxId,
      created_at: createdAt,
      customer_name: String(row[h.customer_name] || "").trim(),
      customer_wa: h.customer_wa !== undefined ? String(row[h.customer_wa] || "").trim() : "",
      order_type: String(row[h.order_type] || "").trim(),
      level: String(row[h.level] || "-").trim(),
      kuah: String(row[h.kuah] || "-").trim(),
      items_json: String(row[h.items_json] || "[]"),
      items_summary: String(row[h.items_summary] || "").trim(),
      total: Number(row[h.total]) || 0,
      notes: String(row[h.notes] || "").trim(),
      status: String(row[h.status] || "").trim(),
      source: String(row[h.source] || "").trim(),
      updated_at: formatCellTimestamp(row[h.updated_at])
    });
  }
  return list;
}

function normalizeWhatsapp(raw) {
  var digits = String(raw || "").replace(/[^0-9]/g, "");
  if (!digits) return "";
  if (digits.indexOf("0") === 0) {
    digits = "62" + digits.substring(1);
  }
  return digits;
}

function appendTransactionRowByHeader(txSheet, valuesByCol) {
  var defaultCols = [
    "trx_id", "created_at", "customer_name", "customer_wa", "order_type",
    "level", "kuah", "items_json", "items_summary", "total",
    "notes", "status", "source", "updated_at"
  ];
  var data = txSheet.getDataRange().getValues();
  var headers = data.length > 0 && data[0].length > 0 ? data[0] : defaultCols;
  if (data.length === 0) {
    txSheet.appendRow(headers);
  }

  var row = [];
  for (var c = 0; c < headers.length; c++) {
    var colName = String(headers[c] || "").trim();
    row.push(valuesByCol[colName] !== undefined ? valuesByCol[colName] : "");
  }
  txSheet.appendRow(row);
}

function formatCellTimestamp(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, TIMEZONE, "yyyy-MM-dd HH:mm:ss");
  }
  return String(val || "").trim();
}

function uploadImageToDrive(base64Str, fileName, folderId) {
  // Bersihkan prefix data URI jika ada (misal: data:image/jpeg;base64,...)
  var cleanBase64 = base64Str.replace(/^data:image\/\w+;base64,/, "");
  var decoded = Utilities.base64Decode(cleanBase64);
  var blob = Utilities.newBlob(decoded, "image/jpeg", fileName);
  var folder = DriveApp.getFolderById(folderId);
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return "https://lh3.googleusercontent.com/d/" + file.getId() + "=w600";
}

// ==========================================
// FCM HTTP v1 PUSH NOTIFICATION
// ==========================================

function base64UrlEncodeStr(str) {
  return Utilities.base64EncodeWebSafe(str, Utilities.Charset.UTF_8).replace(/=+$/, "");
}

function base64UrlEncodeBytes(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
}

function getFcmAccessToken(clientEmail, privateKey) {
  var cache = CacheService.getScriptCache();
  var cachedToken = String(cache.get("fcm_access_token") || "").trim();
  if (cachedToken) {
    return cachedToken;
  }

  var nowSec = Math.floor(Date.now() / 1000);
  var header = { alg: "RS256", typ: "JWT" };
  var claimSet = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    exp: nowSec + 3600,
    iat: nowSec
  };

  var signingInput = base64UrlEncodeStr(JSON.stringify(header)) + "." + base64UrlEncodeStr(JSON.stringify(claimSet));
  var normalizedKey = String(privateKey)
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\\n/g, "\n");
  var signatureBytes = Utilities.computeRsaSha256Signature(signingInput, normalizedKey);
  var jwt = signingInput + "." + base64UrlEncodeBytes(signatureBytes);

  var res = UrlFetchApp.fetch("https://oauth2.googleapis.com/token", {
    method: "post",
    payload: {
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    },
    muteHttpExceptions: true
  });

  var json = JSON.parse(res.getContentText() || "{}");
  var accessToken = String(json.access_token || "").trim();
  if (!accessToken) {
    throw new Error("Gagal mendapatkan FCM access token: " + res.getContentText());
  }
  cache.put("fcm_access_token", accessToken, 3000);
  return accessToken;
}

function sendFcmOrderNotification(trxData) {
  try {
    var props = PropertiesService.getScriptProperties();
    var projectId = String(props.getProperty("FCM_PROJECT_ID") || "").trim();
    var clientEmail = String(props.getProperty("FCM_CLIENT_EMAIL") || "").trim();
    var privateKey = String(props.getProperty("FCM_PRIVATE_KEY") || "").trim();

    if (!projectId || !clientEmail || !privateKey) {
      var missingMsg = "FCM dilewati: FCM_PROJECT_ID / FCM_CLIENT_EMAIL / FCM_PRIVATE_KEY belum lengkap di Script Properties.";
      Logger.log(missingMsg);
      return { ok: false, status: 0, body: "", error: missingMsg };
    }

    var accessToken = getFcmAccessToken(clientEmail, privateKey);
    var url = "https://fcm.googleapis.com/v1/projects/" + projectId + "/messages:send";

    var fcmType = String(trxData.type || "NEW_ORDER").trim();
    var totalNum = Number(trxData.total || 0);
    var formattedTotal = "Rp " + totalNum.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    var notifTitle = (fcmType === "ORDER_UPDATED" ? "Tambahan Menu - " : "Pesanan Baru - ") +
      String(trxData.customer_name || "Pelanggan");
    var notifBody = String(trxData.order_type || "Pesanan") + " • " + formattedTotal +
      (trxData.items_summary ? " • " + String(trxData.items_summary) : "");

    var fcmPayload = {
      message: {
        topic: "warung_orders",
        notification: {
          title: notifTitle,
          body: notifBody
        },
        android: {
          priority: "HIGH",
          notification: {
            channel_id: "orders_channel_v2",
            sound: "default"
          }
        },
        data: {
          type: fcmType,
          trx_id: String(trxData.trx_id || ""),
          customer_name: String(trxData.customer_name || ""),
          order_type: String(trxData.order_type || ""),
          total: String(trxData.total !== undefined ? trxData.total : "0"),
          items_summary: String(trxData.items_summary || "")
        }
      }
    };

    var response = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      headers: {
        Authorization: "Bearer " + accessToken
      },
      payload: JSON.stringify(fcmPayload),
      muteHttpExceptions: true
    });

    var code = response.getResponseCode();
    var body = response.getContentText();
    if (code === 401) {
      CacheService.getScriptCache().remove("fcm_access_token");
    }
    if (code >= 400) {
      Logger.log("FCM HTTP " + code + ": " + body);
      return { ok: false, status: code, body: body, error: "FCM HTTP " + code };
    }
    Logger.log("FCM OK HTTP " + code + ": " + body);
    return { ok: true, status: code, body: body, error: null };
  } catch (err) {
    Logger.log("FCM Notification Error: " + err.message);
    return { ok: false, status: 0, body: "", error: err.message };
  }
}

/**
 * Jalankan manual di Google Apps Script Editor untuk menguji pengiriman FCM
 * dan melihat status HTTP + response lengkap dari FCM API di Execution Log.
 */
function testSendFcm() {
  var result = sendFcmOrderNotification({
    trx_id: "TRX-TEST-001",
    customer_name: "Tes Apps Script",
    order_type: "Dine-in",
    total: 15000,
    items_summary: "1x Telur, 2x Cuanki lidah"
  });
  Logger.log("testSendFcm result: " + JSON.stringify(result));
  return result;
}

// ==========================================
// ARSIP TRANSAKSI PER TAHUN (MAINTENANCE)
// ==========================================

/**
 * Jalankan fungsi ini secara manual atau via Time-driven Trigger setiap awal tahun
 * untuk memindahkan transaksi tahun sebelumnya ke sheet "Transactions_<TAHUN>".
 */
function archivePreviousYearTransactions() {
  var currentYear = Number(Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy"));
  return archiveTransactionsByYear(currentYear - 1);
}

/**
 * Memindahkan baris transaksi pada tahun tertentu (misal 2026) ke sheet "Transactions_2026"
 * agar sheet utama "Transactions" tetap ringan dan cepat dibaca.
 */
function archiveTransactionsByYear(targetYear) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var txSheet = getRequiredSheet("Transactions");
    var values = txSheet.getDataRange().getValues();
    if (values.length <= 1) {
      return { archived: 0, remaining: 0 };
    }

    var header = values[0];
    var createdAtIdx = header.indexOf("created_at");
    if (createdAtIdx === -1) {
      throw new Error("Kolom created_at tidak ditemukan di sheet Transactions");
    }

    var prefix = String(targetYear) + "-";
    var toArchive = [];
    var toKeep = [header];

    for (var i = 1; i < values.length; i++) {
      var row = values[i];
      var createdAtStr = String(row[createdAtIdx] || "").trim();
      if (createdAtStr.indexOf(prefix) === 0) {
        toArchive.push(row);
      } else {
        toKeep.push(row);
      }
    }

    if (toArchive.length === 0) {
      return { archived: 0, remaining: toKeep.length - 1 };
    }

    var archiveSheetName = "Transactions_" + String(targetYear);
    var archiveSheet = ss.getSheetByName(archiveSheetName);
    if (!archiveSheet) {
      archiveSheet = ss.insertSheet(archiveSheetName);
      archiveSheet.appendRow(header);
    }

    var startRow = archiveSheet.getLastRow() + 1;
    archiveSheet
      .getRange(startRow, 1, toArchive.length, header.length)
      .setValues(toArchive);

    txSheet.clearContents();
    txSheet
      .getRange(1, 1, toKeep.length, header.length)
      .setValues(toKeep);

    Logger.log("Berhasil arsip " + toArchive.length + " transaksi ke " + archiveSheetName);
    return { archived: toArchive.length, remaining: toKeep.length - 1 };
  } finally {
    lock.releaseLock();
  }
}

// ==========================================
// BUKA / TUTUP TOKO OTOMATIS BERDASARKAN JADWAL
// ==========================================

/**
 * Sinkronisasi status is_open berdasarkan jam operasional (open_hours) di sheet Settings.
 * Dijalankan sekali per transisi per hari (menggunakan AUTO_OPEN_LAST_DATE & AUTO_CLOSE_LAST_DATE)
 * agar perubahan manual kasir dari aplikasi Android pada hari yang sama tidak tertimpa balik.
 */
function syncStoreOpenBySchedule() {
  var settings = getSettingsMap();
  var openHours = String(settings.open_hours || "").trim();
  var match = openHours.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!match) {
    Logger.log("syncStoreOpenBySchedule dilewati: format open_hours tidak valid (" + openHours + ")");
    return;
  }

  var openMins = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  var closeMins = parseInt(match[3], 10) * 60 + parseInt(match[4], 10);
  if (openMins >= closeMins) {
    Logger.log("syncStoreOpenBySchedule dilewati: jam buka harus lebih awal dari jam tutup (" + openHours + ")");
    return;
  }

  var nowWibStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm");
  var todayStr = nowWibStr.substring(0, 10);
  var nowH = parseInt(nowWibStr.substring(11, 13), 10);
  var nowM = parseInt(nowWibStr.substring(14, 16), 10);
  var nowMins = nowH * 60 + nowM;

  var props = PropertiesService.getScriptProperties();
  var lastOpenDate = String(props.getProperty("AUTO_OPEN_LAST_DATE") || "").trim();
  var lastCloseDate = String(props.getProperty("AUTO_CLOSE_LAST_DATE") || "").trim();

  if (nowMins >= openMins && nowMins < closeMins) {
    if (lastOpenDate !== todayStr) {
      setSettingValue("is_open", "true");
      props.setProperty("AUTO_OPEN_LAST_DATE", todayStr);
      Logger.log("syncStoreOpenBySchedule: is_open diubah menjadi 'true' pada " + nowWibStr + " WIB (jadwal " + openHours + ")");
    }
  } else if (nowMins >= closeMins) {
    if (lastCloseDate !== todayStr) {
      setSettingValue("is_open", "false");
      props.setProperty("AUTO_CLOSE_LAST_DATE", todayStr);
      Logger.log("syncStoreOpenBySchedule: is_open diubah menjadi 'false' pada " + nowWibStr + " WIB (jadwal " + openHours + ")");
    }
  }
}

function setSettingValue(key, value) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getRequiredSheet("Settings");
    var data = sheet.getDataRange().getValues();
    for (var r = 0; r < data.length; r++) {
      if (String(data[r][0] || "").trim() === key) {
        sheet.getRange(r + 1, 2).setValue(value);
        return;
      }
    }
    sheet.appendRow([key, value]);
  } finally {
    lock.releaseLock();
  }
}
