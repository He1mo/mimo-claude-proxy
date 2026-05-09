import http from "node:http";
import { Readable } from "node:stream";

const PORT = Number(process.env.PORT || 8787);
const MIMO_API_KEY = process.env.MIMO_API_KEY;
const MIMO_AUTH_MODE = process.env.MIMO_AUTH_MODE || "xkey";

const MIMO_TEXT_MODEL =
  process.env.MIMO_TEXT_MODEL ||
  process.env.MIMO_MODEL ||
  "mimo-v2.5-pro";

const MIMO_VISION_MODEL =
  process.env.MIMO_VISION_MODEL ||
  "mimo-v2.5";

const MIMO_VISION_FALLBACK_MODEL =
  process.env.MIMO_VISION_FALLBACK_MODEL ||
  "mimo-v2-omni";

const MIMO_BASE = "https://token-plan-cn.xiaomimimo.com/anthropic";

if (!MIMO_API_KEY) {
  console.error("Missing MIMO_API_KEY. Start with: $env:MIMO_API_KEY='tp-...'");
  process.exit(1);
}

function now() {
  return new Date().toISOString();
}

function log(...args) {
  console.log(`[${now()}]`, ...args);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
    "access-control-allow-origin": "*",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function buildUpstreamHeaders(req) {
  const headers = {
    "content-type": "application/json",
    "anthropic-version": req.headers["anthropic-version"] || "2023-06-01",
  };

  if (req.headers["anthropic-beta"]) {
    headers["anthropic-beta"] = req.headers["anthropic-beta"];
  }

  if (MIMO_AUTH_MODE === "bearer") {
    headers["authorization"] = `Bearer ${MIMO_API_KEY}`;
  } else if (MIMO_AUTH_MODE === "api-key") {
    headers["api-key"] = MIMO_API_KEY;
  } else {
    headers["x-api-key"] = MIMO_API_KEY;
  }

  return headers;
}

function estimateTokensFromBody(body) {
  const text = JSON.stringify(body || {});
  return Math.max(1, Math.ceil(text.length / 4));
}

function hasImageInput(value) {
  if (Array.isArray(value)) {
    return value.some(item => hasImageInput(item));
  }

  if (value && typeof value === "object") {
    if (
      value.type === "image" ||
      value.type === "input_image" ||
      value.type === "image_url" ||
      value.image_url ||
      value.source?.type === "base64" ||
      value.source?.type === "url"
    ) {
      return true;
    }

    return Object.values(value).some(child => hasImageInput(child));
  }

  return false;
}

function looksLikeImageUnsupportedError(text) {
  if (!text) return false;
  const s = String(text).toLowerCase();
  return (
    s.includes("support image input") ||
    s.includes("image input") ||
    s.includes("no endpoints found")
  );
}

const modelsResponse = {
  data: [
    {
      type: "model",
      id: "claude-sonnet-4-5",
      display_name: "Claude Sonnet 4.5 via MiMo",
      created_at: "2026-01-01T00:00:00Z",
    },
  ],
  has_more: false,
  first_id: "claude-sonnet-4-5",
  last_id: "claude-sonnet-4-5",
};

const server = http.createServer(async (req, res) => {
  const requestId = Math.random().toString(36).slice(2, 8);

  try {
    const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
    log(`[${requestId}] REQ`, req.method, url.pathname);

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,OPTIONS",
        "access-control-allow-headers": "*",
      });
      return res.end();
    }

    if (req.method === "GET" && url.pathname === "/v1/models") {
      log(`[${requestId}] RETURN MODELS`, modelsResponse.data.map(m => m.id).join(", "));
      return sendJson(res, 200, modelsResponse);
    }

    if (req.method !== "POST") {
      return sendJson(res, 405, {
        error: { message: "Method not allowed" },
      });
    }

    if (url.pathname !== "/v1/messages" && url.pathname !== "/v1/messages/count_tokens") {
      log(`[${requestId}] NOT FOUND`, url.pathname);
      return sendJson(res, 404, {
        error: { message: `Not found: ${url.pathname}` },
      });
    }

    const raw = await readBody(req);
    const cleanRaw = raw.replace(/^\uFEFF/, "");

    let body;
    try {
      body = cleanRaw ? JSON.parse(cleanRaw) : {};
    } catch (err) {
      log(`[${requestId}] BAD JSON`, cleanRaw.slice(0, 500));
      return sendJson(res, 400, {
        error: {
          message: `Invalid JSON body: ${err.message}`,
        },
      });
    }

    const beforeModel = body.model;
    const containsImage = hasImageInput(body);

    if (url.pathname === "/v1/messages/count_tokens") {
      const estimated = estimateTokensFromBody(body);
      log(
        `[${requestId}] COUNT_TOKENS`,
        beforeModel,
        containsImage ? "[image]" : "[text]",
        "=>",
        estimated
      );
      return sendJson(res, 200, {
        input_tokens: estimated,
      });
    }

    const candidateModels = containsImage
      ? [MIMO_VISION_MODEL, MIMO_VISION_FALLBACK_MODEL].filter(Boolean)
      : [MIMO_TEXT_MODEL];

    log(
      `[${requestId}] ROUTE`,
      beforeModel,
      containsImage ? "[vision request]" : "[text request]",
      "candidates:",
      candidateModels.join(" -> ")
    );

    for (let i = 0; i < candidateModels.length; i++) {
      const upstreamModel = candidateModels[i];
      const bodyForUpstream = JSON.parse(JSON.stringify(body));
      bodyForUpstream.model = upstreamModel;

      log(
        `[${requestId}] TRY MODEL`,
        `${beforeModel} => ${upstreamModel}`,
        bodyForUpstream.stream === true ? "[stream]" : "[non-stream]"
      );

      const upstreamUrl = `${MIMO_BASE}/v1/messages${url.search}`;
      log(`[${requestId}] UPSTREAM`, upstreamUrl, `auth=${MIMO_AUTH_MODE}`);

      const upstream = await fetch(upstreamUrl, {
        method: "POST",
        headers: buildUpstreamHeaders(req),
        body: JSON.stringify(bodyForUpstream),
      });

      log(`[${requestId}] UPSTREAM STATUS`, upstream.status, `model=${upstreamModel}`);

      const responseHeaders = {};
      for (const [key, value] of upstream.headers.entries()) {
        const lower = key.toLowerCase();
        if (!["content-length", "content-encoding", "transfer-encoding"].includes(lower)) {
          responseHeaders[key] = value;
        }
      }
      responseHeaders["access-control-allow-origin"] = "*";

      if (upstream.ok) {
        res.writeHead(upstream.status, responseHeaders);
        if (upstream.body) {
          Readable.fromWeb(upstream.body).pipe(res);
        } else {
          res.end(await upstream.text());
        }
        return;
      }

      const errorText = await upstream.text();
      log(`[${requestId}] UPSTREAM ERROR BODY`, errorText.slice(0, 2000));

      const canFallback =
        containsImage &&
        i < candidateModels.length - 1 &&
        looksLikeImageUnsupportedError(errorText);

      if (canFallback) {
        log(
          `[${requestId}] FALLBACK`,
          `${upstreamModel} does not support image input, try next model`
        );
        continue;
      }

      res.writeHead(upstream.status, responseHeaders);
      res.end(errorText);
      return;
    }

    return sendJson(res, 500, {
      error: {
        message: "No available upstream model handled the request.",
      },
    });
  } catch (err) {
    log(`[${requestId}] PROXY ERROR`, err);
    sendJson(res, 500, {
      error: {
        message: String(err?.message || err),
      },
    });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  log(`MiMo Claude proxy listening on http://127.0.0.1:${PORT}`);
  log(`Text route: claude-sonnet-4-5 => ${MIMO_TEXT_MODEL}`);
  log(`Vision route: claude-sonnet-4-5 => ${MIMO_VISION_MODEL}`);
  log(`Vision fallback route: claude-sonnet-4-5 => ${MIMO_VISION_FALLBACK_MODEL}`);
  log(`Upstream auth mode: ${MIMO_AUTH_MODE}`);
});