// Local integration-test adapter only. Auth uses the existing fixture; all REST data operations
// use real PostgREST and PostgreSQL. No business rules, persistence or response envelopes are mocked.
import { createServer } from "node:http";
import { createHmac } from "node:crypto";

const authBase = "http://127.0.0.1:54329";
const restBase = "http://127.0.0.1:54331";
const signingKey = "reviewlens-response-e2e-public-test-key-only";

function tokenFor(id) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ role: "authenticated", sub: id, exp: Math.floor(Date.now() / 1000) + 60 }),
  ).toString("base64url");
  return `${header}.${payload}.${createHmac("sha256", signingKey).update(`${header}.${payload}`).digest("base64url")}`;
}

createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1:54330");
  response.setHeader("Access-Control-Allow-Origin", "http://127.0.0.1:3101");
  response.setHeader("Access-Control-Allow-Credentials", "true");
  response.setHeader(
    "Access-Control-Allow-Headers",
    request.headers["access-control-request-headers"] ??
      "authorization,apikey,content-type,x-client-info",
  );
  response.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }
  try {
    if (url.pathname === "/ready") {
      const checks = await Promise.all([fetch(`${authBase}/ready`), fetch(restBase)]);
      response.writeHead(checks.every((check) => check.ok) ? 200 : 503);
      response.end();
      return;
    }
    const isRest = url.pathname.startsWith("/rest/v1/");
    if (!isRest && !url.pathname.startsWith("/auth/v1/")) {
      response.writeHead(404);
      response.end();
      return;
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value && !["host", "content-length", "connection"].includes(name))
        headers.set(name, Array.isArray(value) ? value.join(",") : value);
    }
    if (isRest) {
      // The auth fixture verifies its own token map/expiry. Never infer identity from an
      // unverified JWT body or a caller-supplied id before signing a PostgREST fixture token.
      const identity = await fetch(`${authBase}/auth/v1/user`, {
        headers: { authorization: headers.get("authorization") ?? "" },
      });
      headers.delete("authorization");
      if (identity.ok) {
        const user = await identity.json();
        if (typeof user.id !== "string" || !/^[0-9a-f-]{36}$/.test(user.id))
          throw new Error("Invalid fixture identity");
        headers.set("authorization", `Bearer ${tokenFor(user.id)}`);
      }
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) {
        response.writeHead(413);
        response.end();
        return;
      }
      chunks.push(chunk);
    }
    const upstreamUrl = isRest
      ? `${restBase}${url.pathname.slice("/rest/v1".length)}${url.search}`
      : `${authBase}${url.pathname}${url.search}`;
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : Buffer.concat(chunks),
    });
    for (const name of ["content-type", "content-range", "preference-applied", "location"]) {
      const value = upstream.headers.get(name);
      if (value) response.setHeader(name, value);
    }
    response.setHeader("Cache-Control", "no-store");
    response.writeHead(upstream.status);
    response.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    response.writeHead(503, { "content-type": "application/json" });
    response.end(JSON.stringify({ message: "Local response database fixture unavailable" }));
  }
}).listen(54330, "127.0.0.1");
