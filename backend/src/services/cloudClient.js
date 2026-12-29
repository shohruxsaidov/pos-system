import { db } from "../db/connection.js";

/** `code` is stable for clients; `message` is shown to staff. */
export class CloudError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/** Set in the desktop settings; .env is the fallback for older installs. */
export function getCloudConfig() {
  const get = (key) => db.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value;
  const url = get("cloud_url");
  // Never pair a saved address with the .env key, or the other way round.
  return url
    ? { url, key: get("cloud_api_key") || "" }
    : {
        url: (process.env.CLOUD_API_URL || "").replace(/\/+$/, ""),
        key: process.env.CLOUD_API_KEY || "",
      };
}

export function saveCloudConfig({ url, key }) {
  const stmt = db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
  );
  db.transaction(() => {
    stmt.run("cloud_url", url);
    stmt.run("cloud_api_key", key);
  })();
}

export async function cloudRequest(method, path, body, { config = getCloudConfig(), timeout = 10000 } = {}) {
  if (!config.url)
    throw new CloudError(503, "cloud_not_configured", "Облако не подключено. Укажите pos-cloud в настройках доставки");

  const raw = Buffer.isBuffer(body); // a file rather than JSON
  let res, data;
  try {
    res = await fetch(`${config.url}${path}`, {
      method,
      headers: {
        "X-Api-Key": config.key,
        ...(body && { "Content-Type": raw ? "application/octet-stream" : "application/json" }),
      },
      body: raw ? body : body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
      redirect: "error", // the key must not follow a redirect elsewhere
    });
    data = await res.json();
  } catch {
    if (res && !res.ok)
      throw new CloudError(502, "cloud_error", `Облако ответило ошибкой ${res.status}`);
    throw new CloudError(503, "cloud_unreachable", "Нет связи с облаком. Проверьте интернет и адрес pos-cloud");
  }
  if (res.ok) return data;
  // Passing a 401 on would log the cashier out of the POS.
  if (res.status === 401)
    throw new CloudError(502, "cloud_unauthorized", "Облако не приняло ключ API");
  if (!data?.code)
    throw new CloudError(
      502,
      "cloud_error",
      res.status === 404
        ? "Облако не поддерживает эту функцию. Обновите pos-cloud"
        : `Облако ответило ошибкой ${res.status}`,
    );
  throw new CloudError(res.status, data.code, data.error, data.details);
}
