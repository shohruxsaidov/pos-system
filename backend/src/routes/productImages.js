import { CloudError, cloudRequest, getCloudConfig } from "../services/cloudClient.js";

// Photos live in the cloud's storage. products.image_url holds a path such as
// /delivery/images/<hash>.jpg, valid both here and in the mini app.

export default async function productImageRoutes(fastify) {
  // Encapsulated: applies only to the routes of this plugin.
  fastify.setErrorHandler((err, req, reply) => {
    if (err instanceof CloudError)
      return reply.code(err.statusCode).send({ error: err.message, code: err.code });
    if (err.statusCode === 413)
      return reply.code(413).send({ error: "Фото больше 5 МБ" });
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.code(500).send({ error: "Ошибка сервера" });
  });

  // Upload first, then save the returned image_url with the product.
  fastify.post(
    "/api/products/image",
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      if (req.user.role === "cashier")
        return reply.code(403).send({ error: "Недостаточно прав" });
      const file = await req.file();
      if (!file) return reply.code(400).send({ error: "Выберите фото" });
      const { url } = await cloudRequest(
        "POST", "/api/delivery/pos/images", await file.toBuffer(), { timeout: 30000 },
      );
      return reply.code(201).send({ image_url: url });
    },
  );

  // Public, as in the cloud: <img> tags can't send a token.
  fastify.get("/delivery/images/:name", async (req, reply) => {
    const { url } = getCloudConfig();
    if (!url || !/^[0-9a-f]{64}\.(jpg|png|webp)$/.test(req.params.name))
      return reply.code(404).send({ error: "Not found" });
    let res;
    try {
      res = await fetch(`${url}/delivery/images/${req.params.name}`, {
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      });
      if (!res.ok) return reply.code(res.status === 404 ? 404 : 502).send({ error: "Фото недоступно" });
      const body = Buffer.from(await res.arrayBuffer());
      return reply
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .header("X-Content-Type-Options", "nosniff")
        .type(res.headers.get("content-type"))
        .send(body);
    } catch {
      return reply.code(502).send({ error: "Нет связи с облаком" });
    }
  });
}
