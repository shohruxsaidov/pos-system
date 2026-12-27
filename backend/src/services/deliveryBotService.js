import { pool } from "../db/connection.js";
import {
  DeliveryError,
  STAFF_ROLES,
  allowedStatuses,
  changeStatus,
  getCustomer,
  getDeliverySettings,
  getOrder,
  getOrderByRef,
  getStaffByTelegramId,
  setCustomerPhone,
  setStaffMessage,
  upsertCustomer,
} from "./deliveryService.js";
import { logAudit } from "./auditService.js";
import { broadcastEvent } from "./statusService.js";
import { sendLowStockAlert, sendOversoldAlert } from "./notificationService.js";

// The customer-facing bot. It is separate from the owner bot (botService.js):
// it has its own token, opens the mini app, receives phone numbers, notifies
// customers, and runs the staff chat where orders are handled with buttons.

let session = null; // { controller } of the running poll loop
const status = { running: false, username: null, error: null };
let botId = null;

export const getBotStatus = () => ({ ...status });

// ── Telegram API ─────────────────────────────────────────────────

async function call(method, body = {}, { token, signal, timeout = 10000 } = {}) {
  const botToken = token ?? getDeliverySettings().bot_token;
  if (!botToken) throw new Error("Delivery bot token is not set");
  const limit = AbortSignal.timeout(timeout);
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.description || `Telegram ${method} failed`);
  return data.result;
}

// Messages are a side effect of an order change that is already saved, so a
// Telegram failure is logged and never reaches the caller.
async function tryCall(method, body) {
  try {
    return await call(method, body);
  } catch (err) {
    if (!/message is not modified/.test(err.message))
      console.error(`[delivery-bot] ${method} failed:`, err.message);
    return null;
  }
}

// ── Texts ────────────────────────────────────────────────────────

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function formatPrice(n) {
  const [int, dec] = Number(n || 0).toFixed(2).split(".");
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00A0")}.${dec}`;
}

const T = {
  uz: {
    start: "Assalomu alaykum! Buyurtma berish uchun quyidagi tugmani bosing.",
    notReady: "Do‘kon hali sozlanmoqda. Birozdan so‘ng urinib ko‘ring.",
    open: "🛒 Do‘konni ochish",
    menu: "Do‘kon",
    phoneSaved: "✅ Telefon raqamingiz saqlandi. Do‘konga qaytishingiz mumkin.",
    order: "Buyurtma",
    created: "qabul qilindi. Tez orada tasdiqlaymiz.",
    confirmed: "tasdiqlandi ✅",
    packed: "yig‘ildi 📦",
    delivering: "yo‘lda 🚚",
    delivered: "yetkazildi 🎉 Xaridingiz uchun rahmat!",
    cancelled: "bekor qilindi ❌",
    goods: "Mahsulotlar",
    fee: "Yetkazib berish",
    total: "Jami",
    reason: "Sabab",
    cancelHint: "Buyurtma yig‘ilguncha uni ilovada bekor qilishingiz mumkin.",
  },
  ru: {
    start: "Здравствуйте! Нажмите кнопку ниже, чтобы сделать заказ.",
    notReady: "Магазин ещё настраивается. Попробуйте немного позже.",
    open: "🛒 Открыть магазин",
    menu: "Магазин",
    phoneSaved: "✅ Номер телефона сохранён. Можно вернуться в магазин.",
    order: "Заказ",
    created: "принят. Скоро мы его подтвердим.",
    confirmed: "подтверждён ✅",
    packed: "собран 📦",
    delivering: "в пути 🚚",
    delivered: "доставлен 🎉 Спасибо за покупку!",
    cancelled: "отменён ❌",
    goods: "Товары",
    fee: "Доставка",
    total: "Итого",
    reason: "Причина",
    cancelHint: "До сборки заказ можно отменить в приложении.",
  },
};

export function customerMessage(order, lang) {
  const t = T[lang] || T.uz;
  let msg = `${t.order} <b>${order.ref_no}</b> ${t[order.status]}`;
  if (order.status === "confirmed") {
    msg +=
      `\n\n${t.goods}: ${formatPrice(order.subtotal)}` +
      `\n${t.fee}: ${formatPrice(order.delivery_fee)}` +
      `\n<b>${t.total}: ${formatPrice(order.total)}</b>\n\n${t.cancelHint}`;
  }
  if (order.status === "cancelled" && order.cancel_reason)
    msg += `\n${t.reason}: ${esc(order.cancel_reason)}`;
  return msg;
}

const STAFF_STATUS = {
  created: "🆕 Новый",
  confirmed: "✅ Подтверждён",
  packed: "📦 Собран",
  delivering: "🚚 В пути",
  delivered: "🎉 Доставлен",
  cancelled: "❌ Отменён",
};
const STAFF_ACTION = {
  confirmed: "✅ Подтвердить",
  packed: "📦 Собран",
  delivering: "🚚 В пути",
  delivered: "🎉 Доставлен",
  cancelled: "❌ Отменить",
};
const METHOD = { cash: "Наличные", uzcard: "Uzcard", humo: "Humo" };

export function staffMessage(order) {
  const shown = [];
  let length = 0;
  for (const i of order.items) {
    const line = `• ${esc(i.product_name)} — ${i.qty} ${esc(i.unit)} × ${formatPrice(i.unit_price)}`;
    if (length + line.length > 2200) break; // Telegram allows 4096 per message
    shown.push(line);
    length += line.length;
  }
  if (shown.length < order.items.length)
    shown.push(`… и ещё ${order.items.length - shown.length}`);

  const last = order.events.at(-1);
  return [
    `<b>${order.ref_no}</b> · ${STAFF_STATUS[order.status]}`,
    "",
    `👤 ${esc(order.customer_name)}`,
    `📞 ${esc(order.phone)}`,
    `📍 ${esc(order.address)}`,
    order.lat !== null &&
      `<a href="https://maps.google.com/?q=${order.lat},${order.lng}">Открыть на карте</a>`,
    order.comment && `💬 ${esc(order.comment)}`,
    "",
    ...shown,
    "",
    `Товары: ${formatPrice(order.subtotal)}`,
    `Доставка: ${order.delivery_fee === null ? "не указана" : formatPrice(order.delivery_fee)}`,
    `<b>Итого: ${formatPrice(order.total)}</b>`,
    order.payment_method && `Оплата: ${METHOD[order.payment_method]}`,
    order.cancel_reason && `Причина отмены: ${esc(order.cancel_reason)}`,
    order.events.length > 1 &&
      `\nИзменил: ${last.actor_type === "customer" ? "клиент" : esc(last.actor_name)}`,
  ]
    .filter((l) => l !== false && l !== null && l !== undefined)
    .join("\n");
}

// The chat is shared, so show every next step and check the role on press.
function staffKeyboard(order, step) {
  const button = (text, action) => ({ text, callback_data: `d:${order.id}:${action}` });
  if (step === "pay")
    return {
      inline_keyboard: [
        Object.entries(METHOD).map(([m, label]) => button(label, `pay-${m}`)),
        [button("← Назад", "back")],
      ],
    };
  if (step === "cancel")
    return {
      inline_keyboard: [
        [button("Да, отменить", "cancel-yes"), button("← Назад", "back")],
      ],
    };
  const next = allowedStatuses(order, "admin");
  // Before confirmation the fee is missing, so offer only confirm and cancel.
  const steps =
    order.status === "created"
      ? ["confirmed"]
      : next.filter((s) => s !== "cancelled");
  const rows = steps.map((s) => [button(STAFF_ACTION[s], s)]);
  if (next.includes("cancelled")) rows.push([button(STAFF_ACTION.cancelled, "cancelled")]);
  return { inline_keyboard: rows };
}

// ── Notifications ────────────────────────────────────────────────

async function postToStaffChat(order) {
  const { staff_chat_id } = getDeliverySettings();
  if (!staff_chat_id) return;
  const sent = await tryCall("sendMessage", {
    chat_id: staff_chat_id,
    text: staffMessage(order),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: staffKeyboard(order),
  });
  if (!sent) return;
  setStaffMessage(order.id, staff_chat_id, sent.message_id);
  // The order may have changed while the message was being sent.
  const fresh = getOrder(order.id);
  if (fresh.status !== order.status) await refreshStaffMessage(fresh);
}

async function refreshStaffMessage(order, step) {
  if (!order.staff_message_id) return;
  await tryCall("editMessageText", {
    chat_id: order.staff_chat_id,
    message_id: order.staff_message_id,
    text: staffMessage(order),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: staffKeyboard(order, step),
  });
}

async function notifyCustomer(order) {
  const customer = getCustomer(order.customer_id);
  await tryCall("sendMessage", {
    chat_id: customer.telegram_id,
    text: customerMessage(order, customer.lang),
    parse_mode: "HTML",
  });
}

async function sendStockAlerts(order) {
  for (const item of order.items) {
    const { rows } = await pool.query(
      `SELECT p.*, ws.stock_qty FROM products p
       JOIN warehouse_stock ws ON ws.product_id=p.id AND ws.warehouse_id=$1
       WHERE p.id=$2`,
      [order.warehouse_id, item.product_id],
    );
    const p = rows[0];
    if (!p) continue;
    if (p.stock_qty < 0) await sendOversoldAlert(p);
    else if (p.stock_qty <= (p.low_stock_threshold ?? 5)) await sendLowStockAlert(p);
  }
}

/** Call after createOrder() saved a new order. */
export function afterOrderCreated(order) {
  broadcastEvent({ type: "delivery_order", id: order.id, status: order.status, is_new: true });
  postToStaffChat(order).catch((e) => console.error("[delivery-bot]", e.message));
  notifyCustomer(order).catch((e) => console.error("[delivery-bot]", e.message));
}

/** Change a status, then audit and notify. Used by the API and by the bot. */
export async function applyStatus(orderId, to, actor, options, ip) {
  const result = changeStatus(orderId, to, actor, options);
  const { order, from, stockDeducted } = result;
  await logAudit({
    action: "delivery_status",
    // A customer id is not a users.id, so it must not land in actor_id.
    actor: actor.type === "staff" ? actor : { name: actor.name, role: "customer" },
    target: { type: "delivery_order", id: order.id, name: order.ref_no },
    details: {
      before: from,
      after: to,
      delivery_fee: order.delivery_fee,
      total: order.total,
      payment_method: order.payment_method,
      reason: order.cancel_reason,
      transaction_id: order.transaction_id,
    },
    ip,
  });
  broadcastEvent({ type: "delivery_order", id: order.id, status: order.status });
  Promise.all([
    refreshStaffMessage(order),
    notifyCustomer(order),
    stockDeducted && sendStockAlerts(order),
  ]).catch((e) => console.error("[delivery-bot]", e.message));
  return order;
}

// ── Incoming updates ─────────────────────────────────────────────

const FEE_PROMPT = "Стоимость доставки для заказа";

function staffActor(from) {
  const user = getStaffByTelegramId(from.id);
  return user && STAFF_ROLES.includes(user.role) ? { type: "staff", ...user } : null;
}

const notLinked = (from) =>
  `Ваш Telegram не привязан к сотруднику POS. Ваш ID: ${from.id}`;

export async function handleCallback(cb) {
  const answer = (text, show_alert = false) =>
    tryCall("answerCallbackQuery", { callback_query_id: cb.id, text, show_alert });

  const match = /^d:(\d+):([a-z-]+)$/.exec(cb.data || "");
  const { staff_chat_id } = getDeliverySettings();
  if (!match || String(cb.message?.chat?.id) !== staff_chat_id) return answer();
  const actor = staffActor(cb.from);
  if (!actor) return answer(notLinked(cb.from), true);

  const orderId = Number(match[1]);
  const action = match[2];
  try {
    const order = getOrder(orderId);
    if (action === "back") {
      await refreshStaffMessage(order);
      return answer();
    }
    const target =
      action === "cancel-yes" ? "cancelled" : action.startsWith("pay-") ? "delivered" : action;
    if (!allowedStatuses(order, actor.role).includes(target)) {
      await refreshStaffMessage(order);
      const possible = allowedStatuses(order, "admin").includes(target);
      return answer(possible ? "Недостаточно прав" : "Статус заказа уже изменился", true);
    }

    if (action === "confirmed") {
      await tryCall("sendMessage", {
        chat_id: staff_chat_id,
        text: `${FEE_PROMPT} ${order.ref_no}?\nОтветьте на это сообщение числом. 0 — бесплатно.`,
        reply_parameters: { message_id: cb.message.message_id, allow_sending_without_reply: true },
        reply_markup: { force_reply: true, input_field_placeholder: "Например: 15000" },
      });
      return answer();
    }
    if (action === "delivered" || action === "cancelled") {
      await refreshStaffMessage(order, action === "delivered" ? "pay" : "cancel");
      return answer();
    }
    await applyStatus(orderId, target, actor, {
      payment_method: action.startsWith("pay-") ? action.slice(4) : undefined,
    });
    return answer(STAFF_STATUS[target]);
  } catch (err) {
    if (!(err instanceof DeliveryError)) console.error("[delivery-bot]", err);
    return answer(
      err instanceof DeliveryError ? err.message.slice(0, 190) : "Ошибка сервера",
      true,
    );
  }
}

/** A reply to our fee question: "15 000" confirms the order with that fee. */
async function handleFeeReply(msg, ref) {
  const reply = (text) =>
    tryCall("sendMessage", {
      chat_id: msg.chat.id,
      text,
      reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
    });
  const actor = staffActor(msg.from);
  if (!actor) return reply(notLinked(msg.from));
  const raw = (msg.text || "").replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(raw))
    return reply("Нужно число, например 15000. Ответьте на вопрос ещё раз.");
  const order = getOrderByRef(ref);
  if (!order) return reply("Заказ не найден");
  // Without this, a second reply would try to confirm a later status.
  if (order.status !== "created") return reply("Статус заказа уже изменился");
  try {
    const updated = await applyStatus(order.id, "confirmed", actor, { delivery_fee: raw });
    return reply(`✅ ${ref} подтверждён. Итого: ${formatPrice(updated.total)}`);
  } catch (err) {
    if (!(err instanceof DeliveryError)) throw err;
    return reply(`❌ ${err.message}`);
  }
}

export async function handleMessage(msg) {
  if (!msg.from || msg.from.is_bot) return;
  const command = (msg.text || "").trim().split(/[\s@]/)[0];

  // Setup helper: shows the ids that the settings and user forms ask for.
  if (command === "/id") {
    await tryCall("sendMessage", {
      chat_id: msg.chat.id,
      text: `Telegram ID: ${msg.from.id}\nChat ID: ${msg.chat.id}`,
    });
    return;
  }

  const settings = getDeliverySettings();
  if (String(msg.chat.id) === settings.staff_chat_id) {
    const prompt = msg.reply_to_message;
    const ref =
      prompt?.from?.id === botId &&
      prompt.text?.startsWith(FEE_PROMPT) &&
      /DLV-\d+-\d+/.exec(prompt.text)?.[0];
    if (ref) await handleFeeReply(msg, ref);
    return;
  }

  if (msg.chat.type !== "private") return;
  const customer = upsertCustomer(msg.from);
  const t = T[customer.lang];

  if (msg.contact) {
    // Anyone can forward someone else's contact; accept only the sender's own.
    if (msg.contact.user_id !== msg.from.id) return;
    setCustomerPhone(customer.id, msg.contact.phone_number);
    await tryCall("sendMessage", { chat_id: msg.chat.id, text: t.phoneSaved });
    return;
  }

  await tryCall("sendMessage", {
    chat_id: msg.chat.id,
    text: settings.app_url ? t.start : t.notReady,
    reply_markup: settings.app_url
      ? { inline_keyboard: [[{ text: t.open, web_app: { url: settings.app_url } }]] }
      : undefined,
  });
}

// ── Lifecycle ────────────────────────────────────────────────────

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

export function startDeliveryBot() {
  stopDeliveryBot();
  const { enabled, bot_token: token, app_url } = getDeliverySettings();
  status.error = null;
  if (!enabled || !token) {
    console.log("[delivery-bot] Disabled or no token configured");
    return;
  }
  const controller = new AbortController();
  session = { controller };
  run(token, app_url, controller.signal).catch((e) =>
    console.error("[delivery-bot] Stopped:", e.message),
  );
}

export function stopDeliveryBot() {
  session?.controller.abort();
  session = null;
  status.running = false;
  status.username = null;
}

async function run(token, appUrl, signal) {
  let offset = 0;
  let ready = false;
  while (!signal.aborted) {
    try {
      if (!ready) {
        const me = await call("getMe", {}, { token, signal });
        if (signal.aborted) return;
        botId = me.id;
        await call(
          "setChatMenuButton",
          {
            menu_button: appUrl
              ? { type: "web_app", text: T.uz.menu, web_app: { url: appUrl } }
              : { type: "default" },
          },
          { token, signal },
        );
        if (signal.aborted) return;
        ready = true;
        Object.assign(status, { running: true, username: me.username, error: null });
        console.log(`[delivery-bot] Running as @${me.username}`);
      }
      const updates = await call(
        "getUpdates",
        { offset, timeout: 30, allowed_updates: ["message", "callback_query"] },
        { token, signal, timeout: 40000 },
      );
      status.error = null;
      for (const u of updates) {
        offset = u.update_id + 1;
        try {
          if (u.callback_query) await handleCallback(u.callback_query);
          else if (u.message) await handleMessage(u.message);
        } catch (err) {
          console.error("[delivery-bot] Handler error:", err.message);
        }
      }
    } catch (err) {
      if (signal.aborted) return;
      status.error = err.message;
      console.error("[delivery-bot] Error:", err.message);
      await sleep(5000, signal);
    }
  }
}
